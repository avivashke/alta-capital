// Tests for bounded per-book trade retention and hub save/load round-trips.
// Run: node --no-warnings scripts/test_hub_retention.mjs
import assert from 'node:assert/strict';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { HUB_DEFAULTS, hubTradeLimitFor } from '../src/portfolio_hub.js';

let pass = 0; let fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('PASS:', name); }
  catch (e) { fail++; console.error('FAIL:', name, '-', e.message); }
}

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);

function makePf(tradeLimit) {
  const pf = new PaperPortfolio({ initialBalance: 100000, tradeLimit });
  pf.activate({ reason: 'test' });
  return pf;
}

function tradeTimes(pf, n) {
  for (let i = 0; i < n; i++) {
    const ts = NOW + i * 1000;
    const price = 100 + (i % 5);
    const r1 = pf.buy({ symbol: 'TEST', price, quantity: 1, timestamp: ts, dir: 1, deskId: 'd1', key: 'd1', reason: 'open', stopLoss: price * 0.9, takeProfit: price * 1.2 });
    assert.equal(r1.success, true, 'buy ok');
    const r2 = pf.sell({ symbol: 'TEST', price: price + 1, quantity: 1, timestamp: ts + 500, dir: 1, deskId: 'd1', key: 'd1', reason: 'close' });
    assert.equal(r2.success, true, 'sell ok');
  }
}

t('default PaperPortfolio keeps 500 trade events', () => {
  const pf = makePf();
  assert.equal(pf.tradeLimit, 500);
  tradeTimes(pf, 260); // 520 events
  assert.equal(pf.trades.length, 500);
  const j = pf.toJSON();
  assert.equal(j.trades.length, 500);
  assert.equal(j.tradeLimit, 500);
});

t('raised tradeLimit keeps more events (main book 2000 events = ~1000 closes)', () => {
  assert.equal(hubTradeLimitFor('main'), 2000);
  assert.equal(hubTradeLimitFor('strategy'), 600);
  assert.equal(hubTradeLimitFor('mirror'), 500);
  assert.equal(HUB_DEFAULTS.tradeLimits.main, 2000);
  const pf = makePf(2000);
  tradeTimes(pf, 600); // 1200 events
  assert.equal(pf.trades.length, 1200, '1200 events kept (600 closes > 30 threshold)');
  const j = pf.toJSON();
  assert.equal(j.trades.length, 1200);
  assert.equal(j.tradeLimit, 2000);
});

t('hubTradeLimitFor is bounded by hubCfg.maxTrades', () => {
  assert.equal(hubTradeLimitFor('main', { maxTrades: 120 }), 120);
  assert.equal(hubTradeLimitFor('strategy', { maxTrades: 50 }), 50);
  assert.equal(hubTradeLimitFor('unknown'), 600);
});

t('tradeLimit round-trips through toJSON/fromJSON; old data without tradeLimit keeps default', () => {
  const pf = makePf(2000);
  tradeTimes(pf, 5);
  const j = pf.toJSON();
  const pf2 = new PaperPortfolio({ initialBalance: 100000 });
  pf2.fromJSON(j);
  assert.equal(pf2.tradeLimit, 2000);
  assert.equal(pf2.trades.length, 10);
  const legacy = { ...j };
  delete legacy.tradeLimit;
  const pf3 = new PaperPortfolio({ initialBalance: 100000 });
  pf3.fromJSON(legacy);
  assert.equal(pf3.tradeLimit, 500);
  assert.equal(pf3.trades.length, 10, 'existing events are preserved on load (migration-safe)');
});

t('retention trim only drops the oldest events, newest are kept in order', () => {
  const pf = makePf(6);
  tradeTimes(pf, 5); // 10 events -> keep last 6
  assert.equal(pf.trades.length, 6);
  const ids = pf.trades.map((x) => x.timestamp);
  const sorted = [...ids].sort((a, b) => a - b);
  assert.deepEqual(ids, sorted, 'events remain in time order');
  assert.equal(pf.trades[pf.trades.length - 1].side, 'SELL', 'newest event is kept');
});

t('state size stays bounded: main book max ≈ 2000 events, strategy ≈ 600', () => {
  // 2000 events of ~330 bytes is about 660 KB; strategy 600 is about 200 KB.
  assert.equal(hubTradeLimitFor('main'), 2000);
  assert.ok(hubTradeLimitFor('main') * 400 < 1024 * 1024, 'main book cap under 1 MB of JSON');
  assert.ok(hubTradeLimitFor('strategy') * 400 < 300 * 1024, 'strategy book cap under 300 KB of JSON');
});

console.log(`\nHub retention checks: ${pass} passed, ${fail} failed.`);
if (fail) process.exit(1);
