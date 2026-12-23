// Incremental Layer-1 raw_bars ingestion helper (Binance public primary, Bybit public fallback -> data/alta.db raw_bars).
// Designed to be safe for scheduled base-server execution behind cadence/enable flags.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureLayerSchema, writeRawBars } from './layers.js';

export const DEFAULT_RAW_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'AVAXUSDT', 'DOGEUSDT', 'LINKUSDT', 'XRPUSDT'];
export const DEFAULT_RAW_TFS = ['15m', '1h', '4h', '1d'];
export const DEFAULT_RAW_BASE = 'https://data-api.binance.vision/api/v3/klines';
export const DEFAULT_FALLBACK_BASE = 'https://api.bybit.com/v5/market/kline';
export const BYBIT_INTERVALS = {
  '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30',
  '1h': '60', '2h': '120', '4h': '240', '6h': '360', '12h': '720',
  '1d': 'D', '1w': 'W',
};
export const SOURCE_LABELS = { binance: 'binance_public', bybit: 'bybit_public' };

export async function fetchKlinePage(symbol, tf, limit, endTime, { baseUrl = DEFAULT_RAW_BASE, fetchImpl = fetch } = {}) {
  const url = `${baseUrl}?symbol=${symbol}&interval=${tf}&limit=${limit}${endTime ? `&endTime=${endTime}` : ''}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      if (rows && !Array.isArray(rows) && Number(rows.code) < 0) {
        throw new Error(`Binance code ${rows.code}: ${rows.msg || 'unknown'}`);
      }
      return (Array.isArray(rows) ? rows : []).map((k) => ({
        t: Number(k[0]), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5],
      })).filter((b) => Number.isFinite(b.t) && b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0);
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  return [];
}

// Bybit v5 public REST klines (spot, no API key). Returns Binance-compatible ascending bars:
// fields [startTime, open, high, low, close, volume, turnover] -> { t, o, h, l, c, v }.
export async function fetchBybitKlinePage(symbol, tf, limit, { baseUrl = DEFAULT_FALLBACK_BASE, fetchImpl = fetch } = {}) {
  const interval = BYBIT_INTERVALS[tf];
  if (!interval) throw new Error(`unsupported tf for Bybit fallback: ${tf}`);
  const cap = Math.min(1000, Math.max(1, Number(limit) || 200));
  const url = `${baseUrl}?category=spot&symbol=${symbol}&interval=${interval}&limit=${cap}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (Number(json?.retCode) !== 0) {
        throw new Error(`Bybit retCode ${json?.retCode}: ${json?.retMsg || 'unknown'}`);
      }
      const rows = Array.isArray(json?.result?.list) ? json.result.list : [];
      return rows.map((k) => ({
        t: Number(k[0]), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5],
      })).filter((b) => Number.isFinite(b.t) && b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0)
        .sort((a, b) => a.t - b.t);
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  return [];
}

async function readManifest(manifestPath) {
  try {
    const prev = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    if (prev && Array.isArray(prev.datasets)) return prev;
  } catch { /* no manifest yet */ }
  return null;
}

async function writeManifest(manifestPath, manifest) {
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
}

export async function ingestRawBars({
  db = null,
  symbols = DEFAULT_RAW_SYMBOLS,
  tfs = DEFAULT_RAW_TFS,
  barsPerSeries = 200,
  baseUrl = DEFAULT_RAW_BASE,
  fetchImpl = fetch,
  fallbackBaseUrl = DEFAULT_FALLBACK_BASE,
  fallbackFetchImpl = fetch,
  fallbackEnabled = process.env.RAW_INGEST_FALLBACK !== '0',
  writeJsonMirror = false,
  outDir = path.join(process.cwd(), 'data', 'raw'),
} = {}) {
  const targetDb = db || await ensureLayerSchema();
  if (!targetDb) return { ok: false, reason: 'sqlite-unavailable', datasets: 0, bars: 0, errors: [] };

  const limit = Math.min(1000, Math.max(20, Number(barsPerSeries) || 200));
  if (writeJsonMirror) await fs.mkdir(outDir, { recursive: true });

  let datasets = 0;
  let totalBars = 0;
  const errors = [];
  const sources = { binance: 0, bybit: 0 };
  const manifestPath = path.join(outDir, '_manifest.json');
  const prevManifest = await readManifest(manifestPath);
  const datasetMap = new Map();
  if (prevManifest) {
    for (const d of prevManifest.datasets) {
      if (d && d.symbol && d.tf) datasetMap.set(`${d.symbol}|${d.tf}`, d);
    }
  }

  for (const symbol of symbols) {
    for (const tf of tfs) {
      let bars = [];
      let usedSource = null;
      try {
        bars = await fetchKlinePage(symbol, tf, limit, null, { baseUrl, fetchImpl });
        if (bars.length) usedSource = 'binance';
      } catch (primaryErr) {
        if (!fallbackEnabled) {
          errors.push({ symbol, tf, error: primaryErr.message });
          continue;
        }
        try {
          bars = await fetchBybitKlinePage(symbol, tf, limit, { baseUrl: fallbackBaseUrl, fetchImpl: fallbackFetchImpl });
          if (!bars.length) throw new Error('empty response');
          usedSource = 'bybit';
        } catch (fallbackErr) {
          errors.push({ symbol, tf, error: `binance: ${primaryErr.message}; bybit: ${fallbackErr.message}` });
          continue;
        }
      }
      if (!bars.length) {
        if (!fallbackEnabled) continue;
        // Primary answered but gave no usable bars: try the fallback before giving up.
        try {
          bars = await fetchBybitKlinePage(symbol, tf, limit, { baseUrl: fallbackBaseUrl, fetchImpl: fallbackFetchImpl });
          if (bars.length) usedSource = 'bybit';
        } catch { /* treat as empty; skip below */ }
        if (!bars.length) continue;
      }
      const sourceLabel = SOURCE_LABELS[usedSource] || 'binance_public';
      try {
        writeRawBars(targetDb, symbol, tf, bars, sourceLabel);
      } catch (err) {
        errors.push({ symbol, tf, error: `write: ${err.message}` });
        continue;
      }
      const file = `${symbol}_${tf}.json`;
      if (writeJsonMirror) {
        await fs.writeFile(
          path.join(outDir, file),
          JSON.stringify({ symbol, tf, source: sourceLabel, fetchedAt: new Date().toISOString(), bars }),
        );
      }
      datasetMap.set(`${symbol}|${tf}`, {
        symbol, tf, file, bars: bars.length, firstTs: bars[0].t, lastTs: bars[bars.length - 1].t, source: usedSource,
      });
      sources[usedSource] = (sources[usedSource] || 0) + 1;
      datasets += 1;
      totalBars += bars.length;
    }
  }

  const manifest = {
    updatedAt: new Date().toISOString(),
    source: baseUrl,
    fallbackSource: fallbackBaseUrl,
    datasets: [...datasetMap.values()],
  };
  try {
    await writeManifest(manifestPath, manifest);
  } catch (err) {
    errors.push({ symbol: '*', tf: '*', error: `manifest: ${err.message}` });
  }

  return { ok: true, datasets, bars: totalBars, errors, sources };
}

export function createRawIngestScheduler({
  enabled = process.env.RAW_INGEST_ENABLED !== '0',
  intervalMs = Math.max(60_000, Number(process.env.RAW_INGEST_INTERVAL_MS) || 60 * 60_000),
  barsPerSeries = Math.max(50, Number(process.env.RAW_INGEST_BARS) || 200),
  ingestFn = ingestRawBars,
} = {}) {
  let lastRunAt = 0;
  let running = false;
  return {
    get status() { return { enabled, intervalMs, lastRunAt, running }; },
    async maybeRun({ now = Date.now(), force = false, ...overrides } = {}) {
      if (!enabled) return { skipped: true, reason: 'disabled' };
      if (running) return { skipped: true, reason: 'busy' };
      if (!force && lastRunAt > 0 && now - lastRunAt < intervalMs) {
        return { skipped: true, reason: 'cadence' };
      }
      running = true;
      try {
        const res = await ingestFn({ barsPerSeries, ...overrides });
        if (res?.ok) lastRunAt = now;
        return { skipped: false, ...res };
      } finally {
        running = false;
      }
    },
  };
}
