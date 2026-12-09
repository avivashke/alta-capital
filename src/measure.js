// One measurement, one write.
//
// Every number a desk publishes (return, profit factor, drawdown, trades, the
// equity curve, OOS and the deep-proof verdict) comes from ONE computation on the
// desk's own asset, timeframe and parameters, and is committed together with a
// `paramsHash` stamp. A change of parameters, asset or timeframe therefore leaves
// stored evidence stale, and `reconcileDeskMeasurement` clears it instead of
// showing old numbers next to new parameters.

import { getCandles } from './market.js';
import { evaluate, runBacktest, executionModelOf } from './backtest.js';
import { deepProof, foldsForHistory } from './stats.js';
import { BACKTEST_HISTORY, BARS_PER_YEAR } from './config.js';
import { STRATEGIES } from './strategies.js';
import { buyHoldReturn } from './promotion_gate.js';
import { splitFrozenHoldout, frozenHoldoutVerdict } from './holdout.js';
import { resolveCostModel, venueForSymbol } from './fee_schedule.js';

export const DEFAULT_WEIGHT = 0.1;

export function allocationFor(desk, capital = 100000) {
  return Math.max(500, Number(capital) * (desk.weight || DEFAULT_WEIGHT));
}

/** The exact cfg the trading cycle uses, so a proof and a live cycle agree. */
export function cfgForDesk(desk, settings = {}) {
  const factor = desk.tf === '1w' ? 0.4 : desk.tf === '1d' ? 0.6 : 1;
  const venue = desk.venueId || (desk.riskProfile === 'prop-firm'
    ? 'mt5'
    : venueForSymbol(desk.symbol));
  return {
    capital: allocationFor(desk, settings.capital ?? 100000),
    riskPerTrade: settings.riskPerTrade ?? 0.015,
    feeRate: settings.feeRate ?? 0.0004,
    makerFee: settings.makerFee ?? 0.00025,
    takerFee: settings.takerFee ?? 0.0004,
    spread: settings.spread ?? 0.001,
    impactFactor: settings.impactFactor ?? 1,
    exchangeFee: settings.exchangeFee ?? 0,
    minTrades: Math.max(4, Math.round((settings.minTrades ?? 10) * factor)),
    barsPerYear: BARS_PER_YEAR[desk.tf] || 8760,
    symbol: desk.symbol || null,
    venue,
    // One execution model for every measurement: signal on bar close, fill at the
    // next bar's open, gap-through stops, per-venue commission/funding. The naive
    // engine is not allowed to produce a promotion.
    realisticMode: true,
    nextBarOpen: true,
    gapStopFill: true,
    entrySlippageBps: 4,
    stopSlippageBps: 10,
  };
}

/** Stable identity of "which parameters produced these numbers". */
export function paramsHash(strategyId, params) {
  const keys = Object.keys(params || {}).sort();
  return `${strategyId}#${keys.map((k) => `${k}=${JSON.stringify(params[k])}`).join('&')}`;
}

export function strategyFor(desk) {
  return STRATEGIES[desk?.strategyId] ? desk.strategyId : 'structure_pullback';
}

export function hasParams(desk) {
  return !!(desk?.params && Object.keys(desk.params).length);
}

/** True when the stored evidence was produced by the desk's current setup. */
export function measurementIsCurrent(desk) {
  if (!desk) return false;
  if (!hasParams(desk)) return false;
  const strategyId = strategyFor(desk);
  // The published numbers and the proof must be the SAME computation: a trade count
  // that disagrees with its own deep proof is a drifted pair, not evidence.
  if (desk.metrics && desk.deepProof?.full && desk.metrics.trades !== desk.deepProof.full.trades) return false;
  // Evidence from the naive engine (same-bar fill) cannot back a live bot.
  if (desk.metricsStamp && desk.metricsStamp.executionModel !== 'strict-next-bar') return false;
  // Legacy desks stored the same key inside deepProof before metricsStamp existed.
  const legacyKey = `${strategyId}|${JSON.stringify(desk.params)}|`;
  if (desk.metricsStamp?.paramsHash) return desk.metricsStamp.paramsHash === paramsHash(strategyId, desk.params);
  if (typeof desk.deepProof?.key === 'string') return desk.deepProof.key.startsWith(legacyKey);
  return false;
}

/**
 * Drops evidence that belongs to different parameters, asset or timeframe.
 * It never edits parameters — it only refuses to display unbacked numbers.
 */
export function reconcileDeskMeasurement(desk) {
  if (!desk) return false;
  const hasEvidence = !!(desk.metrics || desk.deepProof || desk.oosMetrics || desk.equity?.length);
  if (!hasEvidence) return false;
  if (measurementIsCurrent(desk)) {
    if (desk.proofStale) desk.proofStale = false;
    return false;
  }
  desk.metrics = null;
  desk.oosMetrics = null;
  desk.isMetrics = null;
  desk.deepProof = null;
  desk.metricsStamp = null;
  desk.equity = [];
  desk.proofStale = true;
  desk.staleReason = `המדדים שנשמרו אינם שייכים לפרמטרים/נכס/טווח הנוכחיים (${desk.symbol || '?'} ${desk.tf || '?'}) — נדרשת מדידה חדשה`;
  // The status is left to the next measurement: only a failed proof demotes a bot.
  return true;
}

function downsample(values, target = 240) {
  if (!Array.isArray(values) || values.length <= target) return values || [];
  const step = Math.ceil(values.length / target);
  const out = [];
  for (let i = 0; i < values.length; i += step) out.push(values[i]);
  if (out[out.length - 1] !== values[values.length - 1]) out.push(values[values.length - 1]);
  return out;
}

const yearsBetween = (from, to) => (
  from && to ? +((to - from) / (365.25 * 86400 * 1000)).toFixed(1) : 0
);

/** Compound annual rate of a proven book, from its own return and real history. */
export function deskCagr(desk) {
  const ret = desk?.metrics?.returnPct;
  const years = desk?.dataWindow?.years ?? yearsBetween(desk?.dataWindow?.from, desk?.dataWindow?.to);
  if (ret == null || !(years >= 0.5) || ret <= -100) return null;
  return +(((1 + ret / 100) ** (1 / years) - 1) * 100).toFixed(2);
}

/**
 * Proves one desk on the deepest real history of ITS asset and timeframe.
 * Returns a complete measurement; nothing is written to the desk here.
 */
export async function measureDesk(desk, { settings = {}, force = true, mcIterations = 2000, candles: providedCandles = null } = {}) {
  const symbol = desk.symbol;
  const tf = desk.tf || '4h';
  if (!symbol) return { ok: false, reason: 'no-symbol' };
  if (!hasParams(desk)) return { ok: false, reason: 'no-params', symbol, tf };

  const strategyId = strategyFor(desk);
  const params = { ...desk.params };
  const limit = BACKTEST_HISTORY[tf] || 700;
  // Search passes the candles it already fetched so every alternative is judged on
  // exactly the same bars as the winner it is compared against.
  const candles = providedCandles && providedCandles.length ? providedCandles : await getCandles(symbol, tf, { limit, force });
  if (!candles || candles.length < 80) return { ok: false, reason: 'no-candles', symbol, tf };
  // A proof may only be written on real bars: a provider outage must never turn into
  // numbers computed from the demo generator.
  if (candles.__synthetic) return { ok: false, reason: 'no-real-data', symbol, tf, provider: candles.__provider || null };
  // ...and a proof may never shrink retroactively: a throttled provider answering with
  // a few hundred bars cannot overwrite a proof measured on thousands of them.
  // A demo-data window proves nothing about depth, so it never blocks the first real one.
  const provenBars = desk.dataWindow?.synthetic
    ? 0
    : Number(desk.metricsStamp?.bars || desk.dataWindow?.bars || desk.deepProof?.bars || 0);
  if (provenBars && candles.length < provenBars * 0.9) {
    return { ok: false, reason: `shallow-data (${candles.length} < ${provenBars})`, symbol, tf, provider: candles.__provider || null };
  }

  const cfg = cfgForDesk({ ...desk, tf }, settings);
  const ev = evaluate(candles, strategyId, params, cfg);
  const proof = deepProof({
    candles, strategyId, params, cfg, tf, symbol,
    folds: foldsForHistory(candles.length),
    mcIterations,
  });

  // Benchmark: holding the same asset over the same window, after one entry
  // commission. A bot that does not beat this adds risk without adding return.
  const benchmarkStart = Math.min(Math.max(60, 30), Math.max(0, candles.length - 2));
  const benchmark = buyHoldReturn(candles, {
    startIdx: benchmarkStart,
    commissionRate: resolveCostModel(cfg).takerFee ?? 0.0005,
  });

  // Frozen holdout: bars no search may touch. Read once, recorded here.
  const split = splitFrozenHoldout(candles);
  let frozenHoldout = { ok: false, reasons: [split.ok ? 'טרם נמדד' : 'היסטוריה קצרה מדי'] };
  if (split.ok) {
    const holdoutRun = runBacktest(candles, strategyId, params, { ...cfg, startIdx: split.holdoutStart });
    frozenHoldout = {
      ...frozenHoldoutVerdict(holdoutRun.metrics),
      from: candles[split.holdoutStart]?.t || null,
      to: candles[candles.length - 1]?.t || null,
      bars: split.holdoutBars,
      gapBars: split.gapBars,
      metrics: holdoutRun.metrics,
    };
  }

  const from = candles[0].t;
  const to = candles[candles.length - 1].t;
  const years = yearsBetween(from, to);
  const measurement = {
    strategyId,
    params,
    metrics: proof.full,
    oosMetrics: ev.oos,
    isMetrics: ev.is,
    equity: downsample(ev.curve.map((p) => p.v)),
    deepProof: { ...proof, key: `${strategyId}|${JSON.stringify(params)}|${candles.length}|${to}` },
    benchmark,
    frozenHoldout,
    executionModel: executionModelOf(cfg),
    dataWindow: {
      bars: candles.length,
      from,
      to,
      years,
      provider: candles.__provider || null,
      synthetic: !!candles.__synthetic,
      requested: limit,
      adequate: candles.length >= proof.requiredBars,
    },
    metricsStamp: {
      at: Date.now(),
      paramsHash: paramsHash(strategyId, params),
      strategyId,
      symbol,
      tf,
      bars: candles.length,
      from,
      to,
      years,
      provider: candles.__provider || null,
      trades: proof.full.trades,
      proofPass: proof.pass,
      source: 'deepProof',
      executionModel: executionModelOf(cfg),
      venue: cfg.venue || null,
      benchmarkReturnPct: benchmark?.returnPct ?? null,
      frozenHoldoutReturnPct: frozenHoldout?.returnPct ?? null,
    },
    asset: { symbol, tf },
  };
  return { ok: true, measurement };
}

/**
 * Commits a measurement in ONE synchronous block: identity, parameters, metrics,
 * OOS/IS, curve, the deep-proof verdict and its stamp are written together, so no
 * reader can ever observe new parameters beside old numbers (or the reverse).
 */
export function commitDeskMeasurement(desk, measurement) {
  if (!desk || !measurement) return desk;
  // A research desk runs the book. A measurement of some other parameters does not get to replace
  // them — and its numbers must not be attached to the book's parameters either — so the commit is
  // refused for a desk whose admissible book it would break.
  if (desk.status !== 'live' && desk.researchBook?.admissible) {
    const a = desk.params || {};
    const b = measurement.params || {};
    const same = Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => String(a[k]) === String(b[k]));
    if (!same) return desk;
  }
  desk.strategyId = measurement.strategyId;
  desk.params = measurement.params;
  desk.metrics = measurement.metrics;
  desk.oosMetrics = measurement.oosMetrics;
  desk.isMetrics = measurement.isMetrics;
  desk.equity = measurement.equity;
  desk.deepProof = measurement.deepProof;
  desk.dataWindow = measurement.dataWindow;
  desk.metricsStamp = measurement.metricsStamp;
  desk.benchmark = measurement.benchmark || desk.benchmark || null;
  desk.frozenHoldout = measurement.frozenHoldout || desk.frozenHoldout || null;
  desk.executionModel = measurement.executionModel || null;
  desk.measuredOn = measurement.asset;
  desk.lastMeasuredAt = measurement.metricsStamp.at;
  desk.lastCandles = measurement.dataWindow.bars;
  desk.bestReturn = measurement.metrics?.returnPct ?? desk.bestReturn;
  desk.proofStale = false;
  desk.staleReason = null;
  // A desk without valid evidence may not stay live or in dry-run.
  if (!measurement.deepProof.pass && (desk.status === 'live' || desk.status === 'dry-run')) {
    desk.status = 'optimizing';
    desk.dryRunCycles = 0;
    desk.dryRunLastBarT = 0;
    desk.openTrade = null;
  }
  return desk;
}

/** One evidence row for the profit-proof ledger. */
export function deskProofRow(desk) {
  const proof = desk.deepProof || null;
  const win = desk.dataWindow || null;
  const years = win?.years ?? yearsBetween(win?.from, win?.to);
  const returnPct = desk.metrics?.returnPct ?? null;
  const cagrFull = deskCagr(desk);
  const cagr = cagrFull == null ? null : +cagrFull.toFixed(1);
  const current = measurementIsCurrent(desk);
  return {
    id: desk.id,
    label: desk.label,
    symbol: desk.symbol,
    tf: desk.tf,
    status: desk.status,
    source: desk.source || 'desk',
    bars: win?.bars ?? proof?.bars ?? 0,
    from: win?.from ?? proof?.from ?? null,
    to: win?.to ?? proof?.to ?? null,
    years,
    provider: win?.provider ?? null,
    adequate: win?.adequate ?? false,
    assetLimited: !!proof?.assetLimited,
    trades: desk.metrics?.trades ?? 0,
    returnPct,
    cagr,
    profitFactor: desk.metrics?.profitFactor ?? null,
    maxDrawdownPct: desk.metrics?.maxDrawdownPct ?? null,
    oosReturnPct: desk.oosMetrics?.returnPct ?? null,
    foldsRun: proof?.foldsRun ?? 0,
    positiveFolds: proof?.positiveFolds ?? 0,
    mcProb: proof?.monteCarlo?.probProfit ?? null,
    // A proof computed on the demo generator is not a proof of this market.
    synthetic: !!win?.synthetic,
    pass: !!proof?.pass && current && !win?.synthetic,
    current,
    measuredAt: desk.metricsStamp?.at || proof?.at || null,
    livePnl: Number(desk.livePnl) || 0,
    weight: desk.weight ?? DEFAULT_WEIGHT,
    reasons: win?.synthetic
      ? ['ההוכחה נמדדה על נתוני הדגמה (ספק הנתונים היה סגור) — אינה נחשבת הוכחת רווחיות']
      : current
        ? (proof?.reasons || [])
        : [desk.staleReason || 'אין מדידה תקפה לפרמטרים הנוכחיים של הבוט'],
  };
}

/** Portfolio-level proof: how much capital sits behind a proven edge, and at what rate. */
export function proofSummary(desks = [], settings = {}) {
  const rows = desks.map(deskProofRow);
  const proven = rows.filter((r) => r.pass);
  const capital = Number(settings.capital || 100000);
  // Weights are relative allocations, not guaranteed to sum to 1 across a growing
  // book, so the proven share is expressed against the whole book's weight.
  const bookWeight = rows.reduce((s, r) => s + r.weight, 0) || 1;
  const provenWeight = proven.reduce((s, r) => s + r.weight, 0) / bookWeight;
  const rated = proven.filter((r) => r.cagr != null);
  const ratedWeight = rated.reduce((s, r) => s + r.weight, 0);
  const portfolioCagr = ratedWeight
    ? +(rated.reduce((s, r) => s + r.weight * r.cagr, 0) / ratedWeight).toFixed(1)
    : null;
  return {
    rows,
    total: rows.length,
    proven: proven.length,
    vetoed: rows.filter((r) => r.current && !r.pass).length,
    unmeasured: rows.filter((r) => !r.current).length,
    provenWeight: +provenWeight.toFixed(3),
    provenCapital: Math.round(capital * provenWeight),
    portfolioCagr,
    provenTrades: proven.reduce((s, r) => s + r.trades, 0),
    provenYears: proven.length ? +(proven.reduce((s, r) => s + r.years, 0) / proven.length).toFixed(1) : 0,
    capital,
  };
}

/**
 * Proof queue for a bot whose current setup is already proven.
 *
 * The autopilot used to publish new parameters straight into the desk: from that
 * millisecond the desk traded parameters nobody had measured, so its proof no longer
 * described what it traded and the bot fell to "unproven" until the next round. A
 * proven bot now keeps its proven parameters and its evidence, and the candidate waits
 * here until it has its own measurement (see completePendingProof).
 */
export function queuePendingProof(desk, candidate) {
  if (!desk || !candidate?.strategyId || !candidate?.params) return false;
  desk.pendingProof = {
    at: Date.now(),
    strategyId: candidate.strategyId,
    params: candidate.params,
    version: candidate.version || null,
    source: candidate.source || 'cycle',
    requestedOos: candidate.oosReturn ?? null,
    requestedTrades: candidate.trades ?? null,
  };
  desk.pendingProofResult = null;
  return true;
}

/**
 * Measures the queued candidate on the same history as the incumbent. A pass promotes
 * it atomically (parameters + numbers + stamp + proof in one write); a failure drops it
 * and records the numbers that stopped it. Either way the desk never loses its proof.
 */
export async function completePendingProof(desk, { settings = {}, candles = null } = {}) {
  const pending = desk?.pendingProof;
  if (!pending) return { ok: true, skipped: true };
  const target = { ...desk, strategyId: pending.strategyId, params: pending.params };
  let res;
  try {
    res = await measureDesk(target, { settings, candles, force: false });
  } catch (err) {
    res = { ok: false, reason: String(err?.message || err).slice(0, 160) };
  }
  if (!res.ok) {
    desk.pendingProof = null;
    desk.pendingProofResult = { at: Date.now(), pass: false, error: res.reason, strategyId: pending.strategyId };
    return { ok: false, applied: false, reason: res.reason };
  }
  const proof = res.measurement.deepProof;
  const numbers = {
    strategyId: pending.strategyId,
    trades: res.measurement.metrics?.trades ?? null,
    returnPct: res.measurement.metrics?.returnPct ?? null,
    profitFactor: res.measurement.metrics?.profitFactor ?? null,
    positiveFolds: proof?.positiveFolds ?? 0,
    foldsRun: proof?.foldsRun ?? 0,
    mcProb: proof?.monteCarlo?.probProfit ?? null,
  };
  if (proof?.pass) {
    commitDeskMeasurement(desk, res.measurement);
    desk.pendingProof = null;
    desk.pendingProofResult = { at: Date.now(), pass: true, applied: true, ...numbers };
    return { ok: true, applied: true, ...numbers };
  }
  desk.pendingProof = null;
  desk.pendingProofResult = {
    at: Date.now(),
    pass: false,
    applied: false,
    ...numbers,
    reasons: (proof?.reasons || []).slice(0, 2),
  };
  return { ok: true, applied: false, ...numbers, reasons: (proof?.reasons || []) };
}
