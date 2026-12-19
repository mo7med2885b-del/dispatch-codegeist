// User-visible wording: the word "site" (never "building") in flags and rule labels.
// Run: node test/wording.test.mjs
import assert from 'node:assert';
import { solve } from '../src/engine/solver.js';
import { describeRule } from '../src/engine/rules.js';
import { NOW, HOUR, test, done } from './helpers.mjs';

test('flag and rule label say "site"', () => {
  const tech = { id: 'A', name: 'Amy', certs: ['pump'], location: 'North', shiftHours: 12 };
  const machines = ['North', 'East', 'South'].map((loc, i) => ({ id: `P${i}`, name: `Pump ${i}`, type: 'pump', criticality: 'normal', location: loc }));
  const ds = {
    technicians: [tech], machines, history: [],
    workOrders: machines.map((m, i) => ({ id: `W${i}`, title: m.name, machineId: m.id, estHours: 1, dueAt: NOW + 20 * HOUR, status: 'open' })),
  };
  const res = solve(ds, [], NOW);
  assert(res.flags.includes('Amy has jobs in 3 different sites'), res.flags.join(' | '));
  assert(!res.flags.some((f) => /building/i.test(f)));
  assert.strictEqual(describeRule({ type: 'techAvoidLocation', techId: 'A', location: 'East' }, ds), "Amy can't go to East");
});

done('wording tests');
