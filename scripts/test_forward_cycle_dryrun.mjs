// Temp-DB dry-run simulation of the first forward-ledger cycle with synthetic fresh bars.
// Zero writes to data/alta.db; proves ingest -> freshness -> prereg guard -> order_log/forward entry.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ingestRawBars, createRawIngestScheduler } from '../src/raw_ingest.js';
import { readRawBarsFreshness } from '../src/raw_freshness.js';
import { verifyForwardEntryGuard } from '../src/forward_prereg.js';
import { logOrder } from '../src/layers.js';

let pass = 0;
let fail = 0;
const t = async (name, fn) => {
  try {
    await fn();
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

const NOW = Date.UTC(2026, 11, 21, 18, 45, 0);
const mockFetch = async () => ({
  ok: true,
  status: 200,
  json: async () => [
    [NOW - 24 * 3600_000, '46000', '46500', '45800', '46200', '120'],
    [NOW - 3600_000, '46200', '46800', '46100', '46650', '145'],
  ],
});

await t('temp-DB dry-run: synthetic fresh ingest -> freshness=FRESH -> prereg guard -> forward entry + order_log', async () => {
  const origCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-fwd-cycle-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  const tempDbPath = path.join(tmpDir, 'data', 'alta.db');

  try {
    process.chdir(tmpDir);

    // 1. Scheduled raw_bars ingest into temp DB
    const sched = createRawIngestScheduler({
      enabled: true,
      intervalMs: 60 * 60_000,
      ingestFn: (opts) => ingestRawBars({ symbols: ['BTCUSDT', 'ETHUSDT'], tfs: ['1d'], fetchImpl: mockFetch, ...opts }),
    });
    const ing = await sched.maybeRun({ now: NOW });
    assert.equal(ing.skipped, false);
    assert.equal(ing.ok, true);
    assert.equal(ing.bars, 4);

    // 2. Freshness check on temp DB
    const fresh = readRawBarsFreshness({ dbPath: tempDbPath, now: NOW });
    assert.equal(fresh.verdict, 'FRESH');
    assert.equal(fresh.freshCount, 2);

    // 3. Reject pre-startAtTs bar (no backfill)
    const preBar = verifyForwardEntryGuard({
      spec, candidateSpec: spec, symbol: 'BTCUSDT', tf: '1d', barTs: spec.startAtTs - 60_000, rawFreshness: fresh, now: NOW,
    });
    assert.equal(preBar.allow, false);
    assert.equal(preBar.code, 'before_prereg_start');

    // 4. Reject tampered specHash
    const badHash = verifyForwardEntryGuard({
      spec, candidateSpec: { ...spec, exitRules: { ...spec.exitRules, rr: 3.0 } }, symbol: 'BTCUSDT', tf: '1d', barTs: NOW - 3600_000, rawFreshness: fresh, now: NOW,
    });
    assert.equal(badHash.allow, false);
    assert.equal(badHash.code, 'prereg_hash_mismatch');

    // 5. Allow valid forward bar and record order_log + forward_ledger row in temp DB
    const barTs = NOW - 3600_000;
    const allow = verifyForwardEntryGuard({
      spec, candidateSpec: spec, symbol: 'BTCUSDT', tf: '1d', barTs, rawFreshness: fresh, now: NOW,
    });
    assert.equal(allow.allow, true);
    assert.equal(allow.specHash, spec.specHash);

    const logged = await logOrder({
      intentId: `fwd:${spec.strategyId}:BTCUSDT:${barTs}:1`,
      deskId: 'gann_time_cycle_1d_prereg',
      symbol: 'BTCUSDT',
      side: 'buy',
      qty: 0.1,
      price: 46650,
      status: 'filled',
      broker: 'paper',
      payload: { specHash: spec.specHash, startAtTs: spec.startAtTs, barTs, forwardDryRun: true },
      ts: NOW,
    });
    assert.equal(logged, true);

    const db = new DatabaseSync(tempDbPath);
    db.exec(`CREATE TABLE IF NOT EXISTS forward_ledger (id TEXT PRIMARY KEY, strategy_id TEXT, spec_hash TEXT, start_at_ts INTEGER, bar_ts INTEGER, symbol TEXT, qty REAL, price REAL)`);
    db.prepare(`INSERT INTO forward_ledger VALUES (?,?,?,?,?,?,?,?)`).run('fwd_1', spec.strategyId, spec.specHash, spec.startAtTs, barTs, 'BTCUSDT', 0.1, 46650);
    const ord = db.prepare(`SELECT status, json_extract(payload,'$.specHash') AS sh, json_extract(payload,'$.barTs') AS bt FROM order_log`).get();
    const fwd = db.prepare(`SELECT COUNT(*) AS n, MIN(bar_ts) AS min_bt, spec_hash FROM forward_ledger`).get();
    db.close();

    assert.equal(ord.status, 'filled');
    assert.equal(ord.sh, spec.specHash);
    assert.ok(ord.bt >= spec.startAtTs);
    assert.equal(fwd.n, 1);
    assert.ok(fwd.min_bt >= spec.startAtTs);
    assert.equal(fwd.spec_hash, spec.specHash);
  } finally {
    process.chdir(origCwd);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
