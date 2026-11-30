// Live copy-trading data (browser client).
// Talks to /api/traders, which proxies OKX's public copy-trading endpoints:
// real lead traders, their open sub-positions and their closed-trade history.
// Nothing here is simulated — every number comes from the exchange.

const ENDPOINTS = ['/api/traders', 'http://localhost:8181/api/traders'];
const TTL = { leaders: 60_000, positions: 20_000, history: 60_000 };

const cache = new Map();

async function request(params, timeout = 15000) {
  const qs = new URLSearchParams(params).toString();
  let lastErr = null;
  for (const base of ENDPOINTS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(`${base}?${qs}`, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.ok) throw new Error(data?.error || 'שגיאה בטעינת נתוני סוחרים');
      return data;
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('אין חיבור לשרת נתוני הסוחרים');
}

async function cachedRequest(key, ttlMs, params, { force = false } = {}) {
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < ttlMs) return hit.data;
  const data = await request(params);
  cache.set(key, { at: Date.now(), data });
  return data;
}

/** Most successful public lead traders (ranked by realised ROI). */
export function fetchLeaders({ limit = 24, force = false } = {}) {
  return cachedRequest('leaders', TTL.leaders, { action: 'leaders', limit: String(limit) }, { force });
}

/** The trader's currently open positions, live. */
export function fetchPositions(uniqueCode, { force = false } = {}) {
  return cachedRequest(`pos:${uniqueCode}`, TTL.positions, { action: 'positions', uniqueCode }, { force });
}

/** Closed trades + a derived method profile (hold time, leverage, long bias, win rate). */
export function fetchHistory(uniqueCode, { force = false } = {}) {
  return cachedRequest(`hist:${uniqueCode}`, TTL.history, { action: 'history', uniqueCode }, { force });
}

export function clearTradersCache() {
  cache.clear();
}
