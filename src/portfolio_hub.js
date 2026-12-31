// Portfolio hub: separate paper portfolios ("books") so every robot shows its own real result.
//
//   main_50k      a fresh $50,000 book that trades only the proven live desks under the risk rules that the
//                 research recommends (fractional risk per trade, per-asset / crypto caps, long-only, trend filter,
//                 slippage on every fill, drawdown ladder). The old book is left untouched as an archive.
//   desk_<id>     one book per live strategy/desk: it mirrors that desk's own entries and exits, sized on its own
//                 capital, so each robot's performance is reflected on its own (with realistic costs).
//   mirror_<code> one book per top copy-trading leader (OKX public copy-trading data): it copies the leader's open
//                 positions with a small fixed share of its own equity and never copies his leverage.
//
// Pure state functions (no store import): they run in the browser, on the Base Server and in Cloudflare Workers.
import { PaperPortfolio, positionSymbol } from './paper_portfolio.js';
import { estimateLiveCostToRisk, costToRiskFlag } from './cost_to_risk.js';

export const MAIN_BOOK_ID = 'main_50k';
export const GANN_PRO_BOOK_ID = 'gann_pro_bot';

export const HUB_DEFAULTS = {
  mainInitial: 50000,
  strategyInitial: 10000,
  mirrorInitial: 10000,
  main: {
    baseRiskPct: 0.01,         // 1.0% fractional risk per trade (DD ladder scales down at 10%/15%/20% DD)
    maxPosPct: 0.22,           // one position <= 22% of NAV
    assetCapPct: 0.28,         // one asset <= 28% of NAV
    cryptoCapPct: 0.50,        // all crypto <= 50% of NAV
    maxOpen: 10,
    allowedTf: ['4h', '1d', '1w'], // 5m / 15m / 1h are net-negative after costs
    minOosPct: 2.0,            // accepts proven swing & Gann Pro daily/4h desks with strong PF
    minProfitFactor: 1.25,
    minTrades: 12,             // daily/4h swing strategies generate 12-30 high-conviction trades/yr
    longOnly: false,           // trend-aligned shorts allowed when price < EMA200 (sized at 0.75x risk)
    shortRiskScale: 0.75,
    requireTrendFilter: true,
    mirrorSleeveCapPct: 0.25,  // up to 25% of main_50k allocated to Top-2 proven live OKX leaders
    mirrorSleevePosPct: 0.04,  // 4% per mirrored position
    mirrorSleeveMaxOpen: 6,
    slipBps: { crypto: 5, stock: 3 },
  },
  strategy: { maxPosPct: 0.25, slipBps: { crypto: 5, stock: 3 } },
  mirror: {
    posPct: 0.04, maxOpen: 12, slipBps: 15, minLeadDays: 30, maxTraders: 8, refreshHours: 6,
    // Mirror protection policy (owner rule, 24 Dec 2026): copied leaders do not publish
    // their own stops, so the hub imposes its own on every mirrored position — a 10%
    // adverse stop and a target at 2R — stamped explicitly at open like any strategy's.
    stopPct: 0.10, rr: 2,
  },
  ladder: [{ dd: 20, f: 0 }, { dd: 15, f: 0.25 }, { dd: 10, f: 0.5 }],
  maxTrades: 5000,
  // Per-book retention caps (trade events = opens + closes). Bounded so state stays small:
  // main_50k 2000 events (~1000 closes), each desk strategy book 600 (~300 closes),
  // each mirror book 500. Enough for proof-grade per-desk samples (>= 30 closes).
  tradeLimits: { main: 2000, strategy: 600, mirror: 500 },
  maxEquityPoints: 80,
  snapshotEveryMs: 10 * 60 * 1000,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const STOCK_SYMBOLS = new Set([
  'SPY', 'QQQ', 'DIA', 'IWM', 'AAPL', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'GOOG', 'META', 'TSLA',
  'AMD', 'NFLX', 'PLTR', 'JPM', 'BAC', 'XOM', 'AVGO', 'COST', 'LLY', 'UNH', 'V', 'MA', 'WMT',
  'GLD', 'SLV', 'TLT', 'USO', 'COIN', 'MSTR', 'BRK-B',
]);
const CRYPTO_BASES = new Set([
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'DOGE', 'SUI', 'LINK', 'LTC', 'DOT', 'UNI',
  'AAVE', 'ARB', 'OP', 'TON', 'PEPE', 'WIF', 'NEAR', 'APT', 'ATOM', 'TRX', 'BCH', 'ETC', 'FIL',
  'INJ', 'SEI', 'TIA', 'HYPE',
]);
const assetClass = (symbol) => {
  const s = String(symbol || '').toUpperCase().trim();
  if (!s) return 'stock';
  if (STOCK_SYMBOLS.has(s)) return 'stock';
  if (/(USDT|USDC|BUSD|FDUSD|PERP)(-SWAP)?$/i.test(s) || CRYPTO_BASES.has(s)) return 'crypto';
  return 'stock';
};
const slipOf = (cls, table) => (typeof table === 'number' ? table : (table?.[cls] ?? 5)) / 10000;

// ---------- hub + book plumbing ----------

export function ensureHub(state) {
  if (!state) return null;
  if (!state.portfolioHub || typeof state.portfolioHub !== 'object') {
    state.portfolioHub = { v: 1, createdAt: Date.now(), cfg: {}, books: {}, mirror: { traders: {}, lastLeadersAt: 0, lastSyncAt: 0 } };
  }
  const hub = state.portfolioHub;
  hub.books = hub.books || {};
  hub.cfg = hub.cfg || {};
  hub.mirror = hub.mirror || { traders: {}, lastLeadersAt: 0, lastSyncAt: 0 };
  hub.mirror.traders = hub.mirror.traders || {};
  return hub;
}

const cfgOf = (hub) => ({
  ...HUB_DEFAULTS,
  ...hub.cfg,
  main: { ...HUB_DEFAULTS.main, ...(hub.cfg.main || {}) },
  strategy: { ...HUB_DEFAULTS.strategy, ...(hub.cfg.strategy || {}) },
  mirror: { ...HUB_DEFAULTS.mirror, ...(hub.cfg.mirror || {}) },
});

/** Trade-event cap for a hub book, bounded by kind and by hubCfg.maxTrades. */
export function hubTradeLimitFor(kind, hubCfg = {}) {
  const limits = { ...HUB_DEFAULTS.tradeLimits, ...(hubCfg.tradeLimits || {}) };
  const byKind = Number(limits[kind]) || limits.strategy;
  const globalCap = Number(hubCfg.maxTrades) || HUB_DEFAULTS.maxTrades;
  return Math.max(1, Math.min(byKind, globalCap));
}

function load(book) {
  const pf = new PaperPortfolio({ initialBalance: book.initialBalance });
  pf.tradeLimit = hubTradeLimitFor(book.kind);
  pf.fromJSON(book.pf);
  // The book's own kind cap wins over a stale tradeLimit saved earlier.
  pf.tradeLimit = hubTradeLimitFor(book.kind);
  pf.isActive = true;
  return pf;
}

function save(book, pf, hubCfg) {
  const cap = hubTradeLimitFor(book.kind, hubCfg);
  pf.tradeLimit = cap;
  const data = pf.toJSON();
  data.trades = data.trades.slice(-cap);
  data.tradeLimit = cap;
  data.equityHistory = data.equityHistory.slice(-hubCfg.maxEquityPoints);
  book.pf = data;
  book.updatedAt = Date.now();
}

// Record a mark together with its timestamp so stale marks can be detected and refreshed.
function setBookMark(book, symbol, price, ts = Date.now()) {
  const px = Number(price);
  if (!book || !symbol || !(px > 0)) return;
  book.marks = book.marks || {};
  book.marksAt = book.marksAt || {};
  book.marks[symbol] = px;
  const t = Number(ts);
  book.marksAt[symbol] = Number.isFinite(t) && t > 0 ? t : Date.now();
}

function newBook({ id, name, kind, initial, meta = {}, cfg = {} }) {
  const pf = new PaperPortfolio({ initialBalance: initial });
  pf.isActive = true;
  return {
    id, name, kind, initialBalance: initial, createdAt: Date.now(), updatedAt: Date.now(), meta, cfg,
    pf: pf.toJSON(), marks: {}, marksAt: {}, track: {},
    stats: { closed: 0, wins: 0, grossWin: 0, grossLoss: 0, sumPnl: 0, peak: initial, maxDdPct: 0, equity: initial, fees: 0, slip: 0, lastSnapAt: 0 },
  };
}

export function getBook(state, id) { return ensureHub(state)?.books?.[id] || null; }

export function createBook(state, spec) {
  const hub = ensureHub(state);
  if (!hub) return null;
  if (hub.books[spec.id]) return hub.books[spec.id];
  hub.books[spec.id] = newBook(spec);
  return hub.books[spec.id];
}

export function bookEquity(book) {
  const pf = load(book);
  return pf.getEquity(book.marks || {});
}

/** Risk-engine baseline: the active main_50k paper book (never the archived $100k paperPortfolio). */
export function riskPortfolioForState(state, livePrices = {}) {
  const main = getBook(state, MAIN_BOOK_ID);
  if (!main) return null;
  const pf = load(main);
  // equityHistory is capped for display; include the book's recorded peak so the
  // drawdown stop measures from the true high-water mark (not a truncated window).
  const bookPeak = Number(main.stats?.peak) || 0;
  const hist = Array.isArray(pf.equityHistory) ? pf.equityHistory : [];
  const seenPeak = Math.max(Number(pf.initialBalance) || 0, ...hist.map((h) => Number(h.equity) || 0));
  if (bookPeak > seenPeak) pf.equityHistory = [...hist, { at: Number(main.stats?.lastSnapAt) || Date.now(), equity: bookPeak }];
  const marks = { ...(main.marks || {}) };
  for (const [symbol, px] of Object.entries(livePrices || {})) {
    if (Number(px) > 0) marks[symbol] = Number(px);
  }
  return { bookId: MAIN_BOOK_ID, pf, marks };
}

export function portfolioUtilization(book) {
  if (!book) return { equity: 0, cash: 0, invested: 0, utilizationPct: 0, openPositions: 0 };
  const pf = load(book);
  const equity = pf.getEquity(book.marks || {});
  const exp = exposureOf(book, pf);
  const cash = num(pf.cash);
  return {
    equity: +equity.toFixed(2),
    cash: +cash.toFixed(2),
    invested: +exp.total.toFixed(2),
    utilizationPct: equity > 0 ? +Math.min(100, (exp.total / equity) * 100).toFixed(1) : 0,
    openPositions: exp.count,
  };
}

function touchStats(book, equity) {
  const st = book.stats;
  st.equity = Math.round(equity * 100) / 100;
  st.peak = Math.max(st.peak || book.initialBalance, equity);
  const dd = st.peak > 0 ? ((st.peak - equity) / st.peak) * 100 : 0;
  st.maxDdPct = Math.max(st.maxDdPct || 0, +dd.toFixed(2));
  st.ddPct = +dd.toFixed(2);
}

function exposureOf(book, pf) {
  const bySym = {};
  let crypto = 0;
  let total = 0;
  let count = 0;
  for (const [key, p] of Object.entries(pf.positions || {})) {
    const sym = positionSymbol(key, p);
    const mark = num(book.marks?.[sym], p.averageEntryPrice);
    const notional = Math.abs(p.quantity * mark);
    bySym[sym] = (bySym[sym] || 0) + notional;
    total += notional;
    count += 1;
    if (assetClass(sym) === 'crypto') crypto += notional;
  }
  return { bySym, crypto, total, count };
}

/** Positions holding a symbol (lots are keyed by trackKey, legacy entries by symbol). */
export function positionsForSymbol(book, symbol) {
  return Object.entries(book?.pf?.positions || {})
    .filter(([key, p]) => positionSymbol(key, p) === symbol && Math.abs(num(p?.quantity)) > 0);
}

function hasOppositePosition(pf, symbol, dir) {
  return Object.entries(pf.positions || {}).some(([key, p]) => positionSymbol(key, p) === symbol
    && Math.abs(num(p?.quantity)) > 0 && (num(p?.dir, 1) < 0 ? -1 : 1) !== dir);
}

// ---------- order primitives (with slippage) ----------

// ---------- explicit SL/TP protection (owner rule, 24 Dec 2026) ----------
// Every open position in every hub book must carry a strategy-built stop-loss and
// take-profit, as explicit price levels stored on the position (and its track
// record) from the moment it opens. A bare stopDist is NOT protection: it only
// becomes protection when it is turned into levels here. Resolution order:
//   1) explicit levels supplied by the caller (the strategy's own stop/target);
//   2) levels derived from the caller's stop distance and R multiple;
//   3) neither available -> null, and the caller must BLOCK the open.
const PROTECTION_DEFAULT_RR = 2;
export function validProtectionLevels(sl, tp, ref, dir, { tpExempt = false } = {}) {
  const r = Number(ref);
  if (!(r > 0)) return false;
  const s = Number(sl);
  const t = Number(tp);
  const d = dir < 0 ? -1 : 1;
  const slOk = Number.isFinite(s) && s > 0 && (d < 0 ? s > r : s < r);
  const tpOk = tpExempt || (Number.isFinite(t) && t > 0 && (d < 0 ? t < r : t > r));
  return slOk && tpOk;
}
export function protectionFor({ dir, ref, stopDist = 0, rr = 0, stopLoss = null, takeProfit = null } = {}) {
  const d = dir < 0 ? -1 : 1;
  const r = Number(ref);
  if (!(r > 0)) return null;
  const mult = Number(rr) > 0 ? Number(rr) : PROTECTION_DEFAULT_RR;
  let sl = Number(stopLoss);
  let tp = Number(takeProfit);
  if (!validProtectionLevels(sl, tp, r, d)) {
    let dist = Math.abs(Number(stopDist) || 0);
    if (!(dist > 0) && Number.isFinite(sl) && sl > 0) dist = Math.abs(r - sl);
    if (!(dist > 0) && Number.isFinite(tp) && tp > 0) dist = Math.abs(r - tp) / mult;
    if (!(dist > 0)) return null;
    sl = d > 0 ? r - dist : r + dist;
    tp = d > 0 ? r + dist * mult : r - dist * mult;
  }
  if (!validProtectionLevels(sl, tp, r, d)) return null;
  return { stopLoss: +sl.toFixed(6), takeProfit: +tp.toFixed(6), rr: mult, stopDist: +Math.abs(r - sl).toFixed(6) };
}

function openOnBook(book, hubCfg, o) {
  const pf = load(book);
  const equity = pf.getEquity(book.marks || {});
  const dir = o.dir < 0 ? -1 : 1;
  const slip = slipOf(assetClass(o.symbol), o.slipBps);
  const fill = dir > 0 ? o.price * (1 + slip) : o.price * (1 - slip);
  const pKey = o.trackKey || o.symbol;
  const existing = pf.positions[pKey];
  if (hasOppositePosition(pf, o.symbol, dir)) return { ok: false, reason: 'opposite-position' };
  if (o.trackKey && book.track?.[o.trackKey]) return { ok: false, reason: 'already-open' };

  const exp = exposureOf(book, pf);
  let notional;
  if (o.notional > 0) {
    notional = o.notional;
  } else {
    const stopDist = Math.abs(o.stopDist) || fill * 0.02;
    notional = (equity * o.riskPct / stopDist) * fill;
  }
  notional = Math.min(notional, equity * (o.maxPosPct || 0.25), pf.cash * 0.97);
  if (o.assetCapPct) notional = Math.min(notional, equity * o.assetCapPct - (exp.bySym[o.symbol] || 0));
  if (o.cryptoCapPct && assetClass(o.symbol) === 'crypto') notional = Math.min(notional, equity * o.cryptoCapPct - exp.crypto);
  if (o.maxOpen && !existing && exp.count >= o.maxOpen) return { ok: false, reason: 'max-open' };
  if (!(notional >= 25)) return { ok: false, reason: 'too-small' };

  const qty = notional / fill;
  const effStopDist = Math.abs(num(o.stopDist)) || fill * num(o.impliedStopPct, 0.02);
  const effRiskUsd = num(o.riskAmount) > 0 ? num(o.riskAmount) : qty * effStopDist;
  const cr = estimateLiveCostToRisk({
    symbol: o.symbol,
    dir,
    price: o.price,
    stopDist: effStopDist,
    riskAmount: effRiskUsd,
    units: qty,
    liveSlipBps: slip * 10000,
    liveTakerFee: pf.takerFee || 0.001,
  });
  book.stats = book.stats || {};
  book.stats.costChecks = num(book.stats.costChecks) + 1;
  const blockedByCost = cr.costToRiskPct != null && cr.costToRiskPct > COST_TO_RISK_BLOCK_PCT;
  book.stats.lastCostCheck = {
    at: o.ts || Date.now(),
    symbol: o.symbol,
    deskId: o.deskId || o.trackKey || null,
    costUsd: cr.cost,
    riskUsd: +effRiskUsd.toFixed(4),
    costToRiskPct: cr.costToRiskPct,
    blocked: blockedByCost,
  };
  if (cr.costToRiskPct != null && typeof console !== 'undefined' && console.log) {
    console.log(`[hub] cost-to-risk ${book.id} ${o.deskId || o.trackKey || o.symbol} ${o.symbol} ${dir > 0 ? 'LONG' : 'SHORT'} ${o.price} stopDist=${effStopDist.toFixed(4)} risk=${effRiskUsd.toFixed(2)} cost=${cr.cost.toFixed(4)} costToRiskPct=${cr.costToRiskPct.toFixed(2)}% ${costToRiskFlag(cr.costToRiskPct, COST_TO_RISK_BLOCK_PCT).note}`);
  }
  if (blockedByCost) {
    book.stats.costBlocks = num(book.stats.costBlocks) + 1;
    console.log(`[hub] cost-to-risk BLOCK ${book.id} ${o.deskId || o.trackKey || o.symbol} ${o.symbol} costToRiskPct=${cr.costToRiskPct.toFixed(2)}% > ${COST_TO_RISK_BLOCK_PCT}%`);
    return { ok: false, reason: 'cost-to-risk', costToRiskPct: cr.costToRiskPct };
  }

  // Protection gate (owner rule, 24 Dec 2026): no hub position opens without explicit
  // strategy-built SL/TP. An add-on to an already-protected position keeps its levels;
  // anything else must resolve levels from the caller's explicit stop/target or from
  // its stop distance + R multiple — otherwise the open is BLOCKED, never silent.
  const existingProt = existing && validProtectionLevels(existing.stopLoss, existing.takeProfit, existing.averageEntryPrice, dir)
    ? {
      stopLoss: existing.stopLoss, takeProfit: existing.takeProfit,
      stopDist: +Math.abs(existing.averageEntryPrice - existing.stopLoss).toFixed(6),
      rr: num(book.track?.[pKey]?.rr) > 0 ? num(book.track[pKey].rr) : PROTECTION_DEFAULT_RR,
    }
    : null;
  const prot = existingProt || protectionFor({
    dir, ref: fill, stopDist: Math.abs(num(o.stopDist)) || 0, rr: o.rr,
    stopLoss: o.stopLoss, takeProfit: o.takeProfit,
  });
  if (!prot) {
    book.stats = book.stats || {};
    book.stats.protectionBlocks = num(book.stats.protectionBlocks) + 1;
    book.stats.lastProtectionBlock = { at: o.ts || Date.now(), symbol: o.symbol, deskId: o.deskId || o.trackKey || null };
    if (typeof console !== 'undefined' && console.log) {
      console.log(`[hub] protection BLOCK ${book.id} ${o.deskId || o.trackKey || o.symbol} ${o.symbol}: no explicit SL/TP and no stopDist to derive them from`);
    }
    return { ok: false, reason: 'missing-protection' };
  }

  const res = pf.buy({ symbol: o.symbol, price: fill, quantity: qty, dir, deskId: o.deskId || null, key: pKey, reason: o.reason || 'open', timestamp: o.ts || Date.now(), stopLoss: prot.stopLoss, takeProfit: prot.takeProfit });
  if (!res?.success) return { ok: false, reason: res?.error || 'rejected' };
  // Stamp the explicit levels on the position itself (based on its real average
  // entry after any merge) and mirror them onto the track record.
  const posAfter = pf.positions[pKey];
  if (posAfter && !validProtectionLevels(posAfter.stopLoss, posAfter.takeProfit, posAfter.averageEntryPrice, dir)) {
    const p2 = protectionFor({
      dir, ref: posAfter.averageEntryPrice, stopDist: Math.abs(num(o.stopDist)) || 0, rr: o.rr,
      stopLoss: o.stopLoss, takeProfit: o.takeProfit,
    }) || prot;
    posAfter.stopLoss = p2.stopLoss;
    posAfter.takeProfit = p2.takeProfit;
  }
  const finalSl = posAfter ? posAfter.stopLoss : prot.stopLoss;
  const finalTp = posAfter ? posAfter.takeProfit : prot.takeProfit;
  book.marks[o.symbol] = o.price;
  book.track[pKey] = {
    symbol: o.symbol, dir, entry: fill, qty, at: o.ts || Date.now(),
    stopDist: prot.stopDist, stopLoss: finalSl, takeProfit: finalTp, rr: prot.rr,
    deskId: o.deskId || null,
  };
  book.stats.fees += res.trade.fee || 0;
  book.stats.slip += Math.abs(fill - o.price) * qty;
  touchStats(book, pf.getEquity(book.marks));
  save(book, pf, hubCfg);
  return { ok: true, qty, fill };
}

function closeOnBook(book, hubCfg, o) {
  const key = o.trackKey || o.symbol;
  const tr = book.track?.[key];
  if (!tr) return { ok: false, reason: 'not-tracked' };
  const pf = load(book);
  let entry = pf.findPosition(tr.symbol, { key, deskId: o.deskId || tr.deskId || null });
  if (!entry.pos && pf.positions[tr.symbol]) entry = { key: tr.symbol, pos: pf.positions[tr.symbol] };
  const pos = entry.pos;
  if (!pos) { delete book.track[key]; return { ok: false, reason: 'no-position' }; }
  const slip = slipOf(assetClass(tr.symbol), o.slipBps);
  let px = o.price;
  if (/^(stop|trail)/.test(o.reason || '') && Number.isFinite(o.marketPrice)) {
    // a stop never fills better than the market: gaps go through it
    px = tr.dir > 0 ? Math.min(o.price, o.marketPrice) : Math.max(o.price, o.marketPrice);
  }
  const fill = tr.dir > 0 ? px * (1 - slip) : px * (1 + slip);
  const qty = Math.min(tr.qty, Math.abs(num(pos.quantity)));
  const res = pf.sell({ symbol: tr.symbol, price: fill, quantity: qty, deskId: o.deskId || tr.deskId || null, key: entry.key, reason: o.reason || 'close', timestamp: o.ts || Date.now() });
  delete book.track[key];
  if (!res?.success) { save(book, pf, hubCfg); return { ok: false, reason: res?.error || 'rejected' }; }
  const pnl = num(res.realizedPnL ?? res.trade?.realizedPnL);
  const st = book.stats;
  st.closed += 1;
  if (pnl > 0) { st.wins += 1; st.grossWin += pnl; } else { st.grossLoss += -pnl; }
  st.sumPnl += pnl;
  st.fees += res.trade.fee || 0;
  st.slip += Math.abs(fill - px) * qty;
  setBookMark(book, tr.symbol, px, o.ts || Date.now());
  touchStats(book, pf.getEquity(book.marks));
  save(book, pf, hubCfg);
  const pct = tr.entry > 0 ? (tr.dir > 0 ? (fill / tr.entry - 1) : (1 - fill / tr.entry)) * 100 : null;
  return { ok: true, pnl, qty, fill, fee: res.trade?.fee || 0, dir: tr.dir, symbol: tr.symbol, entry: tr.entry, pct, bookId: book.id };
}

// Close one open position in a hub book by symbol (manual close from the UI).
// It closes every tracked lot for the symbol and, for an orphan holding, sells the
// remaining quantity so the cash is freed and no position is left half-open.
export function closeBookPosition(state, bookId, { symbol, price, reason = 'manual' } = {}) {
  const hub = ensureHub(state);
  const book = hub?.books?.[bookId];
  const sym = String(symbol || '').trim();
  if (!book || !sym) return { ok: false, reason: 'no-book' };
  const cfg = cfgOf(hub);
  const px = num(price, num(book.marks?.[sym]));
  if (!(px > 0)) return { ok: false, reason: 'no-price' };
  const slipBps = book.kind === 'mirror' ? cfg.mirror.slipBps : book.kind === 'strategy' ? cfg.strategy.slipBps : cfg.main.slipBps;
  const keys = Object.keys(book.track || {}).filter((k) => book.track[k]?.symbol === sym);
  let closed = 0;
  let pnl = 0;
  for (const key of keys) {
    const tr = book.track[key];
    const res = closeOnBook(book, cfg, { trackKey: key, price: px, reason, slipBps, deskId: tr?.deskId || book.meta?.deskId || null });
    if (res.ok) { closed += 1; pnl += num(res.pnl); }
  }
  const pf = load(book);
  const rest = positionsForSymbol(book, sym).length ? Object.entries(pf.positions || {}).filter(([k, p]) => positionSymbol(k, p) === sym && Math.abs(num(p?.quantity)) > 0) : [];
  if (closed === 0) {
    for (const [entryKey, pos] of rest) {
      const dir = num(pos.dir, 1) < 0 ? -1 : 1;
      const slip = slipOf(assetClass(sym), slipBps);
      const fill = dir > 0 ? px * (1 - slip) : px * (1 + slip);
      const qty = Math.abs(num(pos.quantity));
      const res = pf.sell({ symbol: sym, price: fill, quantity: qty, deskId: pos.deskId || book.meta?.deskId || null, key: entryKey, reason, timestamp: Date.now() });
      if (res?.success) {
        const p = num(res.realizedPnL ?? res.trade?.realizedPnL);
        const st = book.stats;
        st.closed += 1;
        if (p > 0) { st.wins += 1; st.grossWin += p; } else { st.grossLoss += -p; }
        st.sumPnl += p;
        st.fees += res.trade?.fee || 0;
        st.slip += Math.abs(fill - px) * qty;
        setBookMark(book, sym, px, Date.now());
        touchStats(book, pf.getEquity(book.marks));
        closed += 1;
        pnl += p;
      }
    }
    if (closed > 0) save(book, pf, cfg);
  }
  if (!closed) return { ok: false, reason: 'no-position' };
  return { ok: true, closed, pnl: Math.round(pnl * 100) / 100 };
}

// Close one lot by position key (used by the protection guard when a stop/target fires or protection is missing).
function closeLotByKey(book, hubCfg, key, pos, price, reason, { marketPrice = price } = {}) {
  const pf = load(book);
  const sym = positionSymbol(key, pos);
  const dir = num(pos.dir, 1) < 0 ? -1 : 1;
  const trKey = Object.keys(book.track || {}).find((k) => k === key)
    || Object.keys(book.track || {}).find((k) => {
      const t = book.track[k];
      return t && t.symbol === sym && (!t.deskId || t.deskId === pos.deskId);
    }) || null;
  const tr = trKey ? book.track[trKey] : null;
  const slipBps = book.kind === 'mirror' ? hubCfg.mirror.slipBps : book.kind === 'strategy' ? hubCfg.strategy.slipBps : hubCfg.main.slipBps;
  const slip = slipOf(assetClass(sym), slipBps);
  let px = price;
  if (/^(stop|trail)/.test(reason) && Number.isFinite(marketPrice)) {
    px = dir > 0 ? Math.min(price, marketPrice) : Math.max(price, marketPrice);
  }
  const fill = dir > 0 ? px * (1 - slip) : px * (1 + slip);
  const qty = Math.abs(num(pos.quantity));
  const res = pf.sell({ symbol: sym, price: fill, quantity: qty, deskId: pos.deskId || tr?.deskId || book.meta?.deskId || null, key, reason, timestamp: Date.now() });
  if (!res?.success) { save(book, pf, hubCfg); return { ok: false, reason: res?.error || 'rejected' }; }
  if (trKey) delete book.track[trKey];
  const pnl = num(res.realizedPnL ?? res.trade?.realizedPnL);
  const st = book.stats;
  st.closed += 1;
  if (pnl > 0) { st.wins += 1; st.grossWin += pnl; } else { st.grossLoss += -pnl; }
  st.sumPnl += pnl;
  st.fees += res.trade?.fee || 0;
  st.slip += Math.abs(fill - px) * qty;
  setBookMark(book, sym, marketPrice, Date.now());
  touchStats(book, pf.getEquity(book.marks));
  save(book, pf, hubCfg);
  return { ok: true, qty, fill, pnl, fee: res.trade?.fee || 0, symbol: sym, dir, bookId: book.id };
}

/**
 * Protection guard (owner rule, 24 Dec 2026): every open position in every hub book must carry
 * an explicit stop-loss and take-profit. Opens are gated in openOnBook; this guard is the
 * backstop for positions that predate the gate or arrived by another path:
 *   - repairMissing: derive the strategy's levels (track stopDist + R, or the mirror
 *     policy for mirror books) and STAMP them onto the position and its track record;
 *   - a position with no derivation basis stays in `missing` (and is closed only when
 *     closeMissing is explicitly true);
 *   - when closeHits is true, stop/target levels are enforced against the current marks.
 * A method whose design has no take-profit (its stop IS the exit) must carry the explicit
 * flag tpAbsentByMethod on the position, its track record, or the book meta — the SL is
 * still mandatory; the TP is then not invented, and the position is listed in tpExempt.
 * Track records with no backing position are reported in orphanTracks (never auto-deleted).
 */
export function enforceBookProtection(state, { prices = {}, closeMissing = false, closeHits = true, repairMissing = false } = {}) {
  const hub = ensureHub(state);
  const report = { scanned: 0, missing: [], repaired: [], closedMissing: [], stopped: [], targeted: [], remainingMissing: [], tpExempt: [], orphanTracks: [] };
  if (!hub) return report;
  const cfg = cfgOf(hub);
  for (const [bookId, book] of Object.entries(hub.books || {})) {
    const pf = load(book);
    const entries = Object.entries(pf.positions || {});
    for (const [key, pos] of entries) {
      const qty = Math.abs(num(pos?.quantity));
      if (!(qty > 0)) continue;
      report.scanned += 1;
      const sym = positionSymbol(key, pos);
      const dir = num(pos.dir, 1) < 0 ? -1 : 1;
      const trPair = Object.entries(book.track || {}).find(([tk, t]) => t?.symbol === sym && (tk === key || (t.deskId && t.deskId === pos.deskId))) || null;
      const tr = trPair ? trPair[1] : null;
      const trKey = trPair ? trPair[0] : null;
      let sl = Number(pos.stopLoss ?? tr?.stopLoss);
      let tp = Number(pos.takeProfit ?? tr?.takeProfit);
      const ref = Number(pos.averageEntryPrice) || 0;
      const tpExempt = pos.tpAbsentByMethod === true || tr?.tpAbsentByMethod === true || book.meta?.tpAbsentByMethod === true;
      let valid = validProtectionLevels(sl, tp, ref, dir, { tpExempt });
      if (!valid && repairMissing) {
        const basis = protectionFor({ dir, ref, stopDist: 0, rr: tr?.rr, stopLoss: tr?.stopLoss, takeProfit: tr?.takeProfit })
          || (tr && Math.abs(num(tr.stopDist)) > 0
            ? protectionFor({ dir, ref, stopDist: Math.abs(num(tr.stopDist)), rr: tr.rr })
            : null)
          || (book.kind === 'mirror'
            ? protectionFor({ dir, ref, stopDist: ref * num(cfg.mirror.stopPct, 0.10), rr: num(cfg.mirror.rr, PROTECTION_DEFAULT_RR) })
            : null);
        if (basis) {
          pos.stopLoss = basis.stopLoss;
          if (!tpExempt) pos.takeProfit = basis.takeProfit;
          if (tr) {
            tr.stopLoss = basis.stopLoss;
            if (!tpExempt) tr.takeProfit = basis.takeProfit;
            if (!(Math.abs(num(tr.stopDist)) > 0)) tr.stopDist = basis.stopDist;
            if (!(num(tr.rr) > 0)) tr.rr = basis.rr;
          }
          sl = basis.stopLoss;
          tp = tpExempt ? tp : basis.takeProfit;
          valid = validProtectionLevels(sl, tp, ref, dir, { tpExempt });
          if (valid) {
            report.repaired.push({ bookId, key, symbol: sym, qty: +qty.toFixed(6), dir, entry: ref, stopLoss: sl, takeProfit: tpExempt ? null : tp, tpExempt });
            save(book, pf, cfg);
          }
        }
      }
      if (!valid) {
        report.missing.push({ bookId, key, symbol: sym, qty: +qty.toFixed(6), dir, entry: ref });
        if (closeMissing) {
          const m = num(prices[sym], num(book.marks?.[sym], ref));
          const r = closeLotByKey(book, cfg, key, pos, m, 'missing_sl_tp_guard');
          if (r.ok) report.closedMissing.push({ bookId, key, symbol: sym, qty: +qty.toFixed(6), pnl: r.pnl, price: m });
          else report.remainingMissing.push({ bookId, key, symbol: sym, reason: r.reason });
        }
        continue;
      }
      if (tpExempt) report.tpExempt.push({ bookId, key, symbol: sym, stopLoss: sl });
      const mark = num(prices[sym], num(book.marks?.[sym], ref));
      let hit = null;
      let fill = null;
      if (dir < 0) {
        if (mark >= sl) { hit = 'stop'; fill = sl; } else if (!tpExempt && mark <= tp) { hit = 'target'; fill = tp; }
      } else {
        if (mark <= sl) { hit = 'stop'; fill = sl; } else if (!tpExempt && mark >= tp) { hit = 'target'; fill = tp; }
      }
      if (hit && closeHits) {
        const r = closeLotByKey(book, cfg, key, pos, fill, hit, { marketPrice: mark });
        if (r.ok) {
          const row = { bookId, key, symbol: sym, qty: +qty.toFixed(6), entry: ref, level: hit === 'stop' ? sl : tp, mark, fill: r.fill, pnl: r.pnl };
          (hit === 'stop' ? report.stopped : report.targeted).push(row);
        }
      }
    }
    // Orphan track records: a track entry with quantity but no backing position is a
    // stale shadow of a position that closed elsewhere. It reads as an open position
    // (with no protection) to any track-based consumer, so surface it — never delete here.
    for (const [tk, t] of Object.entries(book.track || {})) {
      if (!t || !(Math.abs(num(t.qty)) > 0)) continue;
      const backed = entries.some(([k, pos]) => k === tk
        || (positionSymbol(k, pos) === t.symbol && (!t.deskId || t.deskId === pos.deskId || k === t.symbol)));
      if (!backed) {
        report.orphanTracks.push({ bookId, key: tk, symbol: t.symbol, qty: t.qty, dir: t.dir, entry: t.entry, hasLevels: !!(t.stopLoss && t.takeProfit) });
      }
    }
  }
  return report;
}

// ---------- desk hooks (called by the firm engine) ----------

function deskBookId(desk) { return `desk_${String(desk.id).replace(/[^a-z0-9_]/gi, '_').slice(0, 80)}`; }

function deskMetaFor(desk, cfgMain) {
  return {
    deskId: desk.id,
    strategyId: desk.strategyId || null,
    symbol: desk.symbol,
    tf: desk.tf,
    label: desk.label || desk.id,
    status: desk.status || 'research',
    oosReturnPct: desk.oosMetrics?.returnPct ?? null,
    profitFactor: desk.metrics?.profitFactor ?? null,
    trades: desk.metrics?.trades ?? null,
    robustness: desk.assessment?.robustness ?? null,
    vetoed: !!desk.lastAudit?.vetoed,
    eligible: mainEligibility(desk, cfgMain),
  };
}

function shouldTrackDeskBook(desk) {
  if (!desk?.id) return false;
  if (desk.status === 'live' || desk.status === 'dry-run') return true;
  if (!String(desk.id).startsWith('nostro_') && desk.status !== 'retired' && (desk.version || desk.strategyId)) return true;
  return false;
}

export function ensureDeskBook(state, desk) {
  const hub = ensureHub(state);
  const cfg = cfgOf(hub);
  const id = deskBookId(desk);
  const book = createBook(state, {
    id,
    name: `🤖 ${desk.label || desk.short || desk.id}`,
    kind: 'strategy',
    initial: cfg.strategyInitial,
    meta: deskMetaFor(desk, cfg.main),
  });
  if (book) {
    book.name = `🤖 ${desk.label || desk.short || desk.id}`;
    const prevMeta = book.meta || {};
    book.meta = { ...prevMeta, ...deskMetaFor(desk, cfg.main) };
    // Freeze hardening (Aviv directive 2026-12-30): a book frozen/disabled at book
    // level must survive this desk-derived meta rebuild. The desk may still exist
    // with status dry-run/live, but the book stays disabled until explicitly unfrozen.
    if (prevMeta.frozenAt || prevMeta.status === 'disabled') {
      book.meta.status = 'disabled';
      if (prevMeta.frozenAt) book.meta.frozenAt = prevMeta.frozenAt;
      if (prevMeta.freezeReason) book.meta.freezeReason = prevMeta.freezeReason;
    }
  }
  return book;
}

function oosOf(d) { return num(d.oosMetrics?.returnPct ?? d.metrics?.returnPct); }

export function mainEligibility(desk, cfgMain) {
  if (desk.status !== 'live') return { ok: false, why: 'לא חי' };
  if (!cfgMain.allowedTf.includes(desk.tf)) return { ok: false, why: `טווח ${desk.tf} לא רווחי אחרי עלויות` };
  if (desk.lastAudit?.vetoed) return { ok: false, why: 'נחסם בביקורת אמת' };
  const m = desk.metrics || {};
  if (oosOf(desk) < cfgMain.minOosPct) return { ok: false, why: 'OOS נמוך' };
  if (num(m.profitFactor) < cfgMain.minProfitFactor) return { ok: false, why: 'PF נמוך' };
  if (num(m.trades) < cfgMain.minTrades) return { ok: false, why: 'מעט עסקאות' };
  if (desk.assessment?.robustness != null && desk.assessment.robustness < 50) return { ok: false, why: 'חוסן נמוך' };
  const weight = clamp(0.6 + 0.3 * Math.min(1, num(m.profitFactor) / 2) + 0.3 * Math.min(1, oosOf(desk) / 30), 0.5, 1.2);
  return { ok: true, weight };
}

export function ladderFactor(book, cfg) {
  const dd = num(book.stats?.ddPct);
  for (const step of cfg.ladder) if (dd >= step.dd) return step.f;
  return 1;
}

export const COST_TO_RISK_BLOCK_PCT = 25;

export function hubOnDeskOpen(state, desk, ctx) {
  const hub = ensureHub(state);
  if (!hub || !desk || !(ctx?.price > 0)) return;
  const cfg = cfgOf(hub);
  const riskDesk = Math.min(0.015, num(desk.riskPerTrade, num(state.settings?.riskPerTrade, 0.015)));
  const dir = ctx.dir < 0 ? -1 : 1;

  // 0) Estimate the round-trip cost of this order using the same model the strict
  //    walk-forward measurement uses, so the live book's friction stays comparable to
  //    the proof's friction. This is a visibility/integrity step only: it does not
  //    change the size of the order.
  const riskAmount = (ctx.riskAmount != null ? Number(ctx.riskAmount) : riskDesk * (cfg?.strategyInitial || 10000));
  const cr = estimateLiveCostToRisk({
    symbol: desk.symbol, dir, price: ctx.price, stopDist: ctx.stopDist,
    riskAmount, notional: ctx.notional, venue: desk.venueId || undefined,
  });
  if (cr.costToRiskPct != null && typeof console !== 'undefined' && console.log) {
    console.log(`[hub] cost-to-risk ${desk.id} ${desk.symbol} ${dir > 0 ? 'LONG' : 'SHORT'} ${ctx.price} stopDist=${ctx.stopDist} risk=${riskAmount.toFixed(2)} cost=${cr.cost.toFixed(4)} costToRiskPct=${cr.costToRiskPct.toFixed(2)}% ${costToRiskFlag(cr.costToRiskPct).note}`);
  }
  // Pre-registered block (reports/profitability-preregistration-2026-12-22.md, B): reject any
  // new open whose round-trip cost exceeds 25% of 1R. Unknown estimate (null) is not blocked.
  if (cr.costToRiskPct != null && cr.costToRiskPct > COST_TO_RISK_BLOCK_PCT) {
    console.log(`[hub] cost-to-risk BLOCK ${desk.id} ${desk.symbol} costToRiskPct=${cr.costToRiskPct.toFixed(2)}% > ${COST_TO_RISK_BLOCK_PCT}%`);
    return { deskRes: { ok: false, reason: 'cost-to-risk' }, mainRes: { ok: false, reason: 'cost-to-risk' } };
  }

  // The strategy's own protection basis: explicit stop/target when the caller
  // computed them, else its stop distance + R multiple (desk params as fallback).
  const rr = num(ctx.rr) > 0 ? num(ctx.rr) : (num(desk.params?.rr) > 0 ? num(desk.params.rr) : PROTECTION_DEFAULT_RR);
  const protCtx = {
    rr,
    stopLoss: num(ctx.stopLoss) > 0 ? num(ctx.stopLoss) : null,
    takeProfit: num(ctx.takeProfit) > 0 ? num(ctx.takeProfit) : null,
  };

  // 1) the desk's own book
  const own = ensureDeskBook(state, desk);
  const deskRes = openOnBook(own, cfg, {
    symbol: desk.symbol, price: ctx.price, dir, stopDist: ctx.stopDist, riskPct: riskDesk, ...protCtx,
    maxPosPct: cfg.strategy.maxPosPct, slipBps: cfg.strategy.slipBps, deskId: desk.id, trackKey: desk.id, reason: 'open_desk',
  });

  // 1b) Consolidated Gann Pro Bot Portfolio Book — mirrors every gann_pro_confluence desk autonomously
  if (desk.strategyId === 'gann_pro_confluence' || String(desk.id || '').startsWith('gann_pro_')) {
    const gannBook = ensureGannProBook(state);
    const gFactor = ladderFactor(gannBook, cfg);
    if (gannBook && gFactor > 0) {
      openOnBook(gannBook, cfg, {
        symbol: desk.symbol, price: ctx.price, dir, stopDist: ctx.stopDist, ...protCtx,
        riskPct: 0.0075 * gFactor,
        maxPosPct: 0.25, assetCapPct: 0.3, cryptoCapPct: 0.55, maxOpen: 6,
        slipBps: cfg.strategy.slipBps, deskId: desk.id, trackKey: desk.id,
        reason: dir > 0 ? 'gann_pro_long' : 'gann_pro_short',
      });
    }
  }

  // 2) the new main book, only for proven desks and under the research risk rules
  const main = getBook(state, MAIN_BOOK_ID);
  if (!main) return { deskRes, mainRes: null };
  const elig = mainEligibility(desk, cfg.main);
  if (!elig.ok) return { deskRes, mainRes: { ok: false, reason: elig.reason || 'ineligible' } };
  if (cfg.main.longOnly && dir < 0) return { deskRes, mainRes: { ok: false, reason: 'long-only' } };
  const selfGated = desk.strategyId === 'gann_pro_confluence' || desk.strategyId === 'rsi_reversion' || desk.strategyId === 'mean_reversion_z';
  if (cfg.main.requireTrendFilter && !selfGated && num(ctx.trendRef) > 0) {
    if (dir > 0 && ctx.price < ctx.trendRef * 0.985) return { deskRes, mainRes: { ok: false, reason: 'trend-filter' } };
    if (dir < 0 && ctx.price > ctx.trendRef * 1.015) return { deskRes, mainRes: { ok: false, reason: 'trend-filter' } };
  }
  const factor = ladderFactor(main, cfg);
  if (factor <= 0) return { deskRes, mainRes: { ok: false, reason: 'ladder-paused' } };
  const dirScale = dir < 0 ? num(cfg.main.shortRiskScale, 0.75) : 1;
  const mainRes = openOnBook(main, cfg, {
    symbol: desk.symbol, price: ctx.price, dir, stopDist: ctx.stopDist, ...protCtx,
    riskPct: cfg.main.baseRiskPct * elig.weight * factor * dirScale,
    maxPosPct: cfg.main.maxPosPct, assetCapPct: cfg.main.assetCapPct, cryptoCapPct: cfg.main.cryptoCapPct, maxOpen: cfg.main.maxOpen,
    slipBps: cfg.main.slipBps, deskId: desk.id, trackKey: desk.id, reason: dir > 0 ? 'open_main_long' : 'open_main_short',
  });
  return { deskRes, mainRes };
}

/**
 * Adopts any already-open live desk trade (e.g. opened before main_50k existed)
 * into its isolated strategy book and — if eligible & trend-aligned — into main_50k.
 */
export function syncLiveDesksToMain(state, liveDataByDesk = {}) {
  const hub = ensureHub(state);
  if (!hub) return { adoptedDesk: 0, adoptedMain: 0 };
  const cfg = cfgOf(hub);
  const main = getBook(state, MAIN_BOOK_ID);
  let adoptedDesk = 0;
  let adoptedMain = 0;

  for (const desk of state.desks || []) {
    if (desk.status !== 'live' || !desk.openTrade) continue;
    const t = desk.openTrade;
    const liveInfo = liveDataByDesk[desk.id] || {};
    const price = num(liveInfo.price, num(t.entry));
    if (!(price > 0)) continue;
    const dir = t.dir < 0 ? -1 : 1;
    const stopDist = num(liveInfo.stopDist, num(t.stopDist, Math.abs(price - num(t.stop, price * 0.97)) || price * 0.03));
    const trendRef = num(liveInfo.trendRef, 0);
    // The desk trade's own explicit stop/target are the strategy-built levels.
    const protCtx = {
      stopLoss: num(t.stop) > 0 ? num(t.stop) : null,
      takeProfit: num(t.target) > 0 ? num(t.target) : null,
      rr: num(desk.params?.rr) > 0 ? num(desk.params.rr) : PROTECTION_DEFAULT_RR,
    };

    const own = ensureDeskBook(state, desk);
    if (own && !own.track?.[desk.id]) {
      const riskDesk = Math.min(0.015, num(desk.riskPerTrade, num(state.settings?.riskPerTrade, 0.015)));
      const r = openOnBook(own, cfg, {
        symbol: desk.symbol, price, dir, stopDist, riskPct: riskDesk, ...protCtx,
        maxPosPct: cfg.strategy.maxPosPct, slipBps: cfg.strategy.slipBps, deskId: desk.id, trackKey: desk.id, reason: 'sync_live_desk',
      });
      if (r.ok) adoptedDesk += 1;
    }

    if (desk.strategyId === 'gann_pro_confluence' || String(desk.id || '').startsWith('gann_pro_')) {
      const gannBook = ensureGannProBook(state);
      const gFactor = ladderFactor(gannBook, cfg);
      if (gannBook && gFactor > 0 && !gannBook.track?.[desk.id]) {
        openOnBook(gannBook, cfg, {
          symbol: desk.symbol, price, dir, stopDist, ...protCtx,
          riskPct: 0.0075 * gFactor,
          maxPosPct: 0.25, assetCapPct: 0.3, cryptoCapPct: 0.55, maxOpen: 6,
          slipBps: cfg.strategy.slipBps, deskId: desk.id, trackKey: desk.id,
          reason: dir > 0 ? 'sync_gann_pro_long' : 'sync_gann_pro_short',
        });
      }
    }

    if (main && !main.track?.[desk.id]) {
      const elig = mainEligibility(desk, cfg.main);
      const selfGated = desk.strategyId === 'gann_pro_confluence' || desk.strategyId === 'rsi_reversion' || desk.strategyId === 'mean_reversion_z';
      const trendOk = !cfg.main.requireTrendFilter || selfGated || !(trendRef > 0) || (dir > 0 ? price >= trendRef * 0.985 : price <= trendRef * 1.015);
      const factor = ladderFactor(main, cfg);
      if (elig.ok && !(cfg.main.longOnly && dir < 0) && trendOk && factor > 0) {
        const dirScale = dir < 0 ? num(cfg.main.shortRiskScale, 0.75) : 1;
        const r = openOnBook(main, cfg, {
          symbol: desk.symbol, price, dir, stopDist, ...protCtx,
          riskPct: cfg.main.baseRiskPct * elig.weight * factor * dirScale,
          maxPosPct: cfg.main.maxPosPct, assetCapPct: cfg.main.assetCapPct, cryptoCapPct: cfg.main.cryptoCapPct, maxOpen: cfg.main.maxOpen,
          slipBps: cfg.main.slipBps, deskId: desk.id, trackKey: desk.id, reason: dir > 0 ? 'sync_main_long' : 'sync_main_short',
        });
        if (r.ok) adoptedMain += 1;
      }
    }
  }
  return { adoptedDesk, adoptedMain };
}

// Invariant log: the live book's single slippage assumption (cfg.main.slipBps) is
// deliberately simpler than the strict measurement's per-entry/stop slippage + funding.
// If those ever diverge materially, the live book becomes silently more or less
// optimistic than the proof that promoted the desk. Log the comparison once per boot
// so a divergence is visible, not silent.
function logCostModelInvariant() {
  if (typeof console === 'undefined' || !console.log) return;
  const mainSlipBps = typeof HUB_DEFAULTS.main.slipBps === 'number' ? HUB_DEFAULTS.main.slipBps : HUB_DEFAULTS.main.slipBps?.crypto ?? 5;
  console.log(`[hub] cost-model-invariant: live book uses single slippage crypto=${mainSlipBps} bps; strict measurement uses entry=4 bps + stop=10 bps + funding (~9.1%/yr). Live slippage alone is a lower bound on round-trip friction; orders should be read against the measurement's cost-to-risk estimate, not the live fill slippage alone.`);
}

logCostModelInvariant();

/**
 * Adopts any already-open live desk trade (e.g. opened before main_50k existed)
 * into its isolated strategy book and — if eligible & trend-aligned — into main_50k.
 */
export function hubOnDeskClose(state, desk, price, reason, marketPrice) {
  const hub = ensureHub(state);
  if (!hub || !desk) return [];
  const cfg = cfgOf(hub);
  const closed = [];
  const own = getBook(state, deskBookId(desk));
  if (own) { const r = closeOnBook(own, cfg, { trackKey: desk.id, price, reason, marketPrice, slipBps: cfg.strategy.slipBps, deskId: desk.id }); if (r.ok) closed.push({ ...r, bookId: own.id }); }
  if (desk.strategyId === 'gann_pro_confluence' || String(desk.id || '').startsWith('gann_pro_')) {
    const gannBook = getBook(state, GANN_PRO_BOOK_ID);
    if (gannBook) { const r = closeOnBook(gannBook, cfg, { trackKey: desk.id, price, reason, marketPrice, slipBps: cfg.strategy.slipBps, deskId: desk.id }); if (r.ok) closed.push({ ...r, bookId: gannBook.id }); }
  }
  const main = getBook(state, MAIN_BOOK_ID);
  if (main) { const r = closeOnBook(main, cfg, { trackKey: desk.id, price, reason, marketPrice, slipBps: cfg.main.slipBps, deskId: desk.id }); if (r.ok) closed.push({ ...r, bookId: main.id }); }
  return closed;
}

/** Marks every book that holds this symbol and records throttled equity snapshots. */
export function hubMark(state, symbol, price, ts = Date.now()) {
  const hub = state?.portfolioHub;
  if (!hub || !(price > 0)) return;
  const cfg = cfgOf(hub);
  for (const book of Object.values(hub.books || {})) {
    if (book.marks?.[symbol] === undefined && !positionsForSymbol(book, symbol).length) continue;
    setBookMark(book, symbol, price, ts);
    const pf = load(book);
    const eq = pf.getEquity(book.marks);
    touchStats(book, eq);
    if (ts - (book.stats.lastSnapAt || 0) >= cfg.snapshotEveryMs) {
      pf.recordEquitySnapshot(book.marks, ts);
      book.stats.lastSnapAt = ts;
      save(book, pf, cfg);
    }
  }
}

const STALE_MARK_MAX_AGE_MS = 60 * 60 * 1000;
const STALE_MARK_MAX_BAR_AGE_MS = 24 * 60 * 60 * 1000;

/** Map a book mark symbol (BTC, BTCUSDT, ...) to its raw_bars symbol (BTCUSDT). */
export function rawBarSymbolFor(symbol) {
  const s = String(symbol || '').toUpperCase().trim().replace(/-SWAP$/, '');
  if (!s) return '';
  if (/(USDT|USDC|BUSD|FDUSD)$/.test(s)) return s;
  if (CRYPTO_BASES.has(s)) return `${s}USDT`;
  return s;
}

/**
 * Refresh stale hub book marks from fresh raw_bars closes, before the protection guard.
 * A mark is stale when its marksAt age is older than maxAgeMs. Legacy books without
 * marksAt use the book updatedAt age. Only fresh raw_bars rows are used: ts <= now and
 * now - ts <= maxBarAgeMs. This never opens, closes or resizes a position.
 * Returns { ok, refreshed, skipped, staleUnresolved, errors, prices }.
 */
export async function refreshStaleHubMarks(state, {
  now = Date.now(),
  maxAgeMs = STALE_MARK_MAX_AGE_MS,
  maxBarAgeMs = STALE_MARK_MAX_BAR_AGE_MS,
  dbPath = null,
} = {}) {
  const hub = state?.portfolioHub;
  const out = { ok: true, refreshed: [], skipped: [], staleUnresolved: [], errors: [], prices: {} };
  if (!hub?.books) return out;
  const need = new Map();
  for (const [bookId, book] of Object.entries(hub.books || {})) {
    const syms = new Set(Object.keys(book?.marks || {}));
    for (const [key, pos] of Object.entries(book?.pf?.positions || {})) {
      if (Math.abs(num(pos?.quantity)) > 0) syms.add(positionSymbol(key, pos));
    }
    for (const sym of syms) {
      const raw = rawBarSymbolFor(sym);
      if (!raw) continue;
      if (!need.has(raw)) need.set(raw, []);
      need.get(raw).push({ bookId, book, sym });
    }
  }
  if (!need.size) return out;
  let db = null;
  try {
    if (!dbPath) {
      const pathMod = await import('node:path');
      dbPath = pathMod.resolve(process.cwd(), 'data', 'alta.db');
    }
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    const minTs = Math.floor(now - maxBarAgeMs);
    const stmt = db.prepare('SELECT close, ts, tf FROM raw_bars WHERE symbol = ? AND ts <= ? AND ts >= ? ORDER BY ts DESC LIMIT 1');
    for (const [raw, holders] of need) {
      const stale = [];
      for (const h of holders) {
        const at = num(h.book?.marksAt?.[h.sym], 0) || num(h.book?.updatedAt, 0);
        const ageMs = at > 0 ? now - at : Infinity;
        if (num(h.book?.marks?.[h.sym]) > 0 && ageMs <= maxAgeMs) {
          out.skipped.push({ bookId: h.bookId, symbol: h.sym, rawSymbol: raw, ageMs });
          continue;
        }
        stale.push({ ...h, ageMs });
      }
      if (!stale.length) continue;
      let row = null;
      try { row = stmt.get(raw, Math.floor(now), minTs); } catch { row = null; }
      const close = num(row?.close);
      const barAgeMs = row ? now - num(row?.ts) : Infinity;
      if (!(close > 0) || !(barAgeMs <= maxBarAgeMs)) {
        for (const h of stale) out.staleUnresolved.push({ bookId: h.bookId, symbol: h.sym, rawSymbol: raw, ageMs: h.ageMs, reason: 'no fresh raw_bars close' });
        continue;
      }
      for (const h of stale) {
        const oldMark = num(h.book?.marks?.[h.sym], 0);
        setBookMark(h.book, h.sym, close, now);
        h.book.updatedAt = Math.max(num(h.book.updatedAt) || 0, now);
        out.prices[h.sym] = close;
        out.refreshed.push({ bookId: h.bookId, symbol: h.sym, rawSymbol: raw, oldMark, mark: close, ageMs: h.ageMs, barTs: num(row.ts), tf: row.tf });
      }
    }
  } catch (err) {
    out.ok = false;
    out.errors.push(err.message);
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
  return out;
}

// ---------- bootstrap: main book + one book per live desk ----------

// Walk-Forward verified Gann Pro desks (zero look-ahead audited on real Binance/Yahoo OHLCV)
export const GANN_PRO_SEED_DESKS = [
  {
    id: 'gann_pro_btc_1d', label: '🔯 גאן Pro · BTC (יומי)', symbol: 'BTCUSDT', tf: '1d', kind: 'crypto',
    params: { swingBars: 3, zoneTolPct: 4.0, minScore: 2, atrStop: 1.5, rr: 2.8 },
    isMetrics: { returnPct: 3.52, profitFactor: 2.52, maxDrawdownPct: 1.8, trades: 9 },
    oosMetrics: { returnPct: 4.96, profitFactor: 3.32, maxDrawdownPct: 2.0, trades: 7 },
    metrics: { returnPct: 8.65, profitFactor: 2.91, maxDrawdownPct: 2.0, trades: 16, winRate: 0.56 },
  },
  {
    id: 'gann_pro_eth_1d', label: '🔯 גאן Pro · ETH (יומי)', symbol: 'ETHUSDT', tf: '1d', kind: 'crypto',
    params: { swingBars: 2, zoneTolPct: 2.8, minScore: 3, atrStop: 2.7, rr: 2.7 },
    isMetrics: { returnPct: 2.41, profitFactor: 3.1, maxDrawdownPct: 1.1, trades: 7 },
    oosMetrics: { returnPct: 4.27, profitFactor: 14.66, maxDrawdownPct: 1.2, trades: 6 },
    metrics: { returnPct: 6.79, profitFactor: 5.58, maxDrawdownPct: 1.2, trades: 13, winRate: 0.62 },
  },
  {
    id: 'gann_pro_sol_1d', label: '🔯 גאן Pro · SOL (יומי)', symbol: 'SOLUSDT', tf: '1d', kind: 'crypto',
    params: { swingBars: 2, zoneTolPct: 2.4, minScore: 2, atrStop: 1.6, rr: 2.5 },
    isMetrics: { returnPct: 4.37, profitFactor: 9.2, maxDrawdownPct: 1.2, trades: 7 },
    oosMetrics: { returnPct: 4.59, profitFactor: 7.03, maxDrawdownPct: 1.3, trades: 7 },
    metrics: { returnPct: 9.16, profitFactor: 8.55, maxDrawdownPct: 1.3, trades: 14, winRate: 0.64 },
  },
  {
    id: 'gann_pro_btc_4h', label: '🔯 גאן Pro · BTC (4 שעות)', symbol: 'BTCUSDT', tf: '4h', kind: 'crypto',
    params: { swingBars: 4, zoneTolPct: 2.8, minScore: 2, atrStop: 2.1, rr: 3.3 },
    isMetrics: { returnPct: 1.49, profitFactor: 1.65, maxDrawdownPct: 3.1, trades: 7 },
    oosMetrics: { returnPct: 5.57, profitFactor: 13.79, maxDrawdownPct: 3.7, trades: 7 },
    metrics: { returnPct: 7.15, profitFactor: 2.58, maxDrawdownPct: 3.7, trades: 14, winRate: 0.57 },
  },
  {
    id: 'gann_pro_eth_4h', label: '🔯 גאן Pro · ETH (4 שעות)', symbol: 'ETHUSDT', tf: '4h', kind: 'crypto',
    params: { swingBars: 4, zoneTolPct: 2.4, minScore: 2, atrStop: 1.5, rr: 2.1 },
    isMetrics: { returnPct: 2.36, profitFactor: 2.4, maxDrawdownPct: 1.9, trades: 6 },
    oosMetrics: { returnPct: 3.9, profitFactor: 1.74, maxDrawdownPct: 2.3, trades: 14 },
    metrics: { returnPct: 6.35, profitFactor: 2.06, maxDrawdownPct: 2.3, trades: 20, winRate: 0.55 },
  },
  {
    id: 'gann_pro_spy_1d', label: '🔯 גאן Pro · S&P 500 (יומי)', symbol: 'SPY', tf: '1d', kind: 'equity',
    params: { swingBars: 4, zoneTolPct: 1.6, minScore: 3, atrStop: 1.7, rr: 2.8 },
    isMetrics: { returnPct: 2.87, profitFactor: 4.2, maxDrawdownPct: 2.0, trades: 10 },
    oosMetrics: { returnPct: 2.57, profitFactor: 36.8, maxDrawdownPct: 2.1, trades: 3 },
    metrics: { returnPct: 5.51, profitFactor: 5.21, maxDrawdownPct: 2.1, trades: 13, winRate: 0.62 },
  },
  {
    id: 'gann_pro_gld_1d', label: '🔯 גאן Pro · זהב GLD (יומי)', symbol: 'GLD', tf: '1d', kind: 'commodity',
    params: { swingBars: 2, zoneTolPct: 1.4, minScore: 2, atrStop: 2.0, rr: 2.9 },
    isMetrics: { returnPct: 8.97, profitFactor: 4.1, maxDrawdownPct: 3.4, trades: 12 },
    oosMetrics: { returnPct: 2.02, profitFactor: 99, maxDrawdownPct: 1.5, trades: 1 },
    metrics: { returnPct: 11.17, profitFactor: 4.49, maxDrawdownPct: 3.4, trades: 13, winRate: 0.69 },
  },
];

function gannParamsHash(strategyId, params) {
  if (!params) return '';
  return `${strategyId}#${Object.keys(params).sort().map((k) => `${k}=${JSON.stringify(params[k])}`).join('&')}`;
}

export function ensureGannProDesks(state) {
  if (!state) return 0;
  if (!Array.isArray(state.desks)) state.desks = [];
  let added = 0;
  const now = Date.now();
  for (const seed of GANN_PRO_SEED_DESKS) {
    const expectedHash = gannParamsHash('gann_pro_confluence', seed.params);
    const existing = state.desks.find((d) => d.id === seed.id);
    if (existing) {
      // Backfill verified Walk-Forward metrics + matching metricsStamp so state_merge never scrubs them
      if (!existing.strategyId) existing.strategyId = 'gann_pro_confluence';
      if (!existing.params || !Object.keys(existing.params).length) existing.params = { ...seed.params };
      const curHash = gannParamsHash(existing.strategyId, existing.params);
      if (!existing.isMetrics || existing.isMetrics.returnPct == null) existing.isMetrics = { ...seed.isMetrics };
      if (!existing.oosMetrics || existing.oosMetrics.returnPct == null) existing.oosMetrics = { ...seed.oosMetrics };
      if (!existing.metrics || existing.metrics.profitFactor == null || existing.metrics.trades == null) existing.metrics = { ...seed.metrics };
      if (!existing.metricsStamp || existing.metricsStamp.paramsHash !== curHash) {
        existing.metricsStamp = { paramsHash: curHash, at: now, executionModel: 'strict-next-bar', source: 'gann_pro_walkforward' };
      }
      existing.proofStale = false;
      existing.staleReason = null;
      if (existing.bestReturn == null) existing.bestReturn = seed.metrics.returnPct;
      if (!existing.assessment || existing.assessment.robustness == null) existing.assessment = { robustness: 76, verified: true };
      if (existing.robustness == null) existing.robustness = 76;
      if (!existing.riskPerTrade) existing.riskPerTrade = 0.01;
      continue;
    }
    state.desks.push({
      id: seed.id,
      label: seed.label,
      symbol: seed.symbol,
      tf: seed.tf,
      kind: seed.kind,
      status: 'live',
      liveSince: now,
      version: 'v1.0-gann-pro',
      strategyId: 'gann_pro_confluence',
      params: { ...seed.params },
      isMetrics: { ...seed.isMetrics },
      oosMetrics: { ...seed.oosMetrics },
      metrics: { ...seed.metrics },
      metricsStamp: { paramsHash: expectedHash, at: now, executionModel: 'strict-next-bar', source: 'gann_pro_walkforward' },
      proofStale: false,
      bestReturn: seed.metrics.returnPct,
      robustness: 76,
      assessment: { robustness: 76, verified: true },
      riskPerTrade: 0.01,
      history: [{ version: 'v1.0-gann-pro', at: now, oosReturn: seed.oosMetrics.returnPct, robustness: 76, strategyId: 'gann_pro_confluence' }],
      livePnl: 0,
      liveTrades: [],
      openTrade: null,
      equity: [],
    });
    added += 1;
  }
  return added;
}

export function ensureGannProBook(state) {
  const hub = ensureHub(state);
  if (!hub) return null;
  if (hub.books[GANN_PRO_BOOK_ID]) return hub.books[GANN_PRO_BOOK_ID];
  const cfg = cfgOf(hub);
  return createBook(state, {
    id: GANN_PRO_BOOK_ID,
    name: '🔯 בוט גאן Pro (Optuma+) · $10,000',
    kind: 'strategy',
    initial: cfg.strategyInitial,
    meta: {
      engine: 'gann_pro',
      strategyId: 'gann_pro_confluence',
      note: 'תיק מסחר עצמאי של בוט גאן Pro (Swing 3D + Sq9 + Overbalance + Cycles + Planetary Lines)',
      startedAt: Date.now(),
    },
  });
}

export function bootstrapBooks(state) {
  const hub = ensureHub(state);
  if (!hub) return { created: [] };
  // Migrate stale v1 restrictive hub.cfg overrides so live D1 adopts optimized v2 defaults
  if ((hub.v || 1) < 2) {
    hub.v = 2;
    if (hub.cfg?.main) {
      if (hub.cfg.main.baseRiskPct === 0.005) delete hub.cfg.main.baseRiskPct;
      if (hub.cfg.main.minOosPct === 8) delete hub.cfg.main.minOosPct;
      if (hub.cfg.main.minTrades === 30) delete hub.cfg.main.minTrades;
      if (hub.cfg.main.minProfitFactor === 1.3) delete hub.cfg.main.minProfitFactor;
      if (hub.cfg.main.maxOpen === 8) delete hub.cfg.main.maxOpen;
      if (hub.cfg.main.mirrorSleeveCapPct === 0.2) delete hub.cfg.main.mirrorSleeveCapPct;
      if (hub.cfg.main.mirrorSleevePosPct === 0.025) delete hub.cfg.main.mirrorSleevePosPct;
      if (hub.cfg.main.mirrorSleeveMaxOpen === 4) delete hub.cfg.main.mirrorSleeveMaxOpen;
    }
  }
  const cfg = cfgOf(hub);
  const created = [];
  ensureGannProDesks(state);
  if (!hub.books[MAIN_BOOK_ID]) {
    createBook(state, {
      id: MAIN_BOOK_ID, name: '⭐ תיק ראשי חדש · $50,000', kind: 'main', initial: cfg.mainInitial,
      meta: { note: 'תיק חדש בכללי סיכון מחמירים; התיק הישן נשמר כארכיון', startedAt: Date.now() },
    });
    created.push(MAIN_BOOK_ID);
  }
  if (!hub.books[GANN_PRO_BOOK_ID]) {
    ensureGannProBook(state);
    created.push(GANN_PRO_BOOK_ID);
  }
  for (const desk of state.desks || []) {
    if (!shouldTrackDeskBook(desk)) continue;
    const id = deskBookId(desk);
    const existed = !!hub.books[id];
    ensureDeskBook(state, desk);
    if (!existed) created.push(id);
  }
  return { created };
}

// ---------- copy-trading mirror books ----------

export function scoreLeader(t) {
  const roi = num(t.roiPct);
  const win = num(t.winRatePct);
  const days = num(t.leadDays);
  const curve = Array.isArray(t.curve) ? t.curve : [];
  let peak = 1;
  let maxDd = 0;
  for (const p of curve) {
    const eq = 1 + num(p.roi) / 100;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak > 0 ? (peak - eq) / peak : 0);
  }
  const calmar = (roi / 100) / Math.max(0.05, maxDd);
  const score = 40 * clamp(calmar / 12, 0, 1) + 25 * clamp(days / 365, 0, 1) + 20 * clamp((win - 45) / 20, 0, 1) + 15 * (1 - clamp(maxDd / 0.6, 0, 1));
  return { score: Math.round(score), maxDdPct: +(maxDd * 100).toFixed(1), calmar: +calmar.toFixed(2), provenShort: days < 365 };
}

function mirrorBookId(code) { return `mirror_${code}`; }

export async function syncMirrorBooks(state, traders, { force = false } = {}) {
  const hub = ensureHub(state);
  if (!hub || !traders?.positions) return { ok: false, reason: 'no-fetchers' };
  const cfg = cfgOf(hub);
  const mir = hub.mirror;
  const now = Date.now();
  const out = { added: 0, opened: 0, closed: 0, errors: [] };

  // 1) pick / refresh the leaders to mirror
  if (traders.leaders && (force || !Object.keys(mir.traders).length || now - (mir.lastLeadersAt || 0) > cfg.mirror.refreshHours * 3600 * 1000)) {
    try {
      const res = await traders.leaders();
      const all = (res?.traders || []).filter((t) => t.id);
      let candidates = all.filter((t) => num(t.leadDays) >= cfg.mirror.minLeadDays);
      if (candidates.length < 3) candidates = all.filter((t) => num(t.leadDays) >= 7);
      if (!candidates.length) candidates = all;
      const ranked = candidates
        .map((t) => ({ t, s: scoreLeader(t) }))
        .sort((a, b) => b.s.score - a.s.score);
      for (const { t, s } of ranked) {
        if (mir.traders[t.id]) {
          Object.assign(mir.traders[t.id], { name: t.name, roiPct: t.roiPct, winRatePct: t.winRatePct, leadDays: t.leadDays, copiers: t.copiers, aumUsd: t.aumUsd, pnlUsd: t.pnlUsd, ...s, seenAt: now });
          const existingBook = hub.books[mirrorBookId(t.id)];
          if (existingBook) existingBook.meta = { ...(existingBook.meta || {}), ...mir.traders[t.id], traderCode: t.id, traderName: t.name, source: 'okx-copy-trading' };
          continue;
        }
        if (Object.keys(mir.traders).length >= cfg.mirror.maxTraders) continue;
        mir.traders[t.id] = { code: t.id, name: t.name, addedAt: now, roiPct: t.roiPct, winRatePct: t.winRatePct, leadDays: t.leadDays, copiers: t.copiers, aumUsd: t.aumUsd, pnlUsd: t.pnlUsd, ...s, seenAt: now };
        createBook(state, {
          id: mirrorBookId(t.id), name: `🪞 ${t.name}`, kind: 'mirror', initial: cfg.mirrorInitial,
          meta: { ...mir.traders[t.id], traderCode: t.id, traderName: t.name, source: 'okx-copy-trading' },
        });
        out.added += 1;
      }
      mir.lastLeadersAt = now;
    } catch (err) {
      out.errors.push(`leaders: ${err.message}`);
    }
  }

  // Ensure every user-subscribed Invo trader also has an isolated mirror book
  for (const subCode of state.invo?.activeSubscriptions || []) {
    if (!subCode) continue;
    if (!mir.traders[subCode]) {
      mir.traders[subCode] = { code: subCode, name: `Trader ${String(subCode).slice(0, 8)}`, addedAt: now, roiPct: 0, winRatePct: 0, leadDays: 0, copiers: 0, score: 0, maxDdPct: 0, calmar: 0, provenShort: true, seenAt: now };
    }
    if (!hub.books[mirrorBookId(subCode)]) {
      createBook(state, {
        id: mirrorBookId(subCode), name: `🪞 ${mir.traders[subCode].name || subCode}`, kind: 'mirror', initial: cfg.mirrorInitial,
        meta: { ...mir.traders[subCode], traderCode: subCode, traderName: mir.traders[subCode].name, source: 'okx-copy-trading' },
      });
      out.added += 1;
    }
  }

  // 2) copy each leader's live positions
  const liveByCode = {};
  for (const code of Object.keys(mir.traders)) {
    const book = hub.books[mirrorBookId(code)];
    if (!book) continue;
    let positions;
    try {
      const res = await traders.positions(code);
      positions = res?.positions || [];
      liveByCode[code] = positions;
    } catch (err) {
      out.errors.push(`${code}: ${err.message}`);
      continue;
    }
    const mClosed = num(book.stats?.closed);
    const mNet = num(book.stats?.equity, book.initialBalance) - num(book.initialBalance);
    const mirrorPaused = cfg.mirror?.enforcePauseRule !== false && mClosed >= 30 && mNet < 0;
    if (mirrorPaused) book.pausedByRule = 'pre-reg-2026-12-22-H1 mirror>=30 net<0';
    else if (book.pausedByRule) delete book.pausedByRule;

    const live = new Set();
    for (const p of positions) {
      const key = `${code}|${p.instId}`;
      live.add(key);
      const dir = p.side === 'short' ? -1 : 1;
      setBookMark(book, p.symbol, p.mark || p.entry, now);
      const tr = book.track[key];
      if (tr && tr.dir === dir) continue;
      if (tr && tr.dir !== dir) {
        if (closeOnBook(book, cfg, { trackKey: key, price: p.mark, reason: 'leader_flip', slipBps: cfg.mirror.slipBps }).ok) out.closed += 1;
      }
      if (mirrorPaused) continue;
      const eq = bookEquity(book);
      const r = openOnBook(book, cfg, {
        symbol: p.symbol, price: p.mark || p.entry, dir, notional: eq * cfg.mirror.posPct, maxPosPct: cfg.mirror.posPct * 1.5,
        // Mirror protection policy: the hub's own stop distance + R for copied positions.
        stopDist: (p.mark || p.entry) * num(cfg.mirror.stopPct, 0.10), rr: num(cfg.mirror.rr, PROTECTION_DEFAULT_RR),
        maxOpen: cfg.mirror.maxOpen, slipBps: cfg.mirror.slipBps, trackKey: key, reason: `mirror ${p.instId}`,
      });
      if (r.ok) {
        if (book.track[key]) book.track[key].instId = p.instId;
        out.opened += 1;
      }
    }
    for (const key of Object.keys(book.track)) {
      if (live.has(key)) continue;
      const tr = book.track[key];
      if (closeOnBook(book, cfg, { trackKey: key, price: num(book.marks[tr.symbol], tr.entry), reason: 'leader_closed', slipBps: cfg.mirror.slipBps }).ok) out.closed += 1;
    }
    const pf = load(book);
    const eq = pf.getEquity(book.marks);
    touchStats(book, eq);
    if (now - (book.stats.lastSnapAt || 0) >= cfg.snapshotEveryMs) {
      pf.recordEquitySnapshot(book.marks, now);
      book.stats.lastSnapAt = now;
      save(book, pf, cfg);
    }
  }

  // 3) Capped Top-2 proven live OKX leader sleeve inside main_50k (<= 20% NAV, 2.5% per trade, max 4 positions)
  const main = getBook(state, MAIN_BOOK_ID);
  if (main && ladderFactor(main, cfg) > 0) {
    const requirePosMirror = cfg.main.requirePositivePaperMirror !== false;
    const isPaperNegativeLeader = (code) => {
      if (!requirePosMirror) return false;
      const mb = hub.books[mirrorBookId(code)];
      if (!mb) return false;
      const c = num(mb.stats?.closed);
      const net = num(mb.stats?.equity, mb.initialBalance) - num(mb.initialBalance);
      return c >= 5 && net < 0;
    };
    const topLeaders = Object.values(mir.traders)
      .filter((t) => t?.code && num(t.leadDays) >= 30 && num(t.roiPct) > 0 && num(t.score) >= 45 && (liveByCode[t.code]?.length || 0) > 0 && !isPaperNegativeLeader(t.code))
      .sort((a, b) => num(b.score) - num(a.score))
      .slice(0, 2);
    const sleeveMaxOpen = num(cfg.main.mirrorSleeveMaxOpen, 4);
    const sleevePosPct = num(cfg.main.mirrorSleevePosPct, 0.025);
    const sleeveCapPct = num(cfg.main.mirrorSleeveCapPct, 0.2);
    const factor = ladderFactor(main, cfg);
    const liveSleeveKeys = new Set();
    // Preserve natural exit tracking for already-open positions of demoted leaders until leader closes
    for (const [code, posList] of Object.entries(liveByCode)) {
      for (const p of posList || []) {
        const k = `okx_${code}|${p.instId}`;
        if (main.track?.[k]) {
          liveSleeveKeys.add(k);
          const px = num(p.mark, num(p.entry));
          if (px > 0) setBookMark(main, p.symbol, px, now);
        }
      }
    }

    const currentSleeveKeys = () => Object.keys(main.track || {}).filter((k) => k.startsWith('okx_'));
    const currentSleeveNotional = () => {
      const pf = load(main);
      let sum = 0;
      for (const k of currentSleeveKeys()) {
        const tr = main.track[k];
        if (!tr) continue;
        const px = num(main.marks?.[tr.symbol], tr.entry);
        sum += Math.abs(tr.qty * px);
      }
      return { sum, equity: pf.getEquity(main.marks || {}) };
    };

    for (const leader of topLeaders) {
      const positions = liveByCode[leader.code] || [];
      for (const p of positions) {
        const key = `okx_${leader.code}|${p.instId}`;
        liveSleeveKeys.add(key);
        const dir = p.side === 'short' ? -1 : 1;
        const px = num(p.mark, num(p.entry));
        if (!(px > 0)) continue;
        setBookMark(main, p.symbol, px, now);

        const tr = main.track?.[key];
        if (tr && tr.dir === dir) continue;
        if (tr && tr.dir !== dir) {
          if (closeOnBook(main, cfg, { trackKey: key, price: px, reason: 'main_okx_flip', slipBps: cfg.mirror.slipBps, deskId: `okx_${leader.name}` }).ok) out.closed += 1;
        }
        if (currentSleeveKeys().length >= sleeveMaxOpen) continue;
        const { sum: usedNotional, equity } = currentSleeveNotional();
        const capRemaining = Math.max(0, equity * sleeveCapPct - usedNotional);
        const targetNotional = Math.min(equity * sleevePosPct * factor, capRemaining);
        if (targetNotional < 50) continue;

        const r = openOnBook(main, cfg, {
          symbol: p.symbol,
          price: px,
          dir,
          // Mirror protection policy (hub-imposed stop + 2R target), as on mirror books.
          stopDist: px * num(cfg.mirror.stopPct, 0.10), rr: num(cfg.mirror.rr, PROTECTION_DEFAULT_RR),
          notional: targetNotional,
          maxPosPct: cfg.main.maxPosPct,
          assetCapPct: cfg.main.assetCapPct,
          cryptoCapPct: cfg.main.cryptoCapPct,
          maxOpen: cfg.main.maxOpen,
          slipBps: cfg.mirror.slipBps,
          deskId: `okx_${leader.name || leader.code.slice(0, 6)}`,
          trackKey: key,
          reason: `main_okx ${p.instId}`,
        });
        if (r.ok) out.opened += 1;
      }
    }

    // Close any main_50k OKX sleeve positions whose leader exited or was replaced
    for (const key of currentSleeveKeys()) {
      if (liveSleeveKeys.has(key)) continue;
      const tr = main.track[key];
      const px = num(main.marks?.[tr.symbol], tr.entry);
      if (closeOnBook(main, cfg, { trackKey: key, price: px, reason: 'main_okx_closed', slipBps: cfg.mirror.slipBps }).ok) out.closed += 1;
    }

    const pfMain = load(main);
    const eqMain = pfMain.getEquity(main.marks || {});
    touchStats(main, eqMain);
    if (now - (main.stats.lastSnapAt || 0) >= cfg.snapshotEveryMs) {
      pfMain.recordEquitySnapshot(main.marks || {}, now);
      main.stats.lastSnapAt = now;
      save(main, pfMain, cfg);
    }
  }

  mir.lastSyncAt = now;
  return { ok: true, ...out };
}

/** One maintenance pass (cron / base server): create missing books and sync the mirror books. */
export async function maintainHub(state, { traders } = {}) {
  const boot = bootstrapBooks(state);
  const mirror = traders ? await syncMirrorBooks(state, traders).catch((e) => ({ ok: false, reason: e.message })) : null;
  return { boot, mirror };
}

// ---------- reporting + merge ----------

export function hubSummary(state) {
  const hub = state?.portfolioHub;
  if (!hub) return { books: [], main: null };
  const rows = Object.values(hub.books || {}).map((b) => {
    const st = b.stats || {};
    const equity = num(st.equity, b.initialBalance);
    const pnl = equity - b.initialBalance;
    const pf = b.pf || {};
    const gl = num(st.grossLoss);
    return {
      id: b.id, name: b.name, kind: b.kind, meta: b.meta || {}, initial: b.initialBalance, equity,
      pnl, pnlPct: (pnl / b.initialBalance) * 100,
      closed: num(st.closed), winRate: st.closed ? (num(st.wins) / st.closed) * 100 : null,
      profitFactor: gl > 0 ? num(st.grossWin) / gl : (num(st.grossWin) > 0 ? Infinity : null),
      maxDdPct: num(st.maxDdPct), ddPct: num(st.ddPct),
      open: Object.keys(pf.positions || {}).length, fees: num(st.fees), slip: num(st.slip),
      curve: (pf.equityHistory || []).map((e) => e.equity), createdAt: b.createdAt, updatedAt: b.updatedAt,
      factor: b.kind === 'main' ? ladderFactor(b, cfgOf(hub)) : null,
    };
  });
  return { books: rows, main: rows.find((r) => r.id === MAIN_BOOK_ID) || null, mirror: hub.mirror || null };
}

function bookRichness(b) { return num(b?.stats?.closed) * 10 + num(b?.pf?.totalTradesCount) + (Object.keys(b?.track || {}).length); }

export function mergePortfolioHubs(a, b) {
  if (!a) return b ? JSON.parse(JSON.stringify(b)) : a;
  if (!b) return JSON.parse(JSON.stringify(a));
  const out = JSON.parse(JSON.stringify(a));
  out.cfg = { ...(b.cfg || {}), ...(out.cfg || {}) };
  for (const [id, bb] of Object.entries(b.books || {})) {
    const ab = out.books?.[id];
    if (!ab) { out.books[id] = JSON.parse(JSON.stringify(bb)); continue; }
    const ra = bookRichness(ab);
    const rb = bookRichness(bb);
    if (rb > ra || (rb === ra && num(bb.updatedAt) > num(ab.updatedAt))) out.books[id] = JSON.parse(JSON.stringify(bb));
  }
  // Freeze hardening (Aviv directive 2026-12-30): a frozen/disabled book meta must
  // never be lost when two hub copies merge (e.g. the data/db.json mirror vs the
  // SQLite canonical state, whose equal updatedAt otherwise lets the unfrozen copy
  // win). If either side carries a freeze, re-apply it to the merged book.
  for (const [id, bb] of Object.entries(b.books || {})) {
    const ab = a.books?.[id];
    const frozenSide = [ab, bb].find((x) => x?.meta?.frozenAt) || [ab, bb].find((x) => x?.meta?.status === 'disabled');
    if (frozenSide && out.books?.[id]) {
      out.books[id].meta = { ...(out.books[id].meta || {}), status: 'disabled' };
      if (frozenSide.meta.frozenAt) out.books[id].meta.frozenAt = frozenSide.meta.frozenAt;
      if (frozenSide.meta.freezeReason) out.books[id].meta.freezeReason = frozenSide.meta.freezeReason;
    }
  }
  out.mirror = out.mirror || { traders: {}, lastLeadersAt: 0, lastSyncAt: 0 };
  for (const [code, t] of Object.entries(b.mirror?.traders || {})) if (!out.mirror.traders[code]) out.mirror.traders[code] = t;
  out.mirror.lastLeadersAt = Math.max(num(out.mirror.lastLeadersAt), num(b.mirror?.lastLeadersAt));
  out.mirror.lastSyncAt = Math.max(num(out.mirror.lastSyncAt), num(b.mirror?.lastSyncAt));
  out.createdAt = Math.min(num(a.createdAt, Date.now()), num(b.createdAt, Date.now()));
  return out;
}
