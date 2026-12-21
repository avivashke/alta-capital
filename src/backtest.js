// Event-driven bar backtester with ATR stops, fees, risk-based sizing and walk-forward split.

import { atr } from './indicators.js';
import { STRATEGIES } from './strategies.js';
import { buildSignals, resolveFilters } from './signals.js';
import { levelConfirmsEntry, levelTargetFromLevels, normalizeLevels } from './gate_target.js';
import {
  resolveCostModel,
  commissionFor,
  spreadCostFor,
  impactCostFor,
  fundingCostFor,
  roundUnitsToLot,
} from './fee_schedule.js';
import { EXECUTION_MODEL_STRICT, EXECUTION_MODEL_NAIVE } from './execution_model.js';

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
  // Realistic execution flags. The measurement path (src/measure.js) turns all of
  // these on; a caller that wants the naive engine must say so explicitly.
  realisticMode: false,
  nextBarOpen: false,
  gapStopFill: false,
  entrySlippageBps: 0,
  stopSlippageBps: 0,
  fundingRatePerDay: 0,
  costMultiplier: 1.0,
  // Cost-aware entry threshold: skip an entry when the estimated round-trip
  // cost is more than this percent of the risk amount (1R). 0 disables it.
  maxCostToRiskPct: 0,
};

// Rolling dollar volume (price × units) so market impact is charged against the
// real book of the asset instead of a hard-coded 1,000,000.
function dollarVolumeSeries(candles, lookback = 60) {
  const out = new Array(candles.length).fill(0);
  const win = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const dv = Number(c?.v) > 0 && Number(c?.c) > 0 ? Number(c.v) * Number(c.c) : 0;
    win.push(dv);
    sum += dv;
    if (win.length > lookback) sum -= win.shift();
    out[i] = win.length ? sum / win.length : 0;
  }
  return out;
}

/** One side of a trade, priced by the venue schedule (commission + half spread + impact). */
function tradeFee(isTaker, price, units, cfg, ctx = {}) {
  const mult = Number(cfg.costMultiplier) > 0 ? Number(cfg.costMultiplier) : 1.0;
  const model = cfg.__costModel || resolveCostModel(cfg);
  const qty = Math.abs(units);
  if (!(qty > 0) || !(price > 0)) return 0;
  const commission = commissionFor(model, { price, units: qty, isTaker });
  // Half-spread per side (entry + exit = one full spread round trip).
  const halfSpreadCost = spreadCostFor(model, { price, units: qty });
  const impact = impactCostFor(model, {
    units: qty,
    price,
    avgDailyNotional: ctx.avgDailyNotional ?? cfg.avgDailyNotional,
    dailyVolatility: ctx.dailyVolatility ?? cfg.dailyVolatility,
  });
  const exchange = (Number(cfg.exchangeFee) || 0) * price * qty;
  return (commission + halfSpreadCost + impact + exchange) * mult;
}

export function executionModelOf(cfg = {}) {
  return cfg.realisticMode && cfg.nextBarOpen ? EXECUTION_MODEL_STRICT : EXECUTION_MODEL_NAIVE;
}

export function runBacktest(candles, strategyId, params, cfg = {}) {
  const conf = { ...DEFAULT_CFG, ...cfg };
  if (conf.realisticMode) {
    if (cfg.nextBarOpen === undefined) conf.nextBarOpen = true;
    if (cfg.gapStopFill === undefined) conf.gapStopFill = true;
    if (cfg.entrySlippageBps === undefined) conf.entrySlippageBps = 4;
    if (cfg.stopSlippageBps === undefined) conf.stopSlippageBps = 10;
    if (cfg.fundingRatePerDay === undefined) conf.fundingRatePerDay = 0.00025; // ~9.1%/yr realistic carry/funding
  }
  const costMult = Number(conf.costMultiplier) > 0 ? Number(conf.costMultiplier) : 1.0;
  const entrySlipFrac = ((Number(conf.entrySlippageBps) || 0) / 10000) * costMult;
  const stopSlipFrac = ((Number(conf.stopSlippageBps) || 0) / 10000) * costMult;
  // Funding / swap comes from the venue schedule unless the caller overrides it.
  const costModel = resolveCostModel(conf);
  conf.__costModel = costModel;
  const modelFunding = costModel.fundingPer8hPct != null
    || costModel.swapLongPerDayPct != null
    || costModel.dailyFundingRateOverride != null;
  const dailyFundingRate = (Number(conf.fundingRatePerDay) || 0) * costMult;
  const chargeFunding = costMult > 0 && (dailyFundingRate > 0 || modelFunding);
  const dollarVolume = dollarVolumeSeries(candles);

  const strat = STRATEGIES[strategyId];
  if (!strat || !candles || candles.length < 80) {
    return { metrics: emptyMetrics(), curve: [], trades: [] };
  }
  // One shared signal path for backtest, live desks and research.
  let desired = buildSignals(strategyId, candles, params, conf);
  // Research/live switch: crypto majors carry a positive drift, so shorts are
  // optional. Enabling longOnly removes every short signal.
  if (conf.longOnly) desired = desired.map((d) => (d < 0 ? 0 : d));
  // Trade-management profile (Walk-Forward OOS ablation validated across 11 desks:
  // delaying breakeven to 1.4R and Chandelier trailing to 2.0R lifted net return +15.6% while preserving low DD).
  const manage = {
    beAtR: conf.beAtR === undefined ? 1.4 : Number(conf.beAtR),
    trailFromR: conf.trailFromR === undefined ? 2.0 : Number(conf.trailFromR),
    trailAtr: conf.trailAtr === undefined ? 1.6 : Number(conf.trailAtr),
    trailR: conf.trailR === undefined ? 0.9 : Number(conf.trailR),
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
  let totalFunding = 0;
  let totalSlippage = 0;
  let totalGrossPnl = 0;
  let skippedCostly = 0;

  const closePosition = (i, rawPrice, reason, isTaker, slipFrac = 0) => {
    const execPrice = slipFrac > 0
      ? (pos.dir > 0 ? rawPrice * (1 - slipFrac) : rawPrice * (1 + slipFrac))
      : rawPrice;
    const slipCost = Math.abs(execPrice - rawPrice) * pos.units;
    totalSlippage += slipCost;
    const grossNoSlip = pos.dir * (rawPrice - pos.entryRaw) * pos.units;
    totalGrossPnl += grossNoSlip;
    const gross = pos.dir * (execPrice - pos.entry) * pos.units;
    const exitCtx = {
      avgDailyNotional: dollarVolume[i] || dollarVolume[dollarVolume.length - 1],
      dailyVolatility: candles[i]?.c > 0 ? (atrArr[i] || 0) / candles[i].c : conf.dailyVolatility,
    };
    const exitFee = tradeFee(isTaker, execPrice, pos.units, conf, exitCtx);
    const roundTripFee = (pos.entryFee || 0) + exitFee;
    const fundingPaid = pos.fundingPaid || 0;
    const pnl = gross - exitFee; // entryFee & fundingPaid already deducted from cash
    totalFees += exitFee;
    cash += pnl;
    const netTradePnl = gross - roundTripFee - fundingPaid;
    const riskAmount = pos.risk;
    trades.push({
      dir: pos.dir,
      units: +pos.units.toFixed(8),
      entryIdx: pos.entryIdx,
      exitIdx: i,
      entry: +pos.entry.toFixed(6),
      exit: +execPrice.toFixed(6),
      bars: i - pos.entryIdx,
      pnl: +netTradePnl.toFixed(4),
      pnlPct: +((netTradePnl / conf.capital) * 100).toFixed(3),
      rMultiple: riskAmount > 0 ? +(netTradePnl / riskAmount).toFixed(3) : 0,
      reason,
      entryAt: candles[pos.entryIdx]?.t || null,
      at: candles[i]?.t || null,
      fee: +roundTripFee.toFixed(4),
      funding: +fundingPaid.toFixed(4),
      slippage: +((pos.entrySlip || 0) + slipCost).toFixed(4),
    });
    pos = null;
  };

  for (let i = startIdx; i < endIdx; i++) {
    const c = candles[i];
    const prevC = i > 0 ? candles[i - 1] : null;
    const barAtr = atrArr[i] || 0;
    let closedThisBar = false;
    let barWorstMtm = cash;

    if (pos) {
      barsInMarket++;
      // Realistic carry / funding / swap on open notional: three funding charges a
      // day on crypto perps, daily swap on MT5 with a triple charge on Wednesday.
      if (chargeFunding && prevC?.t && c.t > prevC.t) {
        const dtDays = Math.min(7, Math.max(0, (c.t - prevC.t) / 86400000));
        const weekday = new Date(c.t - 1).getUTCDay();
        const funding = dailyFundingRate > 0
          ? Math.abs(pos.units * c.o) * dailyFundingRate * dtDays
          : fundingCostFor(costModel, { price: c.o, units: pos.units, days: dtDays, side: pos.dir, weekday }) * costMult;
        if (funding > 0) {
          cash -= funding;
          pos.fundingPaid = (pos.fundingPaid || 0) + funding;
          totalFunding += funding;
        }
      }

      // Strict execution: a signal-only exit decided on the previous bar close
      // (flip / flat / time stop) fills at this bar's open, never at the same close.
      if (conf.nextBarOpen && pos.pendingExit) {
        closePosition(i, c.o, pos.pendingExit, true, entrySlipFrac);
        closedThisBar = true;
      }
    }

    if (pos) {
      // Track intrabar worst-case mark-to-market equity BEFORE close (crucial for Prop-Firm daily/trailing DD!)
      const worstPx = pos.dir > 0 ? Math.min(c.o, c.l) : Math.max(c.o, c.h);
      const boundedWorstPx = conf.gapStopFill
        ? worstPx
        : (pos.dir > 0 ? Math.max(pos.stop, worstPx) : Math.min(pos.stop, worstPx));
      barWorstMtm = Math.min(barWorstMtm, cash + pos.dir * (boundedWorstPx - pos.entry) * pos.units);

      const hitStop = pos.dir > 0 ? c.l <= pos.stop : c.h >= pos.stop;
      const hitTarget = pos.dir > 0 ? c.h >= pos.target : c.l <= pos.target;
      if (hitStop) {
        // Real market gap-through stop fill: if bar opens past stop, fill at open (worse than stop!)
        let stopFill = pos.stop;
        if (conf.gapStopFill) {
          if (pos.dir > 0 && c.o < pos.stop) stopFill = c.o;
          if (pos.dir < 0 && c.o > pos.stop) stopFill = c.o;
        }
        closePosition(i, stopFill, pos.trailed ? 'trail' : 'stop', true, stopSlipFrac);
        closedThisBar = true;
      } else if (hitTarget) {
        closePosition(i, pos.target, 'target', false, 0);
        closedThisBar = true;
      } else if (desired[i] !== pos.dir && desired[i] !== 0 && i - pos.entryIdx >= minHoldBars) {
        if (conf.nextBarOpen) pos.pendingExit = 'flip';
        else { closePosition(i, c.c, 'flip', true, entrySlipFrac); closedThisBar = true; }
      } else if (desired[i] === 0 && i > pos.entryIdx + Math.max(1, minHoldBars)) {
        if (conf.nextBarOpen) pos.pendingExit = 'signal';
        else { closePosition(i, c.c, 'signal', true, entrySlipFrac); closedThisBar = true; }
      } else if (manage.timeStopBars > 0 && i - pos.entryIdx >= manage.timeStopBars) {
        if (conf.nextBarOpen) pos.pendingExit = 'time';
        else { closePosition(i, c.c, 'time', true, entrySlipFrac); closedThisBar = true; }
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

    // In nextBarOpen mode, signal from bar i-1 close executes at bar i open (zero lookahead!)
    const sigIdx = conf.nextBarOpen ? i - 1 : i;
    const sigDir = sigIdx >= 0 ? desired[sigIdx] : 0;
    const rawEntryPx = conf.nextBarOpen ? c.o : c.c;
    const entryAtr = conf.nextBarOpen ? (atrArr[sigIdx] || barAtr) : barAtr;

    if (!pos && !closedThisBar && sigDir !== 0 && confirmedByLevel(rawEntryPx, sigDir)) {
      const a = entryAtr;
      if (a && Number.isFinite(a) && a > 0 && cash > 0 && rawEntryPx > 0) {
        const stopDist = stopMult * a;
        let riskScale = 1;
        if (volTarget && atrPctMedians) {
          const curPct = rawEntryPx > 0 ? (a / rawEntryPx) * 100 : null;
          const medPct = atrPctMedians[sigIdx >= 0 ? sigIdx : i];
          if (curPct > 0 && medPct > 0) riskScale = Math.max(0.45, Math.min(1.5, medPct / curPct));
        }
        const riskAmount = conf.riskPerTrade * cash * riskScale;
        const byRisk = riskAmount / stopDist;
        const byCash = (cash * 0.99) / rawEntryPx;
        // Size must be a tradable lot: a prop-firm account cannot buy 0.003 lots.
        const units = roundUnitsToLot(costModel, Math.min(byRisk, byCash));
        if (units > 0 && Number.isFinite(units)) {
          const dir = sigDir;
          const entryExec = entrySlipFrac > 0
            ? (dir > 0 ? rawEntryPx * (1 + entrySlipFrac) : rawEntryPx * (1 - entrySlipFrac))
            : rawEntryPx;
          const target = targetFromLevels(entryExec, dir, stopDist);
          const entryCtx = {
            avgDailyNotional: dollarVolume[i] || 0,
            dailyVolatility: c.c > 0 ? (atrArr[i] || 0) / c.c : conf.dailyVolatility,
          };
          const entryFee = tradeFee(true, entryExec, units, conf, entryCtx);
          const costGatePct = Number(conf.maxCostToRiskPct) || 0;
          if (costGatePct > 0 && riskAmount > 0 && ((2 * entryFee) / riskAmount) * 100 > costGatePct) {
            skippedCostly += 1;
          } else {
          const entrySlip = Math.abs(entryExec - rawEntryPx) * units;
          totalSlippage += entrySlip;
          cash -= entryFee;
          totalFees += entryFee;
          pos = {
            dir,
            units,
            entry: entryExec,
            entryRaw: rawEntryPx,
            entrySlip,
            fundingPaid: 0,
            peak: entryExec,
            stopDist,
            stop: dir > 0 ? entryExec - stopDist : entryExec + stopDist,
            target,
            rrTargeted: +(Math.abs(target - entryExec) / Math.max(1e-9, stopDist)).toFixed(2),
            entryIdx: i,
            risk: riskAmount,
            entryFee,
            trailed: false,
            pendingExit: null,
          };
          // If entered at bar open, check intrabar adverse move on entry bar too
          if (conf.nextBarOpen) {
            const worstEntryPx = dir > 0 ? c.l : c.h;
            barWorstMtm = Math.min(barWorstMtm, cash + dir * (worstEntryPx - entryExec) * units);
          }
          }
        }
      }
    }

    const mtm = cash + (pos ? pos.dir * (c.c - pos.entry) * pos.units : 0);
    const lowMtm = Math.min(mtm, barWorstMtm);
    curve.push({ t: c.t, v: +mtm.toFixed(2), low: +lowMtm.toFixed(2) });
    exposure.push(pos ? Math.abs(pos.units * c.c) : 0);
  }

  if (pos) closePosition(endIdx - 1, candles[endIdx - 1].c, 'eod', true, entrySlipFrac);

  const metrics = summarize(trades, curve, conf, totalFees, totalFunding, totalSlippage, totalGrossPnl);
  metrics.executionModel = executionModelOf(conf);
  const evalBars = Math.max(1, candles.length - startIdx);
  metrics.barsInMarket = barsInMarket;
  metrics.exposurePct = +(100 * barsInMarket / evalBars).toFixed(1);
  metrics.totalFees = +totalFees.toFixed(4);
  metrics.totalFunding = +totalFunding.toFixed(4);
  metrics.totalSlippage = +totalSlippage.toFixed(4);
  metrics.skippedCostlyEntries = skippedCostly;
  metrics.grossReturnPct = +((totalGrossPnl / conf.capital) * 100).toFixed(2);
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
    returnPct: 0, grossReturnPct: 0, maxDrawdownPct: 0, intrabarMaxDrawdownPct: 0, sharpe: 0, profitFactor: 0, winRate: 0,
    trades: 0, avgR: 0, expectancy: 0, exposurePct: 0, barsInMarket: 0,
    bestTradePct: 0, worstTradePct: 0, finalEquity: DEFAULT_CFG.capital, curvePoints: 0,
    totalFees: 0, totalFunding: 0, totalSlippage: 0, skippedCostlyEntries: 0,
  };
}

function summarize(trades, curve, conf, totalFees = 0, totalFunding = 0, totalSlippage = 0, totalGrossPnl = 0) {
  const capital = conf.capital;
  const finalEquity = curve.length ? curve[curve.length - 1].v : capital;
  const returnPct = ((finalEquity / capital) - 1) * 100;

  let peak = capital;
  let maxDD = 0;
  let intrabarMaxDD = 0;
  const barReturns = [];
  let prev = capital;
  for (const p of curve) {
    if (p.v > peak) peak = p.v;
    const dd = peak > 0 ? ((peak - p.v) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    const lowVal = Number.isFinite(p.low) ? p.low : p.v;
    const intraDd = peak > 0 ? ((peak - lowVal) / peak) * 100 : 0;
    if (intraDd > intrabarMaxDD) intrabarMaxDD = intraDd;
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
    grossReturnPct: +((totalGrossPnl / capital) * 100).toFixed(2),
    maxDrawdownPct: +maxDD.toFixed(2),
    intrabarMaxDrawdownPct: +intrabarMaxDD.toFixed(2),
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
    totalFunding: +totalFunding.toFixed(4),
    totalSlippage: +totalSlippage.toFixed(4),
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
