// Focused checks for the institutional hardening set. Run: node scripts/test_hardening.mjs
//
// These are the gates that decide whether a bot may trade, so they are checked on
// their own numbers rather than through the dashboard.

import assert from 'node:assert/strict';
import {
  resolveCostModel, commissionFor, fundingCostFor, impactCostFor, roundUnitsToLot, roundTripCostInR,
} from '../src/fee_schedule.js';
import { buyHoldReturn, promotionGate, edgeRow } from '../src/promotion_gate.js';
import { splitFrozenHoldout, trainCandlesFor, frozenHoldoutVerdict } from '../src/holdout.js';
import { kellyFraction, cappedKellyRiskPct, dollarHeatCap, shouldHaltOnExpectancy } from '../src/growth_policy.js';
import { buildChallengeBook, buildInvestmentTrack, standaloneNostroLegs } from '../src/nostro_book.js';
import {
  ORDER_STATE, newOrderIntent, applyBrokerEvent, killSwitchCloseOrders, orderBookSummary,
  reconcileAgainstBrokerPosition,
} from '../src/order_engine.js';
import { runBacktest } from '../src/backtest.js';
import { defaultsFor } from '../src/strategies.js';
import { EXECUTION_MODEL_STRICT } from '../src/execution_model.js';

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err.message}`);
    process.exitCode = 1;
  }
}

// --- 1. Per-venue fee schedule ------------------------------------------------
check('crypto pays funding three times a day', () => {
  const m = resolveCostModel({ venue: 'crypto' });
  const fee = fundingCostFor(m, { price: 100, units: 1, days: 1 });
  assert.equal(+fee.toFixed(6), 0.03);
});

check('MT5 swap charges three days on Wednesday', () => {
  const m = resolveCostModel({ venue: 'mt5' });
  const normal = fundingCostFor(m, { price: 100, units: 1000, days: 1, side: 1, weekday: 2 });
  const wednesday = fundingCostFor(m, { price: 100, units: 1000, days: 1, side: 1, weekday: 3 });
  assert.ok(wednesday > normal * 2.9, `${wednesday} vs ${normal}`);
});

check('equity pays a per-order commission minimum', () => {
  const m = resolveCostModel({ venue: 'equity' });
  assert.equal(commissionFor(m, { price: 100, units: 10, isTaker: true }), 1);
  assert.equal(commissionFor(m, { price: 100, units: 1000, isTaker: true }), 5);
});

check('market impact uses real dollar volume, not 1,000,000 units', () => {
  const m = resolveCostModel({ venue: 'crypto' });
  const thin = impactCostFor(m, { units: 5, price: 50000, avgDailyNotional: 2_000_000, dailyVolatility: 0.03 });
  const deep = impactCostFor(m, { units: 5, price: 50000, avgDailyNotional: 5_000_000_000, dailyVolatility: 0.03 });
  assert.ok(thin > deep, `${thin} vs ${deep}`);
  assert.ok(thin > 0);
});

check('units round to the venue lot step', () => {
  const crypto = resolveCostModel({ venue: 'crypto' });
  assert.equal(roundUnitsToLot(crypto, 0.0000004), 0);
  assert.ok(roundUnitsToLot(crypto, 0.0000016) > 0);
  const mt5 = resolveCostModel({ venue: 'mt5' });
  assert.equal(roundUnitsToLot(mt5, 0.4), 0); // below one micro lot of 100k
  assert.equal(roundUnitsToLot(mt5, 2500), 2000);
});

check('round-trip cost converts to R units', () => {
  assertEquals(roundTripCostInR({ total: 50 }, { riskAmount: 250 }), 0.2);
});

function assertEquals(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`);
}

// --- 2. Buy-and-hold benchmark and the single promotion gate -----------------
const bars = (from, to) => [{ t: 1, c: from }, { t: 2, c: to }];

check('buy-and-hold return is net of one entry fee', () => {
  const r = buyHoldReturn(bars(100, 110), { commissionRate: 0.0005 });
  assert.equal(r.ok, true);
  assert.equal(r.returnPct, 9.95);
});

check('naive same-bar engine cannot promote', () => {
  const v = promotionGate({
    metrics: { returnPct: 30 },
    benchmark: { ok: true, returnPct: 5 },
    frozenHoldout: { ok: true },
    executionModel: 'same-bar-close',
  });
  assert.equal(v.ok, false);
  assert.ok(v.blockers.some((b) => b.includes('נר הבא')));
});

check('a bot that loses to buy-and-hold cannot promote', () => {
  const v = promotionGate({
    metrics: { returnPct: 12 },
    benchmark: { ok: true, returnPct: 20 },
    frozenHoldout: { ok: true },
    executionModel: EXECUTION_MODEL_STRICT,
  });
  assert.equal(v.ok, false);
  assert.equal(v.edgePct, -8);
});

check('a strict run that beats the benchmark promotes', () => {
  const v = promotionGate({
    metrics: { returnPct: 21 },
    benchmark: { ok: true, returnPct: 20 },
    frozenHoldout: { ok: true, returnPct: 4, trades: 10 },
    executionModel: EXECUTION_MODEL_STRICT,
  });
  assert.equal(v.ok, true, v.blockers.join(' · '));
  assert.equal(v.edgePct, 1);
});

check('a failed frozen holdout blocks promotion', () => {
  const v = edgeRow({
    label: 'x',
    metrics: { returnPct: 30 },
    benchmark: { ok: true, returnPct: 5 },
    frozenHoldout: { ok: false, reasons: ['Holdout לא חיובי (-2%)'] },
    executionModel: EXECUTION_MODEL_STRICT,
  });
  assert.equal(v.promotable, false);
});

// --- 3. Frozen holdout --------------------------------------------------------
const series = Array.from({ length: 1000 }, (_, i) => ({ t: i * 86400000, c: 100 + i, v: 1000 }));

check('holdout leaves a gap after the training bars', () => {
  const s = splitFrozenHoldout(series, { pct: 0.15, gapBars: 20, minBars: 100 });
  assert.equal(s.holdoutStart, 850);
  assert.equal(s.trainEnd, 830);
  assert.equal(s.gapBars, 20);
});

check('search never sees the frozen tail', () => {
  const { split, candles } = trainCandlesFor(series, { pct: 0.15, gapBars: 20 });
  assert.equal(candles.length, split.trainEnd);
  assert.ok(candles.length < split.holdoutStart);
});

check('holdout verdict needs trades and a positive return', () => {
  assert.equal(frozenHoldoutVerdict({ trades: 1, returnPct: 3 }).ok, false);
  assert.equal(frozenHoldoutVerdict({ trades: 8, returnPct: -1 }).ok, false);
  assert.equal(frozenHoldoutVerdict({ trades: 8, returnPct: 3 }).ok, true);
});

// --- 4. Growth policy ---------------------------------------------------------
check('Kelly is fractional and capped', () => {
  assertEquals(+kellyFraction({ winRate: 0.45, payoffRatio: 2 }).toFixed(4), 0.175);
  assert.equal(cappedKellyRiskPct({ winRate: 0.45, payoffRatio: 2 }), 2); // 4.4% raw → 2% cap
  assert.equal(cappedKellyRiskPct({ winRate: 0.3, payoffRatio: 1.2 }), 0.25); // no edge → floor
});

check('dollar heat cap rejects the leg that breaks the ceiling', () => {
  const heat = dollarHeatCap({
    equity: 100000,
    maxHeatPct: 3.5,
    openLegs: [{ botId: 'a', riskPct: 1 }, { botId: 'b', riskPct: 1 }, { botId: 'c', riskPct: 1 }, { botId: 'd', riskPct: 1 }],
  });
  assert.equal(heat.capUsd, 3500);
  assert.equal(heat.accepted.length, 3);
  assert.equal(heat.rejected.length, 1);
});

check('a desk halts when live expectancy is below the round trip', () => {
  assert.equal(shouldHaltOnExpectancy({ liveExpectancy: 0.05, roundTripCostR: 0.12, liveTrades: 12 }).halt, true);
  assert.equal(shouldHaltOnExpectancy({ liveExpectancy: 0.3, roundTripCostR: 0.12, liveTrades: 12 }).halt, false);
  assert.equal(shouldHaltOnExpectancy({ liveExpectancy: 0.01, roundTripCostR: 0.12, liveTrades: 3 }).halt, false);
});

// --- 5. Nostro book vs investment track --------------------------------------
check('a 15-trade, 0.21R daily bot cannot pass a challenge window', () => {
  const book = buildChallengeBook({
    targetPct: 10, windowDays: 90, riskPerTradePct: 0.6,
    tradesPerYear: 15, expectancyR: 0.21, winRate: 0.45, payoffRatio: 2,
  });
  assert.equal(book.verdict, 'NOT_VIABLE');
  assert.ok(book.blockers.some((b) => b.includes('מעט מדי')));
});

check('a challenge book with enough trades is viable', () => {
  const book = buildChallengeBook({
    targetPct: 8, windowDays: 120, riskPerTradePct: 1.0,
    tradesPerYear: 120, expectancyR: 0.35, winRate: 0.5, payoffRatio: 2, largestTradeR: 2,
  });
  assert.equal(book.verdict, 'CHALLENGE_VIABLE', book.blockers.join(' · '));
  assert.ok(book.timeToTargetDays <= 120);
});

check('investment track needs daily legs, shadow days and fill agreement', () => {
  const track = buildInvestmentTrack({
    legs: [{ tf: '1d' }, { tf: '4h' }], shadowDaysDone: 25, shadowDaysRequired: 20, fillAgreementPct: 97,
  });
  assert.equal(track.ready, false);
  assert.ok(track.open.includes('daily-only'));
});

check('no standalone nostro account exists by default', () => {
  const s = standaloneNostroLegs([{ nostro: { verdict: 'BOOK_COMPONENT_ONLY' } }]);
  assert.equal(s.verdict, 'NO_STANDALONE_NOSTRO');
});

// --- 6. Order state machine ---------------------------------------------------
check('order moves intent → submitted → ack → partial → filled', () => {
  let o = newOrderIntent({ botId: 'b1', brokerId: 'bybit', symbol: 'BTCUSDT', side: 'BUY', quantity: 1, price: 100, barTime: 5 });
  assert.equal(o.state, ORDER_STATE.INTENT);
  o = applyBrokerEvent(o, { type: 'submit', mode: 'live' });
  assert.equal(o.state, ORDER_STATE.SUBMITTED);
  o = applyBrokerEvent(o, { type: 'ack', brokerOrderId: 'BRK-9' });
  assert.equal(o.brokerOrderId, 'BRK-9');
  o = applyBrokerEvent(o, { type: 'partial', quantity: 0.4, price: 100 });
  assert.equal(o.state, ORDER_STATE.PARTIAL);
  o = applyBrokerEvent(o, { type: 'fill', quantity: 0.6, price: 102 });
  assert.equal(o.state, ORDER_STATE.FILLED);
  assertEquals(o.filledQuantity, 1);
  assertEquals(o.avgFillPrice, 101.2);
});

check('a fill never exceeds the requested quantity', () => {
  let o = newOrderIntent({ symbol: 'ETHUSDT', side: 'BUY', quantity: 1 });
  o = applyBrokerEvent(o, { type: 'submit' });
  o = applyBrokerEvent(o, { type: 'fill', quantity: 5, price: 10 });
  assert.equal(o.filledQuantity, 1);
});

check('a rejected order is terminal', () => {
  let o = newOrderIntent({ symbol: 'ETHUSDT', side: 'BUY', quantity: 1 });
  o = applyBrokerEvent(o, { type: 'submit' });
  o = applyBrokerEvent(o, { type: 'reject', reason: 'insufficient margin' });
  o = applyBrokerEvent(o, { type: 'fill', quantity: 1, price: 10 });
  assert.equal(o.state, ORDER_STATE.REJECTED);
});

check('kill switch closes every open position', () => {
  const closes = killSwitchCloseOrders({
    positions: [
      { symbol: 'BTCUSDT', quantity: 0.5, entryPrice: 60000 },
      { symbol: 'SPY', quantity: 100, entryPrice: 500 },
    ],
  });
  assert.equal(closes.length, 2);
  assert.ok(closes.every((c) => c.reduceOnly === true));
  assert.deepEqual(closes.map((c) => c.side).sort(), ['SELL', 'SELL']);
});

check('reconciliation reports a mismatch', () => {
  const o = { side: 'BUY', filledQuantity: 2 };
  const ok = reconcileAgainstBrokerPosition(o, { quantity: 2 });
  const bad = reconcileAgainstBrokerPosition(o, { quantity: 1 });
  assert.equal(ok.ok, true);
  assert.equal(bad.ok, false);
});

check('order book summary counts open and filled', () => {
  let a = newOrderIntent({ symbol: 'BTCUSDT', side: 'BUY', quantity: 1 });
  a = applyBrokerEvent(a, { type: 'submit' });
  let b = newOrderIntent({ symbol: 'ETHUSDT', side: 'BUY', quantity: 1 });
  b = applyBrokerEvent(b, { type: 'submit' });
  b = applyBrokerEvent(b, { type: 'fill', quantity: 1, price: 10 });
  const s = orderBookSummary([a, b]);
  assert.equal(s.total, 2);
  assert.equal(s.filled, 1);
  assert.equal(s.open, 1);
});

// --- 7. Backtest charges the venue ------------------------------------------
function seededCandles(n = 900, start = 30000) {
  let s = 7;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out = [];
  let price = start;
  for (let i = 0; i < n; i++) {
    const drift = 0.0006;
    const move = (rand() - 0.47) * 0.02;
    const open = price;
    price = Math.max(1, price * (1 + drift + move));
    const high = Math.max(open, price) * (1 + rand() * 0.006);
    const low = Math.min(open, price) * (1 - rand() * 0.006);
    out.push({ t: 1_600_000_000_000 + i * 86400000, o: open, h: high, l: low, c: price, v: 500 + rand() * 2000 });
  }
  return out;
}

check('strict backtest marks its execution model and charges fees', () => {
  const candles = seededCandles();
  const cfg = {
    capital: 25000,
    riskPerTrade: 0.01,
    symbol: 'BTCUSDT',
    venue: 'crypto',
    realisticMode: true,
    nextBarOpen: true,
    gapStopFill: true,
    entrySlippageBps: 4,
    stopSlippageBps: 10,
    barsPerYear: 365,
  };
  const res = runBacktest(candles, 'ema_trend', defaultsFor('ema_trend'), cfg);
  assert.equal(res.metrics.executionModel, EXECUTION_MODEL_STRICT);
  assert.ok(res.metrics.trades > 0, 'no trades produced');
  assert.ok(res.metrics.totalFees + res.metrics.totalSlippage > 0, 'no friction charged');
});

console.log(`\n${passed} checks passed${process.exitCode ? ' — with failures above' : ''}`);
