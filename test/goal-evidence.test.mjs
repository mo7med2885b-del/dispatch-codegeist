// Goals and evidence through Execute (run: node test/goal-evidence.test.mjs). No network.
// Execute takes an optional goal, plans for that goal, writes one evidence line on every ticket
// comment, and stores goal, optionsChecked and certificate with the Undo record.
import assert from 'node:assert';
import { actions, service, mock, resetMock, loadDemo, writes, test, finish, KEY } from './service-harness.mjs';
import { solve } from '../src/engine/solver.js';

const { simulate, execute, undo } = actions;
const { handler } = await import('../src/index.js');
const call = (functionKey, payload) => handler({ call: { functionKey, payload }, context: { accountId: 'acc-me', extension: { project: { key: KEY } } } });

/** Every comment Jira received, as plain text. */
const comments = () => mock.calls.filter((c) => c.method === 'POST' && c.path.includes('/comment')).map((c) => JSON.stringify(c.body));
const kv = async (key) => (await import('@forge/kvs')).kvs.get(key);
const withCommas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

await test('evidenceLine: the exact text, and no "Verified" sentence without a certificate', () => {
  const ev = { goal: 'balanced', goalLabel: 'Balanced', optionsChecked: 65341, certificate: true };
  assert.strictEqual(service.evidenceLine(ev), 'Plan chosen from 65,341 options checked (goal: Balanced). Verified: no single move or swap makes it better.');
  assert.strictEqual(service.evidenceLine({ ...ev, certificate: false }), 'Plan chosen from 65,341 options checked (goal: Balanced).');
  assert.strictEqual(service.evidenceLine({ ...ev, optionsChecked: 999 }).slice(0, 29), 'Plan chosen from 999 options ');
});

await test('resolveGoal: ids, labels and spaces work; empty is balanced; unknown lists the goals', () => {
  assert.strictEqual(service.resolveGoal().id, 'balanced');
  assert.strictEqual(service.resolveGoal('  ').id, 'balanced');
  assert.strictEqual(service.resolveGoal('fewest-changes').id, 'fewest-changes');
  assert.strictEqual(service.resolveGoal('Fewest changes').id, 'fewest-changes');
  assert.strictEqual(service.resolveGoal('LEAST_OVERTIME').id, 'least-overtime');
  assert.strictEqual(service.resolveGoal('best match').id, 'best-match');
  for (const bad of ['fastest', 'optimal', {}, 7]) {
    assert.throws(() => service.resolveGoal(bad), /Unknown goal.*balanced \(Balanced\).*fewest-changes.*least-overtime.*best-match/);
  }
});

await test('execute: default goal is balanced; every comment has the evidence line with the real count', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const r = await execute({ scenario: sim.createdScenarioId, context: { accountId: 'acc-me' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.goal, 'balanced');
  assert.strictEqual(r.goalLabel, 'Balanced');
  assert.ok(r.optionsChecked > 1000, `real count, got ${r.optionsChecked}`);
  assert.strictEqual(r.certificate, true);
  const line = `Plan chosen from ${withCommas(r.optionsChecked)} options checked (goal: Balanced). Verified: no single move or swap makes it better.`;
  const all = comments();
  assert.ok(all.length >= r.changed && all.length > 0);
  for (const c of all) assert.ok(c.includes(line), `comment lacks the evidence line: ${c.slice(0, 300)}`);
  assert.match(line, /\d,\d{3}/, 'thousands separators');
  assert.match(r.summary, /Goal: Balanced; [\d,]+ options checked, verified/);
});

await test('execute: lastExecution stores goal, optionsChecked and certificate (also in the UI state)', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const r = await execute({ scenario: sim.createdScenarioId, goal: 'least-overtime' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const last = (await service.getState(KEY)).lastExecution;
  assert.strictEqual(last.goal, 'least-overtime');
  assert.strictEqual(last.goalLabel, 'Least overtime');
  assert.strictEqual(last.optionsChecked, r.optionsChecked);
  assert.strictEqual(last.certificate, true);
  assert.ok(comments().every((c) => c.includes(`(goal: Least overtime)`)));
});

await test('execute: the plan written is the plan for the chosen goal', async () => {
  const outcome = {};
  for (const goal of ['balanced', 'fewest-changes', 'least-overtime', 'best-match']) {
    resetMock(); await loadDemo();
    const sim = await simulate({ techniciansOut: 'James, Olivia', machinesDown: 'Pump #3' });
    // What the engine gives for this goal on the stored data, planned independently of Execute.
    const tree = await kv(`scenarios:${KEY}`);
    const ds = await kv(`dataset:${KEY}`);
    const rules = [...tree.nodes[0].rules, ...tree.nodes.find((n) => n.id === sim.createdScenarioId).rules];
    const expected = solve(ds, rules, Date.now(), { goal });
    const r = await execute({ scenario: sim.createdScenarioId, goal });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.goal, goal);
    assert.strictEqual(r.metrics.after.moved, expected.metrics.after.moved, `${goal}: same number of moves`);
    assert.strictEqual(r.metrics.after.late, expected.metrics.after.late, `${goal}: same late jobs`);
    assert.strictEqual(r.optionsChecked, expected.stats.optionsChecked, `${goal}: same options count`);
    outcome[goal] = r.metrics.after.moved;
  }
  assert.ok(outcome['fewest-changes'] <= outcome.balanced, JSON.stringify(outcome));
});

await test('execute: an unknown goal is refused before anything is written', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const calls = mock.calls.length;
  const r = await execute({ scenario: sim.createdScenarioId, goal: 'fastest' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Unknown goal "fastest".*balanced.*fewest-changes.*least-overtime.*best-match/);
  assert.ok(!/\n\s+at /.test(r.error));
  assert.strictEqual(mock.calls.length, calls, 'no Jira call');
  assert.strictEqual(writes('assignee'), 0);
  assert.strictEqual((await service.getState(KEY)).lastExecution, null);
  // The scenario is still there, so the user can run it with a valid goal.
  assert.strictEqual((await execute({ scenario: sim.createdScenarioId, goal: 'best-match' })).ok, true);
});

await test('page resolver: goal is optional, a bad goal gives { ok:false, error }', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const logged = console.error; console.error = () => {}; // the resolver logs every error it turns into a message
  const bad = await call('executeScenario', { scenarioId: sim.createdScenarioId, goal: 'nope' });
  console.error = logged;
  assert.strictEqual(bad.ok, false);
  assert.match(bad.error, /Unknown goal "nope"/);
  assert.strictEqual(writes('assignee'), 0);
  const good = await call('executeScenario', { scenarioId: sim.createdScenarioId, goal: 'fewest-changes' });
  assert.strictEqual(good.ok, true, JSON.stringify(good));
  assert.strictEqual(good.data.goal, 'fewest-changes');
  assert.strictEqual(good.data.certificate, true);
  assert.ok(good.data.optionsChecked > 1000);
  // No goal at all still works (balanced): run a second plan after undo.
  assert.strictEqual((await call('undoLastExecution', {})).ok, true);
  const sim2 = await simulate({ techniciansOut: 'Liam' });
  const plain = await call('executeScenario', { scenarioId: sim2.createdScenarioId });
  assert.strictEqual(plain.ok, true, JSON.stringify(plain));
  assert.strictEqual(plain.data.goal, 'balanced');
});

await test('undo after a goal execute restores everything and keeps the record of the goal', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const r = await execute({ scenario: sim.createdScenarioId, goal: 'fewest-changes' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const u = await undo({});
  assert.strictEqual(u.ok, true, JSON.stringify(u));
  assert.strictEqual(u.restored, r.changed);
  const last = (await service.getState(KEY)).lastExecution;
  assert.strictEqual(last.undoable, false);
  assert.strictEqual(last.goal, 'fewest-changes');
  // Undo comments say what was withdrawn; they do not claim a plan was chosen.
  assert.ok(comments().filter((c) => c.includes('Dispatch undo')).every((c) => !c.includes('Plan chosen from')));
});

await test('execute: nothing to change still reports the goal and the evidence', async () => {
  resetMock(); await loadDemo();
  const r = await execute({ scenario: 'Today', goal: 'best-match' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  if (r.nothingToChange) {
    assert.strictEqual(r.goal, 'best-match');
    assert.ok(r.optionsChecked > 0);
    assert.strictEqual(typeof r.certificate, 'boolean');
  }
  const again = await execute({ scenario: 'Today', goal: 'best-match' });
  assert.strictEqual(again.nothingToChange, true, JSON.stringify(again));
  assert.strictEqual(again.goal, 'best-match');
  assert.ok(again.optionsChecked > 0);
  assert.strictEqual(typeof again.certificate, 'boolean');
});

finish('goals and evidence through execute');
