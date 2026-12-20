// Corrected paper P/L after removing phantom orphan closes (placeholder exit prices).
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync('data/state.json', 'utf8'));
const pt = st.paperPortfolio;
const trades = pt.trades || [];
const ORPH = 'orphan_reconcile';
const isOrphan = (t) => t.reason === ORPH;
const realized = (t) => Number(t.realizedPnL || 0);
const sum = (a, f) => a.reduce((x, t) => x + f(t), 0);

const orphans = trades.filter(isOrphan);
const normalCloses = trades.filter((t) => !isOrphan(t) && (t.reason === 'stop' || t.reason === 'target' || t.reason === 'trail' || t.reason === 'manual' || t.realizedPnL != null));
console.log('state.json updatedAt:', st.updatedAt);
console.log('trades kept in state (cap):', trades.length);
console.log('portfolio totals (accumulated):', JSON.stringify({
  realizedPnLAccumulated: pt.realizedPnLAccumulated, cash: pt.cash, totalFees: pt.totalFeesAccumulated,
  totalTradesCount: pt.totalTradesCount, taxAccumulated: pt.taxAccumulated, positions: Object.keys(pt.positions || {}),
}));
const reasons = {};
for (const t of trades) reasons[t.reason || 'open'] = (reasons[t.reason || 'open'] || 0) + 1;
console.log('reasons in kept trades:', JSON.stringify(reasons));

console.log('\norphan closes:', orphans.length, 'sum realizedPnL$:', sum(orphans, realized).toFixed(2), 'fees$:', sum(orphans, (t) => Number(t.fee || 0)).toFixed(2), 'tax$:', sum(orphans, (t) => Number(t.tax || 0)).toFixed(2));
console.log('non-orphan trades:', trades.length - orphans.length, 'sum realizedPnL$:', sum(trades.filter((t) => !isOrphan(t)), realized).toFixed(2));

// Desk table from corrected trades (realized closes only, orphans excluded)
const PLACEHOLDERS = new Set([100, 140, 225, 580, 3400, 68000]);
function deskTable(list, label) {
  const m = {};
  for (const t of list) {
    const k = t.deskId || '(no desk)';
    const g = m[k] || (m[k] = { n: 0, pnl: 0, wins: 0, fees: 0 });
    g.n++; g.pnl += realized(t); g.fees += Number(t.fee || 0); if (realized(t) > 0) g.wins++;
  }
  const out = Object.entries(m).map(([desk, g]) => ({ desk, ...g, wr: g.n ? +(100 * g.wins / g.n).toFixed(1) : 0 })).sort((a, b) => a.pnl - b.pnl);
  console.log(`\n=== ${label} (${list.length} trades) ===`);
  for (const r of out) console.log(`${r.desk} | n=${r.n} pnl=$${r.pnl.toFixed(2)} wr=${r.wr}% fees=$${r.fees.toFixed(2)}`);
  return out;
}
deskTable(trades.filter((t) => !isOrphan(t)), 'Corrected — all non-orphan trades (opens show pnl 0)');
const ph = orphans.filter((t) => PLACEHOLDERS.has(Number(t.price)));
console.log('\nplaceholder-price orphan closes:', ph.length, 'sum realizedPnL$:', sum(ph, realized).toFixed(2));
for (const t of ph.sort((a, b) => realized(a) - realized(b))) {
  console.log(`  ${t.deskId || '(none)'} | ${t.symbol} | dir=${t.dir} exit=${t.price} pnl=$${realized(t).toFixed(2)} at=${new Date(t.timestamp).toISOString()}`);
}
const nonPh = orphans.filter((t) => !PLACEHOLDERS.has(Number(t.price)));
console.log('other orphan closes (exit not a placeholder):', nonPh.length, 'sum realizedPnL$:', sum(nonPh, realized).toFixed(2));

// Corrected equity: cash + margins locked in the remaining open position, after adding back phantom loss.
const phantomPnl = sum(ph, realized);
const phantomFees = sum(ph, (t) => Number(t.fee || 0));
console.log('\nphantom loss (placeholder exits):', phantomPnl.toFixed(2), 'fees charged on them:', phantomFees.toFixed(2));
console.log('initial balance:', pt.initialBalance, 'cash now:', pt.cash, 'cash + lost phantom:', (pt.cash - phantomPnl).toFixed(2));
fs.writeFileSync('reports/corrected-pl.json', JSON.stringify({
  updatedAt: st.updatedAt, totals: { realizedPnLAccumulated: pt.realizedPnLAccumulated, cash: pt.cash, totalFees: pt.totalFeesAccumulated },
  orphans: { n: orphans.length, pnl: sum(orphans, realized), fees: sum(orphans, (t) => Number(t.fee || 0)) },
  placeholderOrphans: { n: ph.length, pnl: phantomPnl, fees: phantomFees },
  nonOrphanPnl: sum(trades.filter((t) => !isOrphan(t)), realized),
}, null, 1));
