// Temp-DB tests for scheduled raw_bars ingestion helper & cadence guard (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ingestRawBars, createRawIngestScheduler } from '../src/raw_ingest.js';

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

const mockFetch = async (url) => {
  const rows = [
    [1797800000000, '1500.0', '1510.0', '1495.0', '1505.0', '123.4'],
    [1797803600000, '1505.0', '1520.0', '1500.0', '1518.0', '234.5'],
  ];
  return { ok: true, status: 200, json: async () => rows };
};

await t('ingestRawBars writes bars into isolated temp raw_bars without touching live data/alta.db', async () => {
  const origCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-raw-ingest-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  try {
    process.chdir(tmpDir);
    const res = await ingestRawBars({
      symbols: ['BTCUSDT', 'ETHUSDT'],
      tfs: ['1h'],
      barsPerSeries: 50,
      fetchImpl: mockFetch,
    });
    assert.equal(res.ok, true);
    assert.equal(res.datasets, 2);
    assert.equal(res.bars, 4);
    assert.equal(res.errors.length, 0);

    const db = new DatabaseSync(path.join(tmpDir, 'data', 'alta.db'), { readOnly: true });
    const count = db.prepare('SELECT COUNT(*) AS n FROM raw_bars').get().n;
    const sample = db.prepare("SELECT symbol, tf, close, source FROM raw_bars WHERE symbol='ETHUSDT' ORDER BY ts DESC LIMIT 1").get();
    db.close();
    assert.equal(count, 4);
    assert.equal(sample.close, 1518);
    assert.equal(sample.source, 'binance_public');
  } finally {
    process.chdir(origCwd);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

await t('createRawIngestScheduler enforces cadence and RAW_INGEST_ENABLED=0 disable flag', async () => {
  let calls = 0;
  const sched = createRawIngestScheduler({
    enabled: true,
    intervalMs: 60 * 60_000,
    ingestFn: async () => { calls++; return { ok: true, datasets: 1, bars: 2, errors: [] }; },
  });
  const t0 = 1_797_800_000_000;
  const r1 = await sched.maybeRun({ now: t0 });
  assert.equal(r1.skipped, false);
  assert.equal(calls, 1);

  const r2 = await sched.maybeRun({ now: t0 + 5 * 60_000 });
  assert.equal(r2.skipped, true);
  assert.equal(r2.reason, 'cadence');
  assert.equal(calls, 1);

  const r3 = await sched.maybeRun({ now: t0 + 61 * 60_000 });
  assert.equal(r3.skipped, false);
  assert.equal(calls, 2);

  const disabledSched = createRawIngestScheduler({
    enabled: false,
    ingestFn: async () => { calls++; return { ok: true }; },
  });
  const r4 = await disabledSched.maybeRun({ now: t0 });
  assert.equal(r4.skipped, true);
  assert.equal(r4.reason, 'disabled');
  assert.equal(calls, 2);
});

await t('static trace: server.mjs wires createRawIngestScheduler into runScheduledBaseCron', () => {
  const src = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('createRawIngestScheduler'), 'createRawIngestScheduler missing in server.mjs');
  assert.ok(src.includes('rawIngestScheduler.maybeRun()'), 'rawIngestScheduler.maybeRun() missing in runScheduledBaseCron');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
