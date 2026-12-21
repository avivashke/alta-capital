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
