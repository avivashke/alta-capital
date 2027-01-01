import test from 'node:test';
import assert from 'node:assert/strict';
import { stopForCoin, positionSnapshot, fillToRawTrade, enrichShadowPosition, positionKey } from '../copy_traders/invo_poll.mjs';

test('stopForCoin picks the protective trigger order for the side', () => {
  const orders = [
    { coin: 'BTC', isTrigger: true, side: 'A', triggerPx: '90000' },
    { coin: 'BTC', isTrigger: true, side: 'A', triggerPx: '88000' },
    { coin: 'BTC', isTrigger: false, side: 'A', triggerPx: '95000' },
    { coin: 'ETH', isTrigger: true, side: 'A', triggerPx: '3000' },
  ];
  assert.equal(stopForCoin(orders, 'BTC', 'long'), 90000);
  assert.equal(stopForCoin(orders, 'BTC', 'short'), null);
  assert.equal(stopForCoin([], 'BTC', 'long'), null);
});

test('positionSnapshot keeps only non-zero positions with side from sign', () => {
  const state = { assetPositions: [
    { position: { coin: 'BTC', szi: '-0.5', entryPx: '90000', leverage: { value: 10 }, liquidationPx: '99000', unrealizedPnl: '100', marginUsed: '4500' } },
    { position: { coin: 'ETH', szi: '0', entryPx: '3000', leverage: { value: 5 }, liquidationPx: null, unrealizedPnl: '0', marginUsed: '0' } },
  ] };
  const rows = positionSnapshot(state);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].side, 'short');
  assert.equal(rows[0].size, 0.5);
});

test('fillToRawTrade maps openings only, carrying the stop through for the SL gate', () => {
  const open = fillToRawTrade({ dir: 'Open Long', coin: 'BTC', px: '90000', hash: '0xabc', tid: 7, time: 1767225600000 }, 88000);
  assert.equal(open.side, 'long');
  assert.equal(open.stopLoss, 88000);
  const noStop = fillToRawTrade({ dir: 'Open Short', coin: 'ETH', px: '3000', hash: '0xdef', tid: 8, time: 1767225600000 }, null);
  assert.equal(noStop.stopLoss, null); // no ctx either: lib must reject this as REJECTED_NO_STOP (no rule-stop inputs)
  assert.equal(fillToRawTrade({ dir: 'Close Long', coin: 'BTC', px: '1' }, 1), null);
});

test('fillToRawTrade carries leverage/liquidation context for the Alta rule stop', () => {
  const open = fillToRawTrade({ dir: 'Open Long', coin: 'BTC', px: '90000', hash: '0x1', tid: 9, time: 1767225600000 }, null, { leverage: 10, liquidationPx: 80000 });
  assert.equal(open.leverage, 10);
  assert.equal(open.liquidationPx, 80000);
});

test('enrichShadowPosition attaches the Alta rule stop when the trader rests none', () => {
  const row = { coin: 'BTC', side: 'long', size: 1, entryPrice: 100, leverage: 10, liquidationPx: 85, unrealizedPnl: 0, marginUsed: 10 };
  const e = enrichShadowPosition(row, null, 99);
  assert.equal(e.mirrorStatus, 'MIRRORED_WITH_ALTA_STOP');
  assert.equal(e.stopSource, 'ALTA_RULE');
  assert.equal(e.stopLoss, 95);
  assert.equal(e.stopCrossed, false);
  const crossed = enrichShadowPosition(row, null, 94);
  assert.equal(crossed.stopCrossed, true); // poll closes this in the book at the stop
});

test('enrichShadowPosition prefers the trader stop, rejects only when no stop is computable', () => {
  const row = { coin: 'ETH', side: 'short', size: 2, entryPrice: 100, leverage: 10, liquidationPx: 130, unrealizedPnl: 0, marginUsed: 20 };
  const withTrader = enrichShadowPosition(row, 108, 99);
  assert.equal(withTrader.stopSource, 'TRADER_STOP');
  assert.equal(withTrader.stopLoss, 108);
  const bare = enrichShadowPosition({ ...row, leverage: 0, liquidationPx: null }, null, 99);
  assert.equal(bare.mirrorStatus, 'REJECTED_NO_STOP');
  assert.equal(bare.rejectReason, 'MISSING_STOP_INPUTS');
  assert.equal(positionKey(row), 'ETH|short|100');
});
