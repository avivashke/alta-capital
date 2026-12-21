// Corrected P/L after friction + demotion re-check on current live desks (paper only).
// Reads the truth DB (data/alta.db firm_state row 'main' + firm_trades ledger).
// Run: node scripts/live_desk_risk_check.mjs
import { DatabaseSync } from 'node:sqlite';
import { applyConsistentLoserRule, RISK_ENGINE } from '../src/risk_engine.js';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);
const ledger = db.prepare('SELECT data FROM firm_trades').all()
  .map((r) => { try { return JSON.parse(r.data); } catch { return null; } })
  .filter(Boolean);
const isClose = (t) => t.reason && !['open', 'open_paper', 'signal'].includes(t.reason);
const OPEN_REASONS = new Set(['open', 'open_paper', 'signal']);
const feeByDesk = {};
const ledgerClosesByDesk = {};
for (const t of ledger) {
  const id = t.desk_id || '(none)';
  feeByDesk[id] = +(Number(feeByDesk[id] || 0) + Number(t.fee || 0) + Number(t.tax || 0)).toFixed(6);
  if (isClose(t)) {
    const g = ledgerClosesByDesk[id] || (ledgerClosesByDesk[id] = { n: 0, pnlPctSum: 0 });
    g.n += 1; g.pnlPctSum = +(g.pnlPctSum + Number(t.pnl_pct || 0)).toFixed(3);
  }
}
const now = Date.now();
const live = (state.desks || []).filter((d) => d.status === 'live');
const rows = live.map((d) => {
  const trades = (d.liveTrades || []).filter((t) => Number.isFinite(Number(t?.pct)));
  const grossPct = +trades.reduce((s, t) => s + Number(t.pct), 0).toFixed(3);
  const fees = feeByDesk[d.id] || 0;
  const rule = applyConsistentLoserRule({ ...d, liveTrades: trades, livePnl: grossPct }, now);
  const ledgerCloses = ledgerClosesByDesk[d.id] || { n: 0, pnlPctSum: 0 };
  return {
    desk: d.id, symbol: d.symbol, tf: d.tf, strategyId: d.strategyId,
    trades: trades.length, wins: trades.filter((t) => Number(t.pct) > 0).length,
    grossPct, feesUsd: fees, livePnlField: Number(d.livePnl) || 0,
    ledgerCloses: ledgerCloses.n, ledgerClosePnlPctSum: ledgerCloses.pnlPctSum,
    demotionAction: rule.action, demotionReason: rule.reason,
  };
});
const losers = rows.filter((r) => r.demotionAction !== 'keep');
const negativePnl = rows.filter((r) => r.grossPct < 0);
console.log(JSON.stringify({
  stateUpdatedAt: stateRow.updated_at,
  liveDesks: rows.length,
  demotionRule: RISK_ENGINE.loserRule,
  desksMeetingDemotion: losers.map((r) => ({ desk: r.desk, action: r.demotionAction, reason: r.demotionReason, trades: r.trades, grossPct: r.grossPct })),
  desksWithNegativeCorrectedPnl: negativePnl.map((r) => ({ desk: r.desk, trades: r.trades, grossPct: r.grossPct })),
  maxLiveTradesOnADesk: Math.max(...rows.map((r) => r.trades)),
  correctedTotals: {
    livePnlPctSum: +rows.reduce((s, r) => s + r.grossPct, 0).toFixed(3),
    feesUsdSum: +rows.reduce((s, r) => s + r.feesUsd, 0).toFixed(6),
  },
  portfolio: {
    killSwitch: state.brokerRouter?.killSwitch || null,
    cash: state.paperPortfolio?.cash,
    realizedPnLAccumulated: state.paperPortfolio?.realizedPnLAccumulated,
    totalFeesAccumulated: state.paperPortfolio?.totalFeesAccumulated,
    openPositions: Object.keys(state.paperPortfolio?.positions || {}),
  },
  rows,
}, null, 1));
