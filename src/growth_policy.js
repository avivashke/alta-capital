// Growth policy: size with a capped Kelly fraction, cap the book's dollar heat,
// and stop trading when the live expectancy no longer pays the round trip.
//
// The book used to grow by adding more indicator families. Measurement does not
// support that: the families that survive costs are already in. What measurement
// does support is a small, capped slice of Kelly on the proven daily trend, a
// dollar heat ceiling for the whole book, and a stop rule tied to live
// expectancy versus the cost of one round trip.

export const GROWTH_DEFAULTS = Object.freeze({
  kellyMultiplier: 0.25,   // quarter Kelly
  maxRiskPct: 2.0,         // never risk more than 2% of equity on one trade
  minRiskPct: 0.25,
  maxPortfolioHeatPct: 3.5,
  minLiveTradesForHalt: 10,
  expectancyFloorInR: 0,
});

/**
 * Full Kelly for a binary payoff: f* = W − (1 − W) / R.
 * Returns the raw fraction (can be negative when there is no edge).
 */
export function kellyFraction({ winRate, payoffRatio } = {}) {
  const w = Number(winRate);
  const r = Number(payoffRatio);
  if (!(w > 0 && w < 1) || !(r > 0)) return 0;
  return w - (1 - w) / r;
}

/**
 * Capped Kelly in percent of equity per trade. Negative or missing edge gives
 * the floor, never a strategic "size up to recover".
 */
export function cappedKellyRiskPct({ winRate, payoffRatio, multiplier = GROWTH_DEFAULTS.kellyMultiplier, maxPct = GROWTH_DEFAULTS.maxRiskPct, minPct = GROWTH_DEFAULTS.minRiskPct } = {}) {
  const full = kellyFraction({ winRate, payoffRatio });
  const scaled = full * Number(multiplier);
  const pct = Math.max(0, scaled) * 100;
  return +Math.max(Number(minPct) || 0, Math.min(Number(maxPct) || 0, pct)).toFixed(2);
}

/**
 * Dollar heat cap for the whole book. `openLegs` is [{ riskPct, symbol }].
 * Returns the capacity left and which legs fit, in order.
 */
export function dollarHeatCap({ equity, openLegs = [], maxHeatPct = GROWTH_DEFAULTS.maxPortfolioHeatPct } = {}) {
  const cap = Math.max(0, Number(equity) || 0) * (Number(maxHeatPct) || 0) / 100;
  let used = 0;
  const accepted = [];
  const rejected = [];
  for (const leg of openLegs) {
    const risk = Math.max(0, Number(equity) || 0) * (Number(leg.riskPct) || 0) / 100;
    if (used + risk <= cap + 1e-9) {
      used += risk;
      accepted.push(leg);
    } else {
      rejected.push({ ...leg, reason: `חריגת תקרת חום דולרית (${maxHeatPct}% = $${cap.toFixed(0)})` });
    }
  }
  return {
    capUsd: +cap.toFixed(2),
    usedUsd: +used.toFixed(2),
    remainingUsd: +Math.max(0, cap - used).toFixed(2),
    usedPct: equity > 0 ? +((used / equity) * 100).toFixed(2) : 0,
    accepted,
    rejected,
    ok: rejected.length === 0,
  };
}

/** Mean R of the live trade log — the only expectancy that is not backtested. */
export function liveExpectancyR(trades = []) {
  const list = (trades || []).filter((t) => Number.isFinite(Number(t.rMultiple)));
  if (list.length) {
    return +(list.reduce((s, t) => s + Number(t.rMultiple), 0) / list.length).toFixed(3);
  }
  // Live paper trades store percent, not R. Convert with the desk's own risk.
  const pct = (trades || []).filter((t) => Number.isFinite(Number(t.pct)));
  if (!pct.length) return null;
  return +(pct.reduce((s, t) => s + Number(t.pct), 0) / pct.length / 100).toFixed(3);
}

/**
 * Stop rule: when the live expectancy per trade is below the round-trip cost per
 * trade, the desk is paying the market to trade. It must stop, not "wait for the
 * next signal".
 */
export function shouldHaltOnExpectancy({
  liveExpectancy, roundTripCostR, liveTrades = 0,
  minTrades = GROWTH_DEFAULTS.minLiveTradesForHalt, floor = GROWTH_DEFAULTS.expectancyFloorInR,
} = {}) {
  const exp = Number(liveExpectancy);
  const cost = Number(roundTripCostR);
  if (!(liveTrades >= minTrades) || !Number.isFinite(exp) || !Number.isFinite(cost)) {
    return { halt: false, reason: 'מדגם חי קטן מדי — אין הכרעה' };
  }
  if (exp < cost + Number(floor || 0)) {
    return {
      halt: true,
      reason: `תוחלת חיה ${exp.toFixed(3)} נמוכה מעלות סיבוב ${cost.toFixed(3)} — עוצרים את הדסק`,
      expectancy: exp,
      roundTripCostR: cost,
    };
  }
  return { halt: false, reason: 'התוחלת החיה משלמת את עלות הסיבוב', expectancy: exp, roundTripCostR: cost };
}
