/**
 * Rovo actions. The same actions are exposed to outside AI assistants through
 * the Atlassian MCP server (rovo:mcp module in manifest.yml).
 *
 * The AI turns plain language into these inputs; the deterministic engine does
 * the deciding. Every action returns a small JSON object:
 *   { ok: true,  summary: "one plain sentence", ...details }
 *   { ok: false, error:   "what went wrong and what to do next" }
 * No action ever throws or returns a stack trace.
 */
import * as service from './service.js';
import * as store from './data/store.js';
import * as jira from './data/jira.js';

const NO_DATA = 'Dispatch has no data yet. Open Dispatch in a service space (Queues > Dispatch) and load the demo data first, then ask again.';

const clean = (v) => (v == null ? '' : String(v).trim());

/**
 * Which service space to work on: the one named in the call, then the one the
 * agent runs in, then the space where Dispatch data was loaded. Only a space that
 * really has Dispatch data is returned.
 */
async function projectFor(payload) {
  const explicit = clean(payload.space);
  const ctx = payload.context || {};
  const fromContext = clean(ctx.jira && ctx.jira.projectKey);
  const active = clean(await store.getActiveProject());
  if (explicit) {
    for (const key of [explicit, explicit.toUpperCase()]) if (await store.getDataset(key)) return key;
    throw new Error(`No Dispatch data in space "${explicit}".${active ? ` Dispatch data is loaded in "${active}".` : ` ${NO_DATA}`}`);
  }
  for (const key of [fromContext, active]) if (key && (await store.getDataset(key))) return key;
  throw new Error(NO_DATA);
}

/** Split "a, b; c and d" into items. Accepts an array too. */
const list = (s) => (Array.isArray(s) ? s : String(s == null ? '' : s).split(/[,;\n]| and /i)).map((x) => clean(x)).filter(Boolean);

/** Offset (ms) of a timezone at a given instant. */
function tzOffset(timeZone, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(at)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - at;
}

/**
 * Parse a time said in plain words into an ISO instant, today, in the user's timezone.
 * Accepts "11:00", "11am", "2:30 pm", "11.30", "1130", "noon", "midnight", "now",
 * "+2h", "in 90 minutes". Returns null for anything else.
 */
export function parseTime(text, timeZone, now = Date.now()) {
  let s = clean(text).toLowerCase().replace(/\b([ap])\.m\.?/g, '$1m').replace(/^(?:at|by|from|until|till|around|about)\s+/, '').trim();
  if (s === 'now') return new Date(now).toISOString();
  // Relative: "+2h", "+ 30 min", "in 1.5 hours"
  const rel = s.match(/^(?:\+|in\s+)\s*(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)$/);
  if (rel) {
    const amount = Number(rel[1].replace(',', '.'));
    const ms = amount * (rel[2].startsWith('h') ? 3600e3 : 60e3);
    return ms > 72 * 3600e3 ? null : new Date(now + ms).toISOString();
  }
  let h;
  let min = 0;
  if (s === 'noon' || s === 'midday') h = 12;
  else if (s === 'midnight') h = 24; // end of today
  else {
    // "11:00", "11.30", "11h30", "1130", "11", "11am", "2:30 pm"
    const m = s.match(/^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?$/) || s.match(/^(\d{1,2})(\d{2})\s*(am|pm)?$/) || s.match(/^(\d{1,2})h\s*()(am|pm)?$/);
    if (!m) return null;
    h = Number(m[1]);
    min = Number(m[2] || 0);
    if (m[3]) {
      if (h < 1 || h > 12) return null;
      if (m[3] === 'pm' && h < 12) h += 12;
      if (m[3] === 'am' && h === 12) h = 0;
    }
  }
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  let tz = timeZone || 'UTC';
  try { tzOffset(tz, now); } catch (e) { tz = 'UTC'; } // unknown timezone name: read the time as UTC
  const local = new Date(now + tzOffset(tz, now)); // wall clock in tz, read with UTC getters
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, min);
  return new Date(guess - tzOffset(tz, guess)).toISOString();
}

/** "Emma: 11:00", "Emma at 11:00", "Emma 11:00", "Emma - noon" -> { who, when }. */
export function splitNameAndValue(pair) {
  const sep = pair.match(/^(.+?[^\d\s:])\s*(?::|=|@|\bat\b|\bfrom\b|\buntil\b|\btill\b|\bby\b|\s-\s)\s*(.+)$/i);
  if (sep) return { who: sep[1].trim(), when: sep[2].trim() };
  const loose = pair.match(/^(.*?[a-z])\s+(\d.*|noon|midnight|now|\+.*|in\s.*)$/i);
  return loose ? { who: loose[1].trim(), when: loose[2].trim() } : { who: pair.trim(), when: '' };
}

/**
 * Turn the agent's plain-text inputs into validated engine rules.
 * Returns { rules, problems, notes }: problems are things we could not understand
 * (nothing is simulated until they are fixed), notes are guesses we made (typos).
 */
export function parseRules(ds, payload, timeZone) {
  const rules = [];
  const problems = [];
  const notes = [];
  const techNames = ds.technicians.map((t) => t.name).join(', ');
  const machineNames = ds.machines.map((m) => m.name).join(', ');

  const tech = (text) => {
    const r = service.resolveTech(ds, text);
    if (r.match) { if (r.fuzzy) notes.push(`read "${text}" as ${r.match.name}`); return r.match; }
    if (!clean(text)) problems.push(`a technician name is missing (technicians: ${techNames})`);
    else if (r.ambiguous) problems.push(`"${text}" fits several technicians: ${r.ambiguous.join(', ')}. Use the full name`);
    else problems.push(`technician "${text}" not found (technicians: ${techNames})`);
    return null;
  };
  const machine = (text) => {
    const r = service.resolveMachine(ds, text);
    if (r.match) { if (r.fuzzy) notes.push(`read "${text}" as ${r.match.name}`); return r.match; }
    if (r.ambiguous) problems.push(`"${text}" fits several machines: ${r.ambiguous.join(', ')}. Use the full name`);
    else problems.push(`machine "${text}" not found (machines: ${machineNames})`);
    return null;
  };

  // "Emma: 11:00" (arrives) / "James: 14:00" (leaves)
  for (const [field, type, verb] of [['arrivals', 'techAvailableFrom', 'arrival'], ['departures', 'techLeavesAt', 'departure']]) {
    for (const pair of list(payload[field])) {
      const { who, when } = splitNameAndValue(pair);
      const t = tech(who);
      const at = parseTime(when, timeZone);
      if (t && !at) problems.push(`${verb} time "${when || pair}" for ${t.name} is not a time I understand. Use 11:00, 2pm, noon or +2h`);
      if (t && at) rules.push({ type, techId: t.id, at });
    }
  }
  for (const name of list(payload.techniciansOut)) {
    const t = tech(name);
    if (t) rules.push({ type: 'techOut', techId: t.id });
  }
  for (const name of list(payload.machinesDown)) {
    const m = machine(name);
    if (m) rules.push({ type: 'machineDown', machineId: m.id });
  }
  // "Emma: Cold Store"
  for (const pair of list(payload.avoidLocations)) {
    const { who, when: where } = splitNameAndValue(pair);
    const t = tech(who);
    if (!t) continue;
    const loc = service.normalizeLocation(ds, where);
    if (loc) rules.push({ type: 'techAvoidLocation', techId: t.id, location: loc });
    else problems.push(`site "${where}" for ${t.name} not found (sites: ${service.sitesOf(ds).join(', ')})`);
  }
  // "Liam: 3"
  for (const pair of list(payload.maxJobs)) {
    const { who, when: n } = splitNameAndValue(pair);
    const t = tech(who);
    if (!t) continue;
    const max = /^\d+$/.test(n.replace(/\s*jobs?$/i, '')) ? parseInt(n, 10) : NaN;
    if (Number.isInteger(max) && max <= 50) rules.push({ type: 'techMaxJobs', techId: t.id, max });
    else problems.push(`job cap "${n || pair}" for ${t.name} must be a whole number from 0 to 50`);
  }
  // The same change said twice counts once.
  const seen = new Set();
  return { rules: rules.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; }), problems, notes };
}

/** Short plain-text outcome of a plan, for MCP clients that only show text. */
const planLine = (m) => `late jobs ${m.before.late} -> ${m.after.late} (critical late ${m.before.criticalLate} -> ${m.after.criticalLate}), ${m.after.moved} job(s) moved`;

const compactPlan = (plan, ds) => {
  const name = (id) => { const t = id && ds.technicians.find((x) => x.id === id); return t ? t.name : null; };
  return {
    scenario: plan.scenario,
    metrics: plan.metrics,
    moves: plan.moves.map((m) => ({ workOrder: m.id, machine: m.machineName, from: name(m.fromTechId), to: name(m.toTechId), reason: m.reason, late: m.late, simulatedNewJob: m.synthetic })),
    flags: plan.flags,
    workload: plan.techLoads,
  };
};

/** What the engine did for this plan, in three numbers: the goal, the options checked, and whether the check passed. */
const evidenceOf = (plan, goal) => {
  const e = service.evidenceOf(plan, goal);
  return { optionsChecked: e.optionsChecked, verified: e.certificate, goal: e.goal };
};

/** The goals side by side in plain numbers, so the agent can offer 2 to 4 choices. */
const choicesOf = (comparison) => comparison.options.map((o) => ({
  goal: o.goal,
  label: o.label,
  short: o.short,
  late: o.headline.late,
  criticalLate: o.headline.criticalLate,
  moved: o.headline.moved,
  overtimeHours: o.headline.overtimeHours,
  sameAsOther: o.sameAsOther, // the goal whose plan is exactly the same, or null
  recommended: o.goal === comparison.recommended,
}));

/** Every failure becomes one readable sentence. Raw programming errors are logged, not shown. */
const fail = (e) => {
  const msg = e && e.message ? String(e.message) : String(e);
  if (e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError || e instanceof RangeError) {
    console.error('Dispatch action error:', e && e.stack ? e.stack : msg);
    return { ok: false, error: 'Dispatch hit an unexpected problem. Try again; if it keeps happening, reload the Dispatch page and check the app logs.' };
  }
  return { ok: false, error: msg.slice(0, 600) };
};

/** GET: technicians, machines, scenarios and today's numbers. */
export async function overview(payload = {}) {
  try {
    const projectKey = await projectFor(payload || {});
    const state = await service.getState(projectKey, { solveNodes: true });
    if (!state.ready) return { ok: false, error: NO_DATA };
    const today = state.nodes[0];
    return {
      ok: true,
      summary: `Space ${projectKey}: ${state.technicians.length} technicians, ${state.machines.length} machines, ${state.openWorkOrders} open work orders${today ? `, ${today.metrics.before.late} late today` : ''}, ${state.nodes.length - 1} what-if scenario(s).`,
      space: projectKey,
      technicians: state.technicians.map((t) => {
        const tc = (state.teamContext && state.teamContext.byTech && state.teamContext.byTech[t.id]) || null;
        return {
          id: t.id, name: t.name, certifiedFor: t.certs, homeSite: t.location,
          // Teamwork Graph context
          teams: tc ? tc.teams : [],
          openWorkInOtherSpaces: tc ? tc.outsideOpenItems : null,
        };
      }),
      teamworkGraph: state.teamContext ? { connected: !!state.teamContext.ok, fetchedAt: state.teamContext.fetchedAt, note: state.teamContext.error || null } : null,
      machines: state.machines.map((m) => ({ id: m.id, name: m.name, type: m.type, criticality: m.criticality, site: m.location })),
      scenarios: state.nodes.map((n) => ({ id: n.id, label: n.label, parent: n.parentId, changes: n.ruleLabels, lateBefore: n.metrics.before.late, lateAfter: n.metrics.after.late, jobsMoved: n.metrics.after.moved })),
      openWorkOrders: state.openWorkOrders,
      // The goals a plan can be made for. Pass one as `goal` to Simulate or Execute; without it the default is used.
      goals: service.listGoals(),
      defaultGoal: service.DEFAULT_GOAL,
      lastExecution: state.lastExecution,
    };
  } catch (e) { return fail(e); }
}

/** CREATE: add a what-if branch and return the engine's plan for it. */
export async function simulate(payload = {}) {
  try {
    payload = payload || {};
    const projectKey = await projectFor(payload);
    const ds = await service.requireDataset(projectKey);
    service.resolveGoal(payload.goal); // a bad goal is refused before a scenario is created
    const asked = ['techniciansOut', 'arrivals', 'departures', 'machinesDown', 'avoidLocations', 'maxJobs'].some((f) => list(payload[f]).length);
    if (!asked) {
      return { ok: false, error: `Give at least one change: techniciansOut, arrivals, departures, machinesDown, avoidLocations or maxJobs. Technicians: ${ds.technicians.map((t) => t.name).join(', ')}. Machines: ${ds.machines.map((m) => m.name).join(', ')}.` };
    }
    let timeZone = 'UTC';
    const notes = [];
    if (payload.arrivals || payload.departures) {
      try { timeZone = (await jira.getMyself()).timeZone || 'UTC'; } catch (e) { notes.push('could not read your timezone from Jira, so times are read as UTC'); }
    }
    const parsed = parseRules(ds, payload, timeZone);
    if (parsed.problems.length) return { ok: false, error: `I could not use: ${parsed.problems.join('; ')}.` };
    if (!parsed.rules.length) return { ok: false, error: 'Nothing to simulate: the changes were empty.' };
    const parent = clean(payload.parentScenario) || 'root';
    const dropped = await service.makeRoomForAiScenario(projectKey, parent);
    if (dropped) notes.push(`removed the oldest assistant what-if "${dropped}" to make room`);
    const node = await service.createScenario(projectKey, { parentId: parent, label: clean(payload.label) || undefined, rules: parsed.rules, timeZone, createdBy: 'rovo' });
    // One engine call: the plan for the chosen goal and all goals side by side.
    const { goal, plan, comparison } = await service.compareScenario(projectKey, node.id, { timeZone, goal: payload.goal });
    notes.push(...parsed.notes);
    const evidence = evidenceOf(plan, goal);
    return {
      ok: true,
      summary: `"${node.label}": ${planLine(plan.metrics)} (goal: ${goal.label}; ${num(evidence.optionsChecked)} options checked).${notes.length ? ` Note: ${notes.join('; ')}.` : ''}`,
      createdScenarioId: node.id,
      ...compactPlan(plan, ds),
      evidence,
      choices: choicesOf(comparison),
    };
  } catch (e) { return fail(e); }
}

/** GET: why a work order goes to a person, plus the next-best options. */
export async function explain(payload = {}) {
  try {
    payload = payload || {};
    const projectKey = await projectFor(payload);
    const ds = await service.requireDataset(projectKey);
    const ask = clean(payload.workOrder);
    if (!ask) return { ok: false, error: 'Tell me which work order to explain: a key like FAC-12 or a machine name. Call the overview to see them.' };
    const goal = service.resolveGoal(payload.goal);
    const plan = await service.runScenario(projectKey, payload.scenario, { goal: goal.id });
    const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
    let hits = plan.jobs.filter((j) => same(j.id, ask));
    if (!hits.length && /^\d+$/.test(ask)) hits = plan.jobs.filter((j) => String(j.id).toLowerCase().endsWith(`-${ask}`));
    if (!hits.length) {
      const r = service.resolveMachine(ds, ask);
      if (r.ambiguous) return { ok: false, error: `"${ask}" fits several machines: ${r.ambiguous.join(', ')}. Use the full name or a work order key.` };
      if (r.match) hits = plan.jobs.filter((j) => j.machineId === r.match.id);
    }
    if (!hits.length) return { ok: false, error: `Work order "${ask}" not found in "${plan.scenario.label}". Open work orders: ${plan.jobs.slice(0, 15).map((j) => `${j.id} (${j.machineName})`).join(', ')}.` };
    if (hits.length > 1) return { ok: false, error: `Several work orders match "${ask}": ${hits.map((j) => j.id).join(', ')}. Name one of them.` };
    const job = hits[0];
    const name = (id) => { const t = id && ds.technicians.find((x) => x.id === id); return t ? t.name : null; };
    // The runner-up: the next-best eligible technician and what choosing them instead would cost.
    const alt = job.toTechId && job.alternatives && job.alternatives[0] ? job.alternatives[0] : null;
    const runnerUp = alt ? { name: alt.name, extraCost: alt.extraCost, jobWouldBeLate: !!alt.late, finish: alt.finish } : null;
    const evidence = evidenceOf(plan, goal);
    const runnerUpText = !job.toTechId ? '' : !alt
      ? ' Nobody else is eligible for this job.'
      : ` Runner-up: ${alt.name}${alt.extraCost > 0 ? `, which would make the whole plan about ${num(alt.extraCost)} cost points worse` : ', at the same plan cost'}${alt.late ? ' (the job would finish late)' : ''}.`;
    return {
      ok: true,
      summary: `${job.id} (${job.machineName}) ${job.toTechId ? `goes to ${name(job.toTechId)}` : 'has no eligible technician'}: ${job.reason}.${runnerUpText} ${num(evidence.optionsChecked)} options checked for this scenario (goal: ${goal.label}).`,
      scenario: plan.scenario,
      workOrder: { ...job, from: name(job.fromTechId), to: name(job.toTechId) },
      runnerUp,
      evidence,
    };
  } catch (e) { return fail(e); }
}

/** UPDATE: write the chosen scenario's plan to Jira (Rovo asks the user to confirm first). */
export async function execute(payload = {}) {
  try {
    payload = payload || {};
    const projectKey = await projectFor(payload);
    const ref = clean(payload.scenario);
    if (!ref) return { ok: false, error: `Say which scenario to execute (use "Today" to apply the current plan). Available: ${await service.listScenarioNames(projectKey)}.` };
    const ctx = payload.context || {};
    const res = await service.executeScenario(projectKey, ref, ctx.accountId, { goal: payload.goal });
    // The evidence in one short sentence (the same numbers go on every ticket comment).
    const proof = `Goal: ${res.goalLabel}; ${num(res.optionsChecked)} options checked${res.certificate ? ', verified: no single move or swap makes it better' : ''}.`;
    if (res.nothingToChange) {
      return { ok: true, summary: `Nothing to change: every work order in "${res.scenario}" is already with its planned technician. ${proof}`, ...res };
    }
    const bad = res.results.filter((r) => !r.ok);
    // Technicians without a linked Jira user cannot be set as assignee: their tickets get a comment only.
    const split = res.commentedOnly ? ` (${res.reassigned} reassigned in Jira, ${res.commentedOnly} commented only because the planned technician has no linked Jira user)` : '';
    return {
      ok: true,
      summary: `Applied "${res.scenario}": ${res.changed} work order(s) updated in Jira${split}, late jobs ${res.metrics.before.late} -> ${res.metrics.after.late}. ${proof}${bad.length ? ` ${bad.length} could not be updated (${bad[0].error}). Undo still restores everything that changed.` : ' Undo is available.'}`,
      partial: bad.length > 0,
      ...res,
    };
  } catch (e) { return fail(e); }
}

/** UPDATE: undo the last executed plan (Rovo asks the user to confirm first). */
export async function undo(payload = {}) {
  try {
    const projectKey = await projectFor(payload || {});
    const res = await service.undoLastExecution(projectKey);
    const bad = res.results.filter((r) => !r.ok);
    const split = res.planWithdrawn ? ` (${res.reassignedBack} reassigned back in Jira, ${res.planWithdrawn} comment-only plans withdrawn)` : '';
    return {
      ok: true,
      summary: `Undid "${res.scenario}": ${res.restored} work order(s) returned to their previous owner${split}.${bad.length ? ` ${bad.length} could not be restored (${bad[0].error}). Run undo again to retry them.` : ''}`,
      partial: bad.length > 0,
      ...res,
    };
  } catch (e) { return fail(e); }
}

const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const bool = (v) => {
  if (v == null || v === '') return false;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(s)) return true;
  if (['false', 'no', 'n', '0'].includes(s)) return false;
  throw new Error('addToTree must be true or false.');
};

/** CREATE: stress test every single failure; with addToTree it also adds the worst ones as what-if branches. */
export async function stressTest(payload = {}) {
  try {
    if (payload != null && (typeof payload !== 'object' || Array.isArray(payload))) {
      return { ok: false, error: 'The stress test takes an optional space and an optional addToTree (true or false).' };
    }
    payload = payload || {};
    const addToTree = bool(payload.addToTree);
    const projectKey = await projectFor(payload);
    const r = await service.runStressTest(projectKey, { addToTree, top: 3 });
    const w = r.worst[0];
    const thin = r.singlePointsOfFailure[0];
    const worstText = w && w.verdict === 'danger'
      ? ` Worst: "${w.label}" leaves ${w.criticalLateAfter} critical job(s) late (${w.lateAfter} late in total, ${w.unassigned} with nobody to do them).`
      : ' No single failure leaves a critical job late or a job without a technician.';
    const thinText = thin ? ` Only ${thin.people.length} ${thin.people.length === 1 ? 'person is' : 'people are'} certified for ${thin.skill} work${thin.people.length ? ` (${thin.people.join(', ')})` : ''}.` : '';
    const treeText = r.tree.added.length ? ` Added to the scenario tree: ${r.tree.added.join('; ')}.` : '';
    const noteText = r.tree.note ? ` ${r.tree.note}` : '';
    return {
      ok: true,
      summary: `${r.scenarios} failures simulated, ${num(r.optionsChecked)} options checked: ${r.danger} danger, ${r.watch} watch, ${r.safe} safe.${worstText}${thinText}${treeText}${noteText}`,
      space: projectKey,
      ...r,
    };
  } catch (e) { return fail(e); }
}