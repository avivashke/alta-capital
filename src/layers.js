// Stage 4 — AI-friendly layered data map.
// Each layer has one folder (contract + index) and one SQLite home in data/alta.db.
// ASUS SQLite is the source of truth; Cloudflare D1 is only a mirror.
// No node-only import at module top: the brain DB is loaded lazily so browser
// bundles that import this file stay valid.
import { isLessonProven } from './lesson_gate.js';

export const LAYERS = {
  raw: {
    folder: 'data/raw',
    table: 'raw_bars',
    role: 'Immutable raw market data as received from the source (Binance public, Alpaca, Twelve Data).',
  },
  features: {
    folder: 'data/features',
    table: 'features',
    role: 'Deterministic features computed from raw bars: ATR, EMA, RSI, ER, regime.',
  },
  signals: {
    folder: 'signals',
    table: 'signal_log',
    role: 'Signal emitted by a strategy on a bar: desk, symbol, tf, strategy, direction.',
  },
  strategies: {
    folder: 'strategies',
    table: 'firm_versions',
    role: 'Uniform bot contract: every strategy is described by the same spec and validated before trading.',
  },
  risk: {
    folder: 'risk',
    table: 'risk_log',
    role: 'Every pre-trade risk decision: allowed/blocked, code, reason and the numbers behind it.',
  },
  execution: {
    folder: 'execution',
    table: 'order_log',
    role: 'Order lifecycle: intent -> submitted -> acknowledged -> partial -> filled / rejected.',
  },
  ledger: {
    folder: 'ledger',
    table: 'ledger_entries',
    role: 'Double-sided paper ledger: every open and close with price, fee, pnl and reason (view over firm_trades).',
  },
  experiments: {
    folder: 'research/experiments',
    table: 'experiments_history',
    role: 'Research runs: parameters, in-sample/OOS metrics and verdicts.',
  },
  reports: {
    folder: 'reports',
    table: 'report_log',
    role: 'Generated stage reports and proof artifacts (file path + summary).',
  },
};

export const LAYER_ORDER = ['raw', 'features', 'signals', 'strategies', 'risk', 'execution', 'ledger', 'experiments', 'reports'];

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS raw_bars (
    symbol TEXT NOT NULL, tf TEXT NOT NULL, ts INTEGER NOT NULL,
    open REAL, high REAL, low REAL, close REAL, volume REAL,
    source TEXT DEFAULT 'binance_public',
    ingested_at INTEGER NOT NULL,
    PRIMARY KEY (symbol, tf, ts)
  );
  CREATE INDEX IF NOT EXISTS idx_raw_bars_sym_tf_ts ON raw_bars (symbol, tf, ts DESC);

  CREATE TABLE IF NOT EXISTS features (
    symbol TEXT NOT NULL, tf TEXT NOT NULL, ts INTEGER NOT NULL,
    name TEXT NOT NULL, value REAL,
    computed_at INTEGER NOT NULL,
    PRIMARY KEY (symbol, tf, ts, name)
  );
  CREATE INDEX IF NOT EXISTS idx_features_sym_tf ON features (symbol, tf, ts DESC);

  CREATE TABLE IF NOT EXISTS signal_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, desk_id TEXT, symbol TEXT, tf TEXT, strategy_id TEXT,
    dir INTEGER, price REAL, context TEXT, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_signal_log_desk ON signal_log (desk_id, ts DESC);

  CREATE TABLE IF NOT EXISTS risk_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, desk_id TEXT, symbol TEXT,
    allowed INTEGER NOT NULL, code TEXT, reason TEXT,
    quantity REAL, snapshot TEXT, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_risk_log_ts ON risk_log (ts DESC);

  CREATE TABLE IF NOT EXISTS order_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, intent_id TEXT, desk_id TEXT, symbol TEXT, side TEXT,
    qty REAL, price REAL, status TEXT, broker TEXT, payload TEXT, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_order_log_desk ON order_log (desk_id, ts DESC);

  CREATE TABLE IF NOT EXISTS report_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, name TEXT, kind TEXT, path TEXT, summary TEXT, created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS backtest_gate (
    symbol TEXT NOT NULL, tf TEXT NOT NULL, strategy_id TEXT NOT NULL,
    tag TEXT NOT NULL DEFAULT 'stage6-gate',
    gate INTEGER NOT NULL DEFAULT 0, reason TEXT,
    bars INTEGER, split INTEGER,
    oos_return_pct REAL, oos_pf REAL, oos_trades INTEGER, oos_max_dd_pct REAL,
    double_cost_return_pct REAL,
    tested_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (symbol, tf, strategy_id, tag)
  );
  CREATE INDEX IF NOT EXISTS idx_backtest_gate_ident ON backtest_gate (symbol, tf, strategy_id, tested_at DESC);
`;

// ledger_entries is a view over firm_trades (the existing ledger table, JSON payload).
const LEDGER_VIEW_SQL = `
  CREATE VIEW IF NOT EXISTS ledger_entries AS
  SELECT
    id,
    json_extract(data, '$.desk_id')   AS desk_id,
    json_extract(data, '$.symbol')    AS symbol,
    json_extract(data, '$.side')      AS side,
    CAST(json_extract(data, '$.price') AS REAL)    AS price,
    CAST(json_extract(data, '$.quantity') AS REAL) AS quantity,
    CAST(json_extract(data, '$.fee') AS REAL)      AS fee,
    CAST(json_extract(data, '$.pnl_pct') AS REAL)  AS pnl_pct,
    json_extract(data, '$.reason')    AS reason,
    json_extract(data, '$.created_at') AS ts,
    created_at
  FROM firm_trades;
`;

let brainMod = null;
let schemaReady = false;

async function brain() {
  if (!brainMod) brainMod = await import('../brain_db.mjs');
  return brainMod;
}

/** Ensure layer tables + ledger view exist. Returns the DatabaseSync or null off-SQLite. */
export async function ensureLayerSchema() {
  const b = await brain();
  const db = b.getBrainDb();
  if (!db) {
    // Base server without DB_MODE=local: open the canonical ASUS checkout DB directly,
    // since layer tables live in the same data/alta.db that firm_state does.
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const pathMod = await import('node:path');
      const localDb = new DatabaseSync(pathMod.join(process.cwd(), 'data', 'alta.db'));
      if (!schemaReady) {
        localDb.exec(SCHEMA_SQL);
        try { localDb.exec(LEDGER_VIEW_SQL); } catch { /* firm_trades may not exist yet */ }
        schemaReady = true;
      }
      return localDb;
    } catch { return null; }
  }
  if (!schemaReady) {
    db.exec(SCHEMA_SQL);
    try { db.exec(LEDGER_VIEW_SQL); } catch { /* firm_trades may not exist yet; view is retried */ }
    schemaReady = true;
  }
  return db;
}

const safeJson = (v) => { try { return JSON.stringify(v ?? null); } catch { return null; } };

export async function logSignal({ deskId, symbol, tf, strategyId, dir, price, context, ts = Date.now() } = {}) {
  try {
    const db = await ensureLayerSchema();
    if (!db) return false;
    db.prepare(`INSERT INTO signal_log (ts, desk_id, symbol, tf, strategy_id, dir, price, context, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ts, deskId || null, symbol || null, tf || null, strategyId || null,
      Number(dir) || 0, Number(price) || null, typeof context === 'string' ? context : safeJson(context), Date.now());
    return true;
  } catch { return false; }
}

export async function logRisk({ deskId, symbol, decision, ts = Date.now() } = {}) {
  try {
    const db = await ensureLayerSchema();
    if (!db) return false;
    const d = decision || {};
    db.prepare(`INSERT INTO risk_log (ts, desk_id, symbol, allowed, code, reason, quantity, snapshot, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ts, deskId || null, symbol || null, d.allow ? 1 : 0,
      d.code || null, d.reason || null, Number(d.quantity) || 0, safeJson(d), Date.now());
    return true;
  } catch { return false; }
}

export async function logOrder({ intentId, deskId, symbol, side, qty, price, status, broker, payload, ts = Date.now() } = {}) {
  try {
    const db = await ensureLayerSchema();
    if (!db) return false;
    db.prepare(`INSERT INTO order_log (ts, intent_id, desk_id, symbol, side, qty, price, status, broker, payload, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ts, intentId || null, deskId || null, symbol || null, side || null,
      Number(qty) || null, Number(price) || null, status || null, broker || null, safeJson(payload), Date.now());
    return true;
  } catch { return false; }
}

export async function logReport({ name, kind, path, summary, ts = Date.now() } = {}) {
  try {
    const db = await ensureLayerSchema();
    if (!db) return false;
    db.prepare(`INSERT INTO report_log (ts, name, kind, path, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(ts, name || null, kind || null, path || null, typeof summary === 'string' ? summary : safeJson(summary), Date.now());
    return true;
  } catch { return false; }
}

/** Record the measured out-of-sample outcome of a lesson (evidence-backed learning). */
export async function recordLessonOutcome({ lessonId, lesson = null, oosBefore, oosAfter, oosTrades = null, measurements = null } = {}) {
  try {
    const id = lessonId || lesson?.id;
    const before = Number(oosBefore);
    const after = Number(oosAfter);
    if (!id || !Number.isFinite(before) || !Number.isFinite(after)) return false;
    const delta = +(after - before).toFixed(2);
    // Proven bar: shared isLessonProven from lesson_gate.js (no local copy).
    const tradesNum = oosTrades != null ? Number(oosTrades) : Number(lesson?.outcome?.oosTrades ?? lesson?.outcome?.trades);
    const measNum = measurements != null ? Number(measurements) : Number(lesson?.outcome?.measurements);
    const provenNow = isLessonProven({ oosAfter: after, oosDelta: delta, oosTrades: tradesNum, measurements: measNum });
    const improved = provenNow ? 1 : 0;
    const db = await ensureLayerSchema();
    if (!db) return false;
    const tradesStored = Number.isFinite(tradesNum) ? tradesNum : null;
    const measStored = Number.isFinite(measNum) ? measNum : null;
    const res = db.prepare(`UPDATE ai_lessons_db SET oos_before=?, oos_after=?, oos_delta=?, oos_trades=?, measurements=?, improved=? WHERE id=?`)
      .run(before, after, delta, tradesStored, measStored, improved, String(id));
    if (Number(res?.changes) === 0 && lesson) {
      const b = await brain();
      if (typeof b.syncAiLessonsToBrain === 'function') {
        b.syncAiLessonsToBrain([{ ...lesson, outcome: { oosBefore: before, oosAfter: after, oosDelta: delta, oosTrades: Number.isFinite(tradesNum) ? tradesNum : null, measurements: Number.isFinite(measNum) ? measNum : null, improved: improved === 1 } }]);
      }
    }
    return true;
  } catch { return false; }
}

/** Stage 6 — persist every large-history gate result (passers and failers). */
export async function recordBacktestGateRows(rows = [], { tag = 'stage6-gate', testedAt = Date.now() } = {}) {
  try {
    const db = await ensureLayerSchema();
    if (!db || !Array.isArray(rows) || !rows.length) return 0;
    const now = Date.now();
    const stmt = db.prepare(`
      INSERT INTO backtest_gate (
        symbol, tf, strategy_id, tag, gate, reason, bars, split,
        oos_return_pct, oos_pf, oos_trades, oos_max_dd_pct, double_cost_return_pct,
        tested_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(symbol, tf, strategy_id, tag) DO UPDATE SET
        gate = excluded.gate, reason = excluded.reason, bars = excluded.bars, split = excluded.split,
        oos_return_pct = excluded.oos_return_pct, oos_pf = excluded.oos_pf,
        oos_trades = excluded.oos_trades, oos_max_dd_pct = excluded.oos_max_dd_pct,
        double_cost_return_pct = excluded.double_cost_return_pct,
        tested_at = excluded.tested_at
    `);
    let n = 0;
    for (const r of rows) {
      if (!r?.symbol || !r?.tf || !r?.strategyId) continue;
      stmt.run(
        String(r.symbol).toUpperCase(), String(r.tf), String(r.strategyId), String(tag),
        r.gate ? 1 : 0, r.reason ? String(r.reason) : null,
        Number.isFinite(Number(r.bars)) ? Number(r.bars) : null,
        Number.isFinite(Number(r.split)) ? Number(r.split) : null,
        Number.isFinite(Number(r.oosReturnPct)) ? Number(r.oosReturnPct) : null,
        Number.isFinite(Number(r.oosPf)) ? Number(r.oosPf) : null,
        Number.isFinite(Number(r.oosTrades)) ? Number(r.oosTrades) : null,
        Number.isFinite(Number(r.oosMaxDdPct)) ? Number(r.oosMaxDdPct) : null,
        r.doubleCostReturnPct != null && Number.isFinite(Number(r.doubleCostReturnPct)) ? Number(r.doubleCostReturnPct) : null,
        Number(testedAt), now,
      );
      n += 1;
    }
    return n;
  } catch { return 0; }
}

/**
 * Stage 6 verdict for one configuration. Missing evidence does not block;
 * a recorded failing OOS gate does block promotion. A fragile edge that fails
 * when costs double (when audited) is also blocked.
 */
function gateVerdictFromRow(row) {
  if (!row) return { ok: true, tested: false };
  const base = {
    tested: true, gate: !!row.gate, tag: row.tag,
    oosReturnPct: row.oos_return_pct, oosPf: row.oos_pf,
    oosTrades: row.oos_trades, oosMaxDdPct: row.oos_max_dd_pct,
    doubleCostReturnPct: row.double_cost_return_pct,
    bars: row.bars, testedAt: row.tested_at,
  };
  if (!row.gate) {
    const why = row.reason
      ? row.reason
      : `OOS ${Number(row.oos_return_pct ?? 0).toFixed(2)}% · PF ${Number(row.oos_pf ?? 0).toFixed(2)} · ${Number(row.oos_trades || 0)} trades · DD ${Number(row.oos_max_dd_pct ?? 0).toFixed(2)}%`;
    return { ...base, ok: false, reason: `large-history gate failed: ${why}` };
  }
  if (row.double_cost_return_pct != null && Number(row.double_cost_return_pct) <= 0) {
    return { ...base, ok: false, reason: `large-history gate failed at 2x costs: OOS ${Number(row.double_cost_return_pct).toFixed(2)}%` };
  }
  return { ...base, ok: true };
}

export async function getBacktestGateVerdict({ symbol, tf, strategyId, tag = 'stage6-gate' } = {}) {
  try {
    const db = await ensureLayerSchema();
    if (!db || !symbol || !tf || !strategyId) return { ok: true, tested: false };
    const row = db.prepare(`
      SELECT * FROM backtest_gate
      WHERE symbol = ? AND tf = ? AND strategy_id = ? AND tag = ?
    `).get(String(symbol).toUpperCase(), String(tf), String(strategyId), String(tag));
    return gateVerdictFromRow(row);
  } catch {
    return { ok: true, tested: false };
  }
}

/** Same verdict for synchronous promotion paths (Node only; browser gets the permissive default). */
// Promotion and live trading require tested gate evidence for the CURRENT strategy
// configuration AND a populated 2x-cost check that stays positive. Untested, stale,
// or unverified-at-2x configurations are blocked.
export function strictBacktestGateVerdict(v) {
  if (!v || !v.tested) {
    return { ...(v || {}), tested: false, ok: false, reason: 'Stage 6 gate: no large-history evidence for current configuration' };
  }
  if (!v.ok) return v;
  if (v.doubleCostReturnPct == null || !Number.isFinite(Number(v.doubleCostReturnPct))) {
    return { ...v, ok: false, reason: 'Stage 6 gate: 2x-cost check missing' };
  }
  if (Number(v.doubleCostReturnPct) <= 0) {
    return { ...v, ok: false, reason: `Stage 6 gate failed at 2x costs: OOS ${Number(v.doubleCostReturnPct).toFixed(2)}%` };
  }
  return v;
}

export function getBacktestGateVerdictSync({ symbol, tf, strategyId, tag = 'stage6-gate' } = {}) {
  try {
    if (typeof process === 'undefined' || !process.versions?.node || !symbol || !tf || !strategyId) return { ok: true, tested: false };
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(`${process.cwd()}/data/alta.db`, { readOnly: true });
    try {
      const row = db.prepare(`
        SELECT * FROM backtest_gate
        WHERE symbol = ? AND tf = ? AND strategy_id = ? AND tag = ?
      `).get(String(symbol).toUpperCase(), String(tf), String(strategyId), String(tag));
      return gateVerdictFromRow(row);
    } finally { db.close(); }
  } catch {
    return { ok: true, tested: false };
  }
}

/** Upsert raw bars (data/raw layer). */
export function writeRawBars(db, symbol, tf, bars = [], source = 'binance_public') {
  const now = Date.now();
  const stmt = db.prepare(`INSERT INTO raw_bars (symbol, tf, ts, open, high, low, close, volume, source, ingested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol, tf, ts) DO UPDATE SET open=excluded.open, high=excluded.high, low=excluded.low,
      close=excluded.close, volume=excluded.volume, source=excluded.source, ingested_at=excluded.ingested_at`);
  let n = 0;
  for (const b of bars) {
    const t = Number(b.t ?? b.openTime ?? b.time ?? b.ts);
    if (!Number.isFinite(t)) continue;
    stmt.run(symbol, tf, t, Number(b.o ?? b.open), Number(b.h ?? b.high), Number(b.l ?? b.low),
      Number(b.c ?? b.close), Number(b.v ?? b.volume) || 0, source, now);
    n++;
  }
  return n;
}

/** Write features for a bar (data/features layer). */
export function writeFeatures(db, symbol, tf, ts, featureMap = {}) {
  const now = Date.now();
  const stmt = db.prepare(`INSERT INTO features (symbol, tf, ts, name, value, computed_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol, tf, ts, name) DO UPDATE SET value=excluded.value, computed_at=excluded.computed_at`);
  let n = 0;
  for (const [name, value] of Object.entries(featureMap)) {
    if (value == null || !Number.isFinite(Number(value))) continue;
    stmt.run(symbol, tf, Number(ts), String(name), Number(value), now);
    n++;
  }
  return n;
}

/** Row counts for every layer — used by /api/health, scripts and the brain. */
export async function layerSummary() {
  const db = await ensureLayerSchema();
  if (!db) return { ok: false, reason: 'sqlite-unavailable', layers: {} };
  const layers = {};
  for (const key of LAYER_ORDER) {
    const def = LAYERS[key];
    let rows = 0;
    let lastTs = null;
    try {
      if (key === 'ledger') {
        const r = db.prepare('SELECT COUNT(*) n FROM ledger_entries').get();
        rows = Number(r?.n) || 0;
        const m = db.prepare(`SELECT MAX(ts) t FROM ledger_entries`).get();
        lastTs = m?.t || null;
      } else {
        const r = db.prepare(`SELECT COUNT(*) n FROM ${def.table}`).get();
        rows = Number(r?.n) || 0;
        const cols = db.prepare(`PRAGMA table_info(${def.table})`).all().map((c) => c.name);
        const tsCol = def.table === 'experiments_history' ? 'created_at' : (cols.includes('ts') ? 'ts' : (cols.includes('created_at') ? 'created_at' : null));
        if (tsCol) {
          const m = db.prepare(`SELECT MAX(${tsCol}) t FROM ${def.table}`).get();
          lastTs = m?.t || null;
        }
      }
    } catch { /* table missing */ }
    layers[key] = { folder: def.folder, table: def.table, rows, lastTs };
  }
  return { ok: true, layers };
}
