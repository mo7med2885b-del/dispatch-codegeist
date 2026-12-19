/**
 * Backend for the Dispatch queue page (Custom UI calls these with invoke()).
 * Every call works on the service space the page is opened in.
 */
import Resolver from '@forge/resolver';
import * as service from './service.js';

const resolver = new Resolver();

/** The queue page knows which service space (project) it is in. */
function projectKeyOf(req) {
  const ext = (req.context && req.context.extension) || {};
  const p = ext.project || {};
  const key = p.key || p.id || ext.projectKey || ext.projectId;
  if (!key) throw new Error('Open Dispatch from a service space queue so it knows which space to plan.');
  return String(key);
}

/** Wrap handlers so the UI always gets { ok, data } or { ok:false, error }. */
const safe = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (e) {
    console.error(e);
    // Programming slips (for example a missing field) get a calm message; real reasons pass through.
    const slip = e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError;
    return { ok: false, error: slip ? 'Dispatch could not read that request. Reload the page and try again.' : e.message || String(e) };
  }
};

resolver.define('getState', safe((req) => service.getState(projectKeyOf(req), { refresh: !!(req.payload && req.payload.refresh) })));
resolver.define('seedDemo', safe((req) => service.seedDemo(projectKeyOf(req))));
resolver.define('resetDemo', safe((req) => service.resetDemo(projectKeyOf(req))));
resolver.define('runScenario', safe((req) => service.runScenario(projectKeyOf(req), req.payload.scenarioId)));
// The page may mark a branch as made by the stress test (payload.source = 'stress'). Anything else is a user branch.
// The 'rovo' value is never accepted here: only the agent actions in actions.js can set it.
const createdByOf = (payload) => (payload && payload.source === 'stress' ? 'stress' : 'user');
resolver.define('createScenario', safe((req) => {
  const { source, createdBy, ...rest } = req.payload || {};
  return service.createScenario(projectKeyOf(req), { ...rest, createdBy: createdByOf(req.payload) });
}));
resolver.define('deleteScenario', safe((req) => service.deleteScenario(projectKeyOf(req), req.payload.scenarioId)));
resolver.define('setTodayRules', safe((req) => service.setTodayRules(projectKeyOf(req), req.payload.rules || [])));
resolver.define('updateSetup', safe((req) => service.updateSetup(projectKeyOf(req), req.payload || {})));
resolver.define('listAssignableUsers', safe((req) => service.listAssignableUsers(projectKeyOf(req))));
resolver.define('undoLastExecution', safe((req) => service.undoLastExecution(projectKeyOf(req))));
// payload.goal is optional: balanced (default), fewest-changes, least-overtime or best-match. A bad goal is refused.
resolver.define('executeScenario', safe((req) => service.executeScenario(projectKeyOf(req), req.payload.scenarioId, req.context.accountId, { goal: req.payload.goal })));

export const handler = resolver.getDefinitions();

// Rovo agent actions + MCP tools live in actions.js
export { overview, simulate, explain, execute, undo, stressTest } from './actions.js';
