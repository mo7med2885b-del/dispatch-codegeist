/**
 * Client-side model: runs the same deterministic engine as the server, in the browser,
 * so every change re-plans instantly. The server stores rules and executes plans.
 */
import { solve, eligibility } from './engine/solver';
import { compareGoals } from './engine/decide';
import { describeRule, PERSON_RULES, applyRules } from './engine/rules';

export { describeRule, PERSON_RULES };

/** Rules from root down to this node. */
export function effectiveRules(nodes, id) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const path = [];
  let n = byId[id];
  while (n) { path.unshift(n); n = n.parentId ? byId[n.parentId] : null; }
  return path.flatMap((x) => x.rules);
}

export function depthOf(nodes, id) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  let d = 0;
  let n = byId[id];
  while (n && n.parentId) { d++; n = byId[n.parentId]; }
  return d;
}

/** Memoizing solver: same rules + same data + same "now" => reuse the result. */
export function makeSolver(dataset, now, goal) {
  const cache = new Map();
  return (rules) => {
    const key = JSON.stringify(rules);
    if (!cache.has(key)) cache.set(key, solve(dataset, rules, now, goal ? { goal } : {}));
    return cache.get(key);
  };
}

/**
 * Memoizing comparer: the four goals solved in one shared search, cached per rule set (same data, same
 * 
ow), so switching between the choices on the Plan tab is instant. ms is the real time of the
 * first solve in this browser (measured with performance.now()).
 */
export function makeComparer(dataset, now) {
  const cache = new Map();
  return (rules) => {
    const key = JSON.stringify(rules);
    if (!cache.has(key)) {
      const t0 = performance.now();
      const comparison = compareGoals(dataset, rules, now);
      cache.set(key, { key, comparison, ms: performance.now() - t0 });
    }
    return cache.get(key);
  };
}

/** Plain words for each goal. The engine's own label and one-line text are kept as they are. */
export const GOAL_WORDS = {
  balanced: 'Best overall',
  'fewest-changes': 'Fewest changes',
  'least-overtime': 'Least overtime',
  'best-match': 'Best match to experience',
};
export const goalWord = (id) => GOAL_WORDS[id] || id;

/**
 * How many technicians could legally take a job under these rules (available, certified, allowed on site).
 * Returns a function job -> number, using the engine's own eligibility check.
 */
export function makeEligibleCounter(dataset, rules, now) {
  const { techs } = applyRules(dataset, rules, now);
  return (job) => techs.filter((t) => eligibility({ machineType: job.machineType, location: job.location }, t).ok).length;
}

/**
 * What the engine says about its own check of a plan, in one place (used by the strip, the hero and the dialog).
 * kind: 'verified' | 'repair' | 'toobig' | 'off' | 'none'
 */
export function certificateOf(stats) {
  const c = stats && stats.certificate;
  if (c && c.verified) return { kind: 'verified', checks: c.checked };
  if (c) return { kind: 'none', checks: c.checked };
  const why = stats && stats.certificateSkipped;
  if (why === 'repair mode') return { kind: 'repair' };
  if (why === 'site too big') return { kind: 'toobig' };
  return { kind: why ? 'off' : 'none' };
}

/** Summarize one person's rules into a simple editable form. */
export function personSettings(rules, techId, locations) {
  const mine = rules.filter((r) => r.techId === techId);
  const from = mine.find((r) => r.type === 'techAvailableFrom');
  const until = mine.find((r) => r.type === 'techLeavesAt');
  const max = mine.find((r) => r.type === 'techMaxJobs');
  const avoid = mine.filter((r) => r.type === 'techAvoidLocation').map((r) => r.location);
  return {
    status: mine.some((r) => r.type === 'techOut') ? 'out' : from || until ? 'partial' : 'in',
    from: from ? from.at : null,
    until: until ? until.at : null,
    allowed: locations.filter((l) => !avoid.includes(l)),
    maxJobs: max ? max.max : null,
  };
}

/** Turn the editable form back into engine rules for one person. */
export function settingsToRules(techId, s, locations) {
  const rules = [];
  if (s.status === 'out') return [{ type: 'techOut', techId }];
  if (s.status === 'partial') {
    if (s.from) rules.push({ type: 'techAvailableFrom', techId, at: s.from });
    if (s.until) rules.push({ type: 'techLeavesAt', techId, at: s.until });
  }
  for (const l of locations) if (!s.allowed.includes(l)) rules.push({ type: 'techAvoidLocation', techId, location: l });
  if (s.maxJobs != null && s.maxJobs !== '') rules.push({ type: 'techMaxJobs', techId, max: Number(s.maxJobs) });
  return rules;
}

/** Replace one person's rules inside a rule list. */
export function replacePersonRules(rules, techId, newRules) {
  return [...rules.filter((r) => !(PERSON_RULES.includes(r.type) && r.techId === techId)), ...newRules];
}

/** Short status chips for a technician card. */
export function personChips(rules, techId, fmt) {
  const chips = [];
  for (const r of rules.filter((x) => x.techId === techId)) {
    if (r.type === 'techOut') chips.push({ kind: 'out', text: 'Out today' });
    if (r.type === 'techAvailableFrom') chips.push({ kind: 'partial', text: `From ${fmt(r.at)}` });
    if (r.type === 'techLeavesAt') chips.push({ kind: 'partial', text: `Until ${fmt(r.at)}` });
    if (r.type === 'techAvoidLocation') chips.push({ kind: 'limit', text: `No ${r.location}` });
    if (r.type === 'techMaxJobs') chips.push({ kind: 'limit', text: `Max ${r.max} jobs` });
  }
  return chips;
}
