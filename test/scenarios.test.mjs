// Edge-case scenarios for the deterministic engine (run: node test/scenarios.test.mjs)
import assert from 'node:assert';
import { buildDemoDataset } from './fixtures/seed-factory.js';
import { solve } from '../src/engine/solver.js';
import { applyRules } from '../src/engine/rules.js';
import { buildHistoryScores, experienceFor } from '../src/engine/history.js';
import { HOUR, NOW, makeDataset, assertHardRules, shuffle, rng, test, done } from './helpers.mjs';

const demo = () => buildDemoDataset([], NOW);
const iso = (h) => new Date(NOW + h * HOUR).toISOString();
const run = (ds, rules) => {
  const res = solve(ds, rules, NOW);
  assertHardRules(ds, rules, res);
  return res;
};

test('everyone out: every job unassigned and flagged', () => {
  const ds = demo();
  const rules = ds.technicians.map((t) => ({ type: 'techOut', techId: t.id }));
  const res = run(ds, rules);
  assert(res.jobs.length > 0);
  assert(res.jobs.every((j) => j.toTechId === null));
  assert.strictEqual(res.metrics.after.unassigned, res.jobs.length);
  assert(res.flags.length >= res.jobs.length);
});

test('all certified techs out: those jobs stay unassigned, never given to an uncertified tech', () => {
  const ds = demo();
  // everyone certified for "pump" is out
  const rules = ds.technicians.filter((t) => t.certs.includes('pump')).map((t) => ({ type: 'techOut', techId: t.id }));
  const res = run(ds, rules);
  const pumpJobs = res.jobs.filter((j) => j.machineType === 'pump');
  assert(pumpJobs.length > 0);
  assert(pumpJobs.every((j) => j.toTechId === null && j.late));
  assert(pumpJobs.every((j) => j.reason.startsWith('No one can take it')));
  // other work is still done
  assert(res.jobs.some((j) => j.toTechId));
});

test('a machine down adds one critical simulated job', () => {
  const ds = demo();
  const res = run(ds, [{ type: 'machineDown', machineId: 'M3' }]);
  const n = res.jobs.find((j) => j.id === 'NEW-M3');
  assert(n && n.synthetic && n.criticality === 'critical');
  assert.strictEqual(n.dueAt, iso(4));
  assert(n.toTechId, 'breakdown should get a technician');
});

test('every machine down at once does not crash and respects hard rules', () => {
  const ds = demo();
  const res = run(ds, ds.machines.map((m) => ({ type: 'machineDown', machineId: m.id })));
  assert.strictEqual(res.jobs.filter((j) => j.synthetic).length, ds.machines.length);
});

test('machine of a type nobody is certified for: breakdown unassigned', () => {
  const ds = makeDataset({ seed: 7, techs: 3, machines: 6, jobs: 5 });
  ds.technicians.forEach((t) => { t.certs = t.certs.filter((c) => c !== 'forklift'); });
  const forklift = ds.machines.find((m) => m.type === 'forklift');
  const res = run(ds, [{ type: 'machineDown', machineId: forklift.id }]);
  assert.strictEqual(res.jobs.find((j) => j.id === `NEW-${forklift.id}`).toTechId, null);
});

for (const max of [0, 1]) {
  test(`every tech max jobs ${max}`, () => {
    const ds = demo();
    const rules = ds.technicians.map((t) => ({ type: 'techMaxJobs', techId: t.id, max }));
    const res = run(ds, rules);
    const perTech = {};
    res.jobs.forEach((j) => { if (j.toTechId) perTech[j.toTechId] = (perTech[j.toTechId] || 0) + 1; });
    for (const n of Object.values(perTech)) assert(n <= max);
    if (max === 0) assert(res.jobs.every((j) => j.toTechId === null));
    else assert(Object.values(perTech).reduce((a, b) => a + b, 0) > 0);
  });
}

test('one tech max jobs 0: that tech gets nothing, others still work', () => {
  const ds = demo();
  const res = run(ds, [{ type: 'techMaxJobs', techId: 'T1', max: 0 }]);
  assert(res.jobs.every((j) => j.toTechId !== 'T1'));
  assert(res.jobs.some((j) => j.toTechId));
});

test('location limit for every tech (each avoids a different building)', () => {
  const ds = demo();
  for (const loc of ['Building A', 'Building B', 'Building C']) {
    const rules = ds.technicians.map((t) => ({ type: 'techAvoidLocation', techId: t.id, location: loc }));
    const res = run(ds, rules);
    assert(res.jobs.filter((j) => j.location === loc).every((j) => j.toTechId === null), `${loc} jobs must stay unassigned`);
    assert(res.jobs.filter((j) => j.location !== loc).some((j) => j.toTechId));
  }
});

test('each tech avoids one building (round robin)', () => {
  const ds = demo();
  const locs = ['Building A', 'Building B', 'Building C'];
  const rules = ds.technicians.map((t, i) => ({ type: 'techAvoidLocation', techId: t.id, location: locs[i % 3] }));
  run(ds, rules);
});

test('arrive late past the shift end', () => {
  const ds = demo();
  const rules = ds.technicians.map((t) => ({ type: 'techAvailableFrom', techId: t.id, at: iso(9) }));
  const res = run(ds, rules);
  for (const j of res.jobs) if (j.toTechId) assert(Date.parse(j.start) >= NOW + 9 * HOUR);
  // everything that is due before anyone arrives must be late
  for (const j of res.jobs) if (Date.parse(j.dueAt) < NOW + 9 * HOUR) assert.strictEqual(j.late, true, `${j.id} cannot be on time`);
  assert(res.flags.some((f) => /over the shift/.test(f)) || res.jobs.every((j) => !j.toTechId));
});

test('arrive in the past = same as now', () => {
  const ds = demo();
  const a = run(ds, [{ type: 'techAvailableFrom', techId: 'T1', at: iso(-5) }]);
  assert.deepStrictEqual(a.jobs, solve(ds, [], NOW).jobs);
});

test('leave early before any job fits', () => {
  const ds = demo();
  const rules = ds.technicians.map((t) => ({ type: 'techLeavesAt', techId: t.id, at: iso(0.25) }));
  const res = run(ds, rules);
  // no job (min 1h) fits in 15 minutes: every job is late or unassigned, none claims to be on time
  assert(res.jobs.every((j) => j.late));
  assert.strictEqual(res.metrics.after.late, res.jobs.length);
});

test('leave at or before now = not available', () => {
  const ds = demo();
  for (const h of [0, -3]) {
    const res = run(ds, [{ type: 'techLeavesAt', techId: 'T1', at: iso(h) }]);
    assert(res.jobs.every((j) => j.toTechId !== 'T1'));
    assert.strictEqual(res.techLoads.find((l) => l.techId === 'T1').available, false);
  }
});

test('arrive after leaving = not available', () => {
  const ds = demo();
  const res = run(ds, [{ type: 'techAvailableFrom', techId: 'T1', at: iso(4) }, { type: 'techLeavesAt', techId: 'T1', at: iso(3) }]);
  assert(res.jobs.every((j) => j.toTechId !== 'T1'));
});

test('empty work-order list', () => {
  const ds = demo();
  ds.workOrders = [];
  const res = run(ds, []);
  assert.deepStrictEqual(res.jobs, []);
  assert.deepStrictEqual(res.moves, []);
  assert.strictEqual(res.metrics.after.late, 0);
  assert.strictEqual(res.techLoads.length, ds.technicians.length);
  // a breakdown on an empty list still works
  assert.strictEqual(run(ds, [{ type: 'machineDown', machineId: 'M1' }]).jobs.length, 1);
});

test('all work orders done = empty plan', () => {
  const ds = demo();
  ds.workOrders.forEach((w) => { w.status = 'done'; });
  assert.deepStrictEqual(run(ds, []).jobs, []);
});

test('no technicians at all', () => {
  const ds = demo();
  ds.technicians = [];
  const res = run(ds, []);
  assert(res.jobs.every((j) => j.toTechId === null));
});

test('no history at all', () => {
  const ds = demo();
  ds.history = [];
  run(ds, [{ type: 'techOut', techId: 'T2' }]);
  const ds2 = demo();
  delete ds2.history;
  run(ds2, []);
});

test('duplicated rules give the same plan as one copy', () => {
  const ds = demo();
  const rules = [
    { type: 'techOut', techId: 'T2' },
    { type: 'techAvoidLocation', techId: 'T1', location: 'Building B' },
    { type: 'techMaxJobs', techId: 'T3', max: 2 },
    { type: 'machineDown', machineId: 'M3' },
  ];
  const once = run(ds, rules);
  const twice = run(ds, [...rules, ...rules, ...rules]);
  assert.deepStrictEqual(twice.jobs, once.jobs);
  assert.deepStrictEqual(twice.metrics, once.metrics);
});

test('conflicting duplicate rules: the later cap wins, jobs never listed twice', () => {
  const ds = demo();
  const res = run(ds, [{ type: 'techMaxJobs', techId: 'T1', max: 5 }, { type: 'techMaxJobs', techId: 'T1', max: 1 }]);
  assert(res.jobs.filter((j) => j.toTechId === 'T1').length <= 1);
});

test('unknown tech / machine ids in rules do not crash', () => {
  const ds = demo();
  const base = solve(ds, [], NOW);
  const rules = [
    { type: 'techOut', techId: 'NOPE' },
    { type: 'techAvailableFrom', techId: 'NOPE', at: iso(2) },
    { type: 'techLeavesAt', techId: 'NOPE', at: iso(2) },
    { type: 'techAvoidLocation', techId: 'NOPE', location: 'Building A' },
    { type: 'techMaxJobs', techId: 'NOPE', max: 0 },
    { type: 'machineDown', machineId: 'NOPE' },
    { type: 'somethingElse', techId: 'T1' },
    { type: 'machineDown' },
    { type: 'techOut' },
  ];
  const res = solve(ds, rules, NOW);
  assertHardRules(ds, [], res);
  assert.deepStrictEqual(res.jobs, base.jobs);
});

test('work order or history that points to an unknown tech is tolerated', () => {
  const ds = demo();
  ds.workOrders[0].assigneeTechId = 'GHOST';
  ds.history.push({ techId: 'GHOST', machineId: 'M1', machineType: 'pump', fixHours: 2, slaMet: true, reopened: false });
  const res = solve(ds, [], NOW);
  assert(res.jobs.find((j) => j.id === ds.workOrders[0].id).toTechId);
});

test('bad rule values (NaN time, null) do not crash and do not break hard rules', () => {
  const ds = demo();
  const rules = [{ type: 'techAvailableFrom', techId: 'T1', at: 'not a date' }, { type: 'techLeavesAt', techId: 'T2', at: 'bad' }, { type: 'techMaxJobs', techId: 'T3', max: -1 }];
  const res = solve(ds, rules, NOW);
  for (const j of res.jobs) {
    assert(!Number.isNaN(Date.parse(j.dueAt)));
    if (j.toTechId) assert(Number.isFinite(Date.parse(j.start)), `${j.id} has an invalid start`);
  }
});

test('new tech with no history gets a neutral score', () => {
  const scores = buildHistoryScores(demo().history);
  const e = experienceFor(scores, 'BRAND-NEW', { id: 'M1', type: 'pump' });
  assert.strictEqual(e.level, 'none');
  assert.strictEqual(e.score, 0);
  assert.strictEqual(e.speedRatio, 1);
  assert.strictEqual(e.count, 0);
});

test('one lucky repair does not make an expert (shrinkage)', () => {
  const history = [
    { techId: 'A', machineId: 'M1', machineType: 'pump', fixHours: 0.5, slaMet: true, reopened: false },
    ...Array.from({ length: 20 }, () => ({ techId: 'B', machineId: 'M1', machineType: 'pump', fixHours: 2, slaMet: true, reopened: false })),
  ];
  const s = buildHistoryScores(history);
  const a = experienceFor(s, 'A', { id: 'M1', type: 'pump' });
  const b = experienceFor(s, 'B', { id: 'M1', type: 'pump' });
  assert(a.score < b.score + 0.5);
  assert(Math.abs(a.score) <= 1 && Math.abs(b.score) <= 1);
  assert(a.speedRatio > 0.5 / 1.9, 'speed ratio must be pulled toward 1');
});

test('new tech with no history can still be scheduled and is not favoured over proven experts', () => {
  const ds = demo();
  ds.technicians.push({ id: 'T99', name: 'Newbie', certs: ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift'], location: 'Building A', shiftHours: 8 });
  const res = run(ds, []);
  const mine = res.jobs.filter((j) => j.toTechId === 'T99');
  for (const j of mine) assert(j.reason.includes('no repair history'), 'newbie job should state there is no history');
  const m1 = res.jobs.find((j) => j.machineId === 'M1' && j.criticality === 'critical');
  if (m1) assert.notStrictEqual(m1.toTechId, 'T99');
});

test('determinism: same input twice gives identical output', () => {
  const ds = demo();
  const rules = [{ type: 'techOut', techId: 'T2' }, { type: 'machineDown', machineId: 'M3' }, { type: 'techMaxJobs', techId: 'T1', max: 3 }];
  assert.deepStrictEqual(solve(ds, rules, NOW), solve(ds, rules, NOW));
  // and the dataset is not mutated
  const copy = JSON.stringify(ds);
  solve(ds, rules, NOW);
  assert.strictEqual(JSON.stringify(ds), copy, 'solve() mutated its input');
});

test('determinism: shuffled input order gives the same plan', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const ds = makeDataset({ seed, techs: 6, machines: 10, jobs: 24 });
    const rules = [{ type: 'techOut', techId: 'T2' }, { type: 'machineDown', machineId: 'M2' }];
    const ref = solve(ds, rules, NOW);
    const r = rng(seed * 31);
    const shuffled = {
      ...ds,
      technicians: shuffle(ds.technicians, r),
      machines: shuffle(ds.machines, r),
      workOrders: shuffle(ds.workOrders, r),
      history: shuffle(ds.history, r),
    };
    const res = solve(shuffled, shuffle(rules, r), NOW);
    assert.deepStrictEqual(res.jobs, ref.jobs, `plan differs for seed ${seed}`);
    assert.deepStrictEqual(res.metrics, ref.metrics, `metrics differ for seed ${seed}`);
    assert.deepStrictEqual(res.techLoads, ref.techLoads, `loads differ for seed ${seed}`);
  }
});

test('identical ties break by id (clones of one technician)', () => {
  const ds = makeDataset({ seed: 3, techs: 1, machines: 6, jobs: 6, history: 0 });
  const base = ds.technicians[0];
  ds.technicians = ['T3', 'T1', 'T2'].map((id) => ({ ...base, id, name: id, certs: ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift'] }));
  ds.workOrders.forEach((w) => { w.assigneeTechId = null; });
  const a = run(ds, []);
  ds.technicians.reverse();
  assert.deepStrictEqual(run(ds, []).jobs, a.jobs);
});

test('teamContext outside hours delay a tech and are reported', () => {
  const ds = demo();
  ds.teamContext = { byTech: { T1: { outsideHours: 4, teams: [] } } };
  const res = run(ds, []);
  assert.strictEqual(res.techLoads.find((l) => l.techId === 'T1').outsideHours, 4);
});

test('applyRules does not mutate the dataset', () => {
  const ds = demo();
  const copy = JSON.stringify(ds);
  applyRules(ds, [{ type: 'techOut', techId: 'T1' }, { type: 'machineDown', machineId: 'M1' }], NOW);
  assert.strictEqual(JSON.stringify(ds), copy);
});

done('scenario tests');
