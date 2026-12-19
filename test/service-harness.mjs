// Shared setup for the service/action tests: no network, no Forge runtime.
// Importing this file redirects @forge/api and @forge/kvs to in-memory stubs.
import { register } from 'node:module';

globalThis.__dispatchMock = { kv: new Map(), calls: [], assignee: {}, created: 0, failOn: null, kvFail: false, kvFailSet: null, issues: {}, users: [], searchPageSize: 100, searches: [] };
register('./service-loader.mjs', import.meta.url);

// The fake Teamwork Graph answers 403 on purpose; keep that expected log line out of the output.
const realError = console.error;
console.error = (...a) => { if (!String(a[0]).startsWith('TWG')) realError(...a); };

export const mock = globalThis.__dispatchMock;
export const actions = await import('../src/actions.js');
export const service = await import('../src/service.js');
export const { buildDemoDataset } = await import('./fixtures/seed-factory.js');

const NAMES = ['Emma', 'James', 'Liam', 'Olivia', 'Jack', 'Mia'];
export const KEY = 'FAC';

/** Empty everything: a freshly installed app. */
export function resetMock() {
  mock.kv.clear();
  mock.calls.length = 0;
  mock.assignee = {};
  mock.issues = {};
  mock.users = [];
  mock.searchPageSize = 100;
  mock.searches = [];
  mock.created = 0;
  mock.failOn = null;
  mock.kvFail = false;
  mock.kvFailSet = null;
}

/** Put the demo dataset (technicians linked to fake Jira users) into storage. */
export async function loadDemo(projectKey = KEY) {
  const { kvs } = await import('@forge/kvs');
  const ds = buildDemoDataset(NAMES.map((n) => ({ accountId: `acc-${n.toLowerCase()}`, displayName: n })), Date.now());
  await kvs.set(`dataset:${projectKey}`, ds);
  await kvs.set('settings:activeProject', projectKey);
  return ds;
}

/** Count Jira write calls of one kind, e.g. writes('assignee'). */
export const writes = (what) => mock.calls.filter((c) => c.method !== 'GET' && c.path.includes(what)).length;

let failures = 0;
/** Tiny test runner: prints one line per case and sets the exit code. */
export async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failures++; console.log(`FAIL ${name}\n     ${e && e.stack ? e.stack.split('\n').filter((l) => !l.includes('service-harness')).slice(0, 5).join('\n     ') : e}`); }
}
export function finish(label) {
  if (failures) { console.log(`${failures} failed: ${label}`); process.exit(1); }
  console.log(`OK: ${label}`);
}
