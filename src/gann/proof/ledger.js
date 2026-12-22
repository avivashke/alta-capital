// Append-only SQLite Forecast Ledger & Causal Out-of-Sample Scorer (src/gann/proof/ledger.js).
// Implements Section 7 of reports/gann-programme-plan-2026-12-21.md:
// - gann_forecast_ledger (immutable point-in-time forecasts with BEFORE UPDATE/DELETE triggers)
// - gann_forecast_scores (causal OOS resolution once latestClosedBarTs >= target_end_ts)
import crypto from 'node:crypto';
import { stableStringify } from '../../gann_proof_engine.js';

export const FORECAST_LEDGER_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS gann_forecast_ledger (
  forecast_id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL,
  claim_hash TEXT NOT NULL,
  symbol TEXT NOT NULL,
  tf TEXT NOT NULL,
  issued_at_ts INTEGER NOT NULL,
  decision_bar_ts INTEGER NOT NULL,
  target_start_ts INTEGER NOT NULL,
  target_end_ts INTEGER NOT NULL,
  prediction_type TEXT NOT NULL,
  direction INTEGER DEFAULT 0,
  target_price REAL,
  tolerance_pct REAL DEFAULT 0,
  payload_json TEXT,
  entry_sha256 TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_gann_forecast_no_update
BEFORE UPDATE ON gann_forecast_ledger
BEGIN
  SELECT RAISE(ABORT, 'gann_forecast_ledger is append-only: UPDATE prohibited');
END;

CREATE TRIGGER IF NOT EXISTS trg_gann_forecast_no_delete
BEFORE DELETE ON gann_forecast_ledger
BEGIN
  SELECT RAISE(ABORT, 'gann_forecast_ledger is append-only: DELETE prohibited');
END;

CREATE TABLE IF NOT EXISTS gann_forecast_scores (
  forecast_id TEXT PRIMARY KEY REFERENCES gann_forecast_ledger(forecast_id),
  scored_at_ts INTEGER NOT NULL,
  resolution_bar_ts INTEGER NOT NULL,
  hit INTEGER NOT NULL,
  realized_return_pct REAL,
  net_return_pct REAL,
  cost_bps REAL DEFAULT 0,
  notes TEXT
);

CREATE TRIGGER IF NOT EXISTS trg_gann_scores_no_delete
BEFORE DELETE ON gann_forecast_scores
BEGIN
  SELECT RAISE(ABORT, 'gann_forecast_scores is append-only: DELETE prohibited');
END;
`;

export function ensureGannForecastSchema(db) {
  if (!db) throw new Error('ensureGannForecastSchema requires a DatabaseSync instance');
  db.exec(FORECAST_LEDGER_SCHEMA_SQL);
  return db;
}

export function appendGannForecast(db, {
  forecastId = null,
  claimId,
  claimHash,
  symbol,
  tf,
  issuedAtTs = Date.now(),
  decisionBarTs,
  targetStartTs,
  targetEndTs,
  predictionType = 'turning_point',
  direction = 0,
  targetPrice = null,
  tolerancePct = 0.5,
  payload = {},
} = {}) {
  ensureGannForecastSchema(db);
  if (!claimId || !claimHash || !symbol || !tf) {
    return { ok: false, code: 'missing_required_fields' };
  }
  const decTs = Number(decisionBarTs);
  const tStart = Number(targetStartTs);
  const tEnd = Number(targetEndTs ?? targetStartTs);
  if (!Number.isFinite(decTs) || !Number.isFinite(tStart) || !Number.isFinite(tEnd)) {
    return { ok: false, code: 'invalid_timestamps' };
  }
  // Strict anti-lookahead: target window must lie strictly after decision bar
  if (tStart <= decTs || tEnd < tStart) {
    return { ok: false, code: 'lookahead_rejected', reason: 'targetStartTs must be strictly > decisionBarTs' };
  }

  const canonical = {
    claimId: String(claimId),
    claimHash: String(claimHash),
    symbol: String(symbol).toUpperCase(),
    tf: String(tf),
    decisionBarTs: decTs,
    targetStartTs: tStart,
    targetEndTs: tEnd,
    predictionType: String(predictionType),
    direction: Number(direction) || 0,
    targetPrice: targetPrice != null ? Number(targetPrice) : null,
    tolerancePct: Number(tolerancePct) || 0,
  };
  const entrySha = crypto.createHash('sha256').update(stableStringify(canonical)).digest('hex');
  const id = forecastId || `gf_${canonical.symbol}_${canonical.tf}_${decTs}_${entrySha.slice(0, 12)}`;

  const existing = db.prepare(`SELECT forecast_id FROM gann_forecast_ledger WHERE forecast_id = ?`).get(id);
  if (existing) return { ok: false, code: 'duplicate_forecast', forecastId: id, entrySha256: entrySha };

  db.prepare(`
    INSERT INTO gann_forecast_ledger (
      forecast_id, claim_id, claim_hash, symbol, tf, issued_at_ts, decision_bar_ts,
      target_start_ts, target_end_ts, prediction_type, direction, target_price, tolerance_pct,
      payload_json, entry_sha256
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, canonical.claimId, canonical.claimHash, canonical.symbol, canonical.tf,
    Number(issuedAtTs), decTs, tStart, tEnd, canonical.predictionType,
    canonical.direction, canonical.targetPrice, canonical.tolerancePct,
    JSON.stringify(payload || {}), entrySha,
  );

  return { ok: true, forecastId: id, entrySha256: entrySha };
}

/**
 * Scores all unresolved forecasts for `(symbol, tf)` whose `target_end_ts <= latestClosedBarTs`.
 * Forecasts still in the future remain untouched until their target window closes.
 */
export function scoreResolvedGannForecasts(db, {
  symbol,
  tf,
  candles = [],
  costBps = 20,
  now = Date.now(),
} = {}) {
  ensureGannForecastSchema(db);
  if (!Array.isArray(candles) || candles.length === 0) return { scored: 0, pending: 0 };
  const latestBarTs = Number(candles[candles.length - 1].t);
  const sym = String(symbol).toUpperCase();

  const unscored = db.prepare(`
    SELECT l.* FROM gann_forecast_ledger l
    LEFT JOIN gann_forecast_scores s ON s.forecast_id = l.forecast_id
    WHERE l.symbol = ? AND l.tf = ? AND s.forecast_id IS NULL
    ORDER BY l.target_end_ts ASC
  `).all(sym, String(tf));

  let scored = 0;
  let pending = 0;
  const insertScore = db.prepare(`
    INSERT INTO gann_forecast_scores (
      forecast_id, scored_at_ts, resolution_bar_ts, hit, realized_return_pct, net_return_pct, cost_bps, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const f of unscored) {
    if (f.target_end_ts > latestBarTs) {
      pending += 1;
      continue;
    }
    const windowBars = candles.filter((b) => b.t >= f.target_start_ts && b.t <= f.target_end_ts);
    if (!windowBars.length) {
      pending += 1;
      continue;
    }
    let hit = 0;
    let grossPct = null;
    if (f.prediction_type === 'price_level' && f.target_price > 0) {
      const tol = (Number(f.tolerance_pct) || 0.5) / 100;
      const lo = f.target_price * (1 - tol);
      const hi = f.target_price * (1 + tol);
      hit = windowBars.some((b) => b.h >= lo && b.l <= hi) ? 1 : 0;
    } else if (f.direction !== 0) {
      const entryOpen = windowBars[0].o;
      const exitClose = windowBars[windowBars.length - 1].c;
      if (entryOpen > 0) {
        grossPct = f.direction * ((exitClose - entryOpen) / entryOpen) * 100;
        hit = grossPct > 0 ? 1 : 0;
      }
    } else {
      // Volatility / range expansion turning-point check vs pre-window bar
      const decBar = candles.find((b) => b.t >= f.decision_bar_ts) || windowBars[0];
      const maxMovePct = decBar.c > 0
        ? Math.max(...windowBars.map((b) => Math.max(Math.abs(b.h - decBar.c), Math.abs(b.l - decBar.c)) / decBar.c * 100))
        : 0;
      hit = maxMovePct >= Math.max(0.5, Number(f.tolerance_pct) || 1.0) ? 1 : 0;
    }
    const costPct = (Number(costBps) || 0) / 100;
    const netPct = grossPct != null ? +(grossPct - costPct).toFixed(4) : null;
    insertScore.run(
      f.forecast_id,
      now,
      windowBars[windowBars.length - 1].t,
      hit,
      grossPct != null ? +grossPct.toFixed(4) : null,
      netPct,
      Number(costBps) || 0,
      `windowBars=${windowBars.length}`,
    );
    scored += 1;
  }

  return { scored, pending };
}
