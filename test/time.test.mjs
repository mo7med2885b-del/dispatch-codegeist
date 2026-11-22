// Check plain-language time parsing in a few timezones (run: node test/time.test.mjs)
import assert from 'node:assert';
import { parseTime } from '../src/actions.js';
const now = Date.parse('2026-11-23T06:00:00Z'); // 08:00 in Cairo (UTC+2)
assert.strictEqual(parseTime('11:00', 'Africa/Cairo', now), '2026-11-23T09:00:00.000Z');
assert.strictEqual(parseTime('2pm', 'Africa/Cairo', now), '2026-11-23T12:00:00.000Z');
assert.strictEqual(parseTime('11:00', 'America/Los_Angeles', now), '2026-11-22T19:00:00.000Z'); // still Nov 22 in LA
assert.strictEqual(parseTime('+2h', 'UTC', now), '2026-11-23T08:00:00.000Z');
assert.strictEqual(parseTime('in 90 minutes', 'UTC', now), '2026-11-23T07:30:00.000Z');
assert.strictEqual(parseTime('25:00', 'UTC', now), null);
console.log('OK: time parsing');
