/**
 * Stress test for the whole site ("what if ... ?" for every person and every machine).
 *
 * For each technician we ask "what if this person is out all day?" and for each machine
 * "what if this machine fails now?". Every question is answered by the real solver
 * (the best plan under the hard rules), then rated safe / watch / danger.
 *
 * Pure functions: no I/O, no clock, no globals. They run in the browser and in Forge.
 * The UI can call the pieces one by one (and yield between scenarios so the page stays
 * responsive), or call runStress() to do everything in one go.
 *
 * Verdict thresholds (applied to the BEST plan the solver finds for the scenario):
 *   danger : at least one critical job is still late, or at least one job has nobody to do it
 *   watch  : otherwise, at least one job is still late, or the plan moves many jobs
 *            (moves >= max(6, 25% of the open jobs))
 *   safe   : everything is on time and only a few jobs move
 *
 * Severity (higher = worse), from the best plan:
 *   1000 per late critical job + 100 per late job + 30 per unassigned job
 *   + 3 per moved job + 1 per overtime hour.
 */
import { solve } from './solver.js';
import { describeRule } from './rules.js';

// Severity weights: late critical jobs weigh most, overtime least.
const SEVERITY = { criticalLate: 1000, late: 100, unassigned: 30, moved: 3, overtimeHour: 1 };
// "Many moves" = at least this many jobs, and at least this share of all jobs.
const WATCH_MOVES_MIN = 6;
const WATCH_MOVES_SHARE = 0.25;

/**
 * One scenario per technician (out all day) and one per machine (fails now).
 * @returns {Array<{ id: string, kind: 'techOut'|'machineDown', label: string, rules: Array }>}
 */
export function listStressScenarios(dataset) {
  const scenarios = [];
  for (const t of dataset.technicians || []) {
    const rule = { type: 'techOut', techId: t.id };
    scenarios.push({ id: `techOut:${t.id}`, kind: 'techOut', label: describeRule(rule, dataset), rules: [rule] });
  }
  for (const m of dataset.machines || []) {
    const rule = { type: 'machineDown', machineId: m.id };
    scenarios.push({ id: `machineDown:${m.id}`, kind: 'machineDown', label: describeRule(rule, dataset), rules: [rule] });
  }
  return scenarios;
}

/** Rate a plan: severity number and verdict. `after` = metrics.after of the solve result. */
function rate(after, moved, openJobs) {
  const severity =
    after.criticalLate * SEVERITY.criticalLate +
    after.late * SEVERITY.late +
    after.unassigned * SEVERITY.unassigned +
    moved * SEVERITY.moved +
    after.overtimeHours * SEVERITY.overtimeHour;
  let verdict = 'safe';
  if (after.criticalLate > 0 || after.unassigned > 0) verdict = 'danger';
  else if (after.late > 0 || moved >= Math.max(WATCH_MOVES_MIN, Math.ceil(WATCH_MOVES_SHARE * openJobs))) verdict = 'watch';
  return { severity: Math.round(severity * 10) / 10, verdict };
}

/**
 * Solve one scenario and rate it.
 * @returns {Object} { ...scenario, metrics, flags, movedCount, optionsChecked, severity, verdict }
 */
export function runStressScenario(dataset, scenario, now = Date.now()) {
  // verify: false = skip the verification pass (the stress test runs hundreds of solves; the main plan is the one that is verified)
  const res = solve(dataset, scenario.rules, now, { verify: false });
  const movedCount = res.moves.length;
  const { severity, verdict } = rate(res.metrics.after, movedCount, res.jobs.length);
  return {
    ...scenario,
    metrics: res.metrics,
    flags: res.flags,
    movedCount,
    optionsChecked: res.stats.optionsChecked,
    severity,
    verdict,
  };
}

/**
 * Single points of failure: machine types that 0 or 1 available technician is certified for.
 * Sorted worst first: fewest certified people, then most machines of that type, then type name.
 * @returns {Array<{ machineType: string, certifiedCount: number, techIds: string[], machineIds: string[] }>}
 */
export function coverageGaps(dataset) {
  const byType = new Map();
  for (const m of dataset.machines || []) {
    if (!byType.has(m.type)) byType.set(m.type, []);
    byType.get(m.type).push(m.id);
  }
  const gaps = [];
  for (const [machineType, machineIds] of byType) {
    const techIds = (dataset.technicians || [])
      .filter((t) => t.available !== false && (t.certs || []).includes(machineType))
      .map((t) => t.id);
    if (techIds.length <= 1) gaps.push({ machineType, certifiedCount: techIds.length, techIds, machineIds });
  }
  gaps.sort(
    (a, b) =>
      a.certifiedCount - b.certifiedCount ||
      b.machineIds.length - a.machineIds.length ||
      (a.machineType < b.machineType ? -1 : a.machineType > b.machineType ? 1 : 0)
  );
  return gaps;
}

/**
 * Totals for a list of scenario results.
 * @returns {{ scenarios: number, totalOptionsChecked: number, danger: number, watch: number, safe: number, worst: Array, gaps: Array }}
 *   `worst` = the 3 results with the highest severity (ties by id), `gaps` = coverageGaps(dataset).
 */
export function summarizeStress(results, dataset) {
  const count = (verdict) => results.filter((r) => r.verdict === verdict).length;
  const worst = results
    .slice()
    .sort((a, b) => b.severity - a.severity || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, 3);
  return {
    scenarios: results.length,
    totalOptionsChecked: results.reduce((sum, r) => sum + r.optionsChecked, 0),
    danger: count('danger'),
    watch: count('watch'),
    safe: count('safe'),
    worst,
    gaps: coverageGaps(dataset),
  };
}

/**
 * Run every scenario one after the other (synchronous).
 * @param {Object} opts { onProgress({ done, total, scenario, result }) } called after each scenario
 * @returns {{ results: Array, summary: Object }}
 */
export function runStress(dataset, now = Date.now(), { onProgress } = {}) {
  const scenarios = listStressScenarios(dataset);
  const results = [];
  for (const scenario of scenarios) {
    const result = runStressScenario(dataset, scenario, now);
    results.push(result);
    if (onProgress) onProgress({ done: results.length, total: scenarios.length, scenario, result });
  }
  return { results, summary: summarizeStress(results, dataset) };
}
