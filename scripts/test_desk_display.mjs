// Regression test: desk paper P/L display uses the desk's own hub book when present.
// Real-data case: yt_bot_financial_freedom_fx_gann_swing_sq9_B showed +70.183% from a
// stale/duplicated liveTrades sum while its book was -4.70% (-$469.96).
// Run: node scripts/test_desk_display.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { deskPaperPnl, deskBookFor } from '../src/desk_display.js';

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

if (!process.exitCode) console.log(`\n${pass} checks passed`);
