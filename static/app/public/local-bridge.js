// Local preview only: lets @forge/bridge load on localhost (no effect inside Jira).
if (/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) && !window.__bridge) {
  window.__bridge = { callBridge: function () { return Promise.resolve({}); } };
}
