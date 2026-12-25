import test from 'node:test';
import assert from 'node:assert/strict';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { ensureHub, createBook, enforceBookProtection } from '../src/portfolio_hub.js';

function activePf() {
  const pf = new PaperPortfolio({ initialBalance: 10000 });
  pf.activate({ reason: 'test' });
  return pf;
}

test('a paper position cannot open without stop-loss and take-profit', () => {
  const pf = activePf();
  const res = pf.buy({ symbol: 'ETHUSDT', price: 1000, quantity: 1, dir: -1, reason: 'test' });
  assert.equal(res.success, false);
  assert.match(String(res.error), /stop-loss and take-profit required/);
  assert.equal(Object.keys(pf.positions).length, 0);
});

test('a paper position cannot open with stop-loss / take-profit on the wrong side', () => {
  const pf = activePf();
  // Short needs stop above price and target below price.
  const res = pf.buy({
    symbol: 'ETHUSDT', price: 1000, quantity: 1, dir: -1, reason: 'test',
    stopLoss: 900, takeProfit: 1100,
  });
  assert.equal(res.success, false);
  assert.match(String(res.error), /stop-loss and take-profit required/);
  assert.equal(Object.keys(pf.positions).length, 0);
});

test('a paper position opens with valid stop-loss and take-profit and stores both', () => {
  const pf = activePf();
  const res = pf.buy({
    symbol: 'ETHUSDT', price: 1000, quantity: 1, dir: -1, reason: 'test',
    stopLoss: 1050, takeProfit: 900,
  });
  assert.equal(res.success, true);
  const pos = pf.positions.ETHUSDT;
  assert.equal(pos.stopLoss, 1050);
  assert.equal(pos.takeProfit, 900);
});

test('the book guard closes an open position that has no stop-loss / take-profit', () => {
  const state = {};
  ensureHub(state);
  const book = createBook(state, { id: 'test_book', name: 'Test', kind: 'strategy', initial: 10000 });
  // Simulate a legacy unprotected position.
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
  };
  book.pf.cash = 9000;
  book.marks.ETHUSDT = 1005;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: true, closeHits: true });
  assert.equal(report.missing.length, 1);
  assert.equal(report.closedMissing.length, 1);
  assert.equal(report.remainingMissing.length, 0);
  assert.equal(Object.keys(book.pf.positions).length, 0);
  assert.equal(book.track.d1, undefined);
});

test('the book guard enforces a stop-loss hit on a protected short position', () => {
  const state = {};
  ensureHub(state);
  const book = createBook(state, { id: 'test_book2', name: 'Test 2', kind: 'strategy', initial: 10000 });
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
    stopLoss: 1050, takeProfit: 900,
  };
  book.pf.cash = 9000;
  book.marks.ETHUSDT = 1100;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, rr: 2, stopLoss: 1050, takeProfit: 900, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: true, closeHits: true });
  assert.equal(report.stopped.length, 1);
  assert.equal(report.missing.length, 0);
  assert.equal(Object.keys(book.pf.positions).length, 0);
});
