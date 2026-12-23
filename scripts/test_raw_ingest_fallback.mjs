// Temp-DB tests for Binance -> Bybit fallback in raw_bars ingest and per-dataset manifest provenance (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ingestRawBars, fetchBybitKlinePage, BYBIT_INTERVALS } from '../src/raw_ingest.js';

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

const maxDiffPct = (a, b) => Math.abs(a - b) / Math.abs(a) * 100;

const binanceRows = [
  ['1797800000000', '1500.0', '1510.0', '1495.0', '1505.0', '123.4'],
  ['1797803600000', '1505.0', '1520.0', '1500.0', '1518.0', '234.5'],
];
// Bybit returns newest first and has an extra turnover column.
const bybitRows = [
  ['1797803600000', '1505.0', '1520.0', '1500.0', '1518.0', '234.5', '355600.0'],
  ['1797800000000', '1500.0', '1510.0', '1495.0', '1505.0', '123.4', '186200.0'],
];
const binanceMock = (rows = binanceRows) => async () => ({ ok: true, status: 200, json: async () => rows });
const bybitMock = (rows = bybitRows) => async (url) => {
  assert.ok(String(url).includes('api.bybit.com') && String(url).includes('category=spot'));
  return { ok: true, status: 200, json: async () => ({ retCode: 0, retMsg: 'OK', result: { list: rows } }) };
};
const http418Mock = async () => ({ ok: false, status: 418, json: async () => ({ code: -1003, msg: 'IP banned' }) });
const http418JsonMock = async () => ({ ok: true, status: 200, json: async () => ({ code: -1003, msg: 'IP banned' }) });

// ensureLayerSchema caches one DB handle, so all tests share one isolated temp workspace.
const origCwd = process.cwd();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-raw-ingest-'));
fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
process.chdir(tmpDir);
const manifestPath = path.join(tmpDir, 'data', 'raw', '_manifest.json');
const readManifest = () => JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

await t('ingestRawBars writes Binance bars into isolated temp raw_bars + manifest with source=binance', async () => {
  const res = await ingestRawBars({
    symbols: ['BTCUSDT', 'ETHUSDT'],
    tfs: ['1h'],
    barsPerSeries: 50,
    fetchImpl: binanceMock(),
    fallbackFetchImpl: bybitMock(),
  });
  assert.equal(res.ok, true);
  assert.equal(res.datasets, 2);
  assert.equal(res.bars, 4);
  assert.equal(res.errors.length, 0);
  assert.equal(res.sources.binance, 2);
  assert.equal(res.sources.bybit, 0);

  const db = new DatabaseSync(path.join(tmpDir, 'data', 'alta.db'), { readOnly: true });
  const count = db.prepare("SELECT COUNT(*) AS n FROM raw_bars WHERE symbol IN ('BTCUSDT','ETHUSDT') AND tf='1h'").get().n;
  const sample = db.prepare("SELECT symbol, tf, close, source FROM raw_bars WHERE symbol='ETHUSDT' ORDER BY ts DESC LIMIT 1").get();
  db.close();
  assert.equal(count, 4);
  assert.equal(sample.close, 1518);
  assert.equal(sample.source, 'binance_public');

  const manifest = readManifest();
  const eth = manifest.datasets.filter((d) => d.symbol === 'ETHUSDT');
  assert.equal(eth.length, 1);
  assert.equal(eth[0].source, 'binance');
  assert.ok(manifest.fallbackSource.includes('bybit'));
});

await t('fallback kicks in on Binance HTTP 418 (code -1003): Bybit serves bars, source recorded in DB + manifest + JSON mirror', async () => {
  const res = await ingestRawBars({
    symbols: ['SOLUSDT'],
    tfs: ['1h', '4h'],
    barsPerSeries: 50,
    writeJsonMirror: true,
    fetchImpl: http418Mock,
    fallbackFetchImpl: bybitMock(),
  });
  assert.equal(res.ok, true);
  assert.equal(res.datasets, 2);
  assert.equal(res.errors.length, 0);
  assert.equal(res.sources.bybit, 2);
  assert.equal(res.sources.binance, 0);

  const db = new DatabaseSync(path.join(tmpDir, 'data', 'alta.db'), { readOnly: true });
  const rows = db.prepare("SELECT ts, source FROM raw_bars WHERE symbol='SOLUSDT' AND tf='4h' ORDER BY ts ASC").all();
  db.close();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.source === 'bybit_public'));
  assert.ok(rows[0].ts < rows[1].ts, 'bars must be ascending');

  const sol = readManifest().datasets.filter((d) => d.symbol === 'SOLUSDT');
  assert.equal(sol.length, 2);
  assert.ok(sol.every((d) => d.source === 'bybit'));
  const sol4h = sol.find((d) => d.tf === '4h');
  assert.equal(sol4h.firstTs, 1797800000000);
  assert.equal(sol4h.lastTs, 1797803600000);
  const mirror = JSON.parse(fs.readFileSync(path.join(tmpDir, 'data', 'raw', 'SOLUSDT_4h.json'), 'utf8'));
  assert.equal(mirror.source, 'bybit_public');
  assert.ok(mirror.bars[0].t < mirror.bars[1].t);
});

await t('fallback also triggers when Binance returns JSON code -1003 or a network error', async () => {
  const r1 = await ingestRawBars({ symbols: ['AVAXUSDT'], tfs: ['15m'], barsPerSeries: 20, fetchImpl: http418JsonMock, fallbackFetchImpl: bybitMock() });
  assert.equal(r1.errors.length, 0);
  assert.equal(r1.sources.bybit, 1);

  const netErr = async () => { throw new Error('fetch failed'); };
  const r2 = await ingestRawBars({ symbols: ['DOGEUSDT'], tfs: ['1d'], barsPerSeries: 20, fetchImpl: netErr, fallbackFetchImpl: bybitMock() });
  assert.equal(r2.errors.length, 0);
  assert.equal(r2.sources.bybit, 1);
});

await t('when both sources fail the error lists both messages; fallbackEnabled=false keeps Binance-only errors', async () => {
  const both = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const r1 = await ingestRawBars({ symbols: ['LINKUSDT'], tfs: ['1h'], barsPerSeries: 20, fetchImpl: http418Mock, fallbackFetchImpl: both });
  assert.equal(r1.datasets, 0);
  assert.equal(r1.errors.length, 1);
  assert.ok(r1.errors[0].error.includes('binance: HTTP 418'));
  assert.ok(r1.errors[0].error.includes('bybit: HTTP 503'));

  const r2 = await ingestRawBars({ symbols: ['XRPUSDT'], tfs: ['1h'], barsPerSeries: 20, fetchImpl: http418Mock, fallbackFetchImpl: bybitMock(), fallbackEnabled: false, });
  assert.equal(r2.datasets, 0);
  assert.equal(r2.errors.length, 1);
  assert.equal(r2.errors[0].error, 'HTTP 418');
});

await t('fetchBybitKlinePage maps all 4 timeframes, sorts ascending, and rejects a Bybit retCode error', async () => {
  assert.deepEqual(['15m', '1h', '4h', '1d'].map((tf) => BYBIT_INTERVALS[tf]), ['15', '60', '240', 'D']);
  const bars = await fetchBybitKlinePage('BTCUSDT', '4h', 200, { fetchImpl: bybitMock() });
  assert.equal(bars.length, 2);
  assert.ok(bars[0].t < bars[1].t);
  assert.equal(bars[0].c, 1505);
  assert.ok(maxDiffPct(bars[1].c, 1518) < 1e-9);

  const errMock = async () => ({ ok: true, status: 200, json: async () => ({ retCode: 10001, retMsg: 'bad param' }) });
  let msg = '';
  try { await fetchBybitKlinePage('BTCUSDT', '4h', 20, { fetchImpl: errMock }); } catch (e) { msg = e.message; }
  assert.ok(msg.includes('Bybit retCode 10001'), 'expected Bybit retCode error, got: ' + msg);
});

await t('manifest keeps source per dataset across runs', async () => {
  const bySym = Object.fromEntries(readManifest().datasets.map((d) => [d.symbol, d.source]));
  assert.equal(bySym.BTCUSDT, 'binance');
  assert.equal(bySym.ETHUSDT, 'binance');
  assert.equal(bySym.SOLUSDT, 'bybit');
  assert.equal(bySym.AVAXUSDT, 'bybit');
  assert.equal(bySym.DOGEUSDT, 'bybit');
});

process.chdir(origCwd);
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
