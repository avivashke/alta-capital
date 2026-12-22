// Firecrawl web scraping/search client (optional).
// Works with plain fetch. Set FIRECRAWL_API_KEY in .env to enable.

const BASE = () => (process.env.FIRECRAWL_BASE_URL || 'https://api.firecrawl.dev/v2').replace(/\/+$/, '');

export function isFirecrawlConfigured() {
  return !!(typeof process !== 'undefined' && process.env?.FIRECRAWL_API_KEY);
}

async function firecrawlPost(path, body, timeoutMs = 30_000) {
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) throw new Error('FIRECRAWL_API_KEY is not set');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON body */ }
    if (!res.ok || json?.success === false) {
      throw new Error(`Firecrawl HTTP ${res.status}: ${(json?.error || text).slice(0, 160)}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

// Scrape one URL and return its markdown.
export async function firecrawlScrape(url, { onlyMainContent = true, timeoutMs = 30_000 } = {}) {
  if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('Invalid URL');
  const json = await firecrawlPost('/scrape', {
    url,
    formats: ['markdown'],
    onlyMainContent,
  }, timeoutMs);
  return {
    url,
    markdown: json?.data?.markdown || '',
    title: json?.data?.metadata?.title || '',
    sourceURL: json?.data?.metadata?.sourceURL || url,
  };
}

// Search the web and return [{ title, url, description }].
export async function firecrawlSearch(query, { limit = 5, timeoutMs = 30_000 } = {}) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Empty query');
  const json = await firecrawlPost('/search', { query: q, limit }, timeoutMs);
  const data = json?.data;
  const rows = Array.isArray(data) ? data : Array.isArray(data?.web) ? data.web : [];
  return rows.slice(0, limit).map((r) => ({
    title: r.title || r.url || '',
    url: r.url || '',
    description: r.description || r.snippet || '',
  }));
}

// Connection status without spending credits.
export function firecrawlStatus() {
  return {
    ok: isFirecrawlConfigured(),
    configured: isFirecrawlConfigured(),
    baseUrl: BASE(),
    keyEnvVar: 'FIRECRAWL_API_KEY',
  };
}
