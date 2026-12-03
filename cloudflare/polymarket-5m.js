// Live Polymarket 5-Minute BTC Up/Down Market + CLOB Orderbook + Spot Reference Proxy
// Compatible with Cloudflare Workers, Cloudflare Pages Functions, and Node 22 (server.mjs).
//
// Fetches in parallel:
//   1. Active Polymarket 5m BTC Up/Down event (`btc-updown-5m-<curSlot>`) + next slot from Gamma API
//   2. Real-time Polymarket CLOB orderbooks for BOTH UP and DOWN outcome tokens
//   3. Real-time BTC-USDT spot price + exact current 5m window Open (S0) + 60m realized vol from OKX 1m candles
//
// Never persists user credentials server-side.

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

function parseBookSummary(book) {
  if (!book || typeof book !== 'object') {
    return { bestBid: null, bestAsk: null, bestBidSize: 0, bestAskSize: 0, spreadCents: null, bids: [], asks: [] };
  }
  const bids = (Array.isArray(book.bids) ? book.bids : [])
    .map((b) => ({ price: Number(b.price), size: Number(b.size) }))
    .filter((b) => b.price > 0 && b.price < 1 && b.size > 0)
    .sort((a, b) => b.price - a.price);
  const asks = (Array.isArray(book.asks) ? book.asks : [])
    .map((a) => ({ price: Number(a.price), size: Number(a.size) }))
    .filter((a) => a.price > 0 && a.price < 1 && a.size > 0)
    .sort((a, b) => a.price - b.price);

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const spreadCents = bestBid != null && bestAsk != null ? Math.round((bestAsk - bestBid) * 10000) / 100 : null;
  return {
    bestBid,
    bestAsk,
    bestBidSize: bids[0]?.size ?? 0,
    bestAskSize: asks[0]?.size ?? 0,
    spreadCents,
    bids: bids.slice(0, 5),
    asks: asks.slice(0, 5),
  };
}

async function fetchJsonSafe(url, timeoutMs = 5500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AltaCapital-Poly5m/1.0', Accept: 'application/json' },
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveBtcWindowContext(windowStartMs) {
  // Fetch trailing 65 real 1-minute BTC-USDT candles + live ticker from OKX
  const [candlesResp, tickerResp] = await Promise.all([
    fetchJsonSafe('https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1m&limit=65'),
    fetchJsonSafe('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT'),
  ]);

  let spot = Number(tickerResp?.data?.[0]?.last) || null;
  let windowOpen = null;
  let sigmaPerSec = 0.00011;
  let source = 'OKX';

  if (Array.isArray(candlesResp?.data) && candlesResp.data.length >= 5) {
    const bars = candlesResp.data
      .map((row) => ({ t: Number(row[0]), o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]) }))
      .filter((b) => b.t > 0 && b.o > 0 && b.c > 0)
      .sort((a, b) => a.t - b.t);

    if (!spot && bars.length) spot = bars[bars.length - 1].c;
    // Find exact candle matching the 5-minute window start boundary
    const openBar = bars.find((b) => b.t === windowStartMs) || bars.find((b) => b.t >= windowStartMs);
    if (openBar) windowOpen = openBar.o;

    // Realized volatility from trailing 1m log returns
    let sumSq = 0;
    let cnt = 0;
    for (let i = 1; i < bars.length; i++) {
      const r = Math.log(bars[i].c / bars[i - 1].c);
      if (Number.isFinite(r)) {
        sumSq += r * r;
        cnt++;
      }
    }
    if (cnt >= 5) {
      sigmaPerSec = Math.max(0.000025, Math.min(0.0012, Math.sqrt(sumSq / cnt) / Math.sqrt(60)));
    }
  }

  // Fallback to Binance spot if OKX failed
  if (!spot) {
    const bin = await fetchJsonSafe('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT');
    if (bin?.price) {
      spot = Number(bin.price);
      source = 'Binance';
    }
  }

  return {
    spot,
    windowOpen: windowOpen || spot,
    sigmaPerSec: Math.round(sigmaPerSec * 1e7) / 1e7,
    source,
  };
}

async function fetchPolymarketSlot(slotSec) {
  const slug = `btc-updown-5m-${slotSec}`;
  const evList = await fetchJsonSafe(`https://gamma-api.polymarket.com/events?slug=${slug}`);
  const ev = Array.isArray(evList) ? evList[0] : null;
  const m = ev?.markets?.[0];
  if (!ev || !m) return null;

  let outcomes = ['Up', 'Down'];
  let prices = [0.5, 0.5];
  let tokenIds = [];
  try { outcomes = JSON.parse(m.outcomes || '["Up","Down"]'); } catch {}
  try { prices = JSON.parse(m.outcomePrices || '[0.5,0.5]').map(Number); } catch {}
  try { tokenIds = JSON.parse(m.clobTokenIds || '[]'); } catch {}

  const upIdx = outcomes.findIndex((o) => /up|yes/i.test(String(o)));
  const downIdx = outcomes.findIndex((o) => /down|no/i.test(String(o)));
  const uI = upIdx >= 0 ? upIdx : 0;
  const dI = downIdx >= 0 ? downIdx : 1;

  return {
    slug,
    eventId: ev.id,
    marketId: m.id,
    conditionId: m.conditionId,
    title: ev.title,
    question: m.question || ev.title,
    endDate: m.endDate || ev.endDate,
    liquidity: Number(m.liquidity) || 0,
    volume: Number(m.volume) || 0,
    tickSize: Number(m.orderPriceMinTickSize) || 0.01,
    takerBaseFeeBps: Number(m.takerBaseFee) || 0,
    makerBaseFeeBps: Number(m.makerBaseFee) || 0,
    upTokenId: tokenIds[uI] || null,
    downTokenId: tokenIds[dI] || null,
    gammaUpPrice: Number.isFinite(prices[uI]) ? prices[uI] : 0.5,
    gammaDownPrice: Number.isFinite(prices[dI]) ? prices[dI] : 0.5,
    polymarketUrl: `https://polymarket.com/event/${slug}`,
  };
}

export async function handlePolymarket5mRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // POST: Safe connectivity verification for Polymarket CLOB API credentials
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch {}
    if (body.action === 'test') {
      const { polyWallet, polyApiKey } = body.credentials || {};
      // Verify live CLOB server health + optional wallet format check
      const ok = await fetchJsonSafe('https://clob.polymarket.com/time');
      if (!ok) {
        return jsonResponse({ ok: false, error: 'Polymarket CLOB אינו זמין כרגע מהשרת' }, 502);
      }
      const walletValid = !polyWallet || /^0x[a-fA-F0-9]{40}$/.test(String(polyWallet).trim());
      if (!walletValid) {
        return jsonResponse({ ok: false, error: 'כתובת Polygon Wallet אינה תקינה (נדרשת כתובת 0x באורך 42 תווים)' }, 400);
      }
      return jsonResponse({
        ok: true,
        accountInfo: {
          broker: 'Polymarket CLOB (Polygon)',
          clobServerTime: ok,
          wallet: polyWallet ? `${String(polyWallet).slice(0, 6)}...${String(polyWallet).slice(-4)}` : 'Read-Only Market Feed',
          hasApiKey: !!polyApiKey,
          mode: polyApiKey ? 'Authenticated CLOB (Dry-Run Default)' : 'Public Feed + Shadow Mode',
          currency: 'USDC',
          connectedAt: Date.now(),
        },
      });
    }
    return jsonResponse({ ok: false, error: 'Unsupported action' }, 400);
  }

  // GET: Live 5-minute BTC window snapshot + real Polymarket CLOB books + BTC spot
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const curSlot = Math.floor(nowSec / 300) * 300;
  const nextSlot = curSlot + 300;
  const secLeft = Math.max(0, nextSlot - nowSec);
  const windowStartMs = curSlot * 1000;

  const [btcCtx, curMarket, nextMarket] = await Promise.all([
    fetchLiveBtcWindowContext(windowStartMs),
    fetchPolymarketSlot(curSlot),
    fetchPolymarketSlot(nextSlot),
  ]);

  let upBook = null;
  let downBook = null;
  if (curMarket?.upTokenId && curMarket?.downTokenId) {
    const [rawUp, rawDown] = await Promise.all([
      fetchJsonSafe(`https://clob.polymarket.com/book?token_id=${curMarket.upTokenId}`),
      fetchJsonSafe(`https://clob.polymarket.com/book?token_id=${curMarket.downTokenId}`),
    ]);
    upBook = parseBookSummary(rawUp);
    downBook = parseBookSummary(rawDown);
  }

  const pairAskSumCents = upBook?.bestAsk != null && downBook?.bestAsk != null
    ? Math.round((upBook.bestAsk + downBook.bestAsk) * 10000) / 100
    : null;
  const pairBidSumCents = upBook?.bestBid != null && downBook?.bestBid != null
    ? Math.round((upBook.bestBid + downBook.bestBid) * 10000) / 100
    : null;

  return jsonResponse({
    ok: true,
    fetchedAt: new Date(nowMs).toISOString(),
    window: {
      curSlotSec: curSlot,
      nextSlotSec: nextSlot,
      windowStartMs,
      windowEndMs: nextSlot * 1000,
      secLeft,
      inFinalMinute: secLeft <= 60,
    },
    btc: btcCtx,
    market: curMarket,
    nextMarket: nextMarket ? { slug: nextMarket.slug, title: nextMarket.title, polymarketUrl: nextMarket.polymarketUrl } : null,
    orderbook: {
      up: upBook,
      down: downBook,
      pairAskSumCents,
      pairBidSumCents,
      subDollarArbNow: pairAskSumCents != null && pairAskSumCents < 99.5,
    },
  });
}
