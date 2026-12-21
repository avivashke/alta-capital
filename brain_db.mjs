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
import { isLessonProven, LESSON_PROVEN_MIN_OOS_AFTER, LESSON_PROVEN_MIN_DELTA, LESSON_PROVEN_MIN_TRADES, LESSON_PROVEN_MIN_MEASUREMENTS } from './src/lesson_gate.js';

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
    // Capacity & throughput tuning: keep the hot pages in RAM, spill sorts to memory,
    // memory-map the file for fast scans and checkpoint WAL on a sane cadence.
    try {
      db.exec(`
        PRAGMA cache_size = -65536;
        PRAGMA temp_store = MEMORY;
        PRAGMA mmap_size = 268435456;
        PRAGMA wal_autocheckpoint = 1000;
      `);
    } catch { /* PRAGMA not supported on this build */ }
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
        oos_trades INTEGER,
        measurements INTEGER,
        provider TEXT,
        model TEXT,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_lessons_sym_imp ON ai_lessons_db (symbol, improved DESC, oos_delta DESC);

      -- Extra experiment indexes for fast inner-brain queries at scale
      CREATE INDEX IF NOT EXISTS idx_exp_strat ON experiments_history (strategy_id, symbol, tf, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_exp_published ON experiments_history (published, oos_return DESC);

      -- Bot Entities: proven strategies uploaded as bots with their own $10,000 case → $100,000 goal
      CREATE TABLE IF NOT EXISTS bot_entities (
        id TEXT PRIMARY KEY,
        name TEXT,
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        strategy_id TEXT NOT NULL,
        params_json TEXT,
        filters_json TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        initial_capital REAL NOT NULL DEFAULT 10000,
        goal_capital REAL NOT NULL DEFAULT 100000,
        equity REAL NOT NULL DEFAULT 10000,
        peak_equity REAL,
        return_pct REAL DEFAULT 0,
        max_dd_pct REAL DEFAULT 0,
        profit_factor REAL DEFAULT 0,
        win_rate REAL DEFAULT 0,
        trades INTEGER DEFAULT 0,
        start_ts INTEGER,
        oos_return REAL DEFAULT 0,
        evidence_hash TEXT,
        reason TEXT,
        source TEXT DEFAULT 'inner_brain',
        meta_json TEXT,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_entities_status ON bot_entities (status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_entities_ident ON bot_entities (symbol, tf, strategy_id);

      -- Inner-brain continuous research queue (smart prioritization + dead-end cooldowns)
      CREATE TABLE IF NOT EXISTS research_queue (
        id TEXT PRIMARY KEY,
        strategy_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        priority REAL DEFAULT 50,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER DEFAULT 0,
        fails INTEGER DEFAULT 0,
        best_oos REAL,
        best_pf REAL,
        last_reason TEXT,
        evidence_hash TEXT,
        cooldown_until INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_queue_pick ON research_queue (status, cooldown_until, priority DESC);

      -- Small key/value meta table (lab summary, maintenance markers)
      CREATE TABLE IF NOT EXISTS brain_meta (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      -- Gann Brain: cumulative proof of every Gann/Jenkins configuration on real data
      CREATE TABLE IF NOT EXISTS gann_proofs (
        config_id TEXT NOT NULL,
        family TEXT NOT NULL,
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        samples INTEGER DEFAULT 0,
        hits INTEGER DEFAULT 0,
        hit_rate REAL DEFAULT 0,
        baseline REAL DEFAULT 0,
        lift REAL DEFAULT 0,
        pass INTEGER DEFAULT 0,
        bars INTEGER DEFAULT 0,
        from_ts INTEGER,
        to_ts INTEGER,
        reasons_json TEXT,
        measured_at TEXT NOT NULL,
        PRIMARY KEY (config_id, symbol, tf)
      );
      CREATE INDEX IF NOT EXISTS idx_gann_proofs_family ON gann_proofs (family, pass DESC, lift DESC);
      CREATE INDEX IF NOT EXISTS idx_gann_proofs_sym ON gann_proofs (symbol, tf, pass DESC);

      -- Gann Brain: proof evolution over time (aggregate per config per run)
      CREATE TABLE IF NOT EXISTS gann_proof_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        config_id TEXT NOT NULL,
        family TEXT NOT NULL,
        measured_at TEXT NOT NULL,
        series_count INTEGER DEFAULT 0,
        pass_count INTEGER DEFAULT 0,
        avg_hit_rate REAL DEFAULT 0,
        avg_lift REAL DEFAULT 0,
        samples INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_gann_hist_config ON gann_proof_history (config_id, measured_at DESC);

      -- Gann Brain: real dated events (cycle hits, level holds) used as evidence
      CREATE TABLE IF NOT EXISTS gann_events (
        id TEXT PRIMARY KEY,
        config_id TEXT,
        family TEXT,
        symbol TEXT,
        tf TEXT,
        event_date TEXT,
        kind TEXT,
        title TEXT,
        detail TEXT,
        hit_rate REAL,
        lift REAL,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_gann_events_date ON gann_events (event_date DESC);

      -- Gann Brain: continuous research from web + YouTube (Michael Jenkins & other sources)
      CREATE TABLE IF NOT EXISTS gann_research (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        source TEXT,
        title TEXT NOT NULL,
        url TEXT,
        channel TEXT,
        published_at TEXT,
        summary TEXT,
        tags_json TEXT,
        relevance REAL DEFAULT 0,
        found_at TEXT NOT NULL,
        used INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_gann_research_found ON gann_research (found_at DESC);
      CREATE INDEX IF NOT EXISTS idx_gann_research_kind ON gann_research (kind, relevance DESC);

      -- Gann Brain: research -> backtest -> entity -> live pipeline for Gann bots
      CREATE TABLE IF NOT EXISTS gann_bots (
        id TEXT PRIMARY KEY,
        config_id TEXT,
        family TEXT,
        strategy_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT 'queued',
        entity_id TEXT,
        desk_id TEXT,
        oos_return REAL,
        profit_factor REAL,
        holdout_pct REAL,
        readiness REAL,
        live_return REAL,
        live_trades INTEGER DEFAULT 0,
        note TEXT,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_gann_bots_stage ON gann_bots (stage, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_gann_bots_ident ON gann_bots (strategy_id, symbol, tf);

      -- Copy-Trader Brain: real lead traders (OKX copy trading) split into day / swing,
      -- with a separate data store per trader, discovered patterns, mimic bots and live follows.
      CREATE TABLE IF NOT EXISTS copy_traders (
        code TEXT PRIMARY KEY,
        name TEXT,
        style TEXT NOT NULL DEFAULT 'unknown',
        style_reason TEXT,
        score REAL DEFAULT 0,
        roi_pct REAL DEFAULT 0,
        win_rate_pct REAL DEFAULT 0,
        pnl_usd REAL DEFAULT 0,
        aum_usd REAL DEFAULT 0,
        copiers INTEGER DEFAULT 0,
        lead_days INTEGER DEFAULT 0,
        trades_analyzed INTEGER DEFAULT 0,
        hist_win_rate REAL DEFAULT 0,
        hist_avg_pnl_pct REAL DEFAULT 0,
        hist_profit_factor REAL DEFAULT 0,
        hist_avg_hold_minutes REAL DEFAULT 0,
        hist_median_hold_minutes REAL DEFAULT 0,
        day_share_pct REAL DEFAULT 0,
        hist_avg_lever REAL DEFAULT 0,
        hist_median_lever REAL DEFAULT 0,
        hist_long_bias_pct REAL DEFAULT 0,
        first_trade_ts INTEGER,
        last_trade_ts INTEGER,
        meta_json TEXT,
        synced_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_copy_traders_style ON copy_traders (style, hist_avg_pnl_pct DESC);

      CREATE TABLE IF NOT EXISTS copy_trader_trades (
        trader_code TEXT NOT NULL,
        trade_key TEXT NOT NULL,
        inst_id TEXT,
        symbol TEXT,
        side TEXT,
        entry REAL,
        exit REAL,
        pnl_usd REAL,
        pnl_pct REAL,
        lever REAL,
        margin_usd REAL,
        open_ts INTEGER,
        close_ts INTEGER,
        hold_minutes REAL,
        open_hour_utc INTEGER,
        weekday INTEGER,
        synced_at TEXT NOT NULL,
        PRIMARY KEY (trader_code, trade_key)
      );
      CREATE INDEX IF NOT EXISTS idx_copy_trades_code_close ON copy_trader_trades (trader_code, close_ts DESC);

      CREATE TABLE IF NOT EXISTS copy_trader_patterns (
        trader_code TEXT NOT NULL,
        pattern_key TEXT NOT NULL,
        kind TEXT,
        label TEXT,
        conditions_json TEXT,
        samples_train INTEGER DEFAULT 0,
        win_rate_train REAL DEFAULT 0,
        avg_pnl_train REAL DEFAULT 0,
        pf_train REAL DEFAULT 0,
        samples_test INTEGER DEFAULT 0,
        win_rate_test REAL DEFAULT 0,
        avg_pnl_test REAL DEFAULT 0,
        pf_test REAL DEFAULT 0,
        lift REAL DEFAULT 0,
        verdict TEXT NOT NULL DEFAULT 'failed',
        tested_at TEXT NOT NULL,
        PRIMARY KEY (trader_code, pattern_key)
      );
      CREATE INDEX IF NOT EXISTS idx_copy_patterns_code ON copy_trader_patterns (trader_code, verdict, pf_test DESC);

      CREATE TABLE IF NOT EXISTS copy_trader_bots (
        id TEXT PRIMARY KEY,
        trader_code TEXT NOT NULL UNIQUE,
        trader_name TEXT,
        style TEXT NOT NULL DEFAULT 'unknown',
        stage TEXT NOT NULL DEFAULT 'collecting',
        rules_json TEXT,
        backtest_json TEXT,
        trader_metrics_json TEXT,
        bot_metrics_json TEXT,
        fidelity REAL DEFAULT 0,
        coverage REAL DEFAULT 0,
        live_follows INTEGER DEFAULT 0,
        live_open INTEGER DEFAULT 0,
        live_closed INTEGER DEFAULT 0,
        live_wins INTEGER DEFAULT 0,
        live_win_rate REAL DEFAULT 0,
        live_avg_pnl REAL DEFAULT 0,
        live_pnl_sum REAL DEFAULT 0,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_copy_bots_stage ON copy_trader_bots (stage, updated_at DESC);

      CREATE TABLE IF NOT EXISTS copy_trader_follows (
        id TEXT PRIMARY KEY,
        trader_code TEXT NOT NULL,
        bot_id TEXT,
        inst_id TEXT,
        symbol TEXT,
        side TEXT,
        entry REAL,
        exit REAL,
        mark REAL,
        opened_at INTEGER,
        closed_at INTEGER,
        status TEXT NOT NULL DEFAULT 'open',
        pnl_pct REAL,
        trader_pnl_pct REAL,
        rule_note TEXT,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_copy_follows_code ON copy_trader_follows (trader_code, status);
    `);
    // Migration: keep the sample size and repeat count next to the outcome so
    // getProvenAiLessons can enforce all four shared thresholds in SQL.
    try {
      const cols = new Set(db.prepare('PRAGMA table_info(ai_lessons_db)').all().map((c) => c.name));
      if (!cols.has('oos_trades')) db.exec('ALTER TABLE ai_lessons_db ADD COLUMN oos_trades INTEGER');
      if (!cols.has('measurements')) db.exec('ALTER TABLE ai_lessons_db ADD COLUMN measurements INTEGER');
    } catch { /* older build */ }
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
      oos_before, oos_after, oos_delta, oos_trades, measurements, improved, provider, model, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      suggested_params_json = COALESCE(excluded.suggested_params_json, suggested_params_json),
      oos_before = COALESCE(excluded.oos_before, oos_before),
      oos_after = COALESCE(excluded.oos_after, oos_after),
      oos_delta = COALESCE(excluded.oos_delta, oos_delta),
      oos_trades = COALESCE(excluded.oos_trades, oos_trades),
      measurements = COALESCE(excluded.measurements, measurements),
      improved = CASE WHEN excluded.oos_after IS NULL THEN improved ELSE excluded.improved END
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
      const oc = l?.outcome || {};
      const beforeRaw = l?.oosBefore ?? oc.oosBefore;
      const afterRaw = l?.oosAfter ?? oc.oosAfter;
      const before = beforeRaw != null ? Number(beforeRaw) : null;
      const after = afterRaw != null ? Number(afterRaw) : null;
      const delta = (before != null && after != null && Number.isFinite(before) && Number.isFinite(after))
        ? +(after - before).toFixed(2)
        : (l?.oosDelta ?? oc.oosDelta) != null ? Number(l.oosDelta ?? oc.oosDelta) : null;
      // Proven bar: shared isLessonProven from lesson_gate.js (no local copy).
      const tradesNum = Number(oc.oosTrades ?? oc.trades ?? l?.oosTrades ?? l?.trades);
      const measNum = Number(oc.measurements ?? l?.measurements);
      const provenSync = isLessonProven({ oosAfter: after, oosDelta: delta, oosTrades: tradesNum, measurements: measNum });
      const improved = provenSync ? 1 : 0;
      const tradesStored = Number.isFinite(tradesNum) ? tradesNum : null;
      const measStored = Number.isFinite(measNum) ? measNum : null;
      // State lessons carry their parameter suggestion as `paramBias`; persist it so the
      // evidence trail (what was suggested vs what it achieved in OOS) survives in SQL.
      const suggestedRaw = l?.suggestedParams ?? l?.paramBias;
      const suggested = suggestedRaw && typeof suggestedRaw === 'object' && Object.keys(suggestedRaw).length ? suggestedRaw : null;
      stmt.run(
        id,
        l?.deskId ? String(l.deskId) : null,
        l?.symbol ? String(l.symbol).toUpperCase() : null,
        l?.tf ? String(l.tf) : null,
        l?.strategyId ? String(l.strategyId) : null,
        text.slice(0, 1200),
        suggested ? JSON.stringify(suggested) : null,
        before,
        after,
        delta,
        tradesStored,
        measStored,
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
          SELECT id, symbol, tf, strategy_id, lesson_text, oos_delta, oos_trades, measurements, improved, provider, created_at
          FROM ai_lessons_db
          WHERE (symbol = ? OR symbol IS NULL)
            AND improved = 1 AND oos_after >= ${LESSON_PROVEN_MIN_OOS_AFTER} AND oos_delta >= ${LESSON_PROVEN_MIN_DELTA}
            AND oos_trades >= ${LESSON_PROVEN_MIN_TRADES} AND measurements >= ${LESSON_PROVEN_MIN_MEASUREMENTS}
          ORDER BY improved DESC, COALESCE(oos_delta, -999) DESC, created_at DESC
          LIMIT ?
        `).all(String(symbol).toUpperCase(), limit)
      : db.prepare(`
          SELECT id, symbol, tf, strategy_id, lesson_text, oos_delta, oos_trades, measurements, improved, provider, created_at
          FROM ai_lessons_db
          WHERE improved = 1 AND oos_after >= ${LESSON_PROVEN_MIN_OOS_AFTER} AND oos_delta >= ${LESSON_PROVEN_MIN_DELTA}
            AND oos_trades >= ${LESSON_PROVEN_MIN_TRADES} AND measurements >= ${LESSON_PROVEN_MIN_MEASUREMENTS}
          ORDER BY improved DESC, COALESCE(oos_delta, -999) DESC, created_at DESC
          LIMIT ?
        `).all(limit);
    return rows.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      tf: r.tf,
      strategyId: r.strategy_id,
      lesson: r.lesson_text,
      oosDelta: r.oos_delta,
      oosTrades: r.oos_trades,
      measurements: r.measurements,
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
    const lMeta = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN improved = 1 AND oos_after >= ${LESSON_PROVEN_MIN_OOS_AFTER} AND oos_delta >= ${LESSON_PROVEN_MIN_DELTA} AND oos_trades >= ${LESSON_PROVEN_MIN_TRADES} AND measurements >= ${LESSON_PROVEN_MIN_MEASUREMENTS} THEN 1 ELSE 0 END) AS proven FROM ai_lessons_db`).get();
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
      entities: getEntitiesSummary(),
      capacity: getDbCapacity(),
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

// ---------- 4. Bot Entities, Research Queue, Meta & Capacity ----------

export function upsertBotEntity(entity = {}) {
  const db = getBrainDb();
  if (!db || !entity?.id || !entity?.symbol || !entity?.strategyId) return false;
  try {
    db.prepare(`
      INSERT INTO bot_entities (
        id, name, symbol, tf, strategy_id, params_json, filters_json, status,
        initial_capital, goal_capital, equity, peak_equity, return_pct, max_dd_pct,
        profit_factor, win_rate, trades, start_ts, oos_return, evidence_hash, reason, source, meta_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, status = excluded.status, equity = excluded.equity,
        peak_equity = excluded.peak_equity, return_pct = excluded.return_pct, max_dd_pct = excluded.max_dd_pct,
        profit_factor = excluded.profit_factor, win_rate = excluded.win_rate, trades = excluded.trades,
        oos_return = excluded.oos_return, evidence_hash = excluded.evidence_hash, reason = excluded.reason,
        meta_json = excluded.meta_json, updated_at = excluded.updated_at
    `).run(
      String(entity.id),
      entity.name ? String(entity.name) : null,
      String(entity.symbol).toUpperCase(),
      String(entity.tf || '1d'),
      String(entity.strategyId),
      entity.params ? JSON.stringify(entity.params) : null,
      entity.filters ? JSON.stringify(entity.filters) : null,
      String(entity.status || 'active'),
      Number(entity.initialCapital) || 10000,
      Number(entity.goalCapital) || 100000,
      Number(entity.equity) || 10000,
      Number(entity.peakEquity) || Number(entity.equity) || 10000,
      Number(entity.returnPct) || 0,
      Number(entity.maxDdPct) || 0,
      Number(entity.profitFactor) || 0,
      Number(entity.winRate) || 0,
      Number(entity.trades) || 0,
      Number(entity.startTs) || Date.now(),
      Number(entity.oosReturn) || 0,
      entity.evidenceHash ? String(entity.evidenceHash) : null,
      entity.reason ? String(entity.reason).slice(0, 500) : null,
      String(entity.source || 'inner_brain'),
      JSON.stringify({
        params: entity.params || {},
        filters: entity.filters || {},
        winRate: entity.winRate || 0,
        oosReturn: entity.oosReturn || 0,
        updatedAt: new Date().toISOString(),
      }),
      new Date().toISOString(),
    );
    return true;
  } catch {
    return false;
  }
}

export function listBotEntities({ statuses = ['active', 'graduated'], limit = 40 } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const list = Array.isArray(statuses) && statuses.length ? statuses : ['active'];
    const ph = list.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT id, name, symbol, tf, strategy_id, params_json, filters_json, status,
             initial_capital, goal_capital, equity, peak_equity, return_pct, max_dd_pct,
             profit_factor, win_rate, trades, start_ts, oos_return, evidence_hash, reason, source, created_at, updated_at
      FROM bot_entities WHERE status IN (${ph})
      ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'graduated' THEN 1 ELSE 2 END, updated_at DESC
      LIMIT ?
    `).all(...list, Math.max(1, Math.min(200, Number(limit) || 40)));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      symbol: r.symbol,
      tf: r.tf,
      strategyId: r.strategy_id,
      params: r.params_json ? JSON.parse(r.params_json) : {},
      filters: r.filters_json ? JSON.parse(r.filters_json) : {},
      status: r.status,
      initialCapital: r.initial_capital,
      goalCapital: r.goal_capital,
      equity: r.equity,
      peakEquity: r.peak_equity,
      returnPct: r.return_pct,
      maxDdPct: r.max_dd_pct,
      profitFactor: r.profit_factor,
      winRate: r.win_rate,
      trades: r.trades,
      startTs: r.start_ts,
      oosReturn: r.oos_return,
      evidenceHash: r.evidence_hash,
      reason: r.reason,
      source: r.source,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  } catch {
    return [];
  }
}

export function getEntitiesSummary() {
  const db = getBrainDb();
  if (!db) return { total: 0, active: 0, graduated: 0, trashed: 0 };
  try {
    const r = db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
             SUM(CASE WHEN status = 'graduated' THEN 1 ELSE 0 END) AS graduated,
             SUM(CASE WHEN status = 'trashed' THEN 1 ELSE 0 END) AS trashed
      FROM bot_entities
    `).get();
    return {
      total: Number(r?.total || 0),
      active: Number(r?.active || 0),
      graduated: Number(r?.graduated || 0),
      trashed: Number(r?.trashed || 0),
    };
  } catch {
    return { total: 0, active: 0, graduated: 0, trashed: 0 };
  }
}

export function queueUpsertCandidates(rows = []) {
  const db = getBrainDb();
  if (!db || !Array.isArray(rows) || !rows.length) return 0;
  let n = 0;
  const nowIso = new Date().toISOString();
  try {
    const stmt = db.prepare(`
      INSERT INTO research_queue (id, strategy_id, symbol, tf, priority, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        priority = excluded.priority,
        updated_at = excluded.updated_at
      WHERE research_queue.status = 'pending'
    `);
    db.exec('BEGIN IMMEDIATE');
    for (const r of rows) {
      if (!r?.id || !r.strategyId || !r.symbol) continue;
      stmt.run(String(r.id), String(r.strategyId), String(r.symbol).toUpperCase(), String(r.tf || '1d'), Number(r.priority) || 50, nowIso, nowIso);
      n += 1;
    }
    db.exec('COMMIT');
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return 0;
  }
  return n;
}

export function queueDepth() {
  const db = getBrainDb();
  if (!db) return 0;
  try {
    const r = db.prepare("SELECT COUNT(*) AS n FROM research_queue WHERE status IN ('pending','running') OR (status = 'trashed' AND cooldown_until <= ?)").get(Date.now());
    return Number(r?.n || 0);
  } catch {
    return 0;
  }
}

/** Pick the next candidate: highest priority whose cooldown has expired (pending, running or cooled trashed). */
export function pickQueuedCandidates(limit = 1) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const now = Date.now();
    return db.prepare(`
      SELECT id, strategy_id AS strategyId, symbol, tf, priority, status, attempts, fails, cooldown_until AS cooldownUntil
      FROM research_queue
      WHERE (status IN ('pending', 'running') OR (status = 'trashed' AND cooldown_until <= ?))
        AND cooldown_until <= ?
      ORDER BY priority DESC, attempts ASC, updated_at ASC
      LIMIT ?
    `).all(now, now, Math.max(1, Math.min(50, Number(limit) || 1)));
  } catch {
    return [];
  }
}

export function markCandidateRunning(id) {
  const db = getBrainDb();
  if (!db || !id) return false;
  try {
    db.prepare("UPDATE research_queue SET status = 'running', updated_at = ? WHERE id = ?").run(new Date().toISOString(), String(id));
    return true;
  } catch {
    return false;
  }
}

export function markCandidateResult({ id, status = 'trashed', oosReturn = null, profitFactor = null, reason = null, evidenceHash = null, cooldownMs = 0 } = {}) {
  const db = getBrainDb();
  if (!db || !id) return false;
  try {
    const row = db.prepare('SELECT attempts, fails, best_oos, best_pf FROM research_queue WHERE id = ?').get(String(id));
    const attempts = Number(row?.attempts || 0) + 1;
    const fails = status === 'promoted' ? 0 : Number(row?.fails || 0) + 1;
    const bestOos = oosReturn != null && Number.isFinite(Number(oosReturn))
      ? Math.max(Number(row?.best_oos ?? -Infinity), Number(oosReturn))
      : (row?.best_oos ?? null);
    const bestPf = profitFactor != null && Number.isFinite(Number(profitFactor))
      ? Math.max(Number(row?.best_pf ?? -Infinity), Number(profitFactor))
      : (row?.best_pf ?? null);
    // Adaptive cooldown: 1st fail 12h → 2nd 36h → 3rd+ 72h. Promoted candidates never cool down.
    const adaptiveMs = fails >= 3 ? 72 * 3600_000 : fails === 2 ? 36 * 3600_000 : 12 * 3600_000;
    const cooldownUntil = status === 'promoted' ? 0 : Date.now() + (Number(cooldownMs) > 0 ? Number(cooldownMs) : adaptiveMs);
    db.prepare(`
      UPDATE research_queue SET
        status = ?, attempts = ?, fails = ?, best_oos = ?, best_pf = ?,
        last_reason = ?, evidence_hash = ?, cooldown_until = ?, updated_at = ?
      WHERE id = ?
    `).run(
      String(status),
      attempts,
      fails,
      bestOos != null && Number.isFinite(Number(bestOos)) ? Number(bestOos) : null,
      bestPf != null && Number.isFinite(Number(bestPf)) ? Number(bestPf) : null,
      reason ? String(reason).slice(0, 400) : null,
      evidenceHash ? String(evidenceHash) : null,
      cooldownUntil,
      new Date().toISOString(),
      String(id),
    );
    return true;
  } catch {
    return false;
  }
}

export function listCandleSeriesMeta() {
  const db = getBrainDb();
  if (!db) return [];
  try {
    return db.prepare(`
      SELECT symbol, tf, COUNT(*) AS cnt, MAX(updated_at) AS lastUpd
      FROM candles_cache GROUP BY symbol, tf
    `).all().map((r) => ({ symbol: r.symbol, tf: r.tf, cnt: Number(r.cnt || 0), lastUpd: Number(r.lastUpd || 0) }));
  } catch {
    return [];
  }
}

export function brainMetaSet(key, value) {
  const db = getBrainDb();
  if (!db || !key) return false;
  try {
    db.prepare(`
      INSERT INTO brain_meta (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(String(key), JSON.stringify(value ?? null), new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}

export function brainMetaGet(key) {
  const db = getBrainDb();
  if (!db || !key) return null;
  try {
    const r = db.prepare('SELECT value FROM brain_meta WHERE key = ?').get(String(key));
    return r?.value ? JSON.parse(r.value) : null;
  } catch {
    return null;
  }
}

/** Database capacity telemetry: file size, WAL size, free pages, row counts. */
export function getDbCapacity() {
  const db = getBrainDb();
  if (!db) return null;
  try {
    const pageSize = Number(db.prepare('PRAGMA page_size').get()?.page_size || 0);
    const pageCount = Number(db.prepare('PRAGMA page_count').get()?.page_count || 0);
    const freelist = Number(db.prepare('PRAGMA freelist_count').get()?.freelist_count || 0);
    const journal = db.prepare('PRAGMA journal_mode').get()?.journal_mode || null;
    let fileBytes = 0; let walBytes = 0; let shmBytes = 0;
    try { fileBytes = fs.statSync(SQL_FILE).size; } catch { /* ignore */ }
    try { walBytes = fs.statSync(`${SQL_FILE}-wal`).size; } catch { /* ignore */ }
    try { shmBytes = fs.statSync(`${SQL_FILE}-shm`).size; } catch { /* ignore */ }
    const tables = {};
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
      for (const t of names) {
        try { tables[t.name] = Number(db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get()?.n || 0); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    return {
      fileMB: +(fileBytes / 1048576).toFixed(2),
      walMB: +(walBytes / 1048576).toFixed(2),
      totalMB: +((fileBytes + walBytes + shmBytes) / 1048576).toFixed(2),
      pageSizeBytes: pageSize,
      pages: pageCount,
      freePages: freelist,
      usableMBNow: +(((pageCount - freelist) * pageSize) / 1048576).toFixed(2),
      journalMode: journal,
      freeDiskGB: (() => { try { return undefined; } catch { return undefined; } })(),
      tables,
    };
  } catch {
    return null;
  }
}

/** Routine maintenance: refresh planner stats and fold the WAL when it grows large. */
export function optimizeBrainDb({ aggressive = false } = {}) {
  const db = getBrainDb();
  if (!db) return { ok: false };
  try {
    db.exec('PRAGMA optimize;');
    if (aggressive) {
      try { db.exec('ANALYZE;'); } catch { /* ignore */ }
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* ignore */ }
    } else {
      try { db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch { /* ignore */ }
    }
    return { ok: true, at: new Date().toISOString(), aggressive };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---------- 6. Gann Brain: cumulative proofs, history, events, research, bot pipeline ----------

export function upsertGannProof(row = {}) {
  const db = getBrainDb();
  if (!db || !row?.configId || !row?.symbol || !row?.tf) return false;
  try {
    db.prepare(`
      INSERT INTO gann_proofs (
        config_id, family, symbol, tf, samples, hits, hit_rate, baseline, lift, pass,
        bars, from_ts, to_ts, reasons_json, measured_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(config_id, symbol, tf) DO UPDATE SET
        family = excluded.family, samples = excluded.samples, hits = excluded.hits,
        hit_rate = excluded.hit_rate, baseline = excluded.baseline, lift = excluded.lift,
        pass = excluded.pass, bars = excluded.bars, from_ts = excluded.from_ts, to_ts = excluded.to_ts,
        reasons_json = excluded.reasons_json, measured_at = excluded.measured_at
    `).run(
      String(row.configId),
      String(row.family || 'unknown'),
      String(row.symbol).toUpperCase(),
      String(row.tf || '1d').toLowerCase(),
      Number(row.samples) || 0,
      Number(row.hits) || 0,
      Number(row.hitRate) || 0,
      Number(row.baseline) || 0,
      Number(row.lift) || 0,
      row.pass ? 1 : 0,
      Number(row.bars) || 0,
      Number.isFinite(Number(row.fromTs)) ? Number(row.fromTs) : null,
      Number.isFinite(Number(row.toTs)) ? Number(row.toTs) : null,
      Array.isArray(row.reasons) ? JSON.stringify(row.reasons.slice(0, 4)) : null,
      String(row.measuredAt || new Date().toISOString()),
    );
    return true;
  } catch {
    return false;
  }
}

export function listGannProofs({ limit = 200, family = null, passOnly = false, symbol = null, tf = null } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const where = [];
    const args = [];
    if (family) { where.push('family = ?'); args.push(String(family)); }
    if (passOnly) where.push('pass = 1');
    if (symbol) { where.push('symbol = ?'); args.push(String(symbol).toUpperCase()); }
    if (tf) { where.push('tf = ?'); args.push(String(tf).toLowerCase()); }
    const sql = `SELECT * FROM gann_proofs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY pass DESC, lift DESC, hit_rate DESC LIMIT ?`;
    const rows = db.prepare(sql).all(...args, Math.max(1, Math.min(2000, Number(limit) || 200)));
    return rows.map((r) => ({
      configId: r.config_id,
      family: r.family,
      symbol: r.symbol,
      tf: r.tf,
      samples: Number(r.samples) || 0,
      hits: Number(r.hits) || 0,
      hitRate: Number(r.hit_rate) || 0,
      baseline: Number(r.baseline) || 0,
      lift: Number(r.lift) || 0,
      pass: !!r.pass,
      bars: Number(r.bars) || 0,
      fromTs: r.from_ts,
      toTs: r.to_ts,
      reasons: r.reasons_json ? (() => { try { return JSON.parse(r.reasons_json); } catch { return []; } })() : [],
      measuredAt: r.measured_at,
    }));
  } catch {
    return [];
  }
}

export function insertGannProofHistory(rows = []) {
  const db = getBrainDb();
  if (!db || !Array.isArray(rows) || !rows.length) return 0;
  try {
    const stmt = db.prepare(`
      INSERT INTO gann_proof_history (config_id, family, measured_at, series_count, pass_count, avg_hit_rate, avg_lift, samples)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let n = 0;
    for (const r of rows) {
      if (!r?.configId) continue;
      stmt.run(
        String(r.configId),
        String(r.family || 'unknown'),
        String(r.measuredAt || new Date().toISOString()),
        Number(r.seriesCount) || 0,
        Number(r.passCount) || 0,
        Number(r.avgHitRate) || 0,
        Number(r.avgLift) || 0,
        Number(r.samples) || 0,
      );
      n += 1;
    }
    return n;
  } catch {
    return 0;
  }
}

export function listGannProofHistory({ configId = null, limit = 120 } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const lim = Math.max(1, Math.min(1000, Number(limit) || 120));
    const rows = configId
      ? db.prepare('SELECT * FROM gann_proof_history WHERE config_id = ? ORDER BY measured_at DESC, id DESC LIMIT ?').all(String(configId), lim)
      : db.prepare('SELECT * FROM gann_proof_history ORDER BY id DESC LIMIT ?').all(lim);
    return rows.map((r) => ({
      id: r.id,
      configId: r.config_id,
      family: r.family,
      measuredAt: r.measured_at,
      seriesCount: Number(r.series_count) || 0,
      passCount: Number(r.pass_count) || 0,
      avgHitRate: Number(r.avg_hit_rate) || 0,
      avgLift: Number(r.avg_lift) || 0,
      samples: Number(r.samples) || 0,
    }));
  } catch {
    return [];
  }
}

export function upsertGannEvents(rows = []) {
  const db = getBrainDb();
  if (!db || !Array.isArray(rows) || !rows.length) return 0;
  try {
    const stmt = db.prepare(`
      INSERT INTO gann_events (id, config_id, family, symbol, tf, event_date, kind, title, detail, hit_rate, lift)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, detail = excluded.detail, hit_rate = excluded.hit_rate, lift = excluded.lift
    `);
    let n = 0;
    for (const r of rows) {
      if (!r?.id) continue;
      stmt.run(
        String(r.id),
        r.configId ? String(r.configId) : null,
        r.family ? String(r.family) : null,
        r.symbol ? String(r.symbol).toUpperCase() : null,
        r.tf ? String(r.tf).toLowerCase() : null,
        r.date ? String(r.date) : null,
        r.kind ? String(r.kind) : 'evidence',
        r.title ? String(r.title).slice(0, 240) : null,
        r.detail ? String(r.detail).slice(0, 600) : null,
        Number(r.hitRate) || 0,
        Number(r.lift) || 0,
      );
      n += 1;
    }
    // Keep the ledger bounded: drop events older than the newest 400.
    try {
      db.prepare(`DELETE FROM gann_events WHERE id NOT IN (SELECT id FROM gann_events ORDER BY created_at DESC, id DESC LIMIT 400)`).run();
    } catch { /* ignore */ }
    return n;
  } catch {
    return 0;
  }
}

export function listGannEvents({ limit = 30, symbol = null } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const lim = Math.max(1, Math.min(400, Number(limit) || 30));
    const rows = symbol
      ? db.prepare('SELECT * FROM gann_events WHERE symbol = ? ORDER BY event_date DESC, created_at DESC LIMIT ?').all(String(symbol).toUpperCase(), lim)
      : db.prepare('SELECT * FROM gann_events ORDER BY event_date DESC, created_at DESC LIMIT ?').all(lim);
    return rows.map((r) => ({
      id: r.id,
      configId: r.config_id,
      family: r.family,
      symbol: r.symbol,
      tf: r.tf,
      date: r.event_date,
      kind: r.kind,
      title: r.title,
      detail: r.detail,
      hitRate: Number(r.hit_rate) || 0,
      lift: Number(r.lift) || 0,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

export function upsertGannResearch(rows = []) {
  const db = getBrainDb();
  if (!db || !Array.isArray(rows) || !rows.length) return 0;
  try {
    const stmt = db.prepare(`
      INSERT INTO gann_research (id, kind, source, title, url, channel, published_at, summary, tags_json, relevance, found_at, used)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        summary = excluded.summary, tags_json = excluded.tags_json, relevance = excluded.relevance, found_at = excluded.found_at
    `);
    let n = 0;
    for (const r of rows) {
      if (!r?.id || !r?.title) continue;
      stmt.run(
        String(r.id),
        String(r.kind || 'web'),
        r.source ? String(r.source).slice(0, 120) : null,
        String(r.title).slice(0, 260),
        r.url ? String(r.url).slice(0, 500) : null,
        r.channel ? String(r.channel).slice(0, 120) : null,
        r.publishedAt ? String(r.publishedAt).slice(0, 40) : null,
        r.summary ? String(r.summary).slice(0, 500) : null,
        Array.isArray(r.tags) ? JSON.stringify(r.tags.slice(0, 8)) : null,
        Number(r.relevance) || 0,
        String(r.foundAt || new Date().toISOString()),
        r.used ? 1 : 0,
      );
      n += 1;
    }
    try {
      db.prepare(`DELETE FROM gann_research WHERE id NOT IN (SELECT id FROM gann_research ORDER BY found_at DESC, id DESC LIMIT 600)`).run();
    } catch { /* ignore */ }
    return n;
  } catch {
    return 0;
  }
}

export function listGannResearch({ limit = 30, kind = null } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const lim = Math.max(1, Math.min(600, Number(limit) || 30));
    const rows = kind
      ? db.prepare('SELECT * FROM gann_research WHERE kind = ? ORDER BY found_at DESC, relevance DESC LIMIT ?').all(String(kind), lim)
      : db.prepare('SELECT * FROM gann_research ORDER BY found_at DESC, relevance DESC LIMIT ?').all(lim);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      source: r.source,
      title: r.title,
      url: r.url,
      channel: r.channel,
      publishedAt: r.published_at,
      summary: r.summary,
      tags: r.tags_json ? (() => { try { return JSON.parse(r.tags_json); } catch { return []; } })() : [],
      relevance: Number(r.relevance) || 0,
      foundAt: r.found_at,
      used: !!r.used,
    }));
  } catch {
    return [];
  }
}

export function upsertGannBot(row = {}) {
  const db = getBrainDb();
  if (!db || !row?.id || !row?.strategyId || !row?.symbol || !row?.tf) return false;
  try {
    db.prepare(`
      INSERT INTO gann_bots (
        id, config_id, family, strategy_id, symbol, tf, stage, entity_id, desk_id,
        oos_return, profit_factor, holdout_pct, readiness, live_return, live_trades, note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        config_id = excluded.config_id, family = excluded.family, strategy_id = excluded.strategy_id,
        stage = excluded.stage, entity_id = COALESCE(excluded.entity_id, gann_bots.entity_id),
        desk_id = COALESCE(excluded.desk_id, gann_bots.desk_id),
        oos_return = COALESCE(excluded.oos_return, gann_bots.oos_return),
        profit_factor = COALESCE(excluded.profit_factor, gann_bots.profit_factor),
        holdout_pct = COALESCE(excluded.holdout_pct, gann_bots.holdout_pct),
        readiness = COALESCE(excluded.readiness, gann_bots.readiness),
        live_return = COALESCE(excluded.live_return, gann_bots.live_return),
        live_trades = COALESCE(excluded.live_trades, gann_bots.live_trades),
        note = excluded.note, updated_at = excluded.updated_at
    `).run(
      String(row.id),
      row.configId ? String(row.configId) : null,
      row.family ? String(row.family) : null,
      String(row.strategyId),
      String(row.symbol).toUpperCase(),
      String(row.tf || '1d').toLowerCase(),
      String(row.stage || 'queued'),
      row.entityId ? String(row.entityId) : null,
      row.deskId ? String(row.deskId) : null,
      row.oosReturn == null ? null : Number(row.oosReturn),
      row.profitFactor == null ? null : Number(row.profitFactor),
      row.holdoutPct == null ? null : Number(row.holdoutPct),
      row.readiness == null ? null : Number(row.readiness),
      row.liveReturn == null ? null : Number(row.liveReturn),
      row.liveTrades == null ? null : Number(row.liveTrades),
      row.note ? String(row.note).slice(0, 500) : null,
      String(row.updatedAt || new Date().toISOString()),
    );
    return true;
  } catch {
    return false;
  }
}

export function listGannBots({ limit = 60, stage = null, strategyId = null, symbol = null, tf = null } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const where = [];
    const args = [];
    if (stage) { where.push('stage = ?'); args.push(String(stage)); }
    if (strategyId) { where.push('strategy_id = ?'); args.push(String(strategyId)); }
    if (symbol) { where.push('symbol = ?'); args.push(String(symbol).toUpperCase()); }
    if (tf) { where.push('tf = ?'); args.push(String(tf).toLowerCase()); }
    const rows = db.prepare(`SELECT * FROM gann_bots ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...args, Math.max(1, Math.min(500, Number(limit) || 60)));
    return rows.map((r) => ({
      id: r.id,
      configId: r.config_id,
      family: r.family,
      strategyId: r.strategy_id,
      symbol: r.symbol,
      tf: r.tf,
      stage: r.stage,
      entityId: r.entity_id,
      deskId: r.desk_id,
      oosReturn: r.oos_return,
      profitFactor: r.profit_factor,
      holdoutPct: r.holdout_pct,
      readiness: r.readiness,
      liveReturn: r.live_return,
      liveTrades: Number(r.live_trades) || 0,
      note: r.note,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  } catch {
    return [];
  }
}

export function getGannBrainStats() {
  const db = getBrainDb();
  const empty = { proofs: 0, proven: 0, series: 0, configs: 0, events: 0, research: 0, bots: 0, live: 0 };
  if (!db) return empty;
  try {
    const p = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN pass = 1 THEN 1 ELSE 0 END) AS proven,
        COUNT(DISTINCT symbol || '|' || tf) AS series FROM gann_proofs`).get();
    const c = db.prepare(`SELECT COUNT(DISTINCT config_id) AS n FROM gann_proofs WHERE pass = 1`).get();
    const e = db.prepare('SELECT COUNT(*) AS n FROM gann_events').get();
    const r = db.prepare('SELECT COUNT(*) AS n FROM gann_research').get();
    const b = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN stage = 'live' THEN 1 ELSE 0 END) AS live FROM gann_bots").get();
    return {
      proofs: Number(p?.total || 0),
      proven: Number(p?.proven || 0),
      series: Number(p?.series || 0),
      configs: Number(c?.n || 0),
      events: Number(e?.n || 0),
      research: Number(r?.n || 0),
      bots: Number(b?.total || 0),
      live: Number(b?.live || 0),
    };
  } catch {
    return empty;
  }
}

// ---------- 7. Copy-Trader Brain: per-trader data store, patterns, mimic bots, live follows ----------

function parseJsonSafe(text, fallback = null) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

export function upsertCopyTrader(row = {}) {
  const db = getBrainDb();
  if (!db || !row?.code) return false;
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO copy_traders (
        code, name, style, style_reason, score, roi_pct, win_rate_pct, pnl_usd, aum_usd, copiers, lead_days,
        trades_analyzed, hist_win_rate, hist_avg_pnl_pct, hist_profit_factor, hist_avg_hold_minutes,
        hist_median_hold_minutes, day_share_pct, hist_avg_lever, hist_median_lever, hist_long_bias_pct,
        first_trade_ts, last_trade_ts, meta_json, synced_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(code) DO UPDATE SET
        name = excluded.name, style = excluded.style, style_reason = excluded.style_reason, score = excluded.score,
        roi_pct = excluded.roi_pct, win_rate_pct = excluded.win_rate_pct, pnl_usd = excluded.pnl_usd,
        aum_usd = excluded.aum_usd, copiers = excluded.copiers, lead_days = excluded.lead_days,
        trades_analyzed = excluded.trades_analyzed, hist_win_rate = excluded.hist_win_rate,
        hist_avg_pnl_pct = excluded.hist_avg_pnl_pct, hist_profit_factor = excluded.hist_profit_factor,
        hist_avg_hold_minutes = excluded.hist_avg_hold_minutes, hist_median_hold_minutes = excluded.hist_median_hold_minutes,
        day_share_pct = excluded.day_share_pct, hist_avg_lever = excluded.hist_avg_lever,
        hist_median_lever = excluded.hist_median_lever, hist_long_bias_pct = excluded.hist_long_bias_pct,
        first_trade_ts = excluded.first_trade_ts, last_trade_ts = excluded.last_trade_ts,
        meta_json = excluded.meta_json, synced_at = excluded.synced_at, updated_at = excluded.updated_at
    `).run(
      String(row.code),
      row.name ? String(row.name).slice(0, 120) : null,
      String(row.style || 'unknown'),
      row.styleReason ? String(row.styleReason).slice(0, 400) : null,
      Number(row.score) || 0,
      Number(row.roiPct) || 0,
      Number(row.winRatePct) || 0,
      Number(row.pnlUsd) || 0,
      Number(row.aumUsd) || 0,
      Number(row.copiers) || 0,
      Number(row.leadDays) || 0,
      Number(row.tradesAnalyzed) || 0,
      Number(row.histWinRate) || 0,
      Number(row.histAvgPnlPct) || 0,
      Number(row.histProfitFactor) || 0,
      Number(row.histAvgHoldMinutes) || 0,
      Number(row.histMedianHoldMinutes) || 0,
      Number(row.daySharePct) || 0,
      Number(row.histAvgLever) || 0,
      Number(row.histMedianLever) || 0,
      Number(row.histLongBiasPct) || 0,
      row.firstTradeTs ? Number(row.firstTradeTs) : null,
      row.lastTradeTs ? Number(row.lastTradeTs) : null,
      row.meta ? JSON.stringify(row.meta) : null,
      now,
      now,
    );
    return true;
  } catch {
    return false;
  }
}

export function listCopyTraders({ style = null, limit = 50 } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const lim = Math.max(1, Math.min(200, Number(limit) || 50));
    const rows = style
      ? db.prepare('SELECT * FROM copy_traders WHERE style = ? ORDER BY hist_avg_pnl_pct DESC, score DESC LIMIT ?').all(String(style), lim)
      : db.prepare('SELECT * FROM copy_traders ORDER BY score DESC, roi_pct DESC LIMIT ?').all(lim);
    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      style: r.style,
      styleReason: r.style_reason,
      score: r.score,
      roiPct: r.roi_pct,
      winRatePct: r.win_rate_pct,
      pnlUsd: r.pnl_usd,
      aumUsd: r.aum_usd,
      copiers: r.copiers,
      leadDays: r.lead_days,
      tradesAnalyzed: r.trades_analyzed,
      histWinRate: r.hist_win_rate,
      histAvgPnlPct: r.hist_avg_pnl_pct,
      histProfitFactor: r.hist_profit_factor,
      histAvgHoldMinutes: r.hist_avg_hold_minutes,
      histMedianHoldMinutes: r.hist_median_hold_minutes,
      daySharePct: r.day_share_pct,
      histAvgLever: r.hist_avg_lever,
      histMedianLever: r.hist_median_lever,
      histLongBiasPct: r.hist_long_bias_pct,
      firstTradeTs: r.first_trade_ts,
      lastTradeTs: r.last_trade_ts,
      meta: parseJsonSafe(r.meta_json, {}),
      syncedAt: r.synced_at,
    }));
  } catch {
    return [];
  }
}

export function replaceCopyTraderTrades(traderCode, trades = []) {
  const db = getBrainDb();
  if (!db || !traderCode) return 0;
  try {
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO copy_trader_trades (
        trader_code, trade_key, inst_id, symbol, side, entry, exit, pnl_usd, pnl_pct, lever, margin_usd,
        open_ts, close_ts, hold_minutes, open_hour_utc, weekday, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(trader_code, trade_key) DO UPDATE SET
        entry = excluded.entry, exit = excluded.exit, pnl_usd = excluded.pnl_usd, pnl_pct = excluded.pnl_pct,
        close_ts = excluded.close_ts, hold_minutes = excluded.hold_minutes, synced_at = excluded.synced_at
    `);
    let n = 0;
    db.exec('BEGIN IMMEDIATE');
    for (const t of trades) {
      if (!t?.instId || !(Number(t.closedAt) > 0)) continue;
      const key = String(t.subPosId || `${t.instId}|${t.openTime || 0}|${t.closedAt}|${t.side}`);
      const openTs = Number(t.openTime) || (Number(t.closedAt) - (Number(t.holdMinutes) || 0) * 60000) || null;
      const dt = openTs ? new Date(openTs) : null;
      stmt.run(
        String(traderCode),
        key,
        String(t.instId),
        String(t.symbol || ''),
        t.side === 'short' ? 'short' : 'long',
        Number(t.entry) || 0,
        Number(t.exit) || 0,
        Number(t.pnlUsd) || 0,
        Number(t.pnlPct) || 0,
        Number(t.lever) || 0,
        Number(t.marginUsd) || 0,
        openTs,
        Number(t.closedAt) || 0,
        Number(t.holdMinutes) || 0,
        dt ? dt.getUTCHours() : null,
        dt ? dt.getUTCDay() : null,
        now,
      );
      n += 1;
    }
    db.exec('COMMIT');
    return n;
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return 0;
  }
}

export function listCopyTraderTrades(traderCode, limit = 500) {
  const db = getBrainDb();
  if (!db || !traderCode) return [];
  try {
    return db.prepare('SELECT * FROM copy_trader_trades WHERE trader_code = ? ORDER BY close_ts ASC LIMIT ?')
      .all(String(traderCode), Math.max(1, Math.min(2000, Number(limit) || 500)))
      .map((r) => ({
        tradeKey: r.trade_key,
        instId: r.inst_id,
        symbol: r.symbol,
        side: r.side,
        entry: r.entry,
        exit: r.exit,
        pnlUsd: r.pnl_usd,
        pnlPct: r.pnl_pct,
        lever: r.lever,
        marginUsd: r.margin_usd,
        openTs: r.open_ts,
        closeTs: r.close_ts,
        holdMinutes: r.hold_minutes,
        openHourUtc: r.open_hour_utc,
        weekday: r.weekday,
      }));
  } catch {
    return [];
  }
}

export function replaceCopyPatterns(traderCode, rows = []) {
  const db = getBrainDb();
  if (!db || !traderCode) return 0;
  try {
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO copy_trader_patterns (
        trader_code, pattern_key, kind, label, conditions_json, samples_train, win_rate_train, avg_pnl_train, pf_train,
        samples_test, win_rate_test, avg_pnl_test, pf_test, lift, verdict, tested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(trader_code, pattern_key) DO UPDATE SET
        kind = excluded.kind, label = excluded.label, conditions_json = excluded.conditions_json,
        samples_train = excluded.samples_train, win_rate_train = excluded.win_rate_train,
        avg_pnl_train = excluded.avg_pnl_train, pf_train = excluded.pf_train, samples_test = excluded.samples_test,
        win_rate_test = excluded.win_rate_test, avg_pnl_test = excluded.avg_pnl_test, pf_test = excluded.pf_test,
        lift = excluded.lift, verdict = excluded.verdict, tested_at = excluded.tested_at
    `);
    db.exec('BEGIN IMMEDIATE');
    db.prepare('DELETE FROM copy_trader_patterns WHERE trader_code = ?').run(String(traderCode));
    let n = 0;
    for (const p of rows) {
      if (!p?.patternKey) continue;
      stmt.run(
        String(traderCode),
        String(p.patternKey),
        p.kind ? String(p.kind) : null,
        p.label ? String(p.label).slice(0, 200) : null,
        JSON.stringify(p.conditions || {}),
        Number(p.samplesTrain) || 0,
        Number(p.winRateTrain) || 0,
        Number(p.avgPnlTrain) || 0,
        Number(p.pfTrain) || 0,
        Number(p.samplesTest) || 0,
        Number(p.winRateTest) || 0,
        Number(p.avgPnlTest) || 0,
        Number(p.pfTest) || 0,
        Number(p.lift) || 0,
        String(p.verdict || 'failed'),
        now,
      );
      n += 1;
    }
    db.exec('COMMIT');
    return n;
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return 0;
  }
}

export function listCopyPatterns({ traderCode = null, provenOnly = false, limit = 80 } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const where = [];
    const args = [];
    if (traderCode) { where.push('trader_code = ?'); args.push(String(traderCode)); }
    if (provenOnly) where.push("verdict = 'proven'");
    const rows = db.prepare(`SELECT * FROM copy_trader_patterns ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE verdict WHEN 'proven' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, pf_test DESC, samples_test DESC
      LIMIT ?`).all(...args, Math.max(1, Math.min(600, Number(limit) || 80)));
    return rows.map((r) => ({
      traderCode: r.trader_code,
      patternKey: r.pattern_key,
      kind: r.kind,
      label: r.label,
      conditions: parseJsonSafe(r.conditions_json, {}),
      samplesTrain: r.samples_train,
      winRateTrain: r.win_rate_train,
      avgPnlTrain: r.avg_pnl_train,
      pfTrain: r.pf_train,
      samplesTest: r.samples_test,
      winRateTest: r.win_rate_test,
      avgPnlTest: r.avg_pnl_test,
      pfTest: r.pf_test,
      lift: r.lift,
      verdict: r.verdict,
      testedAt: r.tested_at,
    }));
  } catch {
    return [];
  }
}

export function upsertCopyBot(row = {}) {
  const db = getBrainDb();
  if (!db || !row?.traderCode) return false;
  try {
    const now = new Date().toISOString();
    const id = String(row.id || `cb_${row.traderCode}`);
    db.prepare(`
      INSERT INTO copy_trader_bots (
        id, trader_code, trader_name, style, stage, rules_json, backtest_json, trader_metrics_json, bot_metrics_json,
        fidelity, coverage, live_follows, live_open, live_closed, live_wins, live_win_rate, live_avg_pnl, live_pnl_sum,
        note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(trader_code) DO UPDATE SET
        trader_name = excluded.trader_name, style = excluded.style, stage = excluded.stage,
        rules_json = excluded.rules_json, backtest_json = excluded.backtest_json,
        trader_metrics_json = excluded.trader_metrics_json, bot_metrics_json = excluded.bot_metrics_json,
        fidelity = excluded.fidelity, coverage = excluded.coverage, live_follows = excluded.live_follows,
        live_open = excluded.live_open, live_closed = excluded.live_closed, live_wins = excluded.live_wins,
        live_win_rate = excluded.live_win_rate, live_avg_pnl = excluded.live_avg_pnl, live_pnl_sum = excluded.live_pnl_sum,
        note = excluded.note, updated_at = excluded.updated_at
    `).run(
      id,
      String(row.traderCode),
      row.traderName ? String(row.traderName).slice(0, 120) : null,
      String(row.style || 'unknown'),
      String(row.stage || 'collecting'),
      JSON.stringify(row.rules || {}),
      JSON.stringify(row.backtest || {}),
      JSON.stringify(row.traderMetrics || {}),
      JSON.stringify(row.botMetrics || {}),
      Number(row.fidelity) || 0,
      Number(row.coverage) || 0,
      Number(row.liveFollows) || 0,
      Number(row.liveOpen) || 0,
      Number(row.liveClosed) || 0,
      Number(row.liveWins) || 0,
      Number(row.liveWinRate) || 0,
      Number(row.liveAvgPnl) || 0,
      Number(row.livePnlSum) || 0,
      row.note ? String(row.note).slice(0, 600) : null,
      now,
      now,
    );
    return true;
  } catch {
    return false;
  }
}

function mapCopyBot(r) {
  return {
    id: r.id,
    traderCode: r.trader_code,
    traderName: r.trader_name,
    style: r.style,
    stage: r.stage,
    rules: parseJsonSafe(r.rules_json, {}),
    backtest: parseJsonSafe(r.backtest_json, {}),
    traderMetrics: parseJsonSafe(r.trader_metrics_json, {}),
    botMetrics: parseJsonSafe(r.bot_metrics_json, {}),
    fidelity: r.fidelity,
    coverage: r.coverage,
    liveFollows: r.live_follows,
    liveOpen: r.live_open,
    liveClosed: r.live_closed,
    liveWins: r.live_wins,
    liveWinRate: r.live_win_rate,
    liveAvgPnl: r.live_avg_pnl,
    livePnlSum: r.live_pnl_sum,
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listCopyBots({ limit = 60, stage = null, style = null } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const where = [];
    const args = [];
    if (stage) { where.push('stage = ?'); args.push(String(stage)); }
    if (style) { where.push('style = ?'); args.push(String(style)); }
    const rows = db.prepare(`SELECT * FROM copy_trader_bots ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE stage WHEN 'proven' THEN 0 WHEN 'live_testing' THEN 1 WHEN 'backtested' THEN 2 WHEN 'researching' THEN 3 ELSE 4 END,
        fidelity DESC, updated_at DESC LIMIT ?`).all(...args, Math.max(1, Math.min(300, Number(limit) || 60)));
    return rows.map(mapCopyBot);
  } catch {
    return [];
  }
}

export function getCopyBotByTrader(traderCode) {
  const db = getBrainDb();
  if (!db || !traderCode) return null;
  try {
    const r = db.prepare('SELECT * FROM copy_trader_bots WHERE trader_code = ?').get(String(traderCode));
    return r ? mapCopyBot(r) : null;
  } catch {
    return null;
  }
}

export function upsertCopyFollow(row = {}) {
  const db = getBrainDb();
  if (!db || !row?.id || !row?.traderCode) return false;
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO copy_trader_follows (
        id, trader_code, bot_id, inst_id, symbol, side, entry, exit, mark, opened_at, closed_at,
        status, pnl_pct, trader_pnl_pct, rule_note, note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        mark = excluded.mark, trader_pnl_pct = excluded.trader_pnl_pct, updated_at = excluded.updated_at
    `).run(
      String(row.id),
      String(row.traderCode),
      row.botId ? String(row.botId) : null,
      row.instId ? String(row.instId) : null,
      row.symbol ? String(row.symbol).toUpperCase() : null,
      row.side === 'short' ? 'short' : 'long',
      Number(row.entry) || 0,
      row.exit == null ? null : Number(row.exit),
      Number(row.mark) || Number(row.entry) || 0,
      row.openedAt ? Number(row.openedAt) : null,
      row.closedAt ? Number(row.closedAt) : null,
      String(row.status || 'open'),
      row.pnlPct == null ? null : Number(row.pnlPct),
      row.traderPnlPct == null ? null : Number(row.traderPnlPct),
      row.ruleNote ? String(row.ruleNote).slice(0, 300) : null,
      row.note ? String(row.note).slice(0, 300) : null,
      now,
      now,
    );
    return true;
  } catch {
    return false;
  }
}

export function closeCopyFollow(id, { exit = null, pnlPct = null, closedAt = Date.now(), note = null } = {}) {
  const db = getBrainDb();
  if (!db || !id) return false;
  try {
    db.prepare(`
      UPDATE copy_trader_follows SET status = 'closed', exit = ?, pnl_pct = ?, closed_at = ?, note = COALESCE(?, note), updated_at = ?
      WHERE id = ? AND status = 'open'
    `).run(
      exit == null ? null : Number(exit),
      pnlPct == null ? null : Number(pnlPct),
      Number(closedAt) || Date.now(),
      note ? String(note).slice(0, 300) : null,
      new Date().toISOString(),
      String(id),
    );
    return true;
  } catch {
    return false;
  }
}

function mapCopyFollow(r) {
  return {
    id: r.id,
    traderCode: r.trader_code,
    botId: r.bot_id,
    instId: r.inst_id,
    symbol: r.symbol,
    side: r.side,
    entry: r.entry,
    exit: r.exit,
    mark: r.mark,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    status: r.status,
    pnlPct: r.pnl_pct,
    traderPnlPct: r.trader_pnl_pct,
    ruleNote: r.rule_note,
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listOpenCopyFollows(traderCode = null) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const rows = traderCode
      ? db.prepare("SELECT * FROM copy_trader_follows WHERE trader_code = ? AND status = 'open' ORDER BY opened_at DESC").all(String(traderCode))
      : db.prepare("SELECT * FROM copy_trader_follows WHERE status = 'open' ORDER BY opened_at DESC").all();
    return rows.map(mapCopyFollow);
  } catch {
    return [];
  }
}

export function listCopyFollows({ traderCode = null, limit = 80, status = null } = {}) {
  const db = getBrainDb();
  if (!db) return [];
  try {
    const where = [];
    const args = [];
    if (traderCode) { where.push('trader_code = ?'); args.push(String(traderCode)); }
    if (status) { where.push('status = ?'); args.push(String(status)); }
    else where.push("status != 'seen'");
    const rows = db.prepare(`SELECT * FROM copy_trader_follows ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY COALESCE(closed_at, opened_at) DESC LIMIT ?`).all(...args, Math.max(1, Math.min(1000, Number(limit) || 80)));
    return rows.map(mapCopyFollow);
  } catch {
    return [];
  }
}

export function getCopyBrainStats() {
  const db = getBrainDb();
  const empty = { traders: 0, day: 0, swing: 0, trades: 0, patterns: 0, provenPatterns: 0, bots: 0, liveTesting: 0, proven: 0, follows: 0, followsOpen: 0 };
  if (!db) return empty;
  try {
    const t = db.prepare('SELECT COUNT(*) AS n, SUM(CASE WHEN style = \'day\' THEN 1 ELSE 0 END) AS day, SUM(CASE WHEN style = \'swing\' THEN 1 ELSE 0 END) AS swing FROM copy_traders').get();
    const tr = db.prepare('SELECT COUNT(*) AS n FROM copy_trader_trades').get();
    const p = db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN verdict = 'proven' THEN 1 ELSE 0 END) AS proven FROM copy_trader_patterns").get();
    const b = db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN stage = 'live_testing' THEN 1 ELSE 0 END) AS live, SUM(CASE WHEN stage = 'proven' THEN 1 ELSE 0 END) AS proven FROM copy_trader_bots").get();
    const f = db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open FROM copy_trader_follows WHERE status != 'seen'").get();
    return {
      traders: Number(t?.n || 0),
      day: Number(t?.day || 0),
      swing: Number(t?.swing || 0),
      trades: Number(tr?.n || 0),
      patterns: Number(p?.n || 0),
      provenPatterns: Number(p?.proven || 0),
      bots: Number(b?.n || 0),
      liveTesting: Number(b?.live || 0),
      proven: Number(b?.proven || 0),
      follows: Number(f?.n || 0),
      followsOpen: Number(f?.open || 0),
    };
  } catch {
    return empty;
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
