/**
 * What-if rules. A scenario is just a list of these, applied on top of today's data.
 *
 *   { type: 'techOut', techId }                      technician is out all day
 *   { type: 'techAvailableFrom', techId, at }        technician arrives late (ISO time)
 *   { type: 'techLeavesAt', techId, at }             technician leaves early (ISO time)
 *   { type: 'techAvoidLocation', techId, location }  technician can't go to that building
 *   { type: 'techMaxJobs', techId, max }             cap on how many jobs a technician gets
 *   { type: 'machineDown', machineId }               machine fails -> a new urgent repair job
 *
 * This file runs on the server AND in the browser (copied into static/app at build).
 */
const HOUR = 3600 * 1000;

export const RULE_TYPES = ['techOut', 'techAvailableFrom', 'techLeavesAt', 'techAvoidLocation', 'techMaxJobs', 'machineDown'];

/** Rules that describe a person (used to group/replace a technician's settings). */
export const PERSON_RULES = ['techOut', 'techAvailableFrom', 'techLeavesAt', 'techAvoidLocation', 'techMaxJobs'];

const hhmm = (iso, timeZone) => {
  const d = new Date(iso);
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    } catch (e) { /* unknown timezone: fall back to the runtime's local time */ }
  }
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Human-readable label for a rule (used in the UI and by the agent). */
export function describeRule(rule, dataset, timeZone) {
  const tech = (id) => (dataset.technicians.find((t) => t.id === id) || {}).name || id;
  const machine = (id) => (dataset.machines.find((m) => m.id === id) || {}).name || id;
  switch (rule.type) {
    case 'techOut': return `${tech(rule.techId)} is out`;
    case 'techAvailableFrom': return `${tech(rule.techId)} arrives at ${hhmm(rule.at, timeZone)}`;
    case 'techLeavesAt': return `${tech(rule.techId)} leaves at ${hhmm(rule.at, timeZone)}`;
    case 'machineDown': return `${machine(rule.machineId)} fails`;
    case 'techAvoidLocation': return `${tech(rule.techId)} can't go to ${rule.location}`;
    case 'techMaxJobs': return `${tech(rule.techId)} max ${rule.max} jobs`;
    default: return 'Unknown rule';
  }
}

/** Throws if a rule is malformed or points to unknown people/machines. */
export function validateRule(rule, dataset) {
  if (!rule || !RULE_TYPES.includes(rule.type)) throw new Error(`Unknown rule type: ${rule && rule.type}`);
  const hasTech = (id) => dataset.technicians.some((t) => t.id === id);
  const hasMachine = (id) => dataset.machines.some((m) => m.id === id);
  if (rule.techId !== undefined && !hasTech(rule.techId)) throw new Error(`Unknown technician: ${rule.techId}`);
  if (rule.type === 'machineDown' && !hasMachine(rule.machineId)) throw new Error(`Unknown machine: ${rule.machineId}`);
  if (rule.type === 'techMaxJobs' && !(Number.isInteger(rule.max) && rule.max >= 0)) throw new Error('max must be a whole number');
  if (rule.type === 'techAvoidLocation' && !rule.location) throw new Error('location is required');
  if ((rule.type === 'techAvailableFrom' || rule.type === 'techLeavesAt') && Number.isNaN(Date.parse(rule.at))) throw new Error('a valid time is required');
}

/** Apply rules to the dataset and return the working sets the solver uses. */
export function applyRules(dataset, rules, now) {
  const techs = dataset.technicians.map((t) => ({
    ...t,
    available: t.available !== false,
    avoidLocations: [],
    maxJobs: null,
    shiftHours: t.shiftHours || 8,
    availableFrom: null, // epoch ms, null = from now
    leavesAt: null, // epoch ms, null = end of shift
    // Teamwork Graph context: time already taken today by work in other spaces.
    outsideHours: (dataset.teamContext && dataset.teamContext.byTech && dataset.teamContext.byTech[t.id] && dataset.teamContext.byTech[t.id].outsideHours) || 0,
  }));
  const byId = Object.fromEntries(techs.map((t) => [t.id, t]));
  const machineById = Object.fromEntries(dataset.machines.map((m) => [m.id, m]));

  const jobs = dataset.workOrders
    .filter((w) => w.status !== 'done')
    .map((w) => {
      const m = machineById[w.machineId];
      return {
        id: w.id,
        title: w.title,
        machineId: w.machineId,
        machineType: m.type,
        location: m.location,
        criticality: w.criticality || m.criticality || 'normal',
        estHours: w.estHours,
        dueAt: typeof w.dueAt === 'number' ? w.dueAt : Date.parse(w.dueAt),
        currentTechId: w.assigneeTechId || null,
      };
    });

  for (const rule of rules) {
    const t = byId[rule.techId];
    if (rule.type === 'techOut' && t) t.available = false;
    if (rule.type === 'techAvailableFrom' && t) t.availableFrom = Math.max(now, Date.parse(rule.at));
    if (rule.type === 'techLeavesAt' && t) t.leavesAt = Date.parse(rule.at);
    if (rule.type === 'techAvoidLocation' && t) t.avoidLocations.push(rule.location);
    if (rule.type === 'techMaxJobs' && t) t.maxJobs = rule.max;
    // A machine can only fail once: a repeated rule must not add a second breakdown job.
    if (rule.type === 'machineDown' && machineById[rule.machineId] && !jobs.some((j) => j.id === `NEW-${rule.machineId}`)) {
      const m = machineById[rule.machineId];
      jobs.push({
        id: `NEW-${m.id}`,
        title: `Breakdown: ${m.name}`,
        machineId: m.id,
        machineType: m.type,
        location: m.location,
        criticality: 'critical',
        estHours: m.type === 'electrical' ? 2 : 3,
        dueAt: now + 4 * HOUR,
        currentTechId: null,
        synthetic: true, // simulated job, not a real Jira ticket yet
      });
    }
  }
  // Leaving before you can start = not available today.
  for (const t of techs) {
    if (t.leavesAt != null && t.leavesAt <= Math.max(now, t.availableFrom || now)) t.available = false;
  }
  return { techs, jobs, machines: dataset.machines };
}
