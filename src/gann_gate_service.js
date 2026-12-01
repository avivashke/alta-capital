// Catalogue-wide Gann gate builder (server side).
//
// Runs the proof lab on every asset **on every timeframe the system trades** and stores one
// gate per (asset, timeframe) in state.gannGate.byTf. A level proven on daily bars is not
// proven on 4h bars, so the snapshot carries a separate bucket per frame and consumers must
// read their own frame (see gateForSymbol(state, symbol, tf)).
//
// Assets that cannot produce enough bars on a frame still land in that frame's bucket with an
// explicit sample-size veto — nothing silently disappears and nothing falls back to 1d.

import { store } from './store.js';
import { getCandles, ASSET_CATALOG } from './market.js';
import { buildGannGate } from './gann_gate.js';

export const GANN_GATE_TTL_MS = 12 * 60 * 60 * 1000;
export const GANN_GATE_LOOKBACK = 12;
export const GANN_GATE_TF = '1d';
// The frames the bots and the panels actually work in. Any extra frame found on a desk or a
// nostro bot is added automatically by gateTimeframes().
export const GANN_GATE_TFS = ['1d', '4h', '1h'];

export function catalogueSymbols() {
  const seen = new Set();
  const out = [];
  for (const item of ASSET_CATALOG) {
    const sym = String(item.symbol || '').toUpperCase();
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    out.push(sym);
  }
  return out;
}

/** Every timeframe in which a bot, a desk or a panel emits a Gann forecast. */
export function gateTimeframes(state = store.state) {
  const tfs = new Set(GANN_GATE_TFS);
  for (const d of state?.desks || []) if (d?.tf) tfs.add(String(d.tf));
  for (const b of state?.nostro?.bots || []) if (b?.tf) tfs.add(String(b.tf));
  return [...tfs].filter(Boolean);
}

export function gannGateState(state = store.state) {
  return state?.gannGate && typeof state.gannGate === 'object' ? state.gannGate : null;
}

/** The window bucket for one timeframe (or null when the snapshot has no such frame). */
export function gateBucket(state = store.state, tf = GANN_GATE_TF) {
  const g = gannGateState(state);
  const want = String(tf || GANN_GATE_TF).toLowerCase();
  const bucket = g?.byTf?.[want] || null;
  if (bucket) return bucket;
  // Legacy snapshots (single 1d pass) only have bySymbol.
  if (!g?.byTf && want === GANN_GATE_TF) {
    return { tf: want, builtAt: g.builtAt, bySymbol: g.bySymbol || {}, coverage: g.coverage || null };
  }
  return null;
}

export function gannGateDue(state = store.state, ttlMs = GANN_GATE_TTL_MS) {
  const g = gannGateState(state);
  if (!g?.builtAt) return true;
  const age = Date.now() - Date.parse(g.builtAt);
  if (!Number.isFinite(age) || age > ttlMs) return true;
  const symbols = catalogueSymbols();
  return gateTimeframes(state).some((tf) => {
    const bucket = g.byTf?.[tf];
    if (!bucket?.bySymbol) return true;
    const have = Object.keys(bucket.bySymbol);
    return symbols.some((s) => !have.includes(s));
  });
}

export function gateCoverage(state = store.state, tf = GANN_GATE_TF) {
  const symbols = catalogueSymbols();
  const bucket = gateBucket(state, tf);
  const bySymbol = bucket?.bySymbol || {};
  const built = symbols.filter((s) => bySymbol[s]);
  const open = built.filter((s) => bySymbol[s]?.gateOpen);
  const small = built.filter((s) => bySymbol[s] && !bySymbol[s].ok);
  return {
    tf: String(tf || GANN_GATE_TF).toLowerCase(),
    catalogue: symbols.length,
    built: built.length,
    missing: symbols.filter((s) => !bySymbol[s]),
    open: open.length,
    closed: built.length - open.length,
    failedSample: small.map((s) => ({ symbol: s, reason: bySymbol[s].reason || '', bars: bySymbol[s].bars || 0 })),
    builtAt: bucket?.builtAt || null,
  };
}

/** Coverage of every timeframe in one object (used by the cron report and the panels). */
export function gateCoverages(state = store.state) {
  const out = {};
  for (const tf of gateTimeframes(state)) out[tf] = gateCoverage(state, tf);
  return out;
}

async function withConcurrency(items, limit, worker) {
  const results = [];
  let cursor = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    for (;;) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

async function buildBucket({ symbols, tf, lookback, concurrency, onProgress, totalTfs, tfIndex }) {
  const started = Date.now();
  const bySymbol = {};
  let done = 0;
  await withConcurrency(symbols, concurrency, async (symbol) => {
    let candles = null;
    let error = null;
    try {
      candles = await getCandles(symbol, tf, { limit: 10000, force: false });
    } catch (e) {
      error = e.message;
    }
    const bars = Array.isArray(candles) ? candles.length : 0;
    let gate;
    if (!bars) {
      gate = {
        symbol, tf, bars: 0,
        ok: false,
        reason: `אין נתוני ${tf} לנכס (${error || 'ספק הנתונים לא החזיר נתונים'}) — אין תחזית מוכחת במסגרת הזו`,
        passed: 0, tested: 0,
        provenDegrees: [], provenRatios: [], provenCycles: [],
        levels: [], dates: [], bias: [], watch: [],
        cycleProven: false, gateOpen: false,
        label: `🔬 אין הוכחה · ${tf} · 0 נרות`,
        builtAt: new Date().toISOString(),
      };
    } else {
      gate = buildGannGate(candles, { symbol, tf, lookback });
      gate.provider = candles.__provider || null;
      gate.synthetic = !!candles.__synthetic;
    }
    bySymbol[symbol] = gate;
    done += 1;
    if (onProgress) {
      onProgress({
        tf,
        tfIndex,
        totalTfs,
        done,
        total: symbols.length,
        symbol,
        bars,
        passed: gate.passed,
        tested: gate.tested,
        gateOpen: gate.gateOpen,
      });
    }
  });
  const bucket = {
    tf,
    builtAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    bySymbol,
    coverage: null,
  };
  bucket.coverage = (() => {
    const all = symbols.map((s) => bySymbol[s]).filter(Boolean);
    const open = all.filter((g) => g.gateOpen);
    return {
      tf,
      catalogue: symbols.length,
      built: all.length,
      missing: symbols.filter((s) => !bySymbol[s]),
      open: open.length,
      closed: all.length - open.length,
      failedSample: all.filter((g) => !g.ok).map((g) => ({ symbol: g.symbol, reason: g.reason || '', bars: g.bars || 0 })),
      builtAt: bucket.builtAt,
    };
  })();
  return bucket;
}

/**
 * Builds gates for the requested symbols across all requested timeframes (default: every
 * frame the bots use). Returns the full snapshot and stores it in state.gannGate.
 */
export async function buildGannGates({
  symbols = catalogueSymbols(),
  tfs = gateTimeframes(),
  tf = null,
  lookback = GANN_GATE_LOOKBACK,
  concurrency = 4,
  onProgress = null,
} = {}) {
  const started = Date.now();
  const frames = (tf ? [tf] : tfs).map((t) => String(t).toLowerCase());
  // Rebuild only the requested frames but keep the others: a partial run (e.g. a new frame a
  // bot just started trading) must never wipe the frames that are already proven.
  const existing = store.state.gannGate?.byTf && typeof store.state.gannGate.byTf === 'object'
    ? store.state.gannGate.byTf
    : {};
  const byTf = {};
  for (const [key, bucket] of Object.entries(existing)) {
    if (!frames.includes(key) && bucket?.bySymbol) byTf[key] = bucket;
  }
  for (let i = 0; i < frames.length; i++) {
    byTf[frames[i]] = await buildBucket({
      symbols,
      tf: frames[i],
      lookback,
      concurrency,
      onProgress,
      totalTfs: frames.length,
      tfIndex: i + 1,
    });
  }

  const allFrames = Object.keys(byTf);
  const snapshot = {
    builtAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    tf: frames[0],
    tfs: allFrames,
    lookback,
    gates: { minBars: 120, minSamples: 25, minHitRate: 0.55, minLift: 1.15, minPriceBounce: 0.6 },
    byTf,
    // 1d mirror keeps older readers (and already-saved clients) working.
    bySymbol: byTf[GANN_GATE_TF]?.bySymbol || byTf[frames[0]]?.bySymbol || {},
    coverage: null,
  };
  store.state.gannGate = snapshot;
  const coverages = {};
  for (const f of allFrames) coverages[f] = gateCoverage(store.state, f);
  snapshot.coverages = coverages;
  snapshot.coverage = coverages[GANN_GATE_TF] || coverages[frames[0]] || null;
  return snapshot;
}

/** Refreshes only when stale (used by the 24/7 cron and server startup). */
export async function refreshGannGateIfDue({ force = false, ttlMs = GANN_GATE_TTL_MS, onProgress = null, tfs = null } = {}) {
  if (!force && !gannGateDue(store.state, ttlMs)) {
    return { ok: true, skipped: true, coverages: gateCoverages(store.state), coverage: gateCoverage(store.state) };
  }
  const snapshot = await buildGannGates({ tfs: tfs || gateTimeframes(), onProgress });
  // Push immediately: the gate is the source of truth for every Gann forecast, so it must
  // not wait for a later sync that may consider the older disk state "newer" and skip it.
  try {
    store.state.updatedAt = new Date().toISOString();
    store.save(true);
    const { scheduleDatabasePush } = await import('./db.js');
    scheduleDatabasePush(1200);
  } catch { /* persistence is retried by the sync loop */ }
  // In local/offline mode nothing mirrors the cache into data/db.json, so every restart lost
  // the snapshot and rebuilt all assets. Write it through the DB handler as well.
  try {
    const { handleDbRequest } = await import('../netlify/functions/db.mjs');
    await handleDbRequest('POST', { action: 'push_state', state: store.state });
  } catch { /* the cloud push above still covers hosted deployments */ }
  return {
    ok: true,
    skipped: false,
    coverages: snapshot.coverages,
    coverage: snapshot.coverage,
    builtAt: snapshot.builtAt,
    durationMs: snapshot.durationMs,
  };
}
