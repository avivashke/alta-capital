// Inner Brain — Continuous Strategy Lab, Bot Entities ($10k → $100k) & Failing-Bot Healer
//
// Runs inside the local 24/7 brain step (brain_cycle.mjs) on the Base Server. Every call is
// time-boxed so it never blocks the 15-minute firm cycle.
//
//   1. WAREHOUSE: warms the local SQLite candles_cache so every test reads real candles from
//      data/alta.db in milliseconds instead of hitting the network.
//   2. SMART TESTING: pulls candidates from the SQLite research_queue, ranked by the Bayesian
//      UCB score of the inner brain (internal_brain.js) + active entity families. Each candidate
//      goes through the deterministic factory (train slice → mutations → locked 25% holdout →
//      ±15% stability → 7-gate reality proof). Every experiment is written to experiments_history.
//   3. TRASH: a candidate that fails is marked "trashed" with an adaptive cooldown (12h → 36h → 72h)
//      so compute is never wasted on proven dead-ends.
//   4. UPLOAD: a graduated candidate becomes a BOT ENTITY in the system with its own $10,000 case
//      and a goal of $100,000. Its equity is re-measured from the real candles on every step.
//      If it reaches the goal it is marked "graduated". If it bleeds past the floor it is trashed.
//   5. HEAL: failing existing desks are re-evolved on real data over the current strategy and the
//      brain's top alternatives. A desk that graduates gets the new configuration; a desk that
//      cannot be made profitable is retired and marked as proved unprofitable.

import {
  BARS_PER_YEAR,
  safeTf,
} from './config.js';
import { runBacktest } from './backtest.js';
import { defaultsFor } from './strategies.js';
import { realityProfileFor } from './strict_reality_proof.js';
import { evolveBotToProfitability, buildAutonomousBlueprints } from './deterministic_research_factory.js';

export const ENTITY_INITIAL_CAPITAL = 10000;
export const ENTITY_GOAL_CAPITAL = 100000;
export const ENTITY_FLOOR_FRACTION = 0.70; // trash an entity that loses 30% of its case

const UNIVERSAL_STRATEGIES = [
  'macd_swing',
  'vol_breakout',
  'supertrend_adx',
  'structure_pullback',
  'multi_ema_stack',
  'breakout',
  'regime_trend',
  'quant_volatility_stack',
  'mean_reversion_z',
  'gann_swing_sq9',
  'ema_trend',
  'momentum',
];

export const BRAIN_UNIVERSE = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'AVAXUSDT', 'DOGEUSDT', 'LINKUSDT',
  'NVDA', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'GOOGL', 'META', 'AMD', 'SPY', 'QQQ', 'DIA', 'IWM',
];

export const BRAIN_TIMEFRAMES = ['1d', '4h'];

function nowIso() {
  return new Date().toISOString();
}

function pushEvent(state, level, text) {
  if (!state || !Array.isArray(state.events)) state.events = [];
  state.events.unshift({
    id: `ev_brain_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    level,
    kind: level,
    actor: '🧠 המוח הפנימי',
    text: String(text).slice(0, 400),
  });
  if (state.events.length > 350) state.events.length = 350;
}

function compactEntity(e, dbRow = null) {
  const src = dbRow || e || {};
  return {
    id: src.id,
    name: src.name || e?.name,
    symbol: src.symbol || e?.symbol,
    tf: src.tf || e?.tf,
    strategyId: src.strategyId || src.strategy_id || e?.strategyId,
    params: src.params || (src.params_json ? safeJson(src.params_json) : e?.params) || {},
    filters: src.filters || (src.filters_json ? safeJson(src.filters_json) : e?.filters) || {},
    initialCapital: Number(src.initialCapital ?? src.initial_capital ?? ENTITY_INITIAL_CAPITAL),
    goalCapital: Number(src.goalCapital ?? src.goal_capital ?? ENTITY_GOAL_CAPITAL),
    equity: round2(src.equity ?? ENTITY_INITIAL_CAPITAL),
    peakEquity: round2(src.peakEquity ?? src.peak_equity ?? src.equity ?? ENTITY_INITIAL_CAPITAL),
    returnPct: round2(src.returnPct ?? 0),
    maxDdPct: round2(src.maxDdPct ?? src.max_dd_pct ?? 0),
    profitFactor: round2(src.profitFactor ?? src.profit_factor ?? 0),
    trades: Number(src.trades) || 0,
    winRate: round2(src.winRate ?? 0),
    startTs: Number(src.startTs ?? src.start_ts ?? Date.now()),
    createdAt: src.createdAt || src.created_at || nowIso(),
    updatedAt: src.updatedAt || src.updated_at || nowIso(),
    status: src.status || 'active',
    reason: src.reason || null,
    evidenceHash: src.evidenceHash || src.evidence_hash || null,
    oosReturn: round2(src.oosReturn ?? src.oos_return ?? 0),
    source: src.source || 'inner_brain',
  };
}

function safeJson(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

function round2(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

/** Read candles from the local SQLite warehouse first, then from the live market module. */
async function getCandlesForBrain(symbol, tf, limit = 3000, { forceRefresh = false } = {}) {
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { /* browser / non-DB host */ }
  const dbOn = !!brain?.isBrainDbAvailable?.();
  if (dbOn && !forceRefresh) {
    const cached = brain.readCachedCandles(symbol, tf, limit);
    if (cached?.fresh && cached.candles?.length >= 300) return cached.candles;
  }
  let fetched = null;
  try {
    const { getCandles } = await import('./market.js');
    fetched = await Promise.race([
      getCandles(symbol, tf, { limit, force: forceRefresh }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('candles timeout')), 25000)),
    ]).catch(() => null);
  } catch { /* ignore */ }
  if (fetched?.length && !fetched.__synthetic) {
    if (dbOn) {
      try { brain.upsertCachedCandles(symbol, tf, fetched, fetched.__provider || 'Live'); } catch { /* ignore */ }
    }
    return fetched;
  }
  if (dbOn) {
    const stale = brain.readCachedCandles(symbol, tf, limit);
    if (stale?.candles?.length >= 300) return stale.candles;
  }
  return null;
}

/** Refresh the SQLite candle warehouse for the brain universe (bounded). */
export async function warmCandleWarehouse({ maxSeries = 6, budgetMs = 30000, log = () => {} } = {}) {
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { return { ok: false, refreshed: 0 }; }
  if (!brain.isBrainDbAvailable()) return { ok: false, refreshed: 0 };
  const started = Date.now();
  let refreshed = 0;
  const ttlMs = 4 * 60 * 60_000;
  let metaMap = new Map();
  try {
    const rows = brain.listCandleSeriesMeta ? brain.listCandleSeriesMeta() : [];
    metaMap = new Map(rows.map((r) => [`${r.symbol}|${r.tf}`, r]));
  } catch { /* ignore */ }

  // Fresh first-run series (no bars) before stale ones, so the warehouse grows breadth fast.
  const todo = [];
  for (const symbol of BRAIN_UNIVERSE) {
    for (const tf of BRAIN_TIMEFRAMES) {
      const m = metaMap.get(`${symbol}|${tf}`);
      const stale = !m || Number(m.cnt) < 300 || (Date.now() - Number(m.lastUpd || 0)) > ttlMs;
      if (stale) todo.push({ symbol, tf, missing: !m || Number(m.cnt) < 300 });
    }
  }
  todo.sort((a, b) => Number(b.missing) - Number(a.missing));
  for (const item of todo) {
    if (refreshed >= maxSeries || Date.now() - started > budgetMs) break;
    const candles = await getCandlesForBrain(item.symbol, item.tf, 3000, { forceRefresh: true });
    if (candles?.length >= 300) {
      refreshed += 1;
      log(`[brain-engine] warehouse ${item.symbol} ${item.tf}: ${candles.length} bars`);
    }
  }
  return { ok: true, refreshed, pending: Math.max(0, todo.length - refreshed) };
}

/**
 * Create (or update) a Bot Entity in state + SQLite. A Bot Entity is a proven strategy uploaded
 * to the system with its own $10,000 case and a goal of $100,000.
 */
export async function uploadBotEntity(state, { ev, symbol, tf, brain, log = () => {}, source = 'inner_brain', reasonPrefix = null }) {
  const audit = ev.strictAudit || null;
  const oos = audit?.regular?.oos || {};
  const id = `ent_${ev.strategyId}_${symbol}_${tf}_${Date.now().toString(36)}`;
  const entity = compactEntity({
    id,
    name: `🤖 ${ev.strategyLabel || ev.strategyId} · ${symbol} ${tf}`,
    symbol,
    tf,
    strategyId: ev.strategyId,
    params: ev.winningParams || {},
    filters: ev.winningFilters || {},
    initialCapital: ENTITY_INITIAL_CAPITAL,
    goalCapital: ENTITY_GOAL_CAPITAL,
    equity: ENTITY_INITIAL_CAPITAL,
    peakEquity: ENTITY_INITIAL_CAPITAL,
    returnPct: 0,
    maxDdPct: 0,
    profitFactor: Number(oos.profitFactor) || 0,
    trades: 0,
    winRate: Number(oos.winRate) || 0,
    startTs: Date.now(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    status: 'active',
    reason: `${reasonPrefix || 'אומת בהוכחה קשיחה'} (${ev.status}) · Holdout ${ev.evolutionSummary?.finalHoldoutPct ?? 0}% · Stability ${ev.evolutionSummary?.stabilityPct ?? 0}%`,
    evidenceHash: ev.evolutionSummary?.evidenceHash || null,
    oosReturn: Number(oos.totalReturnPct) || 0,
    source,
  });
  if (brain?.isBrainDbAvailable?.()) {
    try { brain.upsertBotEntity(entity); } catch (err) { log(`[brain-engine] entity db save failed: ${err.message}`); }
  }
  if (!Array.isArray(state.botEntities)) state.botEntities = [];
  state.botEntities.unshift(entity);
  // Bound the synced list: keep active + graduated, plus the most recent trashed ones.
  const activeOrWon = state.botEntities.filter((e) => e.status !== 'trashed');
  const trashed = state.botEntities.filter((e) => e.status === 'trashed').slice(0, 12);
  state.botEntities = [...activeOrWon.slice(0, 40), ...trashed];
  pushEvent(
    state,
    'ok',
    `בוט-ישות חדש עלה למערכת: ${entity.name} — קרן $${ENTITY_INITIAL_CAPITAL.toLocaleString('en-US')}, יעד $${ENTITY_GOAL_CAPITAL.toLocaleString('en-US')} (${ev.status})`,
  );
  return entity;
}

/** Re-measure every active entity from real candles and advance its $10k → $100k case. */
export async function updateBotEntities(state, { budgetMs = 30000, log = () => {} } = {}) {
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { /* ignore */ }
  const dbOn = !!brain?.isBrainDbAvailable?.();
  const started = Date.now();
  if (!Array.isArray(state.botEntities)) state.botEntities = [];
  if (!dbOn) return { ok: false, updated: 0 };
  // Sync SQLite entities into state so a fresh local state never loses an active Bot Entity.
  try {
    if (brain.listBotEntities) {
      const inStateIds = new Set(state.botEntities.map((e) => e.id));
      for (const row of brain.listBotEntities({ statuses: ['active', 'graduated'], limit: 40 })) {
        if (!inStateIds.has(row.id)) state.botEntities.push(compactEntity(null, row));
      }
    }
  } catch { /* ignore */ }

  let updated = 0;
  const active = state.botEntities.filter((e) => e.status === 'active');
  for (const entity of active) {
    if (Date.now() - started > budgetMs) break;
    try {
      const tf = safeTf(entity.tf, '1d');
      const candles = await getCandlesForBrain(entity.symbol, tf, 3000);
      if (!candles || candles.length < 300) continue;
      const startIdx = candles.findIndex((c) => Number(c.t) >= Number(entity.startTs));
      if (startIdx < 0) continue;
      const barsSince = candles.length - startIdx;
      entity.updatedAt = nowIso();
      if (barsSince < 5) {
        // Newborn: no completed bar since birth yet.
        entity.equity = ENTITY_INITIAL_CAPITAL;
        entity.trades = 0;
        entity.returnPct = 0;
        updated += 1;
        if (dbOn) brain.upsertBotEntity(entity);
        continue;
      }
      const profile = realityProfileFor(entity.symbol, 'regular');
      const cfg = { ...profile, ...(entity.filters || {}), barsPerYear: BARS_PER_YEAR[tf] || 365, startIdx };
      const params = { ...(defaultsFor(entity.strategyId) || {}), ...(entity.params || {}) };
      const bt = runBacktest(candles, entity.strategyId, params, cfg);
      const m = bt.metrics || {};
      const retPct = Number(m.returnPct) || 0;
      const equity = round2(ENTITY_INITIAL_CAPITAL * (1 + retPct / 100));
      entity.equity = equity;
      entity.returnPct = round2(retPct);
      entity.peakEquity = round2(Math.max(Number(entity.peakEquity) || ENTITY_INITIAL_CAPITAL, equity));
      entity.maxDdPct = round2(m.intrabarMaxDrawdownPct ?? m.maxDrawdownPct ?? 0);
      entity.profitFactor = round2(m.profitFactor ?? 0);
      entity.trades = Number(m.trades) || 0;
      entity.winRate = round2(m.winRate ?? 0);
      updated += 1;

      if (equity >= entity.goalCapital) {
        entity.status = 'graduated';
        entity.reason = `🎯 היעד הושג: $${equity.toLocaleString('en-US')} (${entity.returnPct}% מ-$10,000)`;
        pushEvent(state, 'ok', `🏆 בוט-ישות ${entity.name} הגיע ל-$100,000 (${entity.returnPct}%)`, );
      } else if (equity <= ENTITY_INITIAL_CAPITAL * ENTITY_FLOOR_FRACTION
        || (entity.trades >= 8 && retPct < -1 && entity.profitFactor < 0.95)) {
        entity.status = 'trashed';
        entity.reason = `הושלך: הפסיד ${round2(100 - (equity / ENTITY_INITIAL_CAPITAL) * 100)}% מהקרן (PF ${entity.profitFactor}, ${entity.trades} עסקאות)`;
        pushEvent(state, 'warn', `🗑️ בוט-ישות ${entity.name} הושלך — ${entity.reason}`);
      }
      if (dbOn) brain.upsertBotEntity(entity);
    } catch (err) {
      log(`[brain-engine] entity update failed (${entity.id}): ${err.message}`);
    }
  }
  // Bound trashed history in state
  const activeOrWon = state.botEntities.filter((e) => e.status !== 'trashed');
  const trashed = state.botEntities.filter((e) => e.status === 'trashed').slice(0, 12);
  state.botEntities = [...activeOrWon.slice(0, 40), ...trashed];
  return { ok: true, updated };
}

/** Seed the SQLite research queue from the inner brain's ranked blueprints + failing desks. */
async function seedResearchQueue(state, brain, brainMemory) {
  const markets = [];
  for (const symbol of BRAIN_UNIVERSE) for (const tf of BRAIN_TIMEFRAMES) markets.push(`${symbol}_${tf}`);
  let bps = [];
  try {
    bps = buildAutonomousBlueprints({
      collectedIdeas: state.ideas || [],
      existingAudits: [],
      availableMarkets: markets,
      maxBlueprints: 80,
      brainMemory,
    });
  } catch { bps = []; }

  // Failing desks get a priority boost: the brain should test their market + strategy first.
  const failingByKey = new Map();
  for (const d of state.desks || []) {
    if (!d || d.status === 'retired') continue;
    const oos = Number(d.oosMetrics?.returnPct);
    const pf = Number(d.oosMetrics?.profitFactor);
    const failing = (Number.isFinite(oos) && oos < 0) || (Number.isFinite(pf) && pf < 1);
    if (failing) failingByKey.set(`${d.strategyId}:${d.symbol}:${safeTf(d.tf, '1d')}`, 30);
  }

  const rows = bps.map((bp) => {
    const tf = safeTf(bp.tf, '1d');
    const boost = failingByKey.get(`${bp.strategyId}:${bp.symbol}:${tf}`) || 0;
    return {
      id: `${bp.strategyId}:${bp.symbol}:${tf}`,
      strategyId: bp.strategyId,
      symbol: bp.symbol,
      tf,
      priority: Math.min(100, (Number(bp.priority) || 60) + boost),
    };
  });
  if (state.brainMemory && Array.isArray(state.brainMemory.autoDiscoveredLaws)) { /* priors already scored above */ }
  if (brain.queueUpsertCandidates) {
    try { brain.queueUpsertCandidates(rows); } catch { /* ignore */ }
  }
  return rows.length;
}

/** Test one candidate through the deterministic factory and record it everywhere. */
async function testCandidate(candidate, { brain, brainMemory, log }) {
  const { id, strategyId, symbol, tf } = candidate;
  const started = Date.now();
  const candles = await getCandlesForBrain(symbol, tf, 3000);
  if (!candles || candles.length < 300) {
    return {
      ok: false,
      reason: `אין מספיק נתוני אמת (${candles?.length || 0} < 300 נרות)`,
      cooldownMs: 6 * 3600_000,
      noData: true,
    };
  }
  const bp = {
    botId: `brain_${strategyId}_${symbol}_${tf}`,
    name: `🏭 ${strategyId} · ${symbol} ${tf}`,
    symbol,
    tf,
    strategyId,
    source: 'Inner Brain Continuous Lab',
    title: `בדיקה שוטפת של המוח הפנימי: ${strategyId} על ${symbol} ${tf}`,
  };
  const ev = evolveBotToProfitability({ blueprint: bp, candles, holdoutFrac: 0.25, brainMemory });
  const audit = ev.ok ? ev.strictAudit : null;
  const oos = audit?.regular?.oos || {};
  const summary = ev.evolutionSummary || {};
  try {
    brain.recordExperiment({
      id: `brn_${id}_${Date.now().toString(36)}`,
      deskId: `brain_${id}`,
      symbol,
      tf,
      strategyId,
      params: ev.winningParams || null,
      oosReturn: Number(oos.totalReturnPct ?? summary.finalHoldoutPct) || 0,
      inSampleReturn: null,
      profitFactor: Number(oos.profitFactor ?? summary.finalOosPf) || 0,
      maxDd: Number(oos.maxDrawdownPct ?? audit?.regular?.fullRealistic?.intrabarMaxDrawdownPct) || null,
      trades: Number(oos.trades) || 0,
      robustness: Number(audit?.readinessScore) || null,
      published: !!ev.graduated,
      aiProvider: 'inner-brain',
    });
  } catch { /* non-fatal */ }
  log(`[brain-engine] ${id}: ${ev.status || ev.reason || 'done'} in ${Date.now() - started}ms`);
  return { ok: !!ev.ok, ev, candles, oos, summary };
}

/**
 * Heal a failing desk: try the current strategy plus the brain's top alternatives on real data.
 * Returns { action: 'healed' | 'proved-unprofitable' | 'skipped', ... }.
 */
async function healDesk(state, desk, { brain, brainMemory, budget = 25000, log }) {
  const symbol = desk.symbol;
  const tf = safeTf(desk.tf, '1d');
  if (!symbol) return { action: 'skipped', reason: 'no symbol' };
  const started = Date.now();
  const candles = await getCandlesForBrain(symbol, tf, 3000);
  if (!candles || candles.length < 300) {
    return { action: 'skipped', reason: `אין מספיק נתוני אמת ל-${symbol} ${tf}` };
  }
  const oldStrategy = desk.strategyId;
  const tried = [];
  // Current strategy first, then the brain's strongest alternatives.
  const priors = Object.values(brainMemory?.strategyPriors || {})
    .sort((a, b) => (Number(b.posteriorProb) || 0) - (Number(a.posteriorProb) || 0))
    .map((p) => p.strategyId)
    .filter(Boolean);
  const candidates = [...new Set([oldStrategy, ...priors, ...UNIVERSAL_STRATEGIES])].filter(Boolean).slice(0, 5);

  for (const strategyId of candidates) {
    if (Date.now() - started > budget) break;
    const blueprint = {
      botId: `heal_${desk.id}_${strategyId}`,
      name: desk.label,
      symbol,
      tf,
      strategyId,
      params: strategyId === oldStrategy ? (desk.params || {}) : {},
      filterHints: desk.filters || {},
      source: 'Inner Brain Healer',
    };
    let ev;
    try {
      ev = evolveBotToProfitability({ blueprint, candles, holdoutFrac: 0.25, brainMemory });
    } catch (err) {
      log(`[brain-heal] ${desk.id} ${strategyId}: ${err.message}`);
      continue;
    }
    tried.push({ strategyId, status: ev.status, readiness: ev.evolutionSummary?.finalReadiness ?? null, holdoutPct: ev.evolutionSummary?.finalHoldoutPct ?? null });
    try {
      const oos = ev.strictAudit?.regular?.oos || {};
      brain.recordExperiment({
        id: `heal_${desk.id}_${strategyId}_${Date.now().toString(36)}`,
        deskId: desk.id,
        symbol,
        tf,
        strategyId,
        params: ev.winningParams || null,
        oosReturn: Number(oos.totalReturnPct ?? 0) || 0,
        profitFactor: Number(oos.profitFactor ?? 0) || 0,
        maxDd: Number(oos.maxDrawdownPct ?? 0) || null,
        trades: Number(oos.trades) || 0,
        robustness: Number(ev.strictAudit?.readinessScore) || null,
        published: !!ev.graduated,
        aiProvider: 'inner-brain-healer',
      });
    } catch { /* ignore */ }
    if (ev.graduated) {
      const oos = ev.strictAudit?.regular?.oos || {};
      const full = ev.strictAudit?.regular?.fullRealistic || {};
      desk.strategyId = ev.strategyId;
      desk.params = ev.winningParams || desk.params;
      desk.filters = ev.winningFilters || desk.filters || {};
      desk.oosMetrics = {
        ...(desk.oosMetrics || {}),
        returnPct: round2(oos.totalReturnPct ?? 0),
        profitFactor: round2(oos.profitFactor ?? 0),
        winRate: round2(oos.winRate ?? 0),
        trades: Number(oos.trades) || 0,
        expectancyR: round2(oos.expectancyR ?? 0),
        maxDrawdownPct: round2(oos.maxDrawdownPct ?? full.intrabarMaxDrawdownPct ?? 0),
        source: 'inner-brain-heal',
      };
      desk.proofStale = false;
      desk.status = 'optimizing';
      desk.openTrade = null;
      desk.dryRunCycles = 0;
      desk.lastBrainHealAt = Date.now();
      desk.brainHeal = {
        at: Date.now(),
        action: 'healed',
        fromStrategy: oldStrategy,
        toStrategy: ev.strategyId,
        evidenceHash: ev.evolutionSummary?.evidenceHash || null,
        readiness: ev.evolutionSummary?.finalReadiness ?? null,
        holdoutPct: ev.evolutionSummary?.finalHoldoutPct ?? null,
      };
      desk.lifecycle = {
        ...(desk.lifecycle || {}),
        action: 'brain-healed',
        reason: `המוח הפנימי שידרג את הבוט: ${oldStrategy} → ${ev.strategyId} (Holdout ${ev.evolutionSummary?.finalHoldoutPct ?? 0}%)`,
        evaluatedAt: Date.now(),
      };
      pushEvent(state, 'ok', `🔧 ${desk.label}: שודרג על ידי המוח הפנימי (${oldStrategy} → ${ev.strategyId}, Holdout +${ev.evolutionSummary?.finalHoldoutPct ?? 0}%)`);
      return { action: 'healed', deskId: desk.id, strategyId: ev.strategyId, ev, tried };
    }
  }

  // No strategy could make this market profitable → proved unprofitable.
  const lastReason = `הוכח כלא רווחי על ${symbol} ${tf}: ${candidates.length} אסטרטגיות נכשלו בהוכחה קשיחה (Holdout + ±15% Stability + 7 שערים)`;
  desk.status = 'retired';
  desk.weight = 0;
  desk.openTrade = null;
  desk.retiredAt = Date.now();
  desk.retireReason = lastReason;
  desk.provedUnprofitableAt = Date.now();
  desk.lastBrainHealAt = Date.now();
  desk.brainHeal = { at: Date.now(), action: 'proved-unprofitable', tried };
  desk.lifecycle = {
    ...(desk.lifecycle || {}),
    action: 'retire',
    reason: lastReason,
    evaluatedAt: Date.now(),
  };
  pushEvent(state, 'warn', `🗑️ ${desk.label} הוצא מהמשחק — ${lastReason}`);
  return { action: 'proved-unprofitable', deskId: desk.id, tried };
}

/** Heal the worst failing desks (bounded). */
export async function healFailingDesks(state, { maxDesks = 3, budgetMs = 60000, brainMemory = null, log = () => {} } = {}) {
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { /* ignore */ }
  if (!brain?.isBrainDbAvailable?.()) return { ok: false, healed: 0, proved: 0, tried: 0 };
  const now = Date.now();
  const started = Date.now();
  const cooldown = 6 * 3600_000;

  const failing = (state.desks || [])
    .filter((d) => d && d.status !== 'retired' && d.symbol)
    .filter((d) => !(Number(d.lastBrainHealAt) > 0 && now - Number(d.lastBrainHealAt) < cooldown))
    .filter((d) => {
      const oos = Number(d.oosMetrics?.returnPct);
      const pf = Number(d.oosMetrics?.profitFactor);
      const liveN = (d.liveTrades || []).length;
      const livePnl = Number(d.livePnl);
      const badOos = (Number.isFinite(oos) && oos < 0) || (Number.isFinite(pf) && pf < 1);
      const badLive = liveN >= 8 && Number.isFinite(livePnl) && livePnl <= 0;
      return badOos || badLive;
    })
    .sort((a, b) => (Number(a.oosMetrics?.returnPct) || 0) - (Number(b.oosMetrics?.returnPct) || 0));

  let healed = 0;
  let proved = 0;
  let tried = 0;
  const results = [];
  for (const desk of failing) {
    if (tried >= maxDesks || Date.now() - started > budgetMs) break;
    tried += 1;
    try {
      const res = await healDesk(state, desk, {
        brain,
        brainMemory,
        budget: Math.min(25000, Math.max(5000, budgetMs - (Date.now() - started))),
        log,
      });
      results.push({ deskId: desk.id, label: desk.label, action: res.action, strategyId: res.strategyId || null, tried: res.tried || undefined, reason: res.reason || null });
      if (res.action === 'healed') healed += 1;
      if (res.action === 'proved-unprofitable') proved += 1;
      log(`[brain-heal] ${desk.id}: ${res.action}${res.strategyId ? ` → ${res.strategyId}` : ''}`);
    } catch (err) {
      log(`[brain-heal] ${desk.id} failed: ${err.message}`);
    }
  }
  return { ok: true, tried, healed, proved, results };
}

/**
 * Main engine step. Called from brain_cycle.mjs on every 24/7 firm cycle (15 min).
 */
export async function runEntityBrainStep(state, {
  budgetMs = 120000,
  maxTests = 8,
  maxHeal = 3,
  brainMemory = null,
  log = () => {},
} = {}) {
  const out = {
    ok: false,
    skipped: true,
    tested: 0,
    promoted: 0,
    trashed: 0,
    entitiesUpdated: 0,
    entitiesActive: 0,
    entitiesGoal: 0,
    healed: 0,
    provedUnprofitable: 0,
    warehouseRefreshed: 0,
    results: [],
    healResults: [],
  };
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { /* ignore */ }
  if (!brain?.isBrainDbAvailable?.()) return out;
  if (!state || typeof state !== 'object') return out;
  out.skipped = false;
  const started = Date.now();
  const remaining = () => Math.max(0, budgetMs - (Date.now() - started));

  // 0) State containers (rebuild entities from SQLite when the state is fresh)
  if (!Array.isArray(state.botEntities)) {
    state.botEntities = [];
    try {
      if (brain.listBotEntities) {
        state.botEntities = brain.listBotEntities({ statuses: ['active', 'graduated'], limit: 40 })
          .map((r) => compactEntity(null, r));
      }
    } catch { /* ignore */ }
  }
  if (!state.innerBrainLab || typeof state.innerBrainLab !== 'object') {
    state.innerBrainLab = { startedAt: nowIso(), testedTotal: 0, trashedTotal: 0, promotedTotal: 0, healedTotal: 0, provedUnprofitableTotal: 0 };
  }
  const lab = state.innerBrainLab;

  // 1) Refresh the candle warehouse a little on every step
  try {
    const warm = await warmCandleWarehouse({
      maxSeries: 6,
      budgetMs: Math.min(30000, Math.max(5000, Math.floor(remaining() * 0.25))),
      log,
    });
    out.warehouseRefreshed = warm.refreshed;
  } catch { /* ignore */ }

  // 2) Seed + work the research queue
  let queueDepth = 0;
  try {
    await seedResearchQueue(state, brain, brainMemory);
    if (brain.queueDepth) queueDepth = brain.queueDepth();
  } catch (err) {
    log(`[brain-engine] queue seed failed: ${err.message}`);
  }

  const usedIds = new Set((state.botEntities || []).filter((e) => e.status !== 'trashed').map((e) => `${e.strategyId}:${e.symbol}:${e.tf}`));

  while (out.tested < maxTests && remaining() > 8000) {
    let candidate = null;
    try {
      if (brain.pickQueuedCandidates) candidate = brain.pickQueuedCandidates(1)[0] || null;
    } catch { candidate = null; }
    if (!candidate) break;
    const cid = candidate.id || `${candidate.strategyId}:${candidate.symbol}:${candidate.tf}`;
    try { brain.markCandidateRunning?.(cid); } catch { /* ignore */ }
    out.tested += 1;

    // Skip identities that already have a live/graduated entity (no duplicates).
    if (usedIds.has(cid)) {
      try { brain.markCandidateResult({ id: cid, status: 'promoted', reason: 'ישות פעילה כבר קיימת' }); } catch { /* ignore */ }
      continue;
    }

    let res;
    try {
      res = await testCandidate({ id: cid, strategyId: candidate.strategyId, symbol: candidate.symbol, tf: candidate.tf }, { brain, brainMemory, log });
    } catch (err) {
      res = { ok: false, reason: err.message, cooldownMs: 12 * 3600_000 };
    }

    if (res.ok && res.ev?.graduated) {
      out.promoted += 1;
      usedIds.add(cid);
      try {
        await uploadBotEntity(state, { ev: res.ev, symbol: candidate.symbol, tf: candidate.tf, brain, log });
      } catch (err) { log(`[brain-engine] upload entity failed: ${err.message}`); }
      try {
        brain.markCandidateResult({
          id: cid,
          status: 'promoted',
          oosReturn: Number(res.oos?.totalReturnPct) || 0,
          profitFactor: Number(res.oos?.profitFactor) || 0,
          reason: res.ev.status,
          evidenceHash: res.ev.evolutionSummary?.evidenceHash || null,
        });
      } catch { /* ignore */ }
      out.results.push(res.ev);
      continue;
    }

    out.trashed += 1;
    const cooldownMs = res.cooldownMs || (12 * 3600_000);
    try {
      brain.markCandidateResult({
        id: cid,
        status: 'trashed',
        oosReturn: res.ok ? Number(res.oos?.totalReturnPct) || 0 : null,
        profitFactor: res.ok ? Number(res.oos?.profitFactor) || 0 : null,
        reason: res.reason || (res.ev?.rejectionReasons || [])[0] || res.ev?.status || 'נכשל בשער המציאות',
        evidenceHash: res.ev?.evolutionSummary?.evidenceHash || null,
        cooldownMs: res.noData ? 6 * 3600_000 : cooldownMs,
      });
    } catch { /* ignore */ }
    if (res.ev) out.results.push(res.ev);
  }

  // 3) Advance the $10k → $100k entity cases
  try {
    const upd = await updateBotEntities(state, { budgetMs: Math.min(30000, Math.max(5000, Math.floor(remaining() * 0.4))), log });
    out.entitiesUpdated = upd.updated || 0;
  } catch (err) { log(`[brain-engine] entities update failed: ${err.message}`); }
  out.entitiesActive = (state.botEntities || []).filter((e) => e.status === 'active').length;
  out.entitiesGoal = (state.botEntities || []).filter((e) => e.status === 'graduated').length;

  // 4) Heal failing existing desks
  if (maxHeal > 0 && remaining() > 12000) {
    try {
      const heal = await healFailingDesks(state, {
        maxDesks: maxHeal,
        budgetMs: Math.min(90000, Math.floor(remaining() * 0.6)),
        brainMemory,
        log,
      });
      out.healed = heal.healed;
      out.provedUnprofitable = heal.proved;
      out.healResults = heal.results;
    } catch (err) { log(`[brain-engine] heal failed: ${err.message}`); }
  }

  // 5) Persist lab summary (state + SQLite brain_meta so /api/bot-entities is cheap)
  lab.lastRunAt = nowIso();
  lab.testedTotal = (Number(lab.testedTotal) || 0) + out.tested;
  lab.trashedTotal = (Number(lab.trashedTotal) || 0) + out.trashed;
  lab.promotedTotal = (Number(lab.promotedTotal) || 0) + out.promoted;
  lab.healedTotal = (Number(lab.healedTotal) || 0) + out.healed;
  lab.provedUnprofitableTotal = (Number(lab.provedUnprofitableTotal) || 0) + out.provedUnprofitable;
  lab.warehouseRefreshed = out.warehouseRefreshed;
  lab.queueDepth = queueDepth;
  lab.lastResults = [
    ...out.results.slice(-6).map((r) => ({
      at: nowIso(),
      name: r.name || r.botId,
      symbol: r.symbol,
      tf: r.tf,
      strategyId: r.strategyId,
      status: r.status,
      graduated: !!r.graduated,
      holdoutPct: r.evolutionSummary?.finalHoldoutPct ?? null,
      readiness: r.evolutionSummary?.finalReadiness ?? null,
      reason: (r.rejectionReasons || [])[0] || (r.graduated ? 'אומת' : r.reason) || null,
    })),
    ...(lab.lastResults || []),
  ].slice(0, 16);
  lab.lastHealResults = out.healResults.slice(0, 8);
  lab.activeEntities = out.entitiesActive;
  lab.entitiesAtGoal = out.entitiesGoal;
  lab.budgetMs = budgetMs;
  try {
    if (brain.brainMetaSet) {
      brain.brainMetaSet('innerBrainLab', {
        lastRunAt: lab.lastRunAt,
        testedTotal: lab.testedTotal,
        trashedTotal: lab.trashedTotal,
        promotedTotal: lab.promotedTotal,
        healedTotal: lab.healedTotal,
        provedUnprofitableTotal: lab.provedUnprofitableTotal,
        activeEntities: lab.activeEntities,
        entitiesAtGoal: lab.entitiesAtGoal,
        queueDepth: lab.queueDepth,
        lastResults: lab.lastResults.slice(0, 8),
        lastHealResults: lab.lastHealResults,
      });
    }
  } catch { /* ignore */ }

  out.ok = true;
  out.lab = {
    testedTotal: lab.testedTotal,
    promotedTotal: lab.promotedTotal,
    trashedTotal: lab.trashedTotal,
    healedTotal: lab.healedTotal,
    provedUnprofitableTotal: lab.provedUnprofitableTotal,
    activeEntities: lab.activeEntities,
    entitiesAtGoal: lab.entitiesAtGoal,
  };
  return out;
}
