/**
 * Demo dataset: a commercial air-conditioning and refrigeration service company.
 *
 * It keeps cooling running for hospitals, supermarkets, food warehouses and data rooms:
 * 12 customer sites, 42 machines, 36 technicians, about 120 open work orders and
 * about 4 months of past repairs.
 *
 * Same shape as buildDemoDataset (seed.js): { version, createdAt, technicians, machines,
 * workOrders, history }. It is generated deterministically (fixed random seeds), so the
 * same `now` always gives the same data. All names are made up.
 *
 * Machine types double as certifications:
 *   coldroom (walk-in cold rooms and freezers), chiller, rooftop (rooftop AC units),
 *   ventilation (air handling), electrical, controls (building controls and sensors).
 *
 * CERTIFICATION COVERAGE (on purpose, for the stress-test story):
 *   - controls has exactly 2 certified technicians: a single point of failure.
 *   - chiller has exactly 4 certified technicians.
 *   - every other type has 5 or more.
 *
 * THE DAY IS TIGHT (checked by test/seed-cooling.test.mjs with the real engine):
 *   - With no changes, some jobs are already late (some of them critical). One re-plan
 *     brings that to 0.
 *   - Hero scenario (HERO): three technicians called in sick and a hospital chiller
 *     just failed. The best plan still has 0 late jobs.
 *   - Most single-technician-out days still end with 0 late jobs.
 *   - DANGER CASES (see DANGER_NOTES at the bottom): the stress test should find them.
 */
import { buildHistoryScores, experienceFor } from '../engine/history.js';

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

/** The 12 customer sites (fictional). Technicians have a home site, machines sit at a site. */
export const SITES = [
  'Northside Hospital',
  'Greenfield Supermarket',
  'Polar Cold Storage',
  'Harbour Data Room',
  'Riverside Mall',
  'City Bakery Plant',
  'Lakeview Clinic',
  'Metro Food Hub',
  'Sunrise Hotel',
  'Central Pharmacy Store',
  'Eastgate Dairy',
  'Union Office Tower',
];

const TYPE_LABEL = {
  coldroom: 'Cold Room',
  chiller: 'Chiller',
  rooftop: 'Rooftop Unit',
  ventilation: 'Ventilation Unit',
  electrical: 'Electrical Panel',
  controls: 'Controls Panel',
};

// Machines per site: [type, criticality]. 'C' critical, 'H' high, 'N' normal.
// Hospital, clinic, pharmacy, supermarket, dairy, food hub and cold storage cooling is critical.
// The data room cooling is critical. Hotel, mall and bakery are high. The office is normal.
const SITE_MACHINES = [
  [['chiller', 'C'], ['chiller', 'C'], ['coldroom', 'C'], ['controls', 'C']], // Northside Hospital
  [['coldroom', 'C'], ['coldroom', 'C'], ['rooftop', 'H'], ['electrical', 'H']], // Greenfield Supermarket
  [['coldroom', 'C'], ['coldroom', 'C'], ['chiller', 'C'], ['controls', 'C']], // Polar Cold Storage
  [['chiller', 'C'], ['rooftop', 'C'], ['ventilation', 'C'], ['controls', 'C']], // Harbour Data Room
  [['chiller', 'H'], ['rooftop', 'H'], ['ventilation', 'H']], // Riverside Mall
  [['coldroom', 'H'], ['rooftop', 'H'], ['electrical', 'H']], // City Bakery Plant
  [['chiller', 'C'], ['coldroom', 'C'], ['ventilation', 'H']], // Lakeview Clinic
  [['coldroom', 'C'], ['coldroom', 'C'], ['rooftop', 'H'], ['electrical', 'H']], // Metro Food Hub
  [['chiller', 'H'], ['rooftop', 'H'], ['ventilation', 'H']], // Sunrise Hotel
  [['coldroom', 'C'], ['rooftop', 'H'], ['controls', 'H']], // Central Pharmacy Store
  [['coldroom', 'C'], ['coldroom', 'C'], ['chiller', 'C'], ['electrical', 'H']], // Eastgate Dairy
  [['chiller', 'N'], ['rooftop', 'N'], ['ventilation', 'N']], // Union Office Tower
];
const CRIT = { C: 'critical', H: 'high', N: 'normal' };

export const MACHINES = (() => {
  const out = [];
  const counter = {};
  SITE_MACHINES.forEach((list, s) => {
    for (const [type, c] of list) {
      counter[type] = (counter[type] || 0) + 1;
      out.push({
        id: `M${out.length + 1}`,
        name: `${TYPE_LABEL[type]} ${counter[type]}`,
        type,
        criticality: CRIT[c],
        location: SITES[s],
      });
    }
  });
  return out;
})();

const TYPE_BASE_HOURS = { coldroom: 1.8, chiller: 2.5, rooftop: 2, ventilation: 1.8, electrical: 1.5, controls: 2.2 };

const PROBLEMS = {
  coldroom: ['Temperature above 5 C', 'Door seal worn, ice on frame', 'Evaporator fan not turning', 'Defrost cycle stuck', 'Compressor short cycling', 'Freezer not reaching -18 C', 'Condensate drain frozen', 'High temperature alarm in the log', 'Refrigerant leak suspected', 'Thermostat reads wrong'],
  chiller: ['Compressor trips on high pressure', 'Low chilled water flow', 'Condenser fouled, high approach', 'Refrigerant charge low', 'Oil pressure warning', 'Chilled water pump vibration', 'Not reaching supply setpoint', 'Evaporator freeze alarm'],
  rooftop: ['Belt slipping, squeal on start', 'Not cooling, supply air too warm', 'Condenser fan motor failed', 'Dirty coil, low airflow', 'Frozen evaporator coil', 'Contactor chatter'],
  ventilation: ['Supply fan vibration', 'Filter pressure drop high', 'Damper actuator stuck', 'Airflow below design', 'Duct leak at joint', 'Fan belt worn'],
  electrical: ['Breaker trips at start', 'Contactor burnt', 'Phase imbalance on compressor', 'Overheating terminal', 'Drive fault code', 'Control transformer failed'],
  controls: ['Temperature sensor drifting', 'Controller offline', 'Alarm not reaching the panel', 'Setpoint resets itself', 'Humidity probe fault', 'Data logger has gaps'],
};

const DEFAULT_NAMES = [
  'Sara', 'Omar', 'Ali', 'Mona', 'Karim', 'Lina', 'Hana', 'Yusuf', 'Nora', 'Tarek', 'Dina', 'Adam',
  'Layla', 'Ziad', 'Rana', 'Samir', 'Maya', 'Hadi', 'Salma', 'Fadi', 'Noor', 'Amir', 'Jana', 'Walid',
  'Rami', 'Dalia', 'Sami', 'Reem', 'Khaled', 'Nada', 'Ivan', 'Tess', 'Leo', 'Mira', 'Joel', 'Zara',
];

// Six profiles. `variants` are the certification sets handed out in turn.
// `speeds` (optional) = how fast each person of the profile is on their main type (lower = faster).
// `juniors` = positions inside the profile that are new (only a couple of past repairs).
const PROFILES = [
  { role: 'Cold-room specialist', count: 10, variants: [['coldroom'], ['coldroom', 'electrical'], ['coldroom', 'rooftop'], ['coldroom']], juniors: [9] },
  { role: 'Chiller engineer', count: 4, variants: [['chiller', 'coldroom'], ['chiller', 'ventilation'], ['chiller', 'coldroom', 'electrical'], ['chiller', 'rooftop']], speeds: [0.58, 1.05, 1.15, 1.25], juniors: [3] },
  { role: 'Rooftop installer', count: 8, variants: [['rooftop'], ['rooftop', 'ventilation']], juniors: [7] },
  { role: 'Ventilation technician', count: 6, variants: [['ventilation', 'rooftop'], ['ventilation'], ['ventilation', 'electrical']] },
  { role: 'Electrician', count: 6, variants: [['electrical'], ['electrical', 'coldroom'], ['electrical', 'rooftop']], juniors: [5] },
  { role: 'Controls engineer', count: 2, variants: [['controls', 'electrical', 'ventilation'], ['controls', 'coldroom', 'electrical']], speeds: [0.7, 0.95] },
];

/** Hero scenario: three technicians called in sick and a hospital chiller just failed. */
export const HERO = { techOutIds: ['T3', 'T25', 'T26'], machineDownId: 'M1' };

/** Hero rules for a dataset (the ids exist in every build). */
export function HERO_RULES(dataset) {
  const hasTech = (id) => !dataset || !dataset.technicians || dataset.technicians.some((t) => t.id === id);
  return [
    ...HERO.techOutIds.filter(hasTech).map((techId) => ({ type: 'techOut', techId })),
    { type: 'machineDown', machineId: HERO.machineDownId },
  ];
}

// Tuning knobs for the job set (see the story in the header comment).
const CHILLER_CRIT_DUES = [3, 4, 5, 5.5, 6.5, 7.5, 8.5, 9, 10, 11, 12, 13];
const OVERLOADED_PEOPLE = 8; // people who start the day with a queue that is already late

// The controls jobs are written out: they carry the single-point-of-failure story.
// [machine name, problem, estHours, dueInHours]
const CONTROLS_JOBS = [
  ['Controls Panel 1', 'Ward temperature sensors drifting', 2.5, 3.5],
  ['Controls Panel 3', 'Controller offline, no alarms', 2.5, 4.5],
  ['Controls Panel 2', 'Freezer alarm not reaching the panel', 2.5, 8],
  ['Controls Panel 1', 'Setpoint resets itself', 2, 9],
  ['Controls Panel 4', 'Humidity probe fault', 2, 14],
  ['Controls Panel 4', 'Data logger has gaps', 1.5, 18],
  ['Controls Panel 4', 'Temperature sensor drifting', 2, 22],
];

// Number of open jobs per type (the controls ones are listed above).
const JOBS_PER_TYPE = { coldroom: 40, chiller: 14, rooftop: 22, ventilation: 14, electrical: 22 };
const EST_OPTIONS = [0.5, 1, 1, 1.5, 1.5, 2, 2, 2.5, 3, 3.5];
const MAX_BOOKED_HOURS = 7.5; // owners are not booked beyond this at the start of the day
const FIT_PULL = 100; // how strongly a good history match decides the owner
const round05 = (x) => Math.round(x * 2) / 2;

/**
 * Build the dataset.
 * @param {Array} users assignable Jira users [{ accountId, displayName }]
 * @param {number} now epoch ms
 */
export function buildCoolingDataset(users = [], now = Date.now()) {
  // ---- Technicians
  const technicians = [];
  const skills = []; // per technician: { type: [speed, sla] }
  const juniorIdx = new Set();
  const randomT = rng(7);
  for (const p of PROFILES) {
    for (let k = 0; k < p.count; k++) {
      const i = technicians.length;
      const certs = p.variants[k % p.variants.length];
      const user = users[i];
      technicians.push({
        id: `T${i + 1}`,
        name: user ? user.displayName : DEFAULT_NAMES[i],
        accountId: user ? user.accountId : null,
        certs,
        location: SITES[i % SITES.length],
        shiftHours: 8,
        available: true,
      });
      const junior = (p.juniors || []).includes(k);
      if (junior) juniorIdx.add(i);
      const skill = {};
      certs.forEach((type, c) => {
        if (c === 0) {
          const speed = p.speeds ? p.speeds[k] : 0.75 + randomT() * 0.2;
          skill[type] = [speed, Math.min(0.97, 0.99 - (speed - 0.6) * 0.3)];
        } else {
          skill[type] = [0.95 + randomT() * 0.2, 0.78 + randomT() * 0.1];
        }
      });
      skills.push(skill);
    }
  }

  // ---- Past repairs over ~120 days (8 to 18 per technician per certification, 2 for juniors)
  const randomH = rng(11);
  const history = [];
  technicians.forEach((t, i) => {
    for (const type of t.certs) {
      const [speed, sla] = skills[i][type];
      const machines = MACHINES.filter((m) => m.type === type);
      const count = juniorIdx.has(i) ? 2 : 8 + Math.floor(randomH() * 11);
      for (let k = 0; k < count; k++) {
        const m = machines[Math.floor(randomH() * machines.length)];
        history.push({
          techId: t.id,
          machineId: m.id,
          machineType: type,
          fixHours: Math.round(TYPE_BASE_HOURS[type] * speed * (0.8 + randomH() * 0.4) * 10) / 10,
          slaMet: randomH() < sla,
          reopened: randomH() < (sla > 0.9 ? 0.04 : 0.15),
          resolvedAt: new Date(now - Math.floor(randomH() * 120) * DAY).toISOString(),
        });
      }
    }
  });

  // ---- Open jobs (without owner and due time yet)
  const random = rng(2027);
  const jobs = [];
  const machineByName = Object.fromEntries(MACHINES.map((m) => [m.name, m]));
  for (const [type, count] of Object.entries(JOBS_PER_TYPE)) {
    const list = MACHINES.filter((m) => m.type === type);
    // Critical machines appear twice, so they get more of the jobs.
    const slots = [];
    for (const m of list) {
      slots.push(m);
      if (m.criticality === 'critical') slots.push(m);
    }
    const problems = PROBLEMS[type];
    for (let k = 0; k < count; k++) {
      const m = slots[(k * 7 + Math.floor(k / slots.length)) % slots.length];
      const est = type === 'chiller' ? [1.5, 2, 2, 2.5, 2.5, 3][Math.floor(random() * 6)] : EST_OPTIONS[Math.floor(random() * EST_OPTIONS.length)];
      jobs.push({ machine: m, problem: problems[Math.floor(random() * problems.length)], est, due: null, fixedDue: null, owner: null });
    }
  }
  for (const [name, problem, est, due] of CONTROLS_JOBS) {
    jobs.push({ machine: machineByName[name], problem, est, due, fixedDue: due, owner: null });
  }

  // ---- Owners: the day starts the way a busy manager would have set it up. Each job goes
  // to the best-matching certified technician who still has room (at most 5 jobs and about
  // 7.5 hours each); if nobody has room, to the one with the fewest hours booked.
  // The controls engineers take turns.
  const scores = buildHistoryScores(history);
  const fit = (t, job) => experienceFor(scores, t.id, job.machine).score;
  const eligible = (job) => technicians.filter((t) => t.certs.includes(job.machine.type));
  const load = Object.fromEntries(technicians.map((t) => [t.id, 0]));
  const hours = Object.fromEntries(technicians.map((t) => [t.id, 0]));
  const order = jobs.map((j, idx) => idx).sort((a, b) => eligible(jobs[a]).length - eligible(jobs[b]).length || a - b);
  let controlsTurn = 0;
  for (const idx of order) {
    const job = jobs[idx];
    let pick;
    if (job.machine.type === 'controls') {
      const pair = eligible(job);
      pick = pair[controlsTurn++ % pair.length];
    } else {
      const open = eligible(job).filter((t) => load[t.id] < 5);
      const key = (t) => (hours[t.id] + job.est > MAX_BOOKED_HOURS ? 1000 + hours[t.id] : 0) - FIT_PULL * fit(t, job);
      open.sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : 1));
      pick = open[0];
    }
    job.owner = pick;
    load[pick.id]++;
    hours[pick.id] += job.est;
  }
  // Everyone holds at least 2 jobs: a technician with fewer takes a job from the busiest eligible person.
  for (const t of technicians) {
    while (load[t.id] < 2) {
      const donors = jobs.filter((j) => j.machine.type !== 'controls' && j.owner !== t && t.certs.includes(j.machine.type) && load[j.owner.id] > 3);
      if (!donors.length) break;
      donors.sort((a, b) => load[b.owner.id] - load[a.owner.id] || fit(t, b) - fit(t, a));
      const job = donors[0];
      load[job.owner.id]--; hours[job.owner.id] -= job.est;
      load[t.id]++; hours[t.id] += job.est;
      job.owner = t;
    }
  }
  // ---- Due times: follow each owner's own queue (critical first), then add slack.
  const queues = {};
  const RANK = { critical: 0, high: 1, normal: 2 };
  for (const t of technicians) {
    const mine = jobs.filter((j) => j.owner === t);
    mine.forEach((j) => { j.key = random(); });
    queues[t.id] = mine;
    mine.sort((a, b) => RANK[a.machine.criticality] - RANK[b.machine.criticality] || a.key - b.key);
    let time = 0;
    let loc = t.location;
    for (const j of mine) {
      time += (loc !== j.machine.location ? 0.5 : 0) + j.est;
      loc = j.machine.location;
      j.finish = time;
      const c = j.machine.criticality;
      const slack = c === 'critical' ? 2.5 + random() * 4 : c === 'high' ? 2 + random() * 8 : 2 + random() * 11;
      if (j.fixedDue == null) j.due = Math.min(24, Math.max(2, round05(time + slack)));
    }
  }

  // Chiller jobs on critical machines: tight, staggered deadlines (the chiller team is small).
  const critChillers = jobs.filter((j) => j.machine.type === 'chiller' && j.machine.criticality === 'critical').sort((a, b) => a.finish - b.finish);
  critChillers.forEach((j, k) => {
    j.due = CHILLER_CRIT_DUES[Math.min(k, CHILLER_CRIT_DUES.length - 1)];
    j.fixedDue = j.due;
  });

  // Some people start the day with a queue they cannot finish in time: squeeze the deadlines
  // of the jobs after their first one, so those jobs are late unless someone helps.
  // We pick the people with the most critical jobs (not the chiller and controls people:
  // their deadlines are set above).
  const free = technicians.filter((t) => queues[t.id].length >= 3 && queues[t.id].every((j) => j.fixedDue == null));
  free.sort((a, b) => queues[b.id].filter((j) => j.machine.criticality === 'critical').length - queues[a.id].filter((j) => j.machine.criticality === 'critical').length || (a.id < b.id ? -1 : 1));
  const busiest = free.slice(OVERLOADED_PEOPLE).sort((a, b) => hours[b.id] - hours[a.id] || (a.id < b.id ? -1 : 1));
  for (const t of [...free.slice(0, OVERLOADED_PEOPLE), ...busiest.slice(0, 2)]) {
    queues[t.id].slice(1).forEach((j) => {
      j.due = Math.max(2, j.est + 1.5, round05(j.finish - (1 + random() * 1.5)));
    });
  }
  // ---- Final work orders, most urgent first.
  const sorted = jobs.slice().sort((a, b) => a.due - b.due || (a.machine.id < b.machine.id ? -1 : 1));
  const workOrders = sorted.map((j, i) => ({
    id: `WO-${i + 1}`, // replaced by the real Jira key when tickets are created
    title: `${j.machine.name} (${j.machine.location}): ${j.problem}`,
    machineId: j.machine.id,
    criticality: j.machine.criticality,
    estHours: j.est,
    dueAt: now + j.due * HOUR,
    demoDueAt: now + j.due * HOUR,
    slaSource: 'demo',
    status: 'open',
    assigneeTechId: j.owner.id,
  }));

  return { version: 1, createdAt: new Date(now).toISOString(), technicians, machines: MACHINES, workOrders, history };
}

/**
 * DANGER CASES: single-technician-out days where even the best plan leaves a critical job late.
 * Checked with solve() by test/seed-cooling.test.mjs. Every other technician can be out
 * all day and the best plan still has 0 late jobs.
 *   - T35 (Controls engineer): the only other person certified for controls is T36, who cannot
 *     reach the hospital, data room and cold-storage sensor jobs in time alone (3 critical late).
 *   - T36 (Controls engineer): the same story the other way round (3 critical late).
 *   - T11 (senior chiller engineer, the fastest of the 4): the other three chiller engineers
 *     cannot cover all the critical chiller deadlines without him (1 critical late).
 */
export const DANGER_NOTES = [
  { techId: 'T35', why: 'controls has only two certified people' },
  { techId: 'T36', why: 'controls has only two certified people' },
  { techId: 'T11', why: 'fastest of the four chiller engineers' },
];