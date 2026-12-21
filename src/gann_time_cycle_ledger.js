// Forward paper-test ledger for ONE pre-registered candidate:
// gann_time_cycle (defaults from 90486dd) + volTarget sizing, 1d, 5 crypto symbols.
//
// This is a forward-test-only ledger, built with the same immutable protocol as
// the BTCUSDT 4h cycle_49_type ledger (src/gann_forward_ledger.js):
//   - The rules, thresholds and start time are frozen in GTC_FORWARD_SPEC and
//     hashed with SHA-256. The registered spec file is never overwritten. If the
//     live spec no longer matches the registered hash, scoring is refused.
//   - No backfill: entries are accepted only when the entry bar opens at/after
//     startTs.
//   - No scoring on stale or gapped data: a stale cache or a gap in the forward
//     window refuses to score.
//   - Same engine and costs as the 2026-12-21 tournament (strict next-bar-open
//     fills, stops before targets, gap-through stops, fees, spread, slippage,
//     impact, funding both sides, optional volTarget sizing).
//   - No promotion, no queue, no desk, no bot. This module has no side effects.
//
// Paper only.

import crypto from 'node:crypto';
import { runBacktest } from './backtest.js';
import { normalizeBars, closedBars } from './gann_forward_ledger.js';

const DAY = 86400000;
const HOUR = 3600000;

export const GTC_LEDGER_VERSION = 'gtc-forward-1.0.0';
export const GTC_CANDIDATE_ID = 'gann_time_cycle_voltarget_5x1d';

// All numbers here are fixed before any forward trade is recorded.
export const GTC_FORWARD_SPEC = Object.freeze({
  version: GTC_LEDGER_VERSION,
  candidateId: GTC_CANDIDATE_ID,
  strategyId: 'gann_time_cycle',
  tf: '1d',
  tfMs: DAY,
  universe: ['AVAXUSDT', 'BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
  params: { cycle: 191, mom: 18, emaFast: 18, emaSlow: 77, atrStop: 2.4, rr: 2.7 },
  sizing: {
    type: 'volTarget',
    capitalPerSymbolUsd: 25000,
    riskPerTrade: 0.015,
    atrPeriod: 14,
    medianWindowBars: 60,
    volScaleMin: 0.45,
    volScaleMax: 1.5,
  },
  execution: {
    signalBar: 'closed bar close (causal)',
    fill: 'nextBarOpen',
    stopBeforeTarget: true,
    gapStopFill: true,
    stopAtrMult: 2.4,
    targetRMultiple: 2.7,
    beAtR: 1.4,
    trailFromR: 2.0,
    trailAtr: 1.6,
    trailR: 0.9,
    timeStopBars: 0,
    sameBarSignalExitFill: 'nextBarOpen',
    flipExitFill: 'nextBarOpen',
    maxOpenPositionsPerSymbol: 1,
  },
  costs: {
    model: 'realistic',
    venue: 'crypto',
    costMultiplier: 1,
    takerFeePct: 0.055,
    halfSpreadBpsPerSide: 1,
    impactModel: 'engine dollar-volume impact',
    entrySlippageBps: 4,
    stopSlippageBps: 10,
    fundingRatePerDayPct: 0.025,
    fundingChargedBothSides: true,
  },
  startTs: Date.UTC(2026, 11, 22, 0, 0, 0), // 2026-12-22T00:00:00Z, first 1d bar after pre-registration
  windowEndTs: Date.UTC(2027, 11, 31, 0, 0, 0), // 2027-12-31T00:00:00Z
  minClosedTrades: 30,
  success: {
    minClosedTrades: 30,
    totalNetPnlGt: 0,
    meanNetPnlGt: 0,
    oneSidedTStatMin: 1.70,
  },
  failure: {
    totalNetPnlLe: 0,
    hardStopNetPnlPct: -10,
    hardStopCapitalUsd: 125000,
    hardStopNetPnlLe: -12500,
    hardStopMinClosed: 10,
  },
  scoring: {
    minTradesToScore: 30,
    inconclusiveIfWindowEndsBelowMin: true,
  },
  data: {
    source: 'data/alta.db candles_cache (5 symbols 1d), read-only',
    staleAfterMs: 30 * HOUR,
    maxMissingBarsPerSymbol: 1,
  },
  paperOnly: true,
  status: 'forward-test-only',
  promotionAllowed: false,
  queueAllowed: false,
});

export function specHashOf(spec) {
  return crypto.createHash('sha256').update(JSON.stringify(spec)).digest('hex');
}

/**
 * Verify that the live spec still matches the registered spec file.
 * Fails closed: a tampered file or a changed rule/threshold returns ok=false.
 */
export function verifyRegisteredSpec({ registered = null, liveSpec = GTC_FORWARD_SPEC } = {}) {
  if (!registered || !registered.spec || !registered.specHash) {
    return { ok: false, code: 'no_registration', expectedHash: null, actualHash: specHashOf(liveSpec) };
  }
  const fileSelfHash = specHashOf(registered.spec);
  if (fileSelfHash !== registered.specHash) {
    return { ok: false, code: 'registered_file_tampered', expectedHash: registered.specHash, actualHash: fileSelfHash };
  }
  const liveHash = specHashOf(liveSpec);
  if (liveHash !== registered.specHash) {
    return { ok: false, code: 'live_spec_changed', expectedHash: registered.specHash, actualHash: liveHash };
  }
  return { ok: true, code: 'ok', expectedHash: registered.specHash, actualHash: liveHash };
}

/** Engine config that reproduces the 2026-12-21 tournament path exactly. */
export function engineCfg(spec = GTC_FORWARD_SPEC, symbol = '') {
  const s = spec.sizing;
  const e = spec.execution;
  const c = spec.costs;
  return {
    capital: s.capitalPerSymbolUsd,
    riskPerTrade: s.riskPerTrade,
    realisticMode: true,
    costMultiplier: c.costMultiplier,
    symbol,
    venue: c.venue,
    barsPerYear: 365,
    volTarget: true,
    maxCostToRiskPct: 0,
    nextBarOpen: true,
    gapStopFill: true,
    entrySlippageBps: c.entrySlippageBps,
    stopSlippageBps: c.stopSlippageBps,
    fundingRatePerDay: c.fundingRatePerDayPct / 100,
    beAtR: e.beAtR,
    trailFromR: e.trailFromR,
    trailAtr: e.trailAtr,
    trailR: e.trailR,
    timeStopBars: e.timeStopBars,
  };
}

/**
 * Forward-only trades for one symbol on closed 1d bars.
 * - The strategy signal path is the same buildSignals/runBacktest path as the
 *   tournament (gann_time_cycle defaults + shared filters).
 * - Entries only when the entry bar opens at/after spec.startTs (no backfill).
 * - Force-closed end-of-data trades (`eod`) are never counted as closed.
 */
export function simulateSymbol({ symbol, candles = [], spec = GTC_FORWARD_SPEC, now = Date.now() } = {}) {
  const bars = normalizeBars(candles);
  const closed = closedBars(bars, now, spec.tfMs);
  const idx0 = closed.findIndex((b) => b.t >= spec.startTs);
  if (idx0 < 0) return [];
  const run = runBacktest(closed, spec.strategyId, spec.params, {
    ...engineCfg(spec, symbol),
    startIdx: idx0,
  });
  const out = [];
  for (const t of run.trades || []) {
    if (!t || t.reason === 'eod') continue;
    const entryMs = Number(t.entryAt);
    const exitMs = Number(t.at);
    if (!Number.isFinite(entryMs) || !Number.isFinite(exitMs)) continue;
    if (entryMs < spec.startTs) continue;
    if (entryMs > spec.windowEndTs || exitMs > spec.windowEndTs) continue;
    if (exitMs + spec.tfMs > now) continue; // exit bar must be closed
    if (!Number.isFinite(Number(t.pnl))) continue;
    out.push({
      symbol,
      dir: t.dir,
      entryAt: new Date(entryMs).toISOString(),
      exitAt: new Date(exitMs).toISOString(),
      entryMs,
      exitMs,
      entry: t.entry,
      exit: t.exit,
      netPnlUsd: +Number(t.pnl).toFixed(2),
      bars: t.bars,
      rMultiple: t.rMultiple,
      reason: t.reason,
      feeUsd: t.fee,
      fundingUsd: t.funding,
      slippageUsd: t.slippage,
    });
  }
  return out.sort((a, b) => a.entryMs - b.entryMs || a.symbol.localeCompare(b.symbol));
}

function mean(xs) { return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0; }
function sd(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Score the forward trades against the pre-registered criteria. */
export function scoreGtcLedger({ trades = [], now, spec = GTC_FORWARD_SPEC, freshness = null, continuity = null, specCheck = null } = {}) {
  const base = {
    candidateId: spec.candidateId,
    version: spec.version,
    status: spec.status,
    paperOnly: true,
    promotionAllowed: false,
    queueAllowed: false,
    scoredAt: new Date(now).toISOString(),
    freshness,
    continuity,
    specCheck,
  };
  if (specCheck && specCheck.ok === false) {
    return {
      ...base,
      status: 'refuse_spec_mismatch',
      scored: false,
      closedTrades: trades.length,
      reason: `refused: pre-registration spec changed (${specCheck.code})`,
    };
  }
  if (freshness && freshness.fresh === false) {
    return { ...base, status: 'refuse_stale', scored: false, closedTrades: trades.length, reason: `refused: stale data (${freshness.reason})` };
  }
  if (continuity && continuity.ok === false) {
    return { ...base, status: 'refuse_gap', scored: false, closedTrades: trades.length, reason: `refused: data gap (${continuity.reason})` };
  }
  const closed = trades.filter((t) => t && Number.isFinite(Number(t.netPnlUsd)) && t.entryAt && t.exitAt
    && Date.parse(t.entryAt) >= spec.startTs
    && Date.parse(t.exitAt) <= now
    && Date.parse(t.exitAt) <= spec.windowEndTs);
  const pnls = closed.map((t) => Number(t.netPnlUsd));
  const n = closed.length;
  const totalNetPnl = pnls.reduce((s, x) => s + x, 0);
  const meanNetPnl = mean(pnls);
  const std = sd(pnls);
  const tStat = n >= 2 && std > 0 ? meanNetPnl / (std / Math.sqrt(n)) : (n >= 2 && meanNetPnl > 0 ? Infinity : 0);
  const wins = pnls.filter((x) => x > 0).length;
  const grossWin = pnls.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const grossLoss = Math.abs(pnls.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  let peak = 0; let cum = 0; let maxDd = 0;
  for (const x of pnls) { cum += x; if (cum > peak) peak = cum; maxDd = Math.min(maxDd, cum - peak); }
  const perSymbol = {};
  for (const t of closed) {
    const k = t.symbol || 'UNKNOWN';
    if (!perSymbol[k]) perSymbol[k] = { trades: 0, netPnlUsd: 0 };
    perSymbol[k].trades += 1;
    perSymbol[k].netPnlUsd = +(perSymbol[k].netPnlUsd + Number(t.netPnlUsd)).toFixed(2);
  }
  const metrics = {
    closedTrades: n,
    wins,
    losses: n - wins,
    winRatePct: n ? +(100 * wins / n).toFixed(1) : null,
    totalNetPnlUsd: +totalNetPnl.toFixed(2),
    meanNetPnlUsd: n ? +meanNetPnl.toFixed(2) : null,
    stdNetPnlUsd: +std.toFixed(2),
    oneSidedTStat: Number.isFinite(tStat) ? +tStat.toFixed(3) : (tStat === Infinity ? 'inf' : 0),
    profitFactor: grossLoss > 0 ? +(grossWin / grossLoss).toFixed(3) : (grossWin > 0 ? 'inf' : null),
    maxDrawdownUsd: +maxDd.toFixed(2),
    perSymbol,
  };
  const s = spec.success;
  const f = spec.failure;
  let status = 'open';
  let reason = `forward window open; ${n}/${s.minClosedTrades} closed trades recorded`;
  if (n >= f.hardStopMinClosed && totalNetPnl <= f.hardStopNetPnlLe) {
    status = 'fail';
    reason = `hard stop: net P&L $${totalNetPnl.toFixed(2)} <= $${f.hardStopNetPnlLe} after ${n} closed trades`;
  } else if (n >= s.minClosedTrades) {
    if (totalNetPnl > s.totalNetPnlGt && meanNetPnl > s.meanNetPnlGt && (tStat === Infinity || tStat >= s.oneSidedTStatMin)) {
      status = 'pass';
      reason = `PASS: ${n} trades, net $${totalNetPnl.toFixed(2)}, mean $${meanNetPnl.toFixed(2)}, one-sided t ${Number.isFinite(tStat) ? tStat.toFixed(2) : 'inf'} >= ${s.oneSidedTStatMin}`;
    } else {
      status = 'fail';
      const why = [];
      if (!(totalNetPnl > s.totalNetPnlGt)) why.push(`net $${totalNetPnl.toFixed(2)} <= 0`);
      if (!(meanNetPnl > s.meanNetPnlGt)) why.push(`mean $${meanNetPnl.toFixed(2)} <= 0`);
      if (!(tStat === Infinity || tStat >= s.oneSidedTStatMin)) why.push(`t ${Number.isFinite(tStat) ? tStat.toFixed(2) : 0} < ${s.oneSidedTStatMin}`);
      reason = `FAIL: ${n} trades: ${why.join('; ')}`;
    }
  } else if (now >= spec.windowEndTs) {
    status = 'inconclusive';
    reason = `window ended with ${n} < ${s.minClosedTrades} closed trades: not proven`;
  }
  return { ...base, status, scored: true, reason, metrics, trades: closed };
}

/** Per-symbol freshness and continuity for the forward window. */
export function assessUniverseData({ seriesBySymbol = {}, spec = GTC_FORWARD_SPEC, now = Date.now(), updatedAtBySymbol = {} } = {}) {
  const perSymbol = {};
  let allFresh = true;
  let allContinuous = true;
  const staleReasons = [];
  const gapReasons = [];
  for (const sym of spec.universe) {
    const bars = normalizeBars(seriesBySymbol[sym] || []);
    const closed = closedBars(bars, now, spec.tfMs);
    const updatedAt = updatedAtBySymbol[sym] ?? null;
    const fresh = assessFreshnessLocal({ bars: closed, now, tfMs: spec.tfMs, updatedAt, staleAfterMs: spec.data.staleAfterMs });
    const cont = checkContinuityLocal({
      bars: closed,
      fromTs: spec.startTs,
      toTs: Math.min(now, spec.windowEndTs),
      tfMs: spec.tfMs,
      maxMissing: spec.data.maxMissingBarsPerSymbol,
    });
    perSymbol[sym] = {
      barsClosed: closed.length,
      latestClosedBarAt: closed.length ? new Date(closed[closed.length - 1].t).toISOString() : null,
      cacheUpdatedAt: updatedAt != null ? new Date(Number(updatedAt)).toISOString() : null,
      fresh: fresh.fresh,
      freshReason: fresh.reason,
      continuityOk: cont.ok,
      continuityReason: cont.reason,
      continuityExpected: cont.expected,
      continuityMissing: cont.missing,
    };
    if (!fresh.fresh) { allFresh = false; staleReasons.push(`${sym}: ${fresh.reason}`); }
    if (!cont.ok) { allContinuous = false; gapReasons.push(`${sym}: ${cont.reason}`); }
  }
  return {
    freshness: { fresh: allFresh, reason: allFresh ? 'ok' : staleReasons.join('; '), perSymbol },
    continuity: { ok: allContinuous, reason: allContinuous ? 'ok' : gapReasons.join('; '), perSymbol },
  };
}

// Local copies of the 4h-ledger helpers with explicit 1d parameters.
function assessFreshnessLocal({ bars = [], now, tfMs, updatedAt = null, staleAfterMs }) {
  const expectedLatestOpen = Math.floor(now / tfMs) * tfMs - tfMs;
  const last = bars.length ? bars[bars.length - 1] : null;
  const latestOpen = last ? last.t : null;
  const latestAgeHours = last ? +(((now - last.t) / HOUR)).toFixed(2) : null;
  const updatedAgeHours = Number.isFinite(Number(updatedAt)) && updatedAt != null ? +(((now - Number(updatedAt)) / HOUR)).toFixed(2) : null;
  if (!last) {
    return { fresh: false, reason: 'no bars in feed', latestOpen: null, expectedLatestOpen, latestAgeHours: null, updatedAgeHours };
  }
  if (latestOpen < expectedLatestOpen) {
    return {
      fresh: false,
      reason: `latest closed 1d bar opens ${new Date(latestOpen).toISOString()} but ${new Date(expectedLatestOpen).toISOString()} is required (${latestAgeHours}h old)`,
      latestOpen, expectedLatestOpen, latestAgeHours, updatedAgeHours,
    };
  }
  if (updatedAgeHours != null && Number(updatedAt) < now - staleAfterMs) {
    return {
      fresh: false,
      reason: `candle cache updated ${updatedAgeHours}h ago (limit ${staleAfterMs / HOUR}h)`,
      latestOpen, expectedLatestOpen, latestAgeHours, updatedAgeHours,
    };
  }
  return { fresh: true, reason: 'ok', latestOpen, expectedLatestOpen, latestAgeHours, updatedAgeHours };
}

function checkContinuityLocal({ bars = [], fromTs, toTs, tfMs, maxMissing = 1 }) {
  const start = Math.ceil(fromTs / tfMs) * tfMs;
  const end = Math.floor(toTs / tfMs) * tfMs;
  if (end < start) return { ok: true, missing: 0, expected: 0, present: 0, reason: 'window not started yet' };
  const have = new Set(bars.map((b) => b.t));
  let expected = 0; let missing = 0;
  for (let t = start; t <= end; t += tfMs) {
    expected += 1;
    if (!have.has(t)) missing += 1;
  }
  return {
    ok: missing <= maxMissing,
    missing, expected, present: expected - missing,
    reason: missing <= maxMissing ? 'ok' : `${missing} missing 1d bars in forward window (limit ${maxMissing})`,
  };
}
