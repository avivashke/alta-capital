// Display helpers for desk paper results.
//
// `desk.livePnl` is a raw sum of `liveTrades[].pct` (price % × sizeFactor). It is not
// scaled to the desk's book capital and can keep duplicate or stale-entry closes from
// before the real-price fixes. The desk's own hub book (`desk_<id>`) holds the
// authoritative net result (equity − initialBalance, after fees, tax and open marks).
// Screens must show the book when it exists; keep `desk.livePnl` untouched so risk and
// lifecycle rules do not change.

export function deskBookFor(state, desk) {
  const books = state?.portfolioHub?.books || {};
  const id = String(desk?.id || '');
  if (!id) return null;
  const exact = `desk_${id}`;
  if (books[exact]) return books[exact];
  // Some desk ids are longer than the book key limit (80 chars) and are truncated.
  const pref = `desk_${id.slice(0, 55)}`;
  const key = Object.keys(books).find((k) => k.startsWith(pref));
  return key ? books[key] : null;
}

// Rebuild `liveTrades` and `livePnl` from the desk's own hub book so risk and
// lifecycle read the authoritative net numbers. `livePnl` becomes the net %
// (equity − initial) / initial × 100 after fees, tax and open marks.
// `liveTrades` becomes the closed book trades, newest first, with pct as
// realizedPnL / notional × 100. Returns null when the desk has no usable book
// and leaves the desk fields untouched in that case.
export function syncDeskLiveFromBook(state, desk) {
  const book = deskBookFor(state, desk);
  if (!book || !desk) return null;
  const initial = Number(book.initialBalance);
  const equity = Number(book.stats?.equity);
  if (!(initial > 0) || !Number.isFinite(equity)) return null;
  const netUsd = Math.round((equity - initial) * 100) / 100;
  const pct = Math.round((netUsd / initial) * 100 * 1000) / 1000;
  const rawTrades = Array.isArray(book.pf?.trades) ? book.pf.trades : [];
  const openPriceByKey = new Map();
  const closed = [];
  for (const t of rawTrades) {
    if (!t || typeof t !== 'object') continue;
    const side = String(t.side || '').toUpperCase();
    if (side === 'BUY' || side === 'SHORT') {
      if (t.positionKey) openPriceByKey.set(t.positionKey, Number(t.price));
      continue;
    }
    if (side !== 'SELL' && side !== 'COVER') continue;
    const pnl = Number(t.realizedPnL);
    if (!Number.isFinite(pnl)) continue;
    const notional = Math.abs(Number(t.notional) || 0);
    const tradePct = notional > 0 ? (pnl / notional) * 100 : 0;
    const entry = openPriceByKey.get(t.positionKey);
    const exit = Number(t.price);
    closed.push({
      at: Number(t.timestamp) || null,
      dir: Number(t.dir) || 1,
      entry: Number.isFinite(entry) ? entry : null,
      exit: Number.isFinite(exit) ? exit : null,
      pct: Math.round(tradePct * 1000) / 1000,
      pnl,
      reason: t.reason || 'close',
    });
  }
  const liveTrades = closed.reverse().slice(0, 100);
  desk.liveTrades = liveTrades;
  desk.livePnl = pct;
  return { source: 'book', equity, initial, netUsd, pct, livePnl: pct, liveTrades };
}

export function deskPaperPnl(state, desk) {
  const rawPct = Number(desk?.livePnl) || 0;
  const book = deskBookFor(state, desk);
  const initial = Number(book?.initialBalance);
  const equity = Number(book?.stats?.equity);
  if (book && initial > 0 && Number.isFinite(equity)) {
    const usd = Math.round((equity - initial) * 100) / 100;
    const hist = Array.isArray(book.pf?.equityHistory) ? book.pf.equityHistory : [];
    return {
      pct: Math.round((usd / initial) * 10000) / 100,
      usd,
      source: 'book',
      rawPct,
      trades: Number(book.stats?.closed) || 0,
      open: Object.keys(book.pf?.positions || {}).length,
      curve: hist.map((e) => Number(e.equity)).filter(Number.isFinite),
    };
  }
  return {
    pct: Math.round(rawPct * 1000) / 1000,
    usd: null,
    source: 'liveTrades',
    rawPct,
    trades: Array.isArray(desk?.liveTrades) ? desk.liveTrades.length : 0,
    open: desk?.openTrade ? 1 : 0,
    curve: null,
  };
}
