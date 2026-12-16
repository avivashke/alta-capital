// Alta Capital — Local SQLite Brain & Market Data Warehouse (data/alta.db)
// Uses Node 24's built-in `node:sqlite` (DatabaseSync) in WAL mode — zero external dependencies.
//
// Gives the local 24/7 PC engine an unbounded, indexed relational memory:
//  1. `candles_cache`       — persistent multi-year OHLCV warehouse (10-20x faster backtests, Nostro & Gann)
//  2. `experiments_history` — every Walk-Forward optimization & desk cycle (prevents repeating failed params)
//  3. `ai_lessons_db`       — evidence-backed AI lessons ranked by real OOS improvement (`improved`, `oos_delta`)
//  4. `getBrainStats()`     — live warehouse telemetry for /api/brain-db, /api/health & AI Director context

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getSqlDb, isLocalSql } from './netlify/functions/db.mjs';

const SQL_FILE = path.resolve(process.cwd(), 'data', 'alta.db');

let brainSchemaReady = false;

const TF_TTL_MS = {
  '5m': 2 * 60_000,
  '15m': 4 * 60_000,
  '1h': 10 * 60_000,
  '4h': 20 * 60_000,
  '1d': 60 * 60_000,
  '1w': 3 * 60 * 60_000,
};

export function isBrainDbAvailable() {
  return isLocalSql();
}

export function getBrainDb() {
  if (!isLocalSql()) return null;
  const db = getSqlDb();
  if (!brainSchemaReady) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS candles_cache (
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        t INTEGER NOT NULL,
        o REAL NOT NULL,
        h REAL NOT NULL,
        l REAL NOT NULL,
        c REAL NOT NULL,
        v REAL DEFAULT 0,
        provider TEXT DEFAULT 'Live',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (symbol, tf, t)
      );
      CREATE INDEX IF NOT EXISTS idx_candles_sym_tf_t ON candles_cache (symbol, tf, t DESC);

      CREATE TABLE IF NOT EXISTS experiments_history (
        id TEXT PRIMARY KEY,
        desk_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        strategy_id TEXT NOT NULL,
        params_json TEXT,
        param_hash TEXT,
        oos_return REAL,
        in_sample_return REAL,
        profit_factor REAL,
        max_dd REAL,
        trades INTEGER DEFAULT 0,
        robustness REAL,
        regime TEXT,
        published INTEGER DEFAULT 0,
        ai_provider TEXT,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_exp_sym_tf ON experiments_history (symbol, tf, oos_return DESC);
      CREATE INDEX IF NOT EXISTS idx_exp_hash ON experiments_history (symbol, tf, strategy_id, param_hash);
      CREATE INDEX IF NOT EXISTS idx_exp_created ON experiments_history (created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_lessons_db (
        id TEXT PRIMARY KEY,
        desk_id TEXT,
        symbol TEXT,
        tf TEXT,
        strategy_id TEXT,
        lesson_text TEXT NOT NULL,
        suggested_params_json TEXT,
        oos_before REAL,
        oos_after REAL,
        oos_delta REAL,
        improved INTEGER DEFAULT 0,
        provider TEXT,
        model TEXT,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_lessons_sym_imp ON ai_lessons_db (symbol, improved DESC, oos_delta DESC);
    `);
    brainSchemaReady = true;
  }
  return db;
}

// ---------- 1. Persistent Multi-Year Candles Cache ----------

export function readCachedCandles(symbol, tf, limit = 500) {
  const db = getBrainDb();
  if (!db) return null;
  const sym = String(symbol || '').trim().toUpperCase();
  const timeframe = String(tf || '1d').trim().toLowerCase();
  const lim = Math.max(20, Math.min(15000, Number(limit) || 500));
  try {
    const meta = db.prepare(
      'SELECT COUNT(*) AS cnt, MAX(updated_at) AS lastUpd, MAX(provider) AS prov FROM candles_cache WHERE symbol = ? AND tf = ?'
    ).get(sym, timeframe);
    const cnt = Number(meta?.cnt || 0);
    const lastUpd = Number(meta?.lastUpd || 0);
    const ttl = TF_TTL_MS[timeframe] || 30 * 60_000;
    const isFresh = cnt > 0 && (Date.now() - lastUpd) <= ttl;

    if (cnt === 0) return { hit: false, fresh: false, candles: [], count: 0 };

    const rows = db.prepare(
      'SELECT t, o, h, l, c, v FROM candles_cache WHERE symbol = ? AND tf = ? ORDER BY t DESC LIMIT ?'
    ).all(sym, timeframe, lim).reverse();

    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2] || last;
    const changePct = last && prev?.c ? +(((last.c - prev.c) / prev.c) * 100).toFixed(2) : 0;

    return {
      hit: rows.length >= Math.min(lim, 60),
      fresh: isFresh && rows.length >= Math.min(lim, cnt),
      count: cnt,
      provider: `${meta?.prov || 'Live'} (SQLite Cache)`,
      price: last?.c ?? null,
      changePct,
      candles: rows,
    };
  } catch {
    return null;
  }
}

export function upsertCachedCandles(symbol, tf, candles = [], provider = 'Live') {
  const db = getBrainDb();
  if (!db || !Array.isArray(candles) || !candles.length) return 0;
  const sym = String(symbol || '').trim().toUpperCase();
  const timeframe = String(tf || '1d').trim().toLowerCase();
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO candles_cache (symbol, tf, t, o, h, l, c, v, provider, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol, tf, t) DO UPDATE SET
      o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c,
      v = excluded.v, provider = excluded.provider, updated_at = excluded.updated_at
  `);
  let written = 0;
  try {
    db.exec('BEGIN IMMEDIATE');
    for (const bar of candles) {
      const t = Number(bar?.t);
      const o = Number(bar?.o);
      const h = Number(bar?.h);
      const l = Number(bar?.l);
      const c = Number(bar?.c);
      const v = Number(bar?.v || 0);
      if (!Number.isFinite(t) || !Number.isFinite(c) || c <= 0) continue;
      stmt.run(sym, timeframe, t, o, h, l, c, v, String(provider || 'Live').replace(/\s*\(SQLite Cache\)$/i, ''), now);
      written += 1;
    }
    db.exec('COMMIT');
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
  }
  return written;
}

// ---------- 2. Unbounded Experiments & Optimization Memory ----------

function hashParams(params) {
  try {
    const keys = Object.keys(params || {}).sort();
    const norm = {};
    for (const k of keys) norm[k] = params[k];
    return crypto.createHash('sha1').update(JSON.stringify(norm)).digest('hex').slice(0, 12);
  } catch {
    return 'none';
  }
}

export function recordExperiment({
  id,
  deskId,
  symbol,
  tf,
  strategyId,
  params = null,
  oosReturn = null,
  inSampleReturn = null,
  profitFactor = null,
  maxDd = null,
  trades = 0,
  robustness = null,
  regime = null,
  published = false,
  aiProvider = null,
} = {}) {
  const db = getBrainDb();
  if (!db || !deskId || !symbol || !strategyId) return false;
  try {
    const expId = id || `exp_${deskId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const paramsJson = params ? JSON.stringify(params) : null;
    const pHash = params ? hashParams(params) : null;
    db.prepare(`
      INSERT INTO experiments_history (
        id, desk_id, symbol, tf, strategy_id, params_json, param_hash,
        oos_return, in_sample_return, profit_factor, max_dd, trades,
        robustness, regime, published, ai_provider
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        oos_return = excluded.oos_return,
        profit_factor = excluded.profit_factor,
        max_dd = excluded.max_dd,
        robustness = excluded.robustness,
        published = excluded.published
    `).run(
      expId,
      String(deskId),
      String(symbol).toUpperCase(),
      String(tf || '1d'),
      String(strategyId),
      paramsJson,
      pHash,
      oosReturn != null && Number.isFinite(Number(oosReturn)) ? Number(oosReturn) : null,
      inSampleReturn != null && Number.isFinite(Number(inSampleReturn)) ? Number(inSampleReturn) : null,
      profitFactor != null && Number.isFinite(Number(profitFactor)) ? Number(profitFactor) : null,
      maxDd != null && Number.isFinite(Number(maxDd)) ? Number(maxDd) : null,
      Number(trades) || 0,
      robustness != null && Number.isFinite(Number(robustness)) ? Number(robustness) : null,
      regime ? String(regime) : null,
      published ? 1 : 0,
      aiProvider ? String(aiProvider) : null,
    );
    return true;
  } catch {
    return false;
  }
}

export function queryBrainPriors(symbol, tf, { limit = 6 } = {}) {
  const db = getBrainDb();
  if (!db) return { winners: [], deadEnds: [], totalTested: 0 };
  const sym = String(symbol || '').toUpperCase();
  const timeframe = String(tf || '1d');
  try {
    const totalRow = db.prepare(
      'SELECT COUNT(*) AS n FROM experiments_history WHERE symbol = ? AND tf = ?'
    ).get(sym, timeframe);

    const winners = db.prepare(`
      SELECT strategy_id, params_json, MAX(oos_return) AS best_oos, AVG(profit_factor) AS avg_pf,
             MIN(max_dd) AS best_dd, MAX(robustness) AS best_rob, COUNT(*) AS runs
      FROM experiments_history
      WHERE symbol = ? AND tf = ? AND oos_return > 0 AND (max_dd IS NULL OR max_dd <= 14)
      GROUP BY strategy_id, param_hash
      ORDER BY best_oos DESC, best_rob DESC
      LIMIT ?
    `).all(sym, timeframe, limit).map((r) => ({
      strategyId: r.strategy_id,
      params: r.params_json ? JSON.parse(r.params_json) : null,
      bestOosPct: +(Number(r.best_oos) || 0).toFixed(2),
      avgPf: +(Number(r.avg_pf) || 0).toFixed(2),
      bestDdPct: +(Number(r.best_dd) || 0).toFixed(2),
      robustness: +(Number(r.best_rob) || 0).toFixed(1),
      runs: r.runs,
    }));

    const deadEnds = db.prepare(`
      SELECT strategy_id, AVG(oos_return) AS avg_oos, COUNT(*) AS runs
      FROM experiments_history
      WHERE symbol = ? AND tf = ? AND (oos_return < -2 OR max_dd > 18)
      GROUP BY strategy_id
      HAVING runs >= 2
      ORDER BY avg_oos ASC
      LIMIT 5
    `).all(sym, timeframe).map((r) => ({
      strategyId: r.strategy_id,
      avgOosPct: +(Number(r.avg_oos) || 0).toFixed(2),
      runs: r.runs,
    }));

    return { winners, deadEnds, totalTested: Number(totalRow?.n || 0) };
  } catch {
    return { winners: [], deadEnds: [], totalTested: 0 };
  }
}

// ---------- 3. Evidence-Backed AI Lessons Memory ----------

export function syncAiLessonsToBrain(lessons = []) {
  const db = getBrainDb();
  if (!db || !Array.isArray(lessons) || !lessons.length) return 0;
  const stmt = db.prepare(`
    INSERT INTO ai_lessons_db (
      id, desk_id, symbol, tf, strategy_id, lesson_text, suggested_params_json,
      oos_before, oos_after, oos_delta, improved, provider, model, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      oos_after = excluded.oos_after,
      oos_delta = excluded.oos_delta,
      improved = excluded.improved
  `);
  let saved = 0;
  try {
    db.exec('BEGIN IMMEDIATE');
    for (const l of lessons) {
      const text = String(
        l?.lesson
        || l?.lessonLearned
        || l?.summary
        || l?.text
        || l?.diagnostic
        || [l?.title, l?.detail].filter(Boolean).join(' — ')
        || ''
      ).trim();
      if (!text) continue;
      const id = String(l?.id || `lsn_${crypto.createHash('sha1').update(`${l?.deskId || ''}|${text}`).digest('hex').slice(0, 12)}`);
      const before = l?.oosBefore != null ? Number(l.oosBefore) : null;
      const after = l?.oosAfter != null ? Number(l.oosAfter) : null;
      const delta = (before != null && after != null && Number.isFinite(before) && Number.isFinite(after))
        ? +(after - before).toFixed(2)
        : (l?.oosDelta != null ? Number(l.oosDelta) : null);
      const improved = l?.improved || (delta != null && delta > 0) ? 1 : 0;
      stmt.run(
        id,
        l?.deskId ? String(l.deskId) : null,
        l?.symbol ? String(l.symbol).toUpperCase() : null,
        l?.tf ? String(l.tf) : null,
        l?.strategyId ? String(l.strategyId) : null,
        text.slice(0, 1200),
        l?.suggestedParams ? JSON.stringify(l.suggestedParams) : null,
        before,
        after,
        delta,
        improved,
        l?.provider ? String(l.provider) : null,
        l?.model ? String(l.model) : null,
        l?.createdAt || (l?.at ? new Date(l.at).toISOString() : new Date().toISOString()),
      );
      saved += 1;
    }
    db.exec('COMMIT');
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
  }
  return saved;
}

export function getProvenAiLessons({ symbol = null, limit = 8 } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const rows = symbol
      ? db.prepare(`
          SELECT symbol, tf, strategy_id, lesson_text, oos_delta, improved, provider, created_at
          FROM ai_lessons_db
          WHERE symbol = ? OR symbol IS NULL
          ORDER BY improved DESC, COALESCE(oos_delta, -999) DESC, created_at DESC
          LIMIT ?
        `).all(String(symbol).toUpperCase(), limit)
      : db.prepare(`
          SELECT symbol, tf, strategy_id, lesson_text, oos_delta, improved, provider, created_at
          FROM ai_lessons_db
          ORDER BY improved DESC, COALESCE(oos_delta, -999) DESC, created_at DESC
          LIMIT ?
        `).all(limit);
    return rows.map((r) => ({
      symbol: r.symbol,
      tf: r.tf,
      strategyId: r.strategy_id,
      lesson: r.lesson_text,
      oosDelta: r.oos_delta,
      improved: !!r.improved,
      provider: r.provider,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

/**
 * One-time / idempotent backfill of existing `firm_versions` & `firm_cycles` from data/alta.db
 * into `experiments_history` so the brain immediately starts with full historical memory!
 */
export function backfillExperimentsFromHistory() {
  const db = getBrainDb();
  if (!db) return 0;
  try {
    const existing = Number(db.prepare('SELECT COUNT(*) AS n FROM experiments_history').get()?.n || 0);
    if (existing >= 50) return existing;
    let added = 0;
    const versions = db.prepare('SELECT id, data, created_at FROM firm_versions ORDER BY created_at DESC LIMIT 600').all();
    for (const row of versions) {
      try {
        const v = JSON.parse(row.data);
        if (recordExperiment({
          id: `ver_${row.id}`,
          deskId: v.desk_id || v.deskId,
          symbol: v.symbol,
          tf: v.tf,
          strategyId: v.strategy_id || v.strategyId,
          params: v.params || null,
          oosReturn: v.oos_return,
          inSampleReturn: v.in_sample_return,
          profitFactor: v.profit_factor,
          maxDd: v.max_dd,
          robustness: v.robustness,
          published: true,
        })) added += 1;
      } catch { /* ignore malformed row */ }
    }
    const cycles = db.prepare('SELECT id, data, created_at FROM firm_cycles ORDER BY created_at DESC LIMIT 800').all();
    for (const row of cycles) {
      try {
        const c = JSON.parse(row.data);
        if (!c.desk_id || !c.strategy_id) continue;
        const symGuess = c.symbol || String(c.desk_id).replace(/^desk_/, '').split('_')[0].toUpperCase();
        if (recordExperiment({
          id: `cyc_${row.id}`,
          deskId: c.desk_id,
          symbol: symGuess,
          tf: c.tf || '1d',
          strategyId: c.strategy_id,
          oosReturn: c.oos_return,
          robustness: c.robustness,
          published: !!c.published,
          aiProvider: c.ai_provider || null,
        })) added += 1;
      } catch { /* ignore */ }
    }
    return existing + added;
  } catch {
    return 0;
  }
}

export function getBrainStats() {
  const db = getBrainDb();
  if (!db) return { ok: false, enabled: false };
  try {
    const cMeta = db.prepare("SELECT COUNT(*) AS bars, COUNT(DISTINCT symbol) AS syms, COUNT(DISTINCT symbol || '|' || tf) AS series FROM candles_cache").get();
    const eMeta = db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN oos_return > 0 THEN 1 ELSE 0 END) AS positive, SUM(CASE WHEN published = 1 THEN 1 ELSE 0 END) AS published FROM experiments_history').get();
    const lMeta = db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN improved = 1 THEN 1 ELSE 0 END) AS proven FROM ai_lessons_db').get();
    const topWinners = db.prepare(`
      SELECT symbol, tf, strategy_id, MAX(oos_return) AS best_oos, MAX(robustness) AS best_rob, COUNT(*) AS runs
      FROM experiments_history
      WHERE oos_return > 0
      GROUP BY symbol, tf, strategy_id
      ORDER BY best_oos DESC
      LIMIT 6
    `).all();
    let dbSizeMB = 0;
    try { dbSizeMB = +(fs.statSync(SQL_FILE).size / (1024 * 1024)).toFixed(2); } catch { /* ignore */ }
    return {
      ok: true,
      enabled: true,
      engine: 'Node 24 Native SQLite (WAL)',
      file: 'data/alta.db',
      dbSizeMB,
      candlesCached: Number(cMeta?.bars || 0),
      symbolsCached: Number(cMeta?.syms || 0),
      seriesCached: Number(cMeta?.series || 0),
      experimentsTotal: Number(eMeta?.total || 0),
      positiveExperiments: Number(eMeta?.positive || 0),
      publishedExperiments: Number(eMeta?.published || 0),
      lessonsTotal: Number(lMeta?.total || 0),
      provenLessons: Number(lMeta?.proven || 0),
      topWinners: topWinners.map((w) => ({
        symbol: w.symbol,
        tf: w.tf,
        strategyId: w.strategy_id,
        bestOosPct: +(Number(w.best_oos) || 0).toFixed(2),
        robustness: +(Number(w.best_rob) || 0).toFixed(1),
        runs: w.runs,
      })),
    };
  } catch (err) {
    return { ok: false, enabled: true, error: err.message };
  }
}

export function checkpointBrainDb() {
  const db = getBrainDb();
  if (!db) return false;
  try {
    db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    return true;
  } catch {
    return false;
  }
}
