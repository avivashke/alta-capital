// Deeper read-only equity trace: legacy 100k book vs hub books, cash movements, withdrawals, phantom-era data.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);
const pp = state.paperPortfolio || {};
console.log('state updated_at:', stateRow.updated_at);
console.log('\n--- paperPortfolio scalar fields ---');
for (const [k, v] of Object.entries(pp)) {
  if (Array.isArray(v)) console.log(k, ': [array', v.length, ']');
  else if (v && typeof v === 'object') console.log(k, ':', JSON.stringify(v).slice(0, 300));
  else console.log(k, ':', v);
}
console.log('\n--- state top-level keys ---', Object.keys(state).join(', '));
console.log('vault:', JSON.stringify(state.vault || null).slice(0, 600));
console.log('settings.emergencyStop:', JSON.stringify(state.settings?.emergencyStop || null));
console.log('state.risk:', JSON.stringify(state.risk || null));

// Hub books summary
const books = state.portfolioHub?.books || {};
console.log('\n--- hub books:', Object.keys(books).length, '---');
const rows = Object.entries(books).map(([id, b]) => ({
  id, kind: b.kind, initial: b.initialBalance, equity: b.stats?.equity, peak: b.stats?.peak, dd: b.stats?.ddPct,
  closed: b.stats?.closed, wins: b.stats?.wins, fees: b.stats?.fees, realized: b.pf?.realizedPnLAccumulated, cash: b.pf?.cash,
  trades: (b.pf?.trades || []).length, open: Object.keys(b.pf?.positions || {}).length,
}));
rows.sort((a, b) => (a.equity - a.initial) - (b.equity - b.initial));
for (const r of rows) console.log(JSON.stringify(r));

const main = books.main_50k || books[Object.keys(books).find((k) => k.startsWith('main'))];
if (main) {
  console.log('\n--- main_50k detail ---');
  console.log('initial:', main.initialBalance, 'stats:', JSON.stringify(main.stats));
  const mhist = main.pf?.equityHistory || [];
  console.log('equityHistory points:', mhist.length, 'first:', JSON.stringify(mhist[0]), 'last:', JSON.stringify(mhist[mhist.length - 1]));
  console.log('main book trades kept:', (main.pf?.trades || []).length);
  console.log('main book positions:', JSON.stringify(main.pf?.positions));
  console.log('main book marks:', JSON.stringify(main.marks));
}

// Legacy book: big realized trades and cash-like reason entries in kept 500
const pt = pp.trades || [];
console.log('\n--- legacy book kept trades: top abs realizedPnL ---');
const byPnl = pt.filter((t) => Number(t.realizedPnL)).sort((a, b) => Math.abs(Number(b.realizedPnL)) - Math.abs(Number(a.realizedPnL)));
for (const t of byPnl.slice(0, 15)) {
  console.log(new Date(t.timestamp).toISOString(), JSON.stringify({ desk: t.deskId, side: t.side, sym: t.symbol, qty: t.quantity, price: t.price, notional: t.notional, fee: t.fee, tax: t.tax, realizedPnL: t.realizedPnL, reason: String(t.reason || '').slice(0, 60) }));
}
console.log('\n--- legacy book reason groups in kept trades (count, realized sum, fee sum) ---');
const grp = {};
for (const t of pt) {
  const r = (t.reason || 'open/none');
  const key = r.includes('נוסטרו') ? `WITHDRAW_DEPOSIT_LIKE:${r.slice(0, 50)}` : (['open_paper', 'open', 'signal'].includes(r) ? 'opens' : r);
  const g = grp[key] || (grp[key] = { n: 0, realized: 0, fee: 0, tax: 0 });
  g.n++; g.realized += Number(t.realizedPnL || 0); g.fee += Number(t.fee || 0); g.tax += Number(t.tax || 0);
}
for (const [k, g] of Object.entries(grp)) console.log(k, JSON.stringify({ n: g.n, realized: +g.realized.toFixed(2), fee: +g.fee.toFixed(2), tax: +g.tax.toFixed(2) }));

console.log('\n--- deposit/withdraw-like trades in kept 500 ---');
for (const t of pt.filter((t) => Number(t.realizedPnL) && (t.reason || '').match(/נוסטרו|משיכה|הפקדה|withdraw|deposit|חלוקת/))) {
  console.log(new Date(t.timestamp).toISOString(), JSON.stringify({ side: t.side, sym: t.symbol, price: t.price, qty: t.quantity, realizedPnL: t.realizedPnL, cashAfter: t.cashAfter, reason: t.reason }));
}

// Sum of all kept realized vs accumulated
const sumKept = pt.reduce((s, t) => s + Number(t.realizedPnL || 0), 0);
const sumDepositLike = pt.filter((t) => (t.reason || '').includes('נוסטרו')).reduce((s, t) => s + Number(t.realizedPnL || 0), 0);
console.log('\nkept realized sum:', sumKept.toFixed(2), '| realizedPnLAccumulated:', pp.realizedPnLAccumulated);
console.log('cash identity check: initial + realized - tax - openEntryCost =',
  (Number(pp.initialBalance) + Number(pp.realizedPnLAccumulated) - Number(pp.taxAccumulated) - 0.039169 * 44038.03).toFixed(2),
  'vs cash', Number(pp.cash).toFixed(2), '| unexplained gap:', (Number(pp.cash) - (Number(pp.initialBalance) + Number(pp.realizedPnLAccumulated) - Number(pp.taxAccumulated) - 0.039169 * 44038.03)).toFixed(2));

// Check state.vault, nostro accounts, etc. for large amounts
for (const k of ['vault', 'nostro', 'nostroAccounts', 'vaultPortfolio', 'copyTrading']) {
  if (state[k] != null) {
    const s = JSON.stringify(state[k]);
    console.log(`state.${k}: len`, s.length, s.slice(0, 400));
  }
}

// Legacy book data in data/state.json? compare updatedAt
try {
  const stFile = JSON.parse(fs.readFileSync('data/state.json', 'utf8'));
  console.log('\ndata/state.json updatedAt:', stFile.updatedAt, '| paperPortfolio cash:', stFile.paperPortfolio?.cash, '| realized:', stFile.paperPortfolio?.realizedPnLAccumulated);
} catch (e) { console.log('state.json read err', e.message); }

// ledger timeline: earliest/latest created_at and totals
const lrows = db.prepare('SELECT created_at, data FROM firm_trades ORDER BY created_at ASC').all();
console.log('\nledger timeline:', lrows[0]?.created_at, '->', lrows[lrows.length - 1]?.created_at, 'rows', lrows.length);
const lfee = lrows.reduce((s, r) => { try { return s + Number(JSON.parse(r.data).fee || 0); } catch { return s; } }, 0);
console.log('ledger fee total:', lfee.toFixed(2));
