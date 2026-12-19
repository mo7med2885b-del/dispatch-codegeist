// Small benchmark for the engine (run: node test/perf.mjs, or node test/perf.mjs --big to add 1000 people).
// Each row solves a copy of the demo site with 5% of the people out, including the explanations.
// Times are measured here, outside the engine (the engine itself has no clock).
import { makeBigSite, someoneOutRules, BIG_NOW } from './big-site.mjs';
import { solve } from '../src/engine/solver.js';

// [copies of the demo site]: 6 people and 20 jobs each
const sizes = [1, 2, 6, 17, 50];
if (process.argv.includes('--big')) sizes.push(167);

console.log('people  jobs      ms  optionsChecked  rounds  mode    late(before->after)');
for (const k of sizes) {
  const ds = makeBigSite(k);
  const rules = someoneOutRules(ds);
  const t0 = performance.now();
  const r = solve(ds, rules, BIG_NOW);
  const ms = Math.round(performance.now() - t0);
  const { people, jobs, optionsChecked, rounds, mode } = r.stats;
  const m = r.metrics;
  console.log(
    `${String(people).padStart(6)} ${String(jobs).padStart(5)} ${String(ms).padStart(7)} ${String(optionsChecked).padStart(15)} ${String(rounds).padStart(7)}  ${mode.padEnd(7)} ${m.before.late} -> ${m.after.late}`
  );
}
