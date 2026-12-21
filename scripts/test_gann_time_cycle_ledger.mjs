// Tests for the gann_time_cycle + volTarget forward paper-test ledger (pure logic, no DB writes).
// Run: node --no-warnings scripts/test_gann_time_cycle_ledger.mjs
import {
  GTC_FORWARD_SPEC, specHashOf, verifyRegisteredSpec, simulateSymbol,
  scoreGtcLedger, assessUniverseData,
} from '../src/gann_time_cycle_ledger.js';
import { buildSignals } from '../src/signals.js';
import { normalizeBars, closedBars } from '../src/gann_forward_ledger.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}

const DAY = 86400000;
const HOUR = 3600000;
const BASE_T = Date.UTC(2026, 0, 1, 0, 0, 0);

function synthCandles({ total = 460 } = {}) {
  const bars = [];
  for (let i = 0; i < total; i++) {
    const drift = 100 * 1.0015 ** i;
    const c = +(drift * (1 + 0.02 * Math.sin(i / 5))).toFixed(4);
    const o = +(c * 0.999).toFixed(4);
    const h = +(Math.max(o, c) * 1.006).toFixed(4);
    const l = +(Math.min(o, c) * 0.994).toFixed(4);
    const v = i % 3 === 0 ? 3 : 1;
    bars.push({ t: BASE_T + i * DAY, o, h, l, c, v });
  }
  return bars;
}

const spec = {
  ...GTC_FORWARD_SPEC,
  startTs: BASE_T + 260 * DAY,
  windowEndTs: BASE_T + 1000 * DAY,
};

// 1. Spec invariants: frozen candidate, paper only, no promotion/queue, forward start.
{
  assert(GTC_FORWARD_SPEC.strategyId === 'gann_time_cycle', 'strategy is gann_time_cycle');
  assert(JSON.stringify(GTC_FORWARD_SPEC.params) === JSON.stringify({ cycle: 191, mom: 18, emaFast: 18, emaSlow: 77, atrStop: 2.4, rr: 2.7 }), 'params equal 90486dd defaults');
  assert(GTC_FORWARD_SPEC.tf === '1d' && GTC_FORWARD_SPEC.universe.length === 5, '1d and 5 pre-registered symbols');
  assert(GTC_FORWARD_SPEC.paperOnly === true && GTC_FORWARD_SPEC.status === 'forward-test-only', 'paper-only forward-test-only');
  assert(GTC_FORWARD_SPEC.promotionAllowed === false && GTC_FORWARD_SPEC.queueAllowed === false, 'no promotion and no queue');
  assert(GTC_FORWARD_SPEC.sizing.type === 'volTarget' && GTC_FORWARD_SPEC.sizing.volScaleMin === 0.45 && GTC_FORWARD_SPEC.sizing.volScaleMax === 1.5, 'volTarget sizing bounds frozen at 0.45-1.5x');
  assert(GTC_FORWARD_SPEC.costs.fundingRatePerDayPct === 0.025 && GTC_FORWARD_SPEC.costs.fundingChargedBothSides === true, 'funding 0.025%/day charged both sides');
  assert(GTC_FORWARD_SPEC.execution.fill === 'nextBarOpen', 'fill rule is next bar open');
  assert(GTC_FORWARD_SPEC.startTs === Date.UTC(2026, 11, 22, 0, 0, 0), 'start is 2026-12-22T00:00Z (first 1d bar after registration)');
  assert(GTC_FORWARD_SPEC.minClosedTrades === 30 && GTC_FORWARD_SPEC.success.minClosedTrades === 30, 'minimum 30 closed trades');
  assert(GTC_FORWARD_SPEC.failure.hardStopNetPnlPct === -10 && GTC_FORWARD_SPEC.failure.hardStopMinClosed === 10
    && GTC_FORWARD_SPEC.failure.hardStopNetPnlLe === -12500, 'hard stop -10% of $125k at 10 closed trades');
}

// 2. Spec hash: deterministic and sensitive to every rule/threshold.
{
  const h = specHashOf(GTC_FORWARD_SPEC);
  assert(specHashOf(JSON.parse(JSON.stringify(GTC_FORWARD_SPEC))) === h, 'spec hash is deterministic');
  const changes = [
    ['params.rr', (s) => { s.params.rr = 3.0; }],
    ['success.oneSidedTStatMin', (s) => { s.success.oneSidedTStatMin = 1.0; }],
    ['failure.hardStopNetPnlLe', (s) => { s.failure.hardStopNetPnlLe = -50000; }],
    ['startTs', (s) => { s.startTs -= DAY; }],
    ['universe', (s) => { s.universe = ['BTCUSDT']; }],
    ['sizing.volScaleMax', (s) => { s.sizing.volScaleMax = 2.0; }],
    ['costs.fundingRatePerDayPct', (s) => { s.costs.fundingRatePerDayPct = 0; }],
  ];
  for (const [name, mutate] of changes) {
    const copy = JSON.parse(JSON.stringify(GTC_FORWARD_SPEC));
    mutate(copy);
    assert(specHashOf(copy) !== h, `changing ${name} changes the spec hash`);
  }
}

// 3. Immutability guard: criteria cannot be changed after pre-registration / trades start.
{
  const registered = { spec: JSON.parse(JSON.stringify(GTC_FORWARD_SPEC)), specHash: specHashOf(GTC_FORWARD_SPEC) };
  assert(verifyRegisteredSpec({ registered }).ok === true, 'registered spec matches live spec');

  const tamperedFile = { spec: JSON.parse(JSON.stringify(GTC_FORWARD_SPEC)), specHash: specHashOf(GTC_FORWARD_SPEC) };
  tamperedFile.spec.success.oneSidedTStatMin = 0.5;
  const fileCheck = verifyRegisteredSpec({ registered: tamperedFile });
  assert(fileCheck.ok === false && fileCheck.code === 'registered_file_tampered', 'tampered registered file is refused');

  // Suppose trades already exist, then the live criterion is relaxed.
  const tradesStarted = [{ symbol: 'BTCUSDT', netPnlUsd: 120, entryAt: new Date(GTC_FORWARD_SPEC.startTs + DAY).toISOString(), exitAt: new Date(GTC_FORWARD_SPEC.startTs + 5 * DAY).toISOString() }];
  const relaxedLive = JSON.parse(JSON.stringify(GTC_FORWARD_SPEC));
  relaxedLive.success.oneSidedTStatMin = 0.5;
  relaxedLive.failure.hardStopNetPnlLe = -999999;
  const liveCheck = verifyRegisteredSpec({ registered, liveSpec: relaxedLive });
  assert(liveCheck.ok === false && liveCheck.code === 'live_spec_changed', 'changed live criteria after trades start are refused');
  const v = scoreGtcLedger({
    trades: tradesStarted, now: GTC_FORWARD_SPEC.startTs + 10 * DAY, spec: relaxedLive,
    freshness: { fresh: true }, continuity: { ok: true }, specCheck: liveCheck,
  });
  assert(v.status === 'refuse_spec_mismatch' && v.scored === false, 'ledger refuses to score on spec mismatch');
}

// 4. Simulation: forward-only trades, next-bar-open entry, no backfill, no lookahead.
{
  const bars = synthCandles({ total: 460 });
  const now = BASE_T + 460 * DAY;
  const trades = simulateSymbol({ symbol: 'BTCUSDT', candles: bars, spec, now });
  assert(trades.length >= 1, `synthetic uptrend produces forward gann_time_cycle trades (got ${trades.length})`);
  assert(trades.every((t) => Date.parse(t.entryAt) >= spec.startTs), 'no trade enters before pre-registered startTs');
  assert(trades.every((t) => t.reason !== 'eod'), 'end-of-data force-closes are not counted');
  assert(trades.every((t) => Date.parse(t.exitAt) + DAY <= now), 'only trades with a closed exit bar are counted');

  // Next-bar-open entry: signal on the previous closed bar, fill at the trade bar open (+4bp slippage).
  const closed = closedBars(normalizeBars(bars), now, DAY);
  const sig = buildSignals('gann_time_cycle', closed, spec.params, {});
  let entryOk = true;
  for (const t of trades) {
    const idx = closed.findIndex((b) => b.t === Date.parse(t.entryAt));
    if (idx < 1 || sig[idx - 1] !== t.dir) { entryOk = false; break; }
    const expected = closed[idx].o * (1 + t.dir * (spec.costs.entrySlippageBps / 10000));
    if (Math.abs(t.entry - expected) > Math.max(1e-6, expected * 1e-5)) { entryOk = false; break; }
  }
  assert(entryOk, 'every trade enters at the open of the bar after the signal bar (with 4bp entry slippage)');

  // No backfill: a later start excludes every earlier entry.
  const later = simulateSymbol({ symbol: 'BTCUSDT', candles: bars, spec: { ...spec, startTs: spec.startTs + 60 * DAY }, now });
  assert(later.every((t) => Date.parse(t.entryAt) >= spec.startTs + 60 * DAY), 'later start excludes earlier entries (no backfill)');
  assert(later.length < trades.length || trades.every((t) => Date.parse(t.entryAt) >= spec.startTs + 60 * DAY), 'backfill is impossible');

  // No lookahead: trades closed before a cutoff do not change when future bars are removed.
  const K = 420;
  const truncated = bars.slice(0, K);
  const nowT = BASE_T + K * DAY; // bars 0..K-1 are closed, bar K is not present
  const tradesFullCut = simulateSymbol({ symbol: 'BTCUSDT', candles: bars, spec, now: nowT });
  const tradesTrunc = simulateSymbol({ symbol: 'BTCUSDT', candles: truncated, spec, now: nowT });
  const cutoffMs = BASE_T + (K - 2) * DAY;
  const pick = (arr) => arr.filter((t) => t.exitMs <= cutoffMs).map((t) => JSON.stringify(t));
  assert(pick(tradesFullCut).length > 0 || tradesFullCut.length === 0, 'cutoff comparison has trades or is empty');
  assert(JSON.stringify(pick(tradesFullCut)) === JSON.stringify(pick(tradesTrunc)), 'trades closed before the cutoff are identical with future bars removed (no lookahead)');
}

// 5. Data freshness and continuity: 1d stale/gap refusal.
{
  const now = Date.UTC(2026, 11, 21, 22, 40, 0); // last closed 1d bar is 2026-12-20T00:00Z
  const good = Array.from({ length: 5 }, (_, i) => ({ t: Date.UTC(2026, 11, 16 + i, 0, 0, 0), o: 1, h: 2, l: 0.5, c: 1.5, v: 1 }));
  const freshBars = good; // through 2026-12-20
  const staleBars = good.slice(0, 4); // through 2026-12-19
  const series = Object.fromEntries(GTC_FORWARD_SPEC.universe.map((s) => [s, freshBars]));
  const updated = Object.fromEntries(GTC_FORWARD_SPEC.universe.map((s) => [s, now - HOUR]));
  const okRes = assessUniverseData({ seriesBySymbol: series, spec: GTC_FORWARD_SPEC, now, updatedAtBySymbol: updated });
  assert(okRes.freshness.fresh === true && okRes.continuity.ok === true, 'fresh 1d cache with no forward gap passes');

  const staleSeries = { ...series, ETHUSDT: staleBars };
  const staleRes = assessUniverseData({ seriesBySymbol: staleSeries, spec: GTC_FORWARD_SPEC, now, updatedAtBySymbol: updated });
  assert(staleRes.freshness.fresh === false && /ETHUSDT/.test(staleRes.freshness.reason), 'one stale symbol refuses the whole universe');
  const vStale = scoreGtcLedger({ trades: [], now, spec: GTC_FORWARD_SPEC, freshness: staleRes.freshness, continuity: okRes.continuity });
  assert(vStale.status === 'refuse_stale' && vStale.scored === false, 'stale data refuses to score');

  const oldCache = Object.fromEntries(GTC_FORWARD_SPEC.universe.map((s) => [s, now - 31 * HOUR]));
  const oldRes = assessUniverseData({ seriesBySymbol: series, spec: GTC_FORWARD_SPEC, now, updatedAtBySymbol: oldCache });
  assert(oldRes.freshness.fresh === false, 'cache updated >30h ago is stale for 1d');

  const gapNow = GTC_FORWARD_SPEC.startTs + 5 * DAY;
  const gapSeries = Object.fromEntries(GTC_FORWARD_SPEC.universe.map((s) => [s, [
    { t: GTC_FORWARD_SPEC.startTs, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 },
    { t: GTC_FORWARD_SPEC.startTs + 3 * DAY, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 },
    { t: GTC_FORWARD_SPEC.startTs + 4 * DAY, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 },
  ]]));
  const gapUpd = Object.fromEntries(GTC_FORWARD_SPEC.universe.map((s) => [s, gapNow - HOUR]));
  const gapRes = assessUniverseData({ seriesBySymbol: gapSeries, spec: GTC_FORWARD_SPEC, now: gapNow, updatedAtBySymbol: gapUpd });
  assert(gapRes.continuity.ok === false && /missing/.test(gapRes.continuity.reason), 'more than 1 missing 1d bar in the forward window is a gap');
  const vGap = scoreGtcLedger({ trades: [], now: gapNow, spec: GTC_FORWARD_SPEC, freshness: gapRes.freshness, continuity: gapRes.continuity });
  assert(vGap.status === 'refuse_gap' && vGap.scored === false, 'data gap refuses to score');
}

// 6. Scoring thresholds: pass, fail, hard stop, inconclusive, open, noisy t, pre-start exclusion.
{
  const DAYS = DAY;
  const mk = (pnl, i, symbol = 'BTCUSDT') => ({
    symbol,
    netPnlUsd: pnl,
    entryAt: new Date(spec.startTs + i * 3 * DAYS).toISOString(),
    exitAt: new Date(spec.startTs + i * 3 * DAYS + 2 * DAYS).toISOString(),
  });
  const now = spec.startTs + 400 * DAYS;
  const fresh = { fresh: true };
  const cont = { ok: true };

  const win = Array.from({ length: 30 }, (_, i) => mk(i % 2 === 0 ? 155 : 145, i, GTC_FORWARD_SPEC.universe[i % 5]));
  const passV = scoreGtcLedger({ trades: win, now, spec, freshness: fresh, continuity: cont });
  assert(passV.status === 'pass' && passV.scored === true, `30 net-positive trades pass (got ${passV.status}: ${passV.reason})`);
  assert(passV.metrics.closedTrades === 30 && passV.metrics.totalNetPnlUsd === 4500, 'metrics count trades and sum net P&L');
  assert(Object.keys(passV.metrics.perSymbol).length === 5, 'per-symbol breakdown present');

  const lose = Array.from({ length: 30 }, (_, i) => mk(i % 2 === 0 ? -145 : -155, i));
  assert(scoreGtcLedger({ trades: lose, now, spec, freshness: fresh, continuity: cont }).status === 'fail', '30 net-negative trades fail');

  const hardStop = Array.from({ length: 10 }, (_, i) => mk(-1300, i));
  const hsV = scoreGtcLedger({ trades: hardStop, now, spec, freshness: fresh, continuity: cont });
  assert(hsV.status === 'fail' && /hard stop/.test(hsV.reason), 'hard stop fails after 10 trades at -$12,500');

  const few = Array.from({ length: 29 }, (_, i) => mk(50, i));
  assert(scoreGtcLedger({ trades: few, now: spec.windowEndTs + DAY, spec, freshness: fresh, continuity: cont }).status === 'inconclusive', 'window end with <30 trades is inconclusive');
  assert(scoreGtcLedger({ trades: few, now: spec.startTs + 100 * DAY, spec, freshness: fresh, continuity: cont }).status === 'open', 'window still open with <30 trades');

  const noisy = Array.from({ length: 30 }, (_, i) => mk(i === 0 ? 5000 : -150, i));
  const noisyV = scoreGtcLedger({ trades: noisy, now, spec, freshness: fresh, continuity: cont });
  assert(noisyV.status === 'fail' && /t /.test(noisyV.reason), 'noisy positive total fails the t-stat test');

  const before = Array.from({ length: 30 }, (_, i) => ({
    symbol: 'BTCUSDT', netPnlUsd: 100,
    entryAt: new Date(spec.startTs - 10 * DAYS).toISOString(),
    exitAt: new Date(spec.startTs - 8 * DAYS).toISOString(),
  }));
  const beforeV = scoreGtcLedger({ trades: before, now: spec.windowEndTs + DAY, spec, freshness: fresh, continuity: cont });
  assert(beforeV.metrics.closedTrades === 0 && beforeV.status === 'inconclusive', 'pre-start trades are excluded from scoring');
}

console.log(`\nGann time-cycle ledger checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
