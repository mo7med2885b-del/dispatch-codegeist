/**
 * Local preview only (http://localhost): fakes the backend with the demo dataset,
 * so the UI can be developed and checked outside Jira. Never used inside Jira.
 */
import { buildDemoDataset } from './engine/seed';

const now = Date.now();
const ds = buildDemoDataset([], now);
ds.teamContext = { ok: true, fetchedAt: new Date(now).toISOString(), byTech: Object.fromEntries(ds.technicians.map((t, i) => [t.id, { outsideOpenItems: i % 3, outsideHours: (i % 3) * 0.5, sample: [], teams: ['Team Pulse', 'Team Atlas'].slice(0, 1 + (i % 2)) }])) };
let lastExecution = null;
let settings = { slaSource: 'demo' };
let nodes = [{ id: 'root', parentId: null, label: 'Today', rules: [], createdBy: 'system' }];
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 150));

export const isLocal = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);

export async function mockCall(name, payload = {}) {
  switch (name) {
    case 'getState':
      return delay({ ready: true, serverNow: new Date().toISOString(), workOrders: ds.workOrders, technicians: ds.technicians, machines: ds.machines, history: ds.history, historyCount: ds.history.length, teamContext: ds.teamContext, nodes, lastExecution, settings, sla: { fetchedAt: null, found: 0 }, limits: { maxDepth: 2, maxChildren: 3 } });
    case 'setTodayRules': nodes = nodes.map((n) => (n.id === 'root' ? { ...n, rules: payload.rules } : n)); return delay(nodes[0]);
    case 'createScenario': { const n = { id: `s${Date.now().toString(36)}`, parentId: payload.parentId, label: payload.label || 'What-if', rules: payload.rules, createdBy: payload.source === 'stress' ? 'stress' : 'user' }; nodes = [...nodes, n]; return delay(n); }
    case 'deleteScenario': nodes = nodes.filter((n) => n.id !== payload.scenarioId); return delay({ removed: 1 });
    case 'executeScenario':
      lastExecution = { at: new Date().toISOString(), scenario: 'Today', lateBefore: 3, lateAfter: 0, changed: 2, failed: 0, undoable: true, changes: [{ key: 'WO-1' }, { key: 'WO-2' }] };
      return delay({ scenario: 'Today', metrics: { before: { late: 3 }, after: { late: 0 } }, results: [] });
    case 'listAssignableUsers': return delay(ds.technicians.map((t, i) => ({ accountId: `acc-${i}`, displayName: t.name })));
    case 'updateSetup':
      for (const p of payload.technicians || []) Object.assign(ds.technicians.find((t) => t.id === p.id), p);
      for (const p of payload.machines || []) Object.assign(ds.machines.find((m) => m.id === p.id), p);
      if (payload.settings) settings = { ...settings, ...payload.settings };
      return delay({ ok: true });
    case 'resetDemo': return delay({ ok: true });
    case 'undoLastExecution':
      lastExecution = { ...lastExecution, undoable: false, undoneAt: new Date().toISOString() };
      return delay({ scenario: 'Today', restored: 2, failed: 0, results: [] });
    default: throw new Error(`mock: ${name} not implemented`);
  }
}
