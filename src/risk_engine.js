// Central pre-trade risk engine for the paper book (stage 3).
// Every new paper position must pass through evaluateTradeRisk():
//   1. kill switch / emergency stop
//   2. portfolio drawdown stop
//   3. daily loss limit
//   4. exposure caps (gross book, single symbol, open positions)
//   5. risk-based position sizing (risk % of equity / stop distance)
// plus the fixed rule for consistent losers (applyConsistentLoserRule).
import { positionSymbol } from './paper_portfolio.js';

export const RISK_ENGINE = {
  maxGrossExposurePct: 60,   // sum of |notional| across open positions / equity
  maxSymbolExposurePct: 25,  // one symbol / equity
  maxOpenPositions: 12,
  maxDailyLossPct: 2,        // new entries blocked for the rest of the UTC day
  maxPortfolioDdPct: 20,     // drawdown stop from peak equity
  riskPerTradePct: 1.0,      // default per-trade risk when desk/settings give none
  maxRiskPerTradePct: 1.5,   // hard cap for any desk override
  minRiskPerTradePct: 0.25,
  loserRule: {
    minTrades: 6,       // need this many closed live trades to judge
    minWinRate: 0.45,   // below this after minTrades with negative total -> shrink
    pausePnlPct: -3,    // desk live equity drop (%) that forces a pause
    pauseTrades: 8,
    pauseWinRate: 0.35,
    shrinkFactor: 0.5,  // halve risk on a consistent loser
    minRiskPct: 0.25,
    recheckMs: 24 * 60 * 60 * 1000, // after a shrink, wait for fresh trades before shrinking again
    timeReviewDays: 14,      // live desk with too few closes is paused for review after this many days
    timeReviewMinTrades: 6,  // fewer closed live trades than this counts as "too few"
    timeReviewBookDdPct: 3,  // desk book drawdown (%) that forces a pause/review
  },
};

function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function snapshotPositions(pf, livePrices = {}) {
  const out = [];
  const positions = pf?.positions || {};
  for (const [key, pos] of Object.entries(positions)) {
    if (!pos || !(Math.abs(Number(pos.quantity)) > 0)) continue;
    const symbol = positionSymbol(key, pos);
    const px = Number(livePrices[symbol]) > 0
      ? Number(livePrices[symbol])
      : Number(pos.averageEntryPrice) || 0;
    out.push({ key, symbol, dir: Number(pos.dir) || (pos.quantity > 0 ? 1 : -1), qty: Math.abs(Number(pos.quantity)), price: px, notional: Math.abs(Number(pos.quantity)) * px });
  }
  return out;
}

/** Book equity, peak and drawdown (pure, caller may also pass book stats). */
export function bookRiskState(pf, livePrices = {}) {
  const initial = Number(pf?.initialBalance) || 0;
  const equity = typeof pf?.getEquity === 'function' ? Number(pf.getEquity(livePrices)) : initial;
  const hist = Array.isArray(pf?.equityHistory) ? pf.equityHistory : [];
  const peak = Math.max(initial, equity, ...hist.map((h) => Number(h.equity) || 0));
  const ddPct = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
  return { equity, peak, ddPct };
}

/**
 * Evaluate one proposed entry against the central risk limits and size it.
 * Pure with respect to pf/state (may stamp state.risk.day/dayStartEquity).
 */
export function evaluateTradeRisk({
  state, pf, symbol, dir = 1, price, stopDist, riskPerTrade, livePrices = {}, now = Date.now(),
}) {
  const limit = RISK_ENGINE;
  const base = {
    allow: false, code: null, reason: null, quantity: 0, riskAmount: 0, riskPct: 0,
    equity: 0, exposurePct: 0, symbolExposurePct: 0, dailyPnlPct: 0, drawdownPct: 0, openPositions: 0,
  };
  const px = Number(price);
  const dist = Math.abs(Number(stopDist));
  if (!(px > 0) || !(dist > 0)) return { ...base, code: 'bad_price', reason: 'מחיר או מרחק סטופ לא תקינים' };

  const { equity, peak, ddPct } = bookRiskState(pf, livePrices);
  if (!(equity > 0)) return { ...base, code: 'no_equity', reason: 'אין הון זמין' };

  // Daily loss baseline: stamped once per UTC day.
  state.risk = state.risk && typeof state.risk === 'object' ? state.risk : {};
  const day = utcDay(now);
  if (state.risk.day !== day) {
    state.risk.day = day;
    state.risk.dayStartEquity = +equity.toFixed(2);
    state.risk.dayStartAt = now;
  }
  const dayStart = Number(state.risk.dayStartEquity) || equity;
  const dailyPnlPct = dayStart > 0 ? ((equity - dayStart) / dayStart) * 100 : 0;
  state.risk.lastEquity = +equity.toFixed(2);
  state.risk.lastDailyPnlPct = +dailyPnlPct.toFixed(2);

  const positions = snapshotPositions(pf, livePrices);
  const gross = positions.reduce((s, p) => s + p.notional, 0);
  const symNotional = positions.filter((p) => p.symbol === symbol).reduce((s, p) => s + p.notional, 0);
  const exposurePct = (gross / equity) * 100;
  const symbolExposurePct = (symNotional / equity) * 100;

  const riskPctRaw = Number(riskPerTrade) > 0 ? Number(riskPerTrade) * 100 : limit.riskPerTradePct;
  const riskPct = clamp(riskPctRaw, limit.minRiskPerTradePct, limit.maxRiskPerTradePct);
  const riskAmount = equity * (riskPct / 100);
  let quantity = riskAmount / dist;
  let code = null;
  let reason = null;

  const kill = state.brokerRouter?.killSwitch;
  const emergency = state.settings?.emergencyStop;
  if (kill?.active) {
    code = 'kill_switch';
    reason = `מתג חירום פעיל (${kill.reason || 'Kill-Switch'})`;
  } else if (emergency) {
    code = 'emergency_stop';
    reason = `בלם חירום על התיק (${Number(emergency.drawdownPct || 0).toFixed(1)}% ירידה מהשיא)`;
  } else if (ddPct >= limit.maxPortfolioDdPct) {
    code = 'drawdown_stop';
    reason = `drawdown ${ddPct.toFixed(1)}% ≥ ${limit.maxPortfolioDdPct}%`;
  } else if (dailyPnlPct <= -limit.maxDailyLossPct) {
    code = 'daily_loss';
    reason = `הפסד יומי ${dailyPnlPct.toFixed(2)}% ≤ -${limit.maxDailyLossPct}% — אין כניסות חדשות היום`;
  } else if (positions.length >= limit.maxOpenPositions) {
    code = 'max_positions';
    reason = `${positions.length} פוזיציות פתוחות ≥ ${limit.maxOpenPositions}`;
  } else if (symbolExposurePct >= limit.maxSymbolExposurePct) {
    code = 'symbol_exposure';
    reason = `חשיפה ל-${symbol} ${symbolExposurePct.toFixed(1)}% ≥ ${limit.maxSymbolExposurePct}%`;
  } else if (exposurePct >= limit.maxGrossExposurePct) {
    code = 'gross_exposure';
    reason = `חשיפה כוללת ${exposurePct.toFixed(1)}% ≥ ${limit.maxGrossExposurePct}%`;
  }

  if (!code) {
    // Fit the risk-sized order inside exposure room and a cash cap.
    const roomSym = Math.max(0, (equity * limit.maxSymbolExposurePct / 100) - symNotional);
    const roomGross = Math.max(0, (equity * limit.maxGrossExposurePct / 100) - gross);
    const cashCap = (Number(pf?.cash) || 0) * 0.25;
    const maxNotional = Math.max(0, Math.min(roomSym, roomGross, cashCap > 0 ? cashCap : roomGross));
    const capQty = maxNotional / px;
    if (!(capQty > 0)) {
      code = 'no_room';
      reason = 'אין מספיק מרווח חשיפה או מזומן לכניסה';
    } else {
      quantity = Math.min(quantity, capQty);
      if (!(quantity > 0)) { code = 'zero_size'; reason = 'גודל פוזיציה אפס'; }
    }
  }

  return {
    allow: !code,
    code,
    reason,
    quantity: code ? 0 : +quantity.toFixed(8),
    riskAmount: +riskAmount.toFixed(2),
    riskPct: +riskPct.toFixed(2),
    equity: +equity.toFixed(2),
    peak: +peak.toFixed(2),
    exposurePct: +exposurePct.toFixed(2),
    symbolExposurePct: +symbolExposurePct.toFixed(2),
    dailyPnlPct: +dailyPnlPct.toFixed(2),
    drawdownPct: +ddPct.toFixed(2),
    openPositions: positions.length,
  };
}

/**
 * Time-based review rule for live desks (2026-12-22, Aviv approved ETH proposal 2):
 * pause a live desk for review when its book drawdown is at/above 3%, or when it has
 * been live at least 14 days with fewer than 6 closed live trades.
 * Returns { action: 'keep' | 'pause', code?, reason }.
 */
export function applyTimeReviewRule(desk, book = null, now = Date.now()) {
  const R = RISK_ENGINE.loserRule;
  const stats = book?.stats || {};
  const initial = Number(book?.initialBalance) || 0;
  const equity = Number(stats.equity);
  const peak = Number(stats.peak) || initial;
  let bookDd = Number(stats.ddPct);
  if (!Number.isFinite(bookDd)) bookDd = (peak > 0 && Number.isFinite(equity)) ? ((peak - equity) / peak) * 100 : 0;
  if (bookDd >= R.timeReviewBookDdPct) {
    return {
      action: 'pause',
      code: 'book_dd_review',
      reason: `book drawdown ${bookDd.toFixed(2)}% ≥ ${R.timeReviewBookDdPct}% — pause for review`,
    };
  }
  const closed = (desk?.liveTrades || []).filter((t) => Number.isFinite(Number(t?.pct))).length;
  const since = Number(desk?.liveSince) || 0;
  const days = since > 0 ? (now - since) / 86400000 : 0;
  if (since > 0 && days >= R.timeReviewDays && closed < R.timeReviewMinTrades) {
    return {
      action: 'pause',
      code: 'time_review',
      reason: `live ${days.toFixed(1)} days with ${closed} closed trades (< ${R.timeReviewMinTrades}) — pause for review`,
    };
  }
  return { action: 'keep', code: null, reason: null };
}

/**
 * Fixed rule for consistent losers, based on a desk's closed live trades.
 * Returns { action: 'keep' | 'shrink' | 'pause', reason, riskPerTrade? }.
 */
export function applyConsistentLoserRule(desk, now = Date.now()) {
  const R = RISK_ENGINE.loserRule;
  const trades = (desk?.liveTrades || []).filter((t) => Number.isFinite(Number(t?.pct)));
  const n = trades.length;
  if (n < R.minTrades) return { action: 'keep', reason: null };
  const sumPct = trades.reduce((s, t) => s + Number(t.pct), 0);
  if (!(sumPct < 0)) return { action: 'keep', reason: null };
  const winRate = trades.filter((t) => Number(t.pct) > 0).length / n;
  const livePnl = Number(desk.livePnl) || sumPct;
  if (livePnl <= R.pausePnlPct || (n >= R.pauseTrades && winRate < R.pauseWinRate)) {
    return {
      action: 'pause',
      reason: `${n} עסקאות חיות: ${sumPct.toFixed(1)}% מצטבר, ${(winRate * 100).toFixed(0)}% הצלחה — כלל הפסד עקבי`,
    };
  }
  if (winRate < R.minWinRate) {
    const cur = clamp((Number(desk.riskPerTrade) || RISK_ENGINE.riskPerTradePct / 100) * 100, RISK_ENGINE.minRiskPerTradePct, RISK_ENGINE.maxRiskPerTradePct);
    const sinceLastShrink = now - (Number(desk.riskShrunkAt) || 0);
    if (cur > R.minRiskPct) {
      if (desk.riskShrunkAt && sinceLastShrink < R.recheckMs) return { action: 'keep', reason: null };
      const next = Math.max(R.minRiskPct, cur * R.shrinkFactor);
      return {
        action: 'shrink',
        riskPerTrade: next / 100,
        reason: `${n} עסקאות חיות: ${sumPct.toFixed(1)}% מצטבר, ${(winRate * 100).toFixed(0)}% הצלחה — סיכון הוקטן ל-${next.toFixed(2)}%`,
      };
    }
    // Already at the risk floor: only pause if the shrink had time to prove itself.
    const sinceShrink = now - (Number(desk.riskShrunkAt) || 0);
    if (desk.riskShrunkAt && sinceShrink < R.recheckMs) return { action: 'keep', reason: null };
    return {
      action: 'pause',
      reason: `${n} עסקאות חיות: ${sumPct.toFixed(1)}% מצטבר, ${(winRate * 100).toFixed(0)}% הצלחה — כבר ברצפת הסיכון`,
    };
  }
  return { action: 'keep', reason: null };
}
