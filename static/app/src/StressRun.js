/**
 * Runs the stress test in the browser with the real engine.
 *
 * One scenario at a time: "this person is out" for every technician and "this machine fails" for
 * every machine, each on top of today's rules. After every scenario we hand control back to the
 * browser (setTimeout 0), so the page stays alive and the heat map can light up tile by tile.
 * No artificial delays: the elapsed time is the real time of the run.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listStressScenarios, runStressScenario, summarizeStress } from './engine/stress';

/** Wait for the next paint (or 50 ms if the tab is hidden), then one more tick. */
export const nextPaint = () => new Promise((resolve) => {
  let done = false;
  const go = () => { if (!done) { done = true; setTimeout(resolve, 0); } };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go);
  setTimeout(go, 50);
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * @param {Object|null} dataset the loaded company
 * @param {number} now epoch ms the plans are built around
 * @param {Array} rootRules today's rules (real-world changes already set on the Plan tab)
 * @returns {{ run: Object|null, scenarios: Array, start: Function, stale: boolean }}
 */
export function useStressRun(dataset, now, rootRules) {
  const [run, setRun] = useState(null);
  const token = useRef(0);
  const rulesKey = JSON.stringify(rootRules || []);

  // Scenarios that make sense today: skip ones already in today's rules (that person is already out).
  const scenarios = useMemo(() => {
    if (!dataset) return [];
    const taken = new Set((rootRules || []).map((r) => JSON.stringify(r)));
    return listStressScenarios(dataset).filter((s) => !taken.has(JSON.stringify(s.rules[0])));
  }, [dataset, rulesKey]);

  // Stop a running test if the page goes away.
  useEffect(() => () => { token.current += 1; }, []);

  const start = useCallback(async () => {
    if (!dataset || !scenarios.length) return;
    token.current += 1;
    const mine = token.current;
    const rules = rootRules || [];
    const t0 = performance.now();
    const results = {};
    let options = 0;
    setRun({ status: 'running', results: {}, done: 0, total: scenarios.length, options: 0, t0, ms: 0, dataset, rulesKey, summary: null });
    await nextPaint();
    for (let i = 0; i < scenarios.length; i += 1) {
      if (token.current !== mine) return;
      const s = scenarios[i];
      // The real solver: best plan for "today's rules + this failure".
      const res = { ...runStressScenario(dataset, { ...s, rules: [...rules, ...s.rules] }, now), rules: s.rules };
      results[s.id] = res;
      options += res.optionsChecked;
      const last = i === scenarios.length - 1;
      const summary = last ? summarizeStress(scenarios.map((x) => results[x.id]), dataset) : null;
      setRun((r) => (token.current === mine && r ? {
        ...r, results: { ...results }, done: i + 1, options, ms: performance.now() - t0,
        status: last ? 'done' : 'running',
        summary,
      } : r));
      if (!last) await tick();
    }
  }, [dataset, scenarios, rootRules, rulesKey, now]);

  const stale = !!run && run.status === 'done' && (run.dataset !== dataset || run.rulesKey !== rulesKey);
  return { run, scenarios, start, stale };
}
