// Node module-resolution hook: redirects the Forge packages to local stubs so the
// service layer can be tested with no network and no Forge runtime.
// Used by test/service-*.test.mjs through service-harness.mjs.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@forge/api') return { url: new URL('./service-stub-api.mjs', import.meta.url).href, shortCircuit: true };
  if (specifier === '@forge/kvs') return { url: new URL('./service-stub-kvs.mjs', import.meta.url).href, shortCircuit: true };
  if (specifier === '@forge/resolver') return { url: new URL('./service-stub-resolver.mjs', import.meta.url).href, shortCircuit: true };
  return nextResolve(specifier, context);
}
