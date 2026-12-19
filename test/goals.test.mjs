// Goals (balanced, fewest changes, least overtime, best match) and compareGoals().
// Run: node test/goals.test.mjs
import assert from 'node:assert';
import { solve, GOALS, getGoal } from '../src/engine/solver.js';
import { compareGoals } from '../src/engine/decide.js';
import { buildDemoDataset, HERO_RULES } from '../src/data/seed.js';
import { makeBigSite, someoneOutRules, BIG_NOW } from './big-site.mjs';
import { NOW, HOUR, assertHardRules, test, done } from './helpers.mjs';

const demo = buildDemoDataset([], BIG_NOW); // the cooling company: 36 people
const hero = HERO_RULES(demo); // three technicians sick + a hospital chiller down
const GOAL_IDS = ['balanced', 'fewest-changes', 'least-overtime', 'best-match'];

/** The plan as "job>tech" text (the order of each person's jobs follows from it). */
const planOf = (res) => res.jobs.map((j) => `${j.id}>${j.toTechId}`).join('|');

test('GOALS: four goals with id, label, one-line text and full weights; only soft weights differ', () => {
  assert.deepStrictEqual(GOALS.map((g) => g.id), GOAL_IDS);
  const base = GOALS[0].weights;
  for (const g of GOALS) {
    assert(g.label && g.short && g.weights, `${g.id}: label, short and weights are required`);
    assert(!/optimal/i.test(g.label + g.short), 'wording: never "optimal"');
    assert(Object.isFrozen(g) && Object.isFrozen(g.weights), `${g.id} must be frozen (shared, never changed)`);
    // on-time stays first in every goal: the weights for late and unassigned jobs never change
    for (const k of ['unassigned', 'unassignedCritical', 'late', 'lateCritical', 'latenessPerHour']) assert.strictEqual(g.weights[k], base[k], `${g.id}: ${k} must not change`);
  }
  assert.strictEqual(base.moved, 50, 'balanced keeps the engine weights');
  const w = (id) => getGoal(id).weights;
  assert.strictEqual(w('fewest-changes').moved, base.moved * 4);
  assert.strictEqual(w('least-overtime').overtimePerHour, base.overtimePerHour * 4);
  assert.strictEqual(w('least-overtime').loadPerHour, base.loadPerHour * 2);
  assert.strictEqual(w('best-match').experience, base.experience * 4);
  assert.strictEqual(getGoal('nonsense').id, 'balanced');
  assert.strictEqual(getGoal(undefined).id, 'balanced');
});

test('every goal keeps the hard rules and puts on-time first on the hero scenario', () => {
  for (const g of GOALS) {
    const res = solve(demo, hero, BIG_NOW, { goal: g.id });
    assert.strictEqual(res.stats.goal, g.id);
    assertHardRules(demo, hero, res, BIG_NOW);
    assert.strictEqual(res.metrics.after.late, 0, `${g.id}: late jobs`);
    assert.strictEqual(res.metrics.after.criticalLate, 0, `${g.id}: critical late jobs`);
    assert.strictEqual(res.metrics.after.unassigned, 0, `${g.id}: unassigned jobs`);
  }
});

test('the default goal gives exactly the plan of a call without a goal; an unknown goal falls back to it', () => {
  const plain = solve(demo, hero, BIG_NOW);
  assert.strictEqual(plain.stats.goal, 'balanced');
  assert.deepStrictEqual(solve(demo, hero, BIG_NOW, { goal: 'balanced' }), plain);
  assert.deepStrictEqual(solve(demo, hero, BIG_NOW, { goal: 'nonsense' }), plain);
});

test('deterministic, and goals do not leak into each other (interleaved calls)', () => {
  const frozenWeights = JSON.stringify(GOALS);
  const first = {};
  for (const id of GOAL_IDS) first[id] = solve(demo, hero, BIG_NOW, { goal: id });
  // another order, and each one twice
  for (const id of GOAL_IDS.slice().reverse()) {
    assert.deepStrictEqual(solve(demo, hero, BIG_NOW, { goal: id }), first[id], `${id} changed between calls`);
    assert.deepStrictEqual(solve(demo, hero, BIG_NOW, { goal: id }), first[id], `${id} not deterministic`);
  }
  assert.strictEqual(JSON.stringify(GOALS), frozenWeights, 'the goal weights must never be changed by a solve');
});

test('fewest-changes moves no more jobs than balanced; least-overtime has no more overtime', () => {
  const scenarios = [['hero', hero], ['no rules', []], ['one sick', [{ type: 'techOut', techId: 'T3' }]]];
  for (const [label, rules] of scenarios) {
    const bal = solve(demo, rules, BIG_NOW, { goal: 'balanced' });
    const few = solve(demo, rules, BIG_NOW, { goal: 'fewest-changes' });
    const ot = solve(demo, rules, BIG_NOW, { goal: 'least-overtime' });
    assert(few.metrics.after.moved <= bal.metrics.after.moved, `${label}: moved ${few.metrics.after.moved} > ${bal.metrics.after.moved}`);
    assert(ot.metrics.after.overtimeHours <= bal.metrics.after.overtimeHours, `${label}: overtime ${ot.metrics.after.overtimeHours} > ${bal.metrics.after.overtimeHours}`);
  }
});

test('compareGoals: shape, headline numbers, keep-as-is baseline, totals', () => {
  const cmp = compareGoals(demo, hero, BIG_NOW);
  assert.deepStrictEqual(Object.keys(cmp).sort(), ['certificateAll', 'keepAsIs', 'options', 'recommended', 'totalOptionsChecked']);
  assert.deepStrictEqual(cmp.options.map((o) => o.goal), GOAL_IDS);
  for (const o of cmp.options) {
    assert.deepStrictEqual(Object.keys(o).sort(), ['goal', 'headline', 'label', 'result', 'sameAsOther', 'short']);
    assert.deepStrictEqual(Object.keys(o.headline).sort(), ['criticalLate', 'experienceMatches', 'late', 'moved', 'overtimeHours', 'unassigned', 'warnings']);
    const a = o.result.metrics.after;
    assert.strictEqual(o.headline.late, a.late);
    assert.strictEqual(o.headline.criticalLate, a.criticalLate);
    assert.strictEqual(o.headline.unassigned, a.unassigned);
    assert.strictEqual(o.headline.moved, a.moved);
    assert.strictEqual(o.headline.overtimeHours, a.overtimeHours);
    assert.strictEqual(o.headline.warnings, o.result.flags.length);
    assert.strictEqual(o.result.stats.goal, o.goal);
    // experience matches recounted from the history and the plan
    const fixed = new Set(demo.history.map((h) => `${h.techId}|${h.machineId}`));
    const expected = o.result.jobs.filter((j) => j.moved && j.toTechId && fixed.has(`${j.toTechId}|${j.machineId}`)).length;
    assert.strictEqual(o.headline.experienceMatches, expected);
    assert(o.headline.experienceMatches <= o.headline.moved);
  }
  const before = cmp.options[0].result.metrics.before;
  assert.deepStrictEqual({ late: cmp.keepAsIs.late, criticalLate: cmp.keepAsIs.criticalLate, unassigned: cmp.keepAsIs.unassigned }, { late: before.late, criticalLate: before.criticalLate, unassigned: before.unassigned });
  assert(before.late > 0, 'the hero day is bad if nothing is done');
  const bal = cmp.options[0].result.stats;
  assert(Number.isFinite(cmp.keepAsIs.cost) && cmp.keepAsIs.cost > bal.planCostBalanced, 'doing nothing must cost more than the plan');
  // The goals share one search, so each priced candidate is counted once: the shared search plus every result's "why not them" options.
  const searched = cmp.options[0].result.stats.starts.searchOptions;
  for (const o of cmp.options) {
    assert.strictEqual(o.result.stats.starts.shared, true);
    assert.strictEqual(o.result.stats.starts.searchOptions, searched, 'one search for all goals');
    assert.strictEqual(o.result.stats.optionsChecked, searched + o.result.stats.options.explained, 'a result reports the search that found its plan');
  }
  assert.strictEqual(cmp.totalOptionsChecked, searched + cmp.options.reduce((s, o) => s + o.result.stats.options.explained, 0));
  assert.strictEqual(cmp.certificateAll, true);
  // each option is the real solve result for its goal
  for (const o of cmp.options) assert.deepStrictEqual(o.result, solve(demo, hero, BIG_NOW, { goal: o.goal }));
});

test('compareGoals: recommended follows the rule and is deterministic', () => {
  for (const [label, rules] of [['hero', hero], ['none', []], ['one sick', [{ type: 'techOut', techId: 'T3' }]]]) {
    const cmp = compareGoals(demo, rules, BIG_NOW);
    // the rule, written again: fewest late critical, late, unassigned, then lowest cost under balanced weights; tie -> balanced
    const key = (o) => [o.headline.criticalLate, o.headline.late, o.headline.unassigned, Math.round(o.result.stats.planCostBalanced * 100)];
    const less = (x, y) => {
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
      return false;
    };
    let best = cmp.options[0]; // balanced is first
    for (const o of cmp.options.slice(1)) if (less(key(o), key(best))) best = o;
    assert.strictEqual(cmp.recommended, best.goal, `${label}: recommended`);
    assert.deepStrictEqual(compareGoals(demo, rules, BIG_NOW), cmp, `${label}: not deterministic`);
    console.log(`      ${label}: recommended ${cmp.recommended}; moved ${cmp.options.map((o) => o.headline.moved).join('/')}; overtime ${cmp.options.map((o) => o.headline.overtimeHours).join('/')}`);
  }
});

test('compareGoals: a goal that is worse on lateness is never recommended (rule order)', () => {
  // A site where one technician is out and the rest are tight: whatever the goals do, the recommended
  // plan must not have more late critical jobs than any other option.
  const cmp = compareGoals(demo, [...hero, { type: 'techOut', techId: 'T4' }, { type: 'techOut', techId: 'T5' }], BIG_NOW);
  const rec = cmp.options.find((o) => o.goal === cmp.recommended).headline;
  for (const o of cmp.options) {
    assert(rec.criticalLate <= o.headline.criticalLate);
    if (rec.criticalLate === o.headline.criticalLate) assert(rec.late <= o.headline.late);
  }
});

test('compareGoals: sameAsOther marks identical plans', () => {
  // A tiny site with plenty of room: the plan is the same whatever the goal.
  const tech = (id) => ({ id, name: `Tech ${id}`, certs: ['pump'], location: 'Building A', shiftHours: 8, available: true });
  const tiny = {
    technicians: [tech('A'), tech('B')],
    machines: [{ id: 'M1', name: 'Pump 1', type: 'pump', criticality: 'normal', location: 'Building A' }],
    workOrders: [1, 2, 3].map((n) => ({ id: `W${n}`, title: `Job ${n}`, machineId: 'M1', estHours: 1, dueAt: NOW + 12 * HOUR, status: 'open', assigneeTechId: null })),
    history: [],
  };
  const same = compareGoals(tiny, [], NOW);
  assert.strictEqual(same.options[0].sameAsOther, null);
  for (const o of same.options.slice(1)) assert.strictEqual(o.sameAsOther, 'balanced', `${o.goal} has the same plan as balanced`);
  assert.strictEqual(same.recommended, 'balanced', 'a tie goes to balanced');

  // On the hero day: recount which plans are identical, independently.
  const cmp = compareGoals(demo, hero, BIG_NOW);
  cmp.options.forEach((o, i) => {
    const earlier = cmp.options.slice(0, i).find((p) => planOf(p.result) === planOf(o.result));
    assert.strictEqual(o.sameAsOther, earlier ? earlier.goal : null, `${o.goal}: sameAsOther`);
  });
});

test('compareGoals: reuse does not solve a goal again; subsets and options work', () => {
  const bal = solve(demo, hero, BIG_NOW, { goal: 'balanced' });
  const seen = [];
  const cmp = compareGoals(demo, hero, BIG_NOW, { reuse: { balanced: bal }, onPrice: (e) => seen.push(e) });
  assert.strictEqual(cmp.options[0].result, bal, 'the given result is used as it is');
  const priced = seen.filter((e) => ['placements', 'moves', 'swaps', 'explained'].includes(e.kind)).length;
  // The other three goals need the shared search (every goal's plan depends on all the starts), plus their own "why not them" options.
  // Balanced is not built again: its own "why not them" options are not priced a second time.
  assert.strictEqual(priced, cmp.totalOptionsChecked - bal.stats.options.explained, 'balanced is not built again, the search runs once');
  const none = [];
  compareGoals(demo, hero, BIG_NOW, { reuse: Object.fromEntries(GOAL_IDS.map((id) => [id, solve(demo, hero, BIG_NOW, { goal: id })])), onPrice: (e) => none.push(e) });
  assert.strictEqual(none.length, 0, 'with every goal given, nothing is solved');

  const some = compareGoals(demo, hero, BIG_NOW, { goals: ['best-match', 'balanced', 'best-match'], verify: false });
  assert.deepStrictEqual(some.options.map((o) => o.goal), ['best-match', 'balanced']);
  assert.strictEqual(some.certificateAll, false, 'verify: false gives no certificates');
  assert.strictEqual(some.options[0].result.stats.certificateSkipped, 'off');
});

test('compareGoals: 36 people / 120 jobs, 4 goals, with verification, under 300 ms', () => {
  const big6 = makeBigSite(6);
  const cases = [['cooling company, hero', demo, hero], ['6 x demo site', big6, someoneOutRules(big6, 6)]];
  for (const [label, ds, rules] of cases) {
    let best = Infinity;
    let cmp;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      cmp = compareGoals(ds, rules, BIG_NOW);
      best = Math.min(best, performance.now() - t0);
    }
    console.log(`      ${label}: ${ds.technicians.length} people / ${cmp.options[0].result.jobs.length} jobs, 4 goals: ${Math.round(best)} ms, ${cmp.totalOptionsChecked} options, certificates ${cmp.certificateAll}`);
    assert(best < 300, `${label}: took ${Math.round(best)} ms`);
    assert.strictEqual(cmp.certificateAll, true);
    for (const o of cmp.options) assertHardRules(ds, rules, o.result, BIG_NOW);
  }
});

done('goals tests');
