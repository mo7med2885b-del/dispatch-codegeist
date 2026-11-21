// Copies the deterministic engine (src/engine) into the UI so plans compute instantly in the browser.
// The server keeps the same files for the Rovo actions and Execute, so both always agree.
const fs = require('fs');
const path = require('path');
const from = path.join(__dirname, '..', '..', '..', 'src', 'engine');
const to = path.join(__dirname, '..', 'src', 'engine');
fs.mkdirSync(to, { recursive: true });
for (const f of fs.readdirSync(from).filter((f) => f.endsWith('.js'))) {
  fs.copyFileSync(path.join(from, f), path.join(to, f));
}
console.log('engine copied to UI');
// Demo dataset generator too (used only by the local preview mock on localhost).
fs.copyFileSync(path.join(__dirname, '..', '..', '..', 'src', 'data', 'seed.js'), path.join(to, 'seed.js'));
