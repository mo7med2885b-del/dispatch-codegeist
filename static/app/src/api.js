import { invoke, rovo, router } from '@forge/bridge';
import { isLocal, mockCall } from './mock';

/** Call a backend resolver; throws with a readable message on failure. */
export async function call(name, payload = {}) {
  if (isLocal) return mockCall(name, payload);
  const res = await invoke(name, payload);
  if (!res || !res.ok) throw new Error(res ? res.error : 'No response from Dispatch backend');
  return res.data;
}

/** Open the Dispatch Rovo agent with a prepared prompt. Returns false if Rovo can't open here. */
export async function askAgent(prompt) {
  try {
    await rovo.open({ type: 'forge', agentKey: 'dispatch-agent', agentName: 'Dispatch', prompt });
    return true;
  } catch (e) {
    return false;
  }
}

export const openIssue = (key) => router.open(`/browse/${key}`);

export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-');
export const fmtDay = (iso) => (iso ? new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
