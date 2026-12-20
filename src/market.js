// Market data: real OHLCV from public CORS-enabled APIs, with a deterministic synthetic fallback.
// Providers are tried in order; anything that fails is skipped.

const TF = {
  '5m': { ms: 300000, binance: '5m', kraken: 5, coinbase: 300 },
  '15m': { ms: 900000, binance: '15m', kraken: 15, coinbase: 900 },
  '1h': { ms: 3600000, binance: '1h', kraken: 60, coinbase: 3600 },
  // 4h is a first-class timeframe: every desk the walk-forward validation kept runs on it,
  // so every provider has to serve it with real bars (no synthetic fallback).
  '4h': { ms: 14400000, binance: '4h', kraken: 240, coinbase: 14400 },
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

// Full tradable universe for the asset pickers across the app (charts, Gann, fundamentals).
// Crypto is served by the exchange APIs (Binance → Bybit → OKX → Kraken → Coinbase);
// everything else is served through the Yahoo Finance proxy, which accepts any Yahoo ticker.
const CRYPTO_GROUP = 'קריפטו (Binance · נתוני בורסה חיים)';
const STOCK_GROUP = 'מניות ארה״ב (Yahoo Finance)';
const TASE_GROUP = 'מניות תל אביב (בורסת ת״א · Yahoo .TA)';
const ETF_GROUP = 'תעודות סל (ETF)';
const INDEX_GROUP = 'מדדים עולמיים';
const COMMODITY_GROUP = 'סחורות וחוזים עתידיים';
const FOREX_GROUP = 'מט״ח (Forex)';

const crypto = (symbol, label) => ({ symbol: `${symbol}USDT`, label: `${label} (${symbol}/USDT)`, group: CRYPTO_GROUP });
const stock = (symbol, label) => ({ symbol, label: `${label} (${symbol} · מניה)`, group: STOCK_GROUP });
const tase = (symbol, label) => ({ symbol, label: `${label} (${symbol.replace('.TA', '')} · ת״א)`, group: TASE_GROUP });
const etf = (symbol, label) => ({ symbol, label: `${label} (${symbol} · ETF)`, group: ETF_GROUP });
const index = (symbol, label) => ({ symbol, label: `${label} (${symbol})`, group: INDEX_GROUP });
const commodity = (symbol, label) => ({ symbol, label: `${label} (${symbol})`, group: COMMODITY_GROUP });
const forex = (symbol, label) => ({ symbol, label: `${label} (${symbol.replace('=X', '')} · מט״ח)`, group: FOREX_GROUP });

export const ASSET_CATALOG = [
  // Crypto — Binance spot USDT pairs
  crypto('BTC', 'Bitcoin'), crypto('ETH', 'Ethereum'), crypto('SOL', 'Solana'), crypto('BNB', 'BNB'),
  crypto('XRP', 'XRP'), crypto('ADA', 'Cardano'), crypto('AVAX', 'Avalanche'), crypto('DOGE', 'Dogecoin'),
  crypto('DOT', 'Polkadot'), crypto('LINK', 'Chainlink'), crypto('LTC', 'Litecoin'), crypto('BCH', 'Bitcoin Cash'),
  crypto('TRX', 'TRON'), crypto('TON', 'Toncoin'), crypto('SHIB', 'Shiba Inu'), crypto('NEAR', 'NEAR Protocol'),
  crypto('APT', 'Aptos'), crypto('ARB', 'Arbitrum'), crypto('OP', 'Optimism'), crypto('ATOM', 'Cosmos'),
  crypto('FIL', 'Filecoin'), crypto('ETC', 'Ethereum Classic'), crypto('XLM', 'Stellar'), crypto('HBAR', 'Hedera'),
  crypto('SUI', 'Sui'), crypto('PEPE', 'Pepe'), crypto('INJ', 'Injective'), crypto('TIA', 'Celestia'),
  crypto('SEI', 'Sei'), crypto('WIF', 'dogwifhat'),

  // US equities
  stock('NVDA', 'NVIDIA'), stock('AAPL', 'Apple'), stock('MSFT', 'Microsoft'), stock('TSLA', 'Tesla'),
  stock('AMZN', 'Amazon'), stock('GOOGL', 'Alphabet'), stock('META', 'Meta Platforms'), stock('AMD', 'AMD'),
  stock('NFLX', 'Netflix'), stock('PLTR', 'Palantir'), stock('AVGO', 'Broadcom'), stock('ORCL', 'Oracle'),
  stock('CRM', 'Salesforce'), stock('ADBE', 'Adobe'), stock('INTC', 'Intel'), stock('MU', 'Micron'),
  stock('QCOM', 'Qualcomm'), stock('TSM', 'TSMC'), stock('ARM', 'Arm Holdings'), stock('SMCI', 'Super Micro'),
  stock('JPM', 'JPMorgan'), stock('BAC', 'Bank of America'), stock('GS', 'Goldman Sachs'), stock('V', 'Visa'),
  stock('MA', 'Mastercard'), stock('WMT', 'Walmart'), stock('COST', 'Costco'), stock('KO', 'Coca-Cola'),
  stock('PEP', 'PepsiCo'), stock('JNJ', 'Johnson & Johnson'), stock('PFE', 'Pfizer'), stock('UNH', 'UnitedHealth'),
  stock('XOM', 'Exxon Mobil'), stock('CVX', 'Chevron'), stock('DIS', 'Disney'), stock('BA', 'Boeing'),
  stock('CAT', 'Caterpillar'), stock('GE', 'GE Aerospace'), stock('UBER', 'Uber'), stock('COIN', 'Coinbase'),
  stock('MSTR', 'Strategy (MicroStrategy)'), stock('SOFI', 'SoFi'), stock('SHOP', 'Shopify'), stock('RIVN', 'Rivian'),

  // Tel Aviv Stock Exchange
  tase('TEVA.TA', 'Teva'), tase('NICE.TA', 'NICE'), tase('POLI.TA', 'Bank Hapoalim'), tase('LUMI.TA', 'Bank Leumi'),
  tase('ESLT.TA', 'Elbit Systems'), tase('ICL.TA', 'ICL Group'), tase('CHKP.TA', 'Check Point'),

  // ETFs
  etf('SPY', 'S&P 500'), etf('QQQ', 'Nasdaq 100'), etf('DIA', 'Dow Jones'), etf('IWM', 'Russell 2000'),
  etf('VTI', 'Vanguard Total Market'), etf('VOO', 'Vanguard S&P 500'), etf('ARKK', 'ARK Innovation'),
  etf('SMH', 'Semiconductors'), etf('XLE', 'Energy Select'), etf('XLF', 'Financials Select'), etf('XLK', 'Technology Select'),
  etf('XLV', 'Health Care Select'), etf('GLD', 'SPDR Gold'), etf('SLV', 'iShares Silver'), etf('TLT', '20+ Year Treasury'),
  etf('EEM', 'Emerging Markets'),

  // Global indices
  index('^GSPC', 'S&P 500 Index'), index('^IXIC', 'Nasdaq Composite'), index('^DJI', 'Dow Jones Index'),
  index('^RUT', 'Russell 2000 Index'), index('^VIX', 'VIX Volatility'), index('^TNX', 'US 10Y Yield'),
  index('^TA125.TA', 'מדד ת״א 125'), index('^GDAXI', 'DAX'), index('^N225', 'Nikkei 225'),

  // Commodities
  commodity('GC=F', 'זהב'), commodity('SI=F', 'כסף'), commodity('CL=F', 'נפט גולמי'), commodity('NG=F', 'גז טבעי'),
  commodity('HG=F', 'נחושת'), commodity('PL=F', 'פלטינה'), commodity('ZC=F', 'תירס'), commodity('ZW=F', 'חיטה'),
  commodity('KC=F', 'קפה'),

  // Forex
  forex('EURUSD=X', 'אירו / דולר'), forex('GBPUSD=X', 'ליש״ט / דולר'), forex('USDJPY=X', 'דולר / ין'),
  forex('USDILS=X', 'דולר / שקל'), forex('AUDUSD=X', 'אוסטרלי / דולר'), forex('USDCAD=X', 'דולר / קנדי'),
  forex('USDCHF=X', 'דולר / פרנק שוויצרי'), forex('EURILS=X', 'אירו / שקל'),
];

/**
 * Groups the catalog for <optgroup> selects, keeping the catalog order.
 */
export function groupAssetCatalog(catalog = ASSET_CATALOG) {
  const groups = new Map();
  for (const item of catalog) {
    const key = item.group || 'נכסים נוספים';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()];
}

export function assetLabel(symbol) {
  return ASSET_CATALOG.find((a) => a.symbol === symbol)?.label || symbol;
}

// Synthetic-fallback base prices for the expanded crypto list (real quotes override these).
const CRYPTO_BASE = {
  DOTUSDT: 4.5, LINKUSDT: 15, LTCUSDT: 85, BCHUSDT: 450, TRXUSDT: 0.2, TONUSDT: 3.2,
  SHIBUSDT: 0.00002, NEARUSDT: 4, APTUSDT: 8, ARBUSDT: 0.6, OPUSDT: 1.5, ATOMUSDT: 4.5,
  FILUSDT: 4, ETCUSDT: 22, XLMUSDT: 0.35, HBARUSDT: 0.2, SUIUSDT: 3.2, PEPEUSDT: 0.00001,
  INJUSDT: 20, TIAUSDT: 5, SEIUSDT: 0.4, WIFUSDT: 1.2,
};
for (const [sym, base] of Object.entries(CRYPTO_BASE)) {
  if (!SYMBOLS[sym]) SYMBOLS[sym] = { base, kind: 'crypto' };
}

function isCryptoSymbol(symbol) {
  return /USDT$|USD$/i.test(symbol) && !symbol.includes('=');
}

const VOL_PER_BAR = { '5m': 0.0019, '15m': 0.0033, '1h': 0.0062, '4h': 0.012, '1d': 0.024, '1w': 0.055 };

const cache = new Map();
const TTL = { '5m': 120000, '15m': 180000, '1h': 300000, '4h': 600000, '1d': 900000, '1w': 1800000 };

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

// Yahoo serves no native 4h bars, so 1h bars are aggregated in groups of four.
function aggregateCandles(candles, group) {
  if (group <= 1) return candles;
  const out = [];
  for (let i = 0; i < candles.length; i += group) {
    const chunk = candles.slice(i, i + group);
    if (!chunk.length) continue;
    out.push({
      t: chunk[0].t,
      o: chunk[0].o,
      h: Math.max(...chunk.map((c) => c.h)),
      l: Math.min(...chunk.map((c) => c.l)),
      c: chunk[chunk.length - 1].c,
      v: chunk.reduce((s, c) => s + (c.v || 0), 0),
    });
  }
  return out;
}

async function fromYahoo(symbol, tf, limit, endTime = null) {
  const yahooSym = SYMBOLS[symbol]?.yahoo || symbol;
  const sourceTf = tf === '4h' ? '1h' : tf;
  const group = tf === '4h' ? 4 : 1;
  if (typeof window !== 'undefined') {
    const endParam = endTime ? `&endTime=${endTime}` : '';
    const qs = `symbol=${encodeURIComponent(yahooSym)}&tf=${encodeURIComponent(sourceTf)}&limit=${limit * group}${endParam}`;
    const endpoints = [`/api/market?${qs}`, `http://localhost:8181/api/market?${qs}`];
    let lastErr = null;
    for (const ep of endpoints) {
      try {
        const data = await fetchJson(ep, 15000);
        if (data?.ok && Array.isArray(data.candles) && data.candles.length >= 30) {
          if (data.price != null) {
            quotes[symbol] = { price: data.price, changePct: data.changePct || 0, at: Date.now(), provider: data.provider || 'Yahoo Finance' };
          }
          return aggregateCandles(data.candles, group).slice(-limit);
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('yahoo: empty');
  }
  const intervalMap = { '5m': '5m', '15m': '15m', '1h': '60m', '4h': '60m', '1d': '1d', '1w': '1wk' };
  // Yahoo hard limits: 5m/15m ~60d, 60m ~730d. For 1d/1wk, range=max silently downsamples to monthly,
  // whereas explicit period1=0&period2=now returns TRUE daily/weekly bars across 20-45+ years!
  const rangeMap = { '5m': '60d', '15m': '60d', '1h': '2y' };
  const nowSec = Math.floor(Date.now() / 1000);
  const periodParam = endTime
    ? `&period2=${Math.floor(endTime / 1000)}&period1=${Math.max(0, Math.floor(endTime / 1000) - 86400 * 365 * 10)}`
    : (tf === '1d' || tf === '1w')
      ? `&period1=0&period2=${nowSec}`
      : `&range=${rangeMap[sourceTf] || '2y'}`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=${intervalMap[sourceTf] || '1d'}${periodParam}`;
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
  return aggregateCandles(candles, group).slice(-limit);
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
        const prev = quotes[symbol]?.price;
        if (!(prev > 0)) continue;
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
  const hasWs = typeof WebSocket !== 'undefined' && (typeof window !== 'undefined' || typeof WebSocket === 'function');
  if (!hasWs) { startPolling(); return; }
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

/**
 * Real, fresh market price only — never a synthetic quote, never the placeholder
 * base price. Anything that opens, closes or settles a position must use this and
 * must skip the action when it returns 0.
 */
export function realLastPrice(symbol, { maxAgeMs = 15 * 60 * 1000 } = {}) {
  const q = quotes[symbol];
  if (!q || q.synthetic) return 0;
  const px = Number(q.price);
  if (!(px > 0)) return 0;
  if (q.at && Date.now() - Number(q.at) > maxAgeMs) return 0;
  return px;
}

async function fromBybit(symbol, tf, limit, endTime = null) {
  const bybitMap = { '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D', '1w': 'W' };
  const endParam = endTime ? `&end=${endTime}` : '';
  const url = `https://api.bybit.com/v5/market/kline?category=spot&symbol=${symbol}&interval=${bybitMap[tf] || 'D'}&limit=${Math.min(1000, limit)}${endParam}`;
  const json = await fetchJson(url);
  const rows = json?.result?.list || [];
  if (rows.length < 30) throw new Error('bybit: empty');
  return rows.map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })).reverse();
}

async function fromOkx(symbol, tf, limit, endTime = null) {
  const okxMap = { '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D', '1w': '1W' };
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

const TF_SPAN_MS = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };

/**
 * Drop the still-forming last candle. A live bar keeps changing size, so a proof run
 * minutes later would measure a different dataset and "stored metrics don't replay".
 * Measurements always use closed candles only.
 */
export function dropFormingBars(candles, tf) {
  const span = TF_SPAN_MS[tf] || 0;
  if (!span || !Array.isArray(candles) || !candles.length) return candles;
  const now = Date.now();
  let end = candles.length;
  while (end > 0 && Number(candles[end - 1]?.t || 0) + span > now) end -= 1;
  if (end === candles.length || end === 0) return candles;
  const closed = candles.slice(0, end);
  for (const key of Object.keys(candles)) {
    if (key.startsWith('__')) closed[key] = candles[key];
  }
  return closed;
}

export async function getCandles(symbol, tf, { limit = 700, endTime = null, force = false } = {}) {
  const key = `${symbol}|${tf}|${limit}|${endTime || 'latest'}`;
  // Local SQLite candle warehouse (Base Server / Node only): the inner brain and the desks read
  // the same data/alta.db candles_cache, so tests are instant and the warehouse grows on every fetch.
  let brainDbMod = null;
  if (typeof process !== 'undefined' && process?.versions?.node && process.env?.ALTA_BASE_SERVER === '1' && !endTime) {
    try {
      brainDbMod = await import('../brain_db.mjs');
      if (!force && brainDbMod.isBrainDbAvailable()) {
        const cached = brainDbMod.readCachedCandles(symbol, tf, limit);
        if (cached?.fresh && cached.candles?.length >= Math.min(limit, 80)) {
          Object.assign(marketState, { provider: cached.provider, synthetic: false, fetchedAt: Date.now(), error: null });
          return cached.candles;
        }
      }
    } catch { brainDbMod = null; }
  }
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
  // A backtest is only as good as the history behind it, so a thin provider never
  // wins over a deep one: the deepest successful response is kept, and the loop only
  // stops early once the window is genuinely deep (Binance is authoritative for
  // crypto and pages thousands of bars, while Kraken caps at 720 and Coinbase at a
  // few hundred — those must not silently shrink a multi-year proof to weeks).
  const targetBars = Math.min(Math.max(Number(limit) || 0, 60), 20000);
  const deepEnough = Math.min(targetBars, 5000);
  let best = null;
  for (const [name, fn] of providers) {
    try {
      const candles = dropFormingBars(await fn(), tf);
      if (candles.length < 30) continue;
      candles.__provider = name;
      candles.__synthetic = false;
      if (!best || candles.length > best.candles.length) best = { name, candles };
      const isAuthoritative = name === 'Binance' && candles.length >= 1000;
      if (best.candles.length >= deepEnough || isAuthoritative) break;
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
    }
  }
  if (best) {
    const { name, candles } = best;
    const lastBar = candles[candles.length - 1];
    const prevBar = candles[candles.length - 2];
    const existingQ = quotes[symbol];
    if (lastBar?.c > 0 && (!existingQ || existingQ.synthetic || Date.now() - (existingQ.at || 0) > 60000)) {
      const chg = prevBar?.c > 0 ? +(((lastBar.c - prevBar.c) / prevBar.c) * 100).toFixed(2) : 0;
      quotes[symbol] = { price: lastBar.c, changePct: chg, at: Date.now(), provider: name, synthetic: false };
    }
    candles.__depth = { requested: targetBars, received: candles.length, adequate: candles.length >= Math.min(targetBars, 1000) };
    if (brainDbMod) {
      try { brainDbMod.upsertCachedCandles(symbol, tf, candles, name); } catch { /* ignore cache write */ }
    }
    cache.set(key, { at: Date.now(), candles, provider: name, synthetic: false });
    Object.assign(marketState, { provider: name, synthetic: false, fetchedAt: Date.now(), error: errors.length ? errors.join(' · ') : null });
    return candles;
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
