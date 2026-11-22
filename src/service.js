/**
 * Dispatch service: the operations shared by the UI (resolver), the Rovo agent
 * actions and the MCP tools. The engine decides; this layer loads data, keeps
 * the scenario tree, and writes the chosen plan back to Jira.
 */
import { solve } from './engine/solver.js';
import { describeRule, validateRule } from './engine/rules.js';
import { buildDemoDataset } from './data/seed.js';
import * as jira from './data/jira.js';
import * as store from './data/store.js';
import { fetchTeamContext } from './data/twg.js';

const TWG_TTL = 10 * 60 * 1000; // refresh Teamwork Graph context every 10 minutes (or on demand)
const MAX_DEPTH = 2; // root -> what-if -> what-if
const MAX_CHILDREN = 3;

// ---------------------------------------------------------------- helpers

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
}

function newTree() {
  return { nodes: [{ id: 'root', parentId: null, label: 'Today', rules: [], createdBy: 'system', createdAt: new Date().toISOString() }], lastExecution: null };
}

function pathTo(tree, id) {
  const byId = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));
  const path = [];
  let n = byId[id];
  if (!n) throw new Error(`Scenario not found: ${id}`);
  while (n) { path.unshift(n); n = n.parentId ? byId[n.parentId] : null; }
  return path;
}

const effectiveRules = (tree, id) => pathTo(tree, id).flatMap((n) => n.rules);

/** Find a scenario by id or (case-insensitive) label; defaults to root. */
function findScenario(tree, ref) {
  if (!ref) return tree.nodes[0];
  const r = String(ref).trim().toLowerCase();
  return tree.nodes.find((n) => n.id.toLowerCase() === r) || tree.nodes.find((n) => n.label.toLowerCase() === r) ||
    tree.nodes.find((n) => n.label.toLowerCase().includes(r)) || null;
}

/** Comments in Jira show experience counts only, never on-time percentages. */
const softReason = (reason) => reason.replace(/, \d+% on time/g, '');

async function requireDataset(projectKey) {
  const ds = await store.getDataset(projectKey);
  if (!ds) throw new Error('No dispatch data in this space yet. Open Dispatch in the service space and load the demo maintenance data.');
  return ds;
}

async function getTree(projectKey) {
  return (await store.getScenarios(projectKey)) || newTree();
}

// ---------------------------------------------------------------- Jira sync

/**
 * Pull the latest assignee/status from Jira. Work orders resolved since last time
 * become new repair-history rows, so the engine keeps learning from real outcomes.
 */
async function syncFromJira(projectKey, ds) {
  const keys = ds.workOrders.filter((w) => w.status !== 'done' && !String(w.id).startsWith('WO-')).map((w) => w.id);
  if (!keys.length) return ds;
  let state;
  try { state = await jira.getIssuesState(keys); } catch (e) { return ds; }
  const techByAccount = Object.fromEntries(ds.technicians.filter((t) => t.accountId).map((t) => [t.accountId, t.id]));
  let changed = false;
  for (const w of ds.workOrders) {
    const s = state[w.id];
    if (!s) continue;
    const techId = s.assigneeAccountId ? techByAccount[s.assigneeAccountId] || null : null;
    if (s.assigneeAccountId && techId !== w.assigneeTechId) { w.assigneeTechId = techId; changed = true; }
    if (s.statusCategory === 'done' && w.status !== 'done') {
      w.status = 'done';
      changed = true;
      const machine = ds.machines.find((m) => m.id === w.machineId);
      if (w.assigneeTechId && machine && s.resolved) {
        const startedAt = w.assignedAt ? Date.parse(w.assignedAt) : Date.parse(s.created);
        const fixHours = Math.max(0.25, Math.min(24, (Date.parse(s.resolved) - startedAt) / 3600000));
        ds.history.push({
          techId: w.assigneeTechId, machineId: machine.id, machineType: machine.type,
          fixHours: Math.round(fixHours * 10) / 10, slaMet: Date.parse(s.resolved) <= w.dueAt, reopened: false,
          resolvedAt: s.resolved, source: 'jira',
        });
      }
    }
  }
  if (changed) await store.saveDataset(projectKey, ds);
  return ds;
}

/**
 * Teamwork Graph: each technician's open work in other spaces and their teams.
 * Cached on the dataset so every plan in a session uses the same context (deterministic).
 */
async function refreshTeamContext(projectKey, ds, force) {
  const tc = ds.teamContext;
  if (!force && tc && Date.now() - Date.parse(tc.fetchedAt) < TWG_TTL) return ds;
  try {
    ds.teamContext = await fetchTeamContext(ds.technicians, ds.workOrders.map((w) => w.id));
  } catch (e) {
    ds.teamContext = { ok: false, error: e.message, fetchedAt: new Date().toISOString(), byTech: {} };
  }
  await store.saveDataset(projectKey, ds);
  return ds;
}

/**
 * SLA due times. Setting "demo": the due times set with the demo data.
 * Setting "jsm": read each work order's live JSM SLA (time to resolution, or the
 * first SLA with an ongoing cycle) and use its breach time; fall back to the
 * demo time when a ticket has no running SLA. Cached like the graph context.
 */
async function refreshSla(projectKey, ds, force) {
  const settings = ds.settings || {};
  for (const w of ds.workOrders) if (w.demoDueAt == null) w.demoDueAt = w.dueAt;
  // Demo day: due times are relative to when the demo "day" started. After 12 hours,
  // restart the day (shift every open demo due time forward by the same amount), so the
  // story ("this morning, 5 jobs at risk") stays true whenever someone opens the app.
  const anchor = ds.demoAnchor ? Date.parse(ds.demoAnchor) : Date.parse(ds.createdAt || new Date().toISOString());
  const age = Date.now() - anchor;
  let changed = false;
  if (age > 12 * 3600 * 1000) {
    for (const w of ds.workOrders) if (w.status !== 'done') w.demoDueAt += age;
    ds.demoAnchor = new Date().toISOString();
    changed = true;
  }
  if (settings.slaSource !== 'jsm') {
    for (const w of ds.workOrders) if (w.slaSource === 'jsm' || w.dueAt !== w.demoDueAt) { w.dueAt = w.demoDueAt; w.slaSource = 'demo'; changed = true; }
    if (changed) await store.saveDataset(projectKey, ds);
    return ds;
  }
  if (changed) await store.saveDataset(projectKey, ds);
  if (!force && ds.slaFetchedAt && Date.now() - Date.parse(ds.slaFetchedAt) < TWG_TTL) return ds;
  const open = ds.workOrders.filter((w) => w.status !== 'done' && !String(w.id).startsWith('WO-'));
  let found = 0;
  await inBatches(open, 6, async (w) => {
    const sla = await jira.getSla(w.id);
    const metrics = (sla && sla.values) || [];
    const pick = metrics.find((m) => /resolution/i.test(m.name) && m.ongoingCycle) || metrics.find((m) => m.ongoingCycle);
    const breach = pick && pick.ongoingCycle && pick.ongoingCycle.breachTime && pick.ongoingCycle.breachTime.epochMillis;
    if (breach) { w.dueAt = breach; w.slaSource = 'jsm'; w.slaName = pick.name; found++; } else { w.dueAt = w.demoDueAt; w.slaSource = 'demo'; }
  });
  ds.slaFetchedAt = new Date().toISOString();
  ds.slaFound = found;
  await store.saveDataset(projectKey, ds);
  return ds;
}

// ---------------------------------------------------------------- public API

/**
 * Everything the UI needs. The UI runs the same engine in the browser, so by default
 * we send raw data and the scenario tree (fast). The agent asks for solved nodes.
 */
export async function getState(projectKey, opts = {}) {
  const raw = await store.getDataset(projectKey);
  if (!raw) return { projectKey, ready: false };
  const synced = await syncFromJira(projectKey, raw);
  const withSla = await refreshSla(projectKey, synced, !!opts.refresh);
  const ds = await refreshTeamContext(projectKey, withSla, !!opts.refresh);
  const tree = await getTree(projectKey);
  const now = Date.now();
  const nodes = tree.nodes.map((n) => {
    const base = { ...n, depth: pathTo(tree, n.id).length - 1, ruleLabels: n.rules.map((r) => describeRule(r, ds)) };
    if (!opts.solveNodes) return base;
    const res = solve(ds, effectiveRules(tree, n.id), now);
    return { ...base, metrics: res.metrics, flags: res.flags };
  });
  return {
    projectKey,
    ready: true,
    serverNow: new Date(now).toISOString(),
    workOrders: ds.workOrders.filter((w) => w.status !== 'done'),
    technicians: ds.technicians,
    machines: ds.machines,
    openWorkOrders: ds.workOrders.filter((w) => w.status !== 'done').length,
    historyCount: ds.history.length,
    history: ds.history,
    nodes,
    teamContext: ds.teamContext || null,
    settings: { slaSource: 'demo', ...(ds.settings || {}) },
    sla: { fetchedAt: ds.slaFetchedAt || null, found: ds.slaFound || 0 },
    lastExecution: tree.lastExecution,
    limits: { maxDepth: MAX_DEPTH, maxChildren: MAX_CHILDREN },
  };
}

/** Full plan for one scenario (moves, reasons, alternatives, loads, flags). */
export async function runScenario(projectKey, scenarioRef) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const node = findScenario(tree, scenarioRef);
  if (!node) throw new Error(`Scenario not found: ${scenarioRef}`);
  const rules = effectiveRules(tree, node.id);
  const result = solve(ds, rules, Date.now());
  return { scenario: { id: node.id, label: node.label, rules: rules.map((r) => describeRule(r, ds)) }, ...result };
}

/** Load the demo maintenance data into this service space (creates real tickets). */
export async function seedDemo(projectKey) {
  if (await store.getDataset(projectKey)) throw new Error('Demo data is already loaded in this space.');
  const users = await jira.getAssignableUsers(projectKey);
  const now = Date.now();
  const ds = buildDemoDataset(users.slice(0, 6), now);
  const issueTypeId = await jira.getWorkOrderIssueTypeId(projectKey);
  const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));

  await inBatches(ds.workOrders, 10, async (w) => {
    const m = ds.machines.find((x) => x.id === w.machineId);
    const key = await jira.createIssue({
      projectKey, issueTypeId, summary: w.title,
      description: [`Machine: ${m.name} (${m.type}, ${m.criticality}) in ${m.location}.`, `Estimated repair: ${w.estHours}h. SLA due: ${new Date(w.dueAt).toISOString()}.`, 'Created by Dispatch demo data.'],
    });
    w.id = key;
    w.assignedAt = new Date(now).toISOString();
    const tech = techById[w.assigneeTechId];
    if (tech && tech.accountId) { try { await jira.assignIssue(key, tech.accountId); } catch (e) { /* keep going */ } }
  });

  await store.saveDataset(projectKey, ds);
  await store.saveScenarios(projectKey, newTree());
  await store.setActiveProject(projectKey);
  return { created: ds.workOrders.length, technicians: ds.technicians.length, mappedToUsers: ds.technicians.filter((t) => t.accountId).length };
}

const MACHINE_TYPES = ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift'];
const CRITICALITY = ['critical', 'high', 'normal'];

/**
 * Setup: edit technicians (certifications, home building, shift length, linked
 * Jira user), machines (criticality, building) and the SLA source. Validated here.
 */
export async function updateSetup(projectKey, { technicians, machines, settings }) {
  const ds = await requireDataset(projectKey);
  const buildings = [...new Set(ds.machines.map((m) => m.location))];
  if (technicians) {
    for (const patch of technicians) {
      const t = ds.technicians.find((x) => x.id === patch.id);
      if (!t) throw new Error(`Unknown technician ${patch.id}`);
      if (patch.certs) {
        if (!patch.certs.length) throw new Error(`${t.name} needs at least one certification`);
        if (patch.certs.some((c) => !MACHINE_TYPES.includes(c))) throw new Error('Unknown machine type');
        t.certs = patch.certs;
      }
      if (patch.location) { if (!buildings.includes(patch.location)) throw new Error('Unknown building'); t.location = patch.location; }
      if (patch.shiftHours != null) {
        const h = Number(patch.shiftHours);
        if (!(h >= 2 && h <= 12)) throw new Error('Shift must be 2-12 hours');
        t.shiftHours = h;
      }
      if (patch.accountId !== undefined) {
        if (patch.accountId) {
          const users = await jira.getAssignableUsers(projectKey);
          const u = users.find((x) => x.accountId === patch.accountId);
          if (!u) throw new Error('That person cannot be assigned work in this space');
          t.accountId = u.accountId;
          t.name = u.displayName;
        } else t.accountId = null;
      }
    }
  }
  if (machines) {
    for (const patch of machines) {
      const m = ds.machines.find((x) => x.id === patch.id);
      if (!m) throw new Error(`Unknown machine ${patch.id}`);
      if (patch.criticality) { if (!CRITICALITY.includes(patch.criticality)) throw new Error('Unknown criticality'); m.criticality = patch.criticality; }
      if (patch.location) { if (!buildings.includes(patch.location)) throw new Error('Unknown building'); m.location = patch.location; }
    }
    // Open work orders follow their machine's criticality.
    for (const w of ds.workOrders) { const m = ds.machines.find((x) => x.id === w.machineId); if (m && w.status !== 'done') w.criticality = m.criticality; }
  }
  if (settings && settings.slaSource) {
    if (!['demo', 'jsm'].includes(settings.slaSource)) throw new Error('Unknown SLA source');
    ds.settings = { ...(ds.settings || {}), slaSource: settings.slaSource };
    ds.slaFetchedAt = null; // re-read on next load
  }
  await store.saveDataset(projectKey, ds);
  return { ok: true };
}

/** People on this site who can be linked to a technician. */
export async function listAssignableUsers(projectKey) {
  const users = await jira.getAssignableUsers(projectKey);
  return users.map((u) => ({ accountId: u.accountId, displayName: u.displayName }));
}

/** Forget Dispatch data for this space (Jira tickets are left untouched). */
export async function resetDemo(projectKey) {
  await store.clearProject(projectKey);
  return { ok: true };
}

/** Add a what-if branch under a parent scenario. */
export async function createScenario(projectKey, { parentId = 'root', label, rules, createdBy = 'user' }) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const parent = findScenario(tree, parentId);
  if (!parent) throw new Error(`Parent scenario not found: ${parentId}`);
  const depth = pathTo(tree, parent.id).length; // depth of the new node
  if (depth > MAX_DEPTH) throw new Error(`Scenario trees go ${MAX_DEPTH} levels deep. Branch from a higher scenario.`);
  if (tree.nodes.filter((n) => n.parentId === parent.id).length >= MAX_CHILDREN) throw new Error(`"${parent.label}" already has ${MAX_CHILDREN} branches. Delete one first.`);
  if (!rules || !rules.length) throw new Error('A what-if needs at least one change.');
  rules.forEach((r) => validateRule(r, ds));
  const id = `s${Date.now().toString(36)}`;
  const node = {
    id, parentId: parent.id,
    label: (label && String(label).slice(0, 60)) || rules.map((r) => describeRule(r, ds)).join(' + '),
    rules, createdBy, createdAt: new Date().toISOString(),
  };
  tree.nodes.push(node);
  await store.saveScenarios(projectKey, tree);
  return node;
}

/** Remove a scenario and its children (root cannot be removed). */
export async function deleteScenario(projectKey, scenarioId) {
  if (scenarioId === 'root') throw new Error('Today cannot be deleted.');
  const tree = await getTree(projectKey);
  const drop = new Set([scenarioId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of tree.nodes) if (n.parentId && drop.has(n.parentId) && !drop.has(n.id)) { drop.add(n.id); grew = true; }
  }
  tree.nodes = tree.nodes.filter((n) => !drop.has(n.id));
  await store.saveScenarios(projectKey, tree);
  return { removed: drop.size };
}

/** Replace the real-world rules of "Today" (e.g. who is out right now). */
export async function setTodayRules(projectKey, rules) {
  const ds = await requireDataset(projectKey);
  rules.forEach((r) => validateRule(r, ds));
  const tree = await getTree(projectKey);
  tree.nodes[0].rules = rules;
  await store.saveScenarios(projectKey, tree);
  return tree.nodes[0];
}

/**
 * Write the chosen scenario's plan to Jira: create tickets for simulated breakdowns,
 * reassign moved work orders, and comment the reason on each. Then that scenario
 * becomes the new "Today".
 */
export async function executeScenario(projectKey, scenarioRef, actorAccountId) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const node = findScenario(tree, scenarioRef);
  if (!node) throw new Error(`Scenario not found: ${scenarioRef}`);
  const rules = effectiveRules(tree, node.id);
  const plan = solve(ds, rules, Date.now());
  const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const issueTypeId = plan.jobs.some((j) => j.synthetic) ? await jira.getWorkOrderIssueTypeId(projectKey) : null;
  const header = `Dispatch re-plan "${node.label}"`;
  const results = [];

  await inBatches(plan.jobs.filter((j) => j.moved || j.synthetic), 6, async (j) => {
    const to = techById[j.toTechId];
    try {
      let key = j.id;
      if (j.synthetic) {
        key = await jira.createIssue({ projectKey, issueTypeId, summary: j.title, description: [`Machine: ${j.machineName} in ${j.location}.`, 'Created by Dispatch from a what-if scenario.'] });
        const m = ds.machines.find((x) => x.id === j.machineId);
        ds.workOrders.push({ id: key, title: j.title, machineId: j.machineId, criticality: 'critical', estHours: m.type === 'electrical' ? 2 : 3, dueAt: Date.parse(j.dueAt), status: 'open', assigneeTechId: null });
      }
      if (to && to.accountId) await jira.assignIssue(key, to.accountId);
      await jira.addComment(key, [`${header}: assigned to ${to ? to.name : 'nobody (no eligible technician)'}.`, `Why: ${softReason(j.reason)}.`]);
      const wo = ds.workOrders.find((w) => w.id === key);
      if (wo) { wo.assigneeTechId = j.toTechId; wo.assignedAt = new Date().toISOString(); }
      // Remember the previous owner so the change can be undone.
      const from = techById[j.fromTechId];
      results.push({ key, to: to ? to.name : null, ok: true, created: !!j.synthetic, fromTechId: j.fromTechId || null, fromAccountId: from ? from.accountId || null : null });
    } catch (e) {
      results.push({ key: j.id, ok: false, error: e.message });
    }
  });

  await store.saveDataset(projectKey, ds);
  // The executed scenario becomes the new reality: keep its people rules, clear old branches.
  const fresh = newTree();
  fresh.nodes[0].rules = rules.filter((r) => r.type !== 'machineDown');
  fresh.lastExecution = {
    at: new Date().toISOString(), scenario: node.label, by: actorAccountId || null,
    lateBefore: plan.metrics.before.late, lateAfter: plan.metrics.after.late,
    changed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length,
    undoable: true,
    previousTodayRules: tree.nodes[0].rules,
    changes: results.filter((r) => r.ok).map(({ key, created, fromTechId, fromAccountId }) => ({ key, created, fromTechId, fromAccountId })),
  };
  await store.saveScenarios(projectKey, fresh);
  return { scenario: node.label, metrics: plan.metrics, results };
}

/**
 * Undo the last Execute: give every changed work order back to its previous owner
 * (tickets the plan created are unassigned, not deleted) and comment on each.
 */
export async function undoLastExecution(projectKey) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const last = tree.lastExecution;
  if (!last || !last.undoable || !last.changes) throw new Error('There is no applied plan to undo.');
  const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const results = [];
  await inBatches(last.changes, 6, async (c) => {
    try {
      const backTo = c.created ? null : c.fromAccountId;
      await jira.assignIssue(c.key, backTo); // null = unassigned
      const name = !c.created && c.fromTechId && techById[c.fromTechId] ? techById[c.fromTechId].name : 'unassigned';
      await jira.addComment(c.key, [`Dispatch undo of "${last.scenario}": returned to ${name}.`]);
      const wo = ds.workOrders.find((w) => w.id === c.key);
      if (wo) wo.assigneeTechId = c.created ? null : c.fromTechId;
      results.push({ key: c.key, ok: true });
    } catch (e) {
      results.push({ key: c.key, ok: false, error: e.message });
    }
  });
  await store.saveDataset(projectKey, ds);
  tree.nodes[0].rules = last.previousTodayRules || [];
  tree.lastExecution = { ...last, undoable: false, undoneAt: new Date().toISOString() };
  await store.saveScenarios(projectKey, tree);
  return { scenario: last.scenario, restored: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}

// ---------------------------------------------------------------- name lookups (for the agent)

export function findTech(ds, text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return null;
  return ds.technicians.find((t) => t.id.toLowerCase() === q) || ds.technicians.find((t) => t.name.toLowerCase() === q) ||
    ds.technicians.find((t) => t.name.toLowerCase().split(/\s+/)[0] === q) || ds.technicians.find((t) => t.name.toLowerCase().includes(q)) || null;
}

export function findMachine(ds, text) {
  const q = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return null;
  return ds.machines.find((m) => m.id.toLowerCase() === q) || ds.machines.find((m) => m.name.toLowerCase() === q) ||
    ds.machines.find((m) => m.name.toLowerCase().replace('#', '').includes(q.replace('#', ''))) || null;
}

export function normalizeLocation(ds, text) {
  const q = String(text || '').trim().toLowerCase();
  const all = [...new Set(ds.machines.map((m) => m.location))];
  return all.find((l) => l.toLowerCase() === q) || all.find((l) => l.toLowerCase().endsWith(` ${q}`)) || all.find((l) => l.toLowerCase().includes(q)) || null;
}

export { requireDataset };
