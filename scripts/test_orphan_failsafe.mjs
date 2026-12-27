import assert from 'node:assert/strict';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { reconcileBookDeterministically } from '../src/reconcile_engine.js';
import { validateMarketPrice, clearLastGoodPrices } from '../src/price_guard.js';
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('PASS', name); } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } };
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0); // Wednesday
const bars = (n = 40, px = 100) => Array.from({ length: n }, (_, i) => ({ t: NOW - (n - i) * 3600_000, o: px, h: px * 1.005, l: px * 0.995, c: px, v: 1 }));
function mk(sym = 'AAPL', dir = 1, desk = 'ghost') {
  const pf = new PaperPortfolio({ initialBalance: 10000 }); pf.activate({ reason: 't' });
  const r = pf.buy({ symbol: sym, price: 100, quantity: 10, dir, deskId: desk, timestamp: NOW - 86400_000, stopLoss: dir < 0 ? 110 : 90, takeProfit: dir < 0 ? 80 : 120 });
  assert.ok(r?.success, 'seed buy ' + JSON.stringify(r));
  return pf;
}
async function run(pf, priceInfo) {
  const cash0 = pf.cash, n0 = pf.trades.length;
  const rep = await reconcileBookDeterministically({ pf, desks: [], resolvePrice: async () => priceInfo, now: NOW, bookId: 't' });
  return { rep, cash0, n0, pf };
}
const held = async (name, info) => t(`FAILSAFE holds, no close on fallback: ${name}`, async () => {
  const { rep, cash0, n0, pf } = await run(mk(), info);
  assert.equal(rep.closedOrphans, 0); assert.equal(rep.flaggedAwaitingPrice, 1);
  assert.equal(pf.trades.length, n0, 'no trade written'); assert.equal(pf.cash, cash0, 'cash untouched');
  const p = Object.values(pf.positions)[0]; assert.ok(p && p.orphanFlagged && p.priceStale);
});
await held('missing price', { price: null });
await held('zero price (halted)', { price: 0, at: NOW, candles: bars() });
await held('negative price', { price: -5, at: NOW, candles: bars() });
await held('NaN price', { price: NaN, at: NOW });
await held('synthetic price', { price: 101, at: NOW, synthetic: true, candles: bars() });
await held('stale quote (30d old)', { price: 101, at: NOW - 30 * 86400_000, candles: bars() });
await held('future clock skew (+1h)', { price: 101, at: NOW + 3600_000, candles: bars() });
await held('implausible +80% spike vs candles', { price: 180, at: NOW, candles: bars() });
await held('missing timestamp', { price: 101, candles: bars() });
await held('delisted (resolver throws)', null);
await t('FAILSAFE resolver exception => held', async () => {
  const pf = mk(); const cash0 = pf.cash;
  const rep = await reconcileBookDeterministically({ pf, desks: [], resolvePrice: async () => { throw new Error('delisted'); }, now: NOW, bookId: 't' });
  assert.equal(rep.closedOrphans, 0); assert.equal(pf.cash, cash0);
});
await t('ORPHAN closes at verified price once, deterministic + idempotent', async () => {
  const { rep, pf } = await run(mk(), { price: 101, at: NOW - 600_000, candles: bars() });
  assert.equal(rep.closedOrphans, 1); assert.equal(Object.keys(pf.positions).length, 0);
  const tr = pf.trades.filter((x) => x.reason === 'orphan_reconcile'); assert.equal(tr.length, 1); assert.equal(tr[0].price, 101);
  const rep2 = await reconcileBookDeterministically({ pf, desks: [], resolvePrice: async () => ({ price: 101, at: NOW, candles: bars() }), now: NOW, bookId: 't' });
  assert.equal(rep2.closedOrphans, 0); assert.equal(pf.trades.filter((x) => x.reason === 'orphan_reconcile').length, 1, 'no double close');
});
await t('cash identity after close: cash == 10000 + realized - fees - tax', async () => {
  const { pf } = await run(mk(), { price: 101, at: NOW - 600_000, candles: bars() });
  const exp = 10000 + pf.realizedPnLAccumulated - pf.taxAccumulated; // realized is net of fees per PaperPortfolio.sell
  assert.ok(Math.abs(pf.cash - exp) < 0.02 || Math.abs(pf.cash - (exp - pf.totalFeesAccumulated)) < 0.02, `cash ${pf.cash} exp ${exp}`);
});
await t('live-desk-owned position is NOT touched', async () => {
  const pf = mk('AAPL', 1, 'd1');
  const rep = await reconcileBookDeterministically({ pf, desks: [{ id: 'd1', status: 'live', symbol: 'AAPL', tf: '1d', openTrade: { dir: 1 } }], resolvePrice: async () => ({ price: 101, at: NOW, candles: bars() }), now: NOW, bookId: 't' });
  assert.equal(rep.closedOrphans, 0); assert.equal(rep.flaggedAwaitingPrice, 0);
});
await t('validateMarketPrice never returns bad price as usablePrice', () => {
  clearLastGoodPrices();
  for (const px of [null, 0, -1, NaN, 'x']) { const c = validateMarketPrice({ symbol: 'AAPL', price: px, quoteAt: NOW, now: NOW, fallbackGoodPrice: 100 }); assert.ok(!c.valid); assert.ok(c.blockExits); assert.ok(c.usablePrice === 100 || c.usablePrice == null); assert.ok(c.priceStale || c.valuationBlocked); }
});
await t('validateMarketPrice accepts clean fresh price', () => {
  const c = validateMarketPrice({ symbol: 'AAPL', price: 100.5, quoteAt: NOW - 60_000, candles: bars(), now: NOW, tf: '1h' }); assert.ok(c.valid && !c.blockExits && c.usablePrice === 100.5);
});
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);

