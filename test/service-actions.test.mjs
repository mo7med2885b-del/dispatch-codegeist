// Rovo action / MCP tool robustness (run: node test/service-actions.test.mjs). No network.
import assert from 'node:assert';
import { actions, service, mock, resetMock, loadDemo, writes, test, finish, KEY } from './service-harness.mjs';

const { overview, simulate, explain, execute, undo, parseTime, parseRules, splitNameAndValue } = actions;
const isReadable = (r) => { assert.ok(r && typeof r === 'object'); assert.ok(typeof r.ok === 'boolean'); assert.ok(r.ok ? typeof r.summary === 'string' || r.summary === undefined : r.error && !/\n\s+at /.test(r.error)); return r; };
const failsWith = (r, re) => { isReadable(r); assert.strictEqual(r.ok, false, JSON.stringify(r).slice(0, 200)); assert.match(r.error, re); };

// ------------------------------------------------------------ nothing loaded
await test('fresh install: every tool says to load demo data first', async () => {
  resetMock();
  for (const call of [overview({}), simulate({ techniciansOut: 'James' }), explain({ workOrder: 'WO-1' }), execute({ scenario: 'root' }), undo({}), overview(undefined), execute(null)]) {
    failsWith(await call, /load the demo data first/i);
  }
  assert.strictEqual(mock.calls.length, 0, 'no Jira calls without data');
});

await test('storage down: readable error, no stack trace', async () => {
  resetMock(); await loadDemo(); mock.kvFail = true;
  failsWith(await overview({}), /KVS is unavailable/);
});

await test('unknown space: names the space that has data', async () => {
  resetMock(); await loadDemo();
  failsWith(await overview({ space: 'NOPE' }), /No Dispatch data in space "NOPE".*"FAC"/);
  assert.strictEqual((await overview({ space: 'fac' })).ok, true, 'space key is case-insensitive');
});

await test('reset clears the active space so tools say "load data"', async () => {
  resetMock(); await loadDemo(); await service.resetDemo(KEY);
  failsWith(await overview({}), /load the demo data first/i);
});

// ------------------------------------------------------------ overview
await test('overview returns names, scenarios and a one-line summary', async () => {
  resetMock(); await loadDemo();
  const r = await overview({});
  assert.strictEqual(r.ok, true);
  assert.match(r.summary, /6 technicians, 10 machines, 20 open work orders/);
  assert.ok(r.technicians.some((t) => t.name === 'James'));
});

// ------------------------------------------------------------ simulate input
await test('simulate: empty input lists valid names', async () => {
  resetMock(); await loadDemo();
  failsWith(await simulate({}), /at least one change.*James.*Compressor #2/s);
  failsWith(await simulate({ techniciansOut: '  ,  ' }), /at least one change/);
  failsWith(await simulate(null), /at least one change/);
});

await test('simulate: unknown technician or machine is explained, nothing is created', async () => {
  resetMock(); await loadDemo();
  failsWith(await simulate({ techniciansOut: 'Zorro' }), /technician "Zorro" not found \(technicians: Emma, James/);
  failsWith(await simulate({ machinesDown: 'Death Star' }), /machine "Death Star" not found \(machines: Pump #3/);
  failsWith(await simulate({ avoidLocations: 'James: Building Z' }), /site "Building Z".*Building A/);
  failsWith(await simulate({ maxJobs: 'Liam: lots' }), /whole number/);
  failsWith(await simulate({ maxJobs: 'Liam: -2' }), /whole number/);
  const state = await service.getState(KEY);
  assert.strictEqual(state.nodes.length, 1, 'no scenario was saved');
});

await test('simulate: misspelling is fixed and reported', async () => {
  resetMock(); await loadDemo();
  const r = await simulate({ techniciansOut: 'Jamas' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.match(r.summary, /read "Jamas" as James/);
  assert.match(r.scenario.rules[0], /James is out/);
});

await test('simulate: ambiguous names are refused, not guessed', async () => {
  resetMock(); await loadDemo();
  failsWith(await simulate({ machinesDown: 'Pump' }), /fits several machines: Pump #3, Pump #7/);
  failsWith(await simulate({ machinesDown: 'Compressor' }), /fits several machines/);
  failsWith(await simulate({ techniciansOut: 'a' }), /fits several technicians/);
  failsWith(await simulate({ avoidLocations: 'James: Building' }), /site "Building"/);
  failsWith(await simulate({ avoidLocations: 'James:' }), /site ""/);
});

await test('simulate: name styles (first name, id, no #, case, extra spaces)', async () => {
  resetMock(); await loadDemo();
  const r = await simulate({ techniciansOut: ' james ,T3', machinesDown: 'compressor  2' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.scenario.rules.sort(), ['Compressor #2 fails', 'James is out', 'Liam is out'].sort());
});

await test('simulate: repeated names count once', async () => {
  resetMock(); await loadDemo();
  const r = await simulate({ techniciansOut: 'James, james; James' });
  assert.strictEqual(r.scenario.rules.length, 1);
});

await test('simulate: time formats', async () => {
  const now = Date.parse('2026-11-23T06:00:00Z'); // 08:00 Cairo
  const cairo = (s) => parseTime(s, 'Africa/Cairo', now);
  assert.strictEqual(cairo('11:00'), '2026-11-23T09:00:00.000Z');
  assert.strictEqual(cairo('at 11:00'), '2026-11-23T09:00:00.000Z');
  assert.strictEqual(cairo('11am'), '2026-11-23T09:00:00.000Z');
  assert.strictEqual(cairo('11 AM'), '2026-11-23T09:00:00.000Z');
  assert.strictEqual(cairo('11.30'), '2026-11-23T09:30:00.000Z');
  assert.strictEqual(cairo('1130'), '2026-11-23T09:30:00.000Z');
  assert.strictEqual(cairo('11h'), '2026-11-23T09:00:00.000Z');
  assert.strictEqual(cairo('noon'), '2026-11-23T10:00:00.000Z');
  assert.strictEqual(cairo('12pm'), '2026-11-23T10:00:00.000Z');
  assert.strictEqual(cairo('12am'), '2026-11-22T22:00:00.000Z');
  assert.strictEqual(cairo('midnight'), '2026-11-23T22:00:00.000Z');
  assert.strictEqual(cairo('+2h'), '2026-11-23T08:00:00.000Z');
  assert.strictEqual(cairo('+ 30 min'), '2026-11-23T06:30:00.000Z');
  assert.strictEqual(cairo('in 1.5 hours'), '2026-11-23T07:30:00.000Z');
  assert.strictEqual(cairo('now'), '2026-11-23T06:00:00.000Z');
  assert.strictEqual(parseTime('11:00', 'Not/AZone', now), '2026-11-23T11:00:00.000Z', 'bad timezone falls back to UTC');
  for (const bad of ['', '   ', 'garbage', 'soon', '25:00', '11:75', '13pm', '0am', '+h', '+2', '99999999h', '+99999h', null, undefined, {}, '11:00:00pm?', '24:30']) {
    assert.strictEqual(parseTime(bad, 'UTC', now), null, `should reject ${JSON.stringify(bad)}`);
  }
});

await test('simulate: "Name: time" pair styles', async () => {
  assert.deepStrictEqual(splitNameAndValue('Emma: 11:00'), { who: 'Emma', when: '11:00' });
  assert.deepStrictEqual(splitNameAndValue('Emma at 11:00'), { who: 'Emma', when: '11:00' });
  assert.deepStrictEqual(splitNameAndValue('Emma 11:00'), { who: 'Emma', when: '11:00' });
  assert.deepStrictEqual(splitNameAndValue('Emma - noon'), { who: 'Emma', when: 'noon' });
  assert.deepStrictEqual(splitNameAndValue('Liam: +2h'), { who: 'Liam', when: '+2h' });
  assert.deepStrictEqual(splitNameAndValue('James Hassan: 2pm'), { who: 'James Hassan', when: '2pm' });
  assert.deepStrictEqual(splitNameAndValue('Emma'), { who: 'Emma', when: '' });
});

await test('simulate: bad times are explained per technician', async () => {
  resetMock(); await loadDemo();
  failsWith(await simulate({ arrivals: 'Emma: banana' }), /arrival time "banana" for Emma/);
  failsWith(await simulate({ arrivals: 'Emma' }), /arrival time "Emma" for Emma/);
  failsWith(await simulate({ departures: 'Nobody: 14:00' }), /technician "Nobody" not found/);
  failsWith(await simulate({ arrivals: ': 11:00' }), /technician|name is missing/);
});

await test('simulate: arrivals and departures work, timezone failure is a note', async () => {
  resetMock(); await loadDemo();
  const ok = await simulate({ arrivals: 'Emma: 11:00', departures: 'Liam at 2pm' });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok));
  mock.failOn = (method, path) => (path.includes('/myself') ? 401 : null);
  const r = await simulate({ arrivals: 'Olivia: noon' });
  assert.strictEqual(r.ok, true);
  assert.match(r.summary, /times are read as UTC/);
});

await test('simulate: plan has names and a one-line summary', async () => {
  resetMock(); await loadDemo();
  const r = await simulate({ techniciansOut: 'James', machinesDown: 'Compressor #2' });
  assert.strictEqual(r.ok, true);
  assert.match(r.summary, /late jobs \d+ -> \d+ \(critical late \d+ -> \d+\), \d+ job\(s\) moved/);
  assert.ok(r.moves.length && typeof r.moves[0].to === 'string' && !/^T\d/.test(r.moves[0].to), 'moves use names, not ids');
});

await test('simulate: unknown parent scenario lists the available ones', async () => {
  resetMock(); await loadDemo();
  failsWith(await simulate({ techniciansOut: 'James', parentScenario: 'nope' }), /Scenario "nope" not found. Available: "Today" \(root\)/);
});

await test('simulate: a 4th branch replaces the oldest assistant branch instead of dead-ending', async () => {
  resetMock(); await loadDemo();
  for (const n of ['James', 'Liam', 'Olivia']) assert.strictEqual((await simulate({ techniciansOut: n })).ok, true);
  const r = await simulate({ techniciansOut: 'Jack' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.match(r.summary, /removed the oldest assistant what-if/);
  assert.strictEqual((await service.getState(KEY)).nodes.length, 4);
});

// ------------------------------------------------------------ explain
await test('explain: empty, unknown and ambiguous inputs', async () => {
  resetMock(); await loadDemo();
  failsWith(await explain({}), /Tell me which work order/);
  failsWith(await explain({ workOrder: '   ' }), /Tell me which work order/);
  failsWith(await explain({ workOrder: 'ZZZ-999' }), /not found in "Today".*WO-1/);
  failsWith(await explain({ workOrder: 'pump' }), /fits several machines/);
  failsWith(await explain({ workOrder: 'WO-1', scenario: 'nope' }), /Scenario "nope" not found/);
});

await test('explain: key (any case), bare number and machine name', async () => {
  resetMock(); await loadDemo();
  const a = await explain({ workOrder: 'wo-1' });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.strictEqual(a.workOrder.id, 'WO-1');
  assert.match(a.summary, /^WO-1 /);
  assert.strictEqual((await explain({ workOrder: '1' })).workOrder.id, 'WO-1');
  const byMachine = await explain({ workOrder: 'Chiller B' });
  assert.ok(byMachine.ok || /Several work orders match/.test(byMachine.error), JSON.stringify(byMachine));
});

// ------------------------------------------------------------ execute / undo
await test('execute: no scenario is refused and lists the choices', async () => {
  resetMock(); await loadDemo();
  failsWith(await execute({}), /Say which scenario.*Today/);
  failsWith(await execute({ scenario: '  ' }), /Say which scenario/);
  failsWith(await execute({ scenario: 'does not exist' }), /not found/);
  assert.strictEqual(writes('assignee'), 0);
});

await test('undo with nothing applied is a clear message', async () => {
  resetMock(); await loadDemo();
  failsWith(await undo({}), /Nothing to undo/);
});

await test('execute then repeat: second run changes nothing, undo still works', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const first = await execute({ scenario: sim.createdScenarioId, context: { accountId: 'acc-me' } });
  assert.strictEqual(first.ok, true, JSON.stringify(first));
  assert.ok(first.changed > 0 && first.failed === 0);
  const assigns = writes('assignee');
  assert.ok(assigns > 0);
  // same scenario id again: the tree was reset, so it is refused clearly
  failsWith(await execute({ scenario: sim.createdScenarioId }), /not found/);
  // applying "Today" again: nothing left to move
  const again = await execute({ scenario: 'Today' });
  assert.strictEqual(again.ok, true, JSON.stringify(again));
  assert.strictEqual(again.nothingToChange, true);
  assert.match(again.summary, /Nothing to change/);
  assert.strictEqual(writes('assignee'), assigns, 'no extra Jira writes');
  // the repeat did not destroy the undo record
  const u = await undo({});
  assert.strictEqual(u.ok, true, JSON.stringify(u));
  assert.strictEqual(u.restored, first.changed);
  failsWith(await undo({}), /Nothing to undo/);
});

await test('execute: a machine failure creates a ticket; undo unassigns it', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ machinesDown: 'Pump #3' });
  const r = await execute({ scenario: sim.createdScenarioId });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(r.results.some((x) => x.created && /^FAC-1\d\d$/.test(x.key)));
  const u = await undo({});
  assert.strictEqual(u.ok, true);
  const created = r.results.find((x) => x.created).key;
  assert.strictEqual(mock.assignee[created], null, 'created ticket is unassigned on undo');
});

await test('execute: two at once, the second is refused', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  // Pretend an execute started a few seconds ago and has not finished.
  const { kvs } = await import('@forge/kvs');
  const tree = await kvs.get(`scenarios:${KEY}`);
  tree.lastExecution = { at: new Date().toISOString(), inProgress: true, undoable: false, changes: [] };
  await kvs.set(`scenarios:${KEY}`, tree);
  failsWith(await execute({ scenario: sim.createdScenarioId }), /still being applied/);
  failsWith(await undo({}), /still being applied/);
  // A stale marker (older than 2 minutes) does not block.
  tree.lastExecution.at = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  await kvs.set(`scenarios:${KEY}`, tree);
  assert.strictEqual((await execute({ scenario: sim.createdScenarioId })).ok, true);
});

// ------------------------------------------------------------ Jira failures
for (const status of [401, 403, 404, 429, 500, 503]) {
  await test(`execute: every Jira call fails with ${status}: readable error, old state kept`, async () => {
    resetMock(); await loadDemo();
    const sim = await simulate({ techniciansOut: 'James' });
    mock.failOn = (method, path) => (method !== 'GET' ? status : null);
    const r = await execute({ scenario: sim.createdScenarioId });
    failsWith(r, /No work order could be changed/);
    assert.match(r.error, status === 401 ? /sign-in/ : status === 403 ? /permission/ : status === 404 ? /could not find/ : status === 429 ? /rate limiting/ : /having problems/);
    assert.ok(!/<html|Bad gateway/.test(r.error), 'raw body not shown');
    // scenarios are still there, so the user can retry
    mock.failOn = null;
    assert.strictEqual((await execute({ scenario: sim.createdScenarioId })).ok, true);
  });
}

await test('execute: partial failure is recorded and Undo restores only what changed', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  let n = 0;
  mock.failOn = (method, path) => (method === 'PUT' && path.includes('/assignee') && ++n % 2 === 0 ? 403 : null);
  const r = await execute({ scenario: sim.createdScenarioId });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.partial, true);
  assert.ok(r.failed > 0 && r.changed > 0);
  assert.match(r.summary, /could not be updated.*permission/);
  mock.failOn = null;
  const before = writes('assignee');
  const u = await undo({});
  assert.strictEqual(u.ok, true, JSON.stringify(u));
  assert.strictEqual(u.restored, r.changed, 'undo touches only successful changes');
  assert.strictEqual(writes('assignee') - before, r.changed);
});

await test('execute: comment failure still counts as changed and stays undoable', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  mock.failOn = (method, path) => (path.includes('/comment') ? 500 : null);
  const r = await execute({ scenario: sim.createdScenarioId });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(r.changed > 0 && r.results.every((x) => x.ok));
  mock.failOn = null;
  assert.strictEqual((await undo({})).ok, true);
});

await test('undo: Jira failure keeps the failed tickets so Undo can be retried', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  const r = await execute({ scenario: sim.createdScenarioId });
  mock.failOn = (method, path) => (method === 'PUT' ? 429 : null);
  const u1 = await undo({});
  assert.strictEqual(u1.ok, true);
  assert.strictEqual(u1.restored, 0);
  assert.strictEqual(u1.partial, true);
  assert.match(u1.summary, /rate limiting.*Run undo again/);
  mock.failOn = null;
  const u2 = await undo({});
  assert.strictEqual(u2.restored, r.changed, 'retry restores everything');
  failsWith(await undo({}), /Nothing to undo/);
});

await test('execute: storage fails mid-run, the Undo record from earlier batches is kept', async () => {
  resetMock(); await loadDemo();
  const sim = await simulate({ techniciansOut: 'James' });
  mock.kvFailSet = (key) => key.startsWith('dataset:'); // dataset writes fail, scenario writes work
  const r = await execute({ scenario: sim.createdScenarioId });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  mock.kvFailSet = null;
  assert.strictEqual((await undo({})).ok, true);
});

await test('no action ever leaks a stack trace on odd payloads', async () => {
  resetMock(); await loadDemo();
  const odd = [undefined, null, {}, { space: 5 }, { techniciansOut: 42 }, { techniciansOut: { a: 1 } }, { techniciansOut: ['James', 'Liam'] }, { workOrder: 42 }, { scenario: {} }, { context: null }, { context: { jira: null } }];
  for (const p of odd) {
    for (const fn of [overview, simulate, explain, undo]) {
      const r = await fn(p);
      isReadable(r);
    }
  }
  assert.strictEqual((await simulate({ techniciansOut: ['James', 'Liam'] })).ok, true, 'arrays are accepted');
});

finish('service actions');
