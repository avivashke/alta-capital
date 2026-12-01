// Builds a prop-account book the same way the research does, so the numbers in the app are the
// numbers the study measured: legs ranked on the training slice only, volatility target and leg
// count fixed before the holdout, certification decided on the holdout alone.

import { defaultsFor } from './strategies.js';
import { precomputeLegs, firmCfgFor, bookWindow, auditBookChallenges, simulatePayout } from './book_challenge.js';
import { regimePeriods } from './regime.js';
import { BARS_PER_YEAR } from './config.js';

export const BOOK_TARGETS = { minPassRate: 50, maxBreachRate: 15, minWindows: 4 };

/** Asset class drives the firm's leverage cap, so each leg has to carry it. */
export function kindOf(symbol = '') {
  const s = String(symbol).toUpperCase();
  if (/USDT$|USD$/.test(s) && !s.includes('=')) return 'crypto';
  if (['SPY', 'QQQ', 'DIA', 'IWM'].includes(s)) return 'etf';
  if (s.endsWith('=F')) return 'commodity';
  if (s.endsWith('=X')) return 'forex';
  return 'stock';
}

export function annualisedVol(curve, tf) {
  if (!curve || curve.length < 10) return 0;
  const rets = [];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1].v;
    const b = curve[i].v;
    if (a > 0 && b > 0) rets.push(Math.log(b / a));
  }
  if (!rets.length) return 0;
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const varr = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / rets.length;
  return Math.sqrt(varr * (BARS_PER_YEAR[tf] || 2190)) * 100;
}

function legStats(curve) {
  const firstv = curve[0]?.v || 0;
  const lastv = curve[curve.length - 1]?.v || firstv;
  const ret = firstv > 0 ? (lastv / firstv - 1) * 100 : 0;
  return { ret };
}

/**
 * candlesBySymbol: { SYMBOL: candles }. Everything else mirrors the research configuration.
 * Returns the selected legs, the volatility scale and the train/holdout/payout numbers.
 */
export function buildBook({
  symbolSpecs,
  tf = '1d',
  legCount = 6,
  volTargetPct = 20,
  bars = 4000,
  maxPerSymbol = 0,
  weighting = 'equal',        // 'equal' | 'sharpetilt'
  maxAssetWeightPct = 100,    // per-asset weight ceiling, the "rein" on a focused book
  calibrationOnly = false,    // train-only mode: never computes the holdout
  manage = null,              // exit/management overrides (beAtR, trail*, timeStopBars, volTarget)
  walkForward = null,         // { folds } — consecutive folds inside the TRAIN slice only
  regimeFolds = false,        // cut the TRAIN slice by market regime (bull/bear/sideways)
  firm,
  rules,
}) {
  const symbols = [...new Set(symbolSpecs.map((s) => s.symbol))];
  const candlesBySymbol = {};
  for (const s of symbolSpecs) {
    if (!candlesBySymbol[s.symbol]) candlesBySymbol[s.symbol] = s.candles;
  }
  const usable = symbols.filter((s) => (candlesBySymbol[s]?.length || 0) > 200);
  if (usable.length < 2) return { ok: false, reason: 'אין מספיק היסטוריה אמיתית' };
  // The account clock is the shortest usable series, so every leg is alive on it.
  // Deterministic account clock: the series that starts last (so every leg is alive on it),
  // ties broken by symbol name. Picking by bar count alone was not stable when two symbols had
  // nearly the same length and silently moved every window anchor.
  const startOf = (sym) => candlesBySymbol[sym][0]?.t ?? 0;
  const clockSymbol = usable.slice().sort((a, b) => (startOf(b) - startOf(a)) || a.localeCompare(b))[0];
  const clock = candlesBySymbol[clockSymbol].map((c) => c.t);
  const cfg = {
    capital: rules.accountSize,
    feeRate: 0.0004,
    makerFee: 0.00025,
    takerFee: 0.0004,
    spread: 0.001,
    impactFactor: 1,
    exchangeFee: 0,
    barsPerYear: BARS_PER_YEAR[tf] || 365,
    ...(manage || {}),
    ...firmCfgFor(firm, { capital: rules.accountSize, barsPerYear: BARS_PER_YEAR[tf] || 365 }),
  };

  const allLegs = [];
  const weightHint = 1 / symbolSpecs.length;
  for (const spec of symbolSpecs) {
    if (!usable.includes(spec.symbol)) continue;
    allLegs.push({
      symbol: spec.symbol,
      kind: kindOf(spec.symbol),
      tf,
      strategyId: spec.strategyId,
      params: spec.params || defaultsFor(spec.strategyId),
      weight: weightHint,
      risk: 0.02,
      candles: candlesBySymbol[spec.symbol],
    });
  }
  const preAll = precomputeLegs({ legs: allLegs, cfg, accountSize: rules.accountSize, clock });

  let rankStart = 60;
  for (const leg of preAll) {
    let i = 0;
    while (i < leg.factors.length && !Number.isFinite(leg.factors[i])) i += 1;
    if (i >= leg.factors.length) continue;
    if (i + 1 > rankStart) rankStart = i + 1;
  }
  const split = Math.floor(clock.length * 0.7);
  if (split - rankStart < 120) return { ok: false, reason: 'היסטוריה קצרה מדי לחלון אימון' };

  // Ranking happens on the training slice only.
  const scored = preAll
    .map((leg) => {
      const w = bookWindow({ legsPre: [leg], accountSize: rules.accountSize, startIdx: rankStart, endIdx: split });
      const { ret } = legStats(w.curve);
      const vol = annualisedVol(w.curve, tf);
      return { leg, ret, vol, sharpe: vol > 0 ? ret / vol : 0, trades: w.trades.length };
    })
    .filter((r) => r.trades >= 5)
    .sort((a, b) => b.sharpe - a.sharpe);
  // Optional per-symbol cap: the Sharpe ranking alone keeps buying the same two tickers, which is
  // concentration, not a portfolio. The cap is a design choice fixed on the training slice.
  const ranked = [];
  if (maxPerSymbol > 0) {
    const perSymbol = {};
    for (const row of scored) {
      const sym = row.leg.symbol;
      if ((perSymbol[sym] || 0) >= maxPerSymbol) continue;
      perSymbol[sym] = (perSymbol[sym] || 0) + 1;
      ranked.push(row);
      if (ranked.length >= legCount) break;
    }
  } else {
    ranked.push(...scored.slice(0, legCount));
  }

  if (ranked.length < Math.min(3, legCount)) return { ok: false, reason: 'אין מספיק רגליים בעלות תוחלת' };

  // Weights. 'equal' spreads risk evenly; 'sharpetilt' leans on the legs with the best training
  // Sharpe while a per-asset ceiling keeps one ticker from becoming the whole book.
  const rawWeights = ranked.map((r) => (weighting === 'sharpetilt' ? Math.max(r.sharpe, 0) ** 2 : 1));
  const rawSum = rawWeights.reduce((a, b) => a + b, 0) || 1;
  let weights = rawWeights.map((w) => w / rawSum);
  const capW = Math.max(0.01, Math.min(1, Number(maxAssetWeightPct) / 100));
  if (weighting === 'sharpetilt' && capW < 1) {
    // Move any excess over the per-asset ceiling to the remaining assets, proportionally, a few
    // times until it settles.
    for (let pass = 0; pass < 8; pass += 1) {
      const byAsset = {};
      ranked.forEach((r, i) => { byAsset[r.leg.symbol] = (byAsset[r.leg.symbol] || 0) + weights[i]; });
      const excess = Object.entries(byAsset).filter(([, w]) => w > capW + 1e-9);
      if (!excess.length) break;
      let freed = 0;
      for (const [sym, w] of excess) {
        const over = w - capW;
        freed += over;
        const idxs = ranked.map((r, i) => (r.leg.symbol === sym ? i : -1)).filter((i) => i >= 0);
        const scale = capW / w;
        for (const i of idxs) weights[i] *= scale;
      }
      const open = ranked.map((r, i) => (r.leg.symbol && byAsset[r.leg.symbol] <= capW + 1e-9 ? i : -1)).filter((i) => i >= 0);
      const openSum = open.reduce((a, i) => a + weights[i], 0);
      if (!open.length || openSum <= 0) break;
      for (const i of open) weights[i] += freed * (weights[i] / openSum);
    }
  }
  const legs = ranked.map((r, i) => ({ ...r.leg, weight: weights[i] }));
  const rawBook = bookWindow({ legsPre: legs, accountSize: rules.accountSize, startIdx: rankStart, endIdx: split });
  const rawVol = annualisedVol(rawBook.curve, tf);
  const volScale = rawVol > 0 ? volTargetPct / rawVol : 1;

  // Method (A) — the original gate: every start date is a window, an unresolved window counts as
  // not passed. This is the only basis for certification.
  const train = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: rankStart, to: split, volScale });
  const cycleBarsLen = Math.round((firm.payoutCycleDays || 14) * 86400000 / ((clock[1] || 0) - (clock[0] || 1) || 86400000));
  // Train-slice payout with exactly the same definition as the holdout stage (same simulatePayout,
  // same 14-day cycles, same denominator), so every calibration choice can be made without ever
  // computing the holdout.
  const payoutTrain = { cycles: 0, passed: 0, payouts: [], medianPayoutUsd: 0 };
  if (cycleBarsLen > 2) {
    for (let start = rankStart; start + cycleBarsLen < split; start += cycleBarsLen) {
      const res = simulatePayout({ legsPre: legs, cfg, firm, rules, from: start, to: start + cycleBarsLen, cycleDays: firm.payoutCycleDays || 14, volScale });
      if (!res) continue;
      payoutTrain.cycles += 1;
      if (res.passed) {
        payoutTrain.passed += 1;
        payoutTrain.payouts.push(res.payoutUsd);
      }
    }
    const sortedT = [...payoutTrain.payouts].sort((a, b) => a - b);
    payoutTrain.medianPayoutUsd = sortedT.length ? Math.round(sortedT[Math.floor(sortedT.length / 2)]) : 0;
  }

  // Walk-forward on the training slice. The slice is cut into consecutive folds and each fold is
  // measured with the same window accounting and the same 14-day payout cycles as everywhere else.
  // A candidate is only interesting if it survives most folds, so ranking uses the weakest fold.
  const folds = [];
  if (walkForward && Number(walkForward.folds) >= 3) {
    const count = Math.max(3, Math.min(8, Math.round(Number(walkForward.folds))));
    const span = split - rankStart;
    const len = Math.floor(span / count);
    if (len > 60) {
      for (let k = 0; k < count; k += 1) {
        const f0 = rankStart + k * len;
        const f1 = k === count - 1 ? split : f0 + len;
        if (f1 - f0 < 40) continue;
        const audit = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: f0, to: f1, volScale });
        const win = bookWindow({ legsPre: legs, accountSize: rules.accountSize, startIdx: f0, endIdx: f1 });
        const fold = { index: folds.length, from: f0, to: f1, passRate: audit.passRate, breachRate: audit.breachRate, windows: audit.windows, trades: (win.trades || []).length, cycles: 0, passed: 0, payoutMedian: 0 };
        if (cycleBarsLen > 2) {
          const payouts = [];
          for (let start = f0; start + cycleBarsLen < f1; start += cycleBarsLen) {
            const res = simulatePayout({ legsPre: legs, cfg, firm, rules, from: start, to: start + cycleBarsLen, cycleDays: firm.payoutCycleDays || 14, volScale });
            if (!res) continue;
            fold.cycles += 1;
            if (res.passed) { fold.passed += 1; payouts.push(res.payoutUsd); }
          }
          const sortedF = payouts.sort((a, b) => a - b);
          fold.payoutMedian = sortedF.length ? Math.round(sortedF[Math.floor(sortedF.length / 2)]) : 0;
        }
        folds.push(fold);
      }
    }
  }

  // Cross-regime resilience. The train slice is cut into the sub-periods that the regime features
  // label bull / bear / sideways, and each one is measured the same way as everything else. A book
  // that only works in one kind of tape is not a book.
  const regimes = [];
  if (regimeFolds && candlesBySymbol[clockSymbol]) {
    // Market regime is read from the broad index when the book has it: a regime is a property of
    // the tape, not of whichever crypto pair happens to be the account clock.
    const anchorSymbol = candlesBySymbol.SPY ? 'SPY' : clockSymbol;
    const anchor = candlesBySymbol[anchorSymbol];
    const clockTimes = clock;
    const indexAt = (t) => {
      let lo = 0;
      let hi = clockTimes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (clockTimes[mid] < t) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const segments = regimePeriods(anchor, { block: 60, minBlocks: 2 }).map((seg) => ({
      label: seg.label,
      from: indexAt(anchor[seg.from].t),
      to: indexAt(anchor[Math.min(seg.to, anchor.length - 1)].t),
    }));
    for (const seg of segments) {
      const r0 = Math.max(rankStart, seg.from);
      const r1 = Math.min(split, seg.to);
      if (r1 - r0 < 80) continue;
      const audit = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: r0, to: r1, volScale });
      const win = bookWindow({ legsPre: legs, accountSize: rules.accountSize, startIdx: r0, endIdx: r1 });
      const row = { label: seg.label, from: r0, to: r1, bars: r1 - r0, windows: audit.windows, passRate: audit.passRate, breachRate: audit.breachRate, trades: (win.trades || []).length, cycles: 0, passed: 0, payoutMedian: 0 };
      if (cycleBarsLen > 2) {
        const payouts = [];
        for (let start = r0; start + cycleBarsLen < r1; start += cycleBarsLen) {
          const res = simulatePayout({ legsPre: legs, cfg, firm, rules, from: start, to: start + cycleBarsLen, cycleDays: firm.payoutCycleDays || 14, volScale });
          if (!res) continue;
          row.cycles += 1;
          if (res.passed) { row.passed += 1; payouts.push(res.payoutUsd); }
        }
        const sortedR = payouts.sort((a, b) => a - b);
        row.payoutMedian = sortedR.length ? Math.round(sortedR[Math.floor(sortedR.length / 2)]) : 0;
      }
      regimes.push(row);
    }
  }

  if (calibrationOnly) {
    // Train-only mode: the holdout is never evaluated on this path.
    return {
      ok: true,
      calibrationOnly: true,
      tf,
      volTargetPct,
      volScale: +volScale.toFixed(2),
      rawVolPct: +rawVol.toFixed(2),
      rankStart,
      split,
      clockSymbol,
      weighting,
      maxAssetWeightPct,
      legs: legs.map((l) => ({ symbol: l.symbol, strategyId: l.strategyId, weight: +l.weight.toFixed(4) })),
      legStats: ranked.map((r) => ({ symbol: r.leg.symbol, strategyId: r.leg.strategyId, sharpe: +r.sharpe.toFixed(2), retPct: +r.ret.toFixed(1), trades: r.trades })),
      train,
      payoutTrain,
      folds,
      regimes,
      leverage: { maxLeverageUsed: train.maxLeverageUsed, minFreeMarginPct: train.minFreeMarginPct, leverageBreaches: train.leverageBreaches },
    };
  }

  const holdout = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: split, to: clock.length, volScale });
  // Method (B) — secondary reporting only: the same windows minus those that never had a year of
  // data left. Never used to certify, and never shown as the headline.
  const trainFiltered = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: rankStart, to: split, volScale, minRemainingDays: 365 });
  const holdoutFiltered = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: split, to: clock.length, volScale, minRemainingDays: 365 });

  // Payout stage on the funded portion of the holdout: repeated 14-day cycles, each judged by the
  // firm's own limits and consistency rule.
  const payout = { cycles: 0, passed: 0, payouts: [], medianPayoutUsd: 0, last: null };
  const cycleBars = Math.round((firm.payoutCycleDays || 14) * 86400000 / ((clock[1] || 0) - (clock[0] || 1) || 86400000));
  if (holdout.passes > 0 && cycleBars > 2) {
    for (let start = split; start + cycleBars < clock.length; start += cycleBars) {
      const res = simulatePayout({ legsPre: legs, cfg, firm, rules, from: start, to: start + cycleBars, cycleDays: firm.payoutCycleDays || 14, volScale });
      if (!res) continue;
      payout.cycles += 1;
      if (res.passed) {
        payout.passed += 1;
        payout.payouts.push(res.payoutUsd);
      }
      payout.last = res;
    }
    const sorted = [...payout.payouts].sort((a, b) => a - b);
    payout.medianPayoutUsd = sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]) : 0;
  }

  const certified =
    holdout.sufficient &&
    holdout.windows >= BOOK_TARGETS.minWindows &&
    holdout.passRate >= BOOK_TARGETS.minPassRate &&
    holdout.breachRate <= BOOK_TARGETS.maxBreachRate;

  const leverageSummary = {
    maxLeverageUsed: holdout.maxLeverageUsed,
    maxLeverageAt: holdout.maxLeverageAt,
    minFreeMarginPct: holdout.minFreeMarginPct,
    leverageBreaches: holdout.leverageBreaches,
    violations: holdout.leverageViolations,
    limits: firm.maxLeverageByKind || null,
    bufferPct: firm.marginBufferPct || 0,
  };

  return {
    ok: true,
    tf,
    leverage: leverageSummary,
    volTargetPct,
    volScale: +volScale.toFixed(2),
    rawVolPct: +rawVol.toFixed(2),
    rankStart,
    split,
    clockSymbol,
    legs: legs.map((l) => ({ symbol: l.symbol, strategyId: l.strategyId, weight: +l.weight.toFixed(4) })),
    legStats: ranked.map((r) => ({ symbol: r.leg.symbol, strategyId: r.leg.strategyId, retPct: +r.ret.toFixed(1), volPct: +r.vol.toFixed(1), sharpe: +r.sharpe.toFixed(2), trades: r.trades })),
    train,
    holdout,
    trainFiltered,
    holdoutFiltered,
    payout,
    payoutTrain,
    certified,
  };
}
