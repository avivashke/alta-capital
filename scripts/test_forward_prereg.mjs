// Temp-DB tests for forward-ledger pre-registration guard (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildForwardPreregSpec, canonicalSpecHash, verifyForwardEntryGuard } from '../src/forward_prereg.js';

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

const NOW = Date.UTC(2026, 11, 21, 16, 30, 0);
const START_TS = NOW - 8 * 3600_000;

const baseInput = {
  strategyId: 'breakout',
  tf: '4h',
  universe: ['ETHUSDT', 'BTCUSDT'],
  entryRules: { lookback: 20, breakoutAtrMult: 0.5, nextBarOpen: true },
  exitRules: { atrStop: 2.2, rr: 2.4, gapStopFill: true },
  riskParams: { riskPerTrade: 0.01, maxPortfolioDdPct: 15 },
  startAtTs: START_TS,
};
const spec = buildForwardPreregSpec(baseInput);

function withTempRawDb(rows, fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-prereg-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE raw_bars (symbol TEXT, tf TEXT, ts INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL, source TEXT, ingested_at INTEGER, PRIMARY KEY(symbol,tf,ts))`);
  const stmt = db.prepare(`INSERT INTO raw_bars VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const r of rows) stmt.run(r.symbol, r.tf, r.ts, 1500, 1520, 1490, 1510, 100, 'binance_public', r.ingestedAt);
  db.close();
  try {
    fn(dbPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

t('canonicalSpecHash is deterministic regardless of universe/key ordering', () => {
  const h1 = canonicalSpecHash(baseInput);
  const h2 = canonicalSpecHash({
    ...baseInput,
    universe: ['BTCUSDT', 'ETHUSDT'],
    exitRules: { gapStopFill: true, rr: 2.4, atrStop: 2.2 },
  });
  assert.equal(h1, h2);
  assert.equal(spec.specHash, h1);
});

t('rejects entry when raw_bars series is STALE in temp DB', () => {
  withTempRawDb([
    { symbol: 'ETHUSDT', tf: '4h', ts: NOW - 24 * 3600_000, ingestedAt: NOW - 24 * 3600_000 }, // 24h > 8.25h
  ], (dbPath) => {
    const res = verifyForwardEntryGuard({
      spec,
      candidateSpec: baseInput,
      symbol: 'ETHUSDT',
      tf: '4h',
      barTs: NOW - 3600_000,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, false);
    assert.equal(res.code, 'raw_bars_stale');
  });
});

t('rejects entry when candidate rules differ from frozen pre-registration hash', () => {
  withTempRawDb([
    { symbol: 'ETHUSDT', tf: '4h', ts: NOW - 2 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const modified = {
      ...baseInput,
      entryRules: { ...baseInput.entryRules, lookback: 18 },
    };
    const res = verifyForwardEntryGuard({
      spec,
      candidateSpec: modified,
      symbol: 'ETHUSDT',
      tf: '4h',
      barTs: NOW - 3600_000,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, false);
    assert.equal(res.code, 'prereg_hash_mismatch');
  });
});

t('rejects entry before pre-registration startAtTs or outside universe', () => {
  withTempRawDb([
    { symbol: 'ETHUSDT', tf: '4h', ts: NOW - 2 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const pre = verifyForwardEntryGuard({
      spec, candidateSpec: baseInput, symbol: 'ETHUSDT', tf: '4h', barTs: START_TS - 1000, dbPath, now: NOW,
    });
    assert.equal(pre.allow, false);
    assert.equal(pre.code, 'before_prereg_start');

    const oosSym = verifyForwardEntryGuard({
      spec, candidateSpec: baseInput, symbol: 'SOLUSDT', tf: '4h', barTs: NOW, dbPath, now: NOW,
    });
    assert.equal(oosSym.allow, false);
    assert.equal(oosSym.code, 'universe_mismatch');
  });
});

t('allows forward paper entry when spec hash matches, barTs >= startAtTs, and temp raw_bars is FRESH', () => {
  withTempRawDb([
    { symbol: 'ETHUSDT', tf: '4h', ts: NOW - 2 * 3600_000, ingestedAt: NOW - 60_000 },
  ], (dbPath) => {
    const res = verifyForwardEntryGuard({
      spec,
      candidateSpec: baseInput,
      symbol: 'ETHUSDT',
      tf: '4h',
      barTs: NOW - 3600_000,
      dbPath,
      now: NOW,
    });
    assert.equal(res.allow, true);
    assert.equal(res.code, 'ok');
    assert.equal(res.freshnessStatus, 'FRESH');
    assert.equal(res.specHash, spec.specHash);
  });
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
