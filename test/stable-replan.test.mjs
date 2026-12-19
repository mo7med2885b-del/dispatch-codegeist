// Stable re-plans (run: node test/stable-replan.test.mjs)
// After a plan is executed it becomes the new "Today". Solving again right away must move
// 0 jobs (a fixed point), and the cost of the plan must never go up when the owners are kept.
import assert from 'node:assert';
import { buildDemoDataset, HERO_RULES } from '../src/data/seed.js';
import { solve } from '../src/engine/solver.js';
import { NOW, test, done } from './helpers.mjs';

/**
 * What the app does after Execute (see executeScenario): every planned job gets its new owner,
 * breakdown jobs become real tickets, and Today keeps the people rules but drops machine failures.
 */
function afterExecute(ds, rules, res) {
  const owner = new Map(res.jobs.map((j) => [j.id, j.toTechId]));
  const workOrders = ds.workOrders.map((w) => ({ ...w, assigneeTechId: owner.has(w.id) ? owner.get(w.id) : w.assigneeTechId }));
  for (const j of res.jobs.filter((x) => x.synthetic)) {
    const m = ds.machines.find((x) => x.id === j.machineId);
    workOrders.push({
      id: `TICKET-${j.machineId}`, title: j.title, machineId: j.machineId, criticality: 'critical',
      estHours: m.type === 'electrical' ? 2 : 3, dueAt: Date.parse(j.dueAt), status: 'open', assigneeTechId: j.toTechId,
    });
  }
  return { ds: { ...ds, workOrders }, rules: rules.filter((r) => r.type !== 'machineDown') };
}

const ds = buildDemoDataset([], NOW);
const out = (id) => [{ type: 'techOut', techId: id }];
const CASES = [
  ['baseline', []],
  ['hero scenario', HERO_RULES(ds)],
  // T5, T6 and T8 moved 3 or 4 jobs on the second solve before the warm-start comparison existed.
  ['T5 out', out('T5')], ['T6 out', out('T6')], ['T8 out', out('T8')],
  ['T20 out', out('T20')], ['T30 out', out('T30')], ['T35 out (controls, danger day)', out('T35')],
  ['one machine fails', [{ type: 'machineDown', machineId: ds.machines[3].id }]],
];

for (const [name, rules] of CASES) {
  test(`second solve after Execute moves 0 jobs: ${name}`, () => {
    const first = solve(ds, rules, NOW);
    let state = afterExecute(ds, rules, first);
    let prev = first;
    for (let round = 1; round <= 3; round++) {
      const again = solve(state.ds, state.rules, NOW);
      assert.strictEqual(again.moves.length, 0, `solve ${round + 1} moved ${again.moves.length} jobs`);
      // Same late / unassigned numbers as the plan that was executed.
      assert.strictEqual(again.metrics.after.late, prev.metrics.after.late);
      assert.strictEqual(again.metrics.after.unassigned, prev.metrics.after.unassigned);
      prev = again;
      state = afterExecute(state.ds, state.rules, again);
    }
  });
}

test('keeping the current owners is never worse: the plan cost does not go up on a re-plan', () => {
  const first = solve(ds, out('T5'), NOW);
  const state = afterExecute(ds, out('T5'), first);
  const again = solve(state.ds, state.rules, NOW);
  // The same jobs with the same owners: the cost can only drop by the "moved" charge of the first plan.
  assert(again.stats.planCost <= first.stats.planCost + 1e-6, `${again.stats.planCost} > ${first.stats.planCost}`);
});

test('determinism holds with the warm-start comparison', () => {
  const a = solve(ds, out('T6'), NOW);
  const b = solve(ds, out('T6'), NOW);
  assert.deepStrictEqual(a, b);
});

done('stable re-plan tests');
