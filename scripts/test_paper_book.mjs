// Regression checks for the bleeding fix (stage 2/3): per-desk positions,
// real-price-only closes, no duplicate closes, hub lot isolation.
// Run: node scripts/test_paper_book.mjs
import assert from 'node:assert/strict';
import { PaperPortfolio, positionKey } from '../src/paper_portfolio.js';
import { quotes, realLastPrice } from '../src/market.js';
import {
  ensureHub, ensureDeskBook, hubOnDeskOpen, hubOnDeskClose, closeBookPosition,
  MAIN_BOOK_ID, bootstrapBooks,
} from '../src/portfolio_hub.js';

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

function freshPf(initial = 10000) {
  const pf = new PaperPortfolio({ initialBalance: initial });
  pf.isActive = true;
  return pf;
}

// --- 1. Two desks on the same symbol never share one position -----------------
check('two desks on BTCUSDT hold separate positions and one close leaves the other intact', () => {
  const pf = freshPf(10000);
  const a = pf.buy({ symbol: 'BTCUSDT', price: 50000, quantity: 0.04, dir: -1, deskId: 'desk_a', stopLoss: 52500, takeProfit: 45000 });
  const b = pf.buy({ symbol: 'BTCUSDT', price: 50000, quantity: 0.02, dir: -1, deskId: 'desk_b', stopLoss: 52500, takeProfit: 45000 });
  assert.ok(a.success && b.success);
  assert.ok(pf.positions[positionKey('BTCUSDT', 'desk_a')], 'desk a keyed position');
  assert.ok(pf.positions[positionKey('BTCUSDT', 'desk_b')], 'desk b keyed position');
  assert.equal(Object.keys(pf.positions).length, 2);

  const closeA = pf.sell({ symbol: 'BTCUSDT', price: 48000, quantity: 0.04, deskId: 'desk_a', key: positionKey('BTCUSDT', 'desk_a') });
  assert.ok(closeA.success);
  assert.equal(pf.positions[positionKey('BTCUSDT', 'desk_a')], undefined);
  assert.equal(pf.positions[positionKey('BTCUSDT', 'desk_b')].quantity, 0.02, 'desk b untouched');
  // Short profit: (50000-48000)*0.04 = 80 before fees
  assert.ok(closeA.trade.realizedPnL > 70 && closeA.trade.realizedPnL < 80, `pnl ${closeA.trade.realizedPnL}`);
});

check('desk B close after desk A close still works and only removes its own quantity', () => {
  const pf = freshPf(10000);
  pf.buy({ symbol: 'ETHUSDT', price: 2000, quantity: 1, dir: 1, deskId: 'desk_a', stopLoss: 1800, takeProfit: 2400 });
  pf.buy({ symbol: 'ETHUSDT', price: 2000, quantity: 2, dir: 1, deskId: 'desk_b', stopLoss: 1800, takeProfit: 2400 });
  pf.sell({ symbol: 'ETHUSDT', price: 2100, quantity: 1, deskId: 'desk_a' });
  const res = pf.sell({ symbol: 'ETHUSDT', price: 2100, quantity: 2, deskId: 'desk_b' });
  assert.ok(res.success);
  assert.equal(Object.keys(pf.positions).length, 0);
});

// --- 2. Legacy bare-symbol desk positions migrate on firm rehydrate -----------
check('legacy symbol-keyed desk position migrates to symbol@desk when asked', () => {
  const legacy = freshPf(10000).toJSON();
  legacy.positions = { BTCUSDT: { quantity: 0.1, averageEntryPrice: 40000, feePaid: 1, dir: 1, openedAt: 1, deskId: 'desk_x' } };
  const firmPf = freshPf(10000);
  firmPf.fromJSON(legacy, { migrateDeskKeys: true });
  assert.ok(firmPf.positions[positionKey('BTCUSDT', 'desk_x')]);
  assert.equal(firmPf.positions.BTCUSDT, undefined);
  // Hub books do not migrate: their lots stay keyed by trackKey / legacy symbol
  const hubPf = freshPf(10000);
  hubPf.fromJSON(legacy);
  assert.ok(hubPf.positions.BTCUSDT, 'hub keeps legacy symbol key');
});

// --- 3. Opposite direction never silently overwrites a position ---------------
check('opposite-direction buy on the same desk key is rejected without touching cash', () => {
  const pf = freshPf(10000);
  pf.buy({ symbol: 'BTCUSDT', price: 50000, quantity: 0.05, dir: 1, deskId: 'desk_a', stopLoss: 45000, takeProfit: 60000 });
  const cashBefore = pf.cash;
  const res = pf.buy({ symbol: 'BTCUSDT', price: 50000, quantity: 0.05, dir: -1, deskId: 'desk_a', stopLoss: 52500, takeProfit: 45000 });
  assert.equal(res.success, false);
  assert.equal(res.error, 'opposite-position-open');
  assert.equal(pf.cash, cashBefore);
  assert.equal(pf.positions[positionKey('BTCUSDT', 'desk_a')].dir, 1);
});

// --- 4. Placeholder prices are never used for settlement ----------------------
check('realLastPrice rejects synthetic quotes and placeholder base prices', () => {
  delete quotes.NVDA;
  assert.equal(realLastPrice('NVDA'), 0, 'no quote -> 0, not base 140');
  quotes.NVDA = { price: 140, synthetic: true, at: Date.now() };
  assert.equal(realLastPrice('NVDA'), 0, 'synthetic rejected');
  quotes.NVDA = { price: 140, at: Date.now() - 60 * 60 * 1000 };
  assert.equal(realLastPrice('NVDA'), 0, 'stale rejected');
  quotes.NVDA = { price: 187.5, at: Date.now() };
  assert.equal(realLastPrice('NVDA'), 187.5, 'fresh real accepted');
  delete quotes.NVDA;
});

// --- 5. Hub book: two lots on one symbol close independently -------------------
check('hub desk book closes only its own lot when two desks trade the same symbol', () => {
  const state = { desks: [], settings: {} };
  bootstrapBooks(state);
  const deskA = { id: 'desk_a', label: 'A', symbol: 'BTCUSDT', tf: '4h', strategyId: 's', status: 'live', version: 1, lastAudit: { vetoed: false }, metrics: {}, oosMetrics: {} };
  const deskB = { id: 'desk_b', label: 'B', symbol: 'BTCUSDT', tf: '4h', strategyId: 's', status: 'live', version: 1, lastAudit: { vetoed: false }, metrics: {}, oosMetrics: {} };
  state.desks.push(deskA, deskB);
  hubOnDeskOpen(state, deskA, { price: 50000, dir: 1, stopDist: 2000 });
  hubOnDeskOpen(state, deskB, { price: 50000, dir: 1, stopDist: 2000 });
  const bookA = ensureDeskBook(state, deskA);
  const bookB = ensureDeskBook(state, deskB);
  assert.equal(Object.keys(bookA.pf.positions).length, 1, 'book A one position');
  assert.equal(Object.keys(bookB.pf.positions).length, 1, 'book B one position');
  const bKey = Object.keys(bookB.pf.positions)[0];
  const qtyB = bookB.pf.positions[bKey].quantity;
  hubOnDeskClose(state, deskA, 51000, 'signal', 51000);
  assert.equal(Object.keys(bookA.pf.positions).length, 0, 'book A closed');
  const bAfter = bookB.pf.positions[bKey];
  assert.ok(bAfter, 'book B still open');
  assert.ok(Math.abs(bAfter.quantity - qtyB) < 1e-9, 'book B quantity unchanged');
});

// --- 6. Hub main book: two proven desks on one symbol keep their own lots ------
check('main book holds separate lots per desk on the same symbol', () => {
  const state = { desks: [], settings: {} };
  bootstrapBooks(state);
  const base = { symbol: 'ETHUSDT', tf: '4h', strategyId: 's', status: 'live', version: 1, lastAudit: { vetoed: false }, metrics: { profitFactor: 2, trades: 40 }, oosMetrics: { returnPct: 20 } };
  const deskA = { ...base, id: 'desk_a', label: 'A' };
  const deskB = { ...base, id: 'desk_b', label: 'B' };
  state.desks.push(deskA, deskB);
  hubOnDeskOpen(state, deskA, { price: 2000, dir: 1, stopDist: 100 });
  hubOnDeskOpen(state, deskB, { price: 2000, dir: 1, stopDist: 100 });
  const main = state.portfolioHub.books[MAIN_BOOK_ID];
  const keys = Object.keys(main.pf.positions);
  assert.equal(keys.length, 2, `main lots: ${keys.join(',')}`);
  assert.equal(Object.keys(main.track).length, 2);
  hubOnDeskClose(state, deskA, 2100, 'signal', 2100);
  assert.equal(Object.keys(main.pf.positions).length, 1, 'only desk B lot remains');
  assert.ok(main.pf.positions[keys.find((k) => k === 'desk_b')], 'desk B lot still open');
});

// --- 7. Closing a hub book position sells every remaining lot for the symbol ---
check('closeBookPosition closes remaining orphan lots and returns cash to the book', () => {
  const state = { desks: [], settings: {} };
  bootstrapBooks(state);
  const main = state.portfolioHub.books[MAIN_BOOK_ID];
  const cashBefore = main.pf.cash;
  // Orphan position without a track entry
  const pf = new PaperPortfolio({ initialBalance: main.initialBalance });
  pf.fromJSON(main.pf);
  pf.isActive = true;
  pf.buy({ symbol: 'SOLUSDT', price: 100, quantity: 10, dir: 1, key: 'orphan_lot', stopLoss: 90, takeProfit: 120 });
  main.pf = pf.toJSON();
  const res = closeBookPosition(state, MAIN_BOOK_ID, { symbol: 'SOLUSDT', price: 110, reason: 'manual' });
  assert.ok(res.ok, res.reason);
  assert.equal(Object.keys(main.pf.positions).length, 0);
  assert.ok(main.pf.cash > cashBefore, 'cash returned');
});

console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
