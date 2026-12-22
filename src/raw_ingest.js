// Incremental Layer-1 raw_bars ingestion helper (Binance public -> data/alta.db raw_bars).
// Designed to be safe for scheduled base-server execution behind cadence/enable flags.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureLayerSchema, writeRawBars } from './layers.js';

export const DEFAULT_RAW_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'AVAXUSDT', 'DOGEUSDT', 'LINKUSDT', 'XRPUSDT'];
export const DEFAULT_RAW_TFS = ['15m', '1h', '4h', '1d'];
export const DEFAULT_RAW_BASE = 'https://data-api.binance.vision/api/v3/klines';

export async function fetchKlinePage(symbol, tf, limit, endTime, { baseUrl = DEFAULT_RAW_BASE, fetchImpl = fetch } = {}) {
  const url = `${baseUrl}?symbol=${symbol}&interval=${tf}&limit=${limit}${endTime ? `&endTime=${endTime}` : ''}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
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

export async function ingestRawBars({
  db = null,
  symbols = DEFAULT_RAW_SYMBOLS,
  tfs = DEFAULT_RAW_TFS,
  barsPerSeries = 200,
  baseUrl = DEFAULT_RAW_BASE,
  fetchImpl = fetch,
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

  for (const symbol of symbols) {
    for (const tf of tfs) {
      try {
        const bars = await fetchKlinePage(symbol, tf, limit, null, { baseUrl, fetchImpl });
        if (!bars.length) continue;
        writeRawBars(targetDb, symbol, tf, bars, 'binance_public');
        if (writeJsonMirror) {
          await fs.writeFile(
            path.join(outDir, `${symbol}_${tf}.json`),
            JSON.stringify({ symbol, tf, source: 'binance_public', fetchedAt: new Date().toISOString(), bars }),
          );
        }
        datasets += 1;
        totalBars += bars.length;
      } catch (err) {
        errors.push({ symbol, tf, error: err.message });
      }
    }
  }

  return { ok: true, datasets, bars: totalBars, errors };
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
