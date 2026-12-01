// Event-driven bar backtester with ATR stops, fees, risk-based sizing and walk-forward split.

import { atr } from './indicators.js';
import { STRATEGIES } from './strategies.js';
import { buildSignals, resolveFilters } from './signals.js';
import { levelConfirmsEntry, levelTargetFromLevels, normalizeLevels } from './gate_target.js';

const DEFAULT_CFG = {
  capital: 25000,
  riskPerTrade: 0.015,
  feeRate: 0.0004,
  makerFee: 0.00025,
  takerFee: 0.0004,
  spread: 0.001,
  impactFactor: 1.0,
  exchangeFee: 0,
  minTrades: 10,
  barsPerYear: 8760,
};

function closingSideFee(price, units, fee) {
  return price * units * fee;
}

function impactCost(units, avgDailyVolume, dailyVolatility, impactFactor) {
  if (avgDailyVolume <= 0 || dailyVolatility <= 0) return 0;
  const orderRatio = Math.abs(units) / avgDailyVolume;
  return impactFactor * dailyVolatility * Math.sqrt(Math.max(0, orderRatio / 20));
}

function tradeFee(isTaker, price, units, cfg) {
  const baseFee = isTaker ? cfg.takerFee : cfg.makerFee;
  // Half-spread per side (entry + exit = 1 full spread round-trip)
  const halfSpreadCost = price * (cfg.spread * 0.5) * Math.abs(units);
  const impact = impactCost(
    units,
    1000000,
    0.02,
    cfg.impactFactor
  );
  const exchange = cfg.exchangeFee * price * Math.abs(units);
  return baseFee * price * Math.abs(units) + halfSpreadCost + impact + exchange;
}

export function runBacktest(candles, strategyId, params, cfg = {}) {
  const conf = { ...DEFAULT_CFG, ...cfg };
  const strat = STRATEGIES[strategyId];
  if (!strat || !candles || candles.length < 80) {
    return { metrics: emptyMetrics(), curve: [], trades: [] };
  }
  // One shared signal path for backtest, live desks and research.
  let desired = buildSignals(strategyId, candles, params, conf);
  // Research/live switch: crypto majors carry a positive drift, so shorts are
  // optional. Enabling longOnly removes every short signal.
  if (conf.longOnly) desired = desired.map((d) => (d < 0 ? 0 : d));
  // Trade-management profile (defaults reproduce the original behaviour).
  const manage = {
    beAtR: conf.beAtR === undefined ? 1.0 : Number(conf.beAtR),
    trailFromR: conf.trailFromR === undefined ? 1.5 : Number(conf.trailFromR),
    trailAtr: conf.trailAtr === undefined ? 1.3 : Number(conf.trailAtr),
    trailR: conf.trailR === undefined ? 0.75 : Number(conf.trailR),
    timeStopBars: conf.timeStopBars === undefined ? 0 : Number(conf.timeStopBars),
  };
  const atrArr = atr(candles, 14);
  const baseWarmup = Math.min(Math.max(strat.warmup || 60, 30), Math.floor(candles.length * 0.4));
  const startIdx = Number.isInteger(conf.startIdx) ? Math.max(baseWarmup, conf.startIdx) : baseWarmup;
  // endIdx lets callers replay a bounded slice (prop-firm challenge windows).
  const endIdx = Number.isInteger(conf.endIdx)
    ? Math.min(candles.length, Math.max(startIdx + 1, conf.endIdx))
    : candles.length;
  const stopMult = Number(params.atrStop) > 0 ? Number(params.atrStop) : 2;
  const rr = Math.max(1.0, Number(params.rr || 2));
  // Optional external level source (the Gann proof gate). When supplied, the take-profit is
  // the nearest proven level in the trade direction instead of a fixed R multiple, so the
  // same signals, stops and fees can be replayed with a different *level* origin — the only
  // way to measure "levels from 1d" against "levels from the bot's own timeframe".
  const gateLevels = Array.isArray(conf.gateLevels) ? normalizeLevels(conf.gateLevels) : null;
  const levelMinR = Number.isFinite(conf.levelMinR) ? Number(conf.levelMinR) : 0.9;
  const levelMaxR = Number.isFinite(conf.levelMaxR) ? Number(conf.levelMaxR) : 6;
  const levelConfirmPct = Number(conf.levelConfirmPct) > 0 ? Number(conf.levelConfirmPct) : 0;
  // Same helpers the live trading room uses, so measured and executed geometry are identical.
  const targetFromLevels = (entry, dir, stopDist) => levelTargetFromLevels({
    levels: gateLevels, entry, dir, stopDist, rr, minR: levelMinR, maxR: levelMaxR,
  });
  // Optional entry confirmation against the same levels (used when tuning a bot whose level
  // source alone did not improve its expectancy).
  const confirmedByLevel = (entry, dir) => levelConfirmsEntry({
    levels: gateLevels, entry, dir, confirmPct: levelConfirmPct,
  });
  const minHoldBars = resolveFilters(conf).minHoldBars || 0;
  const volTarget = !!conf.volTarget;
  const atrPctMedians = volTarget ? rollingMedian(candles.map((c, i) => (atrArr[i] && c.c > 0 ? (atrArr[i] / c.c) * 100 : null)), 60) : null;

  let cash = conf.capital;
  let pos = null;
  let barsInMarket = 0;
  const trades = [];
  const curve = [];
  // Open notional per bar (units × close). A prop firm limits leverage and margin, not only
  // losses, so the book engine needs the real exposure path to enforce it.
  const exposure = [];
  let totalFees = 0;

  const closePosition = (i, price, reason, isTaker) => {
    const gross = pos.dir * (price - pos.entry) * pos.units;
    const exitFee = tradeFee(isTaker, price, pos.units, conf);
    const roundTripFee = (pos.entryFee || 0) + exitFee;
    const pnl = gross - exitFee; // entryFee already deducted from cash at entry
    totalFees += exitFee;
    cash += pnl;
    const riskAmount = pos.risk;
    trades.push({
      dir: pos.dir,
      units: +pos.units.toFixed(8),
      entryIdx: pos.entryIdx,
      exitIdx: i,
      entry: +pos.entry.toFixed(6),
      exit: +price.toFixed(6),
      bars: i - pos.entryIdx,
      pnl: +(gross - roundTripFee).toFixed(4),
      pnlPct: +(((gross - roundTripFee) / conf.capital) * 100).toFixed(3),
      rMultiple: riskAmount > 0 ? +((gross - roundTripFee) / riskAmount).toFixed(3) : 0,
      reason,
      entryAt: candles[pos.entryIdx]?.t || null,
      at: candles[i]?.t || null,
      fee: +roundTripFee.toFixed(4),
    });
    pos = null;
  };

  for (let i = startIdx; i < endIdx; i++) {
    const c = candles[i];
    const barAtr = atrArr[i] || 0;
    let closedThisBar = false;

    if (pos) {
      barsInMarket++;
      const hitStop = pos.dir > 0 ? c.l <= pos.stop : c.h >= pos.stop;
      const hitTarget = pos.dir > 0 ? c.h >= pos.target : c.l <= pos.target;
      if (hitStop) {
        closePosition(i, pos.stop, pos.trailed ? 'trail' : 'stop', true);
        closedThisBar = true;
      } else if (hitTarget) {
        closePosition(i, pos.target, 'target', false);
        closedThisBar = true;
      } else if (desired[i] !== pos.dir && desired[i] !== 0 && i - pos.entryIdx >= minHoldBars) {
        closePosition(i, c.c, 'flip', true);
        closedThisBar = true;
      } else if (desired[i] === 0 && i > pos.entryIdx + Math.max(1, minHoldBars)) {
        closePosition(i, c.c, 'signal', true);
        closedThisBar = true;
      } else if (manage.timeStopBars > 0 && i - pos.entryIdx >= manage.timeStopBars) {
        closePosition(i, c.c, 'time', true);
        closedThisBar = true;
      } else {
        // Profit-lock ladder: breakeven at +beAtR, ATR Chandelier trail from +trailFromR.
        if (pos.dir > 0) {
          pos.peak = Math.max(pos.peak, c.h);
          const gain = pos.peak - pos.entry;
          if (manage.trailFromR > 0 && gain >= pos.stopDist * manage.trailFromR && barAtr > 0) {
            const trail = pos.peak - Math.max(barAtr * manage.trailAtr, pos.stopDist * manage.trailR);
            if (trail > pos.stop) { pos.stop = trail; pos.trailed = true; }
          } else if (manage.beAtR > 0 && gain >= pos.stopDist * manage.beAtR) {
            const be = pos.entry + pos.stopDist * 0.1;
            if (be > pos.stop) { pos.stop = be; pos.trailed = true; }
          }
        } else {
          pos.peak = Math.min(pos.peak, c.l);
          const gain = pos.entry - pos.peak;
          if (manage.trailFromR > 0 && gain >= pos.stopDist * manage.trailFromR && barAtr > 0) {
            const trail = pos.peak + Math.max(barAtr * manage.trailAtr, pos.stopDist * manage.trailR);
            if (trail < pos.stop) { pos.stop = trail; pos.trailed = true; }
          } else if (manage.beAtR > 0 && gain >= pos.stopDist * manage.beAtR) {
            const be = pos.entry - pos.stopDist * 0.1;
            if (be < pos.stop) { pos.stop = be; pos.trailed = true; }
          }
        }
      }
    }

    if (!pos && !closedThisBar && desired[i] !== 0 && confirmedByLevel(c.c, desired[i])) {
      const a = barAtr;
      if (a && Number.isFinite(a) && a > 0 && cash > 0) {
        const stopDist = stopMult * a;
        let riskScale = 1;
        if (volTarget && atrPctMedians) {
          const curPct = c.c > 0 ? (a / c.c) * 100 : null;
          const medPct = atrPctMedians[i];
          if (curPct > 0 && medPct > 0) riskScale = Math.max(0.45, Math.min(1.5, medPct / curPct));
        }
        const riskAmount = conf.riskPerTrade * cash * riskScale;
        const byRisk = riskAmount / stopDist;
        const byCash = (cash * 0.99) / c.c;
        const units = Math.min(byRisk, byCash);
        if (units > 0 && Number.isFinite(units)) {
          const dir = desired[i];
          const target = targetFromLevels(c.c, dir, stopDist);
          const entryFee = tradeFee(true, c.c, units, conf);
          cash -= entryFee;
          totalFees += entryFee;
          pos = {
            dir,
            units,
            entry: c.c,
            peak: c.c,
            stopDist,
            stop: dir > 0 ? c.c - stopDist : c.c + stopDist,
            target,
            rrTargeted: +(Math.abs(target - c.c) / Math.max(1e-9, stopDist)).toFixed(2),
            entryIdx: i,
            risk: riskAmount,
            entryFee,
            trailed: false,
          };
        }
      }
    }

    const mtm = cash + (pos ? pos.dir * (c.c - pos.entry) * pos.units : 0);
    curve.push({ t: c.t, v: +mtm.toFixed(2) });
    exposure.push(pos ? Math.abs(pos.units * c.c) : 0);
  }

  if (pos) closePosition(endIdx - 1, candles[endIdx - 1].c, 'eod', true);

  const metrics = summarize(trades, curve, conf, totalFees);
  const evalBars = Math.max(1, candles.length - startIdx);
  metrics.barsInMarket = barsInMarket;
  metrics.exposurePct = +(100 * barsInMarket / evalBars).toFixed(1);
  metrics.totalFees = +totalFees.toFixed(4);
  return { metrics, curve, trades, exposure };
}

// Trailing median of a nullable series (used for volatility targeting).
function rollingMedian(values, window) {
  const out = new Array(values.length).fill(null);
  const buf = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) {
      buf.push(v);
      if (buf.length > window) buf.shift();
    }
    if (buf.length >= Math.min(10, window)) {
      const sorted = [...buf].sort((a, b) => a - b);
      out[i] = sorted[Math.floor(sorted.length / 2)];
    }
  }
  return out;
}

function emptyMetrics() {
  return {
    returnPct: 0, maxDrawdownPct: 0, sharpe: 0, profitFactor: 0, winRate: 0,
    trades: 0, avgR: 0, expectancy: 0, exposurePct: 0, barsInMarket: 0,
    bestTradePct: 0, worstTradePct: 0, finalEquity: DEFAULT_CFG.capital, curvePoints: 0,
    totalFees: 0,
  };
}

function summarize(trades, curve, conf, totalFees = 0) {
  const capital = conf.capital;
  const finalEquity = curve.length ? curve[curve.length - 1].v : capital;
  const returnPct = ((finalEquity / capital) - 1) * 100;

  let peak = capital;
  let maxDD = 0;
  const barReturns = [];
  let prev = capital;
  for (const p of curve) {
    if (p.v > peak) peak = p.v;
    const dd = peak > 0 ? ((peak - p.v) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    barReturns.push(prev > 0 ? p.v / prev - 1 : 0);
    prev = p.v;
  }

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLoss === 0 ? (grossWin > 0 ? 99 : 0) : grossWin / grossLoss;

  const mean = barReturns.length ? barReturns.reduce((a, b) => a + b, 0) / barReturns.length : 0;
  const variance = barReturns.length
    ? barReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / barReturns.length
    : 0;
  const sd = Math.sqrt(variance);
  const sharpe = sd > 0 ? (mean / sd) * Math.sqrt(conf.barsPerYear || 8760) : 0;

  const avgR = trades.length ? trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length : 0;
  const expectancy = trades.length ? trades.reduce((s, t) => s + t.pnl, 0) / trades.length : 0;

  return {
    returnPct: +returnPct.toFixed(2),
    maxDrawdownPct: +maxDD.toFixed(2),
    sharpe: +sharpe.toFixed(2),
    profitFactor: +Math.min(profitFactor, 99).toFixed(2),
    winRate: +(trades.length ? (wins.length / trades.length) * 100 : 0).toFixed(1),
    trades: trades.length,
    avgR: +avgR.toFixed(3),
    expectancy: +expectancy.toFixed(2),
    exposurePct: 0,
    bestTradePct: trades.length ? Math.max(...trades.map((t) => t.pnlPct)) : 0,
    worstTradePct: trades.length ? Math.min(...trades.map((t) => t.pnlPct)) : 0,
    finalEquity: +finalEquity.toFixed(2),
    curvePoints: curve.length,
    totalFees: +totalFees.toFixed(4),
  };
}

// Strict zero-leakage Walk-Forward split:
// First 70% in-sample, last 30% strictly out-of-sample (indicators warmed up without trading IS bars).
export function evaluate(candles, strategyId, params, cfg = {}) {
  const n = candles.length;
  const split = Math.floor(n * 0.7);
  const isCandles = candles.slice(0, split);
  const is = runBacktest(isCandles, strategyId, params, cfg);
  // Internal holdout: the last 30% of the in-sample period. Parameter selection
  // grades on this slice, so the final out-of-sample window stays untouched.
  const valStart = Math.floor(isCandles.length * 0.7);
  const isVal = runBacktest(isCandles, strategyId, params, { ...cfg, startIdx: valStart });
  const oos = runBacktest(candles, strategyId, params, { ...cfg, startIdx: split });
  const full = runBacktest(candles, strategyId, params, cfg);
  return {
    is: is.metrics,
    isVal: isVal.metrics,
    isValStart: valStart,
    oos: oos.metrics,
    full: full.metrics,
    curve: full.curve,
    trades: full.trades,
    oosTrades: oos.trades,
    splitIndex: split,
    splitTime: candles[split - 1]?.t || null,
  };
}

export function passesGates(metrics, settings) {
  if (!metrics) return { ok: false, reasons: ['אין תוצאות'] };
  const reasons = [];
  if (metrics.returnPct <= 0) reasons.push('תשואה לא חיובית');
  if (metrics.trades < settings.minTrades) reasons.push(`מעט מדי עסקאות (${metrics.trades}/${settings.minTrades})`);
  if (metrics.profitFactor < settings.minProfitFactor) reasons.push(`profit factor נמוך (${metrics.profitFactor})`);
  if (metrics.maxDrawdownPct > settings.maxDrawdown * 100) reasons.push(`drawdown חורג (${metrics.maxDrawdownPct}%)`);
  return { ok: reasons.length === 0, reasons };
}
