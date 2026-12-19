// The page resolvers (run: node test/index-handlers.test.mjs)
import assert from 'node:assert';
import { service, resetMock, loadDemo, test, finish, KEY } from './service-harness.mjs';

const { handler } = await import('../src/index.js');
const call = (functionKey, payload) => handler({ call: { functionKey, payload }, context: { extension: { project: { key: KEY } } } });
const created = async (payload) => {
  const r = await call('createScenario', payload);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return (await service.getState(KEY)).nodes.find((n) => n.id === r.data.id);
};
const rules = [{ type: 'techOut', techId: 'T1' }];

await test('createScenario: source "stress" marks the branch as stress, everything else is a user branch', async () => {
  resetMock(); await loadDemo();
  assert.strictEqual((await created({ rules, label: 'A', source: 'stress' })).createdBy, 'stress');
  assert.strictEqual((await created({ rules, label: 'B' })).createdBy, 'user');
  assert.strictEqual((await created({ rules, label: 'C', source: 'user' })).createdBy, 'user');
});

await test('createScenario: the page can not claim to be the Rovo agent or send an unknown source', async () => {
  resetMock(); await loadDemo();
  assert.strictEqual((await created({ rules, label: 'A', createdBy: 'rovo' })).createdBy, 'user');
  assert.strictEqual((await created({ rules, label: 'B', source: 'rovo' })).createdBy, 'user');
  assert.strictEqual((await created({ rules, label: 'C', source: 'STRESS' })).createdBy, 'user');
});

finish('page resolvers');
