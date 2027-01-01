import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyTier, validateTrader, normalizeMirroredTrade, applyFriction, tradePnlPct, evaluateGate, VERIFICATION_LEVELS, computeAltaStop, stopCrossed, buildStopExit, ALTA_STOP_POLICY } from '../copy_traders/lib.mjs';

const registry = JSON.parse(fs.readFileSync(new URL('../copy_traders/registry.json', import.meta.url), 'utf8'));

test('every registry entry validates and its tier matches classifyTier', () => {
  assert.ok(registry.traders.length >= 5);
  for (const t of registry.traders) assert.deepEqual(validateTrader(t), [], t.id);
});

test('unverified traders are watchlist tier W and cannot be mirrored', () => {
  const yt = registry.traders.find((t) => t.id === 'yt-ict-huddleston');
  assert.equal(classifyTier(yt), 'W');
  assert.equal(yt.mirrorMode, 'none');
});

test('broker-certified and dual-verified are tier A; platform-tracked without real-funds cert is B', () => {
  assert.equal(classifyTier({ verificationLevel: VERIFICATION_LEVELS.BROKER_CERTIFIED }), 'A');
  assert.equal(classifyTier({ verificationLevel: VERIFICATION_LEVELS.THIRD_PARTY_DUAL_VERIFIED }), 'A');
  assert.equal(classifyTier({ verificationLevel: VERIFICATION_LEVELS.PLATFORM_TRACKED, tosCertified: false }), 'B');
  assert.equal(classifyTier({ verificationLevel: VERIFICATION_LEVELS.PLATFORM_TRACKED, tosCertified: true }), 'A');
});

test('a mirrored trade with no stop and no rule-stop inputs is rejected, never opened', () => {
  // Aviv 2027-01-01 policy: REJECTED_NO_STOP now applies ONLY when even the
  // Alta rule stop cannot be computed (no leverage, no usable liquidation).
  const trader = { id: 'x', bookId: 'b' };
  const res = normalizeMirroredTrade({ symbol: 'EURUSD', side: 'long', entryPrice: 1.1, exitPrice: 1.12 }, trader);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'REJECTED_NO_STOP');
  assert.equal(res.detail, 'MISSING_STOP_INPUTS');
});

test('Alta stop policy: leverage term is half the leverage-implied liquidation distance', () => {
  const r = computeAltaStop({ side: 'long', entryPrice: 100, leverage: 10, liquidationPx: null });
  assert.equal(r.ok, true);
  assert.equal(r.basis, 'LEVERAGE');
  assert.equal(r.stopLoss, 95); // 0.5/10 = 5% below entry
  assert.equal(r.distancePct, 5);
  assert.equal(ALTA_STOP_POLICY.version, 'alta-stop-v1');
});

test('Alta stop policy: liquidation cap binds when liquidation is closer than the leverage term', () => {
  const r = computeAltaStop({ side: 'short', entryPrice: 100, leverage: 10, liquidationPx: 104 });
  assert.equal(r.ok, true);
  assert.equal(r.basis, 'LIQUIDATION_CAP');
  assert.equal(r.stopLoss, 102); // halfway to liquidation, not the 5% leverage term (105)
});

test('Alta stop policy: wrong-side liquidation price is ignored for the cap, leverage still computes', () => {
  // Seen live on Hyperliquid cross-margin accounts (liquidationPx is account-wide).
  const r = computeAltaStop({ side: 'short', entryPrice: 100, leverage: 10, liquidationPx: 97 });
  assert.equal(r.ok, true);
  assert.equal(r.basis, 'LEVERAGE');
  assert.equal(r.stopLoss, 105);
  assert.equal(r.liquidationWrongSide, true);
});

test('Alta stop policy: no leverage and no usable liquidation -> cannot compute', () => {
  assert.equal(computeAltaStop({ side: 'long', entryPrice: 100 }).ok, false);
  assert.equal(computeAltaStop({ side: 'short', entryPrice: 100, liquidationPx: 90 }).reason, 'MISSING_STOP_INPUTS');
  assert.equal(computeAltaStop({ side: 'long', entryPrice: 0, leverage: 10 }).reason, 'MISSING_ENTRY_PRICE');
});

test('no trader stop -> mirrored with the Alta rule stop attached (MIRRORED_WITH_ALTA_STOP)', () => {
  const trader = { id: 'x', bookId: 'b' };
  const res = normalizeMirroredTrade({ symbol: 'BTC', side: 'long', entryPrice: 100, leverage: 10, liquidationPx: 85 }, trader);
  assert.equal(res.ok, true);
  assert.equal(res.trade.mirrorStatus, 'MIRRORED_WITH_ALTA_STOP');
  assert.equal(res.trade.stopSource, 'ALTA_RULE');
  assert.equal(res.trade.stopLoss, 95); // min(5% leverage term, 7.5% liquidation cap)
  assert.equal(res.trade.exitMode, 'METHOD_EXIT'); // no trader TP: trader's close is the exit, Alta stop is the only price exit
});

test('trader stop takes precedence over the Alta rule stop', () => {
  const trader = { id: 'x', bookId: 'b' };
  const res = normalizeMirroredTrade({ symbol: 'BTC', side: 'long', entryPrice: 100, stopLoss: 92, leverage: 10, liquidationPx: 85 }, trader);
  assert.equal(res.ok, true);
  assert.equal(res.trade.stopSource, 'TRADER_STOP');
  assert.equal(res.trade.mirrorStatus, 'MIRRORED_WITH_TRADER_STOP');
  assert.equal(res.trade.stopLoss, 92);
});

test('stopCrossed and buildStopExit close an Alta-stop position at the stop, with friction', () => {
  assert.equal(stopCrossed({ side: 'long', stopLoss: 95, marketPrice: 94.5 }), true);
  assert.equal(stopCrossed({ side: 'long', stopLoss: 95, marketPrice: 96 }), false);
  assert.equal(stopCrossed({ side: 'short', stopLoss: 105, marketPrice: 105 }), true);
  assert.equal(stopCrossed({ side: 'short', stopLoss: 105, marketPrice: null }), false);
  const closed = buildStopExit({ side: 'long', entryPrice: 100, exitPrice: null, stopLoss: 95, stopSource: 'ALTA_RULE' }, { frictionBps: 10, at: '2027-01-01T00:00:00.000Z' });
  assert.equal(closed.exitReason, 'ALTA_STOP_EXIT');
  assert.equal(closed.exitPrice, 95);
  assert.ok(closed.pnlPct < -5); // stop loss plus friction
});

test('a mirrored trade with stop on the wrong side is rejected', () => {
  const trader = { id: 'x', bookId: 'b' };
  const res = normalizeMirroredTrade({ symbol: 'EURUSD', side: 'long', entryPrice: 1.1, stopLoss: 1.12, takeProfit: 1.15 }, trader);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'REJECTED_STOP_WRONG_SIDE');
});

test('method-exit copy (no TP) is allowed only with a stop present', () => {
  const trader = { id: 'x', bookId: 'b' };
  const res = normalizeMirroredTrade({ symbol: 'EURUSD', side: 'short', entryPrice: 1.1, exitPrice: 1.09, stopLoss: 1.115 }, trader);
  assert.equal(res.ok, true);
  assert.equal(res.trade.exitMode, 'METHOD_EXIT');
  assert.equal(res.trade.demoOnly, true);
});

test('friction turns a scratch trade into a small loss', () => {
  const t = applyFriction({ side: 'long', entryPrice: 100, exitPrice: 100 }, 10);
  assert.ok(tradePnlPct(t) < 0);
});

test('graduation gate needs n>=30, >=30 days, net>0 and both significance checks', () => {
  const startedAt = new Date(Date.now() - 40 * 86400000).toISOString();
  const winners = Array.from({ length: 30 }, () => applyFriction({ side: 'long', entryPrice: 100, exitPrice: 101 }, 10));
  const g1 = evaluateGate(winners, { startedAt, placeboP: 0.01, bhQ: 0.01 });
  assert.equal(g1.pass, true);
  assert.equal(g1.graduation, 'demo_only');
  const g2 = evaluateGate(winners.slice(0, 29), { startedAt, placeboP: 0.01, bhQ: 0.01 });
  assert.equal(g2.pass, false);
  const g3 = evaluateGate(winners, { startedAt, placeboP: null, bhQ: null });
  assert.equal(g3.pass, false); // no significance evidence, no graduation
});
