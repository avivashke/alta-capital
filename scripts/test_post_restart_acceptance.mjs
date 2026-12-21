// Temp-DB & unit tests for verify_post_restart_acceptance.mjs (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readRawBarsFreshness } from '../src/raw_freshness.js';
import { evaluatePostRestartAcceptance } from './verify_post_restart_acceptance.mjs';

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('  PASS', name);
  } catch (err) {
    fail++;
    console.log('  FAIL', name, '-', err.message);
  }
};

const { spec } = JSON.parse(
  fs.readFileSync(new URL('../reports/gann-time-cycle-forward-prereg-dryrun-2026-12-21.json', import.meta.url), 'utf8'),
);
const NOW = Date.UTC(2026, 11, 21, 19, 30, 0);

function makeTempFreshness(tsOffsetMs) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-accept-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE raw_bars (symbol TEXT, tf TEXT, ts INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL, source TEXT, ingested_at INTEGER, PRIMARY KEY(symbol,tf,ts))`);
  const stmt = db.prepare(`INSERT INTO raw_bars VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']) {
    for (const tf of ['15m', '1h', '4h', '1d']) {
      stmt.run(sym, tf, NOW - tsOffsetMs, 100, 105, 95, 102, 10, 'binance_public', NOW - 60_000);
    }
  }
  db.close();
  try {
    return readRawBarsFreshness({ dbPath, now: NOW });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

t('pre-restart state (no ingest log + STALE raw_bars) fails acceptance', () => {
  const rawFreshness = makeTempFreshness(24 * 3600_000); // 24h old -> 15m/1h/4h STALE
  const res = evaluatePostRestartAcceptance({
    health: { ok: true, mode: 'base-server' },
    logText: '[Base Server] Cycle finished in 500ms · total cycles=41500\n',
    rawFreshness,
    spec,
    now: NOW,
  });
  assert.equal(res.ok, false);
  assert.equal(res.checks.healthOk, true);
  assert.equal(res.checks.hookActive, false);
  assert.equal(res.checks.trackedFresh, false);
  assert.equal(res.checks.trackedStaleCount, 12);
});

t('post-restart state (health ok + ingest log + FRESH raw_bars + intact guard) passes acceptance', () => {
  const rawFreshness = makeTempFreshness(10 * 60_000); // 10m old -> all FRESH
  const res = evaluatePostRestartAcceptance({
    health: { ok: true, mode: 'base-server' },
    logText: '[Base Server] raw_bars incremental ingest: datasets=16 bars=3200 errors=0\n',
    rawFreshness,
    spec,
    now: NOW,
  });
  assert.equal(res.ok, true);
  assert.equal(res.checks.healthOk, true);
  assert.equal(res.checks.hookActive, true);
  assert.deepEqual(res.checks.lastIngest, { datasets: 16, bars: 3200, errors: 0 });
  assert.equal(res.checks.trackedFresh, true);
  assert.equal(res.checks.trackedStaleCount, 0);
  assert.equal(res.checks.forwardGuardOk, true);
  assert.equal(res.checks.forwardGuardCode, 'ok');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
