// Tests for the gann_whatsapp_vip paper desk (pre-registered 2026-12-23). Paper only.
import assert from 'node:assert/strict';
import {
  processCandidates,
  emptyLedger,
  deskVerdict,
  normalCdf,
  DESK_ID,
  RISK_PER_TRADE,
} from '../src/gann_whatsapp_vip_desk.js';
import { resolveCostModel, roundTripCostFor, fundingCostFor } from '../src/fee_schedule.js';

let n = 0;
const ok = (msg) => { n += 1; console.log(`ok ${n} - ${msg}`); };

const HOUR = 3600_000;
const base = Date.UTC(2026, 11, 23, 8, 0);
const liveSinceMs = base;
const feedLive = { state: 'LIVE', feedLiveSince: new Date(liveSinceMs).toISOString() };

const candidate = (over = {}) => ({
  dedupKey: 'k1',
  author: 'יגאל',
  symbol: 'BTCUSDT',
  direction: 'long',
  entry: 61000,
  stop: 60000,
  targets: [64000],
  msgTimeRaw: '23/12/2026, 08:05',
  msgTimeMs: base + 5 * 60_000,
  capturedAt: base + 10 * 60_000,
  rawText: 'BTC לונג סטופ 60000 יעד 64000',
  status: 'candidate',
  reason: '',
  ...over,
});

// Bars: entry bar at 09:00 UTC (first bar at/after capture), steady rise, target hit at 12:00.
const barsRise = [
  { symbol: 'BTCUSDT', ts: base + HOUR, open: 61000, high: 61500, low: 60800, close: 61200 },
  { symbol: 'BTCUSDT', ts: base + 2 * HOUR, open: 61200, high: 62000, low: 61000, close: 61800 },
  { symbol: 'BTCUSDT', ts: base + 3 * HOUR, open: 61800, high: 64500, low: 61700, close: 64000 },
];

// 1. Inert while the feed is dead: no live window -> no trades.
const inert = processCandidates({ candidates: [candidate()], feedState: { state: 'DISCONNECTED', feedLiveSince: null }, bars: barsRise, ledger: emptyLedger(base) });
assert.equal(inert.ledger.trades.length, 0);
assert.equal(inert.actions[0].reason, 'feed_not_live');
assert.equal(inert.verdict.verdict, 'not_proven');
ok('desk takes no entries while the feed has no live window');

// 2. Old message before the live window is skipped and marked processed.
const old = processCandidates({ candidates: [candidate({ msgTimeMs: liveSinceMs - 60 * 60_000 })], feedState: feedLive, bars: barsRise, ledger: emptyLedger(base) });
assert.equal(old.ledger.trades.length, 0);
assert.equal(old.actions[0].reason, 'before_feed_live');
assert.equal(Object.keys(old.ledger.processed).length, 1);
ok('message older than the live window is never traded');

// 3. Fresh candidate: entry at next bar open, target exit, exact friction.
const cr = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: barsRise, ledger: emptyLedger(base) });
assert.equal(cr.ledger.trades.length, 1);
const t = cr.ledger.trades[0];
assert.equal(t.entryTs, new Date(base + HOUR).toISOString(), 'entry is the next 1h bar open, no look-ahead');
assert.equal(t.entryPrice, 61000);
assert.equal(t.exitReason, 'target');
assert.equal(t.exitPrice, 64000);
assert.equal(t.units, Math.floor((RISK_PER_TRADE / 1000) * 1e6) / 1e6);
const model = resolveCostModel({ symbol: 'BTCUSDT', venue: 'crypto' });
const rt = roundTripCostFor(model, { entryPrice: 61000, exitPrice: 64000, units: t.units, isTargetMaker: false });
const funding = fundingCostFor(model, { price: 61000, units: t.units, days: (3 * HOUR - HOUR) / 86_400_000, side: 1 });
assert.equal(t.costs.commission, rt.commission);
assert.equal(t.costs.spread, rt.spread);
assert.equal(t.costs.slippage, rt.slippage);
assert.equal(t.costs.funding, +funding.toFixed(6));
assert.equal(t.costs.total, +(rt.commission + rt.spread + rt.slippage + funding).toFixed(6));
const gross = (64000 - 61000) * t.units;
assert.ok(Math.abs(t.netPnl - (gross - t.costs.total)) < 1e-4);
assert.equal(t.paperOnly, true);
assert.equal(cr.ledger.trades.length, 1);
assert.equal(cr.verdict.closedTrades, 1);
ok('entry is next-bar open and friction matches fee_schedule crypto values');

// 4. Re-running does not duplicate a closed trade.
const again = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: barsRise, ledger: cr.ledger });
assert.equal(again.ledger.trades.length, 1);
ok('closed trade is recorded once');

// 5. Stop and target in the same bar -> stop wins (worst case).
const barsBoth = [
  { symbol: 'BTCUSDT', ts: base + HOUR, open: 61000, high: 64500, low: 59500, close: 62000 },
];
const both = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: barsBoth, ledger: emptyLedger(base) });
assert.equal(both.ledger.trades[0].exitReason, 'stop');
assert.equal(both.ledger.trades[0].exitPrice, 60000);
ok('stop wins when stop and target are in the same bar');

// 6. Gap through stop fills at the bar open.
const barsGap = [
  { symbol: 'BTCUSDT', ts: base + HOUR, open: 61000, high: 61200, low: 60400, close: 60600 },
  { symbol: 'BTCUSDT', ts: base + 2 * HOUR, open: 59000, high: 59500, low: 58000, close: 58500 },
];
const gap = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: barsGap, ledger: emptyLedger(base) });
assert.equal(gap.ledger.trades[0].exitReason, 'stop');
assert.equal(gap.ledger.trades[0].exitPrice, 59000);
ok('gap below the stop fills at the bar open');

// 6b. A bar that opens past the stop at entry time is not tradable.
const barsBadOpen = [
  { symbol: 'BTCUSDT', ts: base + HOUR, open: 59000, high: 59500, low: 58000, close: 58500 },
];
const badOpen = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: barsBadOpen, ledger: emptyLedger(base) });
assert.equal(badOpen.ledger.trades.length, 0);
assert.equal(badOpen.actions[0].reason, 'invalid_levels');
ok('entry bar that opens past the stop is skipped as invalid levels');

// 7. Cost-to-risk gate blocks a tiny stop (existing gate, unchanged).
const tiny = processCandidates({ candidates: [candidate({ stop: 60990 })], feedState: feedLive, bars: barsRise, ledger: emptyLedger(base) });
assert.equal(tiny.ledger.trades.length, 0);
assert.equal(tiny.actions[0].reason, 'blocked_cost_to_risk');
assert.ok(tiny.actions[0].detail.includes('% of 1R'));
ok('tiny stop is blocked by the cost-to-risk gate');

// 8. No fresh price: no bar within 2 hours after capture.
const stale = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: [{ symbol: 'BTCUSDT', ts: base + 5 * HOUR, open: 61000, high: 64500, low: 60000, close: 64000 }], ledger: emptyLedger(base) });
assert.equal(stale.ledger.trades.length, 0);
assert.equal(stale.actions[0].reason, 'no_fresh_price');
ok('stale price gives no_fresh_price');

// 9. Time stop exits at the close 10 days after entry.
const barsFlat = [];
for (let i = 0; i < 24 * 11; i++) {
  barsFlat.push({ symbol: 'BTCUSDT', ts: base + (i + 1) * HOUR, open: 61000, high: 61500, low: 60500, close: 61200 });
}
const timed = processCandidates({ candidates: [candidate()], feedState: feedLive, bars: barsFlat, ledger: emptyLedger(base) });
assert.equal(timed.ledger.trades[0].exitReason, 'time_stop');
assert.equal(timed.ledger.trades[0].exitPrice, 61200);
const heldHours = (Date.parse(timed.ledger.trades[0].exitTs) - Date.parse(timed.ledger.trades[0].entryTs)) / HOUR;
assert.ok(heldHours >= 240 && heldHours <= 241, `held ${heldHours}h`);
ok('time stop closes at the 10-day bar close');

// 10. Incomplete / not tradable candidates never trade.
const bad = processCandidates({ candidates: [candidate({ status: 'incomplete' }), candidate({ dedupKey: 'k2', status: 'not_tradable', symbol: '' })], feedState: feedLive, bars: barsRise, ledger: emptyLedger(base) });
assert.equal(bad.ledger.trades.length, 0);
assert.equal(bad.actions.length, 2);
ok('incomplete and non-tradable candidates never trade');

// 11. Verdict rule: 30+ trades, net > 0, t >= 1.70.
const mk = (r) => ({ netPnl: r * RISK_PER_TRADE, rMultiple: r });
assert.equal(deskVerdict(Array.from({ length: 29 }, () => mk(0.5))).passed, false);
assert.equal(deskVerdict(Array.from({ length: 30 }, () => mk(0.5))).passed, true);
const noisy = Array.from({ length: 30 }, (_, i) => mk(i % 2 === 0 ? 0.4 : -0.35));
assert.equal(deskVerdict(noisy).passed, false, 'weak t-stat must not pass');
assert.equal(deskVerdict(Array.from({ length: 30 }, () => mk(-0.1))).passed, false);
const v = deskVerdict(Array.from({ length: 30 }, () => mk(0.5)));
assert.equal(v.verdict, 'proven');
assert.equal(v.qValue, v.pValue, 'single-series family: q equals p');
assert.equal(v.deskId, DESK_ID);
ok('verdict needs 30+ closed trades, net > 0 and t >= 1.70');

// 12. Normal CDF sanity.
assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6);
assert.ok(Math.abs(normalCdf(1.6449) - 0.95) < 1e-3);
assert.ok(normalCdf(-1) < 0.2);
ok('normal CDF approximation is accurate enough for p-values');

console.log(`\n${n} checks passed`);
