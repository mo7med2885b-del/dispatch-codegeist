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
    m.assignee[path.match(/issue\/([^/]+)\/assignee/)[1]] = body.accountId;
    return reply(204);
  }
  if (method === 'POST' && path.includes('/comment')) return reply(201, {});
  if (method === 'POST' && path.endsWith('/rest/api/3/issue')) return reply(201, { key: `FAC-${100 + ++m.created}` });
  if (method === 'GET' && path.includes('createmeta')) return reply(200, { issueTypes: [{ id: '10', name: 'Task', subtask: false }] });
  if (method === 'POST' && path.includes('search/jql')) return reply(200, { issues: [] });
  return reply(404, { errorMessages: ['not found'] });
}

export default {
  asUser: () => ({
    requestJira: async (path, opts) => fakeJira(opts.method, String(path), opts.body ? JSON.parse(opts.body) : undefined),
    requestTeamworkGraph: async () => reply(403, '{}'),
  }),
};
