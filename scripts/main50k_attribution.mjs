// Read-only attribution of main_50k paper book P/L after full friction
// (fees, tax as modelled by PaperPortfolio, slippage baked into fills).
// Truth: data/alta.db firm_state row 'main' (state.portfolioHub.books.main_50k).
// Writes reports/main50k-attribution-2026-12-21.json.
// Run: node scripts/main50k_attribution.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio, positionSymbol } from '../src/paper_portfolio.js';

const BOOK_ID = 'main_50k';
const SMALL_SAMPLE_CLOSED = 12; // same threshold as the proven bar oosTrades >= 12

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const stateRow = db.prepare("SELECT state, updated_at FROM firm_state WHERE id='main'").get();
const state = JSON.parse(stateRow.state);
const book = state.portfolioHub?.books?.[BOOK_ID];
if (!book) throw new Error('main_50k book not found');

const pf = new PaperPortfolio({ initialBalance: book.initialBalance });
pf.fromJSON(book.pf || {});
pf.isActive = true;

const deskById = new Map((state.desks || []).map((d) => [d.id, d]));
const leaderByPrefix = (state.portfolioHub?.mirror?.traders ? Object.values(state.portfolioHub.mirror.traders) : []);

function strategyOf(deskId) {
  if (!deskId) return { strategy: '(unknown)', symbol: null, tf: null, kind: 'unknown' };
  if (String(deskId).startsWith('okx_')) {
    const label = String(deskId).slice(4);
    const leader = state.portfolioHub?.mirror?.traders?.[label]
      || leaderByPrefix.find((t) => String(t.name || '').startsWith(label) || label.startsWith(String(t.name || '').slice(0, 5)));
    return { strategy: 'okx_copy_sleeve', symbol: 'multi', tf: null, kind: 'okx_mirror_sleeve', leader: leader?.name || label, leaderCode: leader?.code || null };
  }
  const d = deskById.get(deskId);
  return d
    ? { strategy: d.strategyId || '(none)', symbol: d.symbol, tf: d.tf, kind: 'desk', leader: null }
    : { strategy: '(retired desk)', symbol: null, tf: null, kind: 'desk_unknown', leader: null };
}

function latestRawClose(symbol) {
  try {
    const r = db.prepare('SELECT ts, close FROM raw_bars WHERE symbol=? ORDER BY ts DESC LIMIT 1').get(symbol);
    return r && Number(r.close) > 0 ? { price: Number(r.close), ts: Number(r.ts) } : null;
  } catch { return null; }
}

const marksBook = { ...(book.marks || {}) };
const marksRaw = { ...marksBook };
const rawMarksUsed = {};
for (const key of Object.keys(pf.positions || {})) {
  const p = pf.positions[key];
  const sym = positionSymbol(key, p);
  const r = latestRawClose(sym);
  if (r && (!rawMarksUsed[sym] || r.ts > rawMarksUsed[sym].ts)) rawMarksUsed[sym] = r;
}
for (const [sym, r] of Object.entries(rawMarksUsed)) marksRaw[sym] = r.price;

const initial = book.initialBalance;
const equityStored = Number(book.stats?.equity ?? NaN);
const equityBookMarks = pf.getEquity(marksBook);
const equityRawMarks = pf.getEquity(marksRaw);

// ---------- closed trades (only the retained tail of pf.trades is in state) ----------
const allEvents = Array.isArray(book.pf?.trades) ? book.pf.trades : [];
const closes = allEvents.filter((t) => t.realizedPnL !== undefined);
const opens = allEvents.filter((t) => t.realizedPnL === undefined);
const closedVisibleSum = closes.reduce((s, t) => s + Number(t.realizedPnL || 0), 0);
const closedVisibleTax = closes.reduce((s, t) => s + Number(t.tax || 0), 0);
const closedVisibleFeeOnExit = closes.reduce((s, t) => s + Number(t.fee || 0), 0);
const closedStats = {
  closedTotal: Number(book.stats?.closed || 0),
  winsTotal: Number(book.stats?.wins || 0),
  grossWin: Number(book.stats?.grossWin || 0),
  grossLoss: Number(book.stats?.grossLoss || 0),
  sumPnl: Number(book.stats?.sumPnl || 0),
  feesTotal: Number(pf.totalFeesAccumulated || 0),
  taxTotal: Number(pf.taxAccumulated || 0),
  realizedPnLAccumulated: Number(pf.realizedPnLAccumulated || 0),
  slipModelled: Number(book.stats?.slip || 0),
  maxDdPct: Number(book.stats?.maxDdPct || 0),
  ddPct: Number(book.stats?.ddPct || 0),
  peak: Number(book.stats?.peak || 0),
};
const closedRetained = {
  eventsRetained: allEvents.length,
  opensRetained: opens.length,
  closesRetained: closes.length,
  firstRetainedAt: allEvents.length ? new Date(allEvents[0].timestamp).toISOString() : null,
  lastRetainedAt: allEvents.length ? new Date(allEvents[allEvents.length - 1].timestamp).toISOString() : null,
  closesSumRealizedNetOfFees: +closedVisibleSum.toFixed(2),
  closesSumTax: +closedVisibleTax.toFixed(2),
  closesSumAfterTax: +(closedVisibleSum - closedVisibleTax).toFixed(2),
  closesSumExitFee: +closedVisibleFeeOnExit.toFixed(2),
  visibleWins: closes.filter((t) => Number(t.realizedPnL) > 0).length,
  visibleLosses: closes.filter((t) => Number(t.realizedPnL) <= 0).length,
};
const earlierClosed = {
  closesNotRetained: closedStats.closedTotal - closedRetained.closesRetained,
  note: 'Before 2026-12-21 the hub saved only 25 trade events; the 92 earlier closes have no per-trade record in state or backups and are NOT backfilled.',
  derivedWins: closedStats.winsTotal - closedRetained.visibleWins,
  derivedLosses: (closedStats.closedTotal - closedStats.winsTotal) - closedRetained.visibleLosses,
  derivedSumRealizedNetOfFees: +(closedStats.realizedPnLAccumulated - closedVisibleSum).toFixed(2),
  derivedTax: +(closedStats.taxTotal - closedVisibleTax).toFixed(2),
  derivedSumAfterTax: +((closedStats.realizedPnLAccumulated - closedVisibleSum) - (closedStats.taxTotal - closedVisibleTax)).toFixed(2),
};

// group closed retained trades by desk
const closedByDesk = {};
for (const t of closes) {
  const id = t.deskId || '(none)';
  const g = closedByDesk[id] || (closedByDesk[id] = {
    desk: id, ...strategyOf(id),
    closes: 0, wins: 0, losses: 0, sumRealizedNetOfFees: 0, sumTax: 0, sumExitFee: 0,
    symbols: new Set(), firstAt: t.timestamp, lastAt: t.timestamp,
  });
  g.closes += 1;
  if (Number(t.realizedPnL) > 0) g.wins += 1; else g.losses += 1;
  g.sumRealizedNetOfFees += Number(t.realizedPnL || 0);
  g.sumTax += Number(t.tax || 0);
  g.sumExitFee += Number(t.fee || 0);
  g.symbols.add(t.symbol);
  g.firstAt = Math.min(g.firstAt, t.timestamp);
  g.lastAt = Math.max(g.lastAt, t.timestamp);
}

// ---------- open lots (track keys map 1:1 to lots inside merged positions) ----------
const openLots = [];
for (const [trackKey, tr] of Object.entries(book.track || {})) {
  const sym = tr.symbol;
  const pxBook = Number(marksBook[sym]);
  const pxRaw = Number(marksRaw[sym]);
  const dir = Number(tr.dir) < 0 ? -1 : 1;
  const qty = Math.abs(Number(tr.qty) || 0);
  const entry = Number(tr.entry) || 0;
  // Fee share for this lot: look up the merged position's feePaid proportional to qty.
  const posEntry = Object.entries(pf.positions || {}).find(([k, p]) => positionSymbol(k, p) === sym);
  let feeShare = 0;
  if (posEntry) {
    const p = posEntry[1];
    const pQty = Math.abs(Number(p.quantity) || 0);
    if (pQty > 0 && Number(p.feePaid) > 0) feeShare = Number(p.feePaid) * (qty / pQty);
  }
  let deskId = tr.deskId || null;
  if (!deskId && String(trackKey).startsWith('okx_')) {
    const code = String(trackKey).split('|')[0].slice(4);
    const leader = state.portfolioHub?.mirror?.traders?.[code];
    deskId = `okx_${leader?.name || code}`;
  }
  if (!deskId && deskById.has(trackKey)) deskId = trackKey;
  const pnlBook = pxBook > 0 ? (dir * (pxBook - entry) * qty) : null;
  const pnlRaw = pxRaw > 0 ? (dir * (pxRaw - entry) * qty) : null;
  openLots.push({
    trackKey, desk: deskId, ...strategyOf(deskId),
    symbol: sym, dir, qty: +qty.toFixed(8), entry: +entry.toFixed(6),
    markBook: Number.isFinite(pxBook) ? pxBook : null,
    markRaw: Number.isFinite(pxRaw) ? pxRaw : null,
    markRawAt: rawMarksUsed[sym] ? new Date(rawMarksUsed[sym].ts).toISOString() : null,
    entryFeePaid: +feeShare.toFixed(2),
    unrealizedBook: pnlBook == null ? null : +pnlBook.toFixed(2),
    unrealizedRaw: pnlRaw == null ? null : +pnlRaw.toFixed(2),
    netBook: pnlBook == null ? null : +(pnlBook - feeShare).toFixed(2),
    netRaw: pnlRaw == null ? null : +(pnlRaw - feeShare).toFixed(2),
    openedAt: tr.at ? new Date(tr.at).toISOString() : null,
    openedTs: tr.at || null,
  });
}

// ---------- reconciliation (truth = merged pf positions, average-cost accounting) ----------
// Track lots keep their own fill entries for attribution. After a partial close on a merged
// position (for example an orphan_reconcile close at the merged average entry), the merged
// position's average entry can differ from the weighted track entries. Equity and cash use
// the merged position. The difference is allocated to the lots of the same symbol and shown
// as basisDrift, so per-lot sums equal the book without hiding the drift.
const pfPositions = Object.entries(pf.positions || {}).map(([key, p]) => {
  const sym = positionSymbol(key, p);
  const dir = Number(p.dir) < 0 ? -1 : 1;
  const qty = Math.abs(Number(p.quantity) || 0);
  const entry = Number(p.averageEntryPrice) || 0;
  const pmB = Number(marksBook[sym]);
  const pmR = Number(marksRaw[sym]);
  return {
    key, sym, dir, qty, entry, feePaid: Number(p.feePaid) || 0,
    unrealBook: pmB > 0 ? dir * (pmB - entry) * qty : null,
    unrealRaw: pmR > 0 ? dir * (pmR - entry) * qty : null,
  };
});
const basisDrift = [];
for (const pos of pfPositions) {
  const lots = openLots.filter((l) => l.symbol === pos.sym);
  const lotQty = lots.reduce((s, l) => s + l.qty, 0);
  const trackBook = lots.reduce((s, l) => s + (l.unrealizedBook || 0), 0);
  const trackRaw = lots.reduce((s, l) => s + (l.unrealizedRaw || 0), 0);
  const dB = pos.unrealBook == null ? 0 : pos.unrealBook - trackBook;
  const dR = pos.unrealRaw == null ? 0 : pos.unrealRaw - trackRaw;
  const trackAvg = lotQty > 0 ? lots.reduce((s, l) => s + l.qty * l.entry, 0) / lotQty : null;
  if (Math.abs(dB) >= 0.005 || Math.abs(dR) >= 0.005) {
    basisDrift.push({
      symbol: pos.sym, positionKey: pos.key, qty: +pos.qty.toFixed(8),
      pfAverageEntry: +pos.entry.toFixed(6),
      trackWeightedEntry: trackAvg == null ? null : +trackAvg.toFixed(6),
      entryDiffPerUnit: trackAvg == null ? null : +(trackAvg - pos.entry).toFixed(2),
      costBasisDiffUsd: trackAvg == null ? null : +((trackAvg - pos.entry) * pos.qty).toFixed(2),
      driftBookUsd: +dB.toFixed(2), driftRawUsd: +dR.toFixed(2),
      note: 'Merged pf position uses average cost; track lots keep original fills. Equity is not affected; only per-lot allocation.',
    });
  }
  for (const l of lots) {
    const share = lotQty > 0 ? l.qty / lotQty : 0;
    l.basisAdjustmentBook = +(dB * share).toFixed(2);
    l.basisAdjustmentRaw = +(dR * share).toFixed(2);
    l.unrealizedBook = l.unrealizedBook == null ? null : +(l.unrealizedBook + dB * share).toFixed(2);
    l.unrealizedRaw = l.unrealizedRaw == null ? null : +(l.unrealizedRaw + dR * share).toFixed(2);
    l.netBook = l.unrealizedBook == null ? null : +(l.unrealizedBook - l.entryFeePaid).toFixed(2);
    l.netRaw = l.unrealizedRaw == null ? null : +(l.unrealizedRaw - l.entryFeePaid).toFixed(2);
  }
}
const openFeeTotal = pfPositions.reduce((s, p) => s + p.feePaid, 0);
const openUnrealizedBook = pfPositions.reduce((s, p) => s + (p.unrealBook || 0), 0);
const openUnrealizedRaw = pfPositions.reduce((s, p) => s + (p.unrealRaw || 0), 0);
const posCostTotal = pfPositions.reduce((s, p) => s + p.qty * p.entry, 0);
const cashCheck = {
  cash: +Number(pf.cash).toFixed(2),
  openCostBasis: +posCostTotal.toFixed(2),
  openEntryFees: +openFeeTotal.toFixed(2),
  cashPlusCostPlusFees: +(Number(pf.cash) + posCostTotal + openFeeTotal).toFixed(2),
  initialPlusRealizedMinusTax: +(initial + closedStats.realizedPnLAccumulated - closedStats.taxTotal).toFixed(2),
  diff: +(Number(pf.cash) + posCostTotal + openFeeTotal - (initial + closedStats.realizedPnLAccumulated - closedStats.taxTotal)).toFixed(2),
};
const realizedAfterTax = closedStats.realizedPnLAccumulated - closedStats.taxTotal;
const identityBook = initial + realizedAfterTax + openUnrealizedBook - openFeeTotal;
const identityRaw = initial + realizedAfterTax + openUnrealizedRaw - openFeeTotal;

const netStored = equityStored - initial;
const netBookMarks = equityBookMarks - initial;
const netRawMarks = equityRawMarks - initial;

// ---------- combined per-desk / per-strategy attribution ----------
function bucketKey(deskId) {
  if (!deskId) return '(unknown)';
  if (String(deskId).startsWith('okx_')) return String(deskId);
  const d = deskById.get(deskId);
  return deskId;
}
const buckets = {};
function ensureBucket(deskId) {
  const k = bucketKey(deskId);
  if (!buckets[k]) {
    const s = strategyOf(deskId);
    buckets[k] = {
      desk: k, strategy: s.strategy, symbol: s.symbol, tf: s.tf, kind: s.kind, leader: s.leader || null,
      closesRetained: 0, wins: 0, losses: 0, realizedNetOfFees: 0, tax: 0, realizedAfterTax: 0,
      openLots: 0, openEntryFeePaid: 0, openUnrealizedBook: 0, openUnrealizedRaw: 0,
      totalNetBook: 0, totalNetRaw: 0,
      firstClosedAt: null, lastClosedAt: null, symbols: new Set(), openSymbols: new Set(),
    };
  }
  return buckets[k];
}
for (const g of Object.values(closedByDesk)) {
  const b = ensureBucket(g.desk);
  b.closesRetained += g.closes; b.wins += g.wins; b.losses += g.losses;
  b.realizedNetOfFees += g.sumRealizedNetOfFees; b.tax += g.sumTax;
  b.realizedAfterTax += g.sumRealizedNetOfFees - g.sumTax;
  b.firstClosedAt = b.firstClosedAt == null ? g.firstAt : Math.min(b.firstClosedAt, g.firstAt);
  b.lastClosedAt = b.lastClosedAt == null ? g.lastAt : Math.max(b.lastClosedAt, g.lastAt);
  for (const s of g.symbols) b.symbols.add(s);
}
for (const l of openLots) {
  const b = ensureBucket(l.desk);
  b.openLots += 1;
  b.openEntryFeePaid += l.entryFeePaid;
  b.openUnrealizedBook += l.unrealizedBook || 0;
  b.openUnrealizedRaw += l.unrealizedRaw || 0;
  b.openSymbols.add(l.symbol);
}
const bucketRows = Object.values(buckets).map((b) => {
  b.totalNetBook = b.realizedAfterTax + b.openUnrealizedBook - b.openEntryFeePaid;
  b.totalNetRaw = b.realizedAfterTax + b.openUnrealizedRaw - b.openEntryFeePaid;
  const spanStart = b.firstClosedAt != null ? b.firstClosedAt : Math.min(...openLots.filter((l) => bucketKey(l.desk) === b.desk).map((l) => l.openedTs || Infinity));
  const spanEnd = b.lastClosedAt != null ? b.lastClosedAt : Date.now();
  return {
    desk: b.desk, strategy: b.strategy, symbol: b.symbol, tf: b.tf, kind: b.kind, leader: b.leader,
    closesRetained: b.closesRetained, wins: b.wins, losses: b.losses,
    realizedNetOfFees: +b.realizedNetOfFees.toFixed(2), tax: +b.tax.toFixed(2), realizedAfterTax: +b.realizedAfterTax.toFixed(2),
    openLots: b.openLots, openEntryFeePaid: +b.openEntryFeePaid.toFixed(2),
    openUnrealizedBook: +b.openUnrealizedBook.toFixed(2), openUnrealizedRaw: +b.openUnrealizedRaw.toFixed(2),
    totalNetBook: +b.totalNetBook.toFixed(2), totalNetRaw: +b.totalNetRaw.toFixed(2),
    spanStart: Number.isFinite(spanStart) ? new Date(spanStart).toISOString() : null,
    spanEnd: new Date(spanEnd).toISOString(),
    closedSpan: b.firstClosedAt != null ? { first: new Date(b.firstClosedAt).toISOString(), last: new Date(b.lastClosedAt).toISOString() } : null,
    closedSpanDays: b.firstClosedAt != null ? +((b.lastClosedAt - b.firstClosedAt) / 86400000).toFixed(2) : null,
    symbols: [...b.symbols], openSymbols: [...b.openSymbols],
    sampleTooSmall: b.closesRetained < SMALL_SAMPLE_CLOSED,
    sampleNote: b.closesRetained >= SMALL_SAMPLE_CLOSED ? null
      : (b.closesRetained === 0 ? 'no closed trades retained in state' : `${b.closesRetained} closed trade(s) < ${SMALL_SAMPLE_CLOSED}; too small to judge`),
  };
}).sort((a, b) => a.totalNetBook - b.totalNetBook);

// ---------- strategy aggregation ----------
const strat = {};
for (const r of bucketRows) {
  const key = r.kind === 'okx_mirror_sleeve' ? `okx_mirror_sleeve:${r.desk}` : `${r.symbol || 'multi'} ${r.tf || '-'} ${r.strategy}`;
  const s = strat[key] || (strat[key] = {
    group: key, desks: 0, closesRetained: 0, wins: 0, losses: 0, realizedAfterTax: 0,
    openLots: 0, openUnrealizedBook: 0, openEntryFeePaid: 0, totalNetBook: 0, totalNetRaw: 0,
  });
  s.desks += 1; s.closesRetained += r.closesRetained; s.wins += r.wins; s.losses += r.losses;
  s.realizedAfterTax += r.realizedAfterTax;
  s.openLots += r.openLots; s.openUnrealizedBook += r.openUnrealizedBook; s.openEntryFeePaid += r.openEntryFeePaid;
  s.totalNetBook += r.totalNetBook; s.totalNetRaw += r.totalNetRaw;
}
const strategyRows = Object.values(strat).map((s) => ({
  ...s,
  realizedAfterTax: +s.realizedAfterTax.toFixed(2),
  openUnrealizedBook: +s.openUnrealizedBook.toFixed(2),
  openEntryFeePaid: +s.openEntryFeePaid.toFixed(2),
  totalNetBook: +s.totalNetBook.toFixed(2),
  totalNetRaw: +s.totalNetRaw.toFixed(2),
  sampleTooSmall: s.closesRetained < SMALL_SAMPLE_CLOSED,
})).sort((a, b) => a.totalNetBook - b.totalNetBook);

// ---------- concentration ----------
const absTotal = bucketRows.reduce((s, r) => s + Math.abs(r.totalNetBook), 0);
const concentration = {
  basis: 'totalNetBook (closed after tax + open mark net of entry fee), retained window only',
  absContributionSum: +absTotal.toFixed(2),
  topDetractors: bucketRows.slice(0, 5).map((r) => ({ desk: r.desk, net: r.totalNetBook, shareOfAbsPct: absTotal > 0 ? +(100 * Math.abs(r.totalNetBook) / absTotal).toFixed(1) : null })),
  topContributors: [...bucketRows].reverse().slice(0, 5).map((r) => ({ desk: r.desk, net: r.totalNetBook, shareOfAbsPct: absTotal > 0 ? +(100 * Math.abs(r.totalNetBook) / absTotal).toFixed(1) : null })),
  winnersCount: bucketRows.filter((r) => r.totalNetBook > 0).length,
  losersCount: bucketRows.filter((r) => r.totalNetBook < 0).length,
  flatCount: bucketRows.filter((r) => r.totalNetBook === 0).length,
};

// ---------- per-bot contribution on closed side (visible closes only) ----------
const closedConcentration = {
  basis: 'retained closed trades only (13 of 105)',
  closes: closes.length,
  wins: closedRetained.visibleWins,
  losses: closedRetained.visibleLosses,
  winRatePct: closes.length ? +(100 * closedRetained.visibleWins / closes.length).toFixed(1) : null,
  grossWinUsd: +closes.filter((t) => t.realizedPnL > 0).reduce((s, t) => s + t.realizedPnL, 0).toFixed(2),
  grossLossUsd: +closes.filter((t) => t.realizedPnL <= 0).reduce((s, t) => s + t.realizedPnL, 0).toFixed(2),
  biggestWinners: [...closes].filter((t) => t.realizedPnL > 0).sort((a, b) => b.realizedPnL - a.realizedPnL).slice(0, 5)
    .map((t) => ({ symbol: t.symbol, desk: t.deskId, at: new Date(t.timestamp).toISOString(), pnl: t.realizedPnL, tax: t.tax })),
  biggestLosers: [...closes].sort((a, b) => a.realizedPnL - b.realizedPnL).slice(0, 5)
    .map((t) => ({ symbol: t.symbol, desk: t.deskId, at: new Date(t.timestamp).toISOString(), pnl: t.realizedPnL, tax: t.tax })),
};

const report = {
  generatedAt: new Date().toISOString(),
  stateUpdatedAt: stateRow.updated_at,
  method: {
    book: BOOK_ID,
    fullFrictionPnl: 'equity - initialBalance; fees and tax inside PaperPortfolio (0.1% per side, 25% tax on positive realized, capital loss carry-forward), slippage baked into fills (main slipBps crypto 5 / stock 3, okx sleeve 15)',
    closedTradePnl: 'realizedPnL = gross - exit fee - entry fee share; tax separate',
    openLotPnl: 'dir * (mark - entry) * qty - entry fee share',
    rawMarks: 'latest raw_bars close per symbol when available, else book.marks',
    sampleThreshold: SMALL_SAMPLE_CLOSED,
  },
  bookTotals: {
    initial, equityStored: +equityStored.toFixed(2), equityBookMarks: +equityBookMarks.toFixed(2), equityRawMarks: +equityRawMarks.toFixed(2),
    netStored: +netStored.toFixed(2), netStoredPct: +(100 * netStored / initial).toFixed(2),
    netBookMarks: +netBookMarks.toFixed(2), netBookMarksPct: +(100 * netBookMarks / initial).toFixed(2),
    netRawMarks: +netRawMarks.toFixed(2), netRawMarksPct: +(100 * netRawMarks / initial).toFixed(2),
    cash: +Number(pf.cash).toFixed(2),
    openPositionsStored: Object.keys(pf.positions || {}).length,
    openLots: openLots.length,
    openMarkValueBook: +(equityBookMarks - Number(pf.cash)).toFixed(2),
    openMarkValueRaw: +(equityRawMarks - Number(pf.cash)).toFixed(2),
    realizedNetOfFees: +closedStats.realizedPnLAccumulated.toFixed(2),
    tax: +closedStats.taxTotal.toFixed(2),
    realizedAfterTax: +realizedAfterTax.toFixed(2),
    feesTotal: +closedStats.feesTotal.toFixed(2),
    feesOnOpenEntries: +openFeeTotal.toFixed(2),
    slipModelled: +closedStats.slipModelled.toFixed(2),
    openUnrealizedBook: +openUnrealizedBook.toFixed(2),
    openUnrealizedRaw: +openUnrealizedRaw.toFixed(2),
    splitRealisedVsOpen: {
      realisedAfterTax: +realizedAfterTax.toFixed(2),
      openNetOfEntryFeeBook: +(openUnrealizedBook - openFeeTotal).toFixed(2),
      openNetOfEntryFeeRaw: +(openUnrealizedRaw - openFeeTotal).toFixed(2),
      checkSumBook: +(realizedAfterTax + openUnrealizedBook - openFeeTotal).toFixed(2),
      checkSumRaw: +(realizedAfterTax + openUnrealizedRaw - openFeeTotal).toFixed(2),
    },
    peak: closedStats.peak, maxDdPct: closedStats.maxDdPct, ddPct: closedStats.ddPct,
  },
  reconciliation: {
    identityBook: +identityBook.toFixed(2), equityBookMarks: +equityBookMarks.toFixed(2), diffBook: +(identityBook - equityBookMarks).toFixed(2),
    identityRaw: +identityRaw.toFixed(2), equityRawMarks: +equityRawMarks.toFixed(2), diffRaw: +(identityRaw - equityRawMarks).toFixed(2),
    basis: 'merged pf positions (average cost) for identity; track lots adjusted by basisDrift',
    cashCheck,
    basisDrift,
  },
  retention: {
    hubTradeLimitsEvents: { main: 2000, strategy: 600, mirror: 500 },
    paperPortfolioDefaultEvents: 500,
    mainBookEventsRetained: allEvents.length,
    mainBookClosesRetained: closes.length,
    historyNotRecoverable: earlierClosed.closesNotRetained,
    note: 'New cap keeps full history forward (no invented backfill); old trimmed closes stay aggregate-only.',
  },
  closedStats,
  closedRetained,
  earlierClosedNotAttributable: earlierClosed,
  closedByDesk: Object.values(closedByDesk).map((g) => ({
    desk: g.desk, strategy: g.strategy, symbol: g.symbol, tf: g.tf, kind: g.kind, leader: g.leader,
    closes: g.closes, wins: g.wins, losses: g.losses,
    sumRealizedNetOfFees: +g.sumRealizedNetOfFees.toFixed(2), sumTax: +g.sumTax.toFixed(2),
    sumAfterTax: +(g.sumRealizedNetOfFees - g.sumTax).toFixed(2),
    sumExitFee: +g.sumExitFee.toFixed(2),
    first: new Date(g.firstAt).toISOString(), last: new Date(g.lastAt).toISOString(),
    spanDays: +((g.lastAt - g.firstAt) / 86400000).toFixed(3),
    symbols: [...g.symbols],
    sampleTooSmall: g.closes < SMALL_SAMPLE_CLOSED,
  })).sort((a, b) => a.sumAfterTax - b.sumAfterTax),
  openLots: openLots.sort((a, b) => (a.netBook ?? 0) - (b.netBook ?? 0)),
  perDesk: bucketRows,
  perStrategy: strategyRows,
  concentration,
  closedConcentration,
};
fs.writeFileSync('reports/main50k-attribution-2026-12-21.json', JSON.stringify(report, null, 1));

// ---------- console summary ----------
console.log('stateUpdatedAt:', stateRow.updated_at);
console.log('BOOK: initial', initial, '| equity stored', report.bookTotals.equityStored, '| equity book-marks', report.bookTotals.equityBookMarks, '| equity raw-marks', report.bookTotals.equityRawMarks);
console.log('NET:', JSON.stringify({ stored: report.bookTotals.netStored, storedPct: report.bookTotals.netStoredPct, bookMarks: report.bookTotals.netBookMarks, bookMarksPct: report.bookTotals.netBookMarksPct, rawMarks: report.bookTotals.netRawMarks, rawMarksPct: report.bookTotals.netRawMarksPct }));
console.log('SPLIT:', JSON.stringify(report.bookTotals.splitRealisedVsOpen));
console.log('RECON:', JSON.stringify(report.reconciliation));
console.log('CLOSED STORED:', JSON.stringify(closedStats));
console.log('CLOSED RETAINED:', JSON.stringify(closedRetained));
console.log('EARLIER NOT ATTRIBUTABLE:', JSON.stringify(earlierClosed));
console.log('\nCLOSED BY DESK (retained):');
for (const r of report.closedByDesk) console.log(' ', JSON.stringify(r));
console.log('\nOPEN LOTS:');
for (const l of report.openLots) console.log(' ', l.desk, l.symbol, 'dir', l.dir, 'qty', l.qty, 'entry', l.entry, 'markBook', l.markBook, 'unrealBook', l.unrealizedBook, 'unrealRaw', l.unrealizedRaw, 'fee', l.entryFeePaid, 'netBook', l.netBook, 'netRaw', l.netRaw, 'opened', l.openedAt);
console.log('\nPER DESK:');
for (const r of report.perDesk) console.log(' ', r.desk, '|', r.strategy, '| closes', r.closesRetained, 'W/L', r.wins + '/' + r.losses, '| closedAfterTax', r.realizedAfterTax, '| openLots', r.openLots, 'unrealBook', r.openUnrealizedBook, '| totalNetBook', r.totalNetBook, 'totalNetRaw', r.totalNetRaw, '| smallSample', r.sampleTooSmall);
console.log('\nPER STRATEGY:');
for (const r of report.perStrategy) console.log(' ', r.group, '| desks', r.desks, '| closes', r.closesRetained, '| totalNetBook', r.totalNetBook, 'totalNetRaw', r.totalNetRaw, '| smallSample', r.sampleTooSmall);
console.log('\nCONCENTRATION:', JSON.stringify(concentration));
console.log('CLOSED CONCENTRATION:', JSON.stringify(closedConcentration));
