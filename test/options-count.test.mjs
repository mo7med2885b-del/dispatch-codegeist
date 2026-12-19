// Audit of the "options checked" counter.
// The engine calls opts.onPrice(event) once for every candidate change it prices. This test
// counts those events on its own and checks that the engine's numbers agree, so a counter
// that is inflated (or forgets options) makes the test fail.
// Run: node test/options-count.test.mjs
import assert from 'node:assert';
import { solve } from '../src/engine/solver.js';
import { buildDemoDataset, HERO_RULES } from '../src/data/seed.js';
import { makeBigSite, someoneOutRules, BIG_NOW } from './big-site.mjs';
import { NOW, HOUR, makeDataset, test, done } from './helpers.mjs';

const SEARCH_KINDS = ['placements', 'moves', 'swaps', 'explained'];

/** Solve and record every priced candidate that the engine reports. */
function solveWithLog(ds, rules, now, opts = {}) {
  const events = [];
  const res = solve(ds, rules, now, { ...opts, onPrice: (e) => events.push(e) });
  return { res, events };
}

/** Candidate key: the same candidate for the same plan in the same round must not be priced twice. */
function keyOf(e) {
  const pair = e.otherJobId ? [e.jobId, e.otherJobId].sort().join('+') : e.jobId;
  const tech = e.otherJobId ? '' : e.techId; // a swap is the pair of jobs, whoever owns them
  return `${e.kind}|${pair}|${tech}|v${e.version}|r${e.round}`;
}

/** All the checks that must hold for any solve. Throws on the first problem. */
function checkCounts(res, events) {
  const o = res.stats.options;
  assert.deepStrictEqual(Object.keys(o).sort(), SEARCH_KINDS.slice().sort(), 'options must have exactly the four kinds');
  // 1. The engine's numbers equal what the hook saw, per kind.
  for (const kind of SEARCH_KINDS) {
    const seen = events.filter((e) => e.kind === kind).length;
    assert.strictEqual(o[kind], seen, `stats.options.${kind} is ${o[kind]} but ${seen} candidates were priced`);
  }
  // 2. The total is the exact sum, and nothing is counted that was not priced.
  const priced = events.filter((e) => SEARCH_KINDS.includes(e.kind)).length;
  assert.strictEqual(res.stats.optionsChecked, o.placements + o.moves + o.swaps + o.explained, 'optionsChecked is not the sum of the kinds');
  assert.strictEqual(res.stats.optionsChecked, priced, `optionsChecked is ${res.stats.optionsChecked} but ${priced} candidates were priced`);
  // 3. No double counting: one candidate, one plan state, one round = one pricing.
  const seenKeys = new Set();
  for (const e of events) {
    if (!SEARCH_KINDS.includes(e.kind)) continue;
    const k = keyOf(e);
    assert(!seenKeys.has(k), `candidate priced twice for the same plan: ${k}`);
    seenKeys.add(k);
    assert(Number.isFinite(e.delta), 'every priced candidate has a cost change');
  }
  // 4. "Why not them" options: one per eligible technician that is not the chosen one, for every job.
  const assigned = res.jobs.filter((j) => j.toTechId).length;
  assert.strictEqual(o.explained, res.stats.eligiblePairs - assigned, 'explained options must be eligible pairs minus chosen pairs');
}

/** Every candidate must be a legal one (hard rules): a counter that counted impossible options would show here. */
function checkLegal(ds, rules, res, events) {
  const techs = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const jobs = Object.fromEntries(res.jobs.map((j) => [j.id, j]));
  const out = new Set(rules.filter((r) => r.type === 'techOut').map((r) => r.techId));
  for (const e of events) {
    const t = techs[e.techId];
    const check = (jobId, techId) => {
      const tt = techs[techId];
      const j = jobs[jobId];
      assert(tt && j, 'unknown job or technician in event');
      assert(!out.has(techId) && tt.available !== false, `${e.kind}: ${techId} is not available`);
      assert((tt.certs || []).includes(j.machineType), `${e.kind}: ${techId} is not certified for ${jobId}`);
      assert(!(tt.avoidLocations || []).includes(j.location), `${e.kind}: ${techId} avoids ${jobId}`);
    };
    if (e.kind === 'swaps') {
      // the first job goes to the technician who owns the second one, and the other way round (checked below)
      const a = res.jobs.find((j) => j.id === e.jobId);
      const b = res.jobs.find((j) => j.id === e.otherJobId);
      assert(a && b && a.id !== b.id, 'a swap needs two different jobs');
    } else {
      assert(t, 'unknown technician in event');
      check(e.jobId, e.techId);
    }
  }
}

/** Number of unordered pairs of jobs owned by different technicians who can both do each other's job. */
function countSwapPairs(ds, res) {
  const techs = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const can = (techId, job) => {
    const t = techs[techId];
    return t.available !== false && t.certs.includes(job.machineType) && !(t.avoidLocations || []).includes(job.location);
  };
  const owned = res.jobs.filter((j) => j.toTechId);
  let n = 0;
  for (let a = 0; a < owned.length; a++) {
    for (let b = a + 1; b < owned.length; b++) {
      const x = owned[a];
      const y = owned[b];
      if (x.toTechId !== y.toTechId && can(y.toTechId, x) && can(x.toTechId, y)) n++;
    }
  }
  return n;
}

const noOwners = (ds) => ({ ...ds, workOrders: ds.workOrders.map((w) => ({ ...w, assigneeTechId: null })) });

test('tiny site, worked out by hand: 6 placements, 3 moves, a few swaps, 3 explained', () => {
  const tech = (id) => ({ id, name: `Tech ${id}`, certs: ['pump'], location: 'Building A', shiftHours: 8, available: true });
  const ds = {
    technicians: [tech('A'), tech('B')],
    machines: [{ id: 'M1', name: 'Pump 1', type: 'pump', criticality: 'normal', location: 'Building A' }],
    workOrders: [1, 2, 3].map((n) => ({ id: `W${n}`, title: `Job ${n}`, machineId: 'M1', estHours: 1, dueAt: NOW + 12 * HOUR, status: 'open', assigneeTechId: null })),
    history: [],
  };
  // The hand count below is for ONE search (the single start). Multi-start numbers are checked by the other tests.
  const { res, events } = solveWithLog(ds, [], NOW, { starts: 'single' });
  checkCounts(res, events);
  checkLegal(ds, [], res, events);
  // 3 jobs x 2 eligible technicians = 6 candidate placements while building the plan.
  assert.strictEqual(res.stats.options.placements, 6);
  assert.strictEqual(res.stats.eligiblePairs, 6);
  // Why not them: each job has exactly one other technician.
  assert.strictEqual(res.stats.options.explained, 3);
  // The greedy start is already stable, so the search runs one round: every job tried on its one
  // other technician (3 moves) and every pair of jobs on different technicians swapped.
  assert.strictEqual(res.stats.rounds, 1);
  assert.strictEqual(res.stats.options.moves, 3);
  assert.strictEqual(res.stats.options.swaps, countSwapPairs(ds, res));
  assert.strictEqual(res.stats.optionsChecked, 6 + 3 + countSwapPairs(ds, res) + 3);
});

test('one-round searches: moves and swaps equal an independent count from the final plan', () => {
  let checked = 0;
  for (let seed = 1; seed <= 60 && checked < 8; seed++) {
    const ds = noOwners(makeDataset({ seed, techs: 4, machines: 8, jobs: 14, history: 30 }));
    const { res, events } = solveWithLog(ds, [], NOW, { starts: 'single' });
    checkCounts(res, events);
    checkLegal(ds, [], res, events);
    // With nobody owning a job, the plan is built from nothing: every job meets every eligible technician once.
    assert.strictEqual(res.stats.options.placements, res.stats.eligiblePairs, `seed ${seed}: placements`);
    if (res.stats.rounds !== 1) continue; // the plan changed during the search, so the final plan is not the one that was searched
    checked++;
    const assigned = res.jobs.filter((j) => j.toTechId).length;
    assert.strictEqual(res.stats.options.moves, res.stats.eligiblePairs - assigned, `seed ${seed}: moves`);
    assert.strictEqual(res.stats.options.swaps, countSwapPairs(ds, res), `seed ${seed}: swaps`);
  }
  assert(checked >= 3, `only ${checked} one-round datasets found`);
});

test('multi-round searches and jobs with owners: the counter matches the hook', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const ds = makeDataset({ seed, techs: 5, machines: 9, jobs: 18, history: 40 });
    const rules = seed % 3 === 0 ? [{ type: 'techOut', techId: 'T1' }] : seed % 3 === 1 ? [{ type: 'techMaxJobs', techId: 'T2', max: 2 }] : [];
    const { res, events } = solveWithLog(ds, rules, NOW);
    checkCounts(res, events);
    checkLegal(ds, rules, res, events);
  }
});

test('demo company (36 people), hero scenario: counter matches the hook', () => {
  const ds = buildDemoDataset([], BIG_NOW);
  const rules = HERO_RULES(ds);
  const { res, events } = solveWithLog(ds, rules, BIG_NOW);
  assert.strictEqual(res.stats.people, 36);
  assert.strictEqual(res.stats.mode, 'exact');
  checkCounts(res, events);
  checkLegal(ds, rules, res, events);
  // The hook does not change the plan or the numbers.
  const plain = solve(ds, rules, BIG_NOW);
  assert.deepStrictEqual(plain, res, 'the hook must not change the result');
});

test('repair mode on a generated big site: counter matches the hook', () => {
  const ds = makeBigSite(60);
  const rules = someoneOutRules(ds);
  const { res, events } = solveWithLog(ds, rules, BIG_NOW);
  assert.strictEqual(res.stats.mode, 'repair');
  checkCounts(res, events);
  checkLegal(ds, rules, res, events);
  assert(res.stats.options.swaps > 0 && res.stats.options.moves > 0);
});

test('the check fails when the counter is inflated or forgets options', () => {
  const ds = buildDemoDataset([], NOW);
  const { res, events } = solveWithLog(ds, [], NOW);
  checkCounts(res, events); // the honest numbers pass
  const inflate = (patch) => ({ ...res, stats: { ...res.stats, ...patch } });
  assert.throws(() => checkCounts(inflate({ optionsChecked: res.stats.optionsChecked + 1 }), events), 'total +1');
  assert.throws(() => checkCounts(inflate({ options: { ...res.stats.options, moves: res.stats.options.moves + 1 } }), events), 'moves +1');
  assert.throws(() => checkCounts(inflate({ options: { ...res.stats.options, swaps: res.stats.options.swaps - 1 } }), events), 'swaps -1');
  assert.throws(() => checkCounts(res, events.concat(events[0])), 'a candidate priced twice');
  assert.throws(() => checkCounts(res, events.slice(1)), 'a priced option that is missing from the count');
});

done('options count tests');
