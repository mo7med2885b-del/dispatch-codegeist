// Stand-in for @forge/resolver in Node tests: the package is CommonJS with `exports.default`,
// which Node's ESM import would hand back as a wrapper object. This gives the real class.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export default require('@forge/resolver').default;
