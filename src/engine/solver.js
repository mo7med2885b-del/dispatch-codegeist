/**
 * Dispatch decision engine (deterministic, no AI).
 *
 * Given technicians, machines, open work orders, repair history and a set of
 * "what-if" rules, it builds the best plan it can find:
 *   - HARD rules (never broken): the technician is available, is certified for the
 *     machine type, is not excluded from the job's location, and stays under any job cap.
 *   - GOALS (in priority order): no critical job late > no job late > fewer unassigned
 *     jobs > less overtime > prefer people with proven experience on the machine >
 *     move as few jobs as possible > balanced workload.
 *
 * Same input (including `now`) always gives the same output. Ties break by id.
 *
 * WHAT "OPTIONS CHECKED" MEANS (exact definition, counted inside the engine, no clock):
 *   One option = one candidate change to the plan that the engine priced. Four kinds:
 *     placements : "put job J on technician T" while building a plan (greedy start, or
 *                  placing jobs nobody covers). One per eligible technician with room.
 *     moves      : "move job J (from its owner, or from nobody) to technician T" in the search.
 *     swaps      : "jobs A and B trade owners" in the search.
 *     explained  : "what if technician T did job J instead" for the "why not them" lines
 *                  (every other eligible technician, for every job, in the final plan).
 *   stats.options = { placements, moves, swaps, explained } and
 *   stats.optionsChecked = placements + moves + swaps + explained (exact sum).
 *   A candidate is priced at most once while the technicians it touches keep the same job lists: the
 *   exact search remembers "this does not help" for a move (the two technicians involved) or a swap
 *   (a swap of A and B is the same candidate as a swap of B and A). When one of those technicians gets a
 *   different job list, the candidate is priced (and counted) again, because its cost is then different.
 *   Re-pricing the winner only to apply it is NOT counted (same option).
 *   With several starts (see below) every candidate of every start is counted, in stats.options.
 *   One option costs one or two technician-day simulations (the touched technicians).
 *   Not counted: the baseline pricing of each technician, the "keep as is" evaluation,
 *   and the verification pass (counted separately in stats.certificate).
 *   `opts.onPrice(event)` is called once for every priced candidate (also the verification
 *   ones), so tests can recount independently of these counters.
 *
 * WHAT THE ENGINE CAN AND CANNOT SAY ABOUT THE PLAN:
 *   It does NOT prove the plan is the best possible one (that problem is far too big).
 *   It reports the best plan it FOUND, and in exact mode it VERIFIES that no single job move to
 *   another eligible technician and no swap of two jobs between two technicians lowers the cost
 *   (see stats.certificate).
 *
 * How it stays fast: the cost of a plan is the SUM of one cost per technician (each
 * technician's day is simulated from their own sorted job list) plus a penalty for every
 * job nobody does. So moving a job, or swapping two jobs, only needs to re-price the
 * (one or two) technicians that were touched, never the whole plan.
 *
 * Two search modes (same cost function, same hard rules):
 *   - 'exact'  : greedy start from nothing, then try every single move and every swap
 *                until nothing improves. When jobs already have owners, the same search is also
 *                run from today's owners (a tie keeps today's owners), so solving again right after
 *                Execute moves nothing. This is done for every goal, and the plans found for the other
 *                goals are searched again under the requested goal's weights (see searchPool): the plan
 *                for a goal is the cheapest of them under that goal's weights, and it never costs more,
 *                under its own weights, than the plan of any other goal (stats.starts says which start won).
 *                Used for small and medium problems. Above MULTI_START_MAX_SIZE one start per goal is used.
 *   - 'repair' : start from today's owners (when they are still allowed to do the job),
 *                place only the uncovered jobs greedily, then improve only the jobs of
 *                technicians who have late jobs, with a limited set of swap partners.
 *                Used for big problems (hundreds of people).
 */
import { buildHistoryScores, experienceFor } from './history.js';
import { applyRules } from './rules.js';

const HOUR = 3600 * 1000;
const CRIT_RANK = { critical: 3, high: 2, normal: 1 };
const TRAVEL_HOURS = 0.5; // moving between sites costs time

// Cost weights: a late critical job is far worse than anything else.
// `moved` is 50 (it was 12): the best experience match is worth at most 25 x 2 = 50, so a job
// changes owner only to fix lateness or overtime, or for a very strong history match, not for
// a small experience gain. With 12, a re-plan moved 35 jobs on the baseline day; with 50 it moves 15.
const BASE_WEIGHTS = {
  unassigned: 5000,
  unassignedCritical: 3000,
  late: 1000,
  lateCritical: 2000,
  latenessPerHour: 20,
  overtimePerHour: 40,
  experience: 25, // reward for a good history match (score is about -1..1)
  moved: 50, // stability: a job changes owner only to fix lateness or overtime, not for a small experience gain (experience is worth at most 25 x 2)
  loadPerHour: 1, // gentle workload balancing
};

/**
 * Goals: what the manager cares about most. A goal only changes the SOFT weights (moved,
 * overtimePerHour, loadPerHour, experience). The weights for late and unassigned jobs are the same
 * in every goal, so every goal still puts on-time first, and the hard rules never change.
 * Each goal has its own copy of the weights, and solve() reads them per call (nothing global is
 * changed), so two solves with different goals can run one after the other or in parallel safely.
 * Plans for the default goal ('balanced') are exactly the plans of the engine without goals.
 */
const makeGoal = (id, label, short, changes = {}) =>
  Object.freeze({ id, label, short, weights: Object.freeze({ ...BASE_WEIGHTS, ...changes }) });

export const GOALS = Object.freeze([
  makeGoal('balanced', 'Balanced', 'A good mix: on time first, then few changes, little overtime, right people'),
  makeGoal('fewest-changes', 'Fewest changes', 'Touch as few tickets as possible', { moved: BASE_WEIGHTS.moved * 4 }),
  makeGoal('least-overtime', 'Least overtime', 'Keep everyone close to their normal shift', {
    overtimePerHour: BASE_WEIGHTS.overtimePerHour * 4,
    loadPerHour: BASE_WEIGHTS.loadPerHour * 2,
  }),
  makeGoal('best-match', 'Best match', 'Give each job to the person with the most experience on that machine', {
    experience: BASE_WEIGHTS.experience * 4,
  }),
]);

export const DEFAULT_GOAL = 'balanced';

/** The goal with this id; an unknown or missing id gives the default ('balanced'). */
export function getGoal(id) {
  return GOALS.find((g) => g.id === id) || GOALS[0];
}

const MIN_GAIN = 1e-6; // a change must lower the cost by more than this to count as better
const TIE = 1e-9; // costs closer than this are a tie (the earlier technician id wins)
const MAX_ROUNDS = 25; // safety limit for the local search
const SWAP_PARTNERS = 15; // repair mode: how many other technicians to try swaps with, per job

/**
 * Auto mode picks 'repair' when the problem has at least this many open jobs.
 * Measured with test/perf.mjs: the exact search needs about 1.5 to 2 s for 1000 jobs
 * (300 people) and grows roughly with the square of the job count (7 s for 2000 jobs),
 * so from 1200 jobs on the repair search is used.
 */
export const REPAIR_FROM_JOBS = 1200;

/**
 * The verification pass (stats.certificate) runs in exact mode when people x jobs is at most this.
 * It looks at every single move and every swap once more, so its cost grows like jobs squared.
 * `opts.verify = true` forces it, `opts.verify = false` turns it off.
 */
export const VERIFY_MAX_SIZE = 20000;

/**
 * Multi start (see searchPool) is used in exact mode when people x jobs is at most this. Above it the
 * single start of the earlier engine is used, because the search time grows with every extra start.
 * `opts.starts = 'single'` forces the single start (the tests use it as the reference).
 */
export const MULTI_START_MAX_SIZE = 20000;
/** Order jobs are worked in: critical first, then earliest SLA, then id. */
function jobOrder(a, b) {
  return (
    CRIT_RANK[b.criticality] - CRIT_RANK[a.criticality] ||
    a.dueAt - b.dueAt ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Can this technician legally take this job? (hard rules) */
export function eligibility(job, tech) {
  if (!tech.available) return { ok: false, why: `${tech.name} is unavailable` };
  if (!tech.certs.includes(job.machineType)) return { ok: false, why: `${tech.name} is not certified for ${job.machineType}` };
  if (tech.avoidLocations.includes(job.location)) return { ok: false, why: `${tech.name} can't go to ${job.location}` };
  return { ok: true };
}

/** Insert job index `ji` into a sorted list of job indexes (returns a new list). */
function addJob(list, ji) {
  const out = list.slice();
  let i = out.length;
  out.push(ji);
  while (i > 0 && out[i - 1] > ji) {
    out[i] = out[i - 1];
    i--;
  }
  out[i] = ji;
  return out;
}

/** Remove job index `ji` from a list of job indexes (returns a new list). */
function removeJob(list, ji) {
  return list.filter((x) => x !== ji);
}

/**
 * Build the pricing function. Jobs are referred to by their index in `ctx.jobs`
 * (which is already in work order, so a sorted list of indexes = the order they are worked).
 */
function makePricer(ctx) {
  const { techs, jobs, now, scores, machineById, W } = ctx;
  const expCache = techs.map(() => new Map());
  /** Experience of technician `ti` on the machine of job `ji` (cached). */
  const expOf = (ti, ji) => {
    const cache = expCache[ti];
    const mid = jobs[ji].machineId;
    let e = cache.get(mid);
    if (!e) {
      e = experienceFor(scores, techs[ti].id, machineById[mid]);
      cache.set(mid, e);
    }
    return e;
  };

  // Side results of the last price() call (so price() can return just a number).
  const side = { late: 0, probeFinish: 0, probeLate: false, probeCount: 0 };

  /**
   * Simulate one technician's day for the given sorted job list and return its cost.
   * @param {number} ti technician index
   * @param {number[]} list job indexes, sorted
   * @param {number} probe optional job index whose finish time/late flag to report in `side`
   * @param {Object} out optional collector: fills out.timing[ji] and out.load[ti]
   */
  function price(ti, list, probe = -1, out = null) {
    const t = techs[ti];
    let cost = 0;
    if (t.maxJobs != null && list.length > t.maxJobs) cost += 100000 * (list.length - t.maxJobs); // hard cap
    // Start when the person arrives, after work they already have elsewhere (Teamwork Graph context).
    let time = t.startAt;
    let loc = t.location;
    let lateCount = 0;
    const locations = out ? new Set() : null;
    for (let k = 0; k < list.length; k++) {
      const ji = list[k];
      const job = jobs[ji];
      const exp = expOf(ti, ji);
      const travel = loc && loc !== job.location ? TRAVEL_HOURS : 0;
      const dur = job.estHours * exp.speedRatio;
      const start = time + travel * HOUR;
      const finish = start + dur * HOUR;
      time = finish;
      loc = job.location;
      // Hard rule: a job must finish before the person leaves. Beyond that it won't get done.
      const pastLeave = t.leavesAt != null && finish > t.leavesAt;
      if (pastLeave) cost += W.unassigned + 1000;
      const late = finish > job.dueAt || pastLeave;
      if (late) {
        lateCount++;
        cost += W.late + (job.criticality === 'critical' ? W.lateCritical : 0);
        cost += ((finish - job.dueAt) / HOUR) * W.latenessPerHour;
      }
      cost -= exp.score * W.experience;
      if (job.currentTechId && job.currentTechId !== t.id) cost += W.moved;
      if (ji === probe) {
        side.probeFinish = finish;
        side.probeLate = late;
        side.probeCount = exp.count;
      }
      if (out) {
        locations.add(job.location);
        out.timing[ji] = { techId: t.id, start, finish, late, exp, pastLeave };
      }
    }
    const hours = (time - now) / HOUR;
    const shiftEnd = t.leavesAt != null ? (t.leavesAt - now) / HOUR : t.shiftHours;
    const overtime = Math.max(0, hours - Math.min(t.shiftHours, shiftEnd));
    cost += overtime * W.overtimePerHour + hours * W.loadPerHour;
    side.late = lateCount;
    if (out) {
      out.load[ti] = {
        jobs: list.length,
        hours: Math.round(hours * 10) / 10,
        overtime: Math.round(overtime * 10) / 10,
        locations: locations.size,
        outsideHours: t.outsideHours || 0,
      };
    }
    return cost;
  }

  return { price, side };
}

/** Cost of a job nobody will do. */
const unassignedCost = (job, W) => W.unassigned + (job.criticality === 'critical' ? W.unassignedCritical : 0);

/** Late / critical-late / unassigned / moved counts for a plan (`owner` = tech index per job, -1 = none). */
function metricsOf(ctx, out, owner) {
  let late = 0;
  let criticalLate = 0;
  let moved = 0;
  let unassigned = 0;
  ctx.jobs.forEach((job, ji) => {
    const t = out.timing[ji];
    if (!t) unassigned++;
    const isLate = !t || t.late; // an unassigned job will not be done in time
    if (isLate) {
      late++;
      if (job.criticality === 'critical') criticalLate++;
    }
    if (owner) {
      const to = owner[ji] >= 0 ? ctx.techs[owner[ji]].id : null;
      if (job.currentTechId !== to) moved++;
    }
  });
  const overtimeHours = out.load.reduce((a, l) => a + l.overtime, 0);
  return { late, criticalLate, unassigned, moved, overtimeHours: Math.round(overtimeHours * 10) / 10 };
}

/** Apply the rules and put technicians and jobs in the order the engine uses (the same for solve and priceUnderGoal). */
function prepare(dataset, rules, now) {
  const scores = buildHistoryScores(dataset.history);
  const applied = applyRules(dataset, rules, now);
  const machineById = Object.fromEntries(applied.machines.map((m) => [m.id, m]));
  const techs = applied.techs
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((t) => ({ ...t, startAt: Math.max(now, t.availableFrom || now) + (t.outsideHours || 0) * HOUR }));
  const jobs = applied.jobs.slice().sort(jobOrder);
  return { techs, jobs, machineById, ctx: { techs, jobs, machineById, now, scores, W: GOALS[0].weights } };
}

/**
 * The cost of a finished plan (a solve() result) under the weights of one goal: the sum of every
 * technician's day plus the cost of each job nobody does. It is the number the search lowers, so
 * plans from different goals can be compared fairly under the SAME weights.
 */
export function priceUnderGoal(dataset, rules, now, result, goalId) {
  const goal = getGoal(goalId);
  const { techs, jobs, ctx } = prepare(dataset, rules, now);
  const { price } = makePricer({ ...ctx, W: goal.weights });
  const techIdx = new Map(techs.map((t, i) => [t.id, i]));
  const ownerOf = new Map(result.jobs.map((j) => [j.id, j.toTechId]));
  const lists = techs.map(() => []);
  let sum = 0;
  jobs.forEach((job, ji) => {
    const ti = techIdx.has(ownerOf.get(job.id)) ? techIdx.get(ownerOf.get(job.id)) : -1;
    if (ti >= 0) lists[ti].push(ji); // jobs are in work order, so each list is sorted
    else sum += unassignedCost(job, goal.weights);
  });
  techs.forEach((_, ti) => {
    sum += price(ti, lists[ti]);
  });
  return sum;
}
/**
 * Main entry point.
 * @param {Object} dataset { technicians, machines, workOrders, history }
 * @param {Array} rules what-if rules (see rules.js)
 * @param {number} now epoch ms (pass it in so results are reproducible)
 * @param {Object} opts optional { goal: 'balanced' | 'fewest-changes' | 'least-overtime' | 'best-match', verify: true | false, onPrice: fn (test hook), mode: 'auto' | 'exact' | 'repair', starts: 'multi' | 'single' } (default 'auto', 'multi')
 */
export function solve(dataset, rules = [], now = Date.now(), opts = {}) {
  return solveGoals(dataset, rules, now, [opts && opts.goal], opts)[0];
}

/**
 * Solve for several goals at once. Gives the same results as one solve() call per goal (the plan for a
 * goal never depends on which other goals were asked for), but the search is done once and shared.
 * @param {Array} goalIds goal ids (unknown ids fall back to the default goal)
 * @returns {Array} one solve() result per entry of goalIds, in the same order
 */
export function solveGoals(dataset, rules = [], now = Date.now(), goalIds = [DEFAULT_GOAL], opts = {}) {
  const { techs, jobs, machineById, ctx } = prepare(dataset, rules, now);
  const T = techs.length;
  const J = jobs.length;
  // One pricer per goal (each reads only its own weights). `price`, `side` and `unCost` always point
  // at the goal that the search is working for right now (see useGoal).
  const pricers = GOALS.map((g) => makePricer({ ...ctx, W: g.weights }));
  const unCosts = GOALS.map((g) => jobs.map((job) => unassignedCost(job, g.weights)));
  let price = pricers[0].price;
  let side = pricers[0].side;
  let unCost = unCosts[0];
  /** Point the search at goal number `gi` (index into GOALS). */
  function useGoal(gi) {
    price = pricers[gi].price;
    side = pricers[gi].side;
    unCost = unCosts[gi];
  }

  // ---- Who may do which job (hard rules), computed once.
  const techIndex = new Map(techs.map((t, i) => [t.id, i]));
  const certSets = techs.map((t) => new Set(t.certs));
  const avoidSets = techs.map((t) => new Set(t.avoidLocations));
  const elig = new Uint8Array(J * T); // elig[ji * T + ti] = 1 when allowed
  const el = []; // el[ji] = technician indexes allowed for the job, in id order
  let eligiblePairs = 0;
  for (let ji = 0; ji < J; ji++) {
    const job = jobs[ji];
    const list = [];
    for (let ti = 0; ti < T; ti++) {
      if (techs[ti].available && certSets[ti].has(job.machineType) && !avoidSets[ti].has(job.location)) {
        elig[ji * T + ti] = 1;
        list.push(ti);
      }
    }
    eligiblePairs += list.length;
    el.push(list);
  }

  // ---- Which search to run.
  const asked = opts && opts.mode ? opts.mode : 'auto';
  const mode = asked === 'exact' || asked === 'repair' ? asked : J >= REPAIR_FROM_JOBS ? 'repair' : 'exact';

  // ---- "Before": the current assignment, with unavailable people's jobs left uncovered.
  const curIdx = jobs.map((j) => (techIndex.has(j.currentTechId) ? techIndex.get(j.currentTechId) : -1));
  const beforeLists = techs.map(() => []);
  for (let ji = 0; ji < J; ji++) {
    const ti = curIdx[ji];
    if (ti >= 0 && techs[ti].available) beforeLists[ti].push(ji);
  }
  const beforeOut = { timing: new Array(J), load: new Array(T) };
  for (let ti = 0; ti < T; ti++) price(ti, beforeLists[ti], -1, beforeOut);

  // ---- Plan state: each technician's sorted job list, its cost, and how many jobs are late.
  const lists = techs.map(() => []);
  const cost = new Float64Array(T);
  const lateOf = new Int32Array(T);
  const owner = new Int32Array(J).fill(-1);
  // Options counted by kind (see the definition in the header). `planVersion` goes up every time the
  // plan changes, so a test can see that one candidate is not priced twice for the same plan.
  let options = { placements: 0, moves: 0, swaps: 0, explained: 0 };
  let planVersion = 0;
  const onPrice = opts && typeof opts.onPrice === 'function' ? opts.onPrice : null;
  // What was already priced for the CURRENT plan (cleared whenever the plan changes). Pricing the same
  // candidate again for the same plan would give the same number, so it is skipped and not counted.
  const memo = { version: -1, moves: new Map(), swaps: new Set() };
  const memoFresh = () => {
    if (memo.version !== planVersion) {
      memo.version = planVersion;
      memo.moves.clear();
      memo.swaps.clear();
    }
  };
  // Which technicians' job lists changed, and when (a counter, not a clock). The exact search remembers
  // "this move/swap does not help" together with the time it was priced; the answer stays true until
  // one of the (one or two) technicians it touches gets a different job list.
  let tick = 0;
  const changedAt = new Float64Array(T);
  const touch = (ti) => {
    changedAt[ti] = ++tick;
  };
  const fine = { moves: new Map(), swaps: new Map() };
  /** Count one priced candidate and tell the optional test hook about it. */
  function countOption(kind, ji, ti, jb, delta) {
    options[kind]++;
    if (onPrice) onPrice({ kind, jobId: jobs[ji].id, techId: techs[ti].id, otherJobId: jb >= 0 ? jobs[jb].id : null, delta, version: planVersion, round: rounds });
  }
  let rounds = 0;
  const hasRoom = (ti) => techs[ti].maxJobs == null || lists[ti].length < techs[ti].maxJobs;

  // The last move/swap that was priced, kept so that accepting it needs no re-pricing.
  const pending = { a: -1, la: null, ca: 0, lateA: 0, b: -1, lb: null, cb: 0, lateB: 0 };

  /** Price "job ji goes to technician ti". Returns the change in total plan cost. */
  function priceMove(ji, ti, counted = true) {
    const from = owner[ji];
    pending.b = ti;
    pending.lb = addJob(lists[ti], ji);
    pending.cb = price(ti, pending.lb);
    pending.lateB = side.late;
    if (from >= 0) {
      pending.a = from;
      pending.la = removeJob(lists[from], ji);
      pending.ca = price(from, pending.la);
      pending.lateA = side.late;
      const delta = pending.ca + pending.cb - cost[from] - cost[ti];
      if (counted) countOption('moves', ji, ti, -1, delta);
      return delta;
    }
    pending.a = -1;
    const delta = pending.cb - cost[ti] - unCost[ji];
    if (counted) countOption('moves', ji, ti, -1, delta);
    return delta;
  }
  function applyMove(ji) {
    if (pending.a >= 0) {
      lists[pending.a] = pending.la;
      cost[pending.a] = pending.ca;
      lateOf[pending.a] = pending.lateA;
      touch(pending.a);
    }
    touch(pending.b);
    lists[pending.b] = pending.lb;
    cost[pending.b] = pending.cb;
    lateOf[pending.b] = pending.lateB;
    owner[ji] = pending.b;
    planVersion++;
  }

  /** Price "jobs ja and jb trade owners". Returns the change in total plan cost. */
  function priceSwap(ja, jb) {
    const ta = owner[ja];
    const tb = owner[jb];
    pending.a = ta;
    pending.la = addJob(removeJob(lists[ta], ja), jb);
    pending.ca = price(ta, pending.la);
    pending.lateA = side.late;
    pending.b = tb;
    pending.lb = addJob(removeJob(lists[tb], jb), ja);
    pending.cb = price(tb, pending.lb);
    pending.lateB = side.late;
    const delta = pending.ca + pending.cb - cost[ta] - cost[tb];
    countOption('swaps', ja, ta, jb, delta);
    return delta;
  }
  function applySwap(ja, jb) {
    const ta = pending.a;
    const tb = pending.b;
    lists[ta] = pending.la;
    cost[ta] = pending.ca;
    lateOf[ta] = pending.lateA;
    lists[tb] = pending.lb;
    cost[tb] = pending.cb;
    lateOf[tb] = pending.lateB;
    touch(ta);
    touch(tb);
    owner[ja] = tb;
    owner[jb] = ta;
    planVersion++;
  }

  /** Greedy: give job `ji` to the technician where the plan gets cheapest. */
  function place(ji) {
    let best = -1;
    let bestDelta = 0;
    for (const ti of el[ji]) {
      if (!hasRoom(ti)) continue;
      const delta = price(ti, addJob(lists[ti], ji)) - cost[ti];
      countOption('placements', ji, ti, -1, delta);
      if (best < 0 || delta < bestDelta - TIE) {
        best = ti;
        bestDelta = delta;
      }
    }
    if (best >= 0) {
      const next = addJob(lists[best], ji);
      cost[best] = price(best, next);
      lateOf[best] = side.late;
      lists[best] = next;
      owner[ji] = best;
      touch(best);
      planVersion++;
    }
  }

  // ---- Exact search: every single move and every swap until nothing improves.
  function exactSearch() {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      rounds++;
      let improved = false;
      for (let ji = 0; ji < J; ji++) {
        for (const ti of el[ji]) {
          if (owner[ji] === ti || !hasRoom(ti)) continue;
          const seen = fine.moves.get(ji * T + ti);
          const from = owner[ji];
          // priced before, and neither technician has a different job list since: still not better
          if (seen !== undefined && changedAt[ti] < seen && (from < 0 || changedAt[from] < seen)) continue;
          const stamp = tick + 0.5;
          const delta = priceMove(ji, ti);
          if (delta < -MIN_GAIN) {
            applyMove(ji);
            improved = true;
          } else fine.moves.set(ji * T + ti, stamp);
        }
      }
      for (let a = 0; a < J; a++) {
        for (let b = a + 1; b < J; b++) {
          const ta = owner[a];
          const tb = owner[b];
          if (ta < 0 || tb < 0 || ta === tb) continue;
          if (!elig[a * T + tb] || !elig[b * T + ta]) continue;
          const seen = fine.swaps.get(a * J + b);
          if (seen !== undefined && changedAt[ta] < seen && changedAt[tb] < seen) continue; // priced before, same two job lists: still not better
          const stamp = tick + 0.5;
          if (priceSwap(a, b) < -MIN_GAIN) {
            applySwap(a, b);
            improved = true;
          } else fine.swaps.set(a * J + b, stamp);
        }
      }
      if (!improved) break;
    }
  }

  // ---- Repair search: only look at jobs of technicians who have late jobs.
  function repairSearch() {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const hot = [];
      for (let ji = 0; ji < J; ji++) {
        const o = owner[ji];
        if (o < 0 ? el[ji].length > 0 : lateOf[o] > 0) hot.push(ji);
      }
      if (!hot.length) break;
      rounds++;
      let improved = false;
      for (const ji of hot) {
        // Best single move for this job.
        let bestTi = -1;
        let bestDelta = -MIN_GAIN;
        const others = [];
        for (const ti of el[ji]) {
          if (owner[ji] === ti || !hasRoom(ti)) continue;
          memoFresh();
          let delta = memo.moves.get(ji * T + ti);
          if (delta === undefined) {
            delta = priceMove(ji, ti);
            memo.moves.set(ji * T + ti, delta);
          }
          if (delta < bestDelta - TIE) {
            bestDelta = delta;
            bestTi = ti;
          }
          others.push([delta, ti]);
        }
        if (bestTi >= 0) {
          priceMove(ji, bestTi, false); // refill `pending` for the winner (same option, not counted again)
          applyMove(ji);
          improved = true;
          continue;
        }
        // No single move helps: try swapping with jobs of the most promising technicians.
        const from = owner[ji];
        if (from < 0) continue;
        others.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
        let swapped = false;
        for (let k = 0; k < others.length && k < SWAP_PARTNERS && !swapped; k++) {
          const tb = others[k][1];
          for (const jb of lists[tb].slice()) {
            if (!elig[jb * T + from]) continue;
            memoFresh();
            const pairKey = Math.min(ji, jb) * J + Math.max(ji, jb);
            if (memo.swaps.has(pairKey)) continue; // the mirrored swap was priced for this plan: not better
            memo.swaps.add(pairKey);
            if (priceSwap(ji, jb) < -MIN_GAIN) {
              applySwap(ji, jb);
              improved = true;
              swapped = true;
              break;
            }
          }
        }
      }
      if (!improved) break;
    }
  }

  /** Start from today's owners: everyone keeps their jobs when they may still do them. */
  function warmStart() {
    planVersion++;
    for (let ti = 0; ti < T; ti++) lists[ti] = [];
    owner.fill(-1);
    const uncovered = [];
    for (let ji = 0; ji < J; ji++) {
      const ti = curIdx[ji];
      if (ti >= 0 && elig[ji * T + ti] && hasRoom(ti)) {
        lists[ti].push(ji); // jobs come in work order, so the list stays sorted
        owner[ji] = ti;
      } else uncovered.push(ji);
    }
    for (let ti = 0; ti < T; ti++) {
      cost[ti] = price(ti, lists[ti]);
      lateOf[ti] = side.late;
      touch(ti);
    }
    for (const ji of uncovered) place(ji);
  }

  /**
   * Verification pass: from the plan we ended with, look at EVERY single move (each job to every
   * other eligible technician who has room) and EVERY swap (each pair of jobs on different technicians
   * who can both do the other's job), priced with the same price() as the search. If one lowers the
   * cost it is applied and the pass is repeated. The plan we return is the one where a full pass found
   * nothing. This does not use the search's pending/memo helpers, so it is an independent check.
   * Counts are those of the last (clean) pass, i.e. what the returned plan was verified against.
   */
  function verifyPlan() {
    const emit = (kind, ji, ti, jb, delta, pass) => {
      if (onPrice) onPrice({ kind, jobId: jobs[ji].id, techId: techs[ti].id, otherJobId: jb >= 0 ? jobs[jb].id : null, delta, version: planVersion, round: rounds + 1 + pass });
    };
    let extraRounds = 0;
    for (let pass = 0; pass <= MAX_ROUNDS; pass++) {
      let moves = 0;
      let swaps = 0;
      let improved = false;
      for (let ji = 0; ji < J; ji++) {
        for (const ti of el[ji]) {
          const from = owner[ji];
          if (from === ti || !hasRoom(ti)) continue;
          moves++;
          const newB = price(ti, addJob(lists[ti], ji));
          const lateB = side.late;
          let delta;
          let newA = 0;
          let lateA = 0;
          if (from >= 0) {
            newA = price(from, removeJob(lists[from], ji));
            lateA = side.late;
            delta = newA + newB - cost[from] - cost[ti];
          } else delta = newB - cost[ti] - unCost[ji];
          emit('verifyMove', ji, ti, -1, delta, pass);
          if (delta < -MIN_GAIN) {
            if (from >= 0) {
              lists[from] = removeJob(lists[from], ji);
              cost[from] = newA;
              lateOf[from] = lateA;
            }
            lists[ti] = addJob(lists[ti], ji);
            cost[ti] = newB;
            lateOf[ti] = lateB;
            owner[ji] = ti;
            planVersion++;
            improved = true;
          }
        }
      }
      for (let a = 0; a < J; a++) {
        for (let b = a + 1; b < J; b++) {
          const ta = owner[a];
          const tb = owner[b];
          if (ta < 0 || tb < 0 || ta === tb) continue;
          if (!elig[a * T + tb] || !elig[b * T + ta]) continue;
          swaps++;
          const listA = addJob(removeJob(lists[ta], a), b);
          const newA = price(ta, listA);
          const lateA = side.late;
          const listB = addJob(removeJob(lists[tb], b), a);
          const newB = price(tb, listB);
          const lateB = side.late;
          const delta = newA + newB - cost[ta] - cost[tb];
          emit('verifySwap', a, ta, b, delta, pass);
          if (delta < -MIN_GAIN) {
            lists[ta] = listA;
            cost[ta] = newA;
            lateOf[ta] = lateA;
            lists[tb] = listB;
            cost[tb] = newB;
            lateOf[tb] = lateB;
            owner[a] = tb;
            owner[b] = ta;
            planVersion++;
            improved = true;
          }
        }
      }
      if (!improved) {
        return {
          verified: true,
          kind: 'no single move or swap lowers the cost',
          movesChecked: moves,
          swapsChecked: swaps,
          checked: moves + swaps,
          extraRounds,
        };
      }
      extraRounds++;
    }
    // Safety limit reached: the plan kept improving. Report that honestly.
    return { verified: false, kind: 'no single move or swap lowers the cost', movesChecked: 0, swapsChecked: 0, checked: 0, extraRounds };
  }

  /** Total cost of the plan in the plan state (all technicians, plus jobs nobody does). */
  function planTotal() {
    let sum = 0;
    for (let ti = 0; ti < T; ti++) sum += cost[ti];
    for (let ji = 0; ji < J; ji++) if (owner[ji] < 0) sum += unCost[ji];
    return sum;
  }

  // ---- Starting a search from a given plan, and pricing a whole plan under one goal.
  const NONE = new Int32Array(J).fill(-1); // the empty plan: nobody has any job
  const hasOwners = curIdx.some((ti) => ti >= 0);

  /** Make `src` (owner index per job, -1 = nobody) the plan state, priced with the current goal. */
  function loadPlan(src) {
    planVersion++;
    for (let ti = 0; ti < T; ti++) lists[ti] = [];
    for (let ji = 0; ji < J; ji++) {
      owner[ji] = src[ji];
      if (src[ji] >= 0) lists[src[ji]].push(ji); // jobs are in work order, so each list stays sorted
    }
    for (let ti = 0; ti < T; ti++) {
      cost[ti] = price(ti, lists[ti]);
      lateOf[ti] = side.late;
      touch(ti);
    }
    fine.moves.clear();
    fine.swaps.clear();
  }
  const snapshot = () => Int32Array.from(owner);
  /** Build a plan from nothing, job by job (the greedy start). */
  function greedyStart() {
    loadPlan(NONE);
    for (let ji = 0; ji < J; ji++) place(ji);
  }
  /** Cost of the plan `src` under the weights of goal number `gi`. Not an option: it only reads. */
  function costUnder(gi, src) {
    const p = pricers[gi].price;
    const tmp = techs.map(() => []);
    let sum = 0;
    for (let ji = 0; ji < J; ji++) {
      if (src[ji] >= 0) tmp[src[ji]].push(ji);
      else sum += unCosts[gi][ji];
    }
    for (let ti = 0; ti < T; ti++) sum += p(ti, tmp[ti]);
    return sum;
  }
  /** How many jobs have a different owner than today (a job nobody does counts as changed). */
  function movesOf(src) {
    let n = 0;
    for (let ji = 0; ji < J; ji++) {
      const to = src[ji] >= 0 ? techs[src[ji]].id : null;
      if ((jobs[ji].currentTechId || null) !== to) n++;
    }
    return n;
  }
  /** Run the local search for goal `gi` starting from plan `src`; returns the plan it ends with. */
  function polish(gi, src) {
    useGoal(gi);
    loadPlan(src);
    exactSearch();
    return snapshot();
  }

  /**
   * Single start (the engine before multi-start): plan A from nothing, plan B from today's owners
   * (when jobs have owners), the cheaper one wins and on a tie today's owners win. That makes a
   * re-plan after Execute a fixed point (0 moves).
   */
  function searchSingle(gi) {
    useGoal(gi);
    greedyStart();
    exactSearch();
    let bestStart = 'greedy';
    const costs = [];
    if (hasOwners) {
      const savedA = snapshot();
      const totalA = planTotal();
      costs.push(totalA);
      warmStart();
      exactSearch();
      costs.push(planTotal());
      if (planTotal() > totalA + TIE) loadPlan(savedA);
      else bestStart = 'warm';
    } else costs.push(planTotal());
    return { owner: snapshot(), starts: { tried: costs.length, bestStart, costs: costs.map((x) => Math.round(x * 100) / 100) } };
  }

  /**
   * Multi start. Every goal first searches from the greedy start and from today's owners. Then, for
   * each goal G, the plans found for the other goals are searched again under G's weights (they are
   * often better under G than G's own search ends up with). G keeps the plan with the lowest cost
   * under G's weights. At the end every goal's plan is checked against every other plan found, and
   * a goal takes a cheaper one (searched again under its own weights) until none is cheaper. So the
   * plan for goal G never costs more, under G's weights, than the plan for any other goal.
   * Ties (less than MIN_GAIN apart): fewer jobs changed first, then the plan that sorts first.
   * Returns { owner, starts } per goal.
   */
  function searchPool() {
    const pool = []; // every distinct plan found: { owner, key, local: goals it is a local optimum for, by }
    const addPlan = (src, gi) => {
      const key = src.join(',');
      let p = pool.find((x) => x.key === key);
      if (!p) {
        p = { owner: src, key, local: new Set(), by: GOALS[gi].id };
        pool.push(p);
      }
      p.local.add(gi);
      return p;
    };
    // The starts of each goal, in order of preference (today's owners first).
    const base = GOALS.map((_, gi) => {
      const list = [];
      useGoal(gi);
      greedyStart();
      exactSearch();
      const a = addPlan(snapshot(), gi);
      if (hasOwners) {
        warmStart();
        exactSearch();
        list.push({ label: 'warm', plan: addPlan(snapshot(), gi) });
      }
      list.push({ label: 'greedy', plan: a });
      return list;
    });
    /** Is candidate c (cost x) better than the best so far? */
    const beats = (x, c, best) => {
      if (!best) return true;
      if (x < best.cost - MIN_GAIN) return true;
      if (x > best.cost + MIN_GAIN) return false;
      const ma = movesOf(c.plan.owner);
      const mb = movesOf(best.plan.owner);
      if (ma !== mb) return ma < mb;
      return c.plan.key < best.plan.key; // deterministic last resort
    };
    const final = GOALS.map((_, G) => {
      const cands = [];
      for (const s of base[G]) cands.push(s);
      GOALS.forEach((h, H) => {
        if (H === G) return;
        for (const s of base[H]) cands.push({ label: `goal:${h.id}`, plan: s.plan });
      });
      // price every start plan under G's weights; take the cheapest and search again from it under G
      let best = null;
      const costs = [];
      for (const c of cands) {
        const x = costUnder(G, c.plan.owner);
        costs.push({ start: c.label, cost: Math.round(x * 100) / 100 });
        if (beats(x, c, best)) best = { ...c, cost: x };
      }
      const q = best.plan.local.has(G) ? best.plan : addPlan(polish(G, best.plan.owner), G);
      return { plan: q, cost: costUnder(G, q.owner), bestStart: best.label, tried: cands.length, costs };
    });
    // Check every plan against every goal until no goal can take a cheaper plan.
    for (let guard = 0; guard < 20; guard++) {
      let changed = false;
      for (let G = 0; G < GOALS.length; G++) {
        let best = null;
        for (const p of pool.slice()) {
          const x = costUnder(G, p.owner);
          if (x < final[G].cost - MIN_GAIN && beats(x, { plan: p }, best)) best = { plan: p, cost: x };
        }
        if (!best) continue;
        const q = best.plan.local.has(G) ? best.plan : addPlan(polish(G, best.plan.owner), G);
        final[G] = { ...final[G], plan: q, cost: costUnder(G, q.owner), bestStart: `goal:${best.plan.by}`, tried: final[G].tried + 1 };
        final[G].costs = final[G].costs.concat({ start: `goal:${best.plan.by}`, cost: Math.round(final[G].cost * 100) / 100 });
        changed = true;
      }
      if (!changed) break;
    }
    return final.map((f) => ({ owner: f.plan.owner, starts: { tried: f.tried, bestStart: f.bestStart, costs: f.costs } }));
  }

  /** Solve for one goal with the repair search (big sites). */
  function searchRepair(gi) {
    useGoal(gi);
    warmStart();
    repairSearch();
    return { owner: snapshot(), starts: { tried: 1, bestStart: 'warm', costs: [] } };
  }

  /** Verify, time, explain and describe the plan `found.owner` for goal `goal`. */
  function buildResult(gi, goal, found, searchOptions, searchRounds, isShared) {
    useGoal(gi);
    options = { ...searchOptions, explained: 0 };
    rounds = searchRounds;
    loadPlan(found.owner);
  // ---- Verify the plan we ended with (exact mode only, and only when the site is not too big).
  let certificate = null;
  let certificateSkipped = null;
  if (opts && opts.verify === false) certificateSkipped = 'off';
  else if (mode !== 'exact') certificateSkipped = 'repair mode';
  else if (!(opts && opts.verify === true) && T * J > VERIFY_MAX_SIZE) certificateSkipped = 'site too big';
  else certificate = verifyPlan();

  // ---- Final timing of the chosen plan.
  const afterOut = { timing: new Array(J), load: new Array(T) };
  let planCost = 0;
  for (let ti = 0; ti < T; ti++) {
    planCost += price(ti, lists[ti], -1, afterOut);
  }
  for (let ji = 0; ji < J; ji++) if (owner[ji] < 0) planCost += unCost[ji];
  const fmt = (ms) => new Date(ms).toISOString();

  // ---- The same plan, and the "keep as is" plan, priced with the BALANCED weights. Goals use different
  // weights, so this is the fair yardstick to compare plans from different goals.
  const fair = pricers[0]; // the balanced pricer
  let planCostBalanced = 0;
  for (let ti = 0; ti < T; ti++) planCostBalanced += fair.price(ti, lists[ti]);
  for (let ji = 0; ji < J; ji++) if (owner[ji] < 0) planCostBalanced += unassignedCost(jobs[ji], GOALS[0].weights);
  let keepAsIsCost = 0;
  const coveredBefore = new Uint8Array(J);
  for (let ti = 0; ti < T; ti++) {
    keepAsIsCost += fair.price(ti, beforeLists[ti]);
    for (const ji of beforeLists[ti]) coveredBefore[ji] = 1;
  }
  for (let ji = 0; ji < J; ji++) if (!coveredBefore[ji]) keepAsIsCost += unassignedCost(jobs[ji], GOALS[0].weights);

  // ---- Explain every job: why this person, and the next-best options.
  const outJobs = jobs.map((job, ji) => {
    const machine = machineById[job.machineId];
    const tm = afterOut.timing[ji];
    const toIdx = owner[ji];
    const toId = toIdx >= 0 ? techs[toIdx].id : null;
    const reason = [];
    const blockers = [];
    if (toId) {
      const t = techs[toIdx];
      const e = tm.exp;
      reason.push(`certified for ${job.machineType}`);
      if (e.level === 'machine') reason.push(`${e.count} past fixes on ${machine.name}, ${Math.round(e.slaRate * 100)}% on time`);
      else if (e.level === 'type') reason.push(`${e.count} past ${job.machineType} repairs, ${Math.round(e.slaRate * 100)}% on time`);
      else reason.push('no repair history yet on this machine');
      const slackH = (job.dueAt - tm.finish) / HOUR;
      reason.push(slackH >= 0 ? `done ${slackH.toFixed(1)}h before SLA` : `still ${(-slackH).toFixed(1)}h late, best possible`);
      if (job.currentTechId && job.currentTechId !== toId) {
        const from = techs[techIndex.get(job.currentTechId)];
        if (from && !from.available) reason.unshift(`${from.name} unavailable`);
      }
      if (t.outsideHours > 0) reason.push(`${t.outsideHours}h of other-space work counted (Teamwork Graph)`);
    } else {
      for (const t of techs) {
        const el2 = eligibility(job, t);
        if (!el2.ok) blockers.push(el2.why);
      }
    }

    // Alternatives: what if a different eligible person took it? Only the owner and the
    // other person are re-priced, so this is cheap even with many people.
    const alternatives = [];
    let ownerWithout = 0; // cost of the current owner's day without this job
    if (toIdx >= 0) ownerWithout = price(toIdx, removeJob(lists[toIdx], ji));
    for (const ti of el[ji]) {
      if (ti === toIdx) continue;
      const withJob = price(ti, addJob(lists[ti], ji), ji);
      const extra =
        toIdx >= 0
          ? ownerWithout + withJob - cost[toIdx] - cost[ti]
          : withJob - cost[ti] - unCost[ji];
      countOption('explained', ji, ti, -1, extra);
      alternatives.push({
        techId: techs[ti].id,
        name: techs[ti].name,
        finish: fmt(side.probeFinish),
        late: side.probeLate,
        extraCost: Math.round(extra) || 0, // `|| 0` turns -0 into 0
        experience: side.probeCount,
      });
    }
    alternatives.sort((a, b) => a.extraCost - b.extraCost || (a.techId < b.techId ? -1 : 1));

    return {
      id: job.id,
      title: job.title,
      machineId: job.machineId,
      machineName: machine.name,
      machineType: job.machineType,
      location: job.location,
      criticality: job.criticality,
      dueAt: fmt(job.dueAt),
      synthetic: !!job.synthetic,
      fromTechId: job.currentTechId || null,
      toTechId: toId,
      start: tm ? fmt(tm.start) : null,
      finish: tm ? fmt(tm.finish) : null,
      late: tm ? tm.late : true,
      moved: (job.currentTechId || null) !== toId,
      reason: toId ? reason.join(' · ') : `No one can take it: ${blockers.join('; ')}`,
      alternatives: alternatives.slice(0, 2),
    };
  });

  // ---- Flags the AI (and the manager) should look at.
  const flags = [];
  techs.forEach((t, ti) => {
    const l = afterOut.load[ti];
    if (l.overtime > 0) flags.push(`${t.name} would work ${l.overtime}h over the shift`);
    if (l.locations >= 3) flags.push(`${t.name} has jobs in ${l.locations} different sites`);
  });
  for (const j of outJobs) {
    if (!j.toTechId) flags.push(`${j.id} (${j.machineName}) has no eligible technician`);
    else if (j.late && j.criticality === 'critical') flags.push(`Critical ${j.id} (${j.machineName}) is still late`);
  }

  return {
    now: fmt(now),
    rules,
    metrics: { before: metricsOf(ctx, beforeOut, null), after: metricsOf(ctx, afterOut, owner) },
    jobs: outJobs,
    moves: outJobs.filter((j) => j.moved),
    techLoads: techs.map((t, ti) => ({ techId: t.id, name: t.name, available: t.available, ...afterOut.load[ti] })),
    flags,
    // Counted inside the engine, no clock: the same input always gives the same numbers.
    stats: { optionsChecked: options.placements + options.moves + options.swaps + options.explained, options, rounds, mode, people: T, jobs: J, eligiblePairs, planCost: Math.round(planCost * 100) / 100, planCostBalanced: Math.round(planCostBalanced * 100) / 100, keepAsIsCost: Math.round(keepAsIsCost * 100) / 100, goal: goal.id, certificate, certificateSkipped, starts: { ...found.starts, shared: isShared, searchOptions: searchOptions.placements + searchOptions.moves + searchOptions.swaps } },
  };
  }

  // ---- Run the search once for all goals (multi start), or once per goal.
  const wanted = goalIds.map((id) => GOALS.indexOf(getGoal(id)));
  const multi = mode === 'exact' && !(opts && opts.starts === 'single') && T * J <= MULTI_START_MAX_SIZE;
  let shared = null;
  if (multi) {
    options = { placements: 0, moves: 0, swaps: 0, explained: 0 };
    rounds = 0;
    shared = { plans: searchPool(), options: { ...options }, rounds };
  }

  return wanted.map((gi) => {
    const goal = GOALS[gi];
    let found;
    let searchOptions;
    let searchRounds;
    if (shared) {
      found = shared.plans[gi];
      searchOptions = shared.options;
      searchRounds = shared.rounds;
    } else {
      options = { placements: 0, moves: 0, swaps: 0, explained: 0 };
      rounds = 0;
      found = mode === 'exact' ? searchSingle(gi) : searchRepair(gi);
      searchOptions = { ...options };
      searchRounds = rounds;
    }
    return buildResult(gi, goal, found, searchOptions, searchRounds, !!shared);
  });
}
