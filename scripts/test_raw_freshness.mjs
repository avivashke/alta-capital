// Temp-DB & unit tests for read-only raw_bars freshness monitor (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { evaluateRawBarsFreshness, readRawBarsFreshness, staleThresholdMsForTf } from '../src/raw_freshness.js';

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

const NOW = Date.UTC(2026, 11, 21, 15, 45, 0);

t('empty raw_bars returns verdict=EMPTY with zero counts', () => {
  const res = evaluateRawBarsFreshness([], { now: NOW });
  assert.equal(res.verdict, 'EMPTY');
  assert.equal(res.totalRows, 0);
  assert.equal(res.seriesCount, 0);
});

t('all series within 2*tf + 15m grace returns verdict=FRESH', () => {
  const res = evaluateRawBarsFreshness([
    { symbol: 'BTCUSDT', tf: '15m', bars: 1000, max_ts: NOW - 20 * 60_000, max_ingested: NOW - 60_000 },
    { symbol: 'BTCUSDT', tf: '1h', bars: 1000, max_ts: NOW - 90 * 60_000, max_ingested: NOW - 60_000 },
    { symbol: 'ETHUSDT', tf: '4h', bars: 1000, max_ts: NOW - 5 * 3600_000, max_ingested: NOW - 60_000 },
    { symbol: 'ETHUSDT', tf: '1d', bars: 1000, max_ts: NOW - 24 * 3600_000, max_ingested: NOW - 60_000 },
  ], { now: NOW });
  assert.equal(res.verdict, 'FRESH');
  assert.equal(res.freshCount, 4);
  assert.equal(res.staleCount, 0);
  assert.equal(res.totalRows, 4000);
});

t('series exceeding 2*tf + 15m grace are flagged STALE', () => {
  const res = evaluateRawBarsFreshness([
    { symbol: 'BTCUSDT', tf: '15m', bars: 500, max_ts: NOW - 60 * 60_000, max_ingested: NOW - 60 * 60_000 }, // > 45m -> STALE
    { symbol: 'BTCUSDT', tf: '1d', bars: 500, max_ts: NOW - 24 * 3600_000, max_ingested: NOW - 24 * 3600_000 }, // <= 48.25h -> FRESH
  ], { now: NOW });
  assert.equal(res.verdict, 'STALE');
  assert.equal(res.staleCount, 1);
  assert.equal(res.freshCount, 1);
  assert.equal(res.series[0].status, 'STALE');
  assert.equal(res.series[1].status, 'FRESH');
  assert.equal(staleThresholdMsForTf('15m'), 45 * 60_000);
  assert.equal(staleThresholdMsForTf('4h'), 8 * 3600_000 + 15 * 60_000);
});

t('readRawBarsFreshness reads an isolated temp SQLite DB read-only', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-raw-fresh-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE raw_bars (symbol TEXT, tf TEXT, ts INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL, source TEXT, ingested_at INTEGER, PRIMARY KEY(symbol,tf,ts))`);
  db.prepare(`INSERT INTO raw_bars VALUES (?,?,?,?,?,?,?,?,?,?)`).run('SOLUSDT', '1h', NOW - 3 * 3600_000, 100, 101, 99, 100, 10, 'binance_public', NOW - 3 * 3600_000);
  db.prepare(`INSERT INTO raw_bars VALUES (?,?,?,?,?,?,?,?,?,?)`).run('SOLUSDT', '1d', NOW - 12 * 3600_000, 100, 101, 99, 100, 10, 'binance_public', NOW - 12 * 3600_000);
  db.close();

  try {
    const rep = readRawBarsFreshness({ dbPath, now: NOW });
    assert.equal(rep.verdict, 'STALE');
    assert.equal(rep.totalRows, 2);
    assert.equal(rep.series.find((s) => s.tf === '1h')?.status, 'STALE');
    assert.equal(rep.series.find((s) => s.tf === '1d')?.status, 'FRESH');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
