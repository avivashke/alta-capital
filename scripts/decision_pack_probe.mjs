// Read-only probe for the Aviv decision pack: maps each live desk to its Stage 6
// backtest gate verdict, and evaluates the risk engine against the active main_50k
// book as an alternative baseline. Writes reports/decision-pack-probe.json.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { RISK_ENGINE, evaluateTradeRisk, bookRiskState } from '../src/risk_engine.js';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);

function latestClose(symbol) {
  try {
    const r = db.prepare('SELECT close FROM raw_bars WHERE symbol=? ORDER BY ts DESC LIMIT 1').get(symbol);
    return r ? Number(r.close) : null;
  } catch { return null; }
}

const gateReport = JSON.parse(fs.readFileSync('reports/backtest-gate-stage6-gate.json', 'utf8'));
const gateMap = new Map();
for (const r of gateReport.rows || []) {
  gateMap.set(`${r.symbol}|${r.tf}|${r.strategyId}`, {
    gate: !!r.gate,
    reasons: r.gateReasons || (r.reason ? [r.reason] : []),
    oosReturnPct: r.oosReturnPct ?? null,
    oosPf: r.oosPf ?? null,
    oosTrades: r.oosTrades ?? null,
    oosMaxDdPct: r.oosMaxDdPct ?? null,
    bars: r.bars ?? null,
  });
}

const livePrices = {};
for (const d of state.desks || []) {
  const px = latestClose(d.symbol) || Number(d.openTrade?.entry) || null;
  if (px > 0) livePrices[d.symbol] = px;
}

const live = (state.desks || []).filter((d) => d.status === 'live');

// Stage 6 gate verdict per live desk (current wiring: existing live desks are not demoted).
const deskGate = live.map((d) => {
  const g = gateMap.get(`${d.symbol}|${d.tf}|${d.strategyId}`);
  return {
    desk: d.id, symbol: d.symbol, tf: d.tf, strategyId: d.strategyId,
    gateOk: g ? g.gate : null,
    gateReasons: g ? g.reasons : ['no persisted row for this combination'],
    oosReturnPct: g?.oosReturnPct ?? null,
    oosPf: g?.oosPf ?? null,
    oosTrades: g?.oosTrades ?? null,
  };
});
const gateSummary = {
  liveDesks: deskGate.length,
  pass: deskGate.filter((d) => d.gateOk === true).length,
  fail: deskGate.filter((d) => d.gateOk === false).length,
  missing: deskGate.filter((d) => d.gateOk === null).length,
  byCombo: Object.values(deskGate.reduce((acc, d) => {
    const k = `${d.symbol} ${d.tf} ${d.strategyId}`;
    if (!acc[k]) acc[k] = { combo: k, desks: 0, gateOk: d.gateOk, reasons: d.gateReasons };
    acc[k].desks += 1;
    return acc;
  }, {})),
};

// Alternative baseline: active main_50k book.
const mainBook = state.portfolioHub?.books?.main_50k;
let mainPf = null;
let mainRisk = null;
let mainEvals = [];
if (mainBook) {
  mainPf = new PaperPortfolio({ initialBalance: mainBook.initialBalance });
  mainPf.fromJSON(mainBook.pf || {});
  mainPf.isActive = true;
  const marks = mainBook.marks || {};
  // mark open positions at latest raw_bars close when available
  for (const key of Object.keys(mainPf.positions || {})) {
    const p = mainPf.positions[key];
    const px = latestClose(p.symbol);
    if (px > 0) marks[p.symbol] = px;
  }
  mainRisk = bookRiskState(mainPf, marks);
  const riskState = JSON.parse(JSON.stringify(state));
  riskState.risk = {};
  mainEvals = live.map((d) => {
    const price = Number(livePrices[d.symbol]) || Number(d.openTrade?.entry) || 0;
    const stopDist = price * 0.055;
    const r = evaluateTradeRisk({
      state: riskState, pf: mainPf, symbol: d.symbol, dir: 1, price, stopDist,
      riskPerTrade: d.riskPerTrade || state.settings?.riskPerTrade, livePrices, now: Date.now(),
    });
    return { desk: d.id, symbol: d.symbol, allow: r.allow, code: r.code, reason: r.reason, quantity: r.quantity, drawdownPct: r.drawdownPct, exposurePct: r.exposurePct, symbolExposurePct: r.symbolExposurePct, equity: r.equity };
  });
}

const out = {
  checkedAt: new Date().toISOString(),
  stateUpdatedAt: stateRow.updated_at,
  liveDeskGate: gateSummary,
  gateFailDesks: deskGate.filter((d) => d.gateOk === false || d.gateOk === null),
  main50kBaseline: mainBook ? {
    initial: mainBook.initialBalance,
    equityStored: mainBook.stats?.equity,
    equityAtLatestMarks: +mainRisk.equity.toFixed(2),
    peak: +mainRisk.peak.toFixed(2),
    drawdownPct: +mainRisk.ddPct.toFixed(2),
    cash: +Number(mainPf.cash).toFixed(2),
    openPositions: Object.keys(mainPf.positions || {}).length,
    allowed: mainEvals.filter((e) => e.allow).length,
    blocked: mainEvals.filter((e) => !e.allow).length,
    blockedCodes: [...new Set(mainEvals.filter((e) => !e.allow).map((e) => e.code))],
    sampleEval: mainEvals[0] || null,
  } : null,
  legacy100kBaseline: {
    equity: 3977.36,
    peak: 100000,
    drawdownPct: 96.02,
    allowed: 0,
    blocked: live.length,
    blockedCodes: ['drawdown_stop'],
  },
  limits: { maxPortfolioDdPct: RISK_ENGINE.maxPortfolioDdPct, maxGrossExposurePct: RISK_ENGINE.maxGrossExposurePct, maxSymbolExposurePct: RISK_ENGINE.maxSymbolExposurePct, maxOpenPositions: RISK_ENGINE.maxOpenPositions, maxDailyLossPct: RISK_ENGINE.maxDailyLossPct },
};
fs.writeFileSync('reports/decision-pack-probe.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify({ gate: gateSummary, main50k: out.main50kBaseline, gateFailDesks: out.gateFailDesks }, null, 1));
