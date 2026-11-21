// Local check of the deterministic engine (run: node test/engine.test.mjs)
import { buildDemoDataset } from '../src/data/seed.js';
import { solve } from '../src/engine/solver.js';
import assert from 'node:assert';
const now = Date.parse('2026-11-23T06:00:00Z');
const ds = buildDemoDataset([], now);
const base = solve(ds, [], now);
console.log('no change   :', JSON.stringify(base.metrics));
const r = solve(ds, [{ type: 'techOut', techId: 'T2' }], now);
console.log('Omar out    :', JSON.stringify(r.metrics));
const r2 = solve(ds, [{ type: 'techOut', techId: 'T2' }, { type: 'machineDown', machineId: 'M3' }], now);
console.log('+Comp#2 down:', JSON.stringify(r2.metrics));
console.log('moves sample:'); r.moves.slice(0, 4).forEach(m => console.log(' ', m.id, m.machineName, m.fromTechId, '->', m.toTechId, '|', m.reason));
console.log('flags:', r.flags);
// determinism + hard rules
assert.deepStrictEqual(solve(ds, [{ type: 'techOut', techId: 'T2' }], now), r, 'not deterministic');
const techs = Object.fromEntries(ds.technicians.map(t => [t.id, t]));
for (const j of r.jobs) if (j.toTechId) { assert.notStrictEqual(j.toTechId, 'T2'); assert(techs[j.toTechId].certs.includes(j.machineType), 'cert broken'); }
console.log('OK: deterministic, hard rules respected');
