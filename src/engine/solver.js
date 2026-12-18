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
 */
import { buildHistoryScores, experienceFor } from './history.js';
import { applyRules } from './rules.js';

const HOUR = 3600 * 1000;
const CRIT_RANK = { critical: 3, high: 2, normal: 1 };
const TRAVEL_HOURS = 0.5; // moving between buildings costs time

// Cost weights: a late critical job is far worse than anything else.
const W = {
  unassigned: 5000,
  unassignedCritical: 3000,
  late: 1000,
  lateCritical: 2000,
  latenessPerHour: 20,
  overtimePerHour: 40,
  experience: 25, // reward for a good history match (score is about -1..1)
  moved: 12, // stability: do not churn jobs without a reason
  loadPerHour: 1, // gentle workload balancing
};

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

/**
 * Simulate every technician's day for a given assignment and price it.
 * @param {Object} assign jobId -> techId | null
 */
function evaluate(ctx, assign) {
  const { jobs, techById, now, scores, machineById } = ctx;
  const perTech = {};
  for (const t of ctx.techs) perTech[t.id] = [];
  const unassigned = [];
  for (const job of jobs) {
    const tid = assign[job.id];
    if (tid && perTech[tid]) perTech[tid].push(job);
    else unassigned.push(job);
  }

  let cost = 0;
  const timing = {};
  const techLoad = {};
  for (const t of ctx.techs) {
    const list = perTech[t.id].slice().sort(jobOrder);
    if (t.maxJobs != null && list.length > t.maxJobs) cost += 100000 * (list.length - t.maxJobs); // hard cap
    // Start when the person arrives, after work they already have elsewhere (Teamwork Graph context).
    let time = Math.max(now, t.availableFrom || now) + (t.outsideHours || 0) * HOUR;
    let loc = t.location;
    const locations = new Set();
    for (const job of list) {
      const exp = experienceFor(scores, t.id, machineById[job.machineId]);
      const travel = loc && loc !== job.location ? TRAVEL_HOURS : 0;
      const dur = job.estHours * exp.speedRatio;
      const start = time + travel * HOUR;
      const finish = start + dur * HOUR;
      time = finish;
      loc = job.location;
      locations.add(job.location);
      // Hard rule: a job must finish before the person leaves. Beyond that it won't get done.
      const pastLeave = t.leavesAt != null && finish > t.leavesAt;
      if (pastLeave) cost += W.unassigned + 1000;
      const late = finish > job.dueAt || pastLeave;
      timing[job.id] = { techId: t.id, start, finish, late, exp, pastLeave };
      if (late) {
        cost += W.late + (job.criticality === 'critical' ? W.lateCritical : 0);
        cost += ((finish - job.dueAt) / HOUR) * W.latenessPerHour;
      }
      cost -= exp.score * W.experience;
      if (job.currentTechId && job.currentTechId !== t.id) cost += W.moved;
    }
    const hours = (time - now) / HOUR;
    const shiftEnd = t.leavesAt != null ? (t.leavesAt - now) / HOUR : t.shiftHours;
    const overtime = Math.max(0, hours - Math.min(t.shiftHours, shiftEnd));
    cost += overtime * W.overtimePerHour + hours * W.loadPerHour;
    techLoad[t.id] = { jobs: list.length, hours: Math.round(hours * 10) / 10, overtime: Math.round(overtime * 10) / 10, locations: locations.size, outsideHours: t.outsideHours || 0 };
  }
  for (const job of unassigned) {
    cost += W.unassigned + (job.criticality === 'critical' ? W.unassignedCritical : 0);
  }
  return { cost, timing, techLoad, unassigned: unassigned.map((j) => j.id) };
}

/** Count late / critical-late / unassigned for a plan. */
function metricsOf(ctx, ev, assign) {
  let late = 0;
  let criticalLate = 0;
  let moved = 0;
  for (const job of ctx.jobs) {
    const t = ev.timing[job.id];
    const isLate = !t || t.late; // an unassigned job will not be done in time
    if (isLate) {
      late++;
      if (job.criticality === 'critical') criticalLate++;
    }
    if (assign && job.currentTechId !== (assign[job.id] || null)) moved++;
  }
  const overtimeHours = Object.values(ev.techLoad).reduce((a, l) => a + l.overtime, 0);
  return { late, criticalLate, unassigned: ev.unassigned.length, moved, overtimeHours: Math.round(overtimeHours * 10) / 10 };
}

/**
 * Main entry point.
 * @param {Object} dataset { technicians, machines, workOrders, history }
 * @param {Array} rules what-if rules (see rules.js)
 * @param {number} now epoch ms (pass it in so results are reproducible)
 */
export function solve(dataset, rules = [], now = Date.now()) {
  const scores = buildHistoryScores(dataset.history);
  const { techs, jobs, machines } = applyRules(dataset, rules, now);
  const techById = Object.fromEntries(techs.map((t) => [t.id, t]));
  const machineById = Object.fromEntries(machines.map((m) => [m.id, m]));
  const ctx = { techs: techs.slice().sort((a, b) => (a.id < b.id ? -1 : 1)), jobs: jobs.slice().sort(jobOrder), techById, machineById, now, scores };

  // ---- "Before": the current assignment, with unavailable people's jobs left uncovered.
  const before = {};
  for (const job of ctx.jobs) {
    const t = techById[job.currentTechId];
    before[job.id] = t && t.available ? t.id : null;
  }
  const beforeEv = evaluate(ctx, before);

  // ---- Greedy start: jobs in priority order, each to the cheapest eligible person.
  const assign = {};
  // Jobs each technician holds right now, so a job cap (hard rule) is never exceeded.
  const taken = Object.fromEntries(ctx.techs.map((t) => [t.id, 0]));
  const hasRoom = (t) => t.maxJobs == null || taken[t.id] < t.maxJobs;
  for (const job of ctx.jobs) {
    let best = null;
    for (const t of ctx.techs) {
      if (!eligibility(job, t).ok || !hasRoom(t)) continue;
      assign[job.id] = t.id;
      const c = evaluate(ctx, assign).cost;
      if (!best || c < best.c) best = { id: t.id, c };
    }
    assign[job.id] = best ? best.id : null;
    if (best) taken[best.id]++;
  }

  // ---- Local search: try moving single jobs and swapping pairs until nothing improves.
  let current = evaluate(ctx, assign).cost;
  for (let round = 0; round < 25; round++) {
    let improved = false;
    for (const job of ctx.jobs) {
      for (const t of ctx.techs) {
        if (assign[job.id] === t.id || !eligibility(job, t).ok || !hasRoom(t)) continue;
        const prev = assign[job.id];
        assign[job.id] = t.id;
        const c = evaluate(ctx, assign).cost;
        if (c < current - 1e-6) {
          current = c; improved = true;
          taken[t.id]++;
          if (prev) taken[prev]--;
        } else assign[job.id] = prev;
      }
    }
    for (let i = 0; i < ctx.jobs.length; i++) {
      for (let j = i + 1; j < ctx.jobs.length; j++) {
        const a = ctx.jobs[i], b = ctx.jobs[j];
        const ta = assign[a.id], tb = assign[b.id];
        if (!ta || !tb || ta === tb) continue;
        if (!eligibility(a, techById[tb]).ok || !eligibility(b, techById[ta]).ok) continue;
        assign[a.id] = tb; assign[b.id] = ta;
        const c = evaluate(ctx, assign).cost;
        if (c < current - 1e-6) { current = c; improved = true; } else { assign[a.id] = ta; assign[b.id] = tb; }
      }
    }
    if (!improved) break;
  }

  const afterEv = evaluate(ctx, assign);
  const fmt = (ms) => new Date(ms).toISOString();

  // ---- Explain every job: why this person, and the next-best options.
  const outJobs = ctx.jobs.map((job) => {
    const machine = machineById[job.machineId];
    const tm = afterEv.timing[job.id];
    const toId = assign[job.id] || null;
    const reason = [];
    const blockers = [];
    if (toId) {
      const t = techById[toId];
      const e = tm.exp;
      reason.push(`certified for ${job.machineType}`);
      if (e.level === 'machine') reason.push(`${e.count} past fixes on ${machine.name}, ${Math.round(e.slaRate * 100)}% on time`);
      else if (e.level === 'type') reason.push(`${e.count} past ${job.machineType} repairs, ${Math.round(e.slaRate * 100)}% on time`);
      else reason.push('no repair history yet on this machine');
      const slackH = (job.dueAt - tm.finish) / HOUR;
      reason.push(slackH >= 0 ? `done ${slackH.toFixed(1)}h before SLA` : `still ${(-slackH).toFixed(1)}h late, best possible`);
      if (job.currentTechId && job.currentTechId !== toId) {
        const from = techById[job.currentTechId];
        if (from && !from.available) reason.unshift(`${from.name} unavailable`);
      }
      if (t.outsideHours > 0) reason.push(`${t.outsideHours}h of other-space work counted (Teamwork Graph)`);
    } else {
      for (const t of ctx.techs) {
        const el = eligibility(job, t);
        if (!el.ok) blockers.push(el.why);
      }
    }

    // Alternatives: what if a different eligible person took it?
    const alternatives = [];
    for (const t of ctx.techs) {
      if (t.id === toId || !eligibility(job, t).ok) continue;
      const trial = { ...assign, [job.id]: t.id };
      const ev = evaluate(ctx, trial);
      const tt = ev.timing[job.id];
      alternatives.push({
        techId: t.id,
        name: t.name,
        finish: fmt(tt.finish),
        late: tt.late,
        extraCost: Math.round(ev.cost - afterEv.cost),
        experience: tt.exp.count,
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
  for (const t of ctx.techs) {
    const l = afterEv.techLoad[t.id];
    if (l.overtime > 0) flags.push(`${t.name} would work ${l.overtime}h over the shift`);
    if (l.locations >= 3) flags.push(`${t.name} has jobs in ${l.locations} different buildings`);
  }
  for (const j of outJobs) {
    if (!j.toTechId) flags.push(`${j.id} (${j.machineName}) has no eligible technician`);
    else if (j.late && j.criticality === 'critical') flags.push(`Critical ${j.id} (${j.machineName}) is still late`);
  }

  return {
    now: fmt(now),
    rules,
    metrics: { before: metricsOf(ctx, beforeEv, null), after: metricsOf(ctx, afterEv, assign) },
    jobs: outJobs,
    moves: outJobs.filter((j) => j.moved),
    techLoads: ctx.techs.map((t) => ({ techId: t.id, name: t.name, available: t.available, ...afterEv.techLoad[t.id] })),
    flags,
  };
}
