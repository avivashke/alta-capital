// Tests for the forward paper-test ledger (pure logic, no DB writes).
// Run: node --no-warnings scripts/test_gann_forward_ledger.mjs
import {
  FORWARD_SPEC, normalizeBars, closedBars, assessFreshness, checkContinuity,
  generateForwardSignals, scoreForwardLedger,
} from '../src/gann_forward_ledger.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}

const H = 3600000;
const TF = 4 * H;
const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 21, 12, 30, 0); // 12:30Z -> last closed 4h bar opens 08:00Z

// 1. Freshness: stale raw-like feed (last bar 2026-12-20T16:00Z) is refused; fresh cache passes.
{
  const staleBars = [{ t: Date.UTC(2026, 11, 20, 16, 0, 0), o: 1, h: 2, l: 1, c: 1.5 }];
  const stale = assessFreshness({ bars: staleBars, now: NOW, tfMs: TF, updatedAt: NOW - 1 * H });
  assert(stale.fresh === false && /required/.test(stale.reason), 'stale 4h feed is refused');
  const freshBars = [{ t: Date.UTC(2026, 11, 21, 8, 0, 0), o: 1, h: 2, l: 1, c: 1.5 }];
  const fresh = assessFreshness({ bars: freshBars, now: NOW, tfMs: TF, updatedAt: NOW - 0.5 * H });
  assert(fresh.fresh === true, 'fresh 4h feed (latest closed 08:00Z bar at 12:30Z) passes');
  const oldCache = assessFreshness({ bars: freshBars, now: NOW, tfMs: TF, updatedAt: NOW - 7 * H });
  assert(oldCache.fresh === false && /candle cache/.test(oldCache.reason), 'cache updated 7h ago is stale');
}

// 2. Continuity: one missing bar is tolerated; two are refused.
{
  const from = Date.UTC(2026, 11, 21, 16, 0, 0);
  const full = Array.from({ length: 4 }, (_, i) => ({ t: from + i * TF, o: 1, h: 1, l: 1, c: 1 }));
  assert(checkContinuity({ bars: full, fromTs: from, toTs: from + 3 * TF, tfMs: TF, maxMissing: 1 }).ok === true, 'complete window passes');
  const oneGap = full.filter((b) => b.t !== from + TF);
  assert(checkContinuity({ bars: oneGap, fromTs: from, toTs: from + 3 * TF, tfMs: TF, maxMissing: 1 }).ok === true, 'one missing bar is allowed');
  const twoGap = full.filter((b) => b.t !== from + TF && b.t !== from + 2 * TF);
  const cg = checkContinuity({ bars: twoGap, fromTs: from, toTs: from + 3 * TF, tfMs: TF, maxMissing: 1 });
  assert(cg.ok === false && cg.missing === 2, 'two missing bars are refused');
}

// 3. Signal generation: causal entry after signal bar, no lookahead, no backfill, exact cost.
function synthBars({ pivotHighIdx = 30, total = 800, baseT = Date.UTC(2026, 0, 1, 0, 0, 0) } = {}) {
  const bars = [];
  for (let i = 0; i < total; i++) {
    let c = 100 + i * 0.01;
    let h = c + 0.5;
    let l = c - 0.5;
    if (i === pivotHighIdx) { c = 130; h = 140; l = 129.5; }
    bars.push({ t: baseT + i * TF, o: c - 0.1, h, l, c, v: 1 });
  }
  return bars;
}

{
  const baseT = Date.UTC(2026, 0, 1, 0, 0, 0);
  const bars = synthBars({ pivotHighIdx: 30, total: 800, baseT });
  const spec = { ...FORWARD_SPEC, startTs: baseT + 310 * TF, windowEndTs: baseT + 790 * TF, tfMs: TF };
  const now = baseT + 800 * TF;
  const trades = generateForwardSignals(bars, spec, now);
  assert(trades.length >= 1, `synthetic 49-day high pivot produces a trade (got ${trades.length})`);
  const tr = trades[0];
  const targetTs = baseT + 30 * TF + 49 * DAY;
  const expectedSignalIdx = Math.ceil((targetTs - 2 * TF - baseT) / TF);
  assert(tr.signalIdx === expectedSignalIdx, 'signal bar is the first bar inside the ±2-bar target window');
  assert(tr.entryIdx === tr.signalIdx + 1, 'entry is at the next bar after the signal bar (no lookahead)');
  assert(tr.dir === -1, 'pivot high gives a short trade');
  assert(Date.parse(tr.entryAt) >= spec.startTs, 'no trade enters before the pre-registered start time');
  assert(tr.exitIdx === tr.entryIdx + spec.holdBars, 'exit is exactly holdBars after entry');
  assert(tr.entryPrice === bars[tr.entryIdx].o && tr.exitPrice === bars[tr.exitIdx].o, 'entry and exit are next-bar open prices');
  const gross = spec.notionalUsd * tr.dir * (tr.exitPrice / tr.entryPrice - 1);
  assert(Math.abs(tr.netPnlUsd - (gross - spec.notionalUsd * 0.002)) < 0.02, 'net P&L deducts 20 bps round-trip cost');
  assert(tr.pivotKnownAt <= tr.signalAt, 'pivot is confirmed on or before the signal bar');
}

// 4. No backfill: pushing startTs forward removes trades that already entered.
{
  const baseT = Date.UTC(2026, 0, 1, 0, 0, 0);
  const bars = synthBars({ pivotHighIdx: 30, total: 800, baseT });
  const spec = { ...FORWARD_SPEC, startTs: baseT + 310 * TF, windowEndTs: baseT + 790 * TF, tfMs: TF };
  const now = baseT + 800 * TF;
  const t1 = generateForwardSignals(bars, spec, now);
  const t2 = generateForwardSignals(bars, { ...spec, startTs: spec.startTs + 100 * TF }, now);
  assert(t2.every((t) => Date.parse(t.entryAt) >= spec.startTs + 100 * TF), 'later start excludes all earlier entries');
  assert(t2.length < t1.length || t1.every((t) => Date.parse(t.entryAt) >= spec.startTs + 100 * TF), 'backfill is impossible');
}

// 5. Scoring: refuse stale, refuse gap, pass, fail, hard stop, inconclusive.
{
  const trade = (pnl, i) => ({
    netPnlUsd: pnl,
    entryAt: new Date(FORWARD_SPEC.startTs + i * 3 * DAY).toISOString(),
    exitAt: new Date(FORWARD_SPEC.startTs + i * 3 * DAY + 2 * DAY).toISOString(),
  });
  const now = FORWARD_SPEC.startTs + 400 * DAY;
  const staleVerdict = scoreForwardLedger({ trades: [trade(10, 0)], now, spec: FORWARD_SPEC, freshness: { fresh: false, reason: 'stale' } });
  assert(staleVerdict.status === 'refuse_stale' && staleVerdict.scored === false, 'stale data refuses to score');
  const gapVerdict = scoreForwardLedger({ trades: [trade(10, 0)], now, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: false, reason: 'gap' } });
  assert(gapVerdict.status === 'refuse_gap' && gapVerdict.scored === false, 'data gap refuses to score');

  // 30 trades: slight positive returns with small variation -> pass.
  const winTrades = Array.from({ length: 30 }, (_, i) => trade((i % 2 === 0 ? 55 : 45), i));
  const passV = scoreForwardLedger({ trades: winTrades, now, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(passV.status === 'pass' && passV.scored === true, `30 net-positive trades pass (got ${passV.status}: ${passV.reason})`);
  assert(passV.metrics.closedTrades === 30 && passV.metrics.totalNetPnlUsd === 1500, 'metrics count trades and sum net P&L');

  // 30 trades: net negative -> fail.
  const loseTrades = Array.from({ length: 30 }, (_, i) => trade((i % 2 === 0 ? -45 : -55), i));
  const failV = scoreForwardLedger({ trades: loseTrades, now, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(failV.status === 'fail', '30 net-negative trades fail');

  // Hard stop: 10 trades at -200 each = -2000 <= -1500 -> fail before 30 trades.
  const hardStop = Array.from({ length: 10 }, (_, i) => trade(-200, i));
  const hsV = scoreForwardLedger({ trades: hardStop, now, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(hsV.status === 'fail' && /hard stop/.test(hsV.reason), 'hard stop fails after 10 trades at -$1,500');

  // 29 trades and window ended -> inconclusive.
  const few = Array.from({ length: 29 }, (_, i) => trade(50, i));
  const incV = scoreForwardLedger({ trades: few, now: FORWARD_SPEC.windowEndTs + DAY, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(incV.status === 'inconclusive', 'window end with < 30 trades is inconclusive, not a pass');

  // 29 trades before window end -> still open.
  const openV = scoreForwardLedger({ trades: few, now: FORWARD_SPEC.startTs + 100 * DAY, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(openV.status === 'open', 'window still open with < 30 trades');

  // 30 positive trades with huge variance -> fails t-stat even though total > 0.
  const noisy = Array.from({ length: 30 }, (_, i) => trade(i === 0 ? 5000 : -150, i));
  const noisyV = scoreForwardLedger({ trades: noisy, now, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(noisyV.status === 'fail' && /t /.test(noisyV.reason), 'noisy positive total fails the t-stat test');

  // Trades before startTs are never scored (no backfill).
  const before = Array.from({ length: 30 }, (_, i) => ({
    netPnlUsd: 100,
    entryAt: new Date(FORWARD_SPEC.startTs - 10 * DAY).toISOString(),
    exitAt: new Date(FORWARD_SPEC.startTs - 8 * DAY).toISOString(),
  }));
  const beforeV = scoreForwardLedger({ trades: before, now, spec: FORWARD_SPEC, freshness: { fresh: true }, continuity: { ok: true } });
  assert(beforeV.metrics.closedTrades === 0 && beforeV.status === 'inconclusive', 'pre-start trades are excluded from scoring');
}

// 6. Spec invariants: forward-only, no promotion, no queue.
{
  assert(FORWARD_SPEC.status === 'forward-test-only' && FORWARD_SPEC.promotionAllowed === false && FORWARD_SPEC.queueAllowed === false, 'spec is forward-test-only with no promotion and no queue');
  assert(FORWARD_SPEC.roundTripCostBps === FORWARD_SPEC.feeBpsPerSide * 2 + FORWARD_SPEC.slippageBpsPerSide * 2, 'round-trip cost = 2 x (fee + slippage)');
  assert(FORWARD_SPEC.minClosedTrades === 30 && FORWARD_SPEC.success.minClosedTrades === 30, 'minimum 30 closed trades');
  assert(FORWARD_SPEC.startTs > Date.UTC(2026, 11, 21, 12, 0, 0), 'start time is after pre-registration (no backfill)');
  assert(normalizeBars([{ t: 2, o: 1, h: 1, l: 1, c: 1 }, { t: 1, o: 1, h: 1, l: 1, c: 1 }, { t: 1, o: 2, h: 2, l: 2, c: 2 }]).length === 2, 'bars are sorted and de-duplicated');
  assert(closedBars([{ t: 0, o: 1, h: 1, l: 1, c: 1 }, { t: TF, o: 1, h: 1, l: 1, c: 1 }], TF + 1, TF).length === 1, 'closed bar filter drops the forming bar');
}

console.log(`\nForward ledger checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
