// Rovo action / MCP tool "dispatch-stress-test" (run: node test/stress-action.test.mjs). No network.
import assert from 'node:assert';
import { actions, service, mock, resetMock, loadDemo, test, finish, KEY } from './service-harness.mjs';
import { buildDemoDataset } from '../src/data/seed.js';
import { listStressScenarios, runStressScenario } from '../src/engine/stress.js';

const { stressTest } = actions;

/** The cooling service company (36 technicians, 42 machines), stored like a loaded demo. */
async function loadCooling() {
  const { kvs } = await import('@forge/kvs');
  const ds = buildDemoDataset([], Date.now());
  await kvs.set(`dataset:${KEY}`, ds);
  await kvs.set('settings:activeProject', KEY);
  return ds;
}
const treeOf = async () => (await service.getState(KEY)).nodes;

await test('normal run on the cooling demo: counts match the engine, names not ids', async () => {
  resetMock(); const ds = await loadCooling();
  const t0 = Date.now();
  const r = await stressTest({});
  assert.ok(Date.now() - t0 < 10000, 'far below the 25 s Forge limit');
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const all = listStressScenarios(ds).map((s) => runStressScenario(ds, s, Date.now()));
  assert.strictEqual(r.scenarios, ds.technicians.length + ds.machines.length);
  assert.strictEqual(r.scenarios, all.length);
  assert.strictEqual(r.safe + r.watch + r.danger, r.scenarios);
  assert.strictEqual(r.danger, all.filter((x) => x.verdict === 'danger').length);
  assert.strictEqual(r.watch, all.filter((x) => x.verdict === 'watch').length);
  assert.strictEqual(r.optionsChecked, all.reduce((s, x) => s + x.optionsChecked, 0), 'options are the real sum');
  assert.ok(r.danger >= 2, 'the demo has danger days');
  // compact: worst has 3 entries, not one row per scenario
  assert.strictEqual(r.worst.length, 3);
  assert.deepStrictEqual(Object.keys(r.worst[0]).sort(), ['criticalLateAfter', 'flags', 'kind', 'label', 'lateAfter', 'moved', 'unassigned', 'verdict']);
  assert.strictEqual(r.worst[0].verdict, 'danger');
  assert.ok(r.worst[0].flags.length <= 2);
  assert.ok(r.worst[0].criticalLateAfter >= 1);
  assert.ok(JSON.stringify(r).length < 4000, 'compact answer');
  // controls: only two certified people, reported by name
  const controls = r.singlePointsOfFailure.find((x) => x.skill === 'controls');
  assert.ok(controls, 'controls is a thin skill');
  assert.strictEqual(controls.people.length, 2);
  for (const n of controls.people) assert.ok(ds.technicians.some((t) => t.name === n), `${n} is a technician name`);
  assert.ok(controls.people.every((n) => !/^T\d+$/.test(n)), 'names, not ids');
  assert.ok(controls.machines >= 1);
  assert.deepStrictEqual(r.tree, { added: [] });
  // one plain line
  assert.match(r.summary, new RegExp(`^${r.scenarios} failures simulated, [\\d,]+ options checked: ${r.danger} danger, ${r.watch} watch, ${r.safe} safe\\.`));
  assert.match(r.summary, /Only 2 people are certified for controls work \(/);
  assert.ok(!/optimal|million/i.test(r.summary));
  assert.strictEqual((await treeOf()).length, 1, 'a plain run changes nothing');
  assert.strictEqual(r.space, KEY);
  console.log(`      ${r.summary}`);
});

await test('the same answer twice (deterministic) and top is limited to 5', async () => {
  resetMock(); await loadCooling();
  const a = await service.runStressTest(KEY, { top: 9 });
  const b = await service.runStressTest(KEY, { top: 9 });
  assert.strictEqual(a.worst.length, 5);
  assert.deepStrictEqual(a, b);
  assert.strictEqual((await service.runStressTest(KEY, { top: 'x' })).worst.length, 3, 'bad top falls back to 3');
  assert.strictEqual((await service.runStressTest(KEY, { top: 1 })).worst.length, 1);
});

await test('today rules are respected: someone already out is not a scenario', async () => {
  resetMock(); const ds = await loadCooling();
  await service.setTodayRules(KEY, [{ type: 'techOut', techId: ds.technicians[0].id }]);
  const r = await service.runStressTest(KEY, {});
  assert.strictEqual(r.scenarios, ds.technicians.length + ds.machines.length - 1);
});

await test('addToTree: adds the 3 worst danger cases as stress branches, once', async () => {
  resetMock(); await loadCooling();
  const r = await stressTest({ addToTree: true });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.tree.added.length, 3);
  assert.deepStrictEqual(r.tree.added, r.worst.map((w) => w.label), 'the worst first');
  assert.match(r.summary, /Added to the scenario tree: /);
  const nodes = await treeOf();
  assert.strictEqual(nodes.length, 4);
  const stress = nodes.filter((n) => n.createdBy === 'stress');
  assert.strictEqual(stress.length, 3);
  assert.ok(stress.every((n) => n.parentId === 'root'));
  assert.deepStrictEqual(stress.map((n) => n.label).sort(), r.tree.added.slice().sort());
  // the branch really is the failure: its plan has a critical late job
  const plan = await service.runScenario(KEY, stress[0].id);
  assert.ok(plan.metrics.after.criticalLate >= 1);
  // asking again: the same cases are not added twice, and Today is full, so say so
  const again = await stressTest({ addToTree: true });
  assert.strictEqual(again.ok, true);
  assert.deepStrictEqual(again.tree.added, []);
  assert.match(again.tree.note, /already/);
  assert.strictEqual((await treeOf()).length, 4);
});

await test('addToTree skips what is already there and fills only free slots', async () => {
  resetMock(); await loadCooling();
  const first = await service.runStressTest(KEY, {});
  const worstTech = first.worst[0];
  // a user branch for the worst case already exists
  const ds = await service.requireDataset(KEY);
  const sc = listStressScenarios(ds).find((s) => s.label === worstTech.label);
  await service.createScenario(KEY, { parentId: 'root', label: 'My own', rules: sc.rules, createdBy: 'user' });
  const r = await service.runStressTest(KEY, { addToTree: true, top: 3 });
  assert.ok(!r.tree.added.includes(worstTech.label), 'already in the tree');
  assert.strictEqual(r.tree.added.length, 2, 'only two slots were free');
  assert.match(r.tree.note, /Only 2 free branch/);
  assert.strictEqual((await treeOf()).length, 4);
});

await test('addToTree with a full tree: no error, nothing added, note says so, nothing deleted', async () => {
  resetMock(); const ds = await loadCooling();
  for (const t of ds.technicians.slice(0, 3)) await service.createScenario(KEY, { parentId: 'root', rules: [{ type: 'techMaxJobs', techId: t.id, max: 4 }], createdBy: 'rovo' });
  const before = (await treeOf()).map((n) => n.id);
  const r = await stressTest({ addToTree: 'true' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.tree.added, []);
  assert.match(r.tree.note, /already has 3 what-if branches/);
  assert.match(r.summary, /already has 3 what-if branches/);
  assert.deepStrictEqual((await treeOf()).map((n) => n.id), before, 'nothing added, nothing removed');
});

await test('no data: friendly message like the other actions', async () => {
  resetMock();
  for (const call of [stressTest({}), stressTest(undefined), stressTest(null), stressTest({ addToTree: true })]) {
    const r = await call;
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /load the demo data first/i);
  }
  assert.strictEqual(mock.calls.length, 0);
  await loadCooling();
  const r = await stressTest({ space: 'NOPE' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /No Dispatch data in space "NOPE".*"FAC"/);
});

await test('bad payload: readable errors, nothing is added', async () => {
  resetMock(); await loadCooling();
  for (const bad of ['yes please', 42, ['a'], true]) {
    const r = await stressTest(bad);
    assert.strictEqual(r.ok, false);
    assert.ok(r.error && !/\n\s+at /.test(r.error));
  }
  const r = await stressTest({ addToTree: 'maybe' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /addToTree must be true or false/);
  assert.strictEqual((await treeOf()).length, 1);
  // friendly spellings work
  assert.strictEqual((await stressTest({ addToTree: 'no' })).tree.added.length, 0);
  assert.strictEqual((await stressTest({ addToTree: '' })).ok, true);
  assert.strictEqual((await stressTest({ addToTree: false, space: 'fac' })).ok, true);
});

await test('storage down: readable error, no stack trace', async () => {
  resetMock(); await loadCooling(); mock.kvFail = true;
  const r = await stressTest({});
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /KVS is unavailable/);
});

await test('small fixture site (6 people) works too', async () => {
  resetMock(); await loadDemo();
  const r = await stressTest({});
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.scenarios, 16);
  assert.ok(r.worst.length >= 1);
});

finish('stress-test action');
