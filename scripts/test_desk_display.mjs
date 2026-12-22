// Regression test: desk paper P/L display uses the desk's own hub book when present.
// Real-data case: yt_bot_financial_freedom_fx_gann_swing_sq9_B showed +70.183% from a
// stale/duplicated liveTrades sum while its book was -4.70% (-$469.96).
// Run: node scripts/test_desk_display.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { deskPaperPnl, deskBookFor, syncDeskLiveFromBook } from '../src/desk_display.js';

let pass = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('PASS', name); }
  catch (e) { console.error('FAIL', name, '-', e.message); process.exitCode = 1; }
}

ok('book result overrides corrupted liveTrades pct sum (real DB row)', () => {
  const db = new DatabaseSync('data/alta.db', { readOnly: true });
  const state = JSON.parse(db.prepare("SELECT state FROM firm_state WHERE id='main'").get().state);
  db.close();
  const desk = (state.desks || []).find((d) => d.id === 'yt_bot_financial_freedom_fx_gann_swing_sq9_B');
  assert.ok(desk, 'desk exists');
  const book = deskBookFor(state, desk);
  assert.ok(book, 'desk hub book exists');
  const out = deskPaperPnl(state, desk);
  assert.equal(out.source, 'book');
  // Stored liveTrades sum is still the inflated +70.183 (state untouched).
  const rawSum = desk.liveTrades.reduce((s, t) => s + Number(t.pct || 0), 0);
  assert.ok(Math.abs(rawSum - 70.183) < 0.01, `stored liveTrades sum ${rawSum}`);
  assert.ok(Math.abs(out.rawPct - 70.183) < 0.01, `rawPct ${out.rawPct}`);
  // Book: equity 9530.04 on 10000 initial -> -4.70%.
  assert.ok(Math.abs(out.pct - (-4.7)) < 0.011, `displayed pct ${out.pct}`);
  assert.ok(Math.abs(out.usd - (-469.96)) < 0.011, `displayed usd ${out.usd}`);
  assert.equal(out.trades, 3);
  assert.equal(out.open, 0);
  assert.ok(Array.isArray(out.curve), 'curve attached');
});

ok('stale and duplicate liveTrades cannot change the display when a book exists', () => {
  const state = {
    portfolioHub: { books: { desk_d: { initialBalance: 10000, stats: { equity: 9530.04, closed: 3 }, pf: { positions: {}, equityHistory: [{ equity: 10000 }, { equity: 9530.04 }] } } } },
  };
  const desk = {
    id: 'd', livePnl: 70.183,
    liveTrades: [
      { pct: 25.075 }, { pct: 25.075 }, { pct: 13.905 }, { pct: 13.905 }, { pct: -7.777 },
    ],
  };
  const out = deskPaperPnl(state, desk);
  assert.equal(out.source, 'book');
  assert.equal(out.pct, -4.7);
  assert.equal(out.usd, -469.96);
  assert.deepEqual(out.curve, [10000, 9530.04]);
});

ok('truncated 80-char desk book key still resolves', () => {
  const longId = 'yt_bot_' + 'x'.repeat(90);
  const key = `desk_${longId.slice(0, 55)}` + 'tail';
  const state = { portfolioHub: { books: { [key]: { initialBalance: 10000, stats: { equity: 10245.22, closed: 1 }, pf: { positions: {} } } } } };
  const out = deskPaperPnl(state, { id: longId, livePnl: -99 });
  assert.equal(out.source, 'book');
  assert.equal(out.pct, 2.45);
  assert.equal(out.usd, 245.22);
});

ok('desk without a hub book falls back to livePnl', () => {
  const out = deskPaperPnl({ portfolioHub: { books: {} } }, { id: 'no_book', livePnl: 1.5, liveTrades: [{ pct: 1.5 }] });
  assert.equal(out.source, 'liveTrades');
  assert.equal(out.pct, 1.5);
  assert.equal(out.curve, null);
});

const ETH_DESKS = [
  'nostro_live_nostro_clone_gann_pro_eth_4h',
  'nostro_live_nostro_clone_desk_eth_4h',
];

function ethBook(deskId) {
  return {
    initialBalance: 10000,
    stats: { closed: 0, wins: 0, equity: 9759.24 },
    pf: {
      positions: { [`ETHUSDT@${deskId}`]: { symbol: 'ETHUSDT', dir: -1, quantity: 1.3823639391013391 } },
      trades: [{
        id: 'tr_open', timestamp: 1797436914163, symbol: 'ETHUSDT', deskId,
        dir: -1, side: 'SHORT', price: 1314.612365, quantity: 1.3823639391013391,
        notional: 1817.2727272727273, fee: 1.8172727272727274, reason: 'open_desk',
      }],
      equityHistory: [{ t: 1797436914163, equity: 10000 }, { t: 1797901128169, equity: 9759.24 }],
    },
  };
}

ok('both ETH 4h live desks report book values: equity 9759.24, net -240.76, livePnl -2.408 (not 0/0)', () => {
  for (const id of ETH_DESKS) {
    const state = { portfolioHub: { books: { [`desk_${id}`]: ethBook(id) } } };
    const desk = { id, livePnl: 0, liveTrades: [] };
    const before = { livePnl: desk.livePnl, liveTrades: desk.liveTrades.length };
    assert.deepEqual(before, { livePnl: 0, liveTrades: 0 }, `${id} starts 0/0`);
    const res = syncDeskLiveFromBook(state, desk);
    assert.equal(res.source, 'book');
    assert.equal(res.equity, 9759.24);
    assert.equal(res.netUsd, -240.76);
    assert.equal(res.pct, -2.408);
    assert.equal(desk.livePnl, -2.408);
    assert.equal(desk.liveTrades.length, 0);
  }
});

ok('real read-only DB: sync computes the book equity and net for both ETH 4h desks', () => {
  const db = new DatabaseSync('data/alta.db', { readOnly: true });
  const state = JSON.parse(db.prepare("SELECT state FROM firm_state WHERE id='main'").get().state);
  db.close();
  for (const id of ETH_DESKS) {
    const real = (state.desks || []).find((d) => d.id === id);
    assert.ok(real, `${id} exists`);
    const book = deskBookFor(state, real);
    assert.ok(book, `${id} book exists`);
    const expectedNet = Math.round((Number(book.stats.equity) - Number(book.initialBalance)) * 100) / 100;
    const originalPnl = real.livePnl;
    const originalTrades = real.liveTrades.length;
    const copy = { ...real, liveTrades: [...real.liveTrades] };
    const res = syncDeskLiveFromBook(state, copy);
    assert.equal(res.equity, Number(book.stats.equity));
    assert.equal(res.netUsd, expectedNet);
    assert.equal(copy.livePnl, res.pct);
    assert.equal(res.pct, Math.round((expectedNet / Number(book.initialBalance)) * 100 * 1000) / 1000);
    if (Number(book.stats.equity) === 9759.24) {
      assert.equal(res.equity, 9759.24);
      assert.equal(res.netUsd, -240.76);
      assert.equal(res.pct, -2.408);
    }
    // The source desk in the parsed state is not changed by the sync.
    assert.equal(real.livePnl, originalPnl);
    assert.equal(real.liveTrades.length, originalTrades);
    console.log(`  ${id}: before livePnl ${originalPnl} / trades ${originalTrades} -> after livePnl ${copy.livePnl} / trades ${copy.liveTrades.length} / equity ${res.equity} / net ${res.netUsd}`);
  }
});

ok('closed book trades rebuild liveTrades newest first with realized pct', () => {
  const state = { portfolioHub: { books: { desk_d: {
    initialBalance: 10000,
    stats: { closed: 2, wins: 1, equity: 10050.5 },
    pf: {
      positions: {},
      trades: [
        { timestamp: 1000, side: 'BUY', dir: 1, positionKey: 'ETHUSDT@d', price: 100, quantity: 1, notional: 100, reason: 'open_desk' },
        { timestamp: 2000, side: 'SELL', dir: 1, positionKey: 'ETHUSDT@d', price: 110, quantity: 1, notional: 110, realizedPnL: 9.5, reason: 'target' },
        { timestamp: 3000, side: 'BUY', dir: 1, positionKey: 'ETHUSDT@d', price: 110, quantity: 1, notional: 110, reason: 'open_desk' },
        { timestamp: 4000, side: 'SELL', dir: 1, positionKey: 'ETHUSDT@d', price: 105, quantity: 1, notional: 105, realizedPnL: -5.2, reason: 'stop' },
      ],
    },
  } } } };
  const desk = { id: 'd', livePnl: 0, liveTrades: [] };
  const res = syncDeskLiveFromBook(state, desk);
  assert.equal(desk.livePnl, 0.505);
  assert.equal(res.netUsd, 50.5);
  assert.equal(desk.liveTrades.length, 2);
  assert.equal(desk.liveTrades[0].at, 4000);
  assert.equal(desk.liveTrades[0].reason, 'stop');
  assert.ok(desk.liveTrades[0].pct < 0);
  assert.equal(desk.liveTrades[1].at, 2000);
  assert.equal(desk.liveTrades[1].entry, 100);
  assert.equal(desk.liveTrades[1].exit, 110);
  assert.ok(desk.liveTrades[1].pct > 0);
});

ok('desk without a book keeps its old livePnl/liveTrades', () => {
  const desk = { id: 'no_book', livePnl: 1.5, liveTrades: [{ pct: 1.5 }] };
  assert.equal(syncDeskLiveFromBook({ portfolioHub: { books: {} } }, desk), null);
  assert.equal(desk.livePnl, 1.5);
  assert.equal(desk.liveTrades.length, 1);
});

ok('runProofSweep no longer references the out-of-scope candleBook', () => {
  const src = readFileSync('src/proof_sweep.js', 'utf8');
  const start = src.indexOf('export async function runProofSweep');
  const end = src.indexOf('export function proofStateSummary');
  assert.ok(start > 0 && end > start, 'runProofSweep body found');
  const body = src.slice(start, end);
  assert.ok(!body.includes('candleBook'), 'runProofSweep must not use candleBook');
  assert.ok(body.includes('getCandles(desk.symbol'), 'runProofSweep fetches its own shared candles');
  const fullStart = src.indexOf('export async function runFullProofRound');
  assert.ok(src.slice(fullStart).includes('const candleBook = new Map()'), 'runFullProofRound keeps its local candleBook');
});

if (!process.exitCode) console.log(`\n${pass} checks passed`);
