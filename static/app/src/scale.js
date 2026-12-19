/**
 * Scale benchmark helper: builds k renamed copies of the loaded company.
 * Copy 0 keeps the real ids (so today's rules still apply to it); every other copy gets
 * prefixed ids and building names, so the copies are separate sites. Anyone certified for a
 * machine type may still take any job of that type. This is generated data, not real data.
 */
export function makeCopies(ds, k) {
  const out = { technicians: [], machines: [], workOrders: [], history: [] };
  for (let i = 0; i < k; i++) {
    const p = (x) => (x == null || i === 0 ? x : `c${i}-${x}`);
    const site = (x) => (x == null || i === 0 ? x : `${x} (copy ${i + 1})`);
    for (const t of ds.technicians) out.technicians.push({ ...t, id: p(t.id), location: site(t.location), accountId: i === 0 ? t.accountId : null });
    for (const m of ds.machines) out.machines.push({ ...m, id: p(m.id), location: site(m.location) });
    for (const w of ds.workOrders) out.workOrders.push({ ...w, id: p(w.id), machineId: p(w.machineId), assigneeTechId: p(w.assigneeTechId) });
    for (const h of ds.history || []) out.history.push({ ...h, techId: p(h.techId), machineId: p(h.machineId) });
  }
  return out;
}
