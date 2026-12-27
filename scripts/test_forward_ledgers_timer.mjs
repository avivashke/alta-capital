// Tests for the server forwardLedgersTimer wiring and cadence helper.
// Static trace + pure logic; no server start, no DB write, no live files touched.
// Run: node --no-warnings scripts/test_forward_ledgers_timer.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  FORWARD_LEDGERS_ENV, FORWARD_LEDGERS_SCRIPT, FORWARD_LEDGERS_INTERVAL_MS,
  forwardLedgersAutoEnabled, shouldRunForwardLedgers,
} from '../src/forward_ledgers_timer.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8').replace(/\r\n/g, '\n');

// ---------- 1. Env gate ----------
assert(FORWARD_LEDGERS_ENV === 'FORWARD_LEDGERS_AUTO' && forwardLedgersAutoEnabled({ FORWARD_LEDGERS_AUTO: '1' }) === true, 'FORWARD_LEDGERS_AUTO=1 enables the timer');
assert(forwardLedgersAutoEnabled({}) === false && forwardLedgersAutoEnabled({ FORWARD_LEDGERS_AUTO: '0' }) === false
  && forwardLedgersAutoEnabled({ FORWARD_LEDGERS_AUTO: 'true' }) === false, 'unset/0/true do not enable the timer (only exact 1)');

// ---------- 2. Cadence decisions ----------
const MON_2200 = Date.UTC(2026, 11, 28, 22, 0, 0); // Monday 22:00 UTC
const SAT_2300 = Date.UTC(2026, 11, 26, 23, 0, 0);
const SUN_2300 = Date.UTC(2026, 11, 27, 23, 0, 0);
const envOn = { FORWARD_LEDGERS_AUTO: '1' };
{
  const d = shouldRunForwardLedgers({ now: SAT_2300, lastUtcDate: null, running: false, env: envOn });
  assert(d.run === false && d.reason === 'weekend', 'Saturday is skipped as weekend');
  const d2 = shouldRunForwardLedgers({ now: SUN_2300, lastUtcDate: null, running: false, env: envOn });
  assert(d2.run === false && d2.reason === 'weekend', 'Sunday is skipped as weekend');
  const d3 = shouldRunForwardLedgers({ now: Date.UTC(2026, 11, 28, 21, 59, 0), lastUtcDate: null, running: false, env: envOn });
  assert(d3.run === false && d3.reason === 'before_close', 'weekday before 22:00 UTC waits for the US close');
  const d4 = shouldRunForwardLedgers({ now: MON_2200, lastUtcDate: null, running: false, env: envOn });
  assert(d4.run === true && d4.today === '2026-12-28', 'weekday at/after 22:00 UTC runs once');
  assert(d4.reason === 'due', 'due decision reports reason due');
  const d5 = shouldRunForwardLedgers({ now: MON_2200 + 60_000, lastUtcDate: '2026-12-28', running: false, env: envOn });
  assert(d5.run === false && d5.reason === 'already_ran', 'same UTC day is not run twice');
  const d6 = shouldRunForwardLedgers({ now: MON_2200 + 86400000, lastUtcDate: '2026-12-28', running: false, env: envOn });
  assert(d6.run === true && d6.today === '2026-12-29', 'next UTC day runs again');
  const d7 = shouldRunForwardLedgers({ now: MON_2200, lastUtcDate: null, running: true, env: envOn });
  assert(d7.run === false && d7.reason === 'running', 'an in-flight run blocks a second start');
  const d8 = shouldRunForwardLedgers({ now: MON_2200, lastUtcDate: null, running: false, env: {} });
  assert(d8.run === false && d8.reason === 'disabled', 'decision is disabled when env gate is off');
}

// ---------- 3. Self-contained scheduler helper behavior ----------
{
  assert(FORWARD_LEDGERS_SCRIPT === 'scripts/asset_ta_forward_ledgers_run.mjs', 'scheduled script is scripts/asset_ta_forward_ledgers_run.mjs');
  assert(FORWARD_LEDGERS_INTERVAL_MS === 60_000, 'timer ticks every 60 seconds');
  // Source-level checks on the server wiring.
  assert(/import\s*\{[^}]*forwardLedgersAutoEnabled[^}]*shouldRunForwardLedgers[^}]*\}\s*from\s*'\.\/src\/forward_ledgers_timer\.js'/.test(serverSrc), 'server imports the forward-ledgers timer helper');
  assert(serverSrc.includes('FORWARD_LEDGERS_ENV'), 'server reads the FORWARD_LEDGERS_AUTO env name from the helper');
  assert(/const\s+FORWARD_LEDGERS_AUTO\s*=\s*forwardLedgersAutoEnabled\(process\.env\)/.test(serverSrc), 'server evaluates the env gate once');
  assert(/const\s+forwardLedgersTimer\s*=\s*FORWARD_LEDGERS_AUTO\s*\?\s*setInterval\(/.test(serverSrc), 'forwardLedgersTimer is created only when the env gate is on');
  assert(serverSrc.includes('shouldRunForwardLedgers({') && serverSrc.includes('lastUtcDate: forwardLedgersJob.lastUtcDate'), 'timer uses the cadence decision and job state');
  assert(serverSrc.includes("scripts', 'asset_ta_forward_ledgers_run.mjs'"), 'timer spawns scripts/asset_ta_forward_ledgers_run.mjs');
  assert(/forwardLedgersJob\.running\s*=\s*true/.test(serverSrc) && /child\.on\('exit',[\s\S]{0,160}forwardLedgersJob\.running\s*=\s*false/.test(serverSrc), 'timer sets the running flag and clears it on child exit');
  assert(/if\s*\(code\s*===\s*0\)\s*forwardLedgersJob\.lastUtcDate\s*=\s*decision\.today/.test(serverSrc), 'lastUtcDate is recorded only after exit code 0');
  assert(/child\.on\('error',[\s\S]{0,160}forwardLedgersJob\.running\s*=\s*false/.test(serverSrc), 'child error resets the running flag');
  assert(/if\s*\(forwardLedgersTimer\)\s*clearInterval\(forwardLedgersTimer\)/.test(serverSrc), 'shutdown clears forwardLedgersTimer');
  const syntax = spawnSync(process.execPath, ['--check', path.join(ROOT, 'server.mjs')], { cwd: ROOT, encoding: 'utf8' });
  assert(syntax.status === 0, 'server.mjs still parses (node --check)');
}

console.log(`\nForward ledgers timer checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
