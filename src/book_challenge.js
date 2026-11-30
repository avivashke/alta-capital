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
    const exp = res.exposure || [];
    const base = pts.length ? Number(pts[0].v) || subCapital : subCapital;
    const times = new Float64Array(pts.length);
    const factors = new Float64Array(pts.length);
    // notional/equity of this leg, so the account's leverage can be reconstructed exactly.
    const levRatio = new Float64Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      times[i] = pts[i].t;
      const v = Number(pts[i].v) || base;
      factors[i] = base > 0 ? v / base : 1;
      levRatio[i] = v > 0 ? (Number(exp[i]) || 0) / v : 0;
    }
    return {
      symbol: leg.symbol,
      kind: leg.kind || 'crypto',
      tf: leg.tf,
      strategyId: leg.strategyId,
      weight,
      subCapital,
      times,
      factors,
      levRatio,
      trades: (res.trades || []).map((t) => ({ at: t.at || t.exitAt || 0, pnl: Number(t.pnl) || 0, win: (Number(t.pnl) || 0) > 0 })),
    };
  });
  if (!clock) return raw;
  // Fill every leg onto the shared clock by carrying its last known factor forward. A leg that
  // has not started yet stays NaN so the window can renormalise weights among live legs.
  const times = clock;
  return raw.map((leg) => {
    const aligned = new Float64Array(times.length).fill(NaN);
    const alignedLev = new Float64Array(times.length).fill(NaN);
    let j = 0;
    let last = NaN;
    let lastLev = NaN;
    for (let i = 0; i < times.length; i++) {
      while (j < leg.times.length && leg.times[j] <= times[i]) {
        last = leg.factors[j];
        lastLev = leg.levRatio ? leg.levRatio[j] : 0;
        j += 1;
      }
      aligned[i] = last;
      alignedLev[i] = lastLev;
    }
    return { ...leg, times, factors: aligned, levRatio: alignedLev };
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
export function bookWindow({ legsPre, accountSize, startIdx, endIdx, volScale = 1, leverage = {} }) {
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
  // Account-level notional by asset class, in account currency, per bar.
  const notional = new Float64Array(n);
  const byKind = {};
  for (const leg of live) {
    const kind = leg.kind || 'crypto';
    if (!byKind[kind]) byKind[kind] = new Float64Array(n);
  }
  for (const leg of live) {
    const f0 = leg.factors[i0];
    const scale = (leg.weight / liveWeight) * accountSize / f0;
    const kindArr = byKind[leg.kind || 'crypto'];
    let lastF = f0;
    for (let i = 0; i < n; i++) {
      const raw = leg.factors[i0 + i];
      // A missing bar is a market holiday, so the position is still open at its last known mark.
      // Falling back to the window's opening price (the previous rule) moved equity and notional
      // on gap bars for no reason.
      if (Number.isFinite(raw) && raw > 0) lastF = raw;
      const f = lastF;
      total[i] += scale * f;
      const notionalHere = scale * f * (leg.levRatio ? leg.levRatio[i0 + i] || 0 : 0);
      notional[i] += notionalHere;
      kindArr[i] += notionalHere;
    }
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

  // Leverage and free margin, measured on every bar of the window.
  const limits = leverage.limits || {};
  const bufferPct = Number(leverage.bufferPct) || 0;
  let maxLeverage = 0;
  let maxLeverageAt = null;
  let maxLeverageByKind = {};
  let minFreeMarginPct = 100;
  let leverageViolation = null;
  for (let i = 0; i < n; i++) {
    const eq = curve[i].v;
    if (!(eq > 0)) continue;
    const grossNotional = s * notional[i];
    const lev = grossNotional / eq;
    if (lev > maxLeverage) { maxLeverage = lev; maxLeverageAt = curve[i].t; }
    let marginUsed = 0;
    for (const [kind, arr] of Object.entries(byKind)) {
      const kindNotional = s * arr[i];
      const kindLev = kindNotional / eq;
      const cap = Number(limits[kind]) || Number(limits.default) || 0;
      if (!maxLeverageByKind[kind] || kindLev > maxLeverageByKind[kind]) maxLeverageByKind[kind] = kindLev;
      if (cap > 0) {
        marginUsed += kindNotional / cap;
        const allowed = cap * (1 - bufferPct / 100);
        if (kindLev > allowed && !leverageViolation) {
          leverageViolation = { kind, leverage: +kindLev.toFixed(2), limit: cap, bufferPct, at: curve[i].t };
        }
      }
    }
    const freePct = 100 * (1 - marginUsed / eq);
    if (freePct < minFreeMarginPct) minFreeMarginPct = freePct;
  }
  return {
    curve,
    trades,
    leverage: {
      max: +maxLeverage.toFixed(2),
      maxAt: maxLeverageAt,
      maxByKind: Object.fromEntries(Object.entries(maxLeverageByKind).map(([k, v]) => [k, +v.toFixed(2)])),
      minFreeMarginPct: +minFreeMarginPct.toFixed(1),
      violation: leverageViolation,
    },
  };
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

/** Leverage and free-margin extremes of one window, computed on flat arrays.
 * The audit used to check only the first bar of an arbitrary start date, which silently missed the
 * true peak inside phase 2. This mirrors bookWindow's accounting exactly but without building the
 * equity curve, so every start can be scanned bar by bar. */
export function windowExtremes({ legsPre, accountSize, startIdx, endIdx, volScale = 1, leverage = {} }) {
  const clock = legsPre[0].times;
  const i0 = Math.max(0, Math.min(startIdx, clock.length - 1));
  const i1 = Math.max(i0, Math.min(endIdx, clock.length - 1));
  const limits = leverage.limits || {};
  const bufferPct = Number(leverage.bufferPct) || 0;
  const live = legsPre.filter((leg) => Number.isFinite(leg.factors[i0]) && leg.factors[i0] > 0);
  if (!live.length) return { max: 0, maxAt: null, minFreePct: 100, violation: null };
  const liveWeight = live.reduce((s, leg) => s + leg.weight, 0) || 1;
  const scale = live.map((leg) => (leg.weight / liveWeight) * (accountSize || 1) / leg.factors[i0]);
  const lastF = live.map((leg) => leg.factors[i0]);
  let max = 0;
  let maxAt = null;
  let minFreePct = 100;
  let violation = null;
  const nArr = new Float64Array(live.length);
  for (let i = i0; i <= i1; i++) {
    let gross = 0;
    let totalN = 0;
    for (let k = 0; k < live.length; k++) {
      const leg = live[k];
      const raw = leg.factors[i];
      if (Number.isFinite(raw) && raw > 0) lastF[k] = raw;
      const f = lastF[k];
      gross += scale[k] * f;
      nArr[k] = scale[k] * f * (leg.levRatio ? leg.levRatio[i] || 0 : 0);
      totalN += nArr[k];
    }
    // The whole bar is measured before any per-class limit is applied: using a partial gross
    // would make the equity look smaller than it is and invent breaches.
    const eq = accountSize * (1 + volScale * (gross / (accountSize || 1) - 1));
    if (!(eq > 0)) continue;
    const lev = (volScale * totalN) / eq;
    if (lev > max) { max = lev; maxAt = clock[i]; }
    const byKind = {};
    for (let k = 0; k < live.length; k++) {
      const kind = live[k].kind || 'crypto';
      byKind[kind] = (byKind[kind] || 0) + nArr[k];
    }
    let marginUsed = 0;
    for (const [kind, n] of Object.entries(byKind)) {
      const cap = Number(limits[kind]) || Number(limits.default) || 0;
      if (!cap) continue;
      const kindNotional = volScale * n;
      marginUsed += kindNotional / cap;
      const kindLev = kindNotional / eq;
      if (!violation && kindLev > cap * (1 - bufferPct / 100)) {
        violation = { kind, leverage: +kindLev.toFixed(2), limit: cap, bufferPct, at: clock[i] };
      }
    }
    const free = 100 * (1 - marginUsed / eq);
    if (free < minFreePct) minFreePct = free;
  }
  return { max: +max.toFixed(3), maxAt, minFreePct: +minFreePct.toFixed(2), violation };
}

export function auditBookChallenges({ legsPre, cfg = {}, firm, rules, horizonsDays = ['unlimited'], from = 0, to = null, volScale = 1, minRemainingDays = 0 }) {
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
  const leverageOpts = { limits: firm.maxLeverageByKind || { default: 1 }, bufferPct: firm.marginBufferPct || 0 };
  const accountSize = rules.accountSize;

  let windows = 0;
  let passes = 0;
  let breaches = 0;
  let unresolved = 0;
  let maxLeverageUsed = 0;
  let maxLeverageAt = null;
  let minFreeMarginPct = Infinity;
  let leverageBreaches = 0;
  const leverageViolations = [];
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
    // A window that starts with less runway than a challenge needs can never resolve, and counting
    // it as a failure (or as unresolved) mixes a data truncation into the success rate. Train-slice
    // evidence: every unresolved window had under 365 days left, none above it.
    const minRemainingBars = unlimited ? Math.round((Number(minRemainingDays) * 86400000) / barMs) : 0;
    for (let start = scanFrom; start + span <= scanTo; start += step) {
      if (minRemainingBars > 0 && scanTo - start < minRemainingBars) break;
      const end = unlimited ? scanTo : start + bars;
      const phase1 = bookWindow({ legsPre, accountSize, startIdx: start, endIdx: end, volScale, leverage: leverageOpts });
      if (!phase1.curve.length) continue;
      if (phase1.leverage.max > maxLeverageUsed) { maxLeverageUsed = phase1.leverage.max; maxLeverageAt = phase1.leverage.maxAt; }
      if (phase1.leverage.minFreeMarginPct < minFreeMarginPct) minFreeMarginPct = phase1.leverage.minFreeMarginPct;
      // A margin/leverage violation is a failed challenge, never a warning.
      if (phase1.leverage.violation) {
        hW += 1;
        windows += 1;
        dds.push(0);
        breaches += 1;
        leverageBreaches += 1;
        leverageViolations.push({ phase: 1, ...phase1.leverage.violation });
        continue;
      }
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
          const phase2 = bookWindow({ legsPre, accountSize, startIdx: p2Start, endIdx: p2End, volScale, leverage: leverageOpts });
          if (phase2.leverage.max > maxLeverageUsed) { maxLeverageUsed = phase2.leverage.max; maxLeverageAt = phase2.leverage.maxAt; }
          if (phase2.leverage.minFreeMarginPct < minFreeMarginPct) minFreeMarginPct = phase2.leverage.minFreeMarginPct;
          if (phase2.leverage.violation) {
            breaches += 1;
            leverageBreaches += 1;
            leverageViolations.push({ phase: 2, ...phase2.leverage.violation });
            passed = false;
          } else {
            ev2 = evaluateCurveAgainstNostro(phase2.curve, phase2.trades, { ...firmRules, phase1TargetPct: phase2Target, phase2TargetPct: 0 });
            if (ev2.breached) breaches += 1;
            passed = !ev2.breached && ev2.status === 'funded';
            if (!passed && !ev2.breached) unresolved += 1;
          }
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

  // A challenge can start on any date, not only on the sampled grid, and phase 2 starts on an
  // arbitrary bar with a reset balance. Every bar is therefore also checked as a fresh account,
  // which is strictly stricter than the sampled windows.
  for (let start = scanFrom; start + 30 <= scanTo; start += 1) {
    const snap = windowExtremes({ legsPre, accountSize, startIdx: start, endIdx: scanTo, volScale, leverage: leverageOpts });
    if (!snap.max) continue;
    if (snap.max > maxLeverageUsed) { maxLeverageUsed = snap.max; maxLeverageAt = snap.maxAt; }
    if (snap.minFreePct < minFreeMarginPct) minFreeMarginPct = snap.minFreePct;
    if (snap.violation) {
      leverageBreaches += 1;
      if (leverageViolations.length < 5) leverageViolations.push({ phase: 'any-start', ...snap.violation });
    }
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
    maxLeverageUsed: +maxLeverageUsed.toFixed(2),
    maxLeverageAt,
    minFreeMarginPct: Number.isFinite(minFreeMarginPct) ? +minFreeMarginPct.toFixed(1) : null,
    leverageBreaches,
    leverageViolations: leverageViolations.slice(0, 5),
    byHorizon,
    unresolvedRate: windows ? +((unresolved / windows) * 100).toFixed(1) : 0,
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
  const leverageOpts = { limits: firm.maxLeverageByKind || { default: 1 }, bufferPct: firm.marginBufferPct || 0 };
  const { curve, trades, leverage } = bookWindow({ legsPre, accountSize: rules.accountSize, startIdx: start, endIdx: start + cycleBars, volScale, leverage: leverageOpts });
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
  const ok = !limits.breached && profit > 0 && consistencyPct <= consistencyMax && !leverage.violation;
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
    maxLeverage: leverage.max,
    minFreeMarginPct: leverage.minFreeMarginPct,
    leverageViolation: leverage.violation,
    passed: ok,
  };
}
