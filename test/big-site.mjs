// Builds big test datasets by copying the demo site k times (used by the speed tests and the benchmark).
// Each copy has 6 people and 20 jobs. Ids and buildings are renamed per copy, so the copies
// are separate "sites"; anyone certified for a machine type may still take any job of that type.
import { buildDemoDataset } from './fixtures/seed-factory.js';

export const BIG_NOW = Date.parse('2026-12-21T06:00:00Z');

/**
 * @param {number} k number of copies of the demo site (k = 1 is the plain demo)
 * @param {number} now epoch ms the demo data is built around
 */
export function makeBigSite(k, now = BIG_NOW) {
  const out = { technicians: [], machines: [], workOrders: [], history: [] };
  for (let i = 0; i < k; i++) {
    const d = buildDemoDataset([], now);
    const p = (x) => (k === 1 ? x : `s${i}-${x}`);
    d.technicians.forEach((t) => out.technicians.push({ ...t, id: p(t.id), location: p(t.location) }));
    d.machines.forEach((m) => out.machines.push({ ...m, id: p(m.id), location: p(m.location) }));
    d.workOrders.forEach((w) => out.workOrders.push({ ...w, id: p(w.id), machineId: p(w.machineId), assigneeTechId: p(w.assigneeTechId) }));
    d.history.forEach((h) => out.history.push({ ...h, techId: p(h.techId), machineId: p(h.machineId) }));
  }
  return out;
}

/** Rules that put every `every`-th technician out for the day (offset 1 keeps it deterministic). */
export function someoneOutRules(ds, every = 20) {
  return ds.technicians.filter((_, i) => i % every === 1).map((t) => ({ type: 'techOut', techId: t.id }));
}
