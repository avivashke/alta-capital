// Regression checks for the central risk engine (stage 3).
// Run: node scripts/test_risk_engine.mjs
import assert from 'node:assert/strict';
import { PaperPortfolio, positionKey } from '../src/paper_portfolio.js';
import { evaluateTradeRisk, applyConsistentLoserRule, applyTimeReviewRule, RISK_ENGINE } from '../src/risk_engine.js';
import { ensureHub, createBook, riskPortfolioForState, MAIN_BOOK_ID } from '../src/portfolio_hub.js';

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
  pf.cash = initial;
  return pf;
}
const NOW = Date.parse('2026-12-20T12:00:00Z');

function baseArgs(over = {}) {
  const pf = over.pf || freshPf(10000);
  const state = over.state || { settings: {}, risk: { day: '2026-12-20', dayStartEquity: 10000 } };
  return {
    state, pf, symbol: 'BTCUSDT', dir: 1, price: 100, stopDist: 2,
    riskPerTrade: 0.01, livePrices: { BTCUSDT: 100 }, now: NOW, ...over,
  };
}

check('normal entry is allowed and sized by risk % / stop distance', () => {
  // stop distance 8% of price: risk 1% of 10000 = 100 => qty 100/8 = 12.5
  const r = evaluateTradeRisk(baseArgs({ stopDist: 8 }));
  assert.equal(r.allow, true, r.reason);
  assert.equal(r.quantity, 12.5);
  assert.equal(r.riskAmount, 100);
  assert.equal(r.riskPct, 1);
});

check('kill switch blocks new entries', () => {
  const state = { settings: {}, risk: { day: '2026-12-20', dayStartEquity: 10000 }, brokerRouter: { killSwitch: { active: true, reason: 'manual' } } };
  const r = evaluateTradeRisk(baseArgs({ state }));
  assert.equal(r.allow, false);
  assert.equal(r.code, 'kill_switch');
});

check('daily loss limit blocks new entries after -2% on the day', () => {
  const pf = freshPf(9700);
  const state = { settings: {}, risk: { day: '2026-12-20', dayStartEquity: 10000 } };
  const r = evaluateTradeRisk(baseArgs({ pf, state }));
  assert.equal(r.allow, false);
  assert.equal(r.code, 'daily_loss');
  assert.ok(r.dailyPnlPct <= -2.5, `daily ${r.dailyPnlPct}`);
});

check('drawdown stop blocks new entries at -20% from peak', () => {
  const pf = freshPf(9500);
  pf.equityHistory = [{ at: NOW - 1000, equity: 12000 }];
  const state = { settings: {}, risk: { day: '2026-12-20', dayStartEquity: 9500 } };
  const r = evaluateTradeRisk(baseArgs({ pf, state }));
  assert.equal(r.allow, false);
  assert.equal(r.code, 'drawdown_stop');
});

check('single-symbol exposure cap blocks an over-concentrated symbol', () => {
  const pf = freshPf(10000);
  pf.buy({ symbol: 'BTCUSDT', price: 100, quantity: 26, dir: 1, deskId: 'd1', stopLoss: 90, takeProfit: 120 });
  pf.cash = 10000 - 2600;
  const r = evaluateTradeRisk(baseArgs({ pf }));
  assert.equal(r.allow, false);
  assert.equal(r.code, 'symbol_exposure');
});

check('open-position cap blocks the 13th position', () => {
  const pf = freshPf(100000);
  for (let i = 0; i < RISK_ENGINE.maxOpenPositions; i++) {
    pf.buy({ symbol: `SYM${i}USDT`, price: 10, quantity: 1, dir: 1, deskId: `d${i}`, stopLoss: 9, takeProfit: 12 });
  }
  const r = evaluateTradeRisk(baseArgs({ pf, symbol: 'NEWUSDT', price: 10, stopDist: 0.2 }));
  assert.equal(r.allow, false);
  assert.equal(r.code, 'max_positions');
});

check('order is capped so the new symbol stays inside the symbol exposure cap', () => {
  const pf = freshPf(10000);
  pf.buy({ symbol: 'BTCUSDT', price: 100, quantity: 20, dir: 1, deskId: 'd1', stopLoss: 90, takeProfit: 120 });
  pf.cash = 8000;
  // room = 25% of 10000 - 2000 = 500 notional => 5 units at price 100
  const r = evaluateTradeRisk(baseArgs({ pf }));
  assert.equal(r.allow, true, r.reason);
  assert.ok(r.quantity <= 5 + 1e-9, `qty ${r.quantity}`);
});

check('consistent loser with 6 losing trades gets its risk halved', () => {
  const desk = { liveTrades: Array.from({ length: 6 }, () => ({ pct: -0.4 })), livePnl: -2.4, riskPerTrade: 0.01 };
  const res = applyConsistentLoserRule(desk, NOW);
  assert.equal(res.action, 'shrink');
  assert.ok(Math.abs(res.riskPerTrade - 0.005) < 1e-12, `risk ${res.riskPerTrade}`);
});

check('loser that is already at the risk floor is paused after the shrink window', () => {
  const desk = { liveTrades: Array.from({ length: 6 }, () => ({ pct: -0.4 })), livePnl: -2.4, riskPerTrade: 0.0025, riskShrunkAt: NOW - 25 * 3600 * 1000 };
  const res = applyConsistentLoserRule(desk, NOW);
  assert.equal(res.action, 'pause');
});

check('recently shrunk loser at the floor is not paused immediately', () => {
  const desk = { liveTrades: Array.from({ length: 6 }, () => ({ pct: -0.4 })), livePnl: -2.4, riskPerTrade: 0.0025, riskShrunkAt: NOW - 3600 * 1000 };
  const res = applyConsistentLoserRule(desk, NOW);
  assert.equal(res.action, 'keep');
});

check('losing desk below -3% live PnL is paused even with few trades', () => {
  const desk = { liveTrades: Array.from({ length: 6 }, () => ({ pct: -0.6 })), livePnl: -3.6, riskPerTrade: 0.01 };
  const res = applyConsistentLoserRule(desk, NOW);
  assert.equal(res.action, 'pause');
});

check('profitable desk keeps its risk', () => {
  const desk = { liveTrades: [{ pct: 2 }, { pct: -0.5 }, { pct: 1.5 }, { pct: 0.8 }, { pct: -0.3 }, { pct: 2.1 }], livePnl: 5.6, riskPerTrade: 0.01 };
  const res = applyConsistentLoserRule(desk, NOW);
  assert.equal(res.action, 'keep');
});

check('time review pauses a live desk with 0 closes after 14 days', () => {
  const desk = { liveSince: NOW - 14 * 86400000, liveTrades: [], livePnl: -2.4 };
  const book = { initialBalance: 10000, stats: { equity: 9760, peak: 10000, ddPct: 2.4 } };
  const res = applyTimeReviewRule(desk, book, NOW);
  assert.equal(res.action, 'pause');
  assert.equal(res.code, 'time_review');
});

check('time review pauses a live desk at 3% book drawdown even before 14 days', () => {
  const desk = { liveSince: NOW - 2 * 86400000, liveTrades: [], livePnl: -3.1 };
  const book = { initialBalance: 10000, stats: { equity: 9690, peak: 10000, ddPct: 3.1 } };
  const res = applyTimeReviewRule(desk, book, NOW);
  assert.equal(res.action, 'pause');
  assert.equal(res.code, 'book_dd_review');
});

check('time review keeps a young desk and a 14-day desk with 6 closes', () => {
  const book = { initialBalance: 10000, stats: { equity: 9800, peak: 10000, ddPct: 2.0 } };
  const young = applyTimeReviewRule({ liveSince: NOW - 8 * 86400000, liveTrades: [] }, book, NOW);
  assert.equal(young.action, 'keep');
  const traded = applyTimeReviewRule({ liveSince: NOW - 14 * 86400000, liveTrades: Array.from({ length: 6 }, () => ({ pct: -0.2 })) }, book, NOW);
  assert.equal(traded.action, 'keep');
});

check('main_50k baseline allows entries while legacy 96% drawdown book would block', () => {
  const state = { settings: {}, portfolioHub: null, risk: { day: '2026-12-20', dayStartEquity: 49226 } };
  ensureHub(state);
  const book = createBook(state, { id: MAIN_BOOK_ID, name: 'test', kind: 'main', initial: 50000 });
  book.pf.cash = 49226;
  book.stats = { ...book.stats, peak: 51125, equity: 49226, ddPct: 3.71 };
  book.marks.ETHUSDT = 1504.66;
  const riskBook = riskPortfolioForState(state, { ETHUSDT: 1504.66 });
  assert.ok(riskBook && riskBook.pf, 'main book risk portfolio must exist');
  const allowed = evaluateTradeRisk(baseArgs({ state, pf: riskBook.pf, symbol: 'ETHUSDT', price: 1504.66, stopDist: 60, livePrices: riskBook.marks }));
  assert.equal(allowed.allow, true, allowed.reason);
  assert.ok(allowed.drawdownPct < 5, `dd ${allowed.drawdownPct}`);
  const legacy = freshPf(100000);
  legacy.cash = 2346;
  legacy.equityHistory = [{ at: NOW - 1000, equity: 100000 }];
  const blocked = evaluateTradeRisk(baseArgs({ state: { settings: {}, risk: {} }, pf: legacy, symbol: 'ETHUSDT', price: 1504.66, stopDist: 60, livePrices: { ETHUSDT: 1504.66 } }));
  assert.equal(blocked.allow, false);
  assert.equal(blocked.code, 'drawdown_stop');
});

console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
