// The demo data must give a judge a clear first impression (run: node test/seed-demo.test.mjs):
//  - baseline (everyone in): a few late jobs, some critical, and one re-plan brings them to 0;
//  - any single technician out all day: still 0 late critical jobs, 0 uncovered, 5-8 moves.
// The engine only works with times relative to "now", so the time of day must not matter.
// We still check several anchors (local 06:00, 12:00, 17:22, 23:00) to prove it.
import assert from 'node:assert';
import { buildDemoDataset } from '../src/data/seed.js';
import { solve } from '../src/engine/solver.js';
import { assertHardRules, HOUR, test, done } from './helpers.mjs';

// Local time of day on a fixed date, as epoch ms.
const at = (h, m = 0) => new Date(2026, 10, 23, h, m, 0, 0).getTime();
const ANCHORS = [at(6), at(12), at(17, 22), at(23)];
// The demo day restarts after 12h (service.js), so the app can be opened any time in between.
// "Just loaded" (0h) is the strict case; one and two hours later must still be solvable.
const ELAPSED = [0, 1, 2];

const out = (techId) => [{ type: 'techOut', techId }];

for (const anchor of ANCHORS) {
  const label = new Date(anchor).toTimeString().slice(0, 5);
  const ds = buildDemoDataset([], anchor);

  test(`${label}: every technician holds 3-5 jobs and every machine type has 2+ certified people`, () => {
    const counts = {};
    for (const w of ds.workOrders) counts[w.assigneeTechId] = (counts[w.assigneeTechId] || 0) + 1;
    for (const t of ds.technicians) assert(counts[t.id] >= 3 && counts[t.id] <= 5, `${t.id} holds ${counts[t.id]} jobs`);
    for (const type of new Set(ds.machines.map((m) => m.type))) {
      assert(ds.technicians.filter((t) => t.certs.includes(type)).length >= 2, `only one person certified for ${type}`);
    }
  });

  test(`${label}: baseline shows 3-5 late jobs (1-3 critical) and re-planning brings them to 0`, () => {
    const res = solve(ds, [], anchor);
    assertHardRules(ds, [], res, anchor);
    const { before, after } = res.metrics;
    assert(before.late >= 3 && before.late <= 5, `baseline late jobs ${before.late}`);
    assert(before.criticalLate >= 1 && before.criticalLate <= 3, `baseline critical late ${before.criticalLate}`);
    assert.strictEqual(after.late, 0, 'late jobs after re-plan');
    assert.strictEqual(after.criticalLate, 0, 'critical late jobs after re-plan');
    assert.strictEqual(after.unassigned, 0);
  });

  for (const hours of ELAPSED) {
    const now = anchor + hours * HOUR;
    test(`${label} +${hours}h: any single technician out all day -> 0 critical late, 0 uncovered, 5-8 moves`, () => {
      for (const t of ds.technicians) {
        const rules = out(t.id);
        const res = solve(ds, rules, now);
        assertHardRules(ds, rules, res, now);
        const { before, after } = res.metrics;
        const who = `${t.name} out`;
        assert(before.late > after.late, `${who}: re-plan does not reduce late jobs (${before.late} -> ${after.late})`);
        assert.strictEqual(after.criticalLate, 0, `${who}: critical late ${after.criticalLate}`);
        assert.strictEqual(after.unassigned, 0, `${who}: uncovered ${after.unassigned}`);
        assert.strictEqual(after.late, 0, `${who}: late ${after.late}`);
        assert(after.moved >= 5 && after.moved <= 8, `${who}: ${after.moved} moves (want 5-8)`);
      }
    });
  }
}

test('the first two technicians out: baseline numbers and a clear win', () => {
  const anchor = at(17, 22);
  const ds = buildDemoDataset([], anchor);
  for (const id of ['T1', 'T2']) {
    const m = solve(ds, out(id), anchor).metrics;
    assert(m.before.late >= 5, `${id}: before ${m.before.late}`);
    assert(m.before.criticalLate >= 1, `${id}: critical before ${m.before.criticalLate}`);
    assert.strictEqual(m.after.late, 0);
  }
});

test('still solvable when other-space work already takes an hour of every technician (Teamwork Graph context)', () => {
  const anchor = at(12);
  const ds = buildDemoDataset([], anchor);
  ds.teamContext = { byTech: Object.fromEntries(ds.technicians.map((t) => [t.id, { outsideHours: 1 }])) };
  const base = solve(ds, [], anchor).metrics;
  assert.strictEqual(base.after.criticalLate, 0);
  for (const t of ds.technicians) {
    const m = solve(ds, out(t.id), anchor).metrics;
    assert.strictEqual(m.after.criticalLate, 0, `${t.name} out: critical late ${m.after.criticalLate}`);
    assert.strictEqual(m.after.unassigned, 0, `${t.name} out: uncovered ${m.after.unassigned}`);
  }
});

test('deterministic: same anchor gives the same plan, and the time of day changes nothing', () => {
  const a = buildDemoDataset([], at(6));
  const b = buildDemoDataset([], at(23));
  const shift = at(23) - at(6);
  const ra = solve(a, out('T1'), at(6));
  const rb = solve(b, out('T1'), at(23));
  assert.deepStrictEqual(ra.metrics, rb.metrics);
  assert.deepStrictEqual(ra.jobs.map((j) => [j.id, j.toTechId, j.late]), rb.jobs.map((j) => [j.id, j.toTechId, j.late]));
  assert.deepStrictEqual(solve(a, out('T1'), at(6)), ra);
  assert.strictEqual(Date.parse(rb.jobs[0].start) - Date.parse(ra.jobs[0].start), shift);
});

done('seed demo data');
