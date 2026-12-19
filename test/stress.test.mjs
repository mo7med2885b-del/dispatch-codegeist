// Tests for the stress runner (run: node test/stress.test.mjs)
import assert from 'node:assert';
import { buildDemoDataset } from './fixtures/seed-factory.js';
import { listStressScenarios, runStressScenario, coverageGaps, summarizeStress, runStress } from '../src/engine/stress.js';
import { makeBigSite, BIG_NOW } from './big-site.mjs';
import { HOUR, NOW, test, done } from './helpers.mjs';

/**
 * Small hand-made site:
 *  - Amy (pump, hvac), Ben (pump), Cy (electrical)
 *  - hvac and electrical each have ONE certified person, forklift has NOBODY
 */
function tinySite() {
  const tech = (id, name, certs) => ({ id, name, certs, location: 'North', shiftHours: 8 });
  const job = (id, machineId, due, extra = {}) => ({ id, title: id, machineId, estHours: 1, dueAt: NOW + due * HOUR, status: 'open', ...extra });
  return {
    technicians: [tech('A', 'Amy', ['pump', 'hvac']), tech('B', 'Ben', ['pump']), tech('C', 'Cy', ['electrical'])],
    machines: [
      { id: 'P1', name: 'Pump 1', type: 'pump', criticality: 'normal', location: 'North' },
      { id: 'P2', name: 'Pump 2', type: 'pump', criticality: 'normal', location: 'North' },
      { id: 'H1', name: 'Chiller', type: 'hvac', criticality: 'normal', location: 'North' },
      { id: 'E1', name: 'Switchboard', type: 'electrical', criticality: 'critical', location: 'North' },
      { id: 'F1', name: 'Forklift', type: 'forklift', criticality: 'normal', location: 'North' },
      { id: 'F2', name: 'Forklift 2', type: 'forklift', criticality: 'normal', location: 'North' },
    ],
    workOrders: [job('W1', 'P1', 8, { assigneeTechId: 'B' }), job('W2', 'P2', 8, { assigneeTechId: 'A' }), job('W3', 'E1', 8, { assigneeTechId: 'C' })],
    history: [],
  };
}

test('scenario list: one per technician and one per machine', () => {
  const demo = buildDemoDataset([], NOW);
  const list = listStressScenarios(demo);
  assert.strictEqual(list.length, demo.technicians.length + demo.machines.length);
  assert.strictEqual(list.filter((s) => s.kind === 'techOut').length, demo.technicians.length);
  assert.strictEqual(list.filter((s) => s.kind === 'machineDown').length, demo.machines.length);
  assert.strictEqual(new Set(list.map((s) => s.id)).size, list.length, 'ids are unique');
  for (const s of list) {
    assert.strictEqual(s.rules.length, 1);
    assert.strictEqual(s.rules[0].type, s.kind);
    assert(typeof s.label === 'string' && s.label.length > 0);
  }
  assert.strictEqual(list[0].label, `${demo.technicians[0].name} is out`);
  assert.strictEqual(listStressScenarios(makeBigSite(6)).length, 36 + 60);
  assert.deepStrictEqual(listStressScenarios({ technicians: [], machines: [] }), []);
});

test('a scenario result has the documented shape and is deterministic', () => {
  const demo = buildDemoDataset([], NOW);
  const s = listStressScenarios(demo)[1];
  const r = runStressScenario(demo, s, NOW);
  for (const k of ['id', 'kind', 'label', 'rules', 'metrics', 'flags', 'movedCount', 'optionsChecked', 'severity', 'verdict']) assert(k in r, `missing ${k}`);
  assert(r.metrics.before && r.metrics.after);
  assert(r.optionsChecked > 0);
  assert(['safe', 'watch', 'danger'].includes(r.verdict));
  assert.strictEqual(r.movedCount, r.metrics.after.moved);
  assert.deepStrictEqual(runStressScenario(demo, s, NOW), r);
});

test('severity follows the documented weights; verdict follows the thresholds', () => {
  const demo = buildDemoDataset([], BIG_NOW);
  const { results } = runStress(demo, BIG_NOW);
  for (const r of results) {
    const a = r.metrics.after;
    const expected = a.criticalLate * 1000 + a.late * 100 + a.unassigned * 30 + r.movedCount * 3 + a.overtimeHours;
    assert(Math.abs(r.severity - expected) < 0.06, `${r.id}: severity ${r.severity} vs ${expected}`);
    if (a.criticalLate > 0 || a.unassigned > 0) assert.strictEqual(r.verdict, 'danger', r.id);
    else if (a.late > 0) assert.strictEqual(r.verdict, 'watch', r.id);
    else assert(['safe', 'watch'].includes(r.verdict), r.id);
  }
});

test('danger when nobody can do a job, watch when only a normal job is late, safe otherwise', () => {
  const ds = tinySite();
  const run = (rules) => runStressScenario(ds, { id: 'x', kind: 'techOut', label: 'x', rules }, NOW);
  const safe = run([]);
  assert.strictEqual(safe.verdict, 'safe');
  // Cy is the only electrician: the critical switchboard job has nobody -> danger
  const danger = run([{ type: 'techOut', techId: 'C' }]);
  assert.strictEqual(danger.verdict, 'danger');
  assert(danger.metrics.after.unassigned >= 1);
  // a normal job whose SLA is already impossible -> watch
  const tight = tinySite();
  tight.workOrders[0].dueAt = NOW + 0.25 * HOUR;
  const watch = runStressScenario(tight, { id: 'y', kind: 'techOut', label: 'y', rules: [] }, NOW);
  assert.strictEqual(watch.metrics.after.criticalLate, 0);
  assert(watch.metrics.after.late >= 1);
  assert.strictEqual(watch.verdict, 'watch');
  // severity order: danger > watch > safe
  assert(danger.severity > watch.severity && watch.severity > safe.severity, `${danger.severity} > ${watch.severity} > ${safe.severity}`);
  // a failing machine whose only repairer is out is the worst case
  const failing = run([{ type: 'techOut', techId: 'A' }, { type: 'machineDown', machineId: 'H1' }]);
  assert.strictEqual(failing.verdict, 'danger');
});

test('coverageGaps finds single points of failure, worst first', () => {
  const ds = tinySite();
  const gaps = coverageGaps(ds);
  assert.deepStrictEqual(gaps, [
    { machineType: 'forklift', certifiedCount: 0, techIds: [], machineIds: ['F1', 'F2'] },
    { machineType: 'electrical', certifiedCount: 1, techIds: ['C'], machineIds: ['E1'] },
    { machineType: 'hvac', certifiedCount: 1, techIds: ['A'], machineIds: ['H1'] },
  ]);
  // an unavailable technician does not count as cover: without Ben only Amy covers pumps (2 machines, so before the others)
  assert.strictEqual(coverageGaps(ds).find((g) => g.machineType === 'pump'), undefined);
  ds.technicians[1].available = false; // Ben
  assert.deepStrictEqual(coverageGaps(ds).map((g) => g.machineType), ['forklift', 'pump', 'electrical', 'hvac']);
  ds.technicians[0].available = false; // Amy: pump now has nobody, hvac nobody
  const g2 = coverageGaps(ds);
  assert.deepStrictEqual(g2.map((g) => [g.machineType, g.certifiedCount]), [['forklift', 0], ['pump', 0], ['hvac', 0], ['electrical', 1]]);
  assert.deepStrictEqual(coverageGaps({ technicians: [], machines: [] }), []);
  // the demo site has no single point of failure
  assert.deepStrictEqual(coverageGaps(buildDemoDataset([], NOW)), []);
});

test('summarizeStress and runStress: totals add up, progress is reported', () => {
  const ds = tinySite();
  const seen = [];
  const { results, summary } = runStress(ds, NOW, { onProgress: (p) => seen.push([p.done, p.total, p.scenario.id, p.result.id]) });
  assert.strictEqual(results.length, 3 + 6);
  assert.strictEqual(seen.length, results.length);
  seen.forEach((p, i) => { assert.strictEqual(p[0], i + 1); assert.strictEqual(p[1], results.length); assert.strictEqual(p[2], p[3]); });
  assert.strictEqual(summary.scenarios, results.length);
  assert.strictEqual(summary.danger + summary.watch + summary.safe, results.length);
  assert.strictEqual(summary.totalOptionsChecked, results.reduce((s, r) => s + r.optionsChecked, 0));
  assert(summary.totalOptionsChecked > 0);
  assert.strictEqual(summary.worst.length, 3);
  for (let i = 1; i < summary.worst.length; i++) assert(summary.worst[i - 1].severity >= summary.worst[i].severity);
  assert.strictEqual(summary.worst[0].severity, Math.max(...results.map((r) => r.severity)));
  assert.deepStrictEqual(summary.gaps, coverageGaps(ds));
  assert(summary.danger >= 1, 'taking Cy out must be a danger');
  // the same summary from the pieces
  assert.deepStrictEqual(summarizeStress(results, ds), summary);
  assert.deepStrictEqual(runStress(ds, NOW).summary, summary);
  // fewer than 3 scenarios: worst has what exists
  assert.strictEqual(summarizeStress(results.slice(0, 2), ds).worst.length, 2);
  assert.deepStrictEqual(summarizeStress([], ds), { scenarios: 0, totalOptionsChecked: 0, danger: 0, watch: 0, safe: 0, worst: [], gaps: coverageGaps(ds) });
});

test('36-person site: every scenario runs and the whole stress test is quick', () => {
  const ds = makeBigSite(6);
  const t0 = performance.now();
  const { results, summary } = runStress(ds, BIG_NOW);
  const ms = Math.round(performance.now() - t0);
  console.log(`      ${summary.scenarios} scenarios, ${summary.totalOptionsChecked} options, ${ms} ms; danger ${summary.danger} / watch ${summary.watch} / safe ${summary.safe}`);
  assert.strictEqual(results.length, 96);
  assert(ms < 15000, `took ${ms} ms`);
});

done('stress tests');
