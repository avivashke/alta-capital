// Alta Capital — Live Edge Proxy for jakeschincariol/trader-skill
// Endpoints:
//   GET /api/trader-skill?action=13f&cik=0001067983   -> Live SEC EDGAR 13F-HR XML infotable parser
//   GET /api/trader-skill?action=quotes&symbols=...   -> Live Yahoo Finance quotes
//   GET /api/trader-skill?action=news&symbols=...     -> Live Yahoo Finance RSS news + SEC 8-K
//   GET /api/trader-skill?action=analyst&symbol=AAPL  -> Live SEC EDGAR XBRL CompanyFacts
//   GET /api/trader-skill?action=congress             -> Live US House Clerk PTR disclosures

const SEC_UA = 'AltaCapital/2.1 (research@altacapital.app)';

// Common issuer / CUSIP prefix map for fast, zero-key ticker resolution of 13F XML infotables
const ISSUER_TO_TICKER = {
  'APPLE INC': 'AAPL',
  'AMERICAN EXPRESS': 'AXP',
  'BANK OF AMERICA': 'BAC',
  'BANK AMER': 'BAC',
  'COCA COLA': 'KO',
  'CHEVRON': 'CVX',
  'OCCIDENTAL PETE': 'OXY',
  'MOODYS': 'MCO',
  'CHUBB': 'CB',
  'KRAFT HEINZ': 'KHC',
  'DAVITA': 'DVA',
  'KROGER': 'KR',
  'VERISIGN': 'VRSN',
  'VISA': 'V',
  'MASTERCARD': 'MA',
  'NVIDIA': 'NVDA',
  'MICROSOFT': 'MSFT',
  'ALPHABET': 'GOOGL',
  'AMAZON': 'AMZN',
  'META PLATFORMS': 'META',
  'TESLA': 'TSLA',
  'NETFLIX': 'NFLX',
  'PALANTIR': 'PLTR',
  'UBER TECHNOLOGIES': 'UBER',
  'CHIPOTLE': 'CMG',
  'HILTON WORLDWIDE': 'HLT',
  'RESTAURANT BRANDS': 'QSR',
  'BROOKFIELD': 'BN',
  'CANADIAN PACIFIC': 'CP',
  'ALIBABA': 'BABA',
  'JD COM': 'JD',
  'JD.COM': 'JD',
  'BAIDU': 'BIDU',
  'PDD HOLDINGS': 'PDD',
  'PINDUODUO': 'PDD',
  'NATERA': 'NTRA',
  'COUPANG': 'CPNG',
  'COHERENT': 'COHR',
  'PHILIP MORRIS': 'PM',
  'SPDR GOLD': 'GLD',
  'SPDR S&P 500': 'SPY',
  'INVESCO QQQ': 'QQQ',
  'ISHARES CORE MSCI EMERGING': 'IEMG',
  'ISHARES 20+ YEAR': 'TLT',
  'ISHARES BITCOIN': 'IBIT',
  'TAIWAN SEMICONDUCTOR': 'TSM',
  'SPOTIFY': 'SPOT',
  'SEA LTD': 'SE',
  'VISTRA': 'VST',
  'VERTEX PHARMACEUTICALS': 'VRTX',
  'GILEAD SCIENCES': 'GILD',
  'COSTCO': 'COST',
  'COINBASE': 'COIN',
  'ROKU': 'ROKU',
  'SHOPIFY': 'SHOP',
  'ROBINHOOD': 'HOOD',
  'ESTEE LAUDER': 'EL',
  'MOLINA HEALTHCARE': 'MOH',
  'BRUKER': 'BRKR',
  'BROADCOM': 'AVGO',
  'ELI LILLY': 'LLY',
  'UNITEDHEALTH': 'UNH',
  'JPMORGAN': 'JPM',
  'WALMART': 'WMT',
  'EXXON MOBIL': 'XOM',
  'ORACLE': 'ORCL',
  'SALESFORCE': 'CRM',
  'ADVANCED MICRO DEVICES': 'AMD',
  'QUALCOMM': 'QCOM',
  'INTEL': 'INTC',
  'BERKSHIRE HATHAWAY': 'BRK-B',
  'HOME DEPOT': 'HD',
  'PROCTER & GAMBLE': 'PG',
  'JOHNSON & JOHNSON': 'JNJ',
  'MERCK': 'MRK',
  'ABBVIE': 'ABBV',
  'PFIZER': 'PFE',
  'WALT DISNEY': 'DIS',
  'PAYPAL': 'PYPL',
  'BLOCK INC': 'XYZ',
  'SNOWFLAKE': 'SNOW',
  'CLOUDFLARE': 'NET',
  'CROWDSTRIKE': 'CRWD',
  'SERVICENOW': 'NOW',
  'AIRBNB': 'ABNB',
  'BOOKING': 'BKNG',
  'MERCADOLIBRE': 'MELI',
  'NU HOLDINGS': 'NU',
  'CATERPILLAR': 'CAT',
  'DEERE': 'DE',
  'LOCKHEED MARTIN': 'LMT',
  'GE AEROSPACE': 'GE',
  'CAPITAL ONE': 'COF',
  'CITIGROUP': 'C',
  'GOLDMAN SACHS': 'GS',
  'MORGAN STANLEY': 'MS',
  'WELLS FARGO': 'WFC',
  'BLACKROCK': 'BLK',
  'S&P GLOBAL': 'SPGI',
  'AON PLC': 'AON',
  'SIRIUS XM': 'SIRI',
  'CHARTER COMMUNICATIONS': 'CHTR',
  'T-MOBILE': 'TMUS',
  'AT&T': 'T',
  'VERIZON': 'VZ',
  'CONSTELLATION BRANDS': 'STZ',
  'DOMINOS PIZZA': 'DPZ',
  'POOL CORP': 'POOL',
  'HEICO': 'HEI',
  'ULTRAGENYX': 'RARE',
  'HOWARD HUGHES': 'HHH',
};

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

async function fetchWithTimeout(url, opts = {}, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function resolveIssuerTicker(issuerName = '') {
  const norm = String(issuerName).toUpperCase().replace(/[^A-Z0-9& ]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [prefix, sym] of Object.entries(ISSUER_TO_TICKER)) {
    if (norm.startsWith(prefix) || norm.includes(prefix)) return sym;
  }
  return null;
}

// Parse SEC 13F-HR XML infotable (replicates core of trader-copycat/edgar13f.py in pure JS)
export async function fetchLive13fHoldings(cik, { top = 12 } = {}) {
  const padded = String(cik || '').replace(/\D/g, '').padStart(10, '0');
  const cikNum = String(Number(padded));
  const subUrl = `https://data.sec.gov/submissions/CIK${padded}.json`;
  const subRes = await fetchWithTimeout(subUrl, { headers: { 'User-Agent': SEC_UA, Accept: 'application/json' } }, 10000);
  if (!subRes.ok) throw new Error(`SEC submissions HTTP ${subRes.status}`);
  const sub = await subRes.json();
  const recent = sub?.filings?.recent || {};
  const forms = recent.form || [];
  const idx = forms.findIndex((f) => f === '13F-HR' || f === '13F-HR/A');
  if (idx < 0) throw new Error(`No 13F-HR filing found for CIK ${padded}`);

  const accessionNumber = recent.accessionNumber[idx];
  const filingDate = recent.filingDate[idx];
  const reportDate = recent.reportDate[idx];
  const accClean = accessionNumber.replace(/-/g, '');
  const baseDir = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accClean}`;

  // Read index.json to find the XML infotable
  const idxRes = await fetchWithTimeout(`${baseDir}/index.json`, { headers: { 'User-Agent': SEC_UA, Accept: 'application/json' } }, 10000);
  if (!idxRes.ok) throw new Error(`SEC index HTTP ${idxRes.status}`);
  const idxJson = await idxRes.json();
  const items = idxJson?.directory?.item || [];
  const xmlCandidates = items
    .map((it) => it.name)
    .filter((n) => /\.xml$/i.test(n) && !/primary_doc/i.test(n) && !/xsl/i.test(n));
  const infoFile = xmlCandidates.find((n) => /info|table|13f/i.test(n)) || xmlCandidates[0];
  if (!infoFile) throw new Error('No 13F XML infotable found in filing');

  const xmlRes = await fetchWithTimeout(`${baseDir}/${infoFile}`, { headers: { 'User-Agent': SEC_UA, Accept: 'application/xml,text/xml' } }, 12000);
  if (!xmlRes.ok) throw new Error(`SEC XML HTTP ${xmlRes.status}`);
  const xml = await xmlRes.text();

  // Extract <infoTable> blocks (works with or without XML namespace prefix like ns1:infoTable)
  const blockRe = /<(?:\w+:)?infoTable\b[^>]*>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi;
  const tagVal = (block, tag) => {
    const m = block.match(new RegExp(`<(?:\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:\w+:)?${tag}>`, 'i'));
    return m ? m[1].replace(/&amp;/g, '&').trim() : '';
  };

  const agg = new Map();
  let totalValue = 0;
  let rawRows = 0;
  for (const m of xml.matchAll(blockRe)) {
    rawRows++;
    const b = m[1];
    // Skip PUT/CALL options (trader-copycat equity-only rule)
    if (tagVal(b, 'putCall')) continue;
    const issuer = tagVal(b, 'nameOfIssuer');
    const cusip = tagVal(b, 'cusip');
    const val = Number(tagVal(b, 'value')) || 0;
    const shares = Number(tagVal(b, 'sshPrnamt')) || 0;
    if (!(val > 0)) continue;
    totalValue += val;
    const ticker = resolveIssuerTicker(issuer);
    const key = ticker || cusip || issuer;
    const cur = agg.get(key) || { symbol: ticker, issuer, cusip, value: 0, shares: 0 };
    cur.value += val;
    cur.shares += shares;
    agg.set(key, cur);
  }

  const allSorted = Array.from(agg.values()).sort((a, b) => b.value - a.value);
  const resolved = allSorted.filter((x) => !!x.symbol).slice(0, top);
  const resolvedSum = resolved.reduce((s, x) => s + x.value, 0) || 1;
  const holdings = resolved.map((x) => ({
    symbol: x.symbol,
    issuer: x.issuer,
    cusip: x.cusip,
    valueReported: x.value,
    sharesReported: x.shares,
    rawPortfolioPct: Math.round((x.value / Math.max(1, totalValue)) * 10000) / 100,
    weight: Math.round((x.value / resolvedSum) * 10000) / 10000,
  }));

  return {
    cik: padded,
    entityName: sub?.name || '',
    form: forms[idx],
    filingDate,
    reportDate,
    accessionNumber,
    edgarUrl: `${baseDir}/`,
    rawRows,
    resolvedCount: holdings.length,
    holdings,
  };
}

async function fetchYahooQuotes(symbols = []) {
  const prices = {};
  const details = {};
  const uniq = Array.from(new Set(symbols.map((s) => String(s).toUpperCase().trim()).filter(Boolean))).slice(0, 45);
  for (let i = 0; i < uniq.length; i += 8) {
    const batch = uniq.slice(i, i + 8);
    const settled = await Promise.allSettled(batch.map(async (sym) => {
      const r = await fetchWithTimeout(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AltaCapital/2.1)' },
      }, 7000);
      if (!r.ok) return null;
      const d = await r.json();
      const meta = d?.chart?.result?.[0]?.meta;
      const closes = (d?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((x) => Number.isFinite(x) && x > 0);
      const price = Number(meta?.regularMarketPrice) || closes[closes.length - 1] || 0;
      const prev = Number(meta?.chartPreviousClose || meta?.previousClose) || closes[Math.max(0, closes.length - 2)] || price;
      return price > 0 ? { symbol: sym, price: Math.round(price * 100) / 100, changePct: prev > 0 ? Math.round(((price - prev) / prev) * 10000) / 100 : 0 } : null;
    }));
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) {
        prices[s.value.symbol] = s.value.price;
        details[s.value.symbol] = s.value;
      }
    }
  }
  return { prices, details, count: Object.keys(prices).length };
}

async function fetchYahooNews(symbols = ['AAPL', 'MSFT', 'NVDA']) {
  const uniq = Array.from(new Set(symbols.map((s) => String(s).toUpperCase().trim()).filter(Boolean))).slice(0, 6);
  const items = [];
  await Promise.allSettled(uniq.map(async (sym) => {
    const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(sym)}&region=US&lang=en-US`;
    const r = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AltaCapital/2.1)' } }, 7000);
    if (!r.ok) return;
    const xml = await r.text();
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
      const b = m[1];
      const title = (b.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').trim();
      const link = (b.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
      const pubDate = (b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').trim();
      if (title) items.push({ symbol: sym, title, link, pubDate, source: 'Yahoo RSS' });
      if (items.length >= 24) break;
    }
  }));
  return items.slice(0, 20);
}

// Live US House Clerk PTR Congress feed (replicates trader-pelosi/ptr.py source)
async function fetchCongressDisclosures() {
  const year = new Date().getUTCFullYear();
  const candidates = [year, year - 1];
  for (const y of candidates) {
    try {
      const url = `https://disclosures-clerk.house.gov/public_disc/financial-pdfs/${y}FD.xml`;
      const r = await fetchWithTimeout(url, { headers: { 'User-Agent': SEC_UA } }, 8000);
      if (!r.ok) continue;
      const xml = await r.text();
      const members = [];
      for (const m of xml.matchAll(/<Member>([\s\S]*?)<\/Member>/gi)) {
        const b = m[1];
        const get = (t) => (b.match(new RegExp(`<${t}>([\\s\\S]*?)<\\/${t}>`, 'i'))?.[1] || '').trim();
        const filingType = get('FilingType');
        if (filingType !== 'P') continue; // Periodic Transaction Report (PTR) only!
        const last = get('Last');
        const first = get('First');
        const stateDst = get('StateDst');
        const filingDate = get('FilingDate');
        const docId = get('DocID');
        if (!docId) continue;
        members.push({
          member: `${first} ${last}`.trim(),
          stateDst,
          filingDate,
          docId,
          isPelosi: /pelosi/i.test(last),
          pdfUrl: `https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/${y}/${docId}.pdf`,
        });
      }
      members.sort((a, b) => (Date.parse(b.filingDate) || 0) - (Date.parse(a.filingDate) || 0));
      const pelosi = members.filter((m) => m.isPelosi).slice(0, 6);
      const latest = members.slice(0, 15);
      return { year: y, totalPtrCount: members.length, pelosi, latest };
    } catch {
      // try previous year
    }
  }
  return { year, totalPtrCount: 0, pelosi: [], latest: [], note: 'House Clerk PTR index temporarily unavailable' };
}

export async function handleTraderSkillRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  try {
    const url = new URL(request.url);
    const action = (url.searchParams.get('action') || 'quotes').toLowerCase();

    if (action === '13f') {
      const cik = url.searchParams.get('cik') || '0001067983';
      const top = Math.min(20, Math.max(4, Number(url.searchParams.get('top')) || 10));
      const data = await fetchLive13fHoldings(cik, { top });
      return jsonResp({ ok: true, action: '13f', ...data });
    }

    if (action === 'quotes') {
      const raw = url.searchParams.get('symbols') || 'AAPL,AXP,BAC,KO,CVX,NVDA,MSFT,SPY';
      const syms = raw.split(',').map((s) => s.trim()).filter(Boolean);
      const q = await fetchYahooQuotes(syms);
      return jsonResp({ ok: true, action: 'quotes', fetchedAt: new Date().toISOString(), ...q });
    }

    if (action === 'news') {
      const raw = url.searchParams.get('symbols') || 'AAPL,NVDA,MSFT';
      const syms = raw.split(',').map((s) => s.trim()).filter(Boolean);
      const items = await fetchYahooNews(syms);
      return jsonResp({ ok: true, action: 'news', count: items.length, items });
    }

    if (action === 'congress') {
      const data = await fetchCongressDisclosures();
      return jsonResp({ ok: true, action: 'congress', ...data });
    }

    return jsonResp({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonResp({ ok: false, error: err?.message || 'trader-skill proxy error' }, 502);
  }
}
