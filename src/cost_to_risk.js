// Live cost-to-risk visibility and pre-trade friction gate for paper orders.
//
// Estimates the round-trip cost of a proposed live paper order using the SAME
// per-venue cost model and the SAME slippage/funding assumptions the strict
// walk-forward measurement uses (src/backtest.js realistic mode, cfgForDesk),
// floored by the live book's actual fill slippage & taker fee when higher,
// then returns that cost as a fraction of the risked amount (1R).

import {
  resolveCostModel,
  commissionFor,
  spreadCostFor,
  slippageCostFor,
  impactCostFor,
  fundingCostFor,
  venueForSymbol,
} from './fee_schedule.js';

export const LIVE_COST_ESTIMATE_CFG = {
  realisticMode: true,
  nextBarOpen: true,
  gapStopFill: true,
  entrySlippageBps: 4,
  stopSlippageBps: 10,
  takerFee: 0.0004,
  makerFee: 0.00025,
  feeRate: 0.0004,
  spread: 0.001,
  impactFactor: 1.0,
  exchangeFee: 0,
};

/**
 * Estimate the expected round-trip cost of one live paper position.
 *
 * Accepts `units` (base-asset quantity) OR `notional` (USD notional = units * price)
 * OR derives `units = riskAmount / stopDist`.
 * When `liveSlipBps` or `liveTakerFee` are supplied by the executing paper book,
 * effective slippage/fee rates use `max(strictModel, liveBook)` so high-slippage
 * sleeves (e.g. 15 bps mirror fills + 10 bps paper fee) are never underestimated.
 */
export function estimateLiveCostToRisk({
  symbol,
  dir = 1,
  price,
  stopDist,
  riskAmount,
  notional,
  units,
  venue,
  liveSlipBps = null,
  liveTakerFee = null,
  cfg = LIVE_COST_ESTIMATE_CFG,
}) {
  const px = Number(price);
  if (!(px > 0)) return { cost: 0, costToRisk: null, costToRiskPct: null, detail: null };

  const dist = Math.abs(Number(stopDist)) || 0;
  const notionalUsd = Math.abs(Number(notional)) || 0;
  const explicitUnits = Math.abs(Number(units)) || 0;
  const risk = Number(riskAmount) > 0
    ? Number(riskAmount)
    : (dist > 0 && (explicitUnits > 0 || notionalUsd > 0)
        ? (explicitUnits > 0 ? explicitUnits : notionalUsd / px) * dist
        : 0);

  const qty = explicitUnits > 0
    ? explicitUnits
    : (notionalUsd > 0 ? notionalUsd / px : (risk > 0 && dist > 0 ? risk / dist : 0));

  if (!(qty > 0)) return { cost: 0, costToRisk: null, costToRiskPct: null, detail: null };

  const baseModel = resolveCostModel({ ...cfg, symbol, venue: venue || venueForSymbol(symbol) });
  const entrySlipBps = Math.max(
    Number(baseModel.takerSlippageBps) || 0,
    Number(cfg?.entrySlippageBps) || 0,
    Number(liveSlipBps) || 0,
  );
  const exitSlipBps = Math.max(
    Number(baseModel.takerSlippageBps) || 0,
    Number(cfg?.stopSlippageBps) || 0,
    Number(liveSlipBps) || 0,
  );
  const effTakerFee = baseModel.takerFee != null
    ? Math.max(Number(baseModel.takerFee) || 0, Number(liveTakerFee) || 0)
    : baseModel.takerFee;

  const entryModel = { ...baseModel, takerSlippageBps: entrySlipBps, ...(effTakerFee != null ? { takerFee: effTakerFee } : {}) };
  const exitModel = { ...baseModel, takerSlippageBps: exitSlipBps, ...(effTakerFee != null ? { takerFee: effTakerFee } : {}) };

  const entryComm = commissionFor(entryModel, { price: px, units: qty, isTaker: true });
  const entrySpread = spreadCostFor(entryModel, { price: px, units: qty });
  const entrySlipOnFill = slippageCostFor(entryModel, { price: px, units: qty, isTaker: true });
  const entryImpact = impactCostFor(entryModel, {
    units: qty, price: px,
    avgDailyNotional: entryModel.avgDailyNotional || 0,
    dailyVolatility: entryModel.dailyVolatility || 0.02,
  });

  const effStopDist = dist > 0 ? dist : px * 0.02;
  const stopPx = Math.max(px * 0.01, dir > 0 ? px - effStopDist : px + effStopDist);
  const exitComm = commissionFor(exitModel, { price: stopPx, units: qty, isTaker: true });
  const exitSpread = spreadCostFor(exitModel, { price: stopPx, units: qty });
  const exitSlip = slippageCostFor(exitModel, { price: stopPx, units: qty, isTaker: true });
  const exitImpact = impactCostFor(exitModel, {
    units: qty, price: stopPx,
    avgDailyNotional: exitModel.avgDailyNotional || 0,
    dailyVolatility: exitModel.dailyVolatility || 0.02,
  });

  const holdDays = effStopDist > 0 && px > 0 ? Math.max(0.5, effStopDist / (px * 0.02)) : 1;
  const funding = fundingCostFor(entryModel, { price: px, units: qty, days: holdDays, side: dir });

  const cost = entryComm + entrySpread + entrySlipOnFill + entryImpact
    + exitComm + exitSpread + exitSlip + exitImpact
    + funding;
  const costToRisk = risk > 0 ? cost / risk : null;
  const costToRiskPct = costToRisk != null ? costToRisk * 100 : null;
  return {
    cost: +cost.toFixed(6),
    costToRisk: costToRisk != null ? +costToRisk.toFixed(4) : null,
    costToRiskPct: costToRiskPct != null ? +costToRiskPct.toFixed(2) : null,
    detail: {
      units: +qty.toFixed(8),
      notionalUsd: +(qty * px).toFixed(4),
      entryComm: +entryComm.toFixed(6),
      entrySpread: +entrySpread.toFixed(6),
      entrySlip: +entrySlipOnFill.toFixed(6),
      entryImpact: +entryImpact.toFixed(6),
      exitComm: +exitComm.toFixed(6),
      exitSpread: +exitSpread.toFixed(6),
      exitSlip: +exitSlip.toFixed(6),
      exitImpact: +exitImpact.toFixed(6),
      funding: +funding.toFixed(6),
      holdDays: +holdDays.toFixed(2),
      stopPx: +stopPx.toFixed(6),
      venue: baseModel.id,
    },
  };
}

export function costToRiskFlag(costToRiskPct, thresholdPct = 25) {
  if (costToRiskPct == null) return { level: 'unknown', note: 'cost estimate unavailable' };
  if (costToRiskPct <= thresholdPct) return { level: 'ok', note: `${costToRiskPct.toFixed(2)}% of 1R` };
  return { level: 'high', note: `${costToRiskPct.toFixed(2)}% of 1R exceeds ${thresholdPct}%` };
}
