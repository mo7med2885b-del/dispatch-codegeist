/**
 * App storage (Forge KVS): one dataset and one scenario tree per service space.
 */
import { kvs } from '@forge/kvs';

const dsKey = (p) => `dataset:${p}`;
const scKey = (p) => `scenarios:${p}`;

export const getDataset = (projectKey) => kvs.get(dsKey(projectKey));
export const saveDataset = (projectKey, ds) => kvs.set(dsKey(projectKey), ds);
export const getScenarios = async (projectKey) => (await kvs.get(scKey(projectKey))) || null;
export const saveScenarios = (projectKey, tree) => kvs.set(scKey(projectKey), tree);

export async function clearProject(projectKey) {
  await kvs.delete(dsKey(projectKey));
  await kvs.delete(scKey(projectKey));
  // Do not leave the agent pointing at a space that no longer has data.
  if ((await kvs.get('settings:activeProject')) === projectKey) await kvs.delete('settings:activeProject');
}

/** The space the Rovo agent / MCP tools work on when none is given. */
export const getActiveProject = () => kvs.get('settings:activeProject');
export const setActiveProject = (projectKey) => kvs.set('settings:activeProject', projectKey);
