// Alta Capital — Live Edge API for jakeschincariol/day-trader-skill (Claude Day Trader v2)
// Endpoints:
//   GET /api/day-trader?action=scan&symbols=TSLA,NVDA,...&orMinutes=15
//   GET /api/day-trader?action=timemachine&symbol=TSLA&stopRule=or-mid&targetRule=1.5R&orMinutes=15&replays=10000&seed=19
//   GET /api/day-trader?action=news&symbol=TSLA
//   GET /api/day-trader?action=quotes&symbols=TSLA,NVDA

import {
  DEFAULT_SCAN_UNIVERSE,
  splitIntoNySessions,
  analyzeOrbSession,
  buildExitPlan,
  runTimeMachine,
  getNyMarketStatus,
} from '../src/day_trader_engine.js';

const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
const UA = 'Mozilla/5.0 (compatible; AltaCapital/2.2; +https://alta-capital.pages.dev)';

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

async function fetchWithTimeout(url, opts = {}, ms = 11000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYahooIntradayBars(symbol, { range = '5d', interval = '5m' } = {}) {
  const sym = String(symbol || '').toUpperCase().trim().replace(/\./g, '-');
  if (!/^[A-Z0-9^=-]{1,12}$/.test(sym)) throw new Error(`Invalid symbol: ${symbol}`);
  let lastErr = null;
  for (const host of YAHOO_HOSTS) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(sym)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}&includePrePost=false`;
      const res = await fetchWithTimeout(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }, 10000);
      if (!res.ok) {
        lastErr = new Error(`Yahoo HTTP ${res.status} for ${sym}`);
        continue;
      }
      const data = await res.json();
      const result = data?.chart?.result?.[0];
      if (!result) {
        lastErr = new Error(`Yahoo empty chart for ${sym}`);
        continue;
      }
      const ts = result.timestamp || [];
      const q = result.indicators?.quote?.[0] || {};
      const bars = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i];
        if (ts[i] == null || c == null) continue;
        bars.push({
          t: Number(ts[i]),
          o: Number(q.open?.[i] ?? c),
          h: Number(q.high?.[i] ?? c),
          l: Number(q.low?.[i] ?? c),
          c: Number(c),
          v: Number(q.volume?.[i] ?? 0),
        });
      }
      return {
        symbol: sym,
        meta: {
          regularMarketPrice: result.meta?.regularMarketPrice ?? bars[bars.length - 1]?.c ?? null,
          previousClose: result.meta?.chartPreviousClose ?? result.meta?.previousClose ?? null,
          exchangeName: result.meta?.exchangeName || '',
          regularMarketTime: result.meta?.regularMarketTime || null,
        },
        bars,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to fetch Yahoo intraday bars for ${sym}`);
}

const CATALYST_RULES = [
  { tag: 'earnings', re: /\b(earnings|eps|quarter|q[1-4]|revenue|profit|results|beat|miss)\b/i },
  { tag: 'guidance', re: /\b(guidance|outlook|forecast|raises|cuts|warns)\b/i },
  { tag: 'deal', re: /\b(merger|acquir|buyout|deal|partnership|contract|joint venture)\b/i },
  { tag: 'offering', re: /\b(offering|secondary|dilution|shelf|convertible|atm)\b/i },
  { tag: 'fda', re: /\b(fda|trial|phase\s*[1-3]|approval|clinical)\b/i },
  { tag: 'analyst', re: /\b(upgrade|downgrade|price target|initiates|overweight|underweight|buy rating)\b/i },
  { tag: 'insider', re: /\b(insider|ceo|cfo|sec filing|form 4|8-k)\b/i },
];

function tagHeadline(title = '') {
  const tags = [];
  for (const r of CATALYST_RULES) {
    if (r.re.test(title)) tags.push(r.tag);
  }
  return tags.length ? tags : ['news'];
}

async function fetchSymbolNews(symbol) {
  const sym = String(symbol || '').toUpperCase().trim();
  const items = [];
  try {
    const rssUrl = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(sym)}&region=US&lang=en-US`;
    const res = await fetchWithTimeout(rssUrl, { headers: { 'User-Agent': UA } }, 8000);
    if (res.ok) {
      const xml = await res.text();
      for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
        const b = m[1];
        const pick = (tag) => {
          const hit = b.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
          return hit ? hit[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : '';
        };
        const title = pick('title');
        if (!title) continue;
        const pubDate = pick('pubDate');
        const link = pick('link');
        items.push({
          symbol: sym,
          title,
          link,
          pubDate,
          publishedAt: pubDate ? Date.parse(pubDate) || Date.now() : Date.now(),
          tags: tagHeadline(title),
          source: 'Yahoo Finance RSS',
        });
        if (items.length >= 12) break;
      }
    }
  } catch {
    // ignore feed timeout
  }
  const hasEarningsRisk = items.slice(0, 6).some((it) => it.tags.includes('earnings'));
  return { symbol: sym, items, hasEarningsRisk };
}

export async function handleDayTraderRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  const url = new URL(request.url);
  const action = (url.searchParams.get('action') || 'scan').toLowerCase();
  const market = getNyMarketStatus();

  try {
    if (action === 'scan') {
      const rawSyms = url.searchParams.get('symbols') || DEFAULT_SCAN_UNIVERSE.join(',');
      const symbols = Array.from(new Set(
        rawSyms.split(/[,\s]+/).map((s) => s.toUpperCase().trim()).filter((s) => /^[A-Z0-9.-]{1,10}$/.test(s)),
      )).slice(0, 16);
      const orMinutes = Math.max(5, Math.min(60, Number(url.searchParams.get('orMinutes')) || 15));
      const setup = (url.searchParams.get('setup') || 'orb').toLowerCase();
      const stopRule = url.searchParams.get('stopRule') || 'or-mid';
      const targetRule = url.searchParams.get('targetRule') || '1.5R';

      const rows = await Promise.all(symbols.map(async (sym) => {
        try {
          const chart = await fetchYahooIntradayBars(sym, { range: '5d', interval: '5m' });
          const sessions = splitIntoNySessions(chart.bars);
          const scan = analyzeOrbSession(sym, sessions, { orMinutes, setup, side: 'buy' });
          const plan = scan.ok ? buildExitPlan(scan, { stopRule, targetRule }) : null;
          return {
            ...scan,
            regularMarketPrice: chart.meta.regularMarketPrice,
            plan: plan?.ok ? plan : null,
          };
        } catch (err) {
          return { symbol: sym, ok: false, status: 'error', reason: err.message };
        }
      }));

      // Sort: triggered first, then waiting sorted by proximity above/near ORH & RVOL
      rows.sort((a, b) => {
        const rank = (r) => (r.status === 'triggered' ? 0 : r.status === 'waiting' ? 1 : 2);
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        return (Number(b.rvol) || 0) - (Number(a.rvol) || 0);
      });

      return jsonResp({
        ok: true,
        action: 'scan',
        generatedAt: new Date().toISOString(),
        market,
        orMinutes,
        setup,
        scannedCount: rows.length,
        triggeredCount: rows.filter((r) => r.status === 'triggered').length,
        rows,
      });
    }

    if (action === 'timemachine') {
      const symbol = (url.searchParams.get('symbol') || 'TSLA').toUpperCase().trim();
      const orMinutes = Math.max(5, Math.min(60, Number(url.searchParams.get('orMinutes')) || 15));
      const stopRule = url.searchParams.get('stopRule') || 'or-mid';
      const targetRule = url.searchParams.get('targetRule') || '1.5R';
      const flatBy = url.searchParams.get('flatBy') || '15:55';
      const replays = Math.max(500, Math.min(10000, Number(url.searchParams.get('replays')) || 10000));
      const seed = Number(url.searchParams.get('seed')) || 19;
      const customEntry = Number(url.searchParams.get('entry')) || null;
      const customStop = Number(url.searchParams.get('stop')) || null;
      const customEntryTime = url.searchParams.get('entryTime') || '';

      // Real 60-day 5-minute bars directly from Yahoo Finance (exact upstream timemachine source)
      const chart = await fetchYahooIntradayBars(symbol, { range: '60d', interval: '5m' });
      const sessions = splitIntoNySessions(chart.bars);
      const scan = analyzeOrbSession(symbol, sessions, { orMinutes, setup: 'orb', side: 'buy' });
      if (!scan.ok) {
        return jsonResp({ ok: false, error: scan.reason || `No 5m bars for ${symbol}` }, 400);
      }
      if (customEntry && customEntry > 0) scan.entryPrice = customEntry;
      if (customEntryTime) {
        const m = customEntryTime.match(/^(\d{1,2}):(\d{2})$/);
        if (m) {
          const mins = Number(m[1]) * 60 + Number(m[2]);
          const slot = Math.floor((mins - (9 * 60 + 30)) / 5) - 1;
          if (slot >= 0 && slot <= 76) scan.entryBar = slot;
        }
      }

      const plan = buildExitPlan(scan, {
        stopRule: customStop ? `price:${customStop}` : stopRule,
        targetRule,
        flatBy,
      });
      if (!plan.ok) {
        return jsonResp({ ok: false, error: plan.error, scan }, 400);
      }

      const tm = runTimeMachine(chart.bars, plan, { replays, seed, window: 2 });
      if (!tm.ok) {
        return jsonResp({ ok: false, error: tm.error, scan, plan }, 400);
      }

      return jsonResp({
        ok: true,
        action: 'timemachine',
        market,
        scan,
        ...tm,
      });
    }

    if (action === 'news') {
      const symbol = (url.searchParams.get('symbol') || 'TSLA').toUpperCase().trim();
      const news = await fetchSymbolNews(symbol);
      return jsonResp({ ok: true, action: 'news', market, ...news });
    }

    if (action === 'quotes') {
      const rawSyms = url.searchParams.get('symbols') || '';
      const symbols = Array.from(new Set(rawSyms.split(/[,\s]+/).map((s) => s.toUpperCase().trim()).filter(Boolean))).slice(0, 20);
      const prices = {};
      await Promise.all(symbols.map(async (sym) => {
        try {
          const chart = await fetchYahooIntradayBars(sym, { range: '1d', interval: '5m' });
          const last = chart.meta.regularMarketPrice || chart.bars[chart.bars.length - 1]?.c;
          if (last > 0) prices[sym] = Math.round(last * 100) / 100;
        } catch {
          // ignore
        }
      }));
      return jsonResp({ ok: true, action: 'quotes', market, prices });
    }

    return jsonResp({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonResp({ ok: false, error: String(err?.message || err) }, 502);
  }
}
