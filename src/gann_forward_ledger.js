// Forward paper-test ledger for ONE pre-registered Gann candidate.
//
// Candidate: BTCUSDT 4h cycle_49_type (forward-test-only).
// The historical proof engine passed this test, but BH FDR q = 0.11254 > 0.05, so it
// is NOT proven and NOT promoted. This ledger tests it on fresh data only, with a
// fixed start time, fixed price basis, fixed costs and fixed pass/fail rules.
//
// Rules of the ledger:
//   - No lookahead: pivots are used only after knownIdx (causal detection), entry is at
//     the open of the bar AFTER the signal bar, exit at the open `holdBars` bars later.
//   - No backfill: no trade with entry bar open time before `startTs` is ever recorded.
//   - No scoring on stale or gapped data: a stale feed returns refuse_stale and no
//     trades are scored until the feed is fresh again.
//   - A pass needs net P&L after fees and slippage, minimum closed trades, and a
//     one-sided t-stat above the pre-registered level.
//   - No promotion, no queue, no desk, no bot. This module has no side effects.

import { detectMajorPivots } from './gann.js';

const DAY = 86400000;
const HOUR = 3600000;

export const FORWARD_LEDGER_VERSION = 'gann-forward-1.0.0';
export const FORWARD_CANDIDATE_ID = 'BTCUSDT_4h_cycle_49_type';

// All numbers here are fixed before any forward trade is recorded.
export const FORWARD_SPEC = Object.freeze({
  version: FORWARD_LEDGER_VERSION,
  candidateId: FORWARD_CANDIDATE_ID,
  asset: 'BTCUSDT',
  tf: '4h',
  tfMs: 4 * HOUR,
  ruleId: 'cycle_49_type',
  family: 'time',
  hypothesis: 'High-to-high and low-to-low turning points recur 49 calendar days after a confirmed pivot, within +/-2 bars.',
  params: { days: 49, typeMatch: true, orb: false },
  pivotOpts: { lookback: 12, confirmBars: 12 },
  maxCycleMultiple: 40,
  toleranceBars: 2,
  startTs: Date.UTC(2026, 11, 21, 16, 0, 0), // 2026-12-21T16:00:00Z, first 4h bar after pre-registration
  windowEndTs: Date.UTC(2027, 11, 31, 12, 0, 0), // 2027-12-31T12:00:00Z
  holdBars: 12, // 48 hours, exit at the open after 12 bars
  notionalUsd: 10000,
  feeBpsPerSide: 5,
  slippageBpsPerSide: 5,
  roundTripCostBps: 20,
  maxOpenLots: 1,
  minClosedTrades: 30,
  success: {
    minClosedTrades: 30,
    totalNetPnlGt: 0,
    meanNetPnlGt: 0,
    oneSidedTStatMin: 1.70,
  },
  failure: {
    totalNetPnlLe: 0,
    hardStopNetPnlLe: -1500,
    hardStopMinClosed: 10,
  },
  scoring: {
    minTradesToScore: 30,
    inconclusiveIfWindowEndsBelowMin: true,
  },
  data: {
    source: 'data/alta.db candles_cache (BTCUSDT 4h), read-only',
    staleAfterMs: 6 * HOUR,
    maxMissingBarsInWindow: 1,
  },
  status: 'forward-test-only',
  promotionAllowed: false,
  queueAllowed: false,
});

function isFiniteBar(b) {
  return b && [b.t, b.o, b.h, b.l, b.c].every((x) => Number.isFinite(Number(x))) && Number(b.c) > 0;
}

/** Keep one bar per timestamp, sorted ascending, finite prices only. */
export function normalizeBars(raw) {
  const rows = (Array.isArray(raw) ? raw : []).filter(isFiniteBar).map((b) => ({
    t: Number(b.t), o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v || 0),
  }));
  rows.sort((a, b) => a.t - b.t);
  const out = [];
  for (const b of rows) {
    if (out.length && out[out.length - 1].t === b.t) out[out.length - 1] = b;
    else out.push(b);
  }
  return out;
}

/** Closed bars only (a bar is closed when its full tfMs has passed). */
export function closedBars(bars, now, tfMs) {
  return bars.filter((b) => b.t + tfMs <= now);
}

/**
 * Freshness check. The feed is fresh only when the latest closed bar is the most
 * recent fully closed bar for this timeframe (expected open = floor(now/tfMs)*tfMs - tfMs),
 * and when the candle cache was updated within staleAfterMs.
 */
export function assessFreshness({ bars = [], now, tfMs = FORWARD_SPEC.tfMs, updatedAt = null, staleAfterMs = FORWARD_SPEC.data.staleAfterMs } = {}) {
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
      reason: `latest closed ${tfMs / HOUR}h bar opens ${new Date(latestOpen).toISOString()} but ${new Date(expectedLatestOpen).toISOString()} is required (${latestAgeHours}h old)`,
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

/** Gap check on the forward window. Missing more than maxMissing bars fails closed. */
export function checkContinuity({ bars = [], fromTs, toTs, tfMs = FORWARD_SPEC.tfMs, maxMissing = FORWARD_SPEC.data.maxMissingBarsInWindow } = {}) {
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
    reason: missing <= maxMissing ? 'ok' : `${missing} missing ${tfMs / HOUR}h bars in forward window (limit ${maxMissing})`,
  };
}

function lowerBoundIdx(bars, ts) {
  let lo = 0; let hi = bars.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t < ts) lo = m + 1; else hi = m; }
  return lo;
}

/**
 * Deterministic causal forward trades for the candidate.
 * Signal bar s = first bar whose open is >= target - tolerance (and <= target + tolerance).
 * The pivot must be confirmed on or before bar s (pivot.knownIdx <= s).
 * Entry = open of bar s+1; exit = open of bar e+holdBars.
 * Trades with entry bar open time < spec.startTs are never returned (no backfill).
 */
export function generateForwardSignals(barsInput, spec = FORWARD_SPEC, now = Date.now()) {
  const bars = normalizeBars(barsInput);
  const tfMs = spec.tfMs;
  const dayMs = DAY;
  const tolMs = spec.toleranceBars * tfMs;
  const closed = closedBars(bars, now, tfMs);
  if (closed.length < spec.pivotOpts.lookback + spec.pivotOpts.confirmBars + 2) return [];
  const pivots = detectMajorPivots(closed, spec.pivotOpts.lookback, { confirmBars: spec.pivotOpts.confirmBars });
  const trades = [];
  let lastExitIdx = -1;
  const usedSignalBars = new Set();
  for (const p of pivots) {
    if (spec.params.typeMatch && p.type !== 'high' && p.type !== 'low') continue;
    for (let k = 1; k <= spec.maxCycleMultiple; k++) {
      const target = p.t + k * spec.params.days * dayMs;
      if (target + tolMs < spec.startTs) continue;
      if (target > spec.windowEndTs) break;
      const s = lowerBoundIdx(closed, target - tolMs);
      if (s >= closed.length) continue;
      if (closed[s].t > target + tolMs) continue;
      if (usedSignalBars.has(s)) continue;
      if (p.knownIdx > s) continue; // pivot not yet confirmed when the signal bar is known -> skip (no lookahead)
      const e = s + 1;
      const x = e + spec.holdBars;
      if (x >= closed.length) continue; // not resolved yet
      if (closed[e].t < spec.startTs) continue; // no backfill
      if (closed[e].t > spec.windowEndTs) continue;
      if (e <= lastExitIdx) continue; // one position at a time
      if (closed[e].t + tfMs > now) continue; // entry bar must be closed
      const dir = p.type === 'high' ? -1 : 1;
      const entry = closed[e].o;
      const exit = closed[x].o;
      if (!(entry > 0) || !(exit > 0)) continue;
      const grossReturn = dir * (exit / entry - 1);
      const costUsd = spec.notionalUsd * (spec.roundTripCostBps / 10000);
      const grossPnl = spec.notionalUsd * grossReturn;
      trades.push({
        candidateId: spec.candidateId,
        pivotIdx: p.idx,
        pivotType: p.type,
        pivotAt: new Date(p.t).toISOString(),
        pivotKnownAt: new Date(p.knownAt).toISOString(),
        cycle: k,
        targetAt: new Date(target).toISOString(),
        signalIdx: s,
        signalAt: new Date(closed[s].t).toISOString(),
        entryIdx: e,
        entryAt: new Date(closed[e].t).toISOString(),
        entryPrice: entry,
        dir,
        exitIdx: x,
        exitAt: new Date(closed[x].t).toISOString(),
        exitPrice: exit,
        notionalUsd: spec.notionalUsd,
        grossReturnPct: +(grossReturn * 100).toFixed(4),
        grossPnlUsd: +grossPnl.toFixed(2),
        costUsd: +costUsd.toFixed(2),
        netPnlUsd: +(grossPnl - costUsd).toFixed(2),
      });
      usedSignalBars.add(s);
      lastExitIdx = x;
    }
  }
  return trades.sort((a, b) => a.entryIdx - b.entryIdx);
}

function mean(xs) { return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0; }
function sd(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Score the forward trades against the pre-registered criteria. */
export function scoreForwardLedger({ trades = [], now, spec = FORWARD_SPEC, freshness = null, continuity = null } = {}) {
  const base = {
    candidateId: spec.candidateId,
    version: spec.version,
    status: spec.status,
    promotionAllowed: false,
    queueAllowed: false,
    scoredAt: new Date(now).toISOString(),
    freshness,
    continuity,
  };
  if (freshness && freshness.fresh === false) {
    return { ...base, status: 'refuse_stale', scored: false, closedTrades: trades.length, reason: `refused: stale data (${freshness.reason})` };
  }
  if (continuity && continuity.ok === false) {
    return { ...base, status: 'refuse_gap', scored: false, closedTrades: trades.length, reason: `refused: data gap (${continuity.reason})` };
  }
  const closed = trades.filter((t) => t && Number.isFinite(Number(t.netPnlUsd)) && t.entryAt && Date.parse(t.entryAt) >= spec.startTs && t.exitAt && Date.parse(t.exitAt) <= now);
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
    openTradesExcluded: 0,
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
