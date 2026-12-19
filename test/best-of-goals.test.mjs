// The plan returned for a goal must be the best plan the engine knows for that goal.
// "Best" is measured under the weights of the goal itself: the plan for goal G, priced with G's weights,
// must cost no more than the plan returned for any other goal, priced with the same weights.
// Before multi-start, the default plan ('balanced') was sometimes beaten by another goal's plan.
// Run: node test/best-of-goals.test.mjs
import assert from 'node:assert';
import { solve, solveGoals, priceUnderGoal, GOALS } from '../src/engine/solver.js';
import { listStressScenarios } from '../src/engine/stress.js';
import { buildDemoDataset, HERO_RULES } from '../src/data/seed.js';
import { BIG_NOW } from './big-site.mjs';
import { NOW, makeDataset, test, done } from './helpers.mjs';

const EPS = 1e-6; // the engine treats cost differences below this as a tie
const IDS = GOALS.map((g) => g.id);

// ---- The cases: the demo company (hero day, no rules, every stress scenario) and 100 generated sites.
const demo = buildDemoDataset([], BIG_NOW);
const cases = [{ label: 'demo: hero', ds: demo, rules: HERO_RULES(demo), now: BIG_NOW }, { label: 'demo: no rules', ds: demo, rules: [], now: BIG_NOW }];
for (const s of listStressScenarios(demo)) cases.push({ label: `demo: ${s.id}`, ds: demo, rules: s.rules, now: BIG_NOW });
for (let seed = 1; seed <= 100; seed++) {
  const ds = makeDataset({ seed, techs: 4 + (seed % 5), machines: 8, jobs: 12 + (seed % 15), history: 40 });
  const rules = [[], [{ type: 'techOut', techId: 'T1' }], [{ type: 'techMaxJobs', techId: 'T2', max: 2 }], [{ type: 'machineDown', machineId: 'M1' }]][seed % 4];
  cases.push({ label: `generated site ${seed}`, ds, rules, now: NOW });
}

/** Results of all goals for a case, with the new engine and with the single start of the earlier engine. */
const solved = new Map();
function resultsFor(c, starts) {
  const key = `${c.label}|${starts}`;
  if (!solved.has(key)) solved.set(key, solveGoals(c.ds, c.rules, c.now, IDS, starts === 'single' ? { starts: 'single' } : {}));
  return solved.get(key);
}
/** Cost of every goal's plan under the weights of goal `g`. */
const costs = (c, results, g) => results.map((r) => priceUnderGoal(c.ds, c.rules, c.now, r, g));

/** Cases where the default plan costs more (under balanced weights) than the plan of some other goal. */
function beatenDefault(starts) {
  const beaten = [];
  for (const c of cases) {
    const r = resultsFor(c, starts);
    const x = costs(c, r, 'balanced');
    if (x.some((v) => v < x[0] - EPS)) beaten.push(c.label);
  }
  return beaten;
}

test('every goal: its plan, priced with its own weights, is no more expensive than any other goal\'s plan', () => {
  let checked = 0;
  for (const c of cases) {
    const r = resultsFor(c, 'multi');
    IDS.forEach((g, gi) => {
      const x = costs(c, r, g);
      for (let h = 0; h < x.length; h++) assert(x[gi] <= x[h] + EPS, `${c.label}: goal ${g} costs ${x[gi]} but the plan of ${IDS[h]} costs ${x[h]} under the same weights`);
      checked++;
    });
  }
  assert.strictEqual(checked, cases.length * IDS.length);
  console.log(`      ${cases.length} cases x ${IDS.length} goals checked`);
});

test('the engine says what it costs: priceUnderGoal matches stats.planCost of the result', () => {
  for (const c of cases.slice(0, 12).concat(cases.slice(100, 106))) {
    const r = resultsFor(c, 'multi');
    r.forEach((res, i) => {
      const x = priceUnderGoal(c.ds, c.rules, c.now, res, IDS[i]);
      assert(Math.abs(x - res.stats.planCost) < 0.01, `${c.label} ${IDS[i]}: ${x} vs ${res.stats.planCost}`);
    });
  }
});

test('the old default plan was beaten before and is never beaten now; the new default is never worse than the old one', () => {
  const before = beatenDefault('single');
  const after = beatenDefault('multi');
  console.log(`      default plan beaten by another goal's plan: before ${before.length} of ${cases.length} cases, now ${after.length}`);
  assert(before.length > 0, 'the single-start engine is expected to be beaten in some cases (that is the reason for multi-start)');
  assert.strictEqual(after.length, 0, `still beaten: ${after.join(', ')}`);
  // the new default costs no more than the old default (under the balanced weights, which both minimise)
  let better = 0;
  for (const c of cases) {
    const oldCost = priceUnderGoal(c.ds, c.rules, c.now, resultsFor(c, 'single')[0], 'balanced');
    const newCost = priceUnderGoal(c.ds, c.rules, c.now, resultsFor(c, 'multi')[0], 'balanced');
    assert(newCost <= oldCost + EPS, `${c.label}: new default ${newCost} is worse than the old default ${oldCost}`);
    if (newCost < oldCost - EPS) better++;
  }
  console.log(`      new default is cheaper than the old default in ${better} cases, equal in ${cases.length - better}`);
});

test('the same for every other goal: multi-start is never worse than the single start', () => {
  for (const c of cases) {
    const a = resultsFor(c, 'single');
    const b = resultsFor(c, 'multi');
    IDS.forEach((g, gi) => {
      const oldCost = priceUnderGoal(c.ds, c.rules, c.now, a[gi], g);
      const newCost = priceUnderGoal(c.ds, c.rules, c.now, b[gi], g);
      assert(newCost <= oldCost + EPS, `${c.label} ${g}: ${newCost} > ${oldCost}`);
    });
  }
});

test('hero day of the demo company: the old default cost 971.95, the new one is lower and is the best of all goals', () => {
  const c = cases[0];
  const old = resultsFor(c, 'single')[0];
  const now = resultsFor(c, 'multi')[0];
  assert.strictEqual(old.stats.planCost, 971.95, 'frozen cost of the old default plan');
  assert(now.stats.planCost < 880, `new default costs ${now.stats.planCost}`);
  assert.strictEqual(now.metrics.after.late, 0);
  assert.strictEqual(now.metrics.after.criticalLate, 0);
  console.log(`      hero day: old ${old.stats.planCost}, now ${now.stats.planCost}, options ${now.stats.optionsChecked}, started from ${now.stats.starts.bestStart}`);
});

test('stats.starts: tried, best start, costs; the certificate is for the returned plan; options are all counted', () => {
  const c = cases[0];
  const [res] = resultsFor(c, 'multi');
  const s = res.stats.starts;
  assert(s.tried >= 2 && Number.isInteger(s.tried));
  assert(/^(greedy|warm|kick|goal:(balanced|fewest-changes|least-overtime|best-match))$/.test(s.bestStart), s.bestStart);
  assert(Array.isArray(s.costs) && s.costs.length >= s.tried);
  assert.strictEqual(Math.min(...s.costs.map((x) => x.cost)), s.costs.find((x) => x.start === s.bestStart).cost);
  assert.strictEqual(res.stats.certificate.verified, true);
  assert.strictEqual(res.stats.certificate.extraRounds, 0, 'the plan we return is already a local optimum for its goal');
  // the single start path reports itself too
  const single = resultsFor(c, 'single')[0];
  assert.strictEqual(single.stats.starts.shared, false);
  assert(res.stats.optionsChecked > single.stats.optionsChecked, 'more starts, more options, all counted');
});

test('one solve call gives the same result as asking for all goals at once', () => {
  for (const c of [cases[0], cases[1], cases[20], cases[110], cases[150]]) {
    const all = resultsFor(c, 'multi');
    IDS.forEach((g, i) => assert.deepStrictEqual(solve(c.ds, c.rules, c.now, { goal: g }), all[i], `${c.label} ${g}`));
  }
});

test('a second solve after applying a plan moves nothing, for every goal (the plan is a fixed point)', () => {
  for (const c of cases.slice(0, 8).concat(cases.slice(90, 110))) {
    const r = resultsFor(c, 'multi');
    r.forEach((res, i) => {
      const owner = new Map(res.jobs.map((j) => [j.id, j.toTechId]));
      const ds = { ...c.ds, workOrders: c.ds.workOrders.map((w) => (owner.has(w.id) ? { ...w, assigneeTechId: owner.get(w.id) } : w)) };
      const again = solve(ds, c.rules, c.now, { goal: IDS[i] });
      const moved = again.jobs.filter((j) => j.moved && !j.synthetic && owner.has(j.id) && owner.get(j.id) !== null);
      assert.strictEqual(moved.length, 0, `${c.label} ${IDS[i]}: second solve moved ${moved.map((j) => j.id).join(', ')}`);
    });
  }
});

test('speed: one full solve with certificate < 150 ms, four goals together < 500 ms (best of 3, 36 people / 120 jobs)', () => {
  const best = (fn) => {
    let b = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      fn();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  const hero = cases[0];
  const one = best(() => solve(hero.ds, hero.rules, hero.now));
  const four = best(() => solveGoals(hero.ds, hero.rules, hero.now, IDS));
  console.log(`      hero day: one solve ${Math.round(one)} ms, four goals ${Math.round(four)} ms`);
  assert(one < 150, `one solve took ${Math.round(one)} ms`);
  assert(four < 500, `four goals took ${Math.round(four)} ms`);
});

test('speed: the stress test of the demo company (78 scenarios, no verification) < 4 s', () => {
  const t0 = performance.now();
  const scenarios = listStressScenarios(demo);
  for (const s of scenarios) solve(demo, s.rules, BIG_NOW, { verify: false });
  const ms = performance.now() - t0;
  console.log(`      ${scenarios.length} scenarios: ${Math.round(ms)} ms`);
  assert.strictEqual(scenarios.length, 78);
  assert(ms < 4000, `took ${Math.round(ms)} ms`);
});

done('best-of-goals tests');
