// Read-only evidence: paper equity breakdown vs 100k peak, and financial_freedom pct vs dollar mismatch.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio, positionSymbol } from '../src/paper_portfolio.js';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);
const books = state.portfolioHub?.books || {};
const ORPH = 'orphan_reconcile';
const PLACEHOLDERS = new Set([100, 140, 225, 580, 3400, 68000]);
const isClose = (t) => t.reason && !['open_paper', 'open', 'signal'].includes(t.reason);
const sum = (a, f) => a.reduce((s, x) => s + Number(f(x) || 0), 0);

console.log('DB firm_state updated_at:', stateRow.updated_at);
console.log('\n=== 1. MAIN PAPER PORTFOLIO ===');
const pp = state.paperPortfolio || {};
console.log('initialBalance:', pp.initialBalance, '| cash:', pp.cash, '| realizedPnLAccumulated:', pp.realizedPnLAccumulated,
  '| fees accumulated:', pp.totalFeesAccumulated, '| tax accumulated:', pp.taxAccumulated,
  '| totalTradesCount:', pp.totalTradesCount, '| trades kept:', (pp.trades || []).length);
const pf = new PaperPortfolio({ initialBalance: pp.initialBalance || 100000 });
pf.fromJSON(pp);
const marks = state.quotes || state.markPrice || state.lastPrices || {};
// Uses entry price for open marks (no live tick here)
const posValue = Object.entries(pf.positions).map(([k, p]) => ({
  key: k, sym: positionSymbol(k, p), qty: p.quantity, entry: p.averageEntryPrice, dir: p.dir,
  notional: p.quantity * p.averageEntryPrice,
}));
const posSum = posValue.reduce((s, p) => s + p.notional, 0);
console.log('open positions:', posValue.length, JSON.stringify(posValue));
console.log('positions at entry:', posSum.toFixed(2), '| equity at entry:', (pf.cash + posSum).toFixed(2),
  '| equity - initial:', (pf.cash + posSum - pf.initialBalance).toFixed(2));

// Reconstruct equity with marks from main book (if same symbol)
const mainBook = books.main_50k;
const marksMain = mainBook?.marks || {};
const equityMainMarks = (() => {
  let pv = 0;
  for (const [k, p] of Object.entries(pf.positions)) {
    const sym = positionSymbol(k, p);
    const px = Number(marksMain[sym]) || p.averageEntryPrice;
    pv += p.dir < 0 ? Math.max(0, p.quantity * (2 * p.averageEntryPrice - px)) : p.quantity * px;
  }
  return pf.cash + pv;
})();
console.log('equity with main_50k marks:', equityMainMarks.toFixed(2));

const ppTrades = pp.trades || [];
const ppCloses = ppTrades.filter(isClose);
const ppOrph = ppTrades.filter((t) => t.reason === ORPH);
const ppPh = ppOrph.filter((t) => PLACEHOLDERS.has(Number(t.price)));
console.log('\nKept trades (cap 500) reasons:');
const reasons = {};
for (const t of ppTrades) { const r = t.reason || 'open/none'; reasons[r] = (reasons[r] || 0) + 1; }
console.log(JSON.stringify(reasons));
console.log('kept closes:', ppCloses.length, '| kept orphan:', ppOrph.length, '| kept placeholder orphan:', ppPh.length,
  '| kept orphan realized$:', sum(ppOrph, (t) => t.realizedPnL).toFixed(2),
  '| kept placeholder orphan realized$:', sum(ppPh, (t) => t.realizedPnL).toFixed(2));
console.log('kept non-orphan closes realized$:', sum(ppCloses.filter((t) => t.reason !== ORPH), (t) => t.realizedPnL).toFixed(2),
  '| fees$:', sum(ppCloses.filter((t) => t.reason !== ORPH), (t) => t.fee).toFixed(2),
  '| tax$:', sum(ppCloses.filter((t) => t.reason !== ORPH), (t) => t.tax).toFixed(2));
// also trades in kept pp that are opens: fees on opens
const ppOpens = ppTrades.filter((t) => !isClose(t));
console.log('kept opens:', ppOpens.length, 'fees$:', sum(ppOpens, (t) => t.fee).toFixed(2));
console.log('kept trades realized sum$:', sum(ppTrades, (t) => t.realizedPnL).toFixed(2));

// Equity history / peak
const hist = pp.equityHistory || [];
console.log('\nequityHistory kept points:', hist.length,
  '| first:', hist[0] && JSON.stringify(hist[0]),
  '| last:', hist[hist.length - 1] && JSON.stringify(hist[hist.length - 1]));
const maxHist = hist.reduce((m, h) => (Number(h.equity) > m.equity ? h : m), { equity: -Infinity });
const minHist = hist.reduce((m, h) => (Number(h.equity) < m.equity ? h : m), { equity: Infinity });
console.log('equityHistory max:', JSON.stringify(maxHist), '| min:', JSON.stringify(minHist));
console.log('peak source in bookRiskState = max(initialBalance=' + pf.initialBalance + ', equity, hist):',
  Math.max(pf.initialBalance, pf.cash + posSum, ...hist.map((h) => Number(h.equity) || 0)).toFixed(2));

console.log('\n=== 1b. LEDGER (firm_trades) BREAKDOWN ===');
const ledger = db.prepare('SELECT data, created_at FROM firm_trades ORDER BY created_at ASC').all()
  .map((r) => { try { return { ...JSON.parse(r.data), created_at: r.created_at }; } catch { return null; } })
  .filter(Boolean);
const closes = ledger.filter(isClose);
const ph = closes.filter((t) => t.reason === ORPH && PLACEHOLDERS.has(Number(t.price)));
const realClose = closes.filter((t) => !(t.reason === ORPH && PLACEHOLDERS.has(Number(t.price))));
const realOrph = closes.filter((t) => t.reason === ORPH && !PLACEHOLDERS.has(Number(t.price)));
console.log('ledger rows:', ledger.length, '| opens/signals:', ledger.length - closes.length, '| closes:', closes.length);
console.log('closes by reason:', JSON.stringify(closes.reduce((m, t) => { m[t.reason] = (m[t.reason] || 0) + 1; return m; }, {})));
const fields = closes.reduce((m, t) => { for (const k of ['realizedPnL', 'pnl', 'pnl_pct', 'fee', 'tax']) if (t[k] != null) m[k] = (m[k] || 0) + 1; return m; }, {});
console.log('close rows with fields:', JSON.stringify(fields));
console.log('placeholder orphan closes:', ph.length, '| placeholder realizedPnL$:', sum(ph, (t) => t.realizedPnL).toFixed(2),
  '| fees$:', sum(ph, (t) => t.fee).toFixed(2), '| tax$:', sum(ph, (t) => t.tax).toFixed(2), '| pnl_pct sum:', sum(ph, (t) => t.pnl_pct).toFixed(3));
console.log('real closes (non-placeholder):', realClose.length, '| realizedPnL$:', sum(realClose, (t) => t.realizedPnL).toFixed(2),
  '| fees$:', sum(realClose, (t) => t.fee).toFixed(2), '| tax$:', sum(realClose, (t) => t.tax).toFixed(2), '| pnl_pct sum:', sum(realClose, (t) => t.pnl_pct).toFixed(3));
console.log('real-price orphan closes:', realOrph.length, '| realizedPnL$:', sum(realOrph, (t) => t.realizedPnL).toFixed(2));
const allFees = sum(ledger, (t) => t.fee);
console.log('ledger all-row fee sum$:', allFees.toFixed(2), '| opens fee sum$:', sum(ledger.filter((t) => !isClose(t)), (t) => t.fee).toFixed(2));
console.log('ledger all-row pnl_pct sum (non-open):', sum(ledger.filter((t) => isClose(t)), (t) => t.pnl_pct).toFixed(3));

// equity bridge
console.log('\n=== 1c. EQUITY BRIDGE (initial 100000 -> current) ===');
const ledgerReal = sum(realClose, (t) => t.realizedPnL);
const ledgerPhantom = sum(ph, (t) => t.realizedPnL);
const openNotional = posSum;
const curEquity = pf.cash + openNotional;
const impliedFeesTax = (pf.initialBalance - pf.cash - openNotional); // = -(cash change)
console.log('cash drop from initial:', (pf.initialBalance - pf.cash).toFixed(2));
console.log('  ledger real realizedPnL:', ledgerReal.toFixed(2), '+ ledger placeholder phantom:', ledgerPhantom.toFixed(2),
  '+ open notional:', openNotional.toFixed(2));
console.log('  state realizedPnLAccumulated:', Number(pp.realizedPnLAccumulated).toFixed(2), '| fees:', Number(pp.totalFeesAccumulated).toFixed(2), '| tax:', Number(pp.taxAccumulated).toFixed(2));
console.log('  check: initial + realized - tax - open? current equity:', curEquity.toFixed(2), '| netPnL:', (curEquity - pf.initialBalance).toFixed(2));
console.log('  (tax is subtracted from cash; realizedPnLAccumulated is already net of fees; open positions cost cash too)');

console.log('\n=== 2. FINANCIAL_FREEDOM DESK ===');
const desk = (state.desks || []).find((d) => d.id === 'yt_bot_financial_freedom_fx_gann_swing_sq9_B');
console.log('desk status:', desk?.status, '| livePnl:', desk?.livePnl, '| liveTrades:', (desk?.liveTrades || []).length, '| riskPerTrade:', desk?.riskPerTrade, '| weight:', desk?.weight);
console.log('liveTrades:', JSON.stringify(desk?.liveTrades, null, 1));
const bKey = Object.keys(books).find((k) => k === 'desk_yt_bot_financial_freedom_fx_gann_swing_sq9_B' || k.startsWith('desk_yt_bot_financial_freedom_fx_gann_swing_sq9_B'.slice(0, 55)));
const b = bKey ? books[bKey] : null;
console.log('book key:', bKey);
if (b) {
  const bpf = new PaperPortfolio({ initialBalance: b.initialBalance });
  bpf.fromJSON(b.pf);
  console.log('book initial:', b.initialBalance, '| cash:', bpf.cash, '| realizedPnLAccumulated:', bpf.realizedPnLAccumulated,
    '| fees:', bpf.totalFeesAccumulated, '| tax:', bpf.taxAccumulated, '| stats:', JSON.stringify(b.stats));
  console.log('book marks:', JSON.stringify(b.marks), '| track:', JSON.stringify(b.track));
  console.log('book pf.trades (kept):', (bpf.trades || []).length);
  for (const t of (bpf.trades || [])) {
    console.log('  bk trade', JSON.stringify({ ts: t.timestamp && new Date(t.timestamp).toISOString(), side: t.side, key: t.positionKey, price: t.price, qty: t.quantity, notional: t.notional, fee: t.fee, realizedPnL: t.realizedPnL, tax: t.tax, reason: t.reason }));
  }
}
// liveTrades pct formula check
for (const t of (desk?.liveTrades || [])) {
  const raw = t.dir > 0 ? ((t.exit - t.entry) / t.entry) * 100 : ((t.entry - t.exit) / t.entry) * 100;
  console.log('  LT', new Date(t.at).toISOString(), 'dir', t.dir, 'entry', t.entry, 'exit', t.exit, 'raw%', raw.toFixed(3), 'sf', t.sizeFactor, 'pct', t.pct, 'reason', t.reason);
}
// all ledger rows for this desk
const deskLedger = ledger.filter((t) => (t.desk_id || t.deskId) === 'yt_bot_financial_freedom_fx_gann_swing_sq9_B');
console.log('ledger rows for desk:', deskLedger.length);
for (const t of deskLedger) {
  console.log('  ldg', t.created_at, JSON.stringify({ reason: t.reason, dir: t.dir, price: t.price, quantity: t.quantity, fee: t.fee, tax: t.tax, pnl_pct: t.pnl_pct, realizedPnL: t.realizedPnL }));
}
