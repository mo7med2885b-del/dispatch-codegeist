import { buildDemoDataset } from '../src/data/seed.js';
import { solve } from '../src/engine/solver.js';
const now = Date.now();
const ds = buildDemoDataset([], now);
ds.teamContext = { byTech: Object.fromEntries(ds.technicians.map(t => [t.id, { outsideHours: 3, teams: [] }])) };
const out = [{type:'techOut',techId:'T1'},{type:'techOut',techId:'T2'}];
for (const id of ['T3','T4','T5','T6']) {
  const d = new Date(now + 2*3600e3); d.setMinutes(d.getMinutes()<30?0:30,0,0);
  const t = Date.now(); const r = solve(ds, [...out, {type:'techAvailableFrom',techId:id,at:d.toISOString()}], now);
  console.log(id, Date.now()-t, 'ms', r.metrics.after.late);
}
