/**
 * Small helpers shared by the what-if tree, the proof strip and the Compare table.
 * A "node" here is a scenario with `metrics`, `flags`, `ruleLabels`, `depth` (see App.js `enriched`).
 */

/** Lower is better: critical late first, then late, then uncovered, then jobs moved. */
export const scoreOf = (n) => n.metrics.after.criticalLate * 1e6 + n.metrics.after.late * 1e3 + n.metrics.after.unassigned * 10 + n.metrics.after.moved;

/** The best what-if branch (never the root "Today"). It is only marked when there are at least two what-ifs to choose from. */
export function bestNode(nodes) {
  if (!nodes || nodes.length < 3) return null;
  return nodes.slice(1).reduce((b, n) => (!b || scoreOf(n) < scoreOf(b) ? n : b), null);
}

/** good = every job on time after the plan, bad = a critical job is still late, warn = anything else. */
export function verdictOf(n) {
  const a = n.metrics.after;
  if (a.criticalLate > 0) return 'bad';
  if (a.late > 0 || a.unassigned > 0) return 'warn';
  return 'good';
}

/** Short words for a verdict, used in captions, tooltips and screen reader labels. */
export function verdictText(n) {
  const a = n.metrics.after;
  const v = verdictOf(n);
  if (v === 'good') return 'All jobs on time';
  if (v === 'bad') return `${a.criticalLate} critical job${a.criticalLate === 1 ? '' : 's'} still late`;
  const parts = [];
  if (a.late) parts.push(`${a.late} late`);
  if (a.unassigned) parts.push(`${a.unassigned} uncovered`);
  return parts.join(', ');
}

/** Ids from the root down to `id`. */
export function pathIds(nodes, id) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const out = [];
  let n = byId[id];
  while (n) { out.unshift(n.id); n = n.parentId ? byId[n.parentId] : null; }
  return out;
}

/** True when the visitor asked the system for less motion. */
export function prefersReducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Who made a node: 'rovo' (AI), 'stress' (stress test) or anyone else (you). */
export const isAi = (n) => n.createdBy === 'rovo';
export const isStress = (n) => n.createdBy === 'stress';
