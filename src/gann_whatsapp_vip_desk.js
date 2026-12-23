// Paper-only shadow desk: gann_whatsapp_vip.
// Follows WhatsApp VIP signal candidates under the pre-registered rules
// (reports/gann-whatsapp-vip-preregistration-2026-12-23.md). Paper only: no live orders.
import { estimateLiveCostToRisk } from './cost_to_risk.js';
import { resolveCostModel, roundTripCostFor, fundingCostFor } from './fee_schedule.js';

export const DESK_ID = 'gann_whatsapp_vip';
export const START_BOOK = 10_000;
export const RISK_PER_TRADE = 100; // 1% of the starting $10,000 book
export const COST_BLOCK_PCT = 25; // same block line as costToRiskFlag
export const MIN_TRADES = 30;
export const MIN_T = 1.70;
export const TIME_STOP_MS = 10 * 24 * 60 * 60 * 1000;
export const ENTRY_WINDOW_MS = 2 * 60 * 60 * 1000;
export const DESK_SYMBOLS = Object.freeze(['BTCUSDT', 'ETHUSDT']);

export function emptyLedger(now = Date.now()) {
  return {
    deskId: DESK_ID,
    paperOnly: true,
    startBook: START_BOOK,
    riskPerTrade: RISK_PER_TRADE,
    createdAt: new Date(now).toISOString(),
    processed: {},
    trades: [],
    skipped: [],
  };
}

function erfc(x) {
  // Abramowitz and Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const r = y * Math.exp(-x * x);
  return x >= 0 ? r : 2 - r;
}

export function normalCdf(x) {
  // erf(z) = 1 - erfc(z)
  return 0.5 * (1 + (1 - erfc(x / Math.SQRT2)));
}

export function tStatistic(values) {
  const xs = (values || []).filter((v) => Number.isFinite(v));
  const n = xs.length;
  if (n < 2) return { n, mean: n ? xs[0] : 0, sd: 0, t: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  const t = sd > 0 ? mean / (sd / Math.sqrt(n)) : (mean > 0 ? Infinity : 0);
  return { n, mean, sd, t };
}

// Pre-registered verdict. One desk series here, so BH q equals p.
export function deskVerdict(trades = []) {
  const rets = trades.map((t) => Number(t.rMultiple)).filter((v) => Number.isFinite(v));
  const st = tStatistic(rets);
  const net = trades.reduce((a, t) => a + (Number(t.netPnl) || 0), 0);
  const p = Number.isFinite(st.t) ? 1 - normalCdf(st.t) : (st.t === Infinity ? 0 : 1);
  const passed = st.n >= MIN_TRADES && net > 0 && st.t >= MIN_T && p <= 0.05;
  return {
    deskId: DESK_ID,
    closedTrades: st.n,
    netPnl: +net.toFixed(2),
    meanR: +st.mean.toFixed(4),
    tStat: Number.isFinite(st.t) ? +st.t.toFixed(4) : st.t,
    pValue: +p.toFixed(4),
    qValue: +p.toFixed(4),
    minTrades: MIN_TRADES,
    minT: MIN_T,
    passed,
    verdict: passed ? 'proven' : 'not_proven',
    note: passed
      ? 'Meets the pre-registered rule. Paper only.'
      : 'Not proven. The desk is not called profitable.',
  };
}

function indexBarsBySymbol(bars = []) {
  const map = {};
  for (const b of bars) {
    if (!DESK_SYMBOLS.includes(b.symbol)) continue;
    if (!map[b.symbol]) map[b.symbol] = [];
    map[b.symbol].push({ ...b, ts: Number(b.ts) });
  }
  for (const sym of Object.keys(map)) map[sym].sort((a, b) => a.ts - b.ts);
  return map;
}

// Run the desk over stored candidates. Pure: caller passes candidates, bars, feed state and the ledger.
export function processCandidates({ candidates = [], feedState = {}, bars = [], ledger = null, now = Date.now() } = {}) {
  const out = ledger && typeof ledger === 'object' ? structuredClone(ledger) : emptyLedger(now);
  out.processed = out.processed || {};
  out.trades = out.trades || [];
  out.skipped = out.skipped || [];

  const liveSince = feedState.feedLiveSince ? Date.parse(feedState.feedLiveSince) : null;
  const barsBySymbol = indexBarsBySymbol(bars);
  const actions = [];

  const skip = (c, reason, extra = {}) => {
    const row = { dedupKey: c.dedupKey, symbol: c.symbol, reason, at: new Date(now).toISOString(), ...extra };
    out.skipped.push(row);
    actions.push(row);
  };

  for (const c of candidates) {
    if (out.processed[c.dedupKey]) continue;
    if (c.status !== 'candidate') {
      skip(c, c.status === 'not_tradable' ? 'not_tradable' : 'incomplete', { detail: c.reason || c.status });
      out.processed[c.dedupKey] = { status: 'skipped', reason: c.status };
      continue;
    }
    if (!DESK_SYMBOLS.includes(c.symbol)) {
      skip(c, 'not_tradable', { detail: 'symbol not BTC/ETH' });
      out.processed[c.dedupKey] = { status: 'skipped', reason: 'not_tradable' };
      continue;
    }
    if (!liveSince) {
      skip(c, 'feed_not_live', { detail: 'no live period recorded yet' });
      continue; // not marked processed: it may become eligible after a real reconnect
    }
    const msgMs = Number(c.msgTimeMs);
    if (!Number.isFinite(msgMs) || msgMs < liveSince || Number(c.capturedAt || 0) < liveSince) {
      skip(c, 'before_feed_live', { detail: 'message is older than the live period' });
      out.processed[c.dedupKey] = { status: 'skipped', reason: 'before_feed_live' };
      continue;
    }

    const series = barsBySymbol[c.symbol] || [];
    const entryIdx = series.findIndex((b) => b.ts >= Number(c.capturedAt));
    if (entryIdx < 0 || series[entryIdx].ts - Number(c.capturedAt) > ENTRY_WINDOW_MS) {
      skip(c, 'no_fresh_price', { detail: 'no 1h bar within 2h after capture' });
      continue; // retry later if bars arrive
    }
    const entryBar = series[entryIdx];
    const entryPrice = Number(entryBar.open);
    const dir = c.direction === 'long' ? 1 : -1;
    const stop = Number(c.stop);
    const target = Number((c.targets || [])[0]);
    if (!(entryPrice > 0) || !(stop > 0) || !(target > 0)) {
      skip(c, 'invalid_levels', { detail: 'entry, stop or target missing' });
      out.processed[c.dedupKey] = { status: 'skipped', reason: 'invalid_levels' };
      continue;
    }
    const badSide = dir > 0 ? (stop >= entryPrice || target <= entryPrice) : (stop <= entryPrice || target >= entryPrice);
    if (badSide) {
      skip(c, 'invalid_levels', { detail: 'stop or target on wrong side of entry' });
      out.processed[c.dedupKey] = { status: 'skipped', reason: 'invalid_levels' };
      continue;
    }
    const stopDist = Math.abs(entryPrice - stop);
    const risk = RISK_PER_TRADE;

    // Cost-to-risk gate: existing gate, unchanged.
    const cr = estimateLiveCostToRisk({ symbol: c.symbol, dir, price: entryPrice, stopDist, riskAmount: risk });
    if (cr.costToRiskPct == null || cr.costToRiskPct > COST_BLOCK_PCT) {
      skip(c, 'blocked_cost_to_risk', { detail: `cost is ${cr.costToRiskPct}% of 1R` });
      out.processed[c.dedupKey] = { status: 'skipped', reason: 'blocked_cost_to_risk', costToRiskPct: cr.costToRiskPct };
      continue;
    }

    const units = Math.floor((risk / stopDist) * 1e6) / 1e6; // lotStep 0.000001
    if (!(units > 0)) {
      skip(c, 'invalid_levels', { detail: 'units round to zero' });
      out.processed[c.dedupKey] = { status: 'skipped', reason: 'invalid_levels' };
      continue;
    }

    // Walk bars from entry forward. Worst case first: stop before target in the same bar.
    const entryTs = Number(entryBar.ts);
    let exit = null;
    for (let j = entryIdx; j < series.length; j++) {
      const b = series[j];
      const open = Number(b.open);
      const high = Number(b.high);
      const low = Number(b.low);
      const close = Number(b.close);
      if (dir > 0) {
        if (low <= stop) { exit = { price: open <= stop ? open : stop, ts: b.ts, reason: 'stop' }; break; }
        if (high >= target) { exit = { price: open >= target ? open : target, ts: b.ts, reason: 'target' }; break; }
      } else {
        if (high >= stop) { exit = { price: open >= stop ? open : stop, ts: b.ts, reason: 'stop' }; break; }
        if (low <= target) { exit = { price: open <= target ? open : target, ts: b.ts, reason: 'target' }; break; }
      }
      if (Number(b.ts) >= entryTs + TIME_STOP_MS) {
        exit = { price: close, ts: b.ts, reason: 'time_stop' };
        break;
      }
    }
    if (!exit) {
      skip(c, 'open_no_exit_yet', { detail: 'trade still open' });
      continue; // retry later when more bars arrive
    }

    // Exact friction from src/fee_schedule.js, crypto venue.
    const model = resolveCostModel({ symbol: c.symbol, venue: 'crypto' });
    const rt = roundTripCostFor(model, { entryPrice, exitPrice: exit.price, units, isTargetMaker: false });
    const holdMs = Math.max(0, Number(exit.ts) - entryTs);
    const funding = fundingCostFor(model, { price: entryPrice, units, days: holdMs / 86_400_000, side: dir });
    const totalCost = +(rt.commission + rt.spread + rt.slippage + funding).toFixed(6);
    const gross = +(dir * (exit.price - entryPrice) * units).toFixed(6);
    const net = +(gross - totalCost).toFixed(6);

    const trade = {
      id: `${DESK_ID}_${c.dedupKey.slice(0, 12)}_${out.trades.length + 1}`,
      dedupKey: c.dedupKey,
      author: c.author,
      symbol: c.symbol,
      direction: c.direction,
      entryTs: new Date(entryTs).toISOString(),
      entryPrice,
      exitTs: new Date(Number(exit.ts)).toISOString(),
      exitPrice: +Number(exit.price).toFixed(6),
      exitReason: exit.reason,
      stop,
      target,
      units,
      riskUsd: risk,
      grossPnl: gross,
      costs: {
        commission: rt.commission,
        spread: rt.spread,
        slippage: rt.slippage,
        funding: +funding.toFixed(6),
        total: totalCost,
        venue: model.id,
      },
      netPnl: net,
      rMultiple: +(net / risk).toFixed(6),
      costToRiskPct: cr.costToRiskPct,
      paperOnly: true,
      sourceMsgTime: c.msgTimeRaw || null,
      rawText: (c.rawText || '').slice(0, 500),
    };
    out.trades.push(trade);
    out.processed[c.dedupKey] = { status: 'closed', tradeId: trade.id };
    actions.push({ dedupKey: c.dedupKey, status: 'closed', tradeId: trade.id, symbol: c.symbol, netPnl: net });
  }

  return { ledger: out, actions, verdict: deskVerdict(out.trades) };
}
