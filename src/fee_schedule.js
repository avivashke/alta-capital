// Per-venue execution cost schedule.
//
// The old engine charged market impact with a hard-coded 1,000,000 units of
// daily volume and a 2% daily volatility. On a $25k–$100k account that makes the
// impact term zero, so every "net" number was optimistic by construction. This
// module charges what each venue really charges:
//
//   · equity (IBKR / Alpaca) — commission per share with a per-order minimum,
//     half the spread per side, taker slippage, no funding.
//   · crypto perpetual (Bybit / Binance) — maker/taker fee per notional, spread,
//     slippage, funding every 8 hours (three times a day).
//   · MT5 (FTMO / The5ers / Lucid / Topstep) — spread in pips, commission per
//     lot, swap per day with a triple charge on Wednesday, contract size and lot
//     step.
//
// All functions are pure so a backtest, a live scan and a unit test agree.

export const VENUE_IDS = Object.freeze({ EQUITY: 'equity', CRYPTO: 'crypto', MT5: 'mt5' });

export const VENUE_SCHEDULES = Object.freeze({
  equity: {
    id: 'equity',
    label: 'Equities / ETF (IBKR · Alpaca)',
    commissionPerShare: 0.005,
    minCommissionPerOrder: 1.0,
    spreadBps: 4,
    takerSlippageBps: 4,
    makerSlippageBps: 0,
    fundingPerDayPct: 0,
    fundingIntervalHours: 24,
    contractSize: 1,
    lotStep: 1,
    minLot: 1,
    tripleSwapWeekday: null,
  },
  crypto: {
    id: 'crypto',
    label: 'Crypto perpetual (Bybit · Binance)',
    takerFee: 0.00055,
    makerFee: 0.0002,
    spreadBps: 2,
    takerSlippageBps: 5,
    makerSlippageBps: 0,
    fundingPer8hPct: 0.01,
    fundingIntervalHours: 8,
    contractSize: 1,
    lotStep: 0.000001,
    minLot: 0.000001,
    tripleSwapWeekday: null,
  },
  mt5: {
    id: 'mt5',
    label: 'MT5 prop firm (FTMO · The5ers · Lucid · Topstep)',
    pipSize: 0.0001,
    spreadPips: 1.2,
    commissionPerLot: 3.5,
    swapLongPerDayPct: -0.0025,
    swapShortPerDayPct: -0.001,
    fundingIntervalHours: 24,
    contractSize: 100000,
    lotStep: 0.01,
    minLot: 0.01,
    tripleSwapWeekday: 3, // Wednesday carries three days of swap
  },
});

const BARE_CRYPTO_RE = /^(BTC|ETH|SOL|BNB|XRP|DOGE|ADA|AVAX|NEAR|LINK|ZEC|DOT|LTC|SHIB|PEPE|SUI|TON|APT|ARB|OP|BCH|TRX|UNI|ATOM|ETC|FIL|INJ|TIA|SEI|WIF|BONK)$/i;

export function venueForSymbol(symbol) {
  const s = String(symbol || '').trim();
  if (/(USDT|USDC|USDTPERP|PERP|-SWAP)$/i.test(s) || BARE_CRYPTO_RE.test(s)) return VENUE_IDS.CRYPTO;
  return VENUE_IDS.EQUITY;
}

/** Resolve the schedule for a cfg, with per-run numeric overrides. */
export function resolveCostModel(cfg = {}) {
  const requested = String(cfg.venue || cfg.venueHint || '').toLowerCase();
  const venueId = VENUE_SCHEDULES[requested]
    ? requested
    : (cfg.riskProfile === 'prop-firm' ? VENUE_IDS.MT5 : venueForSymbol(cfg.symbol));
  const base = VENUE_SCHEDULES[venueId];
  const model = { ...base };
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const over = {
    commissionPerShare: num(cfg.commissionPerShare),
    minCommissionPerOrder: num(cfg.minCommissionPerOrder),
    takerFee: num(cfg.takerFee),
    makerFee: num(cfg.makerFee),
    spreadBps: cfg.spread !== undefined ? num(cfg.spread) * 10000 : num(cfg.spreadBps),
    takerSlippageBps: num(cfg.takerSlippageBps) ?? num(cfg.entrySlippageBps),
    makerSlippageBps: num(cfg.makerSlippageBps),
    commissionPerLot: num(cfg.commissionPerLot),
    contractSize: num(cfg.contractSize),
    lotStep: num(cfg.lotStep),
    minLot: num(cfg.minLot),
  };
  for (const [key, value] of Object.entries(over)) {
    if (value != null) model[key] = value;
  }
  if (num(cfg.spreadPips) != null) model.spreadPips = num(cfg.spreadPips);
  // Explicit daily funding wins over the venue default (tests and stress runs).
  const dailyFunding = num(cfg.fundingRatePerDay);
  if (dailyFunding != null) {
    model.dailyFundingRateOverride = dailyFunding;
  }
  return model;
}

function minCommission(model) {
  return Number(model.minCommissionPerOrder) > 0 ? Number(model.minCommissionPerOrder) : 0;
}

/** Commission and fees for one side of a trade, in account currency. */
export function commissionFor(model, { price, units, isTaker = true } = {}) {
  const qty = Math.abs(Number(units) || 0);
  if (!(qty > 0) || !(price > 0)) return 0;
  const notional = qty * price;
  if (model.commissionPerShare != null) {
    return Math.max(minCommission(model), qty * Number(model.commissionPerShare));
  }
  if (model.commissionPerLot != null) {
    const lots = Math.max(Number(model.minLot) || 0, qty / (Number(model.contractSize) || 1));
    return lots * Number(model.commissionPerLot);
  }
  const rate = isTaker ? Number(model.takerFee) : Number(model.makerFee);
  return notional * (Number.isFinite(rate) ? rate : 0);
}

/** Half the quoted spread, charged on each side of the round trip. */
export function spreadCostFor(model, { price, units } = {}) {
  const qty = Math.abs(Number(units) || 0);
  if (!(qty > 0) || !(price > 0)) return 0;
  if (model.spreadPips != null && model.pipSize != null) {
    return qty * Number(model.spreadPips) * Number(model.pipSize);
  }
  const bps = Number(model.spreadBps) || 0;
  return qty * price * (bps / 10000) * 0.5;
}

/** Slippage on the fill: taker pays, a resting maker order does not. */
export function slippageCostFor(model, { price, units, isTaker = true } = {}) {
  const qty = Math.abs(Number(units) || 0);
  if (!(qty > 0) || !(price > 0)) return 0;
  const bps = isTaker
    ? (Number(model.takerSlippageBps) || 0)
    : (Number(model.makerSlippageBps) || 0);
  return qty * price * (bps / 10000);
}

/**
 * Square-root market impact from the real traded notional against the asset's
 * real dollar volume. A thin book costs more; a deep book costs almost nothing,
 * which is the only honest way to model it.
 */
export function impactCostFor(model, { units, price, avgDailyNotional, dailyVolatility = 0.02 } = {}) {
  const notional = Math.abs(Number(units) || 0) * Math.max(0, Number(price) || 0);
  const adv = Number(avgDailyNotional) || 0;
  if (!(notional > 0) || !(adv > 0)) return 0;
  const participation = notional / adv;
  const volatility = Math.max(0.002, Number(dailyVolatility) || 0.02);
  const coefficient = Number(model.impactCoefficient) > 0 ? Number(model.impactCoefficient) : 0.1;
  return notional * coefficient * volatility * Math.sqrt(participation);
}

/**
 * Funding / swap for an open position across `days`. Crypto pays three times a
 * day; MT5 pays swap per day and charges three days on Wednesday.
 */
export function fundingCostFor(model, { price, units, days = 1, side = 1, weekday = null } = {}) {
  const notional = Math.abs(Number(units) || 0) * Math.max(0, Number(price) || 0);
  if (!(notional > 0) || !(days > 0)) return 0;
  if (model.dailyFundingRateOverride != null) {
    return notional * Math.abs(Number(model.dailyFundingRateOverride)) * days;
  }
  if (model.fundingPer8hPct != null) {
    const periods = (24 / Number(model.fundingIntervalHours || 8)) * days;
    return notional * Math.abs(Number(model.fundingPer8hPct)) / 100 * periods;
  }
  if (model.swapLongPerDayPct != null || model.swapShortPerDayPct != null) {
    const rate = side > 0 ? Number(model.swapLongPerDayPct) : Number(model.swapShortPerDayPct);
    let chargedDays = days;
    if (model.tripleSwapWeekday != null && weekday != null && weekday === Number(model.tripleSwapWeekday)) {
      chargedDays += 2;
    }
    return notional * Math.abs(Number(rate) || 0) / 100 * chargedDays;
  }
  return 0;
}

/**
 * Round a unit size down to the venue's lot step, never below the minimum.
 * MT5 trades in lots of a contract (100,000 units), so its step and minimum are
 * scaled by the contract size; crypto and equity use the step as units.
 */
export function roundUnitsToLot(model, units) {
  const qty = Math.abs(Number(units) || 0);
  const contract = Number(model.contractSize) > 0 ? Number(model.contractSize) : 1;
  const step = (Number(model.lotStep) > 0 ? Number(model.lotStep) : 1) * contract;
  const min = (Number(model.minLot) > 0 ? Number(model.minLot) : 1) * contract;
  if (!(qty >= min)) return 0;
  const stepped = Math.floor(qty / step) * step;
  const decimals = Math.max(0, Math.min(8, Math.ceil(-Math.log10(step)) + 1));
  return +Math.max(min, stepped).toFixed(decimals);
}

/** Full round-trip cost in account currency for one position. */
export function roundTripCostFor(model, {
  entryPrice, exitPrice, units, avgDailyNotional, dailyVolatility, isTargetMaker = true,
} = {}) {
  const qty = Math.abs(Number(units) || 0);
  if (!(qty > 0)) return { total: 0, commission: 0, spread: 0, slippage: 0, impact: 0 };
  const entryCommission = commissionFor(model, { price: entryPrice, units: qty, isTaker: true });
  const exitCommission = commissionFor(model, { price: exitPrice, units: qty, isTaker: !isTargetMaker });
  const spread = spreadCostFor(model, { price: entryPrice, units: qty })
    + spreadCostFor(model, { price: exitPrice, units: qty });
  const slippage = slippageCostFor(model, { price: entryPrice, units: qty, isTaker: true })
    + slippageCostFor(model, { price: exitPrice, units: qty, isTaker: !isTargetMaker });
  const impact = impactCostFor(model, { units: qty, price: entryPrice, avgDailyNotional, dailyVolatility })
    + impactCostFor(model, { units: qty, price: exitPrice, avgDailyNotional, dailyVolatility });
  return {
    total: +(entryCommission + exitCommission + spread + slippage + impact).toFixed(6),
    commission: +(entryCommission + exitCommission).toFixed(6),
    spread: +spread.toFixed(6),
    slippage: +slippage.toFixed(6),
    impact: +impact.toFixed(6),
  };
}

/** Cost of one trade in R units, which is the number the expectancy must beat. */
export function roundTripCostInR(cost, { riskAmount } = {}) {
  const risk = Number(riskAmount) || 0;
  if (!(risk > 0)) return null;
  return +(Number(cost?.total || 0) / risk).toFixed(3);
}
