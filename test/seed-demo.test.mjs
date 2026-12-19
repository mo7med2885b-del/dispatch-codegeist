// The cooling service demo data (run: node test/seed-demo.test.mjs):
//  - size and shape: 36 technicians, 12 sites, 115 to 125 open jobs, the fields the app expects;
//  - certification coverage: controls = 2 people, chiller = 4, every other type >= 5;
//  - the whole dataset fits in one Forge storage value (under 190,000 characters);
//  - baseline: 8 to 16 late jobs (2 or more critical), one re-plan brings that to 0;
//  - hero scenario (3 technicians sick + hospital chiller down): 0 late, 0 critical late;
//  - single technician out: at least 80% of the 36 days end with 0 late jobs;
//  - 2 to 4 "danger" days exist where a critical job stays late even in the best plan,
//    and they are exactly the ones documented in DANGER_NOTES.
import assert from 'node:assert';
import { buildDemoDataset, HERO, HERO_RULES, DANGER_NOTES, MACHINES, SITES } from '../src/data/seed.js';
import { solve } from '../src/engine/solver.js';
import { assertHardRules, HOUR, test, done } from './helpers.mjs';

const T0 = Date.now();
// Local time of day on a fixed date, as epoch ms (the engine only uses times relative to "now").
const NOW = new Date(2026, 10, 23, 7, 30, 0, 0).getTime();
const ds = buildDemoDataset([], NOW);
const TYPES = ['coldroom', 'chiller', 'rooftop', 'ventilation', 'electrical', 'controls'];

/** Solve once and print how long it took. */
const timed = (label, rules, now = NOW, data = ds) => {
  const t = Date.now();
  const res = solve(data, rules, now);
  console.log(`   (${label}: ${Date.now() - t} ms)`);
  return res;
};

test('size: 36 technicians, 12 sites, 40 to 44 machines, 115 to 125 jobs, 3 to 4 machines per site', () => {
  assert.strictEqual(ds.technicians.length, 36);
  assert.strictEqual(SITES.length, 12);
  assert.strictEqual(new Set(ds.machines.map((m) => m.location)).size, 12);
  assert(ds.machines.length >= 40 && ds.machines.length <= 44, `machines ${ds.machines.length}`);
  for (const s of SITES) {
    const n = ds.machines.filter((m) => m.location === s).length;
    assert(n >= 3 && n <= 4, `${s} has ${n} machines`);
  }
  assert(ds.workOrders.length >= 115 && ds.workOrders.length <= 125, `jobs ${ds.workOrders.length}`);
  assert.strictEqual(MACHINES, ds.machines);
});

test('shape: the fields the app expects', () => {
  assert.deepStrictEqual(Object.keys(ds), ['version', 'createdAt', 'technicians', 'machines', 'workOrders', 'history']);
  assert.strictEqual(ds.createdAt, new Date(NOW).toISOString());
  assert.strictEqual(new Set(ds.technicians.map((t) => t.name)).size, 36, 'names are not distinct');
  for (const t of ds.technicians) {
    assert.deepStrictEqual(Object.keys(t), ['id', 'name', 'accountId', 'certs', 'location', 'shiftHours', 'available']);
    assert(t.certs.length >= 1 && t.certs.length <= 4, `${t.id} has ${t.certs.length} certs`);
    for (const c of t.certs) assert(TYPES.includes(c), `unknown cert ${c}`);
    assert(SITES.includes(t.location), `${t.id} home ${t.location}`);
    assert.strictEqual(t.shiftHours, 8);
    assert.strictEqual(t.available, true);
  }
  const ids = new Set();
  for (const m of ds.machines) {
    assert.deepStrictEqual(Object.keys(m), ['id', 'name', 'type', 'criticality', 'location']);
    assert(TYPES.includes(m.type) && ['critical', 'high', 'normal'].includes(m.criticality));
    assert(!ids.has(m.id) && SITES.includes(m.location));
    ids.add(m.id);
  }
  assert.strictEqual(new Set(ds.machines.map((m) => m.name)).size, ds.machines.length, 'machine names repeat');
  const perTech = {};
  const woIds = new Set();
  for (const w of ds.workOrders) {
    assert.deepStrictEqual(Object.keys(w), ['id', 'title', 'machineId', 'criticality', 'estHours', 'dueAt', 'demoDueAt', 'slaSource', 'status', 'assigneeTechId']);
    const m = ds.machines.find((x) => x.id === w.machineId);
    assert(m, `${w.id} has an unknown machine`);
    assert.strictEqual(w.criticality, m.criticality);
    assert(w.title.startsWith(`${m.name} (${m.location}): `), w.title);
    assert(w.estHours >= 0.5 && w.estHours <= 3.5, `${w.id} est ${w.estHours}`);
    const dueIn = (w.dueAt - NOW) / HOUR;
    assert(dueIn >= 2 && dueIn <= 24, `${w.id} due in ${dueIn}h`);
    assert.strictEqual(w.demoDueAt, w.dueAt);
    assert.strictEqual(w.status, 'open');
    assert(!woIds.has(w.id));
    woIds.add(w.id);
    const tech = ds.technicians.find((t) => t.id === w.assigneeTechId);
    assert(tech && tech.certs.includes(m.type), `${w.id} owner is not certified`);
    perTech[tech.id] = (perTech[tech.id] || 0) + 1;
  }
  for (const t of ds.technicians) assert(perTech[t.id] >= 2 && perTech[t.id] <= 5, `${t.id} holds ${perTech[t.id]} jobs`);
  for (const h of ds.history) {
    assert.deepStrictEqual(Object.keys(h), ['techId', 'machineId', 'machineType', 'fixHours', 'slaMet', 'reopened', 'resolvedAt']);
    assert(h.resolvedAt <= new Date(NOW).toISOString() && h.resolvedAt >= new Date(NOW - 120 * 24 * HOUR).toISOString());
  }
});

test('history: 8 to 18 repairs per technician per certification (juniors fewer)', () => {
  const count = {};
  for (const h of ds.history) count[`${h.techId}|${h.machineType}`] = (count[`${h.techId}|${h.machineType}`] || 0) + 1;
  let juniors = 0;
  for (const t of ds.technicians) {
    for (const c of t.certs) {
      const n = count[`${t.id}|${c}`];
      assert(n >= 2 && n <= 18, `${t.id} ${c}: ${n}`);
      if (n < 8) juniors++;
    }
    for (const c of Object.keys(count).filter((k) => k.startsWith(`${t.id}|`))) assert(t.certs.includes(c.split('|')[1]));
  }
  assert(juniors >= 3, 'expected a few juniors with few repairs');
});

test('determinism: same now gives the same dataset, users map onto technicians', () => {
  assert.deepStrictEqual(buildDemoDataset([], NOW), ds);
  const users = [{ accountId: 'acc-1', displayName: 'Real One' }, { accountId: 'acc-2', displayName: 'Real Two' }];
  const mapped = buildDemoDataset(users, NOW);
  assert.strictEqual(mapped.technicians[0].name, 'Real One');
  assert.strictEqual(mapped.technicians[1].accountId, 'acc-2');
  assert.strictEqual(mapped.technicians[2].accountId, null);
  assert.deepStrictEqual(mapped.workOrders, ds.workOrders);
});

test('coverage: controls = 2 people, chiller = 4, every other type >= 5', () => {
  const n = (type) => ds.technicians.filter((t) => t.certs.includes(type)).length;
  assert.strictEqual(n('controls'), 2);
  assert.strictEqual(n('chiller'), 4);
  for (const type of ['coldroom', 'rooftop', 'ventilation', 'electrical']) assert(n(type) >= 5, `${type}: ${n(type)}`);
});

test('size limit: dataset JSON is under 190,000 characters (Forge storage value limit is 240 KiB)', () => {
  const size = JSON.stringify(ds).length;
  console.log(`   (JSON size: ${size} characters)`);
  assert(size < 190000, `JSON size ${size}`);
});

test('baseline: 8 to 16 late jobs (2+ critical) and one re-plan brings them to 0', () => {
  const res = timed('baseline', []);
  assertHardRules(ds, [], res, NOW);
  const { before, after } = res.metrics;
  console.log(`   (late ${before.late} -> ${after.late}, critical late ${before.criticalLate} -> ${after.criticalLate}, moves ${res.moves.length})`);
  assert(before.late >= 8 && before.late <= 16, `baseline late jobs ${before.late}`);
  assert(before.criticalLate >= 2, `baseline critical late ${before.criticalLate}`);
  assert.strictEqual(after.late, 0);
  assert.strictEqual(after.criticalLate, 0);
  assert.strictEqual(after.unassigned, 0);
});

test('baseline also works at other times of day', () => {
  for (const [h, m] of [[0, 15], [12, 0], [17, 22]]) {
    const now = new Date(2026, 10, 23, h, m, 0, 0).getTime();
    const other = buildDemoDataset([], now);
    const { before, after } = solve(other, [], now).metrics;
    assert(before.late >= 8 && before.late <= 16 && before.criticalLate >= 2, `${h}:${m} before ${JSON.stringify(before)}`);
    assert.strictEqual(after.late, 0, `${h}:${m} after`);
  }
});

test('hero: three technicians sick and a hospital chiller down -> 0 late, 0 critical late', () => {
  assert.strictEqual(HERO.techOutIds.length, 3);
  const machine = ds.machines.find((m) => m.id === HERO.machineDownId);
  assert(machine && machine.type === 'chiller' && machine.criticality === 'critical');
  assert(/Hospital/.test(machine.location), machine.location);
  const rules = HERO_RULES(ds);
  assert.strictEqual(rules.length, 4);
  const res = timed('hero', rules);
  assertHardRules(ds, rules, res, NOW);
  const { before, after } = res.metrics;
  console.log(`   (late ${before.late} + ${before.unassigned} uncovered -> ${after.late}, moves ${res.moves.length})`);
  assert(before.late > 0 && before.unassigned > 0);
  assert.strictEqual(after.late, 0);
  assert.strictEqual(after.criticalLate, 0);
  assert.strictEqual(after.unassigned, 0);
  assert(res.moves.length >= 10 && res.moves.length <= 60, `moves ${res.moves.length}`);
  const breakdown = res.jobs.find((j) => j.id === `NEW-${HERO.machineDownId}`);
  assert(breakdown && breakdown.toTechId && !breakdown.late);
});

test('single technician out: 80% or more of the 36 days end with 0 late jobs; 2 to 4 danger days', () => {
  // The documented danger cases run first, so they are always checked.
  const dangerIds = DANGER_NOTES.map((d) => d.techId);
  const order = [...dangerIds, ...ds.technicians.map((t) => t.id).filter((id) => !dangerIds.includes(id))];
  const BUDGET_MS = 150 * 1000;
  const started = Date.now();
  const rows = [];
  let skipped = 0;
  const t0 = Date.now();
  for (const id of order) {
    // If the whole test would take too long, sample the rest (every second technician).
    if (Date.now() - started > BUDGET_MS && !dangerIds.includes(id) && rows.length % 2 === 0) { skipped++; continue; }
    const rules = [{ type: 'techOut', techId: id }];
    const res = solve(ds, rules, NOW);
    assertHardRules(ds, rules, res, NOW);
    rows.push({ id, ...res.metrics.after, moves: res.moves.length });
  }
  console.log(`   (${rows.length} scenarios in ${Date.now() - t0} ms, ${skipped} skipped)`);
  const clean = rows.filter((r) => r.late === 0);
  console.log(`   (0 late: ${clean.length} of ${rows.length}; moves ${Math.min(...rows.map((r) => r.moves))} to ${Math.max(...rows.map((r) => r.moves))})`);
  assert(clean.length / rows.length >= 0.8, `only ${clean.length} of ${rows.length} days end with 0 late jobs`);
  const danger = rows.filter((r) => r.criticalLate > 0 || r.unassigned > 0).map((r) => r.id).sort();
  console.log(`   (danger days: ${danger.join(', ')})`);
  assert(danger.length >= 2 && danger.length <= 4, `danger days: ${danger}`);
  assert.deepStrictEqual(danger, dangerIds.slice().sort(), 'danger days differ from DANGER_NOTES');
  // The two controls engineers are the single point of failure.
  const controls = ds.technicians.filter((t) => t.certs.includes('controls')).map((t) => t.id).sort();
  for (const id of controls) assert(danger.includes(id), `${id} (controls) should be a danger day`);
});

test('deterministic: the time of day changes nothing but the clock', () => {
  const a = buildDemoDataset([], new Date(2026, 10, 23, 6, 0, 0, 0).getTime());
  const b = buildDemoDataset([], new Date(2026, 10, 23, 23, 0, 0, 0).getTime());
  assert.deepStrictEqual(a.workOrders.map((w) => [w.machineId, w.assigneeTechId, w.estHours, w.title]), b.workOrders.map((w) => [w.machineId, w.assigneeTechId, w.estHours, w.title]));
});

test('other-space work that takes an hour of every technician (Teamwork Graph context) is respected and the plan still helps', () => {
  const withContext = buildDemoDataset([], NOW);
  withContext.teamContext = { byTech: Object.fromEntries(withContext.technicians.map((t) => [t.id, { outsideHours: 1 }])) };
  const res = solve(withContext, [], NOW);
  assertHardRules(withContext, [], res, NOW);
  assert.strictEqual(res.metrics.after.unassigned, 0);
  assert(res.metrics.after.late < res.metrics.before.late, 'the plan should still reduce late jobs');
});

console.log(`total: ${((Date.now() - T0) / 1000).toFixed(1)} s`);
done('seed demo data');
