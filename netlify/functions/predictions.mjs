// Prediction-Market Intelligence Proxy: /api/predictions
// Aggregates live, free, zero-key prediction markets and top bettor positioning:
//   - Polymarket (Gamma API: events, markets, prices, volumes + data-api top holders)
//   - Kalshi (public trade-api v2 markets)
//   - Manifold Markets (search-markets + per-market top bets)
// Several of these platforms geo-block some regions, so every source is fetched
// independently and reported with its own status instead of failing the request.

const CACHE = new Map(); // key -> { at, payload }
const CACHE_MS = 4 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

const COMMON_MACRO = ['fed', 'recession', 'war', 'tariff'];

const SYMBOL_KEYWORDS = [
  [/^BTC/i, ['bitcoin', 'btc']],
  [/^ETH/i, ['ethereum', 'eth']],
  [/^SOL/i, ['solana']],
  [/^XRP/i, ['xrp', 'ripple']],
  [/^DOGE/i, ['dogecoin']],
  [/^ADA/i, ['cardano']],
  [/^BNB/i, ['bnb', 'binance']],
  [/NVDA/, ['nvidia']],
  [/AAPL/, ['apple']],
  [/TSLA/, ['tesla']],
  [/MSFT/, ['microsoft']],
  [/AMZN/, ['amazon']],
  [/GOOGL|GOOG/, ['google', 'alphabet']],
  [/META/, ['meta', 'facebook']],
  [/AVGO/, ['broadcom']],
  [/AMD/, ['amd']],
  [/TA125|TEVA|NICE|POLI|LUMI|ESLT|ICL|CHKP/, ['israel']],
  [/\^GSPC|^SPY|^VOO/, ['s&p', 'sp500', 'stock market']],
  [/\^IXIC|^QQQ/, ['nasdaq']],
  [/\^DJI|^DIA/, ['dow jones']],
  [/\^VIX/, ['volatility', 'vix']],
  [/^GC=F/, ['gold']],
  [/^SI=F/, ['silver']],
  [/^CL=F|^BZ=F/, ['oil', 'crude']],
  [/^NG=F/, ['natural gas']],
  [/^HG=F/, ['copper']],
  [/EUR/, ['euro']],
  [/JPY/, ['yen', 'japan']],
  [/ILS/, ['israel', 'shekel']],
];

const BULL_RE = /(above|higher than|over \$|exceed|reach|hit \$|new (all-time )?high|ath\b|surge|rally|bullish|bull market|rise|rises|gain|soar|up\b|increase|positive)/i;
const BEAR_RE = /(below|lower than|under \$|fall|falls|drop|crash|bearish|bear market|decline|down\b|recession|war|invasion|default|ban|cut|negative|tumble|plunge|collapse|lose)/i;

export function keywordsForSymbol(symbol = '') {
  const sym = String(symbol || '').trim();
  const hit = SYMBOL_KEYWORDS.find(([re]) => re.test(sym));
  const specific = hit ? hit[1] : [];
  return [...new Set([...specific, ...COMMON_MACRO])].slice(0, 7);
}

function directionOf(text) {
  const t = String(text || '');
  const bull = BULL_RE.test(t);
  const bear = BEAR_RE.test(t);
  if (bull && !bear) return 'bullish';
  if (bear && !bull) return 'bearish';
  if (bull && bear) {
    // "Will X fall below Y" style: first matched verb wins
    const b = t.search(BULL_RE);
    const s = t.search(BEAR_RE);
    return b < s ? 'bullish' : 'bearish';
  }
  return 'neutral';
}

function relevanceScore(text, keywords) {
  const t = String(text || '').toLowerCase();
  let score = 0;
  for (const k of keywords) {
    if (k && t.includes(String(k).toLowerCase())) score += k.length > 5 ? 2 : 1;
  }
  return score;
}

async function fetchJson(url, ms = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'AltaCapitalPredictionDesk/1.0' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseYesProbability(market) {
  try {
    const outcomes = typeof market.outcomes === 'string' ? JSON.parse(market.outcomes) : market.outcomes;
    const prices = typeof market.outcomePrices === 'string' ? JSON.parse(market.outcomePrices) : market.outcomePrices;
    if (Array.isArray(outcomes) && Array.isArray(prices)) {
      const idx = outcomes.findIndex((o) => /^yes$/i.test(String(o)));
      const p = Number(prices[idx >= 0 ? idx : 0]);
      if (Number.isFinite(p)) return p;
    }
  } catch { /* ignore malformed payloads */ }
  if (Number.isFinite(Number(market.lastTradePrice))) return Number(market.lastTradePrice);
  return null;
}

async function fetchPolymarket(keywords) {
  const events = await fetchJson('https://gamma-api.polymarket.com/events?active=true&closed=false&limit=60&order=volume24hr&ascending=false');
  if (!Array.isArray(events)) throw new Error('unexpected Polymarket payload');
  const markets = [];
  for (const ev of events) {
    for (const m of ev.markets || []) {
      if (m.closed || m.archived) continue;
      const question = m.question || ev.title;
      const prob = parseYesProbability(m);
      if (prob == null) continue;
      markets.push({
        platform: 'Polymarket',
        question,
        url: m.slug ? `https://polymarket.com/event/${m.slug}` : (ev.slug ? `https://polymarket.com/event/${ev.slug}` : 'https://polymarket.com'),
        yesProbPct: +(prob * 100).toFixed(1),
        volumeUsd: Number(m.volumeNum ?? m.volume ?? ev.volume ?? 0),
        liquidityUsd: Number(m.liquidityNum ?? m.liquidity ?? 0),
        closeDate: m.endDate || ev.endDate || null,
        conditionId: m.conditionId || null,
        direction: directionOf(question),
        relevance: relevanceScore(`${question} ${ev.title || ''}`, keywords),
      });
    }
  }
  const kept = markets
    .filter((m) => m.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.volumeUsd - a.volumeUsd)
    .slice(0, 8);

  // Top holders ("מהמרים מובילים") for the most liquid few markets
  await Promise.all(kept.slice(0, 3).map(async (m) => {
    if (!m.conditionId) return;
    try {
      const holders = await fetchJson(`https://data-api.polymarket.com/holders?market=${encodeURIComponent(m.conditionId)}&limit=6`, 6000);
      const flat = [];
      for (const group of Array.isArray(holders) ? holders : []) {
        for (const holder of group.holders || []) {
          flat.push({
            name: holder.name || holder.pseudonym || (holder.proxyWallet ? `${String(holder.proxyWallet).slice(0, 6)}…${String(holder.proxyWallet).slice(-4)}` : 'אנונימי'),
            outcome: group.outcome || (holder.outcomeIndex === 0 ? 'Yes' : 'No'),
            amountUsd: Number(holder.amount ?? 0),
          });
        }
      }
      m.topBettors = flat.sort((a, b) => b.amountUsd - a.amountUsd).slice(0, 3);
    } catch { /* holders are optional */ }
  }));
  return kept;
}

async function fetchKalshi(keywords) {
  const payload = await fetchJson('https://api.elections.kalshi.com/trade-api/v2/markets?status=open&limit=200');
  const rows = payload?.markets;
  if (!Array.isArray(rows)) throw new Error('unexpected Kalshi payload');
  return rows
    .map((m) => {
      const question = m.title || m.yes_sub_title || m.ticker;
      const bid = Number(m.yes_bid);
      const ask = Number(m.yes_ask);
      const last = Number(m.last_price);
      let prob = null;
      if (Number.isFinite(bid) && Number.isFinite(ask) && (bid > 0 || ask > 0)) prob = (bid + ask) / 2 / 100;
      else if (Number.isFinite(last) && last > 0) prob = last / 100;
      return {
        platform: 'Kalshi',
        question,
        url: m.event_ticker ? `https://kalshi.com/markets/${String(m.event_ticker).toLowerCase()}` : 'https://kalshi.com',
        yesProbPct: prob == null ? null : +(prob * 100).toFixed(1),
        volumeUsd: Number(m.volume ?? 0),
        liquidityUsd: Number(m.liquidity ?? 0),
        closeDate: m.close_time || null,
        direction: directionOf(question),
        relevance: relevanceScore(`${question} ${m.event_ticker || ''}`, keywords),
      };
    })
    .filter((m) => m.relevance > 0 && m.yesProbPct != null)
    .sort((a, b) => b.relevance - a.relevance || b.volumeUsd - a.volumeUsd)
    .slice(0, 6);
}

async function manifoldTopBettors(marketId) {
  const bets = await fetchJson(`https://api.manifold.markets/v0/bets?contractId=${encodeURIComponent(marketId)}&limit=100`, 6000);
  if (!Array.isArray(bets)) return [];
  const byUser = new Map();
  for (const b of bets) {
    const name = b.userName || b.userUsername || 'אנונימי';
    const cur = byUser.get(name) || { name, net: 0, outcomes: new Set() };
    cur.net += Number(b.amount ?? 0) * (b.outcome === 'NO' ? -1 : 1);
    cur.outcomes.add(b.outcome);
    byUser.set(name, cur);
  }
  return [...byUser.values()]
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    .slice(0, 3)
    .map((u) => ({ name: u.name, outcome: u.net >= 0 ? 'YES' : 'NO', amountUsd: Math.abs(Math.round(u.net)) }));
}

async function fetchManifold(keywords) {
  const now = Date.now();
  const seen = new Map();
  const queries = [...new Set(keywords)].slice(0, 5);
  const results = await Promise.allSettled(queries.map((q) =>
    fetchJson(`https://api.manifold.markets/v0/search-markets?term=${encodeURIComponent(q)}&limit=8&filter=open&sort=liquidity`),
  ));
  for (const r of results) {
    if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
    for (const m of r.value) {
      if (!m || !m.id || m.outcomeType !== 'BINARY') continue;
      if (Number(m.closeTime || 0) < now || m.probability == null) continue;
      if (seen.has(m.id)) continue;
      const question = m.question || '';
      if (Number(m.volume ?? 0) < 1000) continue;
      const closeTs = Number(m.closeTime || 0);
      if (closeTs > now + 3 * 365 * 86400000 && Number(m.volume ?? 0) < 100000) continue;
      seen.set(m.id, {
        _id: m.id,
        platform: 'Manifold',
        question,
        url: m.url || `https://manifold.markets/${m.slug || ''}`,
        yesProbPct: +(Number(m.probability) * 100).toFixed(1),
        volumeUsd: Number(m.volume ?? 0),
        liquidityUsd: Number(m.totalLiquidity ?? 0),
        closeDate: m.closeTime ? new Date(m.closeTime).toISOString() : null,
        bettors: Number(m.uniqueBettorCount ?? 0),
        direction: directionOf(question),
        relevance: relevanceScore(question, keywords),
      });
    }
  }
  const kept = [...seen.values()]
    .filter((m) => m.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.volumeUsd - a.volumeUsd)
    .slice(0, 8);
  await Promise.all(kept.slice(0, 3).map(async (m) => {
    if (!m._id) return;
    try {
      m.topBettors = await manifoldTopBettors(m._id);
    } catch { /* optional */ }
  }));
  return kept;
}

export function predictionConsensus(markets) {
  const usable = (markets || []).filter((m) => m.yesProbPct != null && m.direction !== 'neutral');
  if (!usable.length) {
    return { score: 50, bias: 'אין מספיק שווקים', marketsCounted: 0, summary: 'לא נמצאו שווקי חיזוי רלוונטיים לנכס זה.' };
  }
  let weightSum = 0;
  let weighted = 0;
  for (const m of usable) {
    const p = m.direction === 'bullish' ? m.yesProbPct / 100 : 1 - m.yesProbPct / 100;
    const w = Math.log10(Math.max(10, m.volumeUsd || m.liquidityUsd || 10));
    weighted += p * w;
    weightSum += w;
  }
  const score = Math.max(1, Math.min(99, Math.round((weighted / weightSum) * 100)));
  const bias = score >= 60 ? 'שורי (הימורים בכיוון עלייה)' : score <= 40 ? 'דובי (הימורים בכיוון ירידה)' : 'מפוצל — אין עדיפות ברורה';
  return {
    score,
    bias,
    marketsCounted: usable.length,
    summary: `הון חכם ב-${usable.length} שווקים רלוונטיים נוטה ${score >= 60 ? 'לעלייה' : score <= 40 ? 'לירידה' : 'לשני הכיוונים'} (${score}/100 משוקלל לפי נפח מסחר).`,
  };
}

export async function handlePredictionsRequest(query = {}) {
  const symbol = String(query.symbol || 'BTCUSDT').trim();
  const cacheKey = symbol.toUpperCase();
  const cached = CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_MS && !query.force) return cached.payload;

  const keywords = keywordsForSymbol(symbol);
  const [poly, kalshi, manifold] = await Promise.allSettled([
    fetchPolymarket(keywords),
    fetchKalshi(keywords),
    fetchManifold(keywords),
  ]);

  const markets = [];
  const sources = [];
  const push = (name, settled) => {
    if (settled.status === 'fulfilled') {
      markets.push(...settled.value);
      sources.push({ name, ok: true, count: settled.value.length });
    } else {
      sources.push({ name, ok: false, count: 0, error: settled.reason?.message || 'unavailable' });
    }
  };
  push('Polymarket', poly);
  push('Kalshi', kalshi);
  push('Manifold', manifold);

  const ranked = markets
    .sort((a, b) => b.relevance - a.relevance || b.volumeUsd - a.volumeUsd)
    .slice(0, 14);

  const payload = {
    ok: true,
    symbol,
    keywords,
    updatedAt: new Date().toISOString(),
    sources,
    markets: ranked,
    consensus: predictionConsensus(ranked),
    note: 'שוקי חיזוי משקפים את הסתברות ההימורים בשוק, לא תחזית ודאית. חלק מהפלטפורמות חסומות לפי מיקום — מקור שלא נטען מסומן בהתאם.',
  };
  CACHE.set(cacheKey, { at: Date.now(), payload });
  return payload;
}
