// Shared helpers for the engine stress tests (plain node, no dependencies).
import assert from 'node:assert';

export const HOUR = 3600e3;
export const NOW = Date.parse('2026-11-23T06:00:00Z');
export const TYPES = ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift'];
export const BUILDINGS = ['Building A', 'Building B', 'Building C'];

/** Small deterministic random generator (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic Fisher-Yates shuffle (returns a new array). */
export function shuffle(arr, random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Build a synthetic dataset.
 * @param {{ seed?: number, techs?: number, machines?: number, jobs?: number, history?: number }} o
 */
export function makeDataset(o = {}) {
  const { seed = 1, techs = 6, machines = 10, jobs = 20, history = 60 } = o;
  const r = rng(seed);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const critical = ['critical', 'high', 'normal'];
  const technicians = [];
  for (let i = 0; i < techs; i++) {
    const certs = shuffle(TYPES, r).slice(0, 2 + Math.floor(r() * 3));
    technicians.push({ id: `T${i + 1}`, name: `Tech ${i + 1}`, certs, location: pick(BUILDINGS), shiftHours: 8 });
  }
  const ms = [];
  for (let i = 0; i < machines; i++) {
    ms.push({ id: `M${i + 1}`, name: `Machine ${i + 1}`, type: TYPES[i % TYPES.length], criticality: pick(critical), location: pick(BUILDINGS) });
  }
  const workOrders = [];
  for (let i = 0; i < jobs; i++) {
    const m = pick(ms);
    const cur = r() < 0.7 ? pick(technicians).id : null;
    workOrders.push({
      id: `W${String(i + 1).padStart(3, '0')}`,
      title: `Job ${i + 1}`,
      machineId: m.id,
      criticality: r() < 0.3 ? pick(critical) : undefined,
      estHours: Math.round((0.5 + r() * 3) * 2) / 2,
      dueAt: NOW + Math.round((1 + r() * 24) * 2) * 0.5 * HOUR,
      status: r() < 0.05 ? 'done' : 'open',
      assigneeTechId: cur,
    });
  }
  const hist = [];
  for (let i = 0; i < history; i++) {
    const m = pick(ms);
    hist.push({ techId: pick(technicians).id, machineId: m.id, machineType: m.type, fixHours: 1 + r() * 3, slaMet: r() < 0.8, reopened: r() < 0.1 });
  }
  return { technicians, machines: ms, workOrders, history: hist };
}

/** Look up helpers used by the checkers. */
const byId = (xs) => Object.fromEntries(xs.map((x) => [x.id, x]));

/**
 * Check every hard rule on a solver result. Throws on the first violation.
 * @param {Object} ds dataset passed to solve()
 * @param {Array} rules rules passed to solve()
 * @param {Object} res solve() result
 * @param {number} now
 */
export function assertHardRules(ds, rules, res, now = NOW) {
  const techs = byId(ds.technicians);
  const machines = byId(ds.machines);
  const out = new Set(rules.filter((r) => r.type === 'techOut').map((r) => r.techId));
  const lastOf = (type, techId) => {
    const found = rules.filter((r) => r.type === type && r.techId === techId);
    return found.length ? found[found.length - 1] : null;
  };
  const avoid = (techId) => rules.filter((r) => r.type === 'techAvoidLocation' && r.techId === techId).map((r) => r.location);

  // every open work order (plus simulated breakdowns) appears exactly once
  const expected = ds.workOrders.filter((w) => w.status !== 'done').map((w) => w.id);
  for (const r of rules) if (r.type === 'machineDown' && machines[r.machineId]) expected.push(`NEW-${r.machineId}`);
  const expectedUnique = [...new Set(expected)];
  const got = res.jobs.map((j) => j.id);
  assert.strictEqual(new Set(got).size, got.length, 'duplicate job in result');
  assert.deepStrictEqual(got.slice().sort(), expectedUnique.slice().sort(), 'result does not list exactly the open jobs');

  const counts = {};
  for (const j of res.jobs) {
    assert(['critical', 'high', 'normal'].includes(j.criticality), `bad criticality ${j.criticality}`);
    if (!j.toTechId) {
      assert.strictEqual(j.late, true, `${j.id} unassigned but not flagged late`);
      assert.strictEqual(j.start, null);
      assert(res.flags.some((f) => f.includes(j.id)), `${j.id} unassigned but not flagged`);
      continue;
    }
    const t = techs[j.toTechId];
    assert(t, `${j.id} assigned to unknown tech ${j.toTechId}`);
    assert(!out.has(t.id), `${j.id} assigned to ${t.id} who is out`);
    assert(t.available !== false, `${j.id} assigned to unavailable ${t.id}`);
    assert(t.certs.includes(j.machineType), `${j.id} (${j.machineType}) assigned to uncertified ${t.id}`);
    assert(!avoid(t.id).includes(j.location), `${j.id} assigned to ${t.id} who avoids ${j.location}`);
    counts[t.id] = (counts[t.id] || 0) + 1;
    const from = lastOf('techAvailableFrom', t.id);
    const start = Date.parse(j.start);
    const finish = Date.parse(j.finish);
    assert(Number.isFinite(start) && Number.isFinite(finish) && finish >= start, `${j.id} has bad times`);
    assert(start >= now, `${j.id} starts before now`);
    if (from) assert(start >= Date.parse(from.at), `${j.id} starts before ${t.id} arrives`);
    const leave = lastOf('techLeavesAt', t.id);
    if (leave) {
      assert(Date.parse(leave.at) > now, `${j.id} assigned to ${t.id} who already left`);
      if (finish > Date.parse(leave.at)) assert.strictEqual(j.late, true, `${j.id} runs past ${t.id} leaving but is not flagged late`);
    }
  }
  for (const [tid, n] of Object.entries(counts)) {
    const cap = lastOf('techMaxJobs', tid);
    if (cap) assert(n <= cap.max, `${tid} has ${n} jobs, cap is ${cap.max}`);
  }
  // no technician is double-booked: jobs of one person do not overlap
  const perTech = {};
  for (const j of res.jobs) if (j.toTechId) (perTech[j.toTechId] = perTech[j.toTechId] || []).push(j);
  for (const list of Object.values(perTech)) {
    list.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    for (let i = 1; i < list.length; i++) assert(Date.parse(list[i].start) >= Date.parse(list[i - 1].finish) - 1, 'overlapping jobs for one technician');
  }
  // metrics are finite numbers
  for (const side of ['before', 'after']) for (const v of Object.values(res.metrics[side])) assert(Number.isFinite(v), `metric ${side} is not a number`);
  for (const l of res.techLoads) for (const k of ['jobs', 'hours', 'overtime']) assert(Number.isFinite(l[k]), `techLoad ${k} is not a number`);
}

let passed = 0;
/** Tiny test runner: prints a line per test and exits non-zero on failure. */
export function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok  -', name);
  } catch (e) {
    console.error('FAIL -', name);
    console.error(e && e.stack ? e.stack : e);
    process.exitCode = 1;
  }
}
export function done(label) {
  if (process.exitCode) console.error(`${label}: FAILED`);
  else console.log(`OK: ${label} (${passed} tests)`);
}
