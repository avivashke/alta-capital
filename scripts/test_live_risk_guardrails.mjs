// Regression tests for live-desk risk guardrails:
// (a) killSwitch.active=true blocks BOTH live desks
// (b) stale/missing/bad prices fail closed for BOTH live desks
// (c) risk_log baselineBook is 'main_50k' on both allow and block paths (isolated temp SQLite DB)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { MAIN_BOOK_ID, riskPortfolioForState } from '../src/portfolio_hub.js';
import { evaluateTradeRisk } from '../src/risk_engine.js';
import { validateMarketPrice } from '../src/price_guard.js';
import { logRisk } from '../src/layers.js';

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

const LIVE_DESKS = [
  { id: 'nostro_live_nostro_clone_gann_pro_eth_4h', symbol: 'ETHUSDT', tf: '4h' },
  { id: 'nostro_live_nostro_clone_desk_eth_4h', symbol: 'ETHUSDT', tf: '4h' },
];

const NOW = Date.UTC(2026, 11, 21, 9, 45, 0);
const bars = (px = 1550, n = 40) =>
  Array.from({ length: n }, (_, i) => ({
    t: NOW - (n - i) * 4 * 3600_000,
    o: px, h: px * 1.005, l: px * 0.995, c: px, v: 100,
  }));

function makeState({ killActive = false, killReason = null } = {}) {
  const mainPf = new PaperPortfolio({ initialBalance: 50000 });
  mainPf.activate({ reason: 'test' });
  mainPf.cash = 48500;
  return {
    portfolioHub: {
      books: {
        [MAIN_BOOK_ID]: {
          id: MAIN_BOOK_ID,
          initialBalance: 50000,
          pf: mainPf.toJSON(),
          marks: { ETHUSDT: 1550 },
          stats: { peak: 50000, lastSnapAt: NOW },
        },
      },
    },
    brokerRouter: { killSwitch: { active: killActive, reason: killReason, triggeredAt: killActive ? NOW : null } },
    settings: {},
    risk: {},
  };
}

// (a) killSwitch.active = true blocks BOTH live desks
for (const desk of LIVE_DESKS) {
  await t(`(a) killSwitch.active=true blocks ${desk.id}`, () => {
    const state = makeState({ killActive: true, killReason: 'manual_stop' });
    const rb = riskPortfolioForState(state, { ETHUSDT: 1550 });
    const risk = evaluateTradeRisk({
      state, pf: rb.pf, symbol: desk.symbol, dir: 1, price: 1550, stopDist: 45, riskPerTrade: 0.01, livePrices: rb.marks, now: NOW,
    });
    assert.equal(risk.allow, false);
    assert.equal(risk.code, 'kill_switch');
    assert.equal(risk.quantity, 0);
  });
}

// (b) stale / missing / invalid prices fail closed for BOTH live desks
const badCases = [
  { label: 'missing price', price: null, quoteAt: NOW },
  { label: 'zero price', price: 0, quoteAt: NOW },
  { label: 'negative price', price: -10, quoteAt: NOW },
  { label: 'NaN price', price: NaN, quoteAt: NOW },
  { label: 'synthetic price', price: 1550, quoteAt: NOW, synthetic: true },
  { label: 'stale quote (7d old on 4h)', price: 1550, quoteAt: NOW - 7 * 86400_000 },
  { label: 'future clock skew (+1h)', price: 1550, quoteAt: NOW + 3600_000 },
  { label: 'implausible +80% spike', price: 2790, quoteAt: NOW },
];

for (const desk of LIVE_DESKS) {
  await t(`(b) stale/missing/bad prices fail closed for ${desk.id}`, () => {
    const state = makeState({ killActive: false });
    const rb = riskPortfolioForState(state, { ETHUSDT: 1550 });
    for (const bc of badCases) {
      const check = validateMarketPrice({
        symbol: desk.symbol,
        price: bc.price,
        quoteAt: bc.quoteAt,
        synthetic: !!bc.synthetic,
        candles: bars(1550),
        tf: desk.tf,
        now: NOW,
        requireTimestamp: true,
      });
      assert.equal(check.valid, false, `${bc.label} must fail validateMarketPrice`);
      assert.equal(check.blockEntries, true, `${bc.label} must blockEntries`);
      assert.equal(check.blockExits, true, `${bc.label} must blockExits`);
      if (!(Number(bc.price) > 0)) {
        const risk = evaluateTradeRisk({
          state, pf: rb.pf, symbol: desk.symbol, dir: 1, price: bc.price, stopDist: 45, riskPerTrade: 0.01, livePrices: rb.marks, now: NOW,
        });
        assert.equal(risk.allow, false, `${bc.label} must fail evaluateTradeRisk`);
        assert.equal(risk.code, 'bad_price');
      }
    }
  });
}

// (c) risk_log baselineBook is 'main_50k' on BOTH allow and block paths (isolated temp DB)
await t('(c) logRisk persists baselineBook=main_50k on allow and block paths + firm.js trace', async () => {
  const origCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-risklog-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  try {
    process.chdir(tmpDir);
    const stateAllow = makeState({ killActive: false });
    const rbAllow = riskPortfolioForState(stateAllow, { ETHUSDT: 1550 });
    const dAllow = evaluateTradeRisk({
      state: stateAllow, pf: rbAllow.pf, symbol: 'ETHUSDT', dir: 1, price: 1550, stopDist: 45, riskPerTrade: 0.01, livePrices: rbAllow.marks, now: NOW,
    });
    assert.equal(dAllow.allow, true);
    await logRisk({
      deskId: LIVE_DESKS[0].id,
      symbol: 'ETHUSDT',
      decision: { ...dAllow, baselineBook: rbAllow.bookId || 'main_50k', price: 1550 },
      ts: NOW,
    });

    const stateBlock = makeState({ killActive: true, killReason: 'test_block' });
    const rbBlock = riskPortfolioForState(stateBlock, { ETHUSDT: 1550 });
    const dBlock = evaluateTradeRisk({
      state: stateBlock, pf: rbBlock.pf, symbol: 'ETHUSDT', dir: 1, price: 1550, stopDist: 45, riskPerTrade: 0.01, livePrices: rbBlock.marks, now: NOW + 1,
    });
    assert.equal(dBlock.allow, false);
    await logRisk({
      deskId: LIVE_DESKS[1].id,
      symbol: 'ETHUSDT',
      decision: { ...dBlock, baselineBook: rbBlock.bookId || 'main_50k', price: 1550 },
      ts: NOW + 1,
    });

    const db = new DatabaseSync(path.join(tmpDir, 'data', 'alta.db'), { readOnly: true });
    const rows = db.prepare(`SELECT desk_id, allowed, code, json_extract(snapshot, '$.baselineBook') AS baseline_book FROM risk_log ORDER BY id ASC`).all();
    db.close();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].allowed, 1);
    assert.equal(rows[0].baseline_book, 'main_50k');
    assert.equal(rows[1].allowed, 0);
    assert.equal(rows[1].code, 'kill_switch');
    assert.equal(rows[1].baseline_book, 'main_50k');
  } finally {
    process.chdir(origCwd);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* Windows holds open handle from ensureLayerSchema until exit */ }
  }

  const firmSrc = fs.readFileSync(path.join(origCwd, 'src', 'firm.js'), 'utf8');
  const matches = firmSrc.match(/layerLog\('logRisk',\s*\{[^}]*baselineBook:\s*riskBook\.bookId\s*\|\|\s*'main_50k'/g) || [];
  assert.ok(matches.length >= 2, `expected >= 2 logRisk calls with baselineBook in firm.js, got ${matches.length}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
