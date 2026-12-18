// Property test: hard rules hold in 200 random seeded scenarios, and the engine is
// deterministic and fast on a big input (run: node test/property.test.mjs)
import assert from 'node:assert';
import { solve } from '../src/engine/solver.js';
import { HOUR, NOW, BUILDINGS, makeDataset, assertHardRules, rng, test, done } from './helpers.mjs';

/** Random list of what-if rules for a dataset (may contain duplicates and unknown ids). */
function randomRules(ds, r) {
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const rules = [];
  const n = Math.floor(r() * 7);
  for (let i = 0; i < n; i++) {
    const techId = r() < 0.05 ? 'GHOST' : pick(ds.technicians).id;
    const at = new Date(NOW + (r() * 14 - 2) * HOUR).toISOString();
    switch (Math.floor(r() * 6)) {
      case 0: rules.push({ type: 'techOut', techId }); break;
      case 1: rules.push({ type: 'techAvailableFrom', techId, at }); break;
      case 2: rules.push({ type: 'techLeavesAt', techId, at }); break;
      case 3: rules.push({ type: 'techAvoidLocation', techId, location: pick(BUILDINGS) }); break;
      case 4: rules.push({ type: 'techMaxJobs', techId, max: Math.floor(r() * 4) }); break;
      default: rules.push({ type: 'machineDown', machineId: r() < 0.05 ? 'GHOST' : pick(ds.machines).id });
    }
  }
  if (rules.length && r() < 0.2) rules.push(rules[0]); // duplicate on purpose
  return rules;
}

test('hard rules hold in 200 random seeded scenarios', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed * 7919);
    const ds = makeDataset({
      seed,
      techs: 1 + Math.floor(r() * 8),
      machines: 3 + Math.floor(r() * 10),
      jobs: Math.floor(r() * 26),
      history: Math.floor(r() * 80),
    });
    const rules = randomRules(ds, r);
    try {
      const res = solve(ds, rules, NOW);
      assertHardRules(ds, rules, res);
      // same input again = same output
      assert.deepStrictEqual(solve(ds, rules, NOW), res, 'not deterministic');
    } catch (e) {
      e.message = `seed ${seed}: ${e.message}\nrules: ${JSON.stringify(rules)}`;
      throw e;
    }
  }
});

test('100 work orders x 10 technicians finishes well under 2 seconds', () => {
  const ds = makeDataset({ seed: 99, techs: 10, machines: 20, jobs: 100, history: 300 });
  ds.technicians.forEach((t) => { t.certs = ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift'].slice(0, 4 + (t.id.length % 3)); });
  ds.workOrders.forEach((w) => { w.status = 'open'; });
  const rules = [{ type: 'techOut', techId: 'T2' }, { type: 'machineDown', machineId: 'M3' }];
  const t0 = Date.now();
  const res = solve(ds, rules, NOW);
  const ms = Date.now() - t0;
  console.log(`      100 jobs x 10 techs: ${ms} ms`);
  assertHardRules(ds, rules, res);
  assert(ms < 2000, `took ${ms} ms`);
});

test('100 work orders x 10 technicians with caps and location limits is also fast', () => {
  const ds = makeDataset({ seed: 5, techs: 10, machines: 20, jobs: 100, history: 300 });
  ds.technicians.forEach((t) => { t.certs = ['pump', 'compressor', 'conveyor', 'hvac', 'electrical', 'forklift']; });
  const rules = [
    ...ds.technicians.map((t, i) => ({ type: 'techMaxJobs', techId: t.id, max: 6 + (i % 3) })),
    ...ds.technicians.slice(0, 5).map((t, i) => ({ type: 'techAvoidLocation', techId: t.id, location: BUILDINGS[i % 3] })),
  ];
  const t0 = Date.now();
  const res = solve(ds, rules, NOW);
  const ms = Date.now() - t0;
  console.log(`      with caps: ${ms} ms`);
  assertHardRules(ds, rules, res);
  assert(ms < 2000, `took ${ms} ms`);
});

done('property + performance tests');
