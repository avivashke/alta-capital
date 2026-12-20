// Corrected paper P/L per desk/bot from the ledger (data/alta.db firm_trades + state.json).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const rows = db.prepare('SELECT data, created_at FROM firm_trades ORDER BY created_at ASC').all()
  .map((r) => { try { return { ...JSON.parse(r.data), created_at: r.created_at }; } catch { return null; } })
  .filter(Boolean);

const ORPH_N = new Set(['orphan_reconcile']);
const BASES = new Set([100, 140, 225, 580, 3400, 68000]);
const isClose = (t) => t.reason && !['open_paper', 'open', 'signal'].includes(t.reason);
const closes = rows.filter(isClose);
const realCloses = closes.filter((t) => !ORPH_N.has(t.reason));
const placeholderCloses = closes.filter((t) => ORPH_N.has(t.reason) && BASES.has(Number(t.price)));
const realOrphans = closes.filter((t) => ORPH_N.has(t.reason) && !BASES.has(Number(t.price)));

const realized = (t) => Number(t.realizedPnL ?? 0);
const sum = (a, f) => a.reduce((x, t) => x + f(t), 0);
const feeOf = (t) => Number(t.fee || 0);
const taxOf = (t) => Number(t.tax || 0);

console.log('ledger rows:', rows.length, '| closes:', closes.length, '| real closes (non-orphan):', realCloses.length,
  '| placeholder orphans:', placeholderCloses.length, '| real-price orphans:', realOrphans.length);
console.log('placeholder phantom closed loss$:', sum(placeholderCloses, realized).toFixed(2), 'fees$:', sum(placeholderCloses, feeOf).toFixed(2), 'tax$:', sum(placeholderCloses, taxOf).toFixed(2));

// Per-desk from real closes only (non-orphan), fees/tax netted in realizedPnL by the portfolio.
const m = {};
for (const t of realCloses) {
  const k = t.desk_id || t.deskId || '(none)';
  const g = m[k] || (m[k] = { n: 0, pnl: 0, wins: 0, fees: 0, tax: 0, lastAt: null });
  g.n++; g.pnl += realized(t); g.fees += feeOf(t); g.tax += taxOf(t);
  if (realized(t) > 0) g.wins++;
  if (!g.lastAt || String(t.created_at) > g.lastAt) g.lastAt = t.created_at;
}
const desks = Object.entries(m).map(([desk, g]) => ({ desk, ...g, wr: g.n ? +(100 * g.wins / g.n).toFixed(1) : 0 })).sort((a, b) => a.pnl - b.pnl);
console.log('\nCorrected P/L per desk (real closes, ledger):');
for (const d of desks) console.log(`${d.desk} | n=${d.n} pnl=$${d.pnl.toFixed(2)} wr=${d.wr}% fees=$${d.fees.toFixed(2)} tax=$${d.tax.toFixed(2)} last=${d.lastAt}`);

// State's open position
// State (kept 500 trades, cap) plus accumulated totals from the ledger table.
const st = JSON.parse(fs.readFileSync('data/state.json', 'utf8'));
const stateTrades = st.paperPortfolio?.trades || [];
const stateCloses = stateTrades.filter((t) => t.reason && !['open_paper', 'open', 'signal'].includes(t.reason));
const stateReal = stateCloses.filter((t) => !ORPH_N.has(t.reason));
console.log('\nstate.json: kept trades', stateTrades.length, '| closes', stateCloses.length, '| real closes', stateReal.length);
const sm = {};
for (const t of stateReal) {
  const k = t.deskId || '(none)';
  const g = sm[k] || (sm[k] = { n: 0, pnl: 0, wins: 0, fees: 0, tax: 0, lastAt: null });
  g.n++; g.pnl += realized(t); g.fees += feeOf(t); g.tax += taxOf(t);
  if (realized(t) > 0) g.wins++;
  const at = new Date(t.timestamp).toISOString();
  if (!g.lastAt || at > g.lastAt) g.lastAt = at;
}
const sdesks = Object.entries(sm).map(([desk, g]) => ({ desk, ...g, wr: g.n ? +(100 * g.wins / g.n).toFixed(1) : 0 })).sort((a, b) => a.pnl - b.pnl);
console.log('Corrected P/L per desk (state real closes):');
for (const d of sdesks) console.log(`${d.desk} | n=${d.n} pnl=$${d.pnl.toFixed(2)} wr=${d.wr}% fees=$${d.fees.toFixed(2)} tax=$${d.tax.toFixed(2)} last=${d.lastAt}`);
console.log('state non-orphan PnL sum$:', sum(stateReal, realized).toFixed(2), '| orphans (removed):', stateCloses.length - stateReal.length, 'sum$', sum(stateCloses.filter((t) => ORPH_N.has(t.reason)), realized).toFixed(2));
const pos = st.paperPortfolio?.positions || {};
console.log('\nstate.json open positions:', Object.keys(pos).join(','), '| realizedPnLAccumulated:', st.paperPortfolio?.realizedPnLAccumulated?.toFixed(2),
  '| cash:', st.paperPortfolio?.cash?.toFixed(2), '| fees total:', st.paperPortfolio?.totalFeesAccumulated?.toFixed(2));

const corrected = sum(rows, (t) => (ORPH_N.has(t.reason) && BASES.has(Number(t.price)) ? 0 : realized(t)));
console.log('sum of realized$ over ledger (phantom removed):', corrected.toFixed(2));
fs.writeFileSync('reports/corrected-ledger-pl.json', JSON.stringify({ rows: rows.length, realCloses: realCloses.length, placeholderCloses: placeholderCloses.length, realOrphans: realOrphans.length, phantomPnl: sum(placeholderCloses, realized), phantomFees: sum(placeholderCloses, feeOf), desk: desks }, null, 1));
