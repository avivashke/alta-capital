// Alta Capital — Top 10 World Traders Live SEC EDGAR 13F-HR + Live Quotes Proxy
// Zero API keys required:
//   - SEC EDGAR official submissions API (data.sec.gov/submissions/CIK*.json)
//   - Yahoo Finance v8 chart API (query1.finance.yahoo.com)

import { TOP10_WORLD_TRADERS, getAllUniqueLegendTickers } from '../src/top10_traders_portfolios.js';

const SEC_UA = 'AltaCapital/2.1 (research@altacapital.app)';
const FILINGS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const QUOTES_TTL_MS = 2 * 60 * 1000; // 2 minutes

let filingsCache = { at: 0, data: null };
let quotesCache = { at: 0, data: null };

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8',
  };
}

function jsonResp(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: corsHeaders() });
}

async function fetchWithTimeout(url, opts = {}, ms = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSec13fFiling(cik) {
  const padded = String(cik || '').replace(/\D/g, '').padStart(10, '0');
  const url = `https://data.sec.gov/submissions/CIK${padded}.json`;
  const res = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': SEC_UA,
      Accept: 'application/json',
    },
  }, 10000);
  if (!res.ok) throw new Error(`SEC HTTP ${res.status} for CIK ${padded}`);
  const data = await res.json();
  const recent = data?.filings?.recent || {};
  const forms = recent.form || [];
  const idx = forms.findIndex((f) => f === '13F-HR' || f === '13F-HR/A');
  const filingDate = idx >= 0 ? recent.filingDate?.[idx] || null : null;
  const reportDate = idx >= 0 ? recent.reportDate?.[idx] || null : null;
  const accessionNumber = idx >= 0 ? recent.accessionNumber?.[idx] || null : null;
  const form = idx >= 0 ? forms[idx] : '13F-HR';
  const accClean = accessionNumber ? accessionNumber.replace(/-/g, '') : null;
  const cikNum = String(Number(padded));
  const edgarUrl = accClean
    ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accClean}/`
    : `https://www.sec.gov/edgar/browse/?CIK=CIK${padded}`;

  return {
    cik: padded,
    entityName: data?.name || '',
    form,
    filingDate,
    reportDate,
    accessionNumber,
    edgarUrl,
  };
}

async function fetchAllSecFilings(force = false) {
  if (!force && filingsCache.data && Date.now() - filingsCache.at < FILINGS_TTL_MS) {
    return filingsCache.data;
  }
  const out = {};
  // Fetch in gentle batches of 3 with 180ms pause to stay comfortably under SEC's 10 req/sec limit
  for (let i = 0; i < TOP10_WORLD_TRADERS.length; i += 3) {
    const batch = TOP10_WORLD_TRADERS.slice(i, i + 3);
    const settled = await Promise.allSettled(
      batch.map(async (t) => ({ id: t.id, filing: await fetchSec13fFiling(t.cik) })),
    );
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        out[s.value.id] = s.value.filing;
      }
    }
    if (i + 3 < TOP10_WORLD_TRADERS.length) {
      await new Promise((r) => setTimeout(r, 180));
    }
  }
  filingsCache = { at: Date.now(), data: out };
  return out;
}

async function fetchYahooQuote(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
  const res = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; AltaCapital/2.1)',
      Accept: 'application/json',
    },
  }, 8000);
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
  const data = await res.json();
  const meta = data?.chart?.result?.[0]?.meta;
  const closes = (data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((v) => Number.isFinite(v) && v > 0);
  const price = Number(meta?.regularMarketPrice) || closes[closes.length - 1] || 0;
  const prevClose = Number(meta?.chartPreviousClose || meta?.previousClose) || closes[Math.max(0, closes.length - 2)] || price;
  const changePct = prevClose > 0 ? Math.round(((price - prevClose) / prevClose) * 10000) / 100 : 0;
  return {
    symbol,
    price: Math.round(price * 100) / 100,
    prevClose: Math.round(prevClose * 100) / 100,
    changePct,
    currency: meta?.currency || 'USD',
  };
}

async function fetchAllQuotes(force = false) {
  if (!force && quotesCache.data && Date.now() - quotesCache.at < QUOTES_TTL_MS) {
    return quotesCache.data;
  }
  const symbols = getAllUniqueLegendTickers();
  const prices = {};
  const details = {};
  const batchSize = 8;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const batch = symbols.slice(i, i + batchSize);
    const settled = await Promise.allSettled(batch.map((sym) => fetchYahooQuote(sym)));
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value?.price > 0) {
        prices[s.value.symbol] = s.value.price;
        details[s.value.symbol] = s.value;
      }
    }
  }
  const payload = { prices, details, count: Object.keys(prices).length, fetchedAt: new Date().toISOString() };
  if (payload.count > 0) {
    quotesCache = { at: Date.now(), data: payload };
  }
  return payload;
}

export async function handleTop10TradersRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  try {
    const url = new URL(request.url);
    const action = (url.searchParams.get('action') || 'all').toLowerCase();
    const force = url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true';

    if (action === 'filings') {
      const filings = await fetchAllSecFilings(force);
      return jsonResp({ ok: true, action: 'filings', fetchedAt: new Date().toISOString(), count: Object.keys(filings).length, filings });
    }

    if (action === 'quotes') {
      const q = await fetchAllQuotes(force);
      return jsonResp({ ok: true, action: 'quotes', ...q });
    }

    const [filings, q] = await Promise.all([fetchAllSecFilings(force), fetchAllQuotes(force)]);
    return jsonResp({
      ok: true,
      action: 'all',
      fetchedAt: new Date().toISOString(),
      filingsCount: Object.keys(filings).length,
      quotesCount: q.count,
      filings,
      prices: q.prices,
      details: q.details,
    });
  } catch (err) {
    return jsonResp({ ok: false, error: err?.message || 'top10-traders proxy error' }, 502);
  }
}
