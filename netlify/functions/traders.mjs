// Live copy-trading data proxy: /api/traders
//
// Source: OKX public copy-trading endpoints. No key, no account: these are the
// real lead traders that share their trading publicly, their live sub-positions
// and their closed-trade history. OKX does not send CORS headers, so the browser
// talks to this proxy instead of calling api.okx.com directly.

const OKX_BASE = 'https://www.okx.com';
const UA = 'Mozilla/5.0 (compatible; AltaCapital/1.0; +https://alta-capital.pages.dev)';

const cache = new Map();

function cached(key, ttlMs, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = Promise.resolve().then(loader);
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
  });
  return promise;
}

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function okxGet(path, params = {}) {
  const url = new URL(OKX_BASE + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`OKX HTTP ${res.status}`);
  const json = await res.json();
  if (json.code !== '0') throw new Error(json.msg || `OKX error ${json.code}`);
  return Array.isArray(json.data) ? json.data : [];
}

function normalizeLeader(row) {
  const series = Array.isArray(row.pnlRatios) ? row.pnlRatios : [];
  const curve = series
    .slice(0, 30)
    .reverse()
    .map((p) => ({ t: toNum(p.beginTs), roi: toNum(p.pnlRatio) * 100 }));
  return {
    id: String(row.uniqueCode || ''),
    name: String(row.nickName || 'סוחר אנונימי').trim() || 'סוחר אנונימי',
    aumUsd: toNum(row.aum),
    pnlUsd: toNum(row.pnl),
    roiPct: toNum(row.pnlRatio) * 100,
    winRatePct: toNum(row.winRatio) * 100,
    copiers: toNum(row.copyTraderNum),
    maxCopiers: toNum(row.maxCopyTraderNum),
    leadDays: toNum(row.leadDays),
    insts: Array.isArray(row.traderInsts) ? row.traderInsts.slice(0, 10) : [],
    curve,
  };
}

function symbolFromInstId(instId) {
  return String(instId || '')
    .replace(/-USDT-SWAP$/i, '')
    .replace(/-USDC-SWAP$/i, '')
    .replace(/-SWAP$/i, '')
    .replace(/-USDT$/i, '')
    .trim();
}

function normalizePosition(row) {
  const size = toNum(row.subPos);
  const side = row.posSide === 'short' || row.posSide === 'long'
    ? row.posSide
    : (size < 0 ? 'short' : 'long');
  return {
    instId: String(row.instId || ''),
    symbol: symbolFromInstId(row.instId),
    side,
    size: Math.abs(size),
    entry: toNum(row.openAvgPx),
    mark: toNum(row.markPx) || toNum(row.lastPx) || toNum(row.openAvgPx),
    pnlUsd: toNum(row.upl),
    pnlPct: toNum(row.uplRatio) * 100,
    lever: toNum(row.lever),
    marginUsd: toNum(row.margin),
    openedAt: toNum(row.openTime),
  };
}

function normalizeTrade(row) {
  const open = toNum(row.openTime);
  const close = toNum(row.closeTime);
  return {
    instId: String(row.instId || ''),
    subPosId: String(row.subPosId || ''),
    symbol: symbolFromInstId(row.instId),
    side: row.posSide === 'short' ? 'short' : 'long',
    entry: toNum(row.openAvgPx),
    exit: toNum(row.closeAvgPx),
    pnlUsd: toNum(row.pnl),
    pnlPct: toNum(row.pnlRatio) * 100,
    lever: toNum(row.lever),
    marginUsd: toNum(row.margin),
    holdMinutes: open && close > open ? Math.round((close - open) / 60000) : 0,
    openTime: open,
    closedAt: close,
  };
}

function buildProfile(trades) {
  if (!trades.length) return null;
  const wins = trades.filter((t) => t.pnlUsd > 0);
  const longs = trades.filter((t) => t.side === 'long');
  const avg = (list, pick) => (list.length ? list.reduce((sum, t) => sum + pick(t), 0) / list.length : 0);
  return {
    samples: trades.length,
    winRatePct: (wins.length / trades.length) * 100,
    avgPnlPct: avg(trades, (t) => t.pnlPct),
    avgLever: avg(trades, (t) => t.lever),
    avgHoldMinutes: avg(trades, (t) => t.holdMinutes),
    longBiasPct: (longs.length / trades.length) * 100,
    bestPnlPct: Math.max(...trades.map((t) => t.pnlPct)),
    worstPnlPct: Math.min(...trades.map((t) => t.pnlPct)),
  };
}

async function loadLeaders(limit) {
  // This endpoint wraps the rows twice: data[0].ranks[]
  const payload = await cached('leaders', 60_000, () => okxGet('/api/v5/copytrading/public-lead-traders', { instType: 'SWAP' }));
  const rows = Array.isArray(payload?.[0]?.ranks) ? payload[0].ranks : [];
  const traders = rows
    .map(normalizeLeader)
    .filter((t) => t.id && t.leadDays >= 3 && t.aumUsd > 0 && Number.isFinite(t.roiPct));
  // Rank by cumulative ROI, then by a stable secondary metric (copiers).
  traders.sort((a, b) => (b.roiPct - a.roiPct) || (b.copiers - a.copiers));
  return traders.slice(0, limit);
}

/**
 * @param {Record<string, string>} query action=leaders|positions|history
 */
export async function handleTradersRequest(query = {}) {
  const action = String(query.action || 'leaders');
  const limit = Math.max(1, Math.min(50, Number(query.limit) || 24));

  if (action === 'leaders') {
    const traders = await loadLeaders(limit);
    return {
      ok: true,
      source: 'OKX Copy Trading · public lead traders',
      fetchedAt: Date.now(),
      count: traders.length,
      traders,
    };
  }

  const uniqueCode = String(query.uniqueCode || '').trim();
  if (!/^[A-Za-z0-9]{6,40}$/.test(uniqueCode)) {
    return { ok: false, error: 'uniqueCode חסר או לא תקין' };
  }

  if (action === 'positions') {
    const rows = await cached(`pos:${uniqueCode}`, 20_000, () => okxGet('/api/v5/copytrading/public-current-subpositions', {
      instType: 'SWAP',
      uniqueCode,
    }));
    const positions = rows.map(normalizePosition).filter((p) => p.instId && p.mark > 0);
    return {
      ok: true,
      source: 'OKX Copy Trading · live sub-positions',
      fetchedAt: Date.now(),
      uniqueCode,
      count: positions.length,
      positions,
    };
  }

  if (action === 'history') {
    const rows = await cached(`hist:${uniqueCode}`, 60_000, () => okxGet('/api/v5/copytrading/public-subpositions-history', {
      instType: 'SWAP',
      uniqueCode,
      limit: 100,
    }));
    const trades = rows.map(normalizeTrade).filter((t) => t.instId && t.closedAt > 0);
    trades.sort((a, b) => b.closedAt - a.closedAt);
    return {
      ok: true,
      source: 'OKX Copy Trading · closed sub-positions',
      fetchedAt: Date.now(),
      uniqueCode,
      trades: trades.slice(0, 100),
      profile: buildProfile(trades),
    };
  }

  return { ok: false, error: 'action לא מוכר (leaders|positions|history)' };
}
