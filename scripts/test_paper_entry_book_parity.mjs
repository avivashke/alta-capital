// Regression test: evaluateTradeRisk and paper execution use the SAME book (main_50k)
// when dir=1 fires, in a TEMP SQLite DB only (zero writes to data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { MAIN_BOOK_ID, riskPortfolioForState, hubOnDeskOpen } from '../src/portfolio_hub.js';
import { evaluateTradeRisk } from '../src/risk_engine.js';
import { validateMarketPrice } from '../src/price_guard.js';
import { logOrder } from '../src/layers.js';

let pass = 0;
let fail = 0;
const t = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log('  PASS', name);
  } catch (err) {
    fail++;
    console.log('  FAIL', name, '-', err.message);
  }
};

const NOW = Date.UTC(2026, 11, 21, 12, 30, 0);

function makeState({ killActive = false } = {}) {
  const legacyPf = new PaperPortfolio({ initialBalance: 100000 });
  legacyPf.activate({ reason: 'legacy_test' });
  legacyPf.cash = 2346.64; // Less than ~$4,134 sized by main_50k

  const mainPf = new PaperPortfolio({ initialBalance: 50000 });
  mainPf.activate({ reason: 'main_50k_test' });
  mainPf.cash = 31304.47;
  mainPf.positions = {
    'BTCUSDT@desk_1d': { symbol: 'BTCUSDT', deskId: 'desk_1d', dir: 1, quantity: 0.3602, averageEntryPrice: 50000, feePaid: 0 },
  };
  return {
    paperPortfolio: legacyPf.toJSON(),
    portfolioHub: {
      books: {
        [MAIN_BOOK_ID]: {
          id: MAIN_BOOK_ID,
          kind: 'main',
          initialBalance: 50000,
          pf: mainPf.toJSON(),
          marks: { ETHUSDT: 1524.29, BTCUSDT: 50000 },
          track: {},
          stats: { closed: 106, wins: 30, peak: 51124.99, fees: 351.43, slip: 497.44, lastSnapAt: NOW },
        },
      },
    },
    brokerRouter: { killSwitch: { active: killActive, reason: killActive ? 'manual_stop' : null } },
    settings: { riskPerTrade: 0.01 },
    risk: {},
  };
}

const desk = {
  id: 'nostro_live_nostro_clone_desk_eth_4h',
  label: 'ETH 4h Breakout',
  symbol: 'ETHUSDT',
  tf: '4h',
  strategyId: 'breakout',
  status: 'live',
  riskPerTrade: 0.01,
  metrics: { returnPct: 12.5, profitFactor: 1.65, maxDrawdownPct: 6.64, trades: 31 },
  oosMetrics: { returnPct: 5.32, profitFactor: 1.28, maxDrawdownPct: 6.64, trades: 31 },
};

await t('dir=1 sized on main_50k fills on main_50k despite legacy $2,346.64 cash and writes temp order_log', async () => {
  const state = makeState({ killActive: false });
  const price = 1524.29;
  const rb = riskPortfolioForState(state, { ETHUSDT: price });
  assert.equal(rb.bookId, MAIN_BOOK_ID);

  const risk = evaluateTradeRisk({
    state, pf: rb.pf, symbol: desk.symbol, dir: 1, price, stopDist: 45, riskPerTrade: desk.riskPerTrade, livePrices: rb.marks, now: NOW,
  });
  assert.equal(risk.allow, true);
  assert.ok(risk.quantity * price > 2346.64, `expected notional > legacy $2346.64, got ${(risk.quantity * price).toFixed(2)}`);

  const hubRes = hubOnDeskOpen(state, desk, { price, dir: 1, stopDist: 45, trendRef: price });
  assert.ok(hubRes?.deskRes?.ok, `desk book should fill: ${JSON.stringify(hubRes?.deskRes)}`);
  assert.ok(hubRes?.mainRes?.ok, `main_50k should fill: ${JSON.stringify(hubRes?.mainRes)}`);
  assert.ok(state.portfolioHub.books[MAIN_BOOK_ID].track[desk.id], 'main_50k track entry created');

  const origCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-orderlog-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  try {
    process.chdir(tmpDir);
    // Verify legacy-mirror cap: main_50k fills full qty, legacy pf mirror is capped to its $2,346.64 cash
    const legacyPf = new PaperPortfolio({ initialBalance: 100000 });
    legacyPf.fromJSON(state.paperPortfolio);
    const execQty = hubRes.mainRes.qty;
    const execPrice = hubRes.mainRes.fill;
    const legacyCapQty = +Math.min(execQty, (legacyPf.cash * 0.95) / (execPrice * (1 + (legacyPf.takerFee || 0.001)))).toFixed(6);
    assert.ok(legacyCapQty < execQty, `legacyCapQty (${legacyCapQty}) must be < main_50k execQty (${execQty})`);
    const mirrorRes = legacyPf.buy({
      symbol: desk.symbol, price: execPrice, quantity: legacyCapQty, timestamp: NOW, isTaker: true, dir: 1, deskId: desk.id, reason: 'open_paper',
      stopLoss: execPrice * 0.9, takeProfit: execPrice * 1.2,
    });
    assert.equal(mirrorRes?.success, true, 'capped legacy mirror buy must succeed without rejecting');
    assert.ok(legacyPf.cash >= 0, `legacy cash must stay >= 0, got ${legacyPf.cash}`);

    const ok = await logOrder({
      intentId: `open:${desk.id}:${NOW}:1`,
      deskId: desk.id,
      symbol: desk.symbol,
      side: 'buy',
      qty: execQty,
      price: execPrice,
      status: 'filled',
      broker: 'paper',
      payload: { dir: 1, strategyId: desk.strategyId, book: 'main_50k' },
      ts: NOW,
    });
    assert.equal(ok, true);
    const db = new DatabaseSync(path.join(tmpDir, 'data', 'alta.db'), { readOnly: true });
    const row = db.prepare(`SELECT desk_id, symbol, side, qty, status, json_extract(payload, '$.book') AS book FROM order_log`).get();
    db.close();
    assert.equal(row.desk_id, desk.id);
    assert.equal(row.symbol, 'ETHUSDT');
    assert.equal(row.side, 'buy');
    assert.equal(row.status, 'filled');
    assert.equal(row.book, 'main_50k');
    assert.ok(Math.abs(row.qty - execQty) < 1e-6, 'order_log qty must match main_50k full fill');
  } finally {
    process.chdir(origCwd);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

await t('killSwitch.active=true still blocks before paper order execution', () => {
  const state = makeState({ killActive: true });
  const rb = riskPortfolioForState(state, { ETHUSDT: 1524.29 });
  const risk = evaluateTradeRisk({
    state, pf: rb.pf, symbol: desk.symbol, dir: 1, price: 1524.29, stopDist: 45, riskPerTrade: desk.riskPerTrade, livePrices: rb.marks, now: NOW,
  });
  assert.equal(risk.allow, false);
  assert.equal(risk.code, 'kill_switch');
});

await t('bad_price / stale price still blocks before paper order execution', () => {
  const state = makeState({ killActive: false });
  const rb = riskPortfolioForState(state, { ETHUSDT: 1524.29 });
  const riskZero = evaluateTradeRisk({
    state, pf: rb.pf, symbol: desk.symbol, dir: 1, price: 0, stopDist: 45, riskPerTrade: desk.riskPerTrade, livePrices: rb.marks, now: NOW,
  });
  assert.equal(riskZero.allow, false);
  assert.equal(riskZero.code, 'bad_price');

  const checkStale = validateMarketPrice({
    symbol: 'ETHUSDT', price: 1524.29, quoteAt: NOW - 7 * 86400_000, tf: '4h', now: NOW, requireTimestamp: true,
  });
  assert.equal(checkStale.valid, false);
  assert.equal(checkStale.blockEntries, true);
});

await t('static trace: src/firm.js executes hubOnDeskOpen first when riskBook.bookId === main_50k', () => {
  const src = fs.readFileSync(new URL('../src/firm.js', import.meta.url), 'utf8');
  assert.ok(src.includes("if (riskBook.bookId === 'main_50k')"), 'main_50k parity branch missing in firm.js');
  assert.ok(src.includes("book: hubRes?.mainRes?.ok ? 'main_50k' : 'desk_book'"), 'order_log book attribution missing in firm.js');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
