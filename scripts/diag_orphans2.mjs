// Evidence: locate orphan_reconcile records in state.json, list the worst closes,
// and compare each exit price with the real Binance close at that time.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const st = JSON.parse(fs.readFileSync('data/state.json', 'utf8'));
const hits = [];
function walk(node, path) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((v, i) => walk(v, `${path}[${i}]`)); return; }
  if (node.reason === 'orphan_reconcile') hits.push({ path, node });
  for (const k of Object.keys(node)) walk(node[k], `${path}.${k}`);
}
walk(st, 'state');
const buckets = {};
for (const h of hits) {
  const k = h.path.replace(/\[\d+\]/g, '[]');
  buckets[k] = (buckets[k] || 0) + 1;
}
console.log('orphan_reconcile records in data/state.json:', hits.length, JSON.stringify(buckets));
console.log('sample path:', hits[0]?.path);
console.log('sample node:', JSON.stringify(hits[0]?.node));

// Group trades / closes by shape
const trades = [];
for (const h of hits) {
  const n = h.node;
  if (n.pnl !== undefined || n.pnlPct !== undefined || n.price !== undefined || n.exitPrice !== undefined) trades.push(n);
}
console.log('\n-- orphan nodes with numeric fields --');
const keys = new Set();
for (const n of trades) Object.keys(n).forEach((k) => keys.add(k));
console.log('keys:', [...keys].join(','));

const db = new DatabaseSync('data/alta.db', { readOnly: true });
function realClose(symbol, ts) {
  const base = String(symbol || '').replace(/USDT$|USD$|=X|-USD/g, '');
  for (const sym of [`${base}USDT`, `${base}USD`, String(symbol)]) {
    for (const tf of ['1h', '4h', '1d']) {
      const r = db.prepare('SELECT close, ts FROM raw_bars WHERE symbol=? AND tf=? AND ts<=? ORDER BY ts DESC LIMIT 1').get(sym, tf, ts + 3600 * 1000);
      if (r) return { px: r.close, sym, tf, barAt: new Date(r.ts).toISOString() };
    }
  }
  return null;
}

const allTrades = st.paperPortfolio?.trades || [];
const listed = trades.map((t) => {
  const exit = Number(t.price || 0);
  const ts = Number(t.timestamp || 0);
  const pnl = Number(t.realizedPnL ?? t.pnl ?? 0);
  const qty = Number(t.quantity || 0);
  // The open fill of the same desk+symbol right before this close (opposite side).
  let prev = null;
  for (const o of allTrades) {
    if (o === t) continue;
    if (o.deskId !== t.deskId || o.symbol !== t.symbol) continue;
    if (o.reason === 'orphan_reconcile') continue;
    if (Number(o.timestamp) < ts && (!prev || Number(o.timestamp) > Number(prev.timestamp))) prev = o;
  }
  const entry = prev ? Number(prev.price) : null;
  const pnlPct = entry ? +((Number(t.dir || 1) * (exit - entry) / entry) * 100).toFixed(2) : null;
  const rc = ts ? realClose(t.symbol, ts) : null;
  return { deskId: t.deskId ?? t.desk_id ?? t.botId, symbol: t.symbol, dir: t.dir, side: t.side, entry, exit, qty, pnl, pnlPct, ts, tsIso: ts ? new Date(ts).toISOString() : null, entryIso: prev ? new Date(Number(prev.timestamp)).toISOString() : null, realPx: rc?.px ?? null, realBarAt: rc?.barAt ?? null, ratio: rc && exit ? +(exit / rc.px).toFixed(2) : null };
});
const sorted = [...listed].sort((a, b) => a.pnl - b.pnl);
console.log('\nTop 15 losses among orphan closes:');
for (const t of sorted.slice(0, 15)) {
  console.log([t.deskId, t.symbol, 'dir=' + t.dir, 'entry=' + t.entry, 'exit=' + t.exit, 'real=' + t.realPx, 'ratio=' + t.ratio, 'pnl=' + t.pnl, 'pnl%=' + t.pnlPct, t.tsIso].join(' | '));
}
const ratios = {};
for (const t of listed) {
  if (t.ratio == null) { ratios['no_data'] = (ratios['no_data'] || 0) + 1; continue; }
  const k = Math.abs(t.ratio - 1) < 0.02 ? 'exit ≈ real (±2%)' : t.ratio > 1 ? 'exit > real' : 'exit < real';
  ratios[k] = (ratios[k] || 0) + 1;
}
console.log('\nexit vs real:', JSON.stringify(ratios));
const exitVals = {};
for (const t of listed) exitVals[t.exit] = (exitVals[t.exit] || 0) + 1;
console.log('distinct exit prices:', JSON.stringify(exitVals));
console.log('total orphan pnl$:', listed.reduce((a, t) => a + (Number.isFinite(t.pnl) ? t.pnl : 0), 0).toFixed(2));
fs.writeFileSync('reports/orphan-evidence.json', JSON.stringify({ count: hits.length, buckets, listed: listed.map(({ n, ...r }) => r) }, null, 1));
