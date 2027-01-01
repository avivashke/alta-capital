import test from 'node:test';
import assert from 'node:assert/strict';
import { stopForCoin, positionSnapshot, fillToRawTrade } from '../copy_traders/invo_poll.mjs';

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
  assert.equal(noStop.stopLoss, null); // lib.normalizeMirroredTrade must reject this as REJECTED_NO_STOP
  assert.equal(fillToRawTrade({ dir: 'Close Long', coin: 'BTC', px: '1' }, 1), null);
});
