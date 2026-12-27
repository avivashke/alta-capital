// Pre-registered cost-to-risk block & gated structural-drag tests
// (reports/profitability-preregistration-2026-12-22.md, B + reports/profitability-candidates-prereg-2026-12-22.md, H1/H2).
import assert from 'node:assert/strict';
import { estimateLiveCostToRisk } from '../src/cost_to_risk.js';
import { venueForSymbol } from '../src/fee_schedule.js';
import { hubOnDeskOpen, syncMirrorBooks, bootstrapBooks, COST_TO_RISK_BLOCK_PCT } from '../src/portfolio_hub.js';

let n = 0;
const ok = (msg) => { n += 1; console.log(`ok ${n} - ${msg}`); };

assert.equal(COST_TO_RISK_BLOCK_PCT, 25);
ok('block threshold is 25%');

// 1. Tiny stop, big price: cost is a large share of 1R -> must block.
const high = estimateLiveCostToRisk({ symbol: 'BTCUSDT', dir: 1, price: 60000, stopDist: 0.5, riskAmount: 10 });
assert.ok(high.costToRiskPct > 25, `expected >25%, got ${high.costToRiskPct}`);
ok(`high-cost order estimates ${high.costToRiskPct}% of 1R`);

// 2. Normal stop: cost is a small share of 1R -> must not block.
const low = estimateLiveCostToRisk({ symbol: 'BTCUSDT', dir: 1, price: 60000, stopDist: 1500, riskAmount: 150 });
assert.ok(low.costToRiskPct <= 25, `expected <=25%, got ${low.costToRiskPct}`);
ok(`normal order estimates ${low.costToRiskPct}% of 1R`);

// 3. Bugfix proof: USD notional ($2,000 on BTCUSDT @ $60,000) derives units = 0.033333 BTC, NOT 2,000 BTC!
const byNotional = estimateLiveCostToRisk({ symbol: 'BTCUSDT', dir: 1, price: 60000, stopDist: 1800, notional: 2000 });
assert.ok(Math.abs(byNotional.detail.units - 2000 / 60000) < 1e-6, `units=${byNotional.detail.units}`);
assert.ok(byNotional.cost < 15, `expected realistic USD cost < $15 on $2k notional, got $${byNotional.cost}`);
ok(`USD notional correctly converts to base units (${byNotional.detail.units} BTC, cost $${byNotional.cost})`);

// 4. Bare OKX crypto/swap symbols resolve to crypto venue, while equities stay equity
assert.equal(venueForSymbol('BTC'), 'crypto');
assert.equal(venueForSymbol('NEAR'), 'crypto');
assert.equal(venueForSymbol('ETH-USDT-SWAP'), 'crypto');
assert.equal(venueForSymbol('NVDA'), 'equity');
assert.equal(venueForSymbol('QQQ'), 'equity');
ok('venueForSymbol classifies bare OKX crypto & -SWAP as crypto and equities as equity');

// 5. Hub desk open: high-cost open returns cost-to-risk and increments telemetry without opening position
const state = { settings: {}, desks: [] };
bootstrapBooks(state);
const desk = { id: 'test_ctr', symbol: 'BTCUSDT', tf: '4h', strategyId: 'breakout', riskPerTrade: 0.01, status: 'live' };
const before = JSON.stringify(state.portfolioHub?.books?.main_50k?.pf?.positions || {});
const res = hubOnDeskOpen(state, desk, { price: 60000, dir: 1, stopDist: 0.5, riskAmount: 10, trendRef: 0 });
assert.equal(res.deskRes.ok, false);
assert.equal(res.deskRes.reason, 'cost-to-risk');
assert.equal(res.mainRes.reason, 'cost-to-risk');
assert.equal(JSON.stringify(state.portfolioHub?.books?.main_50k?.pf?.positions || {}), before);
ok('hubOnDeskOpen blocks high-cost open and opens nothing');

// 6. Universal openOnBook + H1 mirror gates. NOTE (2026-12-27, explicit-SL/TP fix): mirror
// opens now carry the hub mirror protection policy (10% stop, 2R target), so the 15 bps
// mirror friction (~55 bps RT) is ~5.5% of the REAL 1R — under the 25% block — and the
// open proceeds WITH explicit SL/TP stamped. The old assertion relied on a fictitious
// 2% implied stop from the era when mirror positions had no stop at all. The universal
// cost-to-risk block itself is still proven by check 5 (a genuinely tiny real stop).
const mirState = { settings: {}, desks: [] };
bootstrapBooks(mirState);
mirState.portfolioHub.mirror.traders = {
  BLEEDER30: { code: 'BLEEDER30', name: 'Bleeder30', leadDays: 60, roiPct: 120, score: 75 },
  NEG_LEADER: { code: 'NEG_LEADER', name: 'NegPaper', leadDays: 60, roiPct: 80, score: 70 },
  POS_LEADER: { code: 'POS_LEADER', name: 'PosPaper', leadDays: 90, roiPct: 90, score: 80 },
};
// Seed mirror books
for (const c of ['BLEEDER30', 'NEG_LEADER', 'POS_LEADER']) {
  mirState.portfolioHub.books[`mirror_${c}`] = {
    id: `mirror_${c}`, kind: 'mirror', initialBalance: 10000,
    pf: { initialBalance: 10000, cash: 10000, positions: {}, trades: [], isActive: true },
    marks: {}, track: {}, stats: { closed: 0, wins: 0, fees: 0, slip: 0, equity: 10000 },
  };
}
mirState.portfolioHub.books.mirror_BLEEDER30.pf.cash = 9779.30;
mirState.portfolioHub.books.mirror_BLEEDER30.stats = { closed: 33, wins: 10, equity: 9779.30, fees: 26, slip: 39 };
mirState.portfolioHub.books.mirror_NEG_LEADER.pf.cash = 9889.88;
mirState.portfolioHub.books.mirror_NEG_LEADER.stats = { closed: 12, wins: 5, equity: 9889.88, fees: 12, slip: 18 };
mirState.portfolioHub.books.mirror_POS_LEADER.pf.cash = 10129.64;
mirState.portfolioHub.books.mirror_POS_LEADER.stats = { closed: 16, wins: 13, equity: 10129.64, fees: 13, slip: 20 };

await syncMirrorBooks(mirState, {
  positions: async (code) => ({
    positions: [{ instId: 'NEAR-USDT-SWAP', symbol: 'NEAR', side: 'long', entry: 2.18, mark: 2.18 }],
  }),
});

assert.equal(mirState.portfolioHub.books.mirror_BLEEDER30.pausedByRule, 'pre-reg-2026-12-22-H1 mirror>=30 net<0');
assert.equal(Object.keys(mirState.portfolioHub.books.mirror_BLEEDER30.pf.positions).length, 0, '30-trade negative mirror book paused');
// POS_LEADER mirror open: friction is ~5.5% of the real (policy) 1R -> NOT cost-blocked;
// it must open WITH explicit SL/TP on the mirror book AND on the main_50k sleeve.
const mirPos = Object.values(mirState.portfolioHub.books.mirror_POS_LEADER.pf.positions)[0];
assert.ok(mirPos, 'POS_LEADER mirror position opened');
assert.ok(mirPos.stopLoss > 0 && mirPos.stopLoss < mirPos.averageEntryPrice, `mirror SL below entry: ${mirPos.stopLoss} vs ${mirPos.averageEntryPrice}`);
assert.ok(mirPos.takeProfit > mirPos.averageEntryPrice, 'mirror TP above entry');
const sleevePos = Object.entries(mirState.portfolioHub.books.main_50k.pf.positions).find(([k]) => k.includes('POS_LEADER'))?.[1];
assert.ok(sleevePos, 'POS_LEADER main_50k sleeve position opened');
assert.ok(sleevePos.stopLoss > 0 && sleevePos.stopLoss < sleevePos.averageEntryPrice && sleevePos.takeProfit > sleevePos.averageEntryPrice, 'main sleeve position carries explicit SL/TP');
assert.ok(!Object.keys(mirState.portfolioHub.books.main_50k.track).some((k) => k.includes('NEG_LEADER')), 'net-negative paper leader excluded from main_50k');
ok('mirror opens carry explicit SL/TP (policy stop) + H1 mirror 30-trade pause + main_50k positive-paper-mirror gate proven');

console.log(`\n${n} checks passed`);
