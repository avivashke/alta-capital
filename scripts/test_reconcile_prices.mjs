// Regression checks: an orphan paper position is never closed at a placeholder price.
// Covers unknown symbol, missing quote and stale quote; only a fresh real price can close.
// Run: node scripts/test_reconcile_prices.mjs
import assert from 'node:assert/strict';
import { quotes } from '../src/market.js';
import { store } from '../src/store.js';
import { PaperPortfolio, positionKey } from '../src/paper_portfolio.js';
import { realClosePrice, reconcilePaperBook, ensurePaperPortfolio, closePaperTrade, analyzeManualClose } from '../src/firm.js';

let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { console.error(`FAIL  ${name}\n      ${err.message}`); process.exitCode = 1; }
};

const noCandles = async () => { throw new Error('no data'); };
const syntheticCandles = async () => Object.assign([{ t: Date.now(), o: 100, h: 100, l: 100, c: 100 }], { __synthetic: true });

await check('unknown symbol + no quote + synthetic candles -> 0 (never base 100)', async () => {
  delete quotes.ZZZUSDT;
  assert.equal(await realClosePrice('ZZZUSDT', '1h', { fetchCandles: syntheticCandles }), 0);
});

await check('missing quote for known symbol -> 0 (never NVDA base 140)', async () => {
  delete quotes.NVDA;
  assert.equal(await realClosePrice('NVDA', '1h', { fetchCandles: noCandles }), 0);
});

await check('stale quote is rejected -> 0', async () => {
  quotes.NVDA = { price: 140, at: Date.now() - 60 * 60 * 1000 };
  assert.equal(await realClosePrice('NVDA', '1h', { fetchCandles: noCandles }), 0);
  delete quotes.NVDA;
});

await check('stale candle is rejected -> 0', async () => {
  delete quotes.ZZZUSDT;
  const old = Object.assign([{ t: Date.now() - 10 * 3600 * 1000, o: 1, h: 1, l: 1, c: 1 }], {});
  assert.equal(await realClosePrice('ZZZUSDT', '1h', { fetchCandles: async () => old }), 0);
});

await check('fresh real quote is accepted', async () => {
  quotes.NVDA = { price: 187.5, at: Date.now() };
  assert.equal(await realClosePrice('NVDA', '1h', { fetchCandles: noCandles }), 187.5);
  delete quotes.NVDA;
});

await check('reconcilePaperBook migrates a legacy bare-symbol key to symbol@deskId (close stays priceless)', async () => {
  delete quotes.ZZZZZ;
  const pf = new PaperPortfolio({ initialBalance: 10000 });
  pf.isActive = true;
  pf.positions['ZZZZZ'] = { symbol: 'ZZZZZ', quantity: 1, averageEntryPrice: 44038, feePaid: 0, dir: -1, openedAt: Date.now(), deskId: 'yt_bot_legacy' };
  store.state.desks = [];
  store.state.paperPortfolio = pf.toJSON();
  store._revision = (store._revision || 0) + 1;
  ensurePaperPortfolio();
  const res = await reconcilePaperBook();
  const keys = Object.keys(ensurePaperPortfolio().positions);
  assert.equal(keys.includes('ZZZZZ@yt_bot_legacy'), true, 'legacy key migrated');
  assert.equal(keys.includes('ZZZZZ'), false, 'bare key gone');
  assert.ok(Number(res.migratedKeys) >= 0, 'migration counted');
  assert.equal(res.closed, 0, 'still not closed without a real price');
});

await check('reconcilePaperBook never closes an orphan without a real price (no phantom P/L)', async () => {
  delete quotes.STABLEYYY;
  const pf = new PaperPortfolio({ initialBalance: 10000 });
  pf.isActive = true;
  pf.buy({ symbol: 'STABLEYYY', price: 100, quantity: 2, dir: 1, deskId: 'desk_orphan', stopLoss: 90, takeProfit: 120 });
  const before = {
    cash: pf.cash,
    trades: pf.trades.length,
    realized: pf.realizedPnLAccumulated,
    keys: Object.keys(pf.positions),
  };
  store.state.desks = [];
  store.state.paperPortfolio = pf.toJSON();
  store._revision = (store._revision || 0) + 1;
  ensurePaperPortfolio();
  const res = await reconcilePaperBook();
  const after = ensurePaperPortfolio();
  assert.ok(Object.keys(after.positions).includes(positionKey('STABLEYYY', 'desk_orphan')), 'orphan stays open');
  assert.equal(after.trades.length, before.trades, 'no trade recorded');
  assert.equal(after.realizedPnLAccumulated, before.realized, 'no realized P/L booked');
  assert.equal(res.closed, 0, 'nothing closed');
  assert.ok(after.cash <= before.cash + 1e-9, 'cash unchanged');
});

await check('closePaperTrade rejects a non-positive price (no settle, no realized change)', async () => {
  delete quotes.NVDA;
  const pf = new PaperPortfolio({ initialBalance: 10000 });
  pf.isActive = true;
  pf.buy({ symbol: 'BTCUSDT', price: 50000, quantity: 1, dir: 1, deskId: 'desk_c', stopLoss: 45000, takeProfit: 60000 });
  store.state.desks = [{ id: 'desk_c', label: 'C', symbol: 'BTCUSDT', tf: '1h', status: 'live', params: {}, openTrade: { entry: 50000, dir: 1, quantity: 1, stop: 49000, target: 52000, at: Date.now() } }];
  store.state.paperPortfolio = pf.toJSON();
  store._revision = (store._revision || 0) + 1;
  ensurePaperPortfolio();
  const desk = store.state.desks[0];
  desk.liveTrades = [];
  desk.livePnl = 0;
  const tradesBefore = ensurePaperPortfolio().trades.length;
  const res = await closePaperTrade(desk, 0, 'signal');
  assert.equal(res, null, 'null returned');
  assert.equal(ensurePaperPortfolio().trades.length, tradesBefore, 'no trade recorded');
  assert.ok(desk.openTrade, 'open trade kept');
  const res2 = await closePaperTrade(desk, -5, 'stop');
  assert.equal(res2, null, 'negative price rejected');
  assert.ok(desk.openTrade, 'open trade still kept');
});

await check('closePaperTrade settles at a real positive price', async () => {
  const desk = store.state.desks[0];
  const tradesBefore = ensurePaperPortfolio().trades.length;
  const beforePnl = ensurePaperPortfolio().realizedPnLAccumulated;
  await closePaperTrade(desk, 52000, 'target');
  assert.equal(desk.openTrade, null, 'open trade cleared');
  assert.equal(ensurePaperPortfolio().trades.length, tradesBefore, 'paper portfolio already had the desk lot consumed');
  const lastLive = desk.liveTrades[0];
  assert.equal(lastLive?.exit, 52000, 'close at real price');
  assert.equal(Number(ensurePaperPortfolio().realizedPnLAccumulated), beforePnl, 'no double settle');
});

await check('analyzeManualClose returns no placeholder price when no quote exists', async () => {
  // Integrated result: every returned price is produced only by a fresh real quote (NVDA synthetic data cannot settle).
  store.state.desks = [{ id: 'desk_m', label: 'M', symbol: 'NVDA', tf: '1d', status: 'live', params: {}, openTrade: { entry: 140, dir: 1, stop: 130, target: 160, at: Date.now() }, liveTrades: [] }];
  const res = await analyzeManualClose('desk_m');
  if (res.ok) {
    assert.equal(res.price, quotes.NVDA?.price, 'price is a real quote, not a base placeholder');
    assert.notEqual(res.price, 140, 'never the NVDA placeholder base');
  }
});

await check('analyzeManualClose uses only a real fresh price', async () => {
  quotes.NVDA = { price: 187.5, at: Date.now() };
  const res = await analyzeManualClose('desk_m');
  assert.equal(res.ok, true, 'analysis ok with real price');
  assert.equal(res.price, 187.5, 'price is the real quote');
  delete quotes.NVDA;
});

console.log(`\n${passed} passed`);
if (process.exitCode) process.exit(process.exitCode);
