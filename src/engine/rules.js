/**
 * What-if rules. A scenario is just a list of these, applied on top of today's data.
 *
 *   { type: 'techOut', techId }                      technician is unavailable
 *   { type: 'machineDown', machineId }               machine fails -> a new urgent repair job
 *   { type: 'techAvoidLocation', techId, location }  technician can't go to that building
 *   { type: 'techMaxJobs', techId, max }             cap on how many jobs a technician gets
 */
const HOUR = 3600 * 1000;

export const RULE_TYPES = ['techOut', 'machineDown', 'techAvoidLocation', 'techMaxJobs'];

/** Human-readable label for a rule (used in the UI and by the agent). */
export function describeRule(rule, dataset) {
  const tech = (id) => (dataset.technicians.find((t) => t.id === id) || {}).name || id;
  const machine = (id) => (dataset.machines.find((m) => m.id === id) || {}).name || id;
  switch (rule.type) {
    case 'techOut': return `${tech(rule.techId)} is out`;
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
}

/** Apply rules to the dataset and return the working sets the solver uses. */
export function applyRules(dataset, rules, now) {
  const techs = dataset.technicians.map((t) => ({
    ...t,
    available: t.available !== false,
    avoidLocations: [],
    maxJobs: null,
    shiftHours: t.shiftHours || 8,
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
    if (rule.type === 'techOut' && byId[rule.techId]) byId[rule.techId].available = false;
    if (rule.type === 'techAvoidLocation' && byId[rule.techId]) byId[rule.techId].avoidLocations.push(rule.location);
    if (rule.type === 'techMaxJobs' && byId[rule.techId]) byId[rule.techId].maxJobs = rule.max;
    if (rule.type === 'machineDown' && machineById[rule.machineId]) {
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
  return { techs, jobs, machines: dataset.machines };
}
