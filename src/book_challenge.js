// Portfolio (book) prop-firm engine.
//
// A single bot on a single symbol needs years to make +10%, so it can never pass a challenge.
// A prop account trades a book: several uncorrelated legs share one balance, their drawdowns
// offset, and the same total risk produces a smoother curve that reaches the target far more
// often. Challenge limits (daily loss, total drawdown, trailing) are evaluated on the combined
// account equity, exactly as a firm would.
//
// Each leg is simulated once over the full history with percentage sizing, so its equity path is
// multiplicative and any later window is a ratio of that path. That makes hundreds of
// independent challenge windows cheap enough to run in the app.

import { runBacktest } from './backtest.js';
import { evaluateCurveAgainstNostro } from './nostro_limits.js';

const TF_MS = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };

/** Simulate every leg once over its whole history and keep a normalised equity path, aligned
 * to one shared clock so that legs with different start dates are never shifted in time. */
export function precomputeLegs({ legs, cfg, accountSize, clock = null }) {
  const raw = legs.map((leg) => {
    const weight = leg.weight || 1 / legs.length;
    const subCapital = accountSize * weight;
    const res = runBacktest(leg.candles, leg.strategyId, leg.params, {
      ...cfg,
      capital: subCapital,
      riskPerTrade: leg.risk != null ? leg.risk : cfg.riskPerTrade,
      barsPerYear: cfg.barsPerYear,
    });
    const pts = res.curve || [];
    const base = pts.length ? Number(pts[0].v) || subCapital : subCapital;
    const times = new Float64Array(pts.length);
    const factors = new Float64Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      times[i] = pts[i].t;
      factors[i] = base > 0 ? (Number(pts[i].v) || base) / base : 1;
    }
    return {
      symbol: leg.symbol,
      tf: leg.tf,
      strategyId: leg.strategyId,
      weight,
      subCapital,
      times,
      factors,
      trades: (res.trades || []).map((t) => ({ at: t.at || t.exitAt || 0, pnl: Number(t.pnl) || 0, win: (Number(t.pnl) || 0) > 0 })),
    };
  });
  if (!clock) return raw;
  // Fill every leg onto the shared clock by carrying its last known factor forward. A leg that
  // has not started yet stays NaN so the window can renormalise weights among live legs.
  const times = clock;
  return raw.map((leg) => {
    const aligned = new Float64Array(times.length).fill(NaN);
    let j = 0;
    let last = NaN;
    for (let i = 0; i < times.length; i++) {
      while (j < leg.times.length && leg.times[j] <= times[i]) {
        last = leg.factors[j];
        j += 1;
      }
      aligned[i] = last;
    }
    return { ...leg, times, factors: aligned };
  });
}

function indexAtOrAfter(times, t) {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Assemble the account equity and trade list for one window straight from the leg paths.
 * `volScale` multiplies every leg's P&L: the book runs at unit exposure and the account is
 * levered or de-levered to a target volatility, which is what keeps a 10% drawdown limit
 * meaningful instead of being breached by raw crypto beta. */
export function bookWindow({ legsPre, accountSize, startIdx, endIdx, volScale = 1 }) {
  // The legs share 4h/1d timestamps, so any leg gives us the account clock.
  const clock = legsPre[0].times;
  const i0 = Math.max(0, Math.min(startIdx, clock.length - 1));
  const i1 = Math.max(i0, Math.min(endIdx, clock.length - 1));
  const n = i1 - i0 + 1;
  const total = new Float64Array(n);
  const trades = [];
  // Only legs that are already live at the window start share the account; their weights are
  // renormalised so an early window is not silently under-invested.
  const live = legsPre.filter((leg) => Number.isFinite(leg.factors[i0]) && leg.factors[i0] > 0);
  const liveWeight = live.reduce((s, leg) => s + leg.weight, 0) || 1;
  for (const leg of live) {
    const f0 = leg.factors[i0];
    const scale = (leg.weight / liveWeight) * accountSize / f0;
    for (let i = 0; i < n; i++) total[i] += scale * (leg.factors[i0 + i] || f0);
    for (const tr of leg.trades) {
      if (tr.at > clock[i0] && tr.at <= clock[i1]) {
        trades.push({ at: tr.at, pnl: tr.pnl * (f0 || 1), win: tr.win });
      }
    }
  }
  const curve = new Array(n);
  const s = volScale;
  for (let i = 0; i < n; i++) {
    const gross = total[i] / (accountSize || 1);
    curve[i] = { t: clock[i0 + i], v: +(accountSize * (1 + s * (gross - 1))).toFixed(2) };
  }
  trades.sort((x, y) => x.at - y.at);
  if (s !== 1) for (const tr of trades) tr.pnl = tr.pnl * s;
  return { curve, trades };
}

function firmRulesFor(firm, rules) {
  return {
    accountSize: rules.accountSize,
    phase1TargetPct: firm.phase1TargetPct,
    phase2TargetPct: firm.phase2TargetPct,
    maxDailyLossPct: firm.maxDailyLossPct,
    maxTotalDdPct: firm.maxTotalDdPct,
    minTrades: 1,
    minTradingDays: firm.minTradingDays || 0,
    trailingDd: !!firm.trailingDd,
    profitSplitPct: firm.profitSplitPct,
  };
}

export function firmCfgFor(firm, cfg) {
  return {
    ...cfg,
    feeRate: ((firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4) * 0.5) / 10000,
    takerFee: ((firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4) * 0.5) / 10000,
    spread: (firm.spreadBps || 5) / 10000,
  };
}

/**
 * Replay the challenge from many independent start dates with a fresh account. Each phase runs
 * until it reaches its target or breaches; `days: 'unlimited'` mirrors FTMO/The5ers/FundedNext,
 * which put no clock on either phase, while a number imposes that finite horizon.
 */
export function auditBookChallenges({ legsPre, cfg = {}, firm, rules, horizonsDays = ['unlimited'], from = 0, to = null, volScale = 1 }) {
  const empty = { windows: 0, passes: 0, breaches: 0, unresolved: 0, passRate: 0, breachRate: 0, medianMaxDd: 0, byHorizon: {}, sufficient: false };
  if (!firm || !Array.isArray(legsPre) || !legsPre.length) return empty;
  const clock = legsPre[0].times;
  const shortest = Math.min(...legsPre.map((l) => l.times.length));
  const scanTo = Math.min(Number.isInteger(to) ? to : shortest, shortest);
  // Legs only have an equity path after their indicator warm-up, so the first live bar is the
  // earliest moment a book can exist at all.
  let firstLive = 0;
  for (const leg of legsPre) {
    let i = 0;
    while (i < leg.factors.length && !Number.isFinite(leg.factors[i])) i += 1;
    if (i >= leg.factors.length) continue; // a leg that never trades cannot anchor a window
    if (i > firstLive) firstLive = i;
  }
  const scanFrom = Math.max(60, Number(from) || 0, firstLive + 1);
  const firmCfg = firmCfgFor(firm, { ...cfg, capital: rules.accountSize });
  const firmRules = firmRulesFor(firm, rules);
  const accountSize = rules.accountSize;

  let windows = 0;
  let passes = 0;
  let breaches = 0;
  let unresolved = 0;
  const dds = [];
  const byHorizon = {};

  for (const days of horizonsDays) {
    const barMs = TF_MS[legsPre[0].tf] || TF_MS['4h'];
    const unlimited = days === 'unlimited';
    const bars = unlimited ? scanTo - 60 : Math.round((days * 86400000) / barMs);
    if (bars < 30) continue;
    const step = unlimited ? Math.max(5, Math.round((90 * 86400000) / barMs)) : Math.max(5, Math.floor(bars / 3));
    let hW = 0;
    let hP = 0;
    const span = unlimited ? 30 : bars;
    for (let start = scanFrom; start + span <= scanTo; start += step) {
      const end = unlimited ? scanTo : start + bars;
      const phase1 = bookWindow({ legsPre, accountSize, startIdx: start, endIdx: end, volScale });
      if (!phase1.curve.length) continue;
      const ev = evaluateCurveAgainstNostro(phase1.curve, phase1.trades, { ...firmRules, phase2TargetPct: 0 });
      hW += 1;
      windows += 1;
      dds.push(ev.maxTotalDdPct || 0);
      if (ev.breached) {
        breaches += 1;
        continue;
      }
      if (ev.status !== 'funded') {
        unresolved += 1;
        continue;
      }
      const phase2Target = Number(firm.phase2TargetPct) || 0;
      let passed = true;
      let ev2 = null;
      if (phase2Target > 0) {
        const p2Start = start + (ev.phase1PassedIndex ?? Math.floor(bars / 2)) + 1;
        const p2End = unlimited ? scanTo : Math.min(scanTo, p2Start + bars);
        if (p2End - p2Start < 30) {
          passed = false;
          unresolved += 1;
        } else {
          const phase2 = bookWindow({ legsPre, accountSize, startIdx: p2Start, endIdx: p2End, volScale });
          ev2 = evaluateCurveAgainstNostro(phase2.curve, phase2.trades, { ...firmRules, phase1TargetPct: phase2Target, phase2TargetPct: 0 });
          if (ev2.breached) breaches += 1;
          passed = !ev2.breached && ev2.status === 'funded';
          if (!passed && !ev2.breached) unresolved += 1;
        }
      }
      const consistencyMax = firm.consistencyMaxPct;
      const consistencyOk = !consistencyMax || (ev.bestTradeSharePct || 0) <= consistencyMax;
      if (passed && consistencyOk) {
        hP += 1;
        passes += 1;
      }
    }
    byHorizon[String(days)] = { windows: hW, passes: hP, passRate: hW ? +((hP / hW) * 100).toFixed(1) : 0 };
  }

  const sortedDd = [...dds].sort((a, b) => a - b);
  return {
    firmId: firm.id,
    firmName: firm.name,
    windows,
    passes,
    breaches,
    unresolved,
    passRate: windows ? +((passes / windows) * 100).toFixed(1) : 0,
    breachRate: windows ? +((breaches / windows) * 100).toFixed(1) : 0,
    medianMaxDd: sortedDd.length ? +sortedDd[Math.floor(sortedDd.length / 2)].toFixed(2) : 0,
    byHorizon,
    sufficient: windows >= 4,
  };
}

/**
 * Payout stage: after funding, a 14-day cycle must produce real profit, stay inside the same
 * loss limits and satisfy the consistency rule, then pay out at the firm's split.
 */
export function simulatePayout({ legsPre, cfg = {}, firm, rules, from = 0, to = null, cycleDays = 14, volScale = 1 }) {
  if (!legsPre?.length) return null;
  const barMs = TF_MS[legsPre[0].tf] || TF_MS['4h'];
  const cycleBars = Math.round((cycleDays * 86400000) / barMs);
  const shortest = Math.min(...legsPre.map((l) => l.times.length));
  const scanTo = Math.min(Number.isInteger(to) ? to : shortest, shortest);
  const start = Math.max(60, Number(from) || 0);
  if (start + cycleBars > scanTo) return null;
  const { curve, trades } = bookWindow({ legsPre, accountSize: rules.accountSize, startIdx: start, endIdx: start + cycleBars, volScale });
  if (curve.length < 2) return null;
  const startEq = rules.accountSize;
  const endEq = curve[curve.length - 1].v;
  const profit = endEq - startEq;
  const wins = trades.filter((t) => t.pnl > 0);
  const sumWins = wins.reduce((s, t) => s + t.pnl, 0);
  const biggest = wins.reduce((m, t) => Math.max(m, t.pnl || 0), 0);
  const consistencyPct = sumWins > 0 ? +((biggest / sumWins) * 100).toFixed(1) : 0;
  const limits = evaluateCurveAgainstNostro(curve, trades, { ...firmRulesFor(firm, rules), phase1TargetPct: 0, phase2TargetPct: 0 });
  const consistencyMax = firm.consistencyMaxPct || 45;
  const ok = !limits.breached && profit > 0 && consistencyPct <= consistencyMax;
  return {
    cycleDays,
    from: curve[0].t,
    to: curve[curve.length - 1].t,
    profitUsd: +profit.toFixed(2),
    profitPct: +((profit / startEq) * 100).toFixed(2),
    trades: trades.length,
    consistencyPct,
    consistencyMaxPct: consistencyMax,
    maxTotalDdPct: limits.maxTotalDdPct,
    splitPct: firm.profitSplitPct,
    payoutUsd: ok ? +Math.max(0, profit * ((firm.profitSplitPct || 80) / 100)).toFixed(2) : 0,
    passed: ok,
  };
}
