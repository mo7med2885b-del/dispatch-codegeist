// FROZEN TEST FIXTURE: the old small factory story (6 technicians, 10 machines, 20 jobs).
// It is NOT the demo data (that is src/data/seed.js). The engine tests use it because their
// expectations are tuned to this exact story. Do not change it.
/**
 * Demo maintenance dataset: 6 technicians, 10 machines in 3 buildings,
 * 20 open work orders and ~4 months of past repairs.
 *
 * It is generated deterministically (fixed random seed), so every site that loads
 * the demo gets the same story. Technicians are mapped onto real users of the
 * Jira site when available, so "Execute" can really reassign tickets.
 */
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** Small deterministic random generator (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEFAULT_NAMES = ['Emma', 'James', 'Liam', 'Olivia', 'Jack', 'Mia'];

// certs, home building, and how strong they are per machine type (speed <1 = faster, sla = on-time rate)
const TECH_PROFILES = [
  { certs: ['pump', 'compressor', 'hvac'], location: 'Building A', skill: { pump: [0.7, 0.95], compressor: [0.9, 0.9], hvac: [1.0, 0.85] } },
  { certs: ['pump', 'conveyor', 'electrical'], location: 'Building B', skill: { pump: [0.85, 0.9], conveyor: [0.7, 0.95], electrical: [0.9, 0.9] } },
  { certs: ['compressor', 'hvac', 'electrical'], location: 'Building A', skill: { compressor: [0.75, 0.92], hvac: [0.85, 0.9], electrical: [1.05, 0.8] } },
  { certs: ['conveyor', 'forklift', 'pump'], location: 'Building C', skill: { conveyor: [0.9, 0.88], forklift: [0.75, 0.95], pump: [1.15, 0.75] } },
  { certs: ['electrical', 'hvac', 'forklift'], location: 'Building B', skill: { electrical: [0.7, 0.96], hvac: [1.0, 0.85], forklift: [1.0, 0.85] } },
  { certs: ['pump', 'compressor', 'conveyor'], location: 'Building C', skill: { pump: [1.0, 0.8], compressor: [1.05, 0.8], conveyor: [1.0, 0.8] }, junior: true },
];

export const MACHINES = [
  { id: 'M1', name: 'Pump #3', type: 'pump', criticality: 'critical', location: 'Building A' },
  { id: 'M2', name: 'Pump #7', type: 'pump', criticality: 'high', location: 'Building C' },
  { id: 'M3', name: 'Compressor #2', type: 'compressor', criticality: 'critical', location: 'Building A' },
  { id: 'M4', name: 'Compressor #5', type: 'compressor', criticality: 'normal', location: 'Building B' },
  { id: 'M5', name: 'Conveyor Line 1', type: 'conveyor', criticality: 'critical', location: 'Building B' },
  { id: 'M6', name: 'Conveyor Line 4', type: 'conveyor', criticality: 'high', location: 'Building C' },
  { id: 'M7', name: 'HVAC Roof Unit A', type: 'hvac', criticality: 'normal', location: 'Building A' },
  { id: 'M8', name: 'Chiller B', type: 'hvac', criticality: 'high', location: 'Building B' },
  { id: 'M9', name: 'Switchboard MDB-1', type: 'electrical', criticality: 'critical', location: 'Building B' },
  { id: 'M10', name: 'Forklift FL-2', type: 'forklift', criticality: 'normal', location: 'Building C' },
];

const TYPE_BASE_HOURS = { pump: 2.5, compressor: 3, conveyor: 2.5, hvac: 2, electrical: 2, forklift: 1.5 };

// [machineId, problem, estHours, dueInHours, assigned tech index]
// Demo story (tuned and checked by the engine tests):
//  - James (T2) starts the day with five urgent jobs, so 3 to 5 jobs are already late
//    (1 to 3 of them critical) and one re-plan brings that to 0.
//  - Every technician holds 3 to 5 jobs and every machine type has at least two
//    certified people, so if any single technician is out all day the plan keeps
//    every critical job on time, leaves no job uncovered, and moves 5 to 8 jobs.
const OPEN_JOBS = [
  ['M1', 'Hydraulic leak at seal', 1.5, 6, 1],
  ['M3', 'Condensate drain blocked', 1.5, 14, 0],
  ['M7', 'Fan noise investigation', 2.5, 18.5, 0],
  ['M5', 'Belt slipping under load', 2, 5.5, 1],
  ['M9', 'Breaker trips at shift start', 2.5, 5.5, 1],
  ['M2', 'Vibration above limit', 1.5, 13, 5],
  ['M6', 'Motor overheating', 1.5, 7.5, 1],
  ['M9', 'Thermal scan follow-up', 1.5, 5.5, 1],
  ['M5', 'Sensor misalignment', 1, 13, 3],
  ['M3', 'Pressure drop below 6 bar', 1, 15, 0],
  ['M4', 'Oil change and filter', 1, 18.5, 2],
  ['M7', 'Filter replacement', 2, 14, 4],
  ['M8', 'Refrigerant level check', 1.5, 22.5, 2],
  ['M10', 'Brake inspection', 1, 10, 3],
  ['M6', 'Tension adjustment', 1.5, 23, 5],
  ['M10', 'Battery replacement', 2, 15, 3],
  ['M8', 'Chiller not reaching setpoint', 1, 7.5, 4],
  ['M10', 'Tire pressure check', 1.5, 12, 4],
  ['M2', 'Replace pressure gauge', 1, 7.5, 5],
  ['M4', 'Air leak in line 2', 2, 13.5, 2],
];

/**
 * Build the dataset.
 * @param {Array} users assignable Jira users [{ accountId, displayName }]
 * @param {number} now epoch ms
 */
export function buildDemoDataset(users = [], now = Date.now()) {
  const random = rng(42);
  const technicians = TECH_PROFILES.map((p, i) => {
    const user = users[i];
    return {
      id: `T${i + 1}`,
      name: user ? user.displayName : DEFAULT_NAMES[i],
      accountId: user ? user.accountId : null,
      certs: p.certs,
      location: p.location,
      shiftHours: 8,
      available: true,
    };
  });

  // Past repairs over ~120 days.
  const history = [];
  TECH_PROFILES.forEach((p, i) => {
    for (const type of p.certs) {
      const [speed, sla] = p.skill[type];
      const machines = MACHINES.filter((m) => m.type === type);
      const count = p.junior ? 2 : 6 + Math.floor(random() * 5);
      for (let k = 0; k < count; k++) {
        const m = machines[Math.floor(random() * machines.length)];
        const base = TYPE_BASE_HOURS[type];
        history.push({
          techId: `T${i + 1}`,
          machineId: m.id,
          machineType: type,
          fixHours: Math.round(base * speed * (0.8 + random() * 0.4) * 10) / 10,
          slaMet: random() < sla,
          reopened: random() < (sla > 0.9 ? 0.04 : 0.15),
          resolvedAt: new Date(now - Math.floor(random() * 120) * DAY).toISOString(),
        });
      }
    }
  });

  const workOrders = OPEN_JOBS.map(([machineId, problem, est, dueIn, techIdx], i) => {
    const m = MACHINES.find((x) => x.id === machineId);
    return {
      id: `WO-${i + 1}`, // replaced by the real Jira key when tickets are created
      title: `${m.name} (${m.location}): ${problem}`,
      machineId,
      criticality: m.criticality,
      estHours: est,
      dueAt: now + dueIn * HOUR,
      demoDueAt: now + dueIn * HOUR,
      slaSource: 'demo',
      status: 'open',
      assigneeTechId: `T${techIdx + 1}`,
    };
  });

  return { version: 1, createdAt: new Date(now).toISOString(), technicians, machines: MACHINES, workOrders, history };
}
