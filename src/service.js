/**
 * Dispatch service: the operations shared by the UI (resolver), the Rovo agent
 * actions and the MCP tools. The engine decides; this layer loads data, keeps
 * the scenario tree, and writes the chosen plan back to Jira.
 */
import { solve, GOALS, DEFAULT_GOAL } from './engine/solver.js';
import { compareGoals } from './engine/decide.js';
import { describeRule, validateRule } from './engine/rules.js';
import { listStressScenarios, runStressScenario } from './engine/stress.js';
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

/** Labels and ids of every scenario in a space (for helpful error messages). */
export async function listScenarioNames(projectKey) {
  return scenarioNames((await getTree(projectKey)).nodes);
}

/** Names of the scenarios a user can pick from (used in error messages). */
const scenarioNames = (nodes) => nodes.map((n) => `"${n.label}" (${n.id})`).join(', ');

/**
 * Find a scenario by id or (case-insensitive) label; empty means root ("Today").
 * Returns null when nothing matches. Throws when a partial name matches several,
 * so we never run or execute the wrong one.
 */
function findScenario(tree, ref) {
  const r = ref == null ? '' : String(ref).trim().toLowerCase();
  if (!r) return tree.nodes[0];
  const exact = tree.nodes.find((n) => n.id.toLowerCase() === r) || tree.nodes.find((n) => String(n.label).toLowerCase() === r);
  if (exact) return exact;
  const partial = tree.nodes.filter((n) => String(n.label).toLowerCase().includes(r));
  if (partial.length > 1) throw new Error(`"${ref}" matches several scenarios: ${scenarioNames(partial)}. Use the exact name or id.`);
  return partial[0] || null;
}

/** Like findScenario, but a missing scenario is an error that lists the choices. */
function requireScenario(tree, ref) {
  const node = findScenario(tree, ref);
  if (!node) throw new Error(`Scenario "${ref}" not found. Available: ${scenarioNames(tree.nodes)}.`);
  return node;
}

/** Comments in Jira show experience counts only, never on-time percentages. */
const softReason = (reason) => reason.replace(/, \d+% on time/g, '');

async function requireDataset(projectKey) {
  const ds = await store.getDataset(projectKey);
  if (!ds) throw new Error('No Dispatch data in this space yet. Open Dispatch in a service space (Queues > Dispatch) and load the demo data first.');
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
    // A plan that was recorded for a technician with no Jira user ("comment only") stays in
    // force while Jira still shows the same assignee as at that time. If someone changed the
    // assignee in Jira since, Jira is the truth again and the recorded plan is dropped.
    const keepPlan = w.plannedOnly && (s.assigneeAccountId || null) === (w.plannedOnly.jiraAccountId || null);
    if (w.plannedOnly && !keepPlan) { delete w.plannedOnly; changed = true; }
    const techId = s.assigneeAccountId ? techByAccount[s.assigneeAccountId] || null : null;
    if (!keepPlan && s.assigneeAccountId && techId !== w.assigneeTechId) { w.assigneeTechId = techId; changed = true; }
    if (s.statusCategory === 'done' && w.status !== 'done') {
      w.status = 'done';
      changed = true;
      const machine = ds.machines.find((m) => m.id === w.machineId);
      // A job only planned for someone (not assigned in Jira) is not credited to them in the repair history.
      if (w.assigneeTechId && machine && s.resolved && !keepPlan) {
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
  if (!raw) {
    // A demo load that was interrupted: tell the UI how far it got so it can continue.
    const p = await store.getSeedProgress(projectKey);
    return p ? { projectKey, ready: false, seeding: { created: Object.keys(p.keys).length, total: p.total } } : { projectKey, ready: false };
  }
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

// ---------------------------------------------------------------- goals and evidence

/**
 * The goal to plan for. Empty means the default ("balanced"). The id ("fewest-changes"), the
 * label ("Fewest changes") and spaces instead of dashes are all accepted. Anything else is a
 * friendly error that lists the valid goals, so nothing is planned or written for a typo.
 */
export function resolveGoal(goal) {
  const raw = goal == null ? '' : String(goal).trim();
  if (!raw) return GOALS.find((g) => g.id === DEFAULT_GOAL);
  const q = raw.toLowerCase().replace(/[\s_]+/g, '-');
  const hit = GOALS.find((g) => g.id === q || g.label.toLowerCase().replace(/\s+/g, '-') === q);
  if (!hit) throw new Error(`Unknown goal "${raw.slice(0, 40)}". Choose one of: ${GOALS.map((g) => `${g.id} (${g.label})`).join(', ')}.`);
  return hit;
}

/** The goals a user can pick: id, label and a one-line description. */
export const listGoals = () => GOALS.map((g) => ({ id: g.id, label: g.label, short: g.short }));
export { DEFAULT_GOAL };

const withCommas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * What the engine says about how it found a plan, read from the solve() result:
 * the goal, how many candidate changes it priced, and whether the final check passed
 * (no single move and no swap of two jobs lowers the cost). The check is only run on
 * normal-sized sites, so `certificate` can be false for a very big one.
 */
/** The evidence fields stored in lastExecution and returned by execute. */
const evidenceFields = (ev) => ({ goal: ev.goal, goalLabel: ev.goalLabel, optionsChecked: ev.optionsChecked, certificate: ev.certificate });

export function evidenceOf(plan, goal) {
  const s = plan.stats || {};
  return { goal: goal.id, goalLabel: goal.label, optionsChecked: s.optionsChecked || 0, certificate: !!(s.certificate && s.certificate.verified) };
}

/** The one plain line added to every ticket comment, with the real numbers. */
export function evidenceLine(ev) {
  return `Plan chosen from ${withCommas(ev.optionsChecked)} options checked (goal: ${ev.goalLabel}).${ev.certificate ? ' Verified: no single move or swap makes it better.' : ''}`;
}

/** Full plan for one scenario (moves, reasons, alternatives, loads, flags). `opts.goal` picks the goal (default balanced). */
export async function runScenario(projectKey, scenarioRef, opts = {}) {
  const goal = resolveGoal(opts.goal);
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const node = requireScenario(tree, scenarioRef);
  const rules = effectiveRules(tree, node.id);
  const result = solve(ds, rules, Date.now(), { goal: goal.id });
  return { scenario: { id: node.id, label: node.label, rules: rules.map((r) => describeRule(r, ds, opts.timeZone)) }, ...result };
}

/**
 * The plan for the chosen goal plus every goal side by side (for the agent's "choices").
 * One engine call: the plan of each goal comes from the same shared search, and the plan of
 * the chosen goal is the same one runScenario / executeScenario give for that goal.
 */
export async function compareScenario(projectKey, scenarioRef, opts = {}) {
  const goal = resolveGoal(opts.goal);
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const node = requireScenario(tree, scenarioRef);
  const rules = effectiveRules(tree, node.id);
  const comparison = compareGoals(ds, rules, Date.now());
  const chosen = comparison.options.find((o) => o.goal === goal.id);
  const scenario = { id: node.id, label: node.label, rules: rules.map((r) => describeRule(r, ds, opts.timeZone)) };
  return { goal, plan: { scenario, ...chosen.result }, comparison };
}

// Forge resolver functions stop after 25 seconds (the `timeoutSeconds` manifest key does not
// apply to them). Creating about 120 tickets is done in steps: each call works for about
// SEED_BUDGET_MS, saves what it created, and the caller calls again until `done` is true.
const SEED_BUDGET_MS = 14000; // stop starting new batches after this long (the limit is 25 s)
const SEED_BATCH = 12; // tickets created at the same time
const SEED_LOCK_MS = 40000; // a call that died leaves its lock; it expires after this long
const MAX_LINKED_USERS = 36; // one Jira user per technician at most

/**
 * Load the demo maintenance data into this service space (creates real tickets).
 *
 * It can take several calls. Each call returns { done, created, total }. While `done` is
 * false, call it again: progress is saved (which ticket belongs to which work order), so a
 * second call continues where the first stopped and never creates a ticket twice.
 * A call made while another one is still working returns { done: false, busy: true }.
 */
export async function seedDemo(projectKey, opts = {}) {
  const started = Date.now();
  const budgetMs = opts.budgetMs == null ? SEED_BUDGET_MS : opts.budgetMs;
  if (await store.getDataset(projectKey)) throw new Error('Demo data is already loaded in this space.');

  let progress = await store.getSeedProgress(projectKey);
  const resuming = !!progress;
  if (progress && progress.lockUntil > started) {
    return { done: false, busy: true, created: Object.keys(progress.keys).length, total: progress.total };
  }
  if (!progress) {
    const users = (await jira.getAssignableUsers(projectKey)).slice(0, MAX_LINKED_USERS);
    const now = started;
    const total = buildDemoDataset(users, now).workOrders.length;
    progress = {
      now, total, keys: {}, lockUntil: 0,
      users: users.map((u) => ({ accountId: u.accountId, displayName: u.displayName })),
      issueTypeId: await jira.getWorkOrderIssueTypeId(projectKey),
      // Tickets from an earlier demo (kept after a reset) must never be adopted as new ones.
      preexisting: (await jira.findDispatchIssues(projectKey)).map((i) => i.key),
    };
  }
  progress.lockUntil = started + SEED_LOCK_MS;
  await store.saveSeedProgress(projectKey, progress);

  try {
    // The same people and start time give exactly the same work orders every call.
    const ds = buildDemoDataset(progress.users, progress.now);
    const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));

    // A call that died in the middle of a batch may have created tickets it never saved.
    // Find them by their summary so they are used, not created again.
    if (resuming) {
      const before = new Set(progress.preexisting);
      const used = new Set(Object.values(progress.keys));
      const orphans = (await jira.findDispatchIssues(projectKey)).filter((i) => !before.has(i.key) && !used.has(i.key));
      for (const w of ds.workOrders) {
        if (progress.keys[w.id]) continue;
        const at = orphans.findIndex((o) => o.summary === w.title);
        if (at >= 0) progress.keys[w.id] = orphans.splice(at, 1)[0].key;
      }
    }

    const pending = ds.workOrders.filter((w) => !progress.keys[w.id]);
    let firstError = null;
    // The first batch always runs, so every call makes progress even when the time is nearly used up.
    for (let i = 0; i < pending.length && !firstError && (i === 0 || Date.now() - started < budgetMs); i += SEED_BATCH) {
      const settled = await Promise.allSettled(pending.slice(i, i + SEED_BATCH).map(async (w) => {
        const m = ds.machines.find((x) => x.id === w.machineId);
        const tech = techById[w.assigneeTechId];
        progress.keys[w.id] = await jira.createIssue({
          projectKey, issueTypeId: progress.issueTypeId, summary: w.title,
          description: [`Machine: ${m.name} (${m.type}, ${m.criticality}) in ${m.location}.`, `Estimated repair: ${w.estHours}h. SLA due: ${new Date(w.dueAt).toISOString()}.`, 'Created by Dispatch demo data.'],
          assigneeAccountId: tech && tech.accountId ? tech.accountId : null,
        });
      }));
      const failed = settled.find((r) => r.status === 'rejected');
      if (failed) firstError = failed.reason;
      await store.saveSeedProgress(projectKey, progress); // what was created is never lost
    }
    if (firstError) throw firstError;

    const created = Object.keys(progress.keys).length;
    if (created < progress.total) {
      return { done: false, created, total: progress.total };
    }

    // Everything exists: switch the work orders to their real Jira keys and save the dataset.
    for (const w of ds.workOrders) {
      w.id = progress.keys[w.id];
      w.assignedAt = new Date(progress.now).toISOString();
    }
    await store.saveDataset(projectKey, ds);
    await store.saveScenarios(projectKey, newTree());
    await store.setActiveProject(projectKey);
    await store.clearSeedProgress(projectKey);
    progress = null;
    return { done: true, created, total: created, technicians: ds.technicians.length, mappedToUsers: ds.technicians.filter((t) => t.accountId).length };
  } finally {
    // Let the next call continue straight away (unless it finished and the progress is gone).
    if (progress) {
      progress.lockUntil = 0;
      await store.saveSeedProgress(projectKey, progress).catch(() => {});
    }
  }
}
const CRITICALITY = ['critical', 'high', 'normal'];

/**
 * Setup: edit technicians (certifications, home site, shift length, linked
 * Jira user), machines (criticality, site) and the SLA source. Validated here.
 */
export async function updateSetup(projectKey, { technicians, machines, settings }) {
  const ds = await requireDataset(projectKey);
  const sites = [...new Set(ds.machines.map((m) => m.location))];
  // Certifications are machine types, so the valid ones come from the machines in this dataset.
  const machineTypes = [...new Set(ds.machines.map((m) => m.type))];
  let assignable = null; // the site's people are read once, however many technicians change
  if (technicians) {
    for (const patch of technicians) {
      const t = ds.technicians.find((x) => x.id === patch.id);
      if (!t) throw new Error(`Unknown technician ${patch.id}`);
      if (patch.certs) {
        if (!patch.certs.length) throw new Error(`${t.name} needs at least one certification`);
        if (patch.certs.some((c) => !machineTypes.includes(c))) throw new Error('Unknown machine type');
        t.certs = patch.certs;
      }
      if (patch.location) { if (!sites.includes(patch.location)) throw new Error('Unknown site'); t.location = patch.location; }
      if (patch.shiftHours != null) {
        const h = Number(patch.shiftHours);
        if (!(h >= 2 && h <= 12)) throw new Error('Shift must be 2-12 hours');
        t.shiftHours = h;
      }
      if (patch.accountId !== undefined) {
        if (patch.accountId) {
          if (!assignable) assignable = await jira.getAssignableUsers(projectKey);
          const u = assignable.find((x) => x.accountId === patch.accountId);
          if (!u) throw new Error('That person cannot be assigned work in this space');
          t.accountId = u.accountId;
          t.name = u.displayName;
        } else t.accountId = null;
      }
    }
    // One Jira user can be linked to one technician only (checked after all changes, so swaps work).
    const owner = {};
    for (const t of ds.technicians) {
      if (!t.accountId) continue;
      if (owner[t.accountId]) throw new Error(`${t.name} and ${owner[t.accountId]} are linked to the same Jira user. Link each technician to a different person.`);
      owner[t.accountId] = t.name;
    }
  }
  if (machines) {
    for (const patch of machines) {
      const m = ds.machines.find((x) => x.id === patch.id);
      if (!m) throw new Error(`Unknown machine ${patch.id}`);
      if (patch.criticality) { if (!CRITICALITY.includes(patch.criticality)) throw new Error('Unknown criticality'); m.criticality = patch.criticality; }
      if (patch.location) { if (!sites.includes(patch.location)) throw new Error('Unknown site'); m.location = patch.location; }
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
export async function createScenario(projectKey, { parentId = 'root', label, rules, createdBy = 'user', timeZone }) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const parent = requireScenario(tree, parentId);
  const depth = pathTo(tree, parent.id).length; // depth of the new node
  if (depth > MAX_DEPTH) throw new Error(`Scenario trees go ${MAX_DEPTH} levels deep. Branch from a higher scenario.`);
  if (tree.nodes.filter((n) => n.parentId === parent.id).length >= MAX_CHILDREN) throw new Error(`"${parent.label}" already has ${MAX_CHILDREN} branches. Delete one first.`);
  if (!rules || !rules.length) throw new Error('A what-if needs at least one change.');
  rules.forEach((r) => validateRule(r, ds));
  // The time makes the id; if two branches are made in the same millisecond, add a counter so ids never repeat.
  let id = `s${Date.now().toString(36)}`;
  for (let n = 2; tree.nodes.some((x) => x.id === id); n++) id = `s${Date.now().toString(36)}-${n}`;
  const node = {
    id, parentId: parent.id,
    label: (label && String(label).slice(0, 60)) || rules.map((r) => describeRule(r, ds, timeZone)).join(' + '),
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

/** An execute that started less than this long ago is treated as still running. */
const EXECUTE_LOCK_MS = 2 * 60 * 1000;

/**
 * Write the chosen scenario's plan to Jira: create tickets for simulated breakdowns,
 * reassign moved work orders, and comment the reason on each. Then that scenario
 * becomes the new "Today".
 *
 * Safety rules:
 *  - Progress is saved after every batch, so a Jira failure or a function timeout
 *    in the middle still leaves an Undo record for everything already written.
 *  - Running it again is harmless: the plan is re-solved against the new owners, so
 *    when nothing needs to move we say so and change nothing (Undo stays available).
 *  - A second execute while one is running (or just started) is refused.
 */
export async function executeScenario(projectKey, scenarioRef, actorAccountId, opts = {}) {
  const goal = resolveGoal(opts && opts.goal); // refuse a bad goal before anything is read or written
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const running = tree.lastExecution;
  if (running && running.inProgress && Date.now() - Date.parse(running.at) < EXECUTE_LOCK_MS) {
    throw new Error('Another Dispatch plan is still being applied. Wait a minute, then check the result.');
  }
  const node = requireScenario(tree, scenarioRef);
  const rules = effectiveRules(tree, node.id);
  const plan = solve(ds, rules, Date.now(), { goal: goal.id });
  const evidence = evidenceOf(plan, goal);
  const todo = plan.jobs.filter((j) => j.moved || j.synthetic);

  if (!todo.length) {
    // Nothing to write in Jira. A what-if with people rules still becomes the new "Today".
    if (node.id !== tree.nodes[0].id) {
      const fresh = newTree();
      fresh.nodes[0].rules = rules.filter((r) => r.type !== 'machineDown');
      fresh.lastExecution = tree.lastExecution;
      await store.saveScenarios(projectKey, fresh);
    }
    return { scenario: node.label, metrics: plan.metrics, ...evidenceFields(evidence), results: [], nothingToChange: true, changed: 0, reassigned: 0, commentedOnly: 0, failed: 0 };
  }

  const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const issueTypeId = todo.some((j) => j.synthetic) ? await jira.getWorkOrderIssueTypeId(projectKey) : null;
  const header = `Dispatch re-plan "${node.label}"`;
  const results = [];
  const changes = []; // everything actually written to Jira, for Undo

  // The executed scenario becomes the new reality: keep its people rules, clear old branches.
  const fresh = newTree();
  fresh.nodes[0].rules = rules.filter((r) => r.type !== 'machineDown');
  const record = (inProgress) => {
    fresh.lastExecution = {
      at: startedAt, scenario: node.label, by: actorAccountId || null,
      goal: evidence.goal, goalLabel: evidence.goalLabel, optionsChecked: evidence.optionsChecked, certificate: evidence.certificate,
      lateBefore: plan.metrics.before.late, lateAfter: plan.metrics.after.late,
      changed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length,
      reassigned: results.filter((r) => r.ok && r.assigned).length, commentedOnly: results.filter((r) => r.ok && !r.assigned).length,
      undoable: changes.length > 0,
      inProgress,
      previousTodayRules: tree.lastExecution && tree.lastExecution.inProgress ? tree.lastExecution.previousTodayRules : tree.nodes[0].rules,
      changes: changes.slice(),
    };
    return fresh.lastExecution;
  };
  const startedAt = new Date().toISOString();
  // Mark "running" first so a retry (for example after a timeout) is refused instead of doubled.
  record(true);
  await store.saveScenarios(projectKey, fresh);

  // Technicians linked to a Jira user are really assigned in Jira. For the others (no linked
  // user) the ticket keeps its Jira assignee, gets a comment naming the planned technician and
  // the reason, and the plan is kept in Dispatch ("comment only").
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async (j) => {
      const to = techById[j.toTechId];
      const linked = !!(to && to.accountId);
      let key = j.id;
      let created = false;
      const commentLines = () => [`${header}: ${linked ? 'assigned to' : 'planned for'} ${to ? to.name : 'nobody (no eligible technician)'}${linked || !to ? '' : ' (not linked to a Jira user, so the assignee field is unchanged)'}.`, `Why: ${softReason(j.reason)}.`, evidenceLine(evidence)];
      try {
        if (j.synthetic) {
          key = await jira.createIssue({ projectKey, issueTypeId, summary: j.title, description: [`Machine: ${j.machineName} in ${j.location}.`, 'Created by Dispatch from a what-if scenario.'] });
          created = true;
          const m = ds.machines.find((x) => x.id === j.machineId);
          ds.workOrders.push({ id: key, title: j.title, machineId: j.machineId, criticality: 'critical', estHours: m.type === 'electrical' ? 2 : 3, dueAt: Date.parse(j.dueAt), status: 'open', assigneeTechId: null });
        }
        const wo = ds.workOrders.find((w) => w.id === key);
        const from = techById[j.fromTechId];
        // Who Jira shows as assignee right now: a plan recorded earlier did not change it.
        const jiraNow = wo && wo.plannedOnly ? wo.plannedOnly.jiraAccountId || null : from ? from.accountId || null : null;
        const commentOnly = !linked && !created;
        const change = { key, created, commentOnly, fromTechId: j.fromTechId || null, fromAccountId: created ? null : jiraNow, prevPlannedOnly: wo && wo.plannedOnly ? { ...wo.plannedOnly } : null };
        if (commentOnly) {
          // Nothing else is written in Jira, so a failed comment means this ticket did not change at all.
          await jira.addComment(key, commentLines());
        } else if (linked) {
          await jira.assignIssue(key, to.accountId);
        }
        if (wo) {
          wo.assigneeTechId = j.toTechId;
          wo.assignedAt = new Date().toISOString();
          if (commentOnly) wo.plannedOnly = { jiraAccountId: jiraNow }; else delete wo.plannedOnly;
        }
        changes.push(change);
        results.push({ key, to: to ? to.name : null, ok: true, created, assigned: linked, commentOnly });
        if (!commentOnly) {
          // The reassignment is done; a failed comment must not hide that.
          try { await jira.addComment(key, commentLines()); } catch (e) { results[results.length - 1].commentFailed = e.message; }
        }
      } catch (e) {
        // A ticket we created but could not finish still exists: keep it undoable.
        if (created) changes.push({ key, created: true, commentOnly: false, fromTechId: null, fromAccountId: null, prevPlannedOnly: null });
        results.push({ key, ok: false, error: e.message, created, assigned: false });
      }
    }));    record(true);
    await store.saveScenarios(projectKey, fresh).catch(() => {});
    await store.saveDataset(projectKey, ds).catch(() => {});
  }

  record(false);
  if (!changes.length && !results.some((r) => r.ok)) {
    // Nothing was written: leave the old Today and the old Undo record exactly as they were.
    tree.lastExecution = running || null;
    await store.saveScenarios(projectKey, tree);
    throw new Error(`No work order could be changed. ${results[0] ? results[0].error : 'Jira refused every update.'}`);
  }
  // Undo record first: it matters more than Dispatch's own copy of the data (Jira is re-read on the next load).
  await store.saveScenarios(projectKey, fresh);
  let warning = null;
  try { await store.saveDataset(projectKey, ds); } catch (e) { warning = 'Jira was updated, but Dispatch could not save its own copy of the data. Reload the Dispatch page.'; }
  const le = fresh.lastExecution;
  return { scenario: node.label, metrics: plan.metrics, ...evidenceFields(evidence), results, changed: le.changed, reassigned: le.reassigned, commentedOnly: le.commentedOnly, failed: le.failed, ...(warning ? { warning } : {}) };
}

/**
 * Undo the last Execute: give every changed work order back to its previous owner
 * (tickets the plan created are unassigned, not deleted) and comment on each.
 * If some tickets fail, they stay on the Undo list so Undo can be run again.
 */
export async function undoLastExecution(projectKey) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const last = tree.lastExecution;
  if (last && last.inProgress && Date.now() - Date.parse(last.at) < EXECUTE_LOCK_MS) throw new Error('A Dispatch plan is still being applied. Wait a minute, then undo.');
  if (!last || !last.undoable || !last.changes || !last.changes.length) throw new Error('Nothing to undo: no plan has been applied yet, or the last one was already undone.');
  const techById = Object.fromEntries(ds.technicians.map((t) => [t.id, t]));
  const results = [];
  await inBatches(last.changes, 8, async (c) => {
    try {
      const name = !c.created && c.fromTechId && techById[c.fromTechId] ? techById[c.fromTechId].name : 'unassigned';
      // A "comment only" change never touched the Jira assignee, so there is nothing to give back there.
      if (c.commentOnly) await jira.addComment(c.key, [`Dispatch undo of "${last.scenario}": the plan for this ticket is withdrawn, back to ${name}.`]);
      else await jira.assignIssue(c.key, c.created ? null : c.fromAccountId); // null = unassigned
      const wo = ds.workOrders.find((w) => w.id === c.key);
      if (wo) {
        wo.assigneeTechId = c.created ? null : c.fromTechId;
        if (c.prevPlannedOnly) wo.plannedOnly = c.prevPlannedOnly; else delete wo.plannedOnly;
      }
      results.push({ key: c.key, ok: true, commentOnly: !!c.commentOnly });
      if (!c.commentOnly) {
        try { await jira.addComment(c.key, [`Dispatch undo of "${last.scenario}": returned to ${name}.`]); } catch (e) { /* the reassignment is what matters */ }
      }
    } catch (e) {
      results.push({ key: c.key, ok: false, error: e.message });
    }
  });
  await store.saveDataset(projectKey, ds);
  const failedKeys = new Set(results.filter((r) => !r.ok).map((r) => r.key));
  if (failedKeys.size) {
    // Keep only the failures so the next Undo retries just those.
    tree.lastExecution = { ...last, changes: last.changes.filter((c) => failedKeys.has(c.key)), undoable: true, inProgress: false };
  } else {
    tree.nodes[0].rules = last.previousTodayRules || [];
    tree.lastExecution = { ...last, undoable: false, inProgress: false, undoneAt: new Date().toISOString() };
  }
  await store.saveScenarios(projectKey, tree);
  const okRows = results.filter((r) => r.ok);
  return { scenario: last.scenario, restored: okRows.length, reassignedBack: okRows.filter((r) => !r.commentOnly).length, planWithdrawn: okRows.filter((r) => r.commentOnly).length, failed: failedKeys.size, results };
}

// ---------------------------------------------------------------- name lookups (for the agent)

const normName = (s) => String(s == null ? '' : s).toLowerCase().replace(/[#.]/g, '').replace(/\s+/g, ' ').trim();

/** Number of single-letter edits between two short words. */
function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/**
 * Match free text to one of `items`. Tiers, first hit wins: exact id, exact name,
 * first word of the name, partial name, then a close spelling (a typo or two).
 * Returns { match } for one clear answer, { ambiguous: [names] } when several fit,
 * { match, fuzzy: true } for a typo fix, or {} when nothing fits.
 */
function resolveByName(items, text, wordsOf) {
  const q = normName(text);
  if (!q) return {};
  const tiers = [
    (it) => normName(it.id) === q,
    (it) => normName(it.name) === q,
    (it) => wordsOf(it).slice(0, 1).includes(q),
    (it) => normName(it.name).includes(q),
  ];
  for (const test of tiers) {
    const hits = items.filter(test);
    if (hits.length === 1) return { match: hits[0] };
    if (hits.length > 1) return { ambiguous: hits.map((h) => h.name) };
  }
  if (q.length < 3) return {};
  const allowed = Math.max(1, Math.floor(q.length / 4));
  const scored = items
    .map((it) => ({ it, d: Math.min(editDistance(q, normName(it.name)), ...wordsOf(it).map((w) => editDistance(q, w))) }))
    .filter((s) => s.d <= allowed)
    .sort((a, b) => a.d - b.d);
  if (!scored.length) return {};
  if (scored[1] && scored[1].d === scored[0].d) return { ambiguous: scored.filter((s) => s.d === scored[0].d).map((s) => s.it.name) };
  return { match: scored[0].it, fuzzy: true };
}

export const resolveTech = (ds, text) => resolveByName(ds.technicians, text, (t) => normName(t.name).split(' '));
export const resolveMachine = (ds, text) => resolveByName(ds.machines, text, (m) => [normName(m.name)]);

/** First clear match, or null (also null when several fit). */
export const findTech = (ds, text) => resolveTech(ds, text).match || null;
export const findMachine = (ds, text) => resolveMachine(ds, text).match || null;

/** Site names in this dataset (used to explain a bad location). */
export const sitesOf = (ds) => [...new Set(ds.machines.map((m) => m.location))];

/** Match a site by name; null when empty, unknown, or when the text fits several sites. */
export function normalizeLocation(ds, text) {
  const q = String(text == null ? '' : text).trim().toLowerCase();
  if (!q) return null;
  const all = sitesOf(ds);
  const exact = all.find((l) => l.toLowerCase() === q) || all.find((l) => l.toLowerCase().endsWith(` ${q}`));
  if (exact) return exact;
  const partial = all.filter((l) => l.toLowerCase().includes(q));
  return partial.length === 1 ? partial[0] : null;
}

/**
 * When a parent already has the maximum number of branches, drop the oldest leaf
 * branch an AI assistant created there, so a chat is never stuck with no way to
 * delete anything. Returns the dropped label, or null when nothing could be dropped.
 */
export async function makeRoomForAiScenario(projectKey, parentRef) {
  const tree = await getTree(projectKey);
  const parent = findScenario(tree, parentRef);
  if (!parent) return null;
  const kids = tree.nodes.filter((n) => n.parentId === parent.id);
  if (kids.length < MAX_CHILDREN) return null;
  const victim = kids
    .filter((n) => n.createdBy === 'rovo' && !tree.nodes.some((c) => c.parentId === n.id))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
  if (!victim) return null;
  tree.nodes = tree.nodes.filter((n) => n.id !== victim.id);
  await store.saveScenarios(projectKey, tree);
  return victim.label;
}

// ---------------------------------------------------------------- stress test (for the agent)

const STRESS_MAX_TOP = 5; // how many worst failures the compact answer lists
const THIN_COVERAGE = 2; // a skill held by this many available people or fewer is reported

/** Skills (machine types) that only a few available people can do, fewest people first. Names, not ids. */
function thinSkills(ds) {
  const byType = new Map();
  for (const m of ds.machines || []) byType.set(m.type, (byType.get(m.type) || 0) + 1);
  const out = [];
  for (const [skill, machines] of byType) {
    const people = (ds.technicians || []).filter((t) => t.available !== false && (t.certs || []).includes(skill)).map((t) => t.name);
    if (people.length <= THIN_COVERAGE) out.push({ skill, people, machines });
  }
  return out.sort((a, b) => a.people.length - b.people.length || b.machines - a.machines || (a.skill < b.skill ? -1 : 1));
}

/** The flags that matter most for a failure first: jobs nobody can do, then critical jobs still late. */
const topFlags = (flags) => {
  const rank = (f) => (/no eligible technician/.test(f) ? 0 : /is still late/.test(f) ? 1 : 2);
  return flags.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).slice(0, 2).map((x) => x.f);
};

/**
 * Stress test: "what if this one technician is out all day?" for every technician and
 * "what if this machine fails now?" for every machine, each on top of today's rules, each
 * answered by the real solver. Returns a compact answer (counts, the worst few, thin skills),
 * never one row per scenario. With addToTree, the worst danger cases (then watch cases) become
 * what-if branches under Today (createdBy 'stress'). The tree is never made to overflow: when
 * Today has no free branch the answer says so in tree.note.
 * Time: the demo company (78 scenarios) takes about 1 s, far below the 25 s Forge limit.
 */
export async function runStressTest(projectKey, { addToTree = false, top = 3 } = {}) {
  const ds = await requireDataset(projectKey);
  const tree = await getTree(projectKey);
  const todayRules = tree.nodes[0].rules || [];
  const limit = Math.min(STRESS_MAX_TOP, Math.max(1, Math.floor(Number(top)) || 3));
  const now = Date.now();
  const taken = new Set(todayRules.map((r) => JSON.stringify(r))); // that person is already out today
  const scenarios = listStressScenarios(ds).filter((s) => !taken.has(JSON.stringify(s.rules[0])));
  const results = scenarios.map((s) => ({ ...runStressScenario(ds, { ...s, rules: [...todayRules, ...s.rules] }, now), rules: s.rules }));
  const count = (v) => results.filter((r) => r.verdict === v).length;
  const bySeverity = (a, b) => b.severity - a.severity || (a.id < b.id ? -1 : 1);
  const worst = results.slice().sort(bySeverity).slice(0, limit).map((r) => ({
    label: r.label, kind: r.kind, verdict: r.verdict,
    criticalLateAfter: r.metrics.after.criticalLate, lateAfter: r.metrics.after.late, unassigned: r.metrics.after.unassigned,
    moved: r.movedCount, flags: topFlags(r.flags),
  }));
  const out = {
    scenarios: results.length,
    optionsChecked: results.reduce((sum, r) => sum + r.optionsChecked, 0),
    safe: count('safe'), watch: count('watch'), danger: count('danger'),
    worst,
    singlePointsOfFailure: thinSkills(ds),
    tree: { added: [] },
  };
  if (!addToTree) return out;

  const wanted = results.filter((r) => r.verdict !== 'safe').sort((a, b) => (a.verdict === b.verdict ? bySeverity(a, b) : a.verdict === 'danger' ? -1 : 1));
  if (!wanted.length) { out.tree.note = 'No failure is a danger or a watch case, so no what-if branch was added.'; return out; }
  const sameRule = (n, r) => JSON.stringify(n.rules) === JSON.stringify(r.rules);
  const fresh = wanted.filter((r) => !tree.nodes.some((n) => sameRule(n, r)));
  const room = MAX_CHILDREN - tree.nodes.filter((n) => n.parentId === tree.nodes[0].id).length;
  if (!fresh.length) { out.tree.note = 'The worst failures are already in the scenario tree, so nothing new was added.'; return out; }
  if (room <= 0) { out.tree.note = `Today already has ${MAX_CHILDREN} what-if branches, so none were added. Delete one on the Plan tab and ask again.`; return out; }
  for (const r of fresh.slice(0, Math.min(limit, room))) {
    try {
      const node = await createScenario(projectKey, { parentId: tree.nodes[0].id, label: r.label, rules: r.rules, createdBy: 'stress' });
      out.tree.added.push(node.label);
    } catch (e) { out.tree.note = `Could not add "${r.label}": ${String(e.message).slice(0, 160)}`; break; }
  }
  const wantedCount = Math.min(limit, fresh.length);
  if (!out.tree.note && out.tree.added.length < wantedCount) out.tree.note = `Only ${room} free branch(es) under Today, so ${out.tree.added.length} were added.`;
  return out;
}
export { requireDataset };
