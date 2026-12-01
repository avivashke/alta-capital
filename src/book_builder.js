// Builds a prop-account book the same way the research does, so the numbers in the app are the
// numbers the study measured: legs ranked on the training slice only, volatility target and leg
// count fixed before the holdout, certification decided on the holdout alone.

import { defaultsFor } from './strategies.js';
import { precomputeLegs, firmCfgFor, bookWindow, auditBookChallenges, simulatePayout } from './book_challenge.js';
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

  const weight = 1 / ranked.length;
  const legs = ranked.map((r) => ({ ...r.leg, weight }));
  const rawBook = bookWindow({ legsPre: legs, accountSize: rules.accountSize, startIdx: rankStart, endIdx: split });
  const rawVol = annualisedVol(rawBook.curve, tf);
  const volScale = rawVol > 0 ? volTargetPct / rawVol : 1;

  // Method (A) — the original gate: every start date is a window, an unresolved window counts as
  // not passed. This is the only basis for certification.
  const train = auditBookChallenges({ legsPre: legs, cfg, firm, rules, horizonsDays: ['unlimited'], from: rankStart, to: split, volScale });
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

  // Same payout definition as the holdout stage, measured on the training slice so a risk budget
  // can be chosen without looking at the holdout at all.
  const payoutTrain = { cycles: 0, passed: 0, payouts: [], medianPayoutUsd: 0 };
  if (cycleBars > 2) {
    for (let start = rankStart; start + cycleBars < split; start += cycleBars) {
      const res = simulatePayout({ legsPre: legs, cfg, firm, rules, from: start, to: start + cycleBars, cycleDays: firm.payoutCycleDays || 14, volScale });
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
