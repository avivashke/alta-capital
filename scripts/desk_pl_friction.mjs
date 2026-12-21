// Corrected paper P/L after full friction, per live bot/desk (read-only).
// Truth: data/alta.db firm_state row 'main' (state.desks + per-desk hub books) + firm_trades.
// Run: node scripts/desk_pl_friction.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { applyConsistentLoserRule, RISK_ENGINE } from '../src/risk_engine.js';

const FEE_ROUND_TRIP_PCT = 0.2; // observed ledger fee rate: 0.1% per side, 2 sides per closed trade

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);
const books = state.portfolioHub?.books || {};
const ledger = db.prepare('SELECT data FROM firm_trades').all()
  .map((r) => { try { return JSON.parse(r.data); } catch { return null; } })
  .filter(Boolean);

const feeByDesk = {};
const ledgerClosesByDesk = {};
for (const t of ledger) {
  const id = t.desk_id || '(none)';
  feeByDesk[id] = +(Number(feeByDesk[id] || 0) + Number(t.fee || 0) + Number(t.tax || 0)).toFixed(6);
  if (t.reason && !['open', 'open_paper', 'signal'].includes(t.reason)) {
    const g = ledgerClosesByDesk[id] || (ledgerClosesByDesk[id] = { n: 0, pnlPctSum: 0 });
    g.n += 1; g.pnlPctSum = +(g.pnlPctSum + Number(t.pnl_pct || 0)).toFixed(3);
  }
}

function findBook(deskId) {
  if (books[`desk_${deskId}`]) return books[`desk_${deskId}`];
  const pref = `desk_${deskId.slice(0, 55)}`;
  const k = Object.keys(books).find((key) => key.startsWith(pref));
  return k ? books[k] : null;
}

const now = Date.now();
const live = (state.desks || []).filter((d) => d.status === 'live');
const rows = live.map((d) => {
  const b = findBook(d.id);
  const pf = b?.pf || {};
  const stats = b?.stats || {};
  const trades = (d.liveTrades || []).filter((t) => Number.isFinite(Number(t?.pct)));
  const grossPct = +trades.reduce((s, t) => s + Number(t.pct), 0).toFixed(3);
  const wins = trades.filter((t) => Number(t.pct) > 0).length;
  const adjustedTrades = trades.map((t) => ({ ...t, pct: +(Number(t.pct) - FEE_ROUND_TRIP_PCT).toFixed(3) }));
  const adjustedPct = +adjustedTrades.reduce((s, t) => s + Number(t.pct), 0).toFixed(3);
  const ruleGross = applyConsistentLoserRule({ ...d, liveTrades: trades, livePnl: grossPct }, now);
  const ruleNet = applyConsistentLoserRule({ ...d, liveTrades: adjustedTrades, livePnl: adjustedPct }, now);
  const init = Number(b?.initialBalance ?? 10000);
  const realizedNetUsd = Number(pf.realizedPnLAccumulated || 0);
  const taxUsd = Number(pf.taxAccumulated || 0);
  const feesUsd = Number(pf.totalFeesAccumulated || 0);
  const open = Object.keys(pf.positions || {}).length;
  const equityUsd = Number.isFinite(Number(stats.equity)) ? Number(stats.equity) : init + realizedNetUsd - taxUsd;
  const netUsd = +(equityUsd - init).toFixed(2);
  const netPct = +((netUsd / init) * 100).toFixed(3);
  return {
    desk: d.id, symbol: d.symbol, tf: d.tf, strategyId: d.strategyId,
    liveTrades: trades.length, wins, winRate: trades.length ? +(100 * wins / trades.length).toFixed(1) : null,
    livePctSumGross: grossPct,
    livePctSumAfterFee: adjustedPct,
    book: b ? {
      closed: Number(stats.closed || 0),
      wins: Number(stats.wins || 0),
      realizedNetUsd: +realizedNetUsd.toFixed(2),
      feesUsd: +feesUsd.toFixed(2),
      taxUsd: +taxUsd.toFixed(2),
      realizedAfterTaxUsd: +(realizedNetUsd - taxUsd).toFixed(2),
      openPositions: open,
      equityUsd: +equityUsd.toFixed(2),
      netUsd,
      netPct,
    } : null,
    ledgerFeesUsd: feeByDesk[d.id] || 0,
    ledgerCloses: ledgerClosesByDesk[d.id] || { n: 0, pnlPctSum: 0 },
    demotionGross: ruleGross.action,
    demotionAfterFee: ruleNet.action,
    demotionReason: ruleNet.reason || ruleGross.reason || null,
    negativeAfterFriction: netUsd < 0,
    meetsDemotion: ruleGross.action !== 'keep' || ruleNet.action !== 'keep',
  };
}).sort((a, b) => (a.book?.netPct ?? 0) - (b.book?.netPct ?? 0));

const negatives = rows.filter((r) => r.negativeAfterFriction);
const demote = rows.filter((r) => r.meetsDemotion);
const report = {
  stateUpdatedAt: stateRow.updated_at,
  method: {
    fullFrictionUsd: 'book.equity - initialBalance (realized net of entry+exit fees, minus tax, plus open positions marked)',
    feeRoundTripPctAssumption: FEE_ROUND_TRIP_PCT,
    demotionRule: RISK_ENGINE.loserRule,
  },
  liveDesks: rows.length,
  negativeAfterFrictionDesks: negatives.map((r) => ({ desk: r.desk, netUsd: r.book?.netUsd ?? null, netPct: r.book?.netPct ?? null, liveTrades: r.liveTrades, realizedNetUsd: r.book?.realizedNetUsd, feesUsd: r.book?.feesUsd, taxUsd: r.book?.taxUsd })),
  desksMeetingDemotion: demote.map((r) => ({ desk: r.desk, actionGross: r.demotionGross, actionAfterFee: r.demotionAfterFee, reason: r.demotionReason })),
  totals: {
    bookNetUsd: +rows.reduce((s, r) => s + (r.book?.netUsd ?? 0), 0).toFixed(2),
    feesUsd: +rows.reduce((s, r) => s + (r.book?.feesUsd ?? 0), 0).toFixed(2),
    taxUsd: +rows.reduce((s, r) => s + (r.book?.taxUsd ?? 0), 0).toFixed(2),
  },
  rows,
};
fs.writeFileSync('reports/desk-pl-friction.json', JSON.stringify(report, null, 1));

console.log('stateUpdatedAt:', stateRow.updated_at, '| live desks:', rows.length);
console.log('desk | sym tf strat | closed | liveTrades | gross% | afterFee% | net$ | net% | fees$ | tax$ | open | demote(gross/net)');
for (const r of rows) {
  const b = r.book || {};
  console.log([
    r.desk, r.symbol, r.tf, r.strategyId,
    'closed=' + (b.closed ?? '-'),
    'lt=' + r.liveTrades, 'gross=' + r.livePctSumGross, 'netPctTrades=' + r.livePctSumAfterFee,
    'net$=' + (b.equityUsd != null ? +(b.equityUsd - 10000).toFixed(2) : '-'),
    'net%=' + (b.netPct ?? '-'), 'fees=' + (b.feesUsd ?? '-'), 'tax=' + (b.taxUsd ?? '-'), 'open=' + (b.openPositions ?? '-'),
    r.demotionGross + '/' + r.demotionAfterFee,
  ].join(' | '));
}
console.log('\nnegative after friction:', JSON.stringify(report.negativeAfterFrictionDesks));
console.log('meet demotion:', JSON.stringify(report.desksMeetingDemotion));
console.log('totals:', JSON.stringify(report.totals));
