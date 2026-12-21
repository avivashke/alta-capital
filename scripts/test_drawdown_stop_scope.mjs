// Regression test: drawdown_stop is scoped to main_50k (via riskPortfolioForState),
// never the archived legacy $100k paperPortfolio book.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { MAIN_BOOK_ID, riskPortfolioForState } from '../src/portfolio_hub.js';
import { evaluateTradeRisk, RISK_ENGINE } from '../src/risk_engine.js';

let pass = 0;
let fail = 0;
const test = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('  PASS', name);
  } catch (err) {
    fail++;
    console.log('  FAIL', name, '-', err.message);
  }
};

function makeState({ mainCash = 48500, mainPeak = 50000, legacyCash = 2346.64 } = {}) {
  const legacyPf = new PaperPortfolio({ initialBalance: 100000 });
  legacyPf.activate({ reason: 'legacy_test' });
  legacyPf.cash = legacyCash; // ~97.6% drawdown on archived $100k book
  legacyPf.equityHistory = [{ at: Date.now() - 86400_000, equity: 100000 }, { at: Date.now(), equity: legacyCash }];

  const mainPf = new PaperPortfolio({ initialBalance: 50000 });
  mainPf.activate({ reason: 'main_50k_test' });
  mainPf.cash = mainCash;

  return {
    paperPortfolio: legacyPf.toJSON(),
    portfolioHub: {
      books: {
        [MAIN_BOOK_ID]: {
          id: MAIN_BOOK_ID,
          initialBalance: 50000,
          pf: mainPf.toJSON(),
          marks: { ETHUSDT: 1550 },
          stats: { peak: mainPeak, lastSnapAt: Date.now() },
        },
      },
    },
    brokerRouter: { killSwitch: { active: false, reason: null } },
    settings: {},
    risk: {},
  };
}

const LIVE_DESKS = [
  'nostro_live_nostro_clone_gann_pro_eth_4h',
  'nostro_live_nostro_clone_desk_eth_4h',
];

test('riskPortfolioForState selects main_50k over legacy $100k paperPortfolio', () => {
  const state = makeState();
  const rb = riskPortfolioForState(state, { ETHUSDT: 1550 });
  assert.ok(rb, 'riskBook returned');
  assert.equal(rb.bookId, MAIN_BOOK_ID);
  assert.equal(rb.pf.initialBalance, 50000);
});

for (const deskId of LIVE_DESKS) {
  test(`legacy $100k book at 97.6% DD does NOT trigger drawdown_stop for ${deskId}`, () => {
    const state = makeState({ mainCash: 48350, mainPeak: 50000, legacyCash: 2346.64 }); // main DD = 3.3%
    const rb = riskPortfolioForState(state, { ETHUSDT: 1550 });
    const res = evaluateTradeRisk({
      state,
      pf: rb.pf,
      symbol: 'ETHUSDT',
      dir: 1,
      price: 1550,
      stopDist: 45,
      riskPerTrade: 0.01,
      livePrices: rb.marks,
    });
    assert.equal(res.allow, true, `expected allow=true, got code=${res.code} (${res.reason})`);
    assert.equal(res.code, null);
    assert.ok(res.drawdownPct < 4, `expected main_50k ddPct < 4%, got ${res.drawdownPct}%`);
    assert.ok(res.quantity > 0);
  });
}

test('main_50k breaching maxPortfolioDdPct via stats.peak DOES trigger drawdown_stop', () => {
  const ddTrigger = RISK_ENGINE.maxPortfolioDdPct + 2;
  const mainCash = +(50000 * (1 - ddTrigger / 100)).toFixed(2);
  const state = makeState({ mainCash, mainPeak: 50000, legacyCash: 99000 });
  const rb = riskPortfolioForState(state, { ETHUSDT: 1550 });
  const res = evaluateTradeRisk({
    state,
    pf: rb.pf,
    symbol: 'ETHUSDT',
    dir: 1,
    price: 1550,
    stopDist: 45,
    riskPerTrade: 0.01,
    livePrices: rb.marks,
  });
  assert.equal(res.allow, false);
  assert.equal(res.code, 'drawdown_stop');
});

test('riskPortfolioForState preserves main_50k stats.peak even when equityHistory is empty', () => {
  const state = makeState({ mainCash: 42000, mainPeak: 60000 }); // 30% DD from 60k peak, though < 50k initial
  const rb = riskPortfolioForState(state, { ETHUSDT: 1550 });
  const res = evaluateTradeRisk({
    state,
    pf: rb.pf,
    symbol: 'ETHUSDT',
    dir: 1,
    price: 1550,
    stopDist: 45,
    riskPerTrade: 0.01,
    livePrices: rb.marks,
  });
  assert.equal(res.allow, false);
  assert.equal(res.code, 'drawdown_stop');
  assert.ok(res.drawdownPct >= 29.9);
});

test('static trace: src/firm.js wires riskPortfolioForState into evaluateTradeRisk', () => {
  const src = fs.readFileSync(new URL('../src/firm.js', import.meta.url), 'utf8');
  assert.ok(src.includes('riskPortfolioForState(store.state, livePrices)'), 'riskPortfolioForState call missing in firm.js');
  assert.ok(src.includes('pf: riskBook.pf'), 'pf: riskBook.pf missing in evaluateTradeRisk call');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
