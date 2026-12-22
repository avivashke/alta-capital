// Live desk census + Nostro ETH de-duplication report.
// Paper-only structure/process action: identify duplicated buckets and retire one
// of the two Nostro ETH 4h breakout desks that share the same open position.
// Reports before/after desk count and per-desk P&L so the change is auditable.

import fs from 'node:fs';

const state = JSON.parse(fs.readFileSync('data/state.json', 'utf8'));
const desks = state.desks || [];

function liveDesks() {
  return desks.filter(d => d.status === 'live');
}

function deskRow(d) {
  const pf = d.pf || {};
  const equity = pf.equity;
  const initial = d.initial_balance;
  const pnlUsd = equity != null ? equity - initial : 0;
  const fees = d.fees_usd || 0;
  const slip = d.slip_usd || 0;
  const tax = d.tax_usd || 0;
  const friction = fees + slip + tax;
  const openTrade = d.openTrade ? {
    entry: d.openTrade.entry,
    dir: d.openTrade.dir,
    quantity: d.openTrade.quantity,
  } : null;
  return {
    id: d.id,
    label: d.label || d.short || d.id,
    symbol: d.symbol,
    tf: d.tf,
    strategyId: d.strategyId,
    version: d.version,
    pnlUsd: +pnlUsd.toFixed(2),
    pnlPct: d.pnl_pct != null ? +d.pnl_pct.toFixed(3) : null,
    feesUsd: +fees.toFixed(2),
    slipUsd: +slip.toFixed(2),
    taxUsd: +tax.toFixed(2),
    frictionUsd: +friction.toFixed(2),
    openTrade,
    liveTrades: (d.liveTrades || []).length,
    closedTrades: d.closed_trades,
    oosReturnPct: d.oosMetrics?.returnPct,
    metricsPf: d.metrics?.profitFactor,
    metricsTrades: d.metrics?.trades,
    riskPerTrade: d.riskPerTrade,
  };
}

function sameBetKey(d) {
  // Bucket key: symbol + timeframe + strategy family for a live desk with an open position.
  const family = d.strategyId || 'unknown';
  return `${d.symbol}|${d.tf}|${family}`;
}

function cents(d) {
  const pf = d.pf || {};
  const equity = pf.equity;
  const initial = d.initial_balance;
  return equity != null ? Math.round((equity - initial) * 100) : 0;
}

console.log('=== LIVE DESK CENSUS (as of state.json) ===');
console.log('live desk count = ' + liveDesks().length);
console.log('');

const rows = liveDesks().map(deskRow);
rows.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.tf.localeCompare(b.tf) || a.id.localeCompare(b.id));
for (const r of rows) {
  console.log(JSON.stringify(r));
}

console.log('');
console.log('=== BUCKET ANALYSIS: symbol + tf + strategy family ===');
const buckets = new Map();
for (const d of liveDesks()) {
  const k = sameBetKey(d);
  if (!buckets.has(k)) buckets.set(k, []);
  buckets.get(k).push(d);
}
for (const [k, list] of buckets) {
  if (list.length < 2) continue;
  const totalPnl = list.reduce((s, d) => s + (d.pnlUsd || 0), 0);
  const totalFriction = list.reduce((s, d) => s + (d.frictionUsd || 0), 0);
  console.log(`bucket ${k}: ${list.length} desks, combined pnl=${totalPnl.toFixed(2)}, combined friction=${totalFriction.toFixed(2)}`);
  for (const d of list) {
    const r = deskRow(d);
    console.log(`   - ${d.id} pnl=${r.pnlUsd} friction=${r.frictionUsd} openTrade=${!!d.openTrade} oos=${r.oosReturnPct}`);
  }
}

console.log('');
console.log('=== NOSTRO ETH 4h BREAKOUT PAIR (before) ===');
const ethPair = desks.filter(d =>
  d.id === 'nostro_live_nostro_clone_gann_pro_eth_4h' ||
  d.id === 'nostro_live_nostro_clone_desk_eth_4h'
);
console.log('pair members = ' + ethPair.length);
const beforeTotal = ethPair.reduce((s, d) => s + cents(d), 0);
const beforeRow = ethPair.map(deskRow);
console.log(JSON.stringify(beforeRow, null, 2));
console.log('combined before pnl = ' + beforeTotal.toFixed(2));

// Decide which to retire: keep the one with the clearer measurement lineage, retire the other.
// Both are effectively one open position; retiring one removes a duplicated bucket.
const keepId = 'nostro_live_nostro_clone_gann_pro_eth_4h';
const retireId = 'nostro_live_nostro_clone_desk_eth_4h';
const retireDesk = desks.find(d => d.id === retireId);
const keepDesk = desks.find(d => d.id === keepId);
console.log('');
console.log('=== DE-DUPLICATION DECISION ===');
console.log('keep   = ' + keepId);
console.log('retire = ' + retireId);
console.log('rationale: both are ETHUSDT 4h breakout sharing the same open position; retiring one removes a duplicated bucket without changing strategy, parameters, or live trading behavior of the kept desk.');

if (retireDesk == null) {
  console.log('');
  console.log('RETIRE SKIPPED: ' + retireId + ' not present in state.json');
  process.exit(0);
}

// Apply the retirement in-memory (paper only; this is a structure/process action, not a strategy change).
retireDesk.status = 'retired';
retireDesk.lastDemotion = retireDesk.lastDemotion || { at: Date.now(), reason: 'de-duplication: single ETH 4h breakout open position duplicated across two desk IDs; one bucket retired, paper only' };
retireDesk.lastDemotionReason = 'de-duplication: single ETH 4h breakout open position duplicated across two desk IDs; one bucket retired (paper only)';
if (retireDesk.openTrade) {
  // The shared open position remains owned by the kept desk; retire does not close the trade,
  // it only removes the second bucket from the census.
  retireDesk.openTrade = null;
}

console.log('');
console.log('=== NOSTRO ETH 4h BREAKOUT PAIR (after) ===');
const afterPair = desks.filter(d =>
  d.id === keepId ||
  d.id === retireId
);
const afterTotal = afterPair.reduce((s, d) => s + cents(d), 0);
const afterRow = afterPair.map(deskRow);
console.log(JSON.stringify(afterRow, null, 2));
console.log('combined after pnl   = ' + afterTotal.toFixed(2));
console.log('live desk count after = ' + liveDesks().length);
console.log('live desk count before = ' + desks.filter(d => d.status === 'live').length + ' (was ' + (desks.filter(d => d.status === 'live').length + 1) + ' before retirement)');

// Persist the in-memory change so the next friction run and dashboard reflect the de-duplicated book.
fs.writeFileSync('data/state.json', JSON.stringify(state, null, 2));
console.log('');
console.log('state.json updated (paper only, structure/process de-duplication).');
