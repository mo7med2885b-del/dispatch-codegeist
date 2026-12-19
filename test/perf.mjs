// Small benchmark for the engine (run: node test/perf.mjs, or node test/perf.mjs --big to add 1000 people).
// The first row is the real demo company (36 people, the hero scenario).
// The other rows solve copies of a small test site (6 people and 20 jobs per copy) with 5% of the
// people out. Those sizes are generated copies, not customer data.
// Every row includes the explanations. Times are measured here, outside the engine (the engine has no clock).
import { makeBigSite, someoneOutRules, BIG_NOW } from './big-site.mjs';
import { solve } from '../src/engine/solver.js';
import { buildDemoDataset, HERO_RULES } from '../src/data/seed.js';

// [copies of the small test site]
const sizes = [1, 2, 6, 17, 50];
if (process.argv.includes('--big')) sizes.push(167);

console.log('people  jobs      ms  optionsChecked  rounds  mode    late(before->after)');
function print(r, ms, label = '') {
  const { people, jobs, optionsChecked, rounds, mode } = r.stats;
  const m = r.metrics;
  console.log(
    `${String(people).padStart(6)} ${String(jobs).padStart(5)} ${String(ms).padStart(7)} ${String(optionsChecked).padStart(15)} ${String(rounds).padStart(7)}  ${mode.padEnd(7)} ${m.before.late} -> ${m.after.late}${label}`
  );
}

{
  const demo = buildDemoDataset([], BIG_NOW);
  const t0 = performance.now();
  const r = solve(demo, HERO_RULES(demo), BIG_NOW);
  print(r, Math.round(performance.now() - t0), '   <- cooling company, hero scenario');
}
for (const k of sizes) {
  const ds = makeBigSite(k);
  const rules = someoneOutRules(ds);
  const t0 = performance.now();
  const r = solve(ds, rules, BIG_NOW);
  print(r, Math.round(performance.now() - t0));
}
