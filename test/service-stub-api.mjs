// Stand-in for @forge/api: a tiny fake Jira. Tests can make any call fail with
// mock.failOn = (method, path) => 403 (or null to let it through).
export const route = (strings, ...values) => strings.reduce((out, s, i) => out + s + (i < values.length ? encodeURIComponent(values[i]) : ''), '');

const reply = (status, body) => ({
  status,
  ok: status >= 200 && status < 300,
  text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
});

function fakeJira(method, path, body) {
  const m = globalThis.__dispatchMock;
  m.calls.push({ method, path, body });
  const failure = m.failOn && m.failOn(method, path, body);
  if (failure) return reply(failure, failure >= 500 ? '<html>Bad gateway</html>' : { errorMessages: [`fake ${failure}`] });
  if (method === 'GET' && path.includes('/myself')) return reply(200, { timeZone: 'Africa/Cairo', accountId: 'acc-me' });
  if (method === 'PUT' && path.includes('/assignee')) {
    const key = path.match(/issue\/([^/]+)\/assignee/)[1];
    m.assignee[key] = body.accountId;
    if (m.issues[key]) m.issues[key].assignee = body.accountId;
    return reply(204);
  }
  if (method === 'POST' && path.includes('/comment')) return reply(201, {});
  if (method === 'POST' && path.endsWith('/rest/api/3/issue')) {
    // Tickets are remembered like in real Jira, so searches can find them.
    const key = `FAC-${100 + ++m.created}`;
    const assignee = body.fields.assignee ? body.fields.assignee.accountId : null;
    m.issues[key] = { summary: body.fields.summary, labels: body.fields.labels || [], assignee, statusCategory: 'new' };
    if (assignee) m.assignee[key] = assignee;
    return reply(201, { key });
  }
  if (method === 'GET' && path.includes('/user/assignable/search')) {
    const startAt = Number((path.match(/startAt=(\d+)/) || [])[1] || 0);
    return reply(200, m.users.slice(startAt, startAt + 50));
  }
  if (method === 'GET' && path.includes('createmeta')) return reply(200, { issueTypes: [{ id: '10', name: 'Task', subtask: false }] });
  if (method === 'POST' && path.includes('search/jql')) {
    // Like Jira Cloud: at most `m.searchPageSize` issues per page, then a nextPageToken.
    let list = Object.entries(m.issues);
    const keysIn = (body.jql.match(/key in \(([^)]*)\)/) || [])[1];
    if (keysIn) { const want = new Set(keysIn.split(',').map((s) => s.trim())); list = list.filter(([k]) => want.has(k)); }
    else if (body.jql.includes('labels =')) list = list.filter(([, i]) => i.labels.includes('dispatch-work-order'));
    else list = [];
    const size = Math.min(body.maxResults || 50, m.searchPageSize);
    const from = Number(body.nextPageToken || 0);
    const page = list.slice(from, from + size);
    const more = from + size < list.length;
    m.searches.push({ jql: body.jql, from, returned: page.length });
    return reply(200, {
      issues: page.map(([key, i]) => ({
        key,
        fields: { summary: i.summary, assignee: i.assignee ? { accountId: i.assignee } : null, status: { statusCategory: { key: i.statusCategory } }, created: '2026-11-20T08:00:00.000Z', resolutiondate: null },
      })),
      ...(more ? { nextPageToken: String(from + size) } : { isLast: true }),
    });
  }
  return reply(404, { errorMessages: ['not found'] });
}

export default {
  asUser: () => ({
    requestJira: async (path, opts) => fakeJira(opts.method, String(path), opts.body ? JSON.parse(opts.body) : undefined),
    requestTeamworkGraph: async () => reply(403, '{}'),
  }),
};
