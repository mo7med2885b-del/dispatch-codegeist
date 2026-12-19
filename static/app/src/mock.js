/**
 * Local preview only (http://localhost): fakes the backend with the demo dataset,
 * so the UI can be developed and checked outside Jira. Never used inside Jira.
 *
 * Test switches (URL query):
 *   ?empty=1  start with no data, so the onboarding screen and the step-by-step demo load show
 *   ?fail=1   (with empty) the second loading step fails once, to check "press again to resume"
 *   ?busy=1   (with empty) the second loading step answers "someone else is loading" once
 */
import { buildDemoDataset } from './engine/seed';
import { effectiveRules } from './model';
import { solve, getGoal } from './engine/solver';

const now = Date.now();
const ds = buildDemoDataset([], now);
// Only a few technicians are linked to a Jira user, like a small judge site: the rest get a comment only.
ds.technicians.forEach((t, i) => { if (i < 4) t.accountId = `acc-${i}`; });
ds.teamContext = { ok: true, fetchedAt: new Date(now).toISOString(), byTech: Object.fromEntries(ds.technicians.map((t, i) => [t.id, { outsideOpenItems: i % 3, outsideHours: (i % 3) * 0.5, sample: [], teams: ['Team Pulse', 'Team Atlas'].slice(0, 1 + (i % 2)) }])) };
let lastExecution = null;
let stateNow = now; // the moment the page last loaded the state: Execute plans around the same moment
let settings = { slaSource: 'demo' };
let nodes = [{ id: 'root', parentId: null, label: 'Today', rules: [], createdBy: 'system' }];
const delay = (v, ms = 150) => new Promise((r) => setTimeout(() => r(v), ms));

export const isLocal = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);

// ---- simulated demo loading (3 steps, like the real resumable seedDemo)
const query = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
let ready = !query.get('empty');
let seedStep = 0; // how many loading steps have finished
let seedFailedOnce = false;
let seedBusyOnce = false;
const SEED_STEPS = 3;
const seedCreated = () => Math.round((ds.workOrders.length * seedStep) / SEED_STEPS);

async function mockSeedDemo() {
  if (ready) throw new Error('Demo data is already loaded in this space.');
  await delay(null, 900);
  if (seedStep === 1 && query.get('busy') && !seedBusyOnce) { seedBusyOnce = true; return { done: false, busy: true, created: seedCreated(), total: ds.workOrders.length }; }
  if (seedStep === 1 && query.get('fail') && !seedFailedOnce) { seedFailedOnce = true; throw new Error('Jira did not answer (mock failure).'); }
  seedStep += 1;
  if (seedStep < SEED_STEPS) return { done: false, created: seedCreated(), total: ds.workOrders.length };
  ready = true;
  return { done: true, created: ds.workOrders.length, total: ds.workOrders.length, technicians: ds.technicians.length, mappedToUsers: ds.technicians.filter((t) => t.accountId).length };
}

/** Apply the chosen scenario to the mock data the way the server does, and report the same counts. */
function mockExecute(scenarioId, goalId) {
  const node = nodes.find((n) => n.id === scenarioId) || nodes[0];
  const rules = effectiveRules(nodes, node.id);
  // Same as the server: the plan is solved for the chosen goal, and the evidence is kept with the result.
  const goal = getGoal(goalId).id;
  const plan = solve(ds, rules, stateNow, { goal });
  const optionsChecked = plan.stats.optionsChecked;
  const certificate = !!(plan.stats.certificate && plan.stats.certificate.verified);
  const todo = plan.jobs.filter((j) => j.moved || j.synthetic);
  const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const results = [];
  const changes = [];
  for (const j of todo) {
    const to = techById[j.toTechId];
    const linked = !!(to && to.accountId);
    let key = j.id;
    if (j.synthetic) {
      key = `WO-${900 + changes.length}`;
      ds.workOrders.push({ id: key, title: j.title, machineId: j.machineId, criticality: 'critical', estHours: 3, dueAt: Date.parse(j.dueAt), status: 'open', assigneeTechId: null });
    }
    const wo = ds.workOrders.find((w) => w.id === key);
    if (wo) wo.assigneeTechId = j.toTechId;
    changes.push({ key, created: !!j.synthetic, commentOnly: !linked && !j.synthetic, fromTechId: j.fromTechId || null });
    results.push({ key, to: to ? to.name : null, ok: true, created: !!j.synthetic, assigned: linked, commentOnly: !linked && !j.synthetic });
  }
  const reassigned = results.filter((r) => r.assigned).length;
  const commentedOnly = results.length - reassigned;
  lastExecution = { at: new Date().toISOString(), scenario: node.label, goal, goalLabel: getGoal(goal).label, optionsChecked, certificate, lateBefore: plan.metrics.before.late, lateAfter: plan.metrics.after.late, changed: results.length, reassigned, commentedOnly, failed: 0, undoable: changes.length > 0, changes };
  nodes = [{ id: 'root', parentId: null, label: 'Today', rules: rules.filter((r) => r.type !== 'machineDown'), createdBy: 'system' }];
  return { scenario: node.label, goal, optionsChecked, certificate, metrics: plan.metrics, results, changed: results.length, reassigned, commentedOnly, failed: 0 };
}

function mockUndo() {
  const last = lastExecution;
  if (!last || !last.undoable) throw new Error('Nothing to undo: no plan has been applied yet, or the last one was already undone.');
  for (const c of last.changes) {
    const wo = ds.workOrders.find((w) => w.id === c.key);
    if (wo) wo.assigneeTechId = c.created ? null : c.fromTechId;
  }
  lastExecution = { ...last, undoable: false, undoneAt: new Date().toISOString() };
  const back = last.changes.filter((c) => !c.commentOnly).length;
  return { scenario: last.scenario, restored: last.changes.length, reassignedBack: back, planWithdrawn: last.changes.length - back, failed: 0, results: [] };
}

export async function mockCall(name, payload = {}) {
  switch (name) {
    case 'getState':
      if (!ready) return delay({ projectKey: 'DEMO', ready: false, ...(seedStep > 0 ? { seeding: { created: seedCreated(), total: ds.workOrders.length } } : {}) });
      return delay({ ready: true, serverNow: new Date().toISOString(), workOrders: ds.workOrders, technicians: ds.technicians, machines: ds.machines, history: ds.history, historyCount: ds.history.length, teamContext: ds.teamContext, nodes, lastExecution, settings, sla: { fetchedAt: null, found: 0 }, limits: { maxDepth: 2, maxChildren: 3 } }).then((s) => { stateNow = Date.now(); return s; });
    case 'seedDemo': return mockSeedDemo();
    case 'setTodayRules': nodes = nodes.map((n) => (n.id === 'root' ? { ...n, rules: payload.rules } : n)); return delay(nodes[0]);
    case 'createScenario': { const n = { id: `s${Date.now().toString(36)}`, parentId: payload.parentId, label: payload.label || 'What-if', rules: payload.rules, createdBy: payload.source === 'stress' ? 'stress' : 'user' }; nodes = [...nodes, n]; return delay(n); }
    case 'deleteScenario': nodes = nodes.filter((n) => n.id !== payload.scenarioId); return delay({ removed: 1 });
    case 'executeScenario': return delay(mockExecute(payload.scenarioId, payload.goal), 600);
    case 'listAssignableUsers': return delay(ds.technicians.map((t, i) => ({ accountId: `acc-${i}`, displayName: t.name })));
    case 'updateSetup':
      for (const p of payload.technicians || []) Object.assign(ds.technicians.find((t) => t.id === p.id), p);
      for (const p of payload.machines || []) Object.assign(ds.machines.find((m) => m.id === p.id), p);
      if (payload.settings) settings = { ...settings, ...payload.settings };
      return delay({ ok: true });
    case 'resetDemo': return delay({ ok: true });
    case 'undoLastExecution': return delay(mockUndo(), 400);
    default: throw new Error(`mock: ${name} not implemented`);
  }
}
