// Market data: real OHLCV from public CORS-enabled APIs, with a deterministic synthetic fallback.
// Providers are tried in order; anything that fails is skipped.

const TF = {
  '5m': { ms: 300000, binance: '5m', kraken: 5, coinbase: 300 },
  '15m': { ms: 900000, binance: '15m', kraken: 15, coinbase: 900 },
  '1h': { ms: 3600000, binance: '1h', kraken: 60, coinbase: 3600 },
  '1d': { ms: 86400000, binance: '1d', kraken: 1440, coinbase: 86400 },
  '1w': { ms: 604800000, binance: '1w', kraken: 10080, coinbase: null },
};

const SYMBOLS = {
  // Crypto (Binance / Bybit / OKX / Kraken / Coinbase)
  BTCUSDT:  { kraken: 'XBTUSD',  coinbase: 'BTC-USD',  base: 68000, kind: 'crypto' },
  ETHUSDT:  { kraken: 'ETHUSD',  coinbase: 'ETH-USD',  base: 3400,  kind: 'crypto' },
  SOLUSDT:  { kraken: 'SOLUSD',  coinbase: 'SOL-USD',  base: 165,   kind: 'crypto' },
  BNBUSDT:  { kraken: 'BNBUSD',  coinbase: 'BNB-USD',  base: 600,   kind: 'crypto' },
  XRPUSDT:  { kraken: 'XRPUSD',  coinbase: 'XRP-USD',  base: 2.2,   kind: 'crypto' },
  ADAUSDT:  { kraken: 'ADAUSD',  coinbase: 'ADA-USD',  base: 0.75,  kind: 'crypto' },
  AVAXUSDT: { kraken: 'AVAXUSD', coinbase: 'AVAX-USD', base: 32,    kind: 'crypto' },
  DOGEUSDT: { kraken: 'XDGUSD',  coinbase: 'DOGE-USD', base: 0.25,  kind: 'crypto' },
  // US Stocks (Yahoo Finance / Stooq)
  NVDA:  { yahoo: 'NVDA',  label: 'NVIDIA (NVDA)',     base: 140, kind: 'stock' },
  AAPL:  { yahoo: 'AAPL',  label: 'Apple (AAPL)',      base: 225, kind: 'stock' },
  MSFT:  { yahoo: 'MSFT',  label: 'Microsoft (MSFT)',  base: 420, kind: 'stock' },
  TSLA:  { yahoo: 'TSLA',  label: 'Tesla (TSLA)',      base: 250, kind: 'stock' },
  AMZN:  { yahoo: 'AMZN',  label: 'Amazon (AMZN)',     base: 205, kind: 'stock' },
  GOOGL: { yahoo: 'GOOGL', label: 'Alphabet (GOOGL)',  base: 175, kind: 'stock' },
  META:  { yahoo: 'META',  label: 'Meta (META)',       base: 580, kind: 'stock' },
  AMD:   { yahoo: 'AMD',   label: 'AMD (AMD)',         base: 145, kind: 'stock' },
  NFLX:  { yahoo: 'NFLX',  label: 'Netflix (NFLX)',    base: 820, kind: 'stock' },
  PLTR:  { yahoo: 'PLTR',  label: 'Palantir (PLTR)',   base: 65,  kind: 'stock' },
  // Indices / ETFs
  SPY:   { yahoo: 'SPY',   label: 'S&P 500 ETF (SPY)',      base: 580, kind: 'etf' },
  QQQ:   { yahoo: 'QQQ',   label: 'Nasdaq 100 ETF (QQQ)',   base: 500, kind: 'etf' },
  DIA:   { yahoo: 'DIA',   label: 'Dow Jones ETF (DIA)',    base: 430, kind: 'etf' },
  IWM:   { yahoo: 'IWM',   label: 'Russell 2000 ETF (IWM)', base: 225, kind: 'etf' },
  // Commodities
  'GC=F': { yahoo: 'GC=F', label: 'Gold Futures (GC=F)',      base: 2650, kind: 'commodity' },
  'SI=F': { yahoo: 'SI=F', label: 'Silver Futures (SI=F)',    base: 31,   kind: 'commodity' },
  'CL=F': { yahoo: 'CL=F', label: 'Crude Oil (CL=F)',         base: 70,   kind: 'commodity' },
  'NG=F': { yahoo: 'NG=F', label: 'Natural Gas (NG=F)',       base: 3.1,  kind: 'commodity' },
  // Forex
  'EURUSD=X': { yahoo: 'EURUSD=X', label: 'EUR/USD (Forex)', base: 1.08, kind: 'forex' },
  'GBPUSD=X': { yahoo: 'GBPUSD=X', label: 'GBP/USD (Forex)', base: 1.27, kind: 'forex' },
  'USDJPY=X': { yahoo: 'USDJPY=X', label: 'USD/JPY (Forex)', base: 152,  kind: 'forex' },
  'USDILS=X': { yahoo: 'USDILS=X', label: 'USD/ILS (שקל)',   base: 3.7,  kind: 'forex' },
};

export const ASSET_CATALOG = [
  // קריפטו
  { symbol: 'BTCUSDT',  label: 'Bitcoin (BTC/USDT)',          group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'ETHUSDT',  label: 'Ethereum (ETH/USDT)',         group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'SOLUSDT',  label: 'Solana (SOL/USDT)',           group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'BNBUSDT',  label: 'BNB (BNB/USDT)',              group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'XRPUSDT',  label: 'XRP (XRP/USDT)',              group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'ADAUSDT',  label: 'Cardano (ADA/USDT)',          group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'AVAXUSDT', label: 'Avalanche (AVAX/USDT)',       group: 'קריפטו (נתוני בורסה חיים)' },
  { symbol: 'DOGEUSDT', label: 'Dogecoin (DOGE/USDT)',        group: 'קריפטו (נתוני בורסה חיים)' },
  // מניות
  { symbol: 'NVDA',  label: 'NVIDIA (NVDA · מניה)',           group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'AAPL',  label: 'Apple (AAPL · מניה)',            group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'MSFT',  label: 'Microsoft (MSFT · מניה)',        group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'TSLA',  label: 'Tesla (TSLA · מניה)',            group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'AMZN',  label: 'Amazon (AMZN · מניה)',           group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'GOOGL', label: 'Alphabet (GOOGL · מניה)',        group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'META',  label: 'Meta Platforms (META · מניה)',   group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'AMD',   label: 'AMD (AMD · מניה)',               group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'NFLX',  label: 'Netflix (NFLX · מניה)',          group: 'מניות ארה״ב (Yahoo / Stooq)' },
  { symbol: 'PLTR',  label: 'Palantir (PLTR · מניה)',         group: 'מניות ארה״ב (Yahoo / Stooq)' },
  // מדדים
  { symbol: 'SPY',   label: 'S&P 500 (SPY · מדד)',            group: 'מדדים ותעודות סל (ETFs)' },
  { symbol: 'QQQ',   label: 'Nasdaq 100 (QQQ · מדד)',         group: 'מדדים ותעודות סל (ETFs)' },
  { symbol: 'DIA',   label: 'Dow Jones (DIA · מדד)',          group: 'מדדים ותעודות סל (ETFs)' },
  { symbol: 'IWM',   label: 'Russell 2000 (IWM · מדד)',       group: 'מדדים ותעודות סל (ETFs)' },
  // סחורות
  { symbol: 'GC=F',  label: 'זהב (GC=F · סחורה)',             group: 'סחורות וחוזים עתידיים' },
  { symbol: 'SI=F',  label: 'כסף (SI=F · סחורה)',             group: 'סחורות וחוזים עתידיים' },
  { symbol: 'CL=F',  label: 'נפט גולמי (CL=F · סחורה)',       group: 'סחורות וחוזים עתידיים' },
  { symbol: 'NG=F',  label: 'גז טבעי (NG=F · סחורה)',         group: 'סחורות וחוזים עתידיים' },
  // מט"ח
  { symbol: 'EURUSD=X', label: 'אירו / דולר (EURUSD · מט"ח)', group: 'מט״ח (Forex)' },
  { symbol: 'GBPUSD=X', label: 'ליש״ט / דולר (GBPUSD · מט"ח)', group: 'מט״ח (Forex)' },
  { symbol: 'USDJPY=X', label: 'דולר / ין (USDJPY · מט"ח)',   group: 'מט״ח (Forex)' },
  { symbol: 'USDILS=X', label: 'דולר / שקל (USDILS · מט"ח)',  group: 'מט״ח (Forex)' },
];

function isCryptoSymbol(symbol) {
  return /USDT$|USD$/i.test(symbol) && !symbol.includes('=');
}

const VOL_PER_BAR = { '5m': 0.0019, '15m': 0.0033, '1h': 0.0062, '1d': 0.024, '1w': 0.055 };

const cache = new Map();
const TTL = { '5m': 120000, '15m': 180000, '1h': 300000, '1d': 900000, '1w': 1800000 };

export const marketState = { provider: '—', synthetic: false, fetchedAt: null, error: null };

async function fetchJson(url, timeout = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fromBinance(symbol, tf, limit, endTime = null) {
  // Binance returns at most 1000 bars per call, so page backwards to reach years of history.
  const target = Math.min(Math.max(Number(limit) || 0, 60), 20000);
  const out = [];
  let curEnd = endTime ? Number(endTime) : Date.now();
  while (out.length < target) {
    const batch = Math.min(1000, target - out.length);
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${TF[tf].binance}`
      + `&limit=${batch}&endTime=${curEnd}`;
    const rows = await fetchJson(url);
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    curEnd = +rows[0][0] - 1;
    if (rows.length < batch) break;
  }
  const dedup = [...new Map(out.map((c) => [c.t, c])).values()].sort((a, b) => a.t - b.t);
  if (dedup.length < 30) throw new Error('binance: empty');
  return dedup.slice(-target);
}

async function fromKraken(symbol, tf, limit) {
  const meta = SYMBOLS[symbol];
  if (!meta) throw new Error('kraken: symbol');
  const url = `https://api.kraken.com/0/public/OHLC?pair=${meta.kraken}&interval=${TF[tf].kraken}`;
  const json = await fetchJson(url);
  const key = Object.keys(json.result || {}).find((k) => Array.isArray(json.result[k]));
  if (!key) throw new Error('kraken: empty');
  const rows = json.result[key].slice(-limit);
  if (rows.length < 60) throw new Error('kraken: thin');
  return rows.map((r) => ({ t: r[0] * 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
}

async function fromCoinbase(symbol, tf, limit) {
  const meta = SYMBOLS[symbol];
  const gran = TF[tf].coinbase;
  if (!meta || !gran) throw new Error('coinbase: unsupported');
  const out = [];
  let end = Date.now();
  for (let page = 0; page < 8 && out.length < limit; page++) {
    const start = end - gran * 1000 * 290;
    const url = `https://api.exchange.coinbase.com/products/${meta.coinbase}/candles?granularity=${gran}` +
      `&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`;
    const rows = await fetchJson(url);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const r of rows) out.push({ t: r[0] * 1000, o: +r[3], h: +r[2], l: +r[1], c: +r[4], v: +r[5] });
    if (rows.length < 290) break;
    end = start - gran * 1000;
  }
  if (out.length < 60) throw new Error('coinbase: thin');
  const map = new Map(out.map((c) => [c.t, c]));
  return [...map.values()].sort((a, b) => a.t - b.t).slice(-limit);
}

async function fromYahoo(symbol, tf, limit, endTime = null) {
  const yahooSym = SYMBOLS[symbol]?.yahoo || symbol;
  if (typeof window !== 'undefined') {
    const endParam = endTime ? `&endTime=${endTime}` : '';
    const qs = `symbol=${encodeURIComponent(yahooSym)}&tf=${encodeURIComponent(tf)}&limit=${limit}${endParam}`;
    const endpoints = [`/api/market?${qs}`, `http://localhost:8181/api/market?${qs}`];
    let lastErr = null;
    for (const ep of endpoints) {
      try {
        const data = await fetchJson(ep, 15000);
        if (data?.ok && Array.isArray(data.candles) && data.candles.length >= 30) {
          if (data.price != null) {
            quotes[symbol] = { price: data.price, changePct: data.changePct || 0, at: Date.now(), provider: data.provider || 'Yahoo Finance' };
          }
          return data.candles;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('yahoo: empty');
  }
  const intervalMap = { '5m': '5m', '15m': '15m', '1h': '60m', '1d': '1d', '1w': '1wk' };
  // Yahoo hard limits: 5m/15m ~60d, 60m ~730d. For 1d/1wk, range=max silently downsamples to monthly,
  // whereas explicit period1=0&period2=now returns TRUE daily/weekly bars across 20-45+ years!
  const rangeMap = { '5m': '60d', '15m': '60d', '1h': '2y' };
  const nowSec = Math.floor(Date.now() / 1000);
  const periodParam = endTime
    ? `&period2=${Math.floor(endTime / 1000)}&period1=${Math.max(0, Math.floor(endTime / 1000) - 86400 * 365 * 10)}`
    : (tf === '1d' || tf === '1w')
      ? `&period1=0&period2=${nowSec}`
      : `&range=${rangeMap[tf] || '2y'}`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=${intervalMap[tf] || '1d'}${periodParam}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } });
  if (!res.ok) throw new Error('yahoo HTTP ' + res.status);
  const json = await res.json();
  const r = json?.chart?.result?.[0];
  const ts = r?.timestamp || [];
  const q = r?.indicators?.quote?.[0] || {};
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if (o == null || h == null || l == null || c == null) continue;
    candles.push({ t: ts[i] * 1000, o: +o, h: +h, l: +l, c: +c, v: +(q.volume?.[i] || 0) });
  }
  if (candles.length < 30) throw new Error('yahoo: thin');
  return candles.slice(-limit);
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function syntheticCandles(symbol, tf, limit) {
  const meta = TF[tf];
  const step = meta.ms;
  const rand = mulberry32(hash(symbol + tf + new Date().toISOString().slice(0, 10)));
  const now = Math.floor(Date.now() / step) * step;
  const start = now - step * (limit - 1);
  const vol = VOL_PER_BAR[tf] || 0.02;
  let price = (SYMBOLS[symbol]?.base || 100) * (0.82 + rand() * 0.3);
  let drift = 0;
  const candles = [];
  for (let i = 0; i < limit; i++) {
    if (i % 90 === 0) drift = (rand() - 0.5) * vol * 0.55;
    const shock = (rand() + rand() + rand() - 1.5) * vol;
    const o = price;
    const c = Math.max(o * (1 + drift + shock), o * 0.9);
    const wick = Math.abs(shock) * o * (0.7 + rand());
    const h = Math.max(o, c) + wick * rand();
    const l = Math.min(o, c) - wick * rand();
    const v = 100 + rand() * 900 + Math.abs(shock) * 20000;
    candles.push({ t: start + i * step, o, h, l, c, v });
    price = c;
  }
  return candles;
}

// --- quote stream ---------------------------------------------------------

export const quotes = {};
let ws = null;
let pollTimer = null;
let quoteSymbols = [];
let listeners = new Set();
let pollTicker = null;

function emitQuotes() {
  for (const fn of listeners) { try { fn(quotes); } catch (err) { console.error(err); } }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    for (const symbol of quoteSymbols) {
      try {
        const rows = await fetchJson(`https://api.binance.com/api/v3/ticker/24hr?symbol=${symbol}`, 6000);
        quotes[symbol] = { price: +rows.lastPrice, changePct: +rows.priceChangePercent, at: Date.now() };
      } catch {
        const prev = quotes[symbol]?.price || SYMBOLS[symbol]?.base || 100;
        quotes[symbol] = { price: prev * (1 + (Math.random() - 0.5) * 0.0008), changePct: 0, at: Date.now(), synthetic: true };
      }
    }
    emitQuotes();
  }, 12000);
}

export function startQuotes(symbols, onChange) {
  if (onChange) listeners.add(onChange);
  const same = symbols.length === quoteSymbols.length && symbols.every((s, i) => s === quoteSymbols[i]);
  quoteSymbols = symbols.slice();
  if (ws || pollTimer) { if (same) return; stopQuotes(); quoteSymbols = symbols.slice(); }

  const cryptoSyms = symbols.filter(isCryptoSymbol);
  const stockSyms = symbols.filter((s) => !isCryptoSymbol(s));

  if (stockSyms.length && typeof window !== 'undefined') {
    const pollStocks = async () => {
      try {
        const data = await fetchJson(`/api/market?action=quotes&symbols=${encodeURIComponent(stockSyms.join(','))}`, 9000);
        if (data?.quotes) {
          Object.assign(quotes, data.quotes);
          emitQuotes();
        }
      } catch { /* ignore */ }
    };
    pollStocks();
    pollTicker = setInterval(pollStocks, 30000);
  }

  if (!cryptoSyms.length) return;
  if (typeof WebSocket === 'undefined') { startPolling(); return; }
  try {
    const streams = cryptoSyms.map((s) => s.toLowerCase() + '@miniTicker').join('/');
    ws = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const d = msg.data || msg;
        if (!d?.s) return;
        quotes[d.s] = { price: +d.c, changePct: d.o ? ((+d.c - +d.o) / +d.o) * 100 : 0, at: Date.now() };
        emitQuotes();
      } catch { /* ignore malformed frame */ }
    };
    ws.onerror = () => { try { ws.close(); } catch { /* noop */ } };
    ws.onclose = () => { ws = null; startPolling(); };
  } catch {
    startPolling();
  }
}

export function stopQuotes() {
  try { ws?.close(); } catch { /* noop */ }
  ws = null;
  clearInterval(pollTimer);
  pollTimer = null;
  clearInterval(pollTicker);
}

export function onQuotes(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function lastPrice(symbol) {
  return quotes[symbol]?.price || SYMBOLS[symbol]?.base || 100;
}

async function fromBybit(symbol, tf, limit, endTime = null) {
  const bybitMap = { '5m': '5', '15m': '15', '1h': '60', '1d': 'D', '1w': 'W' };
  const endParam = endTime ? `&end=${endTime}` : '';
  const url = `https://api.bybit.com/v5/market/kline?category=spot&symbol=${symbol}&interval=${bybitMap[tf] || 'D'}&limit=${Math.min(1000, limit)}${endParam}`;
  const json = await fetchJson(url);
  const rows = json?.result?.list || [];
  if (rows.length < 30) throw new Error('bybit: empty');
  return rows.map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })).reverse();
}

async function fromOkx(symbol, tf, limit, endTime = null) {
  const okxMap = { '5m': '5m', '15m': '15m', '1h': '1H', '1d': '1D', '1w': '1W' };
  const inst = symbol.replace(/USDT$/i, '-USDT');
  const bar = okxMap[tf] || '1D';
  const collected = [];
  let afterTs = endTime || null;
  const maxPages = Math.min(40, Math.ceil(limit / 100));
  for (let page = 0; page < maxPages && collected.length < limit; page++) {
    const endpoint = page === 0 ? 'candles' : 'history-candles';
    const perPage = page === 0 ? Math.min(300, limit) : 100;
    const url = `https://www.okx.com/api/v5/market/${endpoint}?instId=${inst}&bar=${bar}&limit=${perPage}`
      + (afterTs ? `&after=${afterTs}` : '');
    const json = await fetchJson(url);
    const rows = json?.data || [];
    if (!rows.length) break;
    for (const r of rows) {
      collected.push({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] });
    }
    const oldest = Math.min(...rows.map((r) => +r[0]));
    if (!Number.isFinite(oldest) || (afterTs && oldest >= afterTs)) break;
    afterTs = oldest;
    if (rows.length < perPage * 0.8) break;
  }
  if (collected.length < 30) throw new Error('okx: empty');
  const byTs = new Map(collected.map((c) => [c.t, c]));
  return [...byTs.values()].sort((a, b) => a.t - b.t).slice(-limit);
}

export async function getCandles(symbol, tf, { limit = 700, endTime = null, force = false } = {}) {
  const key = `${symbol}|${tf}|${limit}|${endTime || 'latest'}`;
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < (TTL[tf] || 300000)) {
    Object.assign(marketState, { provider: hit.provider, synthetic: hit.synthetic, fetchedAt: hit.at, error: hit.error || null });
    return hit.candles;
  }
  const errors = [];
  const providers = isCryptoSymbol(symbol)
    ? [
        ['Binance', () => fromBinance(symbol, tf, limit, endTime)],
        ['Bybit', () => fromBybit(symbol, tf, limit, endTime)],
        ['OKX', () => fromOkx(symbol, tf, limit, endTime)],
        ['Kraken', () => fromKraken(symbol, tf, limit)],
        ['Coinbase', () => fromCoinbase(symbol, tf, limit)],
      ]
    : [
        ['Yahoo Finance / Stooq', () => fromYahoo(symbol, tf, limit, endTime)],
      ];
  for (const [name, fn] of providers) {
    try {
      const candles = await fn();
      if (candles.length >= 30) {
        candles.__provider = name;
        candles.__synthetic = false;
        const lastBar = candles[candles.length - 1];
        const prevBar = candles[candles.length - 2];
        const existingQ = quotes[symbol];
        if (lastBar?.c > 0 && (!existingQ || existingQ.synthetic || Date.now() - (existingQ.at || 0) > 60000)) {
          const chg = prevBar?.c > 0 ? +(((lastBar.c - prevBar.c) / prevBar.c) * 100).toFixed(2) : 0;
          quotes[symbol] = { price: lastBar.c, changePct: chg, at: Date.now(), provider: name, synthetic: false };
        }
        cache.set(key, { at: Date.now(), candles, provider: name, synthetic: false });
        Object.assign(marketState, { provider: name, synthetic: false, fetchedAt: Date.now(), error: null });
        return candles;
      }
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
    }
  }
  const candles = syntheticCandles(symbol, tf, limit);
  candles.__provider = 'נתוני הדגמה';
  candles.__synthetic = true;
  cache.set(key, { at: Date.now(), candles, provider: 'נתוני הדגמה', synthetic: true, error: errors.join(' · ') });
  Object.assign(marketState, { provider: 'נתוני הדגמה', synthetic: true, fetchedAt: Date.now(), error: errors.join(' · ') });
  return candles;
}

export async function loadMoreHistory(symbol, tf, { beforeTs, limit = 1000 } = {}) {
  if (!beforeTs) return [];
  try {
    return await getCandles(symbol, tf, { limit, endTime: beforeTs - 1, force: true });
  } catch (err) {
    console.warn('[loadMoreHistory] Error fetching older candles:', err.message);
    return [];
  }
}

export function clearCache() {
  cache.clear();
}

export function symbolOf(deskSymbol) {
  return SYMBOLS[deskSymbol]?.coinbase?.replace('-', '') || deskSymbol;
}
