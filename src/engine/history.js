/**
 * Repair-history scores ("experience on this machine").
 *
 * From past repairs we learn, for each technician and each machine (and machine type),
 * how much experience they have, how fast they usually are compared with the team,
 * how often they finished within the SLA, and how often a fix had to be reopened.
 *
 * Everything here is deterministic: same history in -> same scores out.
 * Small samples are "shrunk" toward a neutral value so one lucky repair does not
 * make someone look like an expert, and new technicians start neutral.
 */

const PRIOR = 3; // how many "neutral" repairs we pretend everyone already has

/** Group helper: returns { key: [items] } */
function groupBy(items, keyFn) {
  const out = {};
  for (const item of items) {
    const k = keyFn(item);
    (out[k] = out[k] || []).push(item);
  }
  return out;
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Build score tables.
 * @param {Array} history  [{ techId, machineId, machineType, fixHours, slaMet, reopened }]
 * @returns {{ byMachine: Object, byType: Object, typeAvgHours: Object }}
 *   byMachine["techId|machineId"] and byType["techId|type"] =
 *   { count, avgHours, speedRatio, slaRate, reopenRate, score }
 */
export function buildHistoryScores(history = []) {
  // Team average fix time per machine type = the yardstick for "speed".
  const typeAvgHours = {};
  const byTypeAll = groupBy(history, (h) => h.machineType);
  for (const [type, rows] of Object.entries(byTypeAll)) {
    typeAvgHours[type] = mean(rows.map((r) => r.fixHours)) || 1;
  }

  const summarize = (rows, type) => {
    const n = rows.length;
    const avgHours = mean(rows.map((r) => r.fixHours));
    const teamAvg = typeAvgHours[type] || avgHours || 1;
    const rawSpeed = n ? avgHours / teamAvg : 1; // <1 means faster than the team
    const slaRaw = n ? rows.filter((r) => r.slaMet).length / n : 0.8;
    const reopenRaw = n ? rows.filter((r) => r.reopened).length / n : 0.1;

    // Shrink toward neutral values when we have little data.
    const w = n / (n + PRIOR);
    const speedRatio = w * rawSpeed + (1 - w) * 1;
    const slaRate = w * slaRaw + (1 - w) * 0.8;
    const reopenRate = w * reopenRaw + (1 - w) * 0.1;
    const experience = Math.min(n, 10) / 10; // 0..1

    // One number in roughly [-1, 1]: higher = better match for this kind of job.
    const score =
      0.35 * experience +
      0.3 * (1 - speedRatio) * 2 +
      0.25 * (slaRate - 0.8) * 4 +
      0.1 * (0.1 - reopenRate) * 4;

    return {
      count: n,
      avgHours: Math.round(avgHours * 10) / 10,
      speedRatio: Math.round(speedRatio * 100) / 100,
      slaRate: Math.round(slaRate * 100) / 100,
      reopenRate: Math.round(reopenRate * 100) / 100,
      score: Math.max(-1, Math.min(1, Math.round(score * 1000) / 1000)),
    };
  };

  const byMachine = {};
  for (const [k, rows] of Object.entries(groupBy(history, (h) => `${h.techId}|${h.machineId}`))) {
    byMachine[k] = summarize(rows, rows[0].machineType);
  }
  const byType = {};
  for (const [k, rows] of Object.entries(groupBy(history, (h) => `${h.techId}|${h.machineType}`))) {
    byType[k] = summarize(rows, rows[0].machineType);
  }
  return { byMachine, byType, typeAvgHours };
}

/** Neutral record used when a technician has no history for a machine/type. */
export const NEUTRAL = { count: 0, avgHours: 0, speedRatio: 1, slaRate: 0.8, reopenRate: 0.1, score: 0 };

/**
 * Best available evidence for tech on a machine: exact machine if we have
 * at least 2 repairs there, otherwise the machine type, otherwise neutral.
 */
export function experienceFor(scores, techId, machine) {
  const exact = scores.byMachine[`${techId}|${machine.id}`];
  if (exact && exact.count >= 2) return { ...exact, level: 'machine' };
  const type = scores.byType[`${techId}|${machine.type}`];
  if (type && type.count >= 1) return { ...type, level: 'type' };
  return { ...NEUTRAL, level: 'none' };
}
