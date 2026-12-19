/**
 * Thin wrappers around the Jira / JSM REST APIs.
 * All calls run "as the user" so Jira's own permission checks apply.
 */
import api, { route } from '@forge/api';

/** Plain-language reason for a failed Jira call (no stack traces, no raw HTML). */
export function jiraErrorMessage(status, text) {
  let detail = '';
  try {
    const j = JSON.parse(text);
    detail = [].concat(j.errorMessages || [], Object.values(j.errors || {})).filter(Boolean).join('; ');
  } catch (e) { /* not JSON */ }
  const d = detail ? ` ${detail.slice(0, 160)}` : '';
  if (status === 401) return 'Jira did not accept the sign-in (401). Open Dispatch in Jira once, approve access, then try again.';
  if (status === 403) return `Jira says you do not have permission for this (403).${d} Ask a space admin for access.`;
  if (status === 404) return `Jira could not find that issue or space (404).${d} It may have been deleted or moved.`;
  if (status === 429) return 'Jira is rate limiting requests (429). Wait a minute and try again.';
  if (status >= 500) return `Jira is having problems (${status}). Try again in a few minutes.`;
  return `Jira refused the request (${status}).${d}`;
}

async function call(method, path, body) {
  const res = await api.asUser().requestJira(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(jiraErrorMessage(res.status, text));
    err.status = res.status;
    throw err;
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch (e) { throw new Error('Jira sent an unreadable answer. Try again.'); }
}

/** Atlassian Document Format paragraph(s) from plain text lines. */
export function adf(lines) {
  return {
    type: 'doc',
    version: 1,
    content: [].concat(lines).map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
  };
}

/** The calling user (used for their timezone). */
export async function getMyself() {
  return call('GET', route`/rest/api/3/myself`);
}

export async function getProject(projectKey) {
  return call('GET', route`/rest/api/3/project/${projectKey}`);
}

/** Real, active people who can be assigned issues in this project (reads up to 4 pages of 50). */
export async function getAssignableUsers(projectKey) {
  const all = [];
  for (let startAt = 0; startAt < 200; startAt += 50) {
    const page = (await call('GET', route`/rest/api/3/user/assignable/search?project=${projectKey}&maxResults=50&startAt=${startAt}`)) || [];
    all.push(...page);
    if (page.length < 50) break;
  }
  return all
    .filter((u) => u.accountType === 'atlassian' && u.active)
    .sort((a, b) => (a.displayName < b.displayName ? -1 : 1));
}

/** Pick an issue type we can create work orders with (first non-subtask type). */
export async function getWorkOrderIssueTypeId(projectKey) {
  const meta = await call('GET', route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  const types = (meta && (meta.issueTypes || meta.values)) || [];
  const usable = types.filter((t) => !t.subtask);
  const preferred = usable.find((t) => /task|service request|incident|problem/i.test(t.name)) || usable[0];
  if (!preferred) throw new Error('No issue type available to create work orders in this space');
  return preferred.id;
}

/** Label put on every ticket Dispatch creates (also used to find them again). */
export const WORK_ORDER_LABEL = 'dispatch-work-order';

/**
 * Create a work order ticket. With `assigneeAccountId` the ticket is assigned in the same
 * call (one request instead of two). If Jira refuses that assignee (400), the ticket is
 * created unassigned instead of failing, and the caller can assign it afterwards.
 */
export async function createIssue({ projectKey, issueTypeId, summary, description, assigneeAccountId }) {
  const fields = {
    project: { key: projectKey },
    issuetype: { id: issueTypeId },
    summary,
    description: adf(description),
    labels: [WORK_ORDER_LABEL],
  };
  try {
    const created = await call('POST', route`/rest/api/3/issue`, { fields: assigneeAccountId ? { ...fields, assignee: { accountId: assigneeAccountId } } : fields });
    return created.key;
  } catch (e) {
    if (!assigneeAccountId || e.status !== 400) throw e;
    const created = await call('POST', route`/rest/api/3/issue`, { fields });
    return created.key;
  }
}

/** Assign an issue; accountId null unassigns it. */
export async function assignIssue(issueKey, accountId) {
  return call('PUT', route`/rest/api/3/issue/${issueKey}/assignee`, { accountId: accountId || null });
}

export async function addComment(issueKey, lines) {
  return call('POST', route`/rest/api/3/issue/${issueKey}/comment`, { body: adf(lines) });
}

/**
 * Run a JQL search and read EVERY page. Jira returns at most 100 issues per page and gives
 * a `nextPageToken` while more remain, so a single call can silently miss issues.
 * `maxPages` is a safety stop (50 pages = 5000 issues) so a bad answer can never loop forever.
 */
export async function searchAll(jql, fields, { pageSize = 100, maxPages = 50 } = {}) {
  const issues = [];
  let nextPageToken;
  for (let page = 0; page < maxPages; page++) {
    const body = { jql, fields, maxResults: pageSize };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await call('POST', route`/rest/api/3/search/jql`, body);
    const got = (res && res.issues) || [];
    issues.push(...got);
    nextPageToken = res && res.nextPageToken;
    if (!nextPageToken || res.isLast === true || !got.length) break;
  }
  return issues;
}

/** Tickets Dispatch created in a space (key and summary), for resuming an interrupted demo load. */
export async function findDispatchIssues(projectKey) {
  const jql = `project = "${String(projectKey).replace(/"/g, '')}" AND labels = "${WORK_ORDER_LABEL}" ORDER BY created ASC`;
  const issues = await searchAll(jql, ['summary']);
  return issues.map((i) => ({ key: i.key, summary: i.fields && i.fields.summary }));
}

/** Current assignee / status / dates of our work orders, straight from Jira (all pages). */
export async function getIssuesState(keys) {
  if (!keys.length) return {};
  const chunks = [];
  for (let i = 0; i < keys.length; i += 100) chunks.push(keys.slice(i, i + 100));
  const pages = await Promise.all(chunks.map((chunk) => searchAll(`key in (${chunk.join(',')})`, ['assignee', 'status', 'created', 'resolutiondate'])));
  const out = {};
  for (const issue of pages.flat()) {
    out[issue.key] = {
      assigneeAccountId: issue.fields.assignee ? issue.fields.assignee.accountId : null,
      statusCategory: issue.fields.status && issue.fields.status.statusCategory ? issue.fields.status.statusCategory.key : 'new',
      created: issue.fields.created,
      resolved: issue.fields.resolutiondate,
    };
  }
  return out;
}
/** JSM SLA cycles for a request (null if not a JSM request or no access). */
export async function getSla(issueKey) {
  try {
    return await call('GET', route`/rest/servicedeskapi/request/${issueKey}/sla`);
  } catch (e) {
    return null;
  }
}
