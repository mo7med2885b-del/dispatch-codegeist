/**
 * Rovo actions. The same actions are exposed to outside AI assistants through
 * the Atlassian MCP server (rovo:mcp module in manifest.yml).
 *
 * The AI turns plain language into these inputs; the deterministic engine does
 * the deciding. Every action returns structured data the agent explains.
 */
import * as service from './service.js';
import * as store from './data/store.js';

async function projectFor(payload) {
  const ctx = payload.context || {};
  const key = (payload.space && String(payload.space).trim()) || (ctx.jira && ctx.jira.projectKey) || (await store.getActiveProject());
  if (!key) throw new Error('No service space with Dispatch data found. Load the demo data from the Dispatch page in a service space first.');
  return key;
}

const list = (s) => String(s || '').split(/[,;]| and /i).map((x) => x.trim()).filter(Boolean);

/** Turn the agent's plain-text inputs into validated engine rules. */
function parseRules(ds, payload) {
  const rules = [];
  const unknown = [];
  for (const name of list(payload.techniciansOut)) {
    const t = service.findTech(ds, name);
    if (t) rules.push({ type: 'techOut', techId: t.id }); else unknown.push(`technician "${name}"`);
  }
  for (const name of list(payload.machinesDown)) {
    const m = service.findMachine(ds, name);
    if (m) rules.push({ type: 'machineDown', machineId: m.id }); else unknown.push(`machine "${name}"`);
  }
  // format: "Sara: Building B"
  for (const pair of list(payload.avoidLocations)) {
    const [who, where] = pair.split(':').map((x) => (x || '').trim());
    const t = service.findTech(ds, who);
    const loc = service.normalizeLocation(ds, where);
    if (t && loc) rules.push({ type: 'techAvoidLocation', techId: t.id, location: loc }); else unknown.push(`location rule "${pair}"`);
  }
  // format: "Ali: 3"
  for (const pair of list(payload.maxJobs)) {
    const [who, n] = pair.split(':').map((x) => (x || '').trim());
    const t = service.findTech(ds, who);
    const max = parseInt(n, 10);
    if (t && Number.isInteger(max)) rules.push({ type: 'techMaxJobs', techId: t.id, max }); else unknown.push(`job cap "${pair}"`);
  }
  return { rules, unknown };
}

const compactPlan = (plan) => ({
  scenario: plan.scenario,
  metrics: plan.metrics,
  moves: plan.moves.map((m) => ({ workOrder: m.id, machine: m.machineName, from: m.fromTechId, to: m.toTechId, reason: m.reason, late: m.late, simulatedNewJob: m.synthetic })),
  flags: plan.flags,
  workload: plan.techLoads,
});

const fail = (e) => ({ ok: false, error: e.message || String(e) });

/** GET: technicians, machines, scenarios and today's numbers. */
export async function overview(payload) {
  try {
    const projectKey = await projectFor(payload);
    const state = await service.getState(projectKey, { solveNodes: true });
    if (!state.ready) return { ok: false, error: 'Dispatch data not loaded in this space yet.' };
    return {
      ok: true,
      space: projectKey,
      technicians: state.technicians.map((t) => {
        const tc = (state.teamContext && state.teamContext.byTech && state.teamContext.byTech[t.id]) || null;
        return {
          id: t.id, name: t.name, certifiedFor: t.certs, homeBuilding: t.location,
          // Teamwork Graph context
          teams: tc ? tc.teams : [],
          openWorkInOtherSpaces: tc ? tc.outsideOpenItems : null,
        };
      }),
      teamworkGraph: state.teamContext ? { connected: !!state.teamContext.ok, fetchedAt: state.teamContext.fetchedAt, note: state.teamContext.error || null } : null,
      machines: state.machines.map((m) => ({ id: m.id, name: m.name, type: m.type, criticality: m.criticality, building: m.location })),
      scenarios: state.nodes.map((n) => ({ id: n.id, label: n.label, parent: n.parentId, changes: n.ruleLabels, lateBefore: n.metrics.before.late, lateAfter: n.metrics.after.late, jobsMoved: n.metrics.after.moved })),
      openWorkOrders: state.openWorkOrders,
      lastExecution: state.lastExecution,
    };
  } catch (e) { return fail(e); }
}

/** CREATE: add a what-if branch and return the engine's plan for it. */
export async function simulate(payload) {
  try {
    const projectKey = await projectFor(payload);
    const ds = await service.requireDataset(projectKey);
    const { rules, unknown } = parseRules(ds, payload);
    if (unknown.length) return { ok: false, error: `I could not match: ${unknown.join(', ')}. Use names from the overview.` };
    if (!rules.length) return { ok: false, error: 'Give at least one change: techniciansOut, machinesDown, avoidLocations or maxJobs.' };
    const node = await service.createScenario(projectKey, { parentId: payload.parentScenario || 'root', label: payload.label, rules, createdBy: 'rovo' });
    const plan = await service.runScenario(projectKey, node.id);
    return { ok: true, createdScenarioId: node.id, ...compactPlan(plan) };
  } catch (e) { return fail(e); }
}

/** GET: why a work order goes to a person, plus the next-best options. */
export async function explain(payload) {
  try {
    const projectKey = await projectFor(payload);
    const plan = await service.runScenario(projectKey, payload.scenario || 'root');
    const key = String(payload.workOrder || '').trim().toUpperCase();
    const job = plan.jobs.find((j) => j.id.toUpperCase() === key) || plan.jobs.find((j) => j.machineName.toLowerCase().includes(String(payload.workOrder || '').toLowerCase()));
    if (!job) return { ok: false, error: `Work order "${payload.workOrder}" not found in this plan.` };
    return { ok: true, scenario: plan.scenario, workOrder: job };
  } catch (e) { return fail(e); }
}

/** UPDATE: write the chosen scenario's plan to Jira (Rovo asks the user to confirm first). */
export async function execute(payload) {
  try {
    const projectKey = await projectFor(payload);
    const ctx = payload.context || {};
    const res = await service.executeScenario(projectKey, payload.scenario, ctx.accountId);
    return { ok: true, ...res };
  } catch (e) { return fail(e); }
}
