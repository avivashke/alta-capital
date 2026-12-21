// Read-only freshness monitor for Layer-1 raw_bars in data/alta.db.
import { DatabaseSync } from 'node:sqlite';

export const RAW_TF_MS = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
  '1w': 7 * 24 * 60 * 60_000,
};

export function staleThresholdMsForTf(tf, { multiplier = 2, graceMs = 15 * 60_000 } = {}) {
  const tfMs = RAW_TF_MS[tf] || RAW_TF_MS['1h'];
  return tfMs * multiplier + graceMs;
}

export function evaluateRawBarsFreshness(rows = [], { now = Date.now(), multiplier = 2, graceMs = 15 * 60_000 } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      at: new Date(now).toISOString(),
      verdict: 'EMPTY',
      totalRows: 0,
      seriesCount: 0,
      freshCount: 0,
      staleCount: 0,
      series: [],
    };
  }

  let totalRows = 0;
  let freshCount = 0;
  let staleCount = 0;

  const series = rows.map((r) => {
    const tfMs = RAW_TF_MS[r.tf] || RAW_TF_MS['1h'];
    const thresholdMs = staleThresholdMsForTf(r.tf, { multiplier, graceMs });
    const maxTs = Number(r.max_ts) || 0;
    const maxIngested = Number(r.max_ingested) || 0;
    const barAgeMs = Math.max(0, now - maxTs);
    const ingestAgeMs = maxIngested > 0 ? Math.max(0, now - maxIngested) : null;
    const status = maxTs > 0 && barAgeMs <= thresholdMs ? 'FRESH' : 'STALE';
    totalRows += Number(r.bars) || 0;
    if (status === 'FRESH') freshCount += 1;
    else staleCount += 1;
    return {
      symbol: r.symbol,
      tf: r.tf,
      bars: Number(r.bars) || 0,
      lastBarIso: maxTs > 0 ? new Date(maxTs).toISOString() : null,
      lastIngestedIso: maxIngested > 0 ? new Date(maxIngested).toISOString() : null,
      cadenceHours: +(tfMs / 3600_000).toFixed(2),
      barAgeHours: +(barAgeMs / 3600_000).toFixed(2),
      thresholdHours: +(thresholdMs / 3600_000).toFixed(2),
      ingestAgeHours: ingestAgeMs != null ? +(ingestAgeMs / 3600_000).toFixed(2) : null,
      status,
    };
  });

  const verdict = staleCount === 0 ? 'FRESH' : 'STALE';
  return {
    at: new Date(now).toISOString(),
    verdict,
    totalRows,
    seriesCount: series.length,
    freshCount,
    staleCount,
    series,
  };
}

export function readRawBarsFreshness({ dbPath = 'data/alta.db', now = Date.now(), multiplier = 2, graceMs = 15 * 60_000 } = {}) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const hasTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='raw_bars'`).get();
    if (!hasTable) return evaluateRawBarsFreshness([], { now, multiplier, graceMs });
    const rows = db.prepare(`
      SELECT symbol, tf, COUNT(*) AS bars, MAX(ts) AS max_ts, MAX(ingested_at) AS max_ingested
      FROM raw_bars
      GROUP BY symbol, tf
      ORDER BY symbol ASC, tf ASC
    `).all();
    return evaluateRawBarsFreshness(rows, { now, multiplier, graceMs });
  } finally {
    db.close();
  }
}
