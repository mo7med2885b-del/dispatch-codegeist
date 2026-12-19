// Local check of the deterministic engine (run: node test/engine.test.mjs)
import { buildDemoDataset } from './fixtures/seed-factory.js';
import { solve } from '../src/engine/solver.js';
import assert from 'node:assert';
const now = Date.parse('2026-11-23T06:00:00Z');
const ds = buildDemoDataset([], now);
const base = solve(ds, [], now);
console.log('no change   :', JSON.stringify(base.metrics));
const r = solve(ds, [{ type: 'techOut', techId: 'T2' }], now);
console.log('James out    :', JSON.stringify(r.metrics));
const r2 = solve(ds, [{ type: 'techOut', techId: 'T2' }, { type: 'machineDown', machineId: 'M3' }], now);
console.log('+Comp#2 down:', JSON.stringify(r2.metrics));
console.log('moves sample:'); r.moves.slice(0, 4).forEach(m => console.log(' ', m.id, m.machineName, m.fromTechId, '->', m.toTechId, '|', m.reason));
console.log('flags:', r.flags);
// determinism + hard rules
assert.deepStrictEqual(solve(ds, [{ type: 'techOut', techId: 'T2' }], now), r, 'not deterministic');
const techs = Object.fromEntries(ds.technicians.map(t => [t.id, t]));
for (const j of r.jobs) if (j.toTechId) { assert.notStrictEqual(j.toTechId, 'T2'); assert(techs[j.toTechId].certs.includes(j.machineType), 'cert broken'); }
console.log('OK: deterministic, hard rules respected');
// partial day: Emma (T1) arrives 3h late and James (T2) leaves after 2h
const r3 = solve(ds, [{ type: 'techAvailableFrom', techId: 'T1', at: new Date(now + 3 * 3600e3).toISOString() }, { type: 'techLeavesAt', techId: 'T2', at: new Date(now + 2 * 3600e3).toISOString() }], now);
console.log('partial day :', JSON.stringify(r3.metrics));
for (const j of r3.jobs) {
  if (j.toTechId === 'T1') assert(Date.parse(j.start) >= now + 3 * 3600e3, 'started before arrival');
  if (j.toTechId === 'T2' && !j.late) assert(Date.parse(j.finish) <= now + 2 * 3600e3 + 1, 'finished after leaving');
}
console.log('OK: partial-day rules respected');
