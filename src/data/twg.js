/**
 * Teamwork Graph context (Forge Preview API).
 *
 * For each technician who is a real site user we ask the graph:
 *   - which Jira work items are assigned to them across ALL spaces
 *     (work outside this maintenance space still takes their time), and
 *   - which teams they belong to.
 * The engine adds that outside workload to each person's day, so the plan
 * reflects the whole organisation, not just this queue.
 *
 * Missing scopes or an unavailable API return empty results; Dispatch then
 * simply plans without the extra context (and says so in the UI).
 */
import api from '@forge/api';

const ASSIGNED = `query dispatch_assignedWork($userId: ID!) {
  atlassianUserAssignedJiraWorkItems(userId: $userId, first: 25) {
    edges { node { __typename ... on JiraWorkItem { id key summary resolvedAt status { name } } } }
  }
}`;

const TEAMS = `query dispatch_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 25) {
    edges { node { __typename ... on AtlassianTeam { id displayName } } }
  }
}`;

const DONE = /done|closed|resolved|cancel|complete/i;
const HOURS_PER_OUTSIDE_ITEM = 0.5; // rough time each open outside item takes from today
const MAX_OUTSIDE_HOURS = 3;

async function query(q, variables) {
  const res = await api.asUser().requestTeamworkGraph(q, variables);
  const text = typeof res.text === 'function' ? await res.text() : JSON.stringify(res);
  let body;
  try { body = JSON.parse(text); } catch (e) { body = null; }
  if (res.status && res.status >= 400) {
    console.error('TWG HTTP', res.status, text.slice(0, 500));
    throw new Error(`Teamwork Graph HTTP ${res.status}: ${text.slice(0, 160)}`);
  }
  if (body && body.errors && body.errors.length) {
    console.error('TWG errors', JSON.stringify(body.errors).slice(0, 500));
    throw new Error(body.errors.map((e) => e.message).join('; '));
  }
  return (body && body.data) || {};
}

const edges = (data, field) => ((data[field] && data[field].edges) || []).map((e) => e.node).filter(Boolean);

/**
 * @param {Array} technicians dataset technicians
 * @param {Array} ownKeys issue keys of this space's work orders (not counted as "outside")
 * @returns {{ ok, fetchedAt, error?, byTech: { [techId]: { outsideOpenItems, outsideHours, sample, teams } } }}
 */
export async function fetchTeamContext(technicians, ownKeys = []) {
  const own = new Set(ownKeys);
  const byTech = {};
  const errors = [];
  await Promise.all(technicians.filter((t) => t.accountId).map(async (t) => {
    const userId = `ari:cloud:identity::user/${t.accountId}`;
    const entry = { outsideOpenItems: 0, outsideHours: 0, sample: [], teams: [] };
    try {
      const items = edges(await query(ASSIGNED, { userId }), 'atlassianUserAssignedJiraWorkItems')
        .filter((n) => n.__typename === 'JiraWorkItem' && !own.has(n.key) && !n.resolvedAt && !(n.status && DONE.test(n.status.name)));
      entry.outsideOpenItems = items.length;
      entry.outsideHours = Math.min(MAX_OUTSIDE_HOURS, items.length * HOURS_PER_OUTSIDE_ITEM);
      entry.sample = items.slice(0, 3).map((n) => `${n.key} ${n.summary || ''}`.trim());
    } catch (e) { errors.push(e.message); }
    try {
      entry.teams = edges(await query(TEAMS, { userId }), 'atlassianUserInTeams')
        .filter((n) => n.__typename === 'AtlassianTeam').map((n) => n.displayName).slice(0, 3);
    } catch (e) { errors.push(e.message); }
    byTech[t.id] = entry;
  }));
  return { ok: errors.length === 0, error: errors[0] || null, fetchedAt: new Date().toISOString(), byTech };
}
