/**
 * App storage (Forge KVS): one dataset and one scenario tree per service space.
 */
import { kvs } from '@forge/kvs';

const dsKey = (p) => `dataset:${p}`;
const scKey = (p) => `scenarios:${p}`;
const seedKey = (p) => `seedprogress:${p}`;

export const getDataset = (projectKey) => kvs.get(dsKey(projectKey));
export const saveDataset = (projectKey, ds) => kvs.set(dsKey(projectKey), ds);
export const getScenarios = async (projectKey) => (await kvs.get(scKey(projectKey))) || null;
export const saveScenarios = (projectKey, tree) => kvs.set(scKey(projectKey), tree);

/** Progress of a demo load that is still running (or was interrupted): which tickets exist already. */
export const getSeedProgress = async (projectKey) => (await kvs.get(seedKey(projectKey))) || null;
export const saveSeedProgress = (projectKey, progress) => kvs.set(seedKey(projectKey), progress);
export const clearSeedProgress = (projectKey) => kvs.delete(seedKey(projectKey));

export async function clearProject(projectKey) {
  await kvs.delete(dsKey(projectKey));
  await kvs.delete(scKey(projectKey));
  await kvs.delete(seedKey(projectKey));
  // Do not leave the agent pointing at a space that no longer has data.
  if ((await kvs.get('settings:activeProject')) === projectKey) await kvs.delete('settings:activeProject');
}

/** The space the Rovo agent / MCP tools work on when none is given. */
export const getActiveProject = () => kvs.get('settings:activeProject');
export const setActiveProject = (projectKey) => kvs.set('settings:activeProject', projectKey);
