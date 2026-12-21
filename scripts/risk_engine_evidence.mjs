// Central risk engine evidence on current live paper desks (read-only).
// Runs evaluateTradeRisk on the real DB state for each live desk + loser rule + risk_log explanation.
// Run: node scripts/risk_engine_evidence.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio, positionKey } from '../src/paper_portfolio.js';
import { RISK_ENGINE, evaluateTradeRisk, applyConsistentLoserRule, bookRiskState } from '../src/risk_engine.js';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);
const now = Date.now();

function latestClose(symbol) {
  try {
    const r = db.prepare('SELECT close FROM raw_bars WHERE symbol=? ORDER BY ts DESC LIMIT 1').get(symbol);
    return r ? Number(r.close) : null;
  } catch { return null; }
}

const pf = new PaperPortfolio({ initialBalance: state.paperPortfolio?.initialBalance || 100000 });
pf.fromJSON(state.paperPortfolio || {}, { migrateDeskKeys: true });

const livePrices = {};
for (const d of state.desks || []) {
  const px = latestClose(d.symbol) || Number(d.openTrade?.entry) || Number(d.liveTrades?.[0]?.entry) || null;
  if (px > 0) livePrices[d.symbol] = px;
}
for (const key of Object.keys(pf.positions || {})) {
  const sym = pf.positions[key].symbol;
  if (!livePrices[sym]) livePrices[sym] = Number(pf.positions[key].averageEntryPrice) || 0;
}

const riskState = JSON.parse(JSON.stringify(state));
riskState.risk = riskState.risk || {};
const book = bookRiskState(pf, livePrices);

const live = (state.desks || []).filter((d) => d.status === 'live');
const evals = live.map((d) => {
  const price = Number(livePrices[d.symbol]) || Number(d.openTrade?.entry) || 0;
  const stopDist = price * 0.055; // 4h/1d crypto/equity swing stop cap range
  const dir = 1;
  const r = evaluateTradeRisk({
    state: riskState, pf, symbol: d.symbol, dir, price, stopDist,
    riskPerTrade: d.riskPerTrade || state.settings?.riskPerTrade, livePrices, now,
  });
  const loser = applyConsistentLoserRule(d, now);
  return {
    desk: d.id, symbol: d.symbol, tf: d.tf, strategyId: d.strategyId,
    openTrade: !!d.openTrade,
    price: +price.toFixed(4), stopDist: +stopDist.toFixed(4),
    allow: r.allow, code: r.code, reason: r.reason, quantity: r.quantity,
    riskPct: r.riskPct, equity: r.equity, exposurePct: r.exposurePct,
    symbolExposurePct: r.symbolExposurePct, dailyPnlPct: r.dailyPnlPct,
    drawdownPct: r.drawdownPct, openPositions: r.openPositions,
    loserAction: loser.action, loserReason: loser.reason,
  };
});

let dirDist = {};
let signalRows = 0;
let lastSignalCreatedAt = null;
let riskLogRows = 0;
let orderLogRows = 0;
try {
  dirDist = Object.fromEntries(db.prepare('SELECT dir, COUNT(*) n FROM signal_log GROUP BY dir').all().map((r) => [r.dir, r.n]));
  signalRows = db.prepare('SELECT COUNT(*) n FROM signal_log').get().n;
  lastSignalCreatedAt = db.prepare('SELECT MAX(created_at) m FROM signal_log').get().m;
  riskLogRows = db.prepare('SELECT COUNT(*) n FROM risk_log').get().n;
  orderLogRows = db.prepare('SELECT COUNT(*) n FROM order_log').get().n;
} catch { /* tables may be absent */ }

const report = {
  stateUpdatedAt: stateRow.updated_at,
  limits: RISK_ENGINE,
  killSwitch: state.brokerRouter?.killSwitch || null,
  emergencyStop: state.settings?.emergencyStop || null,
  book: {
    equity: +book.equity.toFixed(2),
    peak: +book.peak.toFixed(2),
    drawdownPct: +book.ddPct.toFixed(2),
    cash: +Number(pf.cash).toFixed(2),
    openPositions: Object.keys(pf.positions || {}).length,
    grossExposurePct: +(() => {
      let gross = 0;
      for (const [k, p] of Object.entries(pf.positions || {})) {
        const sym = p.symbol || positionKey(p.symbol || k, p.deskId);
        gross += Math.abs(Number(p.quantity) || 0) * (Number(livePrices[p.symbol]) || Number(p.averageEntryPrice) || 0);
      }
      return book.equity > 0 ? (gross / book.equity) * 100 : 0;
    })().toFixed(2),
    positions: Object.keys(pf.positions || {}),
  },
  liveDeskEvals: evals,
  summary: {
    liveDesks: evals.length,
    allowed: evals.filter((e) => e.allow).length,
    blocked: evals.filter((e) => !e.allow).length,
    blockedCodes: [...new Set(evals.filter((e) => !e.allow).map((e) => e.code))],
    loserRuleActions: evals.filter((e) => e.loserAction !== 'keep').map((e) => ({ desk: e.desk, action: e.loserAction, reason: e.loserReason })),
  },
  layerLogs: {
    signalRows,
    signalDirDist: dirDist,
    lastSignalCreatedAt,
    riskLogRows,
    orderLogRows,
    whyRiskLogZero: 'logRisk runs only inside the entry branch (dir !== 0, no openTrade, autopilot). Every signal_log row so far has dir=0, so no entry was evaluated and no risk vote was written.',
  },
};
fs.writeFileSync('reports/risk-engine-evidence.json', JSON.stringify(report, null, 1));

console.log('limits:', JSON.stringify(RISK_ENGINE));
console.log('killSwitch:', JSON.stringify(report.killSwitch), '| emergencyStop:', JSON.stringify(report.emergencyStop));
console.log('book:', JSON.stringify(report.book));
console.log('layer logs:', JSON.stringify(report.layerLogs));
console.log('\nper-live-desk evaluateTradeRisk (next-entry probe, price=latest raw_bars close, stopDist=5.5%, dir=long):');
for (const e of evals) {
  console.log(`${e.desk} | ${e.symbol} ${e.tf} | allow=${e.allow} code=${e.code || 'ok'} qty=${e.quantity} risk%=${e.riskPct} eq=${e.equity} exp%=${e.exposurePct} symExp%=${e.symbolExposurePct} dd%=${e.drawdownPct} daily%=${e.dailyPnlPct} open=${e.openPositions} loser=${e.loserAction}${e.reason ? ' reason=' + e.reason : ''}`);
}
console.log('\nsummary:', JSON.stringify(report.summary));
