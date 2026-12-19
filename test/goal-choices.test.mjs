// Goals, choices and evidence in the Rovo actions and MCP tools (run: node test/goal-choices.test.mjs). No network.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { actions, service, resetMock, loadDemo, test, finish, KEY } from './service-harness.mjs';

const { overview, simulate, explain } = actions;
const failsWith = (r, re) => { assert.strictEqual(r.ok, false, JSON.stringify(r).slice(0, 200)); assert.match(r.error, re); assert.ok(!/\n\s+at /.test(r.error)); };
const GOAL_IDS = ['balanced', 'fewest-changes', 'least-overtime', 'best-match'];

await test('overview: lists the four goals and says the default', async () => {
  resetMock(); await loadDemo();
  const r = await overview({});
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.goals.map((g) => g.id), GOAL_IDS);
  for (const g of r.goals) {
    assert.deepStrictEqual(Object.keys(g).sort(), ['id', 'label', 'short']);
    assert.ok(g.label && g.short.length > 10);
  }
  assert.strictEqual(r.defaultGoal, 'balanced');
});

await test('simulate: evidence and choices come with the plan', async () => {
  resetMock(); await loadDemo();
  const r = await simulate({ techniciansOut: 'James', machinesDown: 'Pump #3' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(Object.keys(r.evidence).sort(), ['goal', 'optionsChecked', 'verified']);
  assert.strictEqual(r.evidence.goal, 'balanced');
  assert.ok(r.evidence.optionsChecked > 1000, `real count, got ${r.evidence.optionsChecked}`);
  assert.strictEqual(r.evidence.verified, true);
  assert.match(r.summary, /\(goal: Balanced; [\d,]+ options checked\)/);
  // today's fields are still there
  assert.ok(r.createdScenarioId && r.metrics && Array.isArray(r.moves) && Array.isArray(r.flags) && r.workload);

  assert.deepStrictEqual(r.choices.map((c) => c.goal), GOAL_IDS);
  for (const c of r.choices) {
    assert.deepStrictEqual(Object.keys(c).sort(), ['criticalLate', 'goal', 'label', 'late', 'moved', 'overtimeHours', 'recommended', 'sameAsOther', 'short']);
    assert.strictEqual(typeof c.recommended, 'boolean');
    assert.ok(c.sameAsOther === null || GOAL_IDS.includes(c.sameAsOther));
  }
  assert.strictEqual(r.choices.filter((c) => c.recommended).length, 1, 'exactly one recommended');
  assert.ok(JSON.stringify(r.choices).length < 2500, 'compact');
});

await test('simulate: the choices are the numbers the engine gives for each goal', async () => {
  resetMock(); await loadDemo();
  const { compareGoals } = await import('../src/engine/decide.js');
  const { kvs } = await import('@forge/kvs');
  const r = await simulate({ techniciansOut: 'James, Olivia' });
  const ds = await kvs.get(`dataset:${KEY}`);
  const rules = (await kvs.get(`scenarios:${KEY}`)).nodes.find((n) => n.id === r.createdScenarioId).rules;
  const cmp = compareGoals(ds, rules, Date.now());
  for (const o of cmp.options) {
    const c = r.choices.find((x) => x.goal === o.goal);
    assert.strictEqual(c.late, o.headline.late, `${o.goal} late`);
    assert.strictEqual(c.criticalLate, o.headline.criticalLate, `${o.goal} critical late`);
    assert.strictEqual(c.moved, o.headline.moved, `${o.goal} moved`);
    assert.strictEqual(c.overtimeHours, o.headline.overtimeHours, `${o.goal} overtime`);
    assert.strictEqual(c.sameAsOther, o.sameAsOther, `${o.goal} same plan`);
    assert.strictEqual(c.recommended, o.goal === cmp.recommended, `${o.goal} recommended`);
  }
});

await test('simulate: goal changes the plan that is returned', async () => {
  resetMock(); await loadDemo();
  const r = await simulate({ techniciansOut: 'James, Olivia', machinesDown: 'Pump #3', goal: 'fewest-changes' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.evidence.goal, 'fewest-changes');
  assert.match(r.summary, /goal: Fewest changes/);
  const mine = r.choices.find((c) => c.goal === 'fewest-changes');
  assert.strictEqual(r.metrics.after.moved, mine.moved);
  assert.strictEqual(r.metrics.after.late, mine.late);
  // the labels of the label-style spelling work too
  const other = await simulate({ techniciansOut: 'Liam', goal: 'Best match' });
  assert.strictEqual(other.evidence.goal, 'best-match');
});

await test('simulate: a bad goal is refused and no scenario is created', async () => {
  resetMock(); await loadDemo();
  failsWith(await simulate({ techniciansOut: 'James', goal: 'optimal' }), /Unknown goal "optimal".*balanced.*fewest-changes.*least-overtime.*best-match/);
  failsWith(await simulate({ techniciansOut: 'James', goal: { a: 1 } }), /Unknown goal/);
  assert.strictEqual((await service.getState(KEY)).nodes.length, 1, 'nothing saved');
  // empty goal means the default
  assert.strictEqual((await simulate({ techniciansOut: 'James', goal: '' })).evidence.goal, 'balanced');
});

await test('explain: says how many options were checked and who the runner-up is', async () => {
  resetMock(); await loadDemo();
  let withRunnerUp = null;
  for (let n = 1; n <= 20 && !withRunnerUp; n++) {
    const r = await explain({ workOrder: `WO-${n}` });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.ok(r.evidence.optionsChecked > 1000);
    assert.strictEqual(r.evidence.goal, 'balanced');
    assert.strictEqual(r.evidence.verified, true);
    assert.match(r.summary, new RegExp(`${r.evidence.optionsChecked.toLocaleString('en-US')} options checked for this scenario \\(goal: Balanced\\)\\.$`));
    if (r.runnerUp) withRunnerUp = r;
  }
  assert.ok(withRunnerUp, 'some work order has a runner-up');
  const ru = withRunnerUp.runnerUp;
  assert.strictEqual(typeof ru.name, 'string');
  assert.ok(ru.extraCost >= 0);
  assert.ok(withRunnerUp.summary.includes(`Runner-up: ${ru.name}`), withRunnerUp.summary);
  if (ru.extraCost > 0) assert.match(withRunnerUp.summary, /about [\d,]+ cost points worse/);
  else assert.match(withRunnerUp.summary, /at the same plan cost/);
  assert.ok(!/optimal/i.test(withRunnerUp.summary));
});

await test('explain: a goal can be passed, a bad one is refused', async () => {
  resetMock(); await loadDemo();
  const r = await explain({ workOrder: 'WO-1', goal: 'least-overtime' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.evidence.goal, 'least-overtime');
  assert.match(r.summary, /goal: Least overtime/);
  failsWith(await explain({ workOrder: 'WO-1', goal: 'nope' }), /Unknown goal "nope"/);
});

await test('no tool claims optimality in its words', async () => {
  resetMock(); await loadDemo();
  const outputs = [await overview({}), await simulate({ techniciansOut: 'James' }), await explain({ workOrder: 'WO-1' })];
  for (const o of outputs) assert.ok(!/optimal|100%|millions/i.test(JSON.stringify(o).replace(/"short":"[^"]*"/g, '')), JSON.stringify(o).slice(0, 200));
});

await test('manifest: action descriptions fit the 255-character limit and app.rovo follows the Forge limits', () => {
  const text = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  // Action and input descriptions (forge lint refuses more than 255 characters).
  for (const m of text.matchAll(/^\s+description: (.*)$/gm)) {
    const value = m[1].replace(/^'(.*)'$/, '$1');
    if (/^\s+description:/.test(m[0]) && m.index < text.indexOf('\nfunction:') ) assert.ok(value.length <= 255, `${value.length} characters: ${value.slice(0, 60)}`);
  }
  const rovo = text.match(/\napp:\n(?:  #.*\n)*  rovo:\n    tag: (.+)\n    description: (.+)\n    keywords:\n((?:      - .+\n)+)/);
  assert.ok(rovo, 'app.rovo is defined');
  const [, tag, description, keywordLines] = rovo;
  const keywords = keywordLines.trim().split('\n').map((l) => l.replace(/^\s*- /, ''));
  assert.ok(tag.length <= 8, 'tag up to 8 characters');
  assert.ok(description.length <= 100, `description up to 100 characters, got ${description.length}`);
  assert.ok(keywords.join('').length <= 50, 'keywords up to 50 characters in total');
});

await test('manifest: simulate, explain and execute take an optional goal; the prompt tells the agent how to use it', () => {
  const text = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  for (const key of ['dispatch-simulate', 'dispatch-explain', 'dispatch-execute']) {
    const block = text.split(/\n    - key: /).find((b) => b.startsWith(key));
    assert.ok(block, key);
    const goal = block.split('\n        goal:')[1];
    assert.ok(goal, `${key} has a goal input`);
    assert.match(goal.split('\n        space:')[0], /required: false/);
    for (const id of GOAL_IDS) assert.ok(goal.includes(id), `${key} goal lists ${id}`);
  }
  const prompt = readFileSync(new URL('../prompts/agent.txt', import.meta.url), 'utf8');
  for (const word of ['choices', 'recommended', 'options checked', 'approval']) assert.ok(prompt.includes(word), `prompt mentions ${word}`);
  assert.match(prompt, /never[^.]*optimal/i, 'prompt forbids the word optimal');
});

finish('goal choices and evidence in the Rovo and MCP tools');
