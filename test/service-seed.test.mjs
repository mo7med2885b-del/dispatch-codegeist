// Jira realism for the 36-technician demo (run: node test/service-seed.test.mjs). No network.
//  - seedDemo works in steps (Forge stops a function after 25 s), resumes, never duplicates;
//  - Jira search is read page by page (all ~119 work orders are seen);
//  - Execute with technicians that have no linked Jira user: comment only, plan kept, Undo correct;
//  - Setup works for 36 technicians.
import assert from 'node:assert';
import { service, mock, resetMock, writes, test, finish, KEY } from './service-harness.mjs';

const { kvs } = await import('@forge/kvs');

/** `n` fake Jira users that can be assigned (sorted by name, so user i becomes technician i). */
const fakeUsers = (n) => Array.from({ length: n }, (_, i) => ({ accountId: `acc-${String(i + 1).padStart(2, '0')}`, displayName: `User ${String(i + 1).padStart(2, '0')}`, accountType: 'atlassian', active: true }));
const commentsOn = (key) => mock.calls.filter((c) => c.method === 'POST' && c.path.includes(`/issue/${key}/comment`));

/** Load the demo through seedDemo, calling it again until it says done (like the UI does). */
async function seedAll(opts) {
  let r;
  let calls = 0;
  do { r = await service.seedDemo(KEY, opts); calls++; assert.ok(calls < 60, 'seedDemo never finishes'); } while (!r.done);
  return { ...r, calls };
}

await test('seed: one-batch calls resume until done, create each ticket once, link up to 36 people', async () => {
  resetMock(); mock.users = fakeUsers(40);
  const first = await service.seedDemo(KEY, { budgetMs: 0 });
  assert.strictEqual(first.done, false);
  assert.ok(first.created > 0 && first.created < first.total, JSON.stringify(first));
  const state = await service.getState(KEY);
  assert.deepStrictEqual([state.ready, state.seeding.created], [false, first.created], 'getState reports the progress');
  const r = await seedAll({ budgetMs: 0 });
  assert.ok(r.calls > 5, 'several calls were needed');
  assert.ok(r.total >= 115 && r.total <= 125, `total ${r.total}`);
  assert.strictEqual(mock.created, r.total, 'one ticket per work order, no duplicates');
  assert.strictEqual(Object.keys(mock.issues).length, r.total);
  assert.deepStrictEqual([r.technicians, r.mappedToUsers], [36, 36], 'at most 36 people are linked even if the site has 40');
  assert.strictEqual(await kvs.get(`seedprogress:${KEY}`), undefined, 'progress is removed when done');
  const ready = await service.getState(KEY);
  assert.strictEqual(ready.ready, true);
  assert.strictEqual(ready.workOrders.length, r.total);
  assert.ok(ready.workOrders.every((w) => /^FAC-\d+$/.test(w.id)), 'work orders carry their real Jira keys');
  assert.strictEqual(new Set(ready.workOrders.map((w) => w.id)).size, r.total);
  assert.strictEqual(writes('assignee'), 0, 'tickets are assigned when created, no second request');
  assert.ok(Object.values(mock.issues).filter((i) => i.assignee).length === r.total, 'every ticket has its owner');
  await assert.rejects(() => service.seedDemo(KEY), /already loaded/);
});

await test('seed: a normal call finishes the whole demo (fast Jira)', async () => {
  resetMock(); mock.users = fakeUsers(5);
  const r = await service.seedDemo(KEY);
  assert.strictEqual(r.done, true);
  assert.strictEqual(r.mappedToUsers, 5);
  assert.strictEqual(mock.created, r.total);
  const assigned = Object.values(mock.issues).filter((i) => i.assignee).length;
  assert.ok(assigned > 0 && assigned < r.total, `${assigned} tickets assigned, the rest belong to technicians without a Jira user`);
});

await test('seed: a site with no extra users still loads (nobody linked)', async () => {
  resetMock(); mock.users = [];
  const r = await seedAll();
  assert.strictEqual(r.mappedToUsers, 0);
  assert.strictEqual(Object.values(mock.issues).filter((i) => i.assignee).length, 0);
});

await test('seed: a call that died mid-batch is resumed without duplicates', async () => {
  resetMock(); mock.users = fakeUsers(3);
  // Progress cannot be saved after the first batch: the function "dies" with tickets created but unknown.
  let saves = 0;
  mock.kvFailSet = (k) => k.startsWith('seedprogress') && ++saves >= 2;
  await assert.rejects(() => service.seedDemo(KEY, { budgetMs: 0 }), /KVS write failed/);
  const orphans = mock.created;
  assert.ok(orphans > 0);
  mock.kvFailSet = null;
  const busy = await service.seedDemo(KEY);
  assert.strictEqual(busy.busy, true, 'the dead call still holds its lock for a short time');
  const p = await kvs.get(`seedprogress:${KEY}`);
  p.lockUntil = 0; // the lock runs out
  await kvs.set(`seedprogress:${KEY}`, p);
  const r = await seedAll({ budgetMs: 0 });
  assert.strictEqual(mock.created, r.total, `created ${mock.created}, expected ${r.total}: the orphans were adopted`);
  const summaries = Object.values(mock.issues).map((i) => i.summary);
  assert.strictEqual(summaries.length, r.total);
});

await test('seed: tickets of an earlier demo (kept after reset) are not adopted by the new one', async () => {
  resetMock(); mock.users = fakeUsers(2);
  const a = await seedAll();
  await service.resetDemo(KEY);
  const before = mock.created;
  const b = await seedAll({ budgetMs: 0 });
  assert.strictEqual(mock.created, before + b.total, 'a fresh set of tickets');
  assert.strictEqual(a.total, b.total);
});

await test('seed: a Jira error stops with a readable message, saves progress, and a retry continues', async () => {
  resetMock(); mock.users = fakeUsers(2);
  let n = 0;
  mock.failOn = (method, path) => (method === 'POST' && path.endsWith('/rest/api/3/issue') && ++n === 15 ? 503 : null);
  await assert.rejects(() => service.seedDemo(KEY, { budgetMs: 0 }).then(() => service.seedDemo(KEY, { budgetMs: 0 })), /Jira is having problems \(503\)/);
  mock.failOn = null;
  const kept = mock.created;
  const r = await seedAll({ budgetMs: 0 });
  assert.ok(mock.created >= r.total && mock.created <= r.total + 12, 'at most the failed batch is repeated');
  assert.ok(kept > 0);
  assert.strictEqual(Object.values(mock.issues).length, mock.created);
});

await test('sync: Jira search is read page by page, so all work orders are seen', async () => {
  resetMock(); mock.users = fakeUsers(36);
  const r = await seedAll();
  mock.searchPageSize = 25; // Jira may return fewer issues than asked for
  // People change assignees in Jira: the LAST tickets (beyond the first pages) must be noticed too.
  const keys = Object.keys(mock.issues);
  const last = keys.slice(-10);
  for (const k of last) mock.issues[k].assignee = 'acc-36';
  mock.searches.length = 0;
  const state = await service.getState(KEY);
  assert.strictEqual(state.workOrders.length, r.total);
  const t36 = state.technicians.find((t) => t.accountId === 'acc-36');
  for (const k of last) assert.strictEqual(state.workOrders.find((w) => w.id === k).assigneeTechId, t36.id, `${k} not synced`);
  const pages = mock.searches.filter((s) => s.jql.startsWith('key in'));
  assert.ok(pages.length >= Math.ceil(r.total / 25), `${pages.length} search pages`);
  assert.ok(pages.some((s) => s.from > 0), 'a later page was requested');
  assert.strictEqual(pages.reduce((n, s) => n + s.returned, 0), r.total, 'every work order came back');
});

await test('users: a site with more than 50 people is read completely', async () => {
  resetMock(); mock.users = fakeUsers(60);
  assert.strictEqual((await service.listAssignableUsers(KEY)).length, 60);
});

// ------------------------------------------------------------ Execute with unlinked technicians
/** Demo with only 3 technicians linked to Jira users; T1 is out all day. Returns the scenario id. */
async function demoWithThreeLinked() {
  resetMock(); mock.users = fakeUsers(3);
  await seedAll();
  const node = await service.createScenario(KEY, { label: 'T1 is out', rules: [{ type: 'techOut', techId: 'T1' }] });
  return node.id;
}

await test('execute: linked technicians are reassigned in Jira, the others get a comment only; the plan is kept', async () => {
  const scenario = await demoWithThreeLinked();
  const before = await service.getState(KEY);
  const owner0 = Object.fromEntries(before.workOrders.map((w) => [w.id, w.assigneeTechId]));
  const plan = await service.runScenario(KEY, scenario);
  const moves = plan.jobs.filter((j) => j.moved);
  const linked = new Set(before.technicians.filter((t) => t.accountId).map((t) => t.id));
  const wantAssigned = moves.filter((j) => linked.has(j.toTechId)).length;
  assert.ok(wantAssigned > 0 && wantAssigned < moves.length, `${wantAssigned} of ${moves.length} moves go to linked people`);

  const assignBefore = writes('assignee');
  const res = await service.executeScenario(KEY, scenario, 'acc-me');
  assert.strictEqual(res.failed, 0);
  assert.strictEqual(res.changed, moves.length);
  assert.strictEqual(res.reassigned, wantAssigned);
  assert.strictEqual(res.commentedOnly, moves.length - wantAssigned);
  assert.strictEqual(res.reassigned + res.commentedOnly, res.changed);
  assert.strictEqual(writes('assignee') - assignBefore, res.reassigned, 'the Jira assignee changes only for linked technicians');
  for (const r of res.results) {
    const comments = commentsOn(r.key);
    assert.strictEqual(comments.length, 1, `${r.key} gets exactly one comment`);
    const text = JSON.stringify(comments[0].body);
    assert.ok(text.includes('Why:'), 'the reason is in the comment');
    assert.ok(text.includes(r.to), `${r.key}: the comment names ${r.to}`);
    if (r.commentOnly) assert.ok(/not linked to a Jira user/.test(text), 'the comment says why the assignee is unchanged');
  }

  // Loading the page again must not undo the recorded plan (Jira still shows the old assignee).
  const after = await service.getState(KEY);
  for (const j of moves) assert.strictEqual(after.workOrders.find((w) => w.id === j.id).assigneeTechId, j.toTechId, `${j.id} plan was lost`);
  assert.strictEqual(after.lastExecution.reassigned, res.reassigned);
  assert.strictEqual(after.lastExecution.commentedOnly, res.commentedOnly);

  // Undo: assignees go back for linked ones only, comment-only plans are withdrawn.
  const assignMid = writes('assignee');
  const u = await service.undoLastExecution(KEY);
  assert.strictEqual(u.restored, res.changed);
  assert.strictEqual(u.reassignedBack, res.reassigned);
  assert.strictEqual(u.planWithdrawn, res.commentedOnly);
  assert.strictEqual(writes('assignee') - assignMid, res.reassigned, 'Undo writes the assignee only where Execute did');
  const restored = await service.getState(KEY);
  for (const w of restored.workOrders) assert.strictEqual(w.assigneeTechId, owner0[w.id], `${w.id} is not back with its first owner`);
  for (const j of moves) {
    const t = before.technicians.find((x) => x.id === j.fromTechId);
    assert.strictEqual(mock.issues[j.id].assignee, t.accountId || null, `${j.id}: Jira assignee after Undo`);
  }
  await assert.rejects(() => service.undoLastExecution(KEY), /Nothing to undo/);
});

await test('execute: if someone changes the assignee in Jira after a comment-only plan, Jira wins', async () => {
  const scenario = await demoWithThreeLinked();
  const res = await service.executeScenario(KEY, scenario, 'acc-me');
  const only = res.results.find((r) => r.commentOnly);
  assert.ok(only, 'a comment-only ticket exists');
  mock.issues[only.key].assignee = 'acc-02'; // a person takes the ticket in Jira
  const s = await service.getState(KEY);
  const w = s.workOrders.find((x) => x.id === only.key);
  assert.strictEqual(w.assigneeTechId, s.technicians.find((t) => t.accountId === 'acc-02').id);
  assert.strictEqual(w.plannedOnly, undefined);
});

await test('execute: a failed comment on a comment-only ticket means no change for that ticket', async () => {
  const scenario = await demoWithThreeLinked();
  mock.failOn = (method, path) => (method === 'POST' && path.includes('/comment') ? 403 : null);
  const res = await service.executeScenario(KEY, scenario, 'acc-me').catch((e) => e);
  // Linked reassignments still happen; comment-only tickets are reported as failed and not recorded.
  assert.ok(!(res instanceof Error), res && res.message);
  assert.ok(res.failed > 0 && res.commentedOnly === 0, JSON.stringify({ f: res.failed, c: res.commentedOnly }));
  mock.failOn = null;
  const s = await service.getState(KEY);
  const failedKeys = res.results.filter((r) => !r.ok).map((r) => r.key);
  const plan = await service.runScenario(KEY, 'Today');
  assert.ok(failedKeys.every((k) => s.workOrders.find((w) => w.id === k).assigneeTechId !== null));
  // Tickets still owned by the person who is out must still be moved. Optional moves may be dropped:
  // the re-plan keeps today's owners when that costs no more.
  const stillOut = failedKeys.filter((k) => s.workOrders.find((w) => w.id === k).assigneeTechId === 'T1');
  assert.ok(stillOut.length > 0);
  assert.ok(stillOut.every((k) => plan.jobs.find((j) => j.id === k).moved), 'the unfinished moves are still to do');
  assert.strictEqual(plan.metrics.after.late, 0);
});

// ------------------------------------------------------------ Setup with 36 technicians
await test('setup: 36 technicians can be linked in one call; duplicates and unknown types are refused', async () => {
  resetMock(); mock.users = fakeUsers(40);
  await seedAll();
  const s0 = await service.getState(KEY);
  assert.strictEqual(s0.technicians.length, 36);
  mock.calls.length = 0;
  const users = mock.users.slice().sort((a, b) => (a.displayName < b.displayName ? 1 : -1)); // reversed on purpose
  await service.updateSetup(KEY, { technicians: s0.technicians.map((t, i) => ({ id: t.id, accountId: users[i].accountId })) });
  assert.strictEqual(mock.calls.filter((c) => c.path.includes('/user/assignable')).length, 1, 'people are read once');
  const s1 = await service.getState(KEY);
  assert.strictEqual(new Set(s1.technicians.map((t) => t.accountId)).size, 36);

  await assert.rejects(() => service.updateSetup(KEY, { technicians: [{ id: 'T1', accountId: s1.technicians[1].accountId }] }), /linked to the same Jira user/);
  // A swap of two people in one call is fine.
  await service.updateSetup(KEY, { technicians: [{ id: 'T1', accountId: s1.technicians[1].accountId }, { id: 'T2', accountId: s1.technicians[0].accountId }] });
  await service.updateSetup(KEY, { technicians: [{ id: 'T5', certs: ['chiller', 'controls'], location: 'Northside Hospital', shiftHours: 10 }] });
  const s2 = await service.getState(KEY);
  const t5 = s2.technicians.find((t) => t.id === 'T5');
  assert.deepStrictEqual([t5.certs, t5.location, t5.shiftHours], [['chiller', 'controls'], 'Northside Hospital', 10]);
  await assert.rejects(() => service.updateSetup(KEY, { technicians: [{ id: 'T5', certs: ['pump'] }] }), /Unknown machine type/);
  await service.updateSetup(KEY, { technicians: [{ id: 'T36', accountId: null }] });
  assert.strictEqual((await service.getState(KEY)).technicians.find((t) => t.id === 'T36').accountId, null);
});

finish('service seed, sync and execute');
