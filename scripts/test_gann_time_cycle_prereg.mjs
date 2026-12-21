// Temp-DB tests for gann_time_cycle (90486dd) dry-run pre-registration spec.
// Proves verifyForwardEntryGuard rejects while raw_bars is STALE (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { canonicalSpecHash, verifyForwardEntryGuard } from '../src/forward_prereg.js';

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

const NOW = Date.UTC(2026, 11, 21, 17, 25, 0);

function withTempRawDb(rows, fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-gann-prereg-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE raw_bars (symbol TEXT, tf TEXT, ts INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL, source TEXT, ingested_at INTEGER, PRIMARY KEY(symbol,tf,ts))`);
  const stmt = db.prepare(`INSERT INTO raw_bars VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const r of rows) stmt.run(r.symbol, r.tf, r.ts, 46000, 46500, 45800, 46200, 100, 'binance_public', r.ingestedAt);
  db.close();
  try {
    fn(dbPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

t('dry-run spec matches its canonical SHA-256 specHash and 90486dd frozen flags', () => {
  assert.equal(spec.strategyId, 'gann_time_cycle');
  assert.equal(spec.paperOnly, true);
  assert.equal(spec.entryRules.volTarget, true);
  assert.equal(spec.entryRules.nextBarOpen, true);
  assert.equal(spec.exitRules.gapStopFill, true);
  assert.equal(canonicalSpecHash(spec), spec.specHash);
});

t('rejects gann_time_cycle entry when temp raw_bars 1d is STALE (>48.25h)', () => {
  withTempRawDb([
    { symbol: 'BTCUSDT', tf: '1d', ts: NOW - 60 * 3600_000, ingestedAt: NOW - 60 * 3600_000 },
  ], (dbPath) => {
    const res = verifyForwardEntryGuard({
      spec,
      candidateSpec: spec,
      symbol: 'BTCUSDT',
      tf: '1d',
      barTs: NOW,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, false);
    assert.equal(res.code, 'raw_bars_stale');
  });
});

t('rejects gann_time_cycle entry if volTarget is disabled after pre-registration', () => {
  withTempRawDb([
    { symbol: 'BTCUSDT', tf: '1d', ts: NOW - 12 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const tampered = { ...spec, entryRules: { ...spec.entryRules, volTarget: false } };
    const res = verifyForwardEntryGuard({
      spec,
      candidateSpec: tampered,
      symbol: 'BTCUSDT',
      tf: '1d',
      barTs: NOW,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, false);
    assert.equal(res.code, 'prereg_hash_mismatch');
  });
});

t('allows gann_time_cycle entry when temp raw_bars is FRESH and spec hash matches', () => {
  withTempRawDb([
    { symbol: 'BTCUSDT', tf: '1d', ts: NOW - 12 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const res = verifyForwardEntryGuard({
      spec,
      candidateSpec: spec,
      symbol: 'BTCUSDT',
      tf: '1d',
      barTs: NOW,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, true);
    assert.equal(res.code, 'ok');
    assert.equal(res.freshnessStatus, 'FRESH');
  });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
