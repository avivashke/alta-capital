// Temp-DB tests for gann_time_cycle amendment spec (zero writes to data/alta.db).
// Proves verifyForwardEntryGuard rejects the old 9ebb599 hash for the amended 90486dd rules.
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

const oldDoc = JSON.parse(
  fs.readFileSync(new URL('../reports/gann-time-cycle-forward-prereg-dryrun-2026-12-21.json', import.meta.url), 'utf8'),
);
const amendDoc = JSON.parse(
  fs.readFileSync(new URL('../reports/gann-time-cycle-forward-prereg-amendment-2026-12-21.json', import.meta.url), 'utf8'),
);

const NOW = Date.UTC(2026, 11, 21, 20, 20, 0);

function withTempRawDb(rows, fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-amend-'));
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

t('amended spec encodes exact 90486dd baseParams and differs from old 9ebb599 hash', () => {
  const s = amendDoc.spec;
  assert.equal(s.entryRules.cycle, 191);
  assert.equal(s.entryRules.mom, 18);
  assert.equal(s.entryRules.emaFast, 18);
  assert.equal(s.entryRules.emaSlow, 77);
  assert.equal(s.exitRules.atrStop, 2.4);
  assert.equal(s.exitRules.rr, 2.7);
  assert.equal(s.riskParams.minClosedTrades, 30);
  assert.equal(canonicalSpecHash(s), s.specHash);
  assert.notEqual(s.specHash, oldDoc.spec.specHash);
  assert.equal(amendDoc.supersedesSpecHash, oldDoc.spec.specHash);
});

t('guard rejects old 9ebb599 specHash when amended 90486dd rules are supplied', () => {
  withTempRawDb([
    { symbol: 'BTCUSDT', tf: '1d', ts: NOW - 12 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const res = verifyForwardEntryGuard({
      spec: oldDoc.spec,
      candidateSpec: amendDoc.spec,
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

t('guard accepts amended spec with its own specHash when temp raw_bars is FRESH', () => {
  withTempRawDb([
    { symbol: 'BTCUSDT', tf: '1d', ts: NOW - 12 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const res = verifyForwardEntryGuard({
      spec: amendDoc.spec,
      candidateSpec: amendDoc.spec,
      symbol: 'BTCUSDT',
      tf: '1d',
      barTs: NOW,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, true);
    assert.equal(res.code, 'ok');
    assert.equal(res.specHash, amendDoc.spec.specHash);
  });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
