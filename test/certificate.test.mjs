// The verification pass (stats.certificate): after the search, the engine looks at every single
// move and every swap once more and reports that none of them lowers the cost.
// This test recounts the moves and swaps by brute force from the final plan, and checks the
// cost changes that the engine itself reported through opts.onPrice.
// Run: node test/certificate.test.mjs
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { solve, VERIFY_MAX_SIZE } from '../src/engine/solver.js';
import { runStressScenario, listStressScenarios } from '../src/engine/stress.js';
import { buildDemoDataset, HERO_RULES } from '../src/data/seed.js';
import { makeBigSite, someoneOutRules, BIG_NOW } from './big-site.mjs';
import { NOW, makeDataset, test, done } from './helpers.mjs';

const KIND = 'no single move or swap lowers the cost';

/** Brute force: how many single moves and swaps exist from the final plan (hard rules and job caps only). */
function bruteForce(ds, rules, res) {
  const out = new Set(rules.filter((r) => r.type === 'techOut').map((r) => r.techId));
  const caps = {};
  for (const r of rules) if (r.type === 'techMaxJobs') caps[r.techId] = r.max;
  const avoid = (id) => rules.filter((r) => r.type === 'techAvoidLocation' && r.techId === id).map((r) => r.location);
  const can = (t, job) =>
    t.available !== false && !out.has(t.id) && t.certs.includes(job.machineType) && !(t.avoidLocations || []).includes(job.location) && !avoid(t.id).includes(job.location);
  const jobsOf = {};
  for (const j of res.jobs) if (j.toTechId) jobsOf[j.toTechId] = (jobsOf[j.toTechId] || 0) + 1;
  let moves = 0;
  for (const j of res.jobs) {
    for (const t of ds.technicians) {
      if (t.id === j.toTechId || !can(t, j)) continue;
      if (caps[t.id] != null && (jobsOf[t.id] || 0) >= caps[t.id]) continue; // no room
      moves++;
    }
  }
  const byId = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const owned = res.jobs.filter((j) => j.toTechId);
  let swaps = 0;
  for (let a = 0; a < owned.length; a++) {
    for (let b = a + 1; b < owned.length; b++) {
      const x = owned[a];
      const y = owned[b];
      if (x.toTechId !== y.toTechId && can(byId[y.toTechId], x) && can(byId[x.toTechId], y)) swaps++;
    }
  }
  return { moves, swaps };
}

function solveWithLog(ds, rules, now, opts = {}) {
  const events = [];
  const res = solve(ds, rules, now, { ...opts, onPrice: (e) => events.push(e) });
  return { res, events };
}

/** The certificate must match a brute-force recount and the engine's own reported cost changes. */
function checkCertificate(ds, rules, res, events, label) {
  const c = res.stats.certificate;
  assert(c, `${label}: certificate missing`);
  assert.strictEqual(res.stats.certificateSkipped, null, `${label}: skipped although verified`);
  assert.strictEqual(c.verified, true, `${label}: not verified`);
  assert.strictEqual(c.kind, KIND);
  assert.strictEqual(c.checked, c.movesChecked + c.swapsChecked, `${label}: checked is not moves + swaps`);
  assert(Number.isInteger(c.extraRounds) && c.extraRounds >= 0);
  const brute = bruteForce(ds, rules, res);
  assert.strictEqual(c.movesChecked, brute.moves, `${label}: movesChecked ${c.movesChecked} vs brute force ${brute.moves}`);
  assert.strictEqual(c.swapsChecked, brute.swaps, `${label}: swapsChecked ${c.swapsChecked} vs brute force ${brute.swaps}`);
  // The reported cost changes of the last (clean) pass: every one is >= 0 within the tolerance.
  const verify = events.filter((e) => e.kind === 'verifyMove' || e.kind === 'verifySwap');
  const lastRound = Math.max(...verify.map((e) => e.round));
  const clean = verify.filter((e) => e.round === lastRound);
  assert.strictEqual(clean.filter((e) => e.kind === 'verifyMove').length, c.movesChecked, `${label}: hook saw a different number of moves`);
  assert.strictEqual(clean.filter((e) => e.kind === 'verifySwap').length, c.swapsChecked, `${label}: hook saw a different number of swaps`);
  for (const e of clean) assert(e.delta >= -1e-6, `${label}: ${e.kind} ${e.jobId} on ${e.techId} lowers the cost by ${-e.delta}`);
  // The verification is not part of "options checked".
  assert.strictEqual(res.stats.optionsChecked, res.stats.options.placements + res.stats.options.moves + res.stats.options.swaps + res.stats.options.explained);
}

test('demo company, hero scenario: certificate is present, verified and matches a brute-force recount', () => {
  const ds = buildDemoDataset([], BIG_NOW);
  const rules = HERO_RULES(ds);
  const { res, events } = solveWithLog(ds, rules, BIG_NOW);
  assert.strictEqual(res.stats.people, 36);
  checkCertificate(ds, rules, res, events, 'hero');
  assert.strictEqual(res.stats.certificate.extraRounds, 0, 'the search already ended on a verified plan');
  assert(res.stats.certificate.movesChecked > 100 && res.stats.certificate.swapsChecked > 100);
  console.log(`      hero: ${res.stats.certificate.movesChecked} moves + ${res.stats.certificate.swapsChecked} swaps verified`);
});

test('demo company without rules, and with job limits and a technician out', () => {
  const ds = buildDemoDataset([], BIG_NOW);
  for (const [label, rules] of [
    ['no rules', []],
    ['caps', [{ type: 'techMaxJobs', techId: 'T3', max: 2 }, { type: 'techMaxJobs', techId: 'T5', max: 1 }, { type: 'techOut', techId: 'T1' }]],
  ]) {
    const { res, events } = solveWithLog(ds, rules, BIG_NOW);
    checkCertificate(ds, rules, res, events, label);
  }
});

test('120 random small sites: always verified, plan unchanged by verification', () => {
  for (let seed = 1; seed <= 120; seed++) {
    const ds = makeDataset({ seed, techs: 2 + (seed % 5), machines: 9, jobs: 6 + (seed % 20), history: 30 });
    const rules = seed % 3 === 0 ? [{ type: 'techOut', techId: 'T1' }] : seed % 3 === 1 ? [{ type: 'techMaxJobs', techId: 'T2', max: 2 }] : [];
    const { res, events } = solveWithLog(ds, rules, NOW);
    checkCertificate(ds, rules, res, events, `seed ${seed}`);
    // Switching verification off gives the same plan: when the search is done, the pass finds nothing.
    const off = solve(ds, rules, NOW, { verify: false });
    assert.deepStrictEqual(off.jobs, res.jobs, `seed ${seed}: verification changed the plan`);
    assert.strictEqual(res.stats.certificate.extraRounds, 0, `seed ${seed}: the search missed an improvement`);
  }
});

test('verification can be switched off, is skipped in repair mode and on too big sites', () => {
  const ds = buildDemoDataset([], BIG_NOW);
  const off = solve(ds, HERO_RULES(ds), BIG_NOW, { verify: false });
  assert.strictEqual(off.stats.certificate, null);
  assert.strictEqual(off.stats.certificateSkipped, 'off');

  const rep = solve(ds, HERO_RULES(ds), BIG_NOW, { mode: 'repair' });
  assert.strictEqual(rep.stats.mode, 'repair');
  assert.strictEqual(rep.stats.certificate, null);
  assert.strictEqual(rep.stats.certificateSkipped, 'repair mode');

  const big = makeBigSite(14); // 84 people x 280 jobs = 23520 > VERIFY_MAX_SIZE
  assert(big.technicians.length * big.workOrders.length > VERIFY_MAX_SIZE);
  const bigRules = someoneOutRules(big);
  const skipped = solve(big, bigRules, BIG_NOW);
  assert.strictEqual(skipped.stats.mode, 'exact');
  assert.strictEqual(skipped.stats.certificate, null);
  assert.strictEqual(skipped.stats.certificateSkipped, 'site too big');
  const forced = solve(big, bigRules, BIG_NOW, { verify: true });
  assert.strictEqual(forced.stats.certificate.verified, true);
  assert.strictEqual(forced.stats.certificateSkipped, null);

  const mid = makeBigSite(12); // 72 x 240 = 17280, under the limit
  const midRes = solve(mid, someoneOutRules(mid), BIG_NOW);
  assert.strictEqual(midRes.stats.certificate.verified, true);
});

test('the stress test solves with verify: false (speed)', () => {
  // runStressScenario does not return the solver's stats, so check the source line that makes the call.
  const src = readFileSync(new URL('../src/engine/stress.js', import.meta.url), 'utf8');
  assert(/solve\(dataset, scenario\.rules, now, \{ verify: false \}\)/.test(src), 'runStressScenario must pass { verify: false }');
  const ds = buildDemoDataset([], BIG_NOW);
  const r = runStressScenario(ds, listStressScenarios(ds)[0], BIG_NOW);
  assert(r.optionsChecked > 0 && !('certificate' in r));
});

done('certificate tests');
