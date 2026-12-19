/**
 * Compare the goals side by side, so a manager can pick what matters most.
 *
 * Each goal (see GOALS in solver.js) is solved with the real engine, in one shared search (the plans
 * found for one goal are also tried for the others, so the plan of each goal is the cheapest known
 * under its own weights). Every result is a full solve() result, so the page can show or execute any
 * of them, and it is the same result as solve() gives for that goal alone. The numbers in `headline`
 * are read from those results, nothing is estimated.
 *
 * Pure function: no I/O, no clock, no globals. Same input gives the same output.
 * The engine does not prove that a plan is the best possible one. "recommended" is the best of the
 * plans that were FOUND, by the rule below, and each plan is verified (see stats.certificate).
 */
import { solveGoals, GOALS, getGoal } from './solver.js';

/**
 * @param {Object} dataset { technicians, machines, workOrders, history }
 * @param {Array} rules what-if rules
 * @param {number} now epoch ms
 * @param {Object} opts optional
 *   goals  : array of goal ids to compare (default: all goals, in GOALS order)
 *   reuse  : { [goalId]: solve result } results you already have for the SAME dataset, rules and now
 *            (they are used as they are, they are not built again)
 *   other options (mode, verify, onPrice) are passed to solve()
 * @returns {{
 *   options: Array<{ goal: string, label: string, short: string, result: Object,
 *     headline: { late, criticalLate, unassigned, moved, overtimeHours, experienceMatches, warnings },
 *     sameAsOther: string|null }>,
 *   recommended: string,
 *   keepAsIs: { late, criticalLate, unassigned, cost },
 *   totalOptionsChecked: number, (each priced candidate once: the shared search is not counted again for every goal)
 *   certificateAll: boolean }}
 *
 * recommended: the goal whose plan has the fewest late critical jobs, then the fewest late jobs,
 * then the fewest unassigned jobs, then the lowest plan cost under the BALANCED weights (the same
 * yardstick for every goal). A tie goes to 'balanced', otherwise to the earlier goal in the list.
 */
export function compareGoals(dataset, rules = [], now = Date.now(), opts = {}) {
  const { goals, reuse, ...rest } = opts || {};
  const solveOpts = { ...rest };
  delete solveOpts.goal; // the goal is set per option below
  const ids = [];
  for (const id of goals && goals.length ? goals : GOALS.map((g) => g.id)) {
    const resolved = getGoal(id).id;
    if (!ids.includes(resolved)) ids.push(resolved);
  }
  const have = reuse || {};

  // Who has fixed which machine before (to count "right person for the job").
  const fixedBefore = new Set((dataset.history || []).map((h) => `${h.techId}|${h.machineId}`));

  // Solve the goals we do not have yet, in one call (they share one search).
  const missing = ids.filter((id) => !have[id]);
  const fresh = missing.length ? solveGoals(dataset, rules, now, missing, solveOpts) : [];
  const solved = Object.fromEntries(missing.map((id, i) => [id, fresh[i]]));

  const firstWithPlan = new Map(); // plan signature -> id of the first goal that has this plan
  const options = ids.map((id) => {
    const goal = getGoal(id);
    const result = have[id] || solved[id];
    const after = result.metrics.after;
    // "Same plan" = every job has the same owner (the order of each person's jobs follows from that).
    const signature = result.jobs.map((j) => `${j.id}>${j.toTechId}`).join('|');
    const same = firstWithPlan.has(signature) ? firstWithPlan.get(signature) : null;
    if (same === null) firstWithPlan.set(signature, id);
    return {
      goal: id,
      label: goal.label,
      short: goal.short,
      result,
      headline: {
        late: after.late,
        criticalLate: after.criticalLate,
        unassigned: after.unassigned,
        moved: after.moved,
        overtimeHours: after.overtimeHours,
        // jobs handed to someone new (moved or newly assigned) where that person has fixed this machine before
        experienceMatches: result.jobs.filter((j) => j.moved && j.toTechId && fixedBefore.has(`${j.toTechId}|${j.machineId}`)).length,
        warnings: result.flags.length,
      },
      sameAsOther: same,
    };
  });

  // Recommended: fewest late critical, then late, then unassigned, then lowest cost under balanced weights.
  // Ties: 'balanced' first, then the order of the list.
  const rank = (o, i) => (o.goal === 'balanced' ? -1 : i);
  const order = options.map((o, i) => ({ o, r: rank(o, i) })).sort((a, b) => a.r - b.r);
  let best = order[0].o;
  for (const { o } of order.slice(1)) {
    const h = o.headline;
    const b = best.headline;
    const costO = o.result.stats.planCostBalanced;
    const costB = best.result.stats.planCostBalanced;
    const better =
      h.criticalLate !== b.criticalLate
        ? h.criticalLate < b.criticalLate
        : h.late !== b.late
          ? h.late < b.late
          : h.unassigned !== b.unassigned
            ? h.unassigned < b.unassigned
            : costO < costB - 1e-6;
    if (better) best = o;
  }

  // Doing nothing: today's owners, where the jobs of unavailable people are uncovered. Same for every goal.
  const first = options[0].result;
  const before = first.metrics.before;

  return {
    options,
    recommended: best.goal,
    keepAsIs: { late: before.late, criticalLate: before.criticalLate, unassigned: before.unassigned, cost: first.stats.keepAsIsCost },
    totalOptionsChecked: totalOptions(options.map((o) => o.result)),
    certificateAll: options.every((o) => !!(o.result.stats.certificate && o.result.stats.certificate.verified)),
  };
}

/**
 * Options priced for a set of results, each candidate once. Results of one shared search (stats.starts.shared)
 * all report that search in their own numbers, so it is counted once, plus each result's "why not them" options.
 */
function totalOptions(results) {
  let total = 0;
  let sharedSearch = 0;
  for (const r of results) {
    const s = r.stats;
    if (s.starts && s.starts.shared) {
      sharedSearch = Math.max(sharedSearch, s.starts.searchOptions);
      total += s.options.explained;
    } else total += s.optionsChecked;
  }
  return total + sharedSearch;
}