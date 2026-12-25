// Desk identity invariants.
//
// A desk's id, name, symbol and timeframe must all describe the same thing: the
// asset and timeframe it actually trades. This module owns that invariant:
//
//  * `canonicalDeskIdentity` resolves what a desk is *supposed* to trade from its
//    own identity source (built-in DESKS config, Nostro leg, YouTube label, or a
//    mirrored clone of another desk).
//  * `migrateDeskIdentities` repairs any drift idempotently: it renames legacy
//    ids, restores the promised symbol/timeframe, keeps history (tagged with the
//    asset it was measured on), resets parameters that belonged to another asset,
//    remaps references (positions, trades, bots) and rewrites the label so the
//    name always states the asset + timeframe it trades.
//
// The drift this fixes was real: `replaceLosingDeskWithNostroWinner` used to
// overwrite `desk.symbol`/`desk.tf` with a Nostro bot's asset, leaving desk_1w
// trading NVDA 4h and desk_spy trading NVDA 4h instead of SPY 1d.

import { DESKS, safeTf } from './config.js';
import { NOSTRO_ALPHA_SQUAD_LEGS } from './nostro_legs.js';

// Legacy ids that promised a timeframe the desk no longer trades (5m/15m/1h are
// rejected timeframes). The id is renamed to the reality it trades.
export const DESK_ID_RENAMES = {
  desk_5m: 'desk_btc_4h',
  desk_15m: 'desk_eth_4h',
  desk_1h: 'desk_eth_1d',
};

const LEG_BY_BOT = Object.fromEntries(
  NOSTRO_ALPHA_SQUAD_LEGS.map((leg) => [
    leg.botId,
    { symbol: leg.symbol, tf: safeTf(leg.tf, '4h'), legLabel: leg.label, strategyId: leg.strategyId, params: leg.params },
  ]),
);

const IDENTITY_SUFFIX = /\s*\(([A-Za-z0-9.^=:_-]+)\s+(5m|15m|1h|4h|1d|1w)\)\s*$/i;
const LABEL_TF = /\(([A-Za-z0-9.^=:_-]+)\s+(5m|15m|1h|4h|1d|1w)\)/i;

export function tfKind(tf) {
  return tf === '1d' || tf === '1w' ? 'swing' : 'intraday';
}

/** Rewrite a label so it ends with the asset + timeframe the desk really trades.
 * Strips ALL repeated trailing identity suffixes (not only one) and caps the base
 * length, so repeated migration can never grow a desk label without bound. */
export function labelForIdentity(label, symbol, tf) {
  let base = String(label || '').trim();
  let prev;
  do {
    prev = base;
    base = base.replace(IDENTITY_SUFFIX, '').trim();
  } while (base !== prev);
  if (base.length > 160) base = base.slice(0, 160).trim();
  return `${base || symbol} (${symbol} ${tf})`;
}

/** What this desk is supposed to trade, or null when it carries no identity source. */
export function canonicalDeskIdentity(desk, byId) {
  if (!desk) return null;
  const id = String(desk.id || '');

  if (id.startsWith('nostro_live_nostro_clone_')) {
    const srcId = id.slice('nostro_live_nostro_clone_'.length);
    const src = byId?.get(srcId);
    if (!src) return null;
    return {
      symbol: src.symbol,
      tf: src.tf,
      short: src.symbol,
      label: `Nostro Pro · ${src.symbol} ${src.tf} · מסחר שוטף`,
      kind: tfKind(src.tf),
    };
  }

  if (id.startsWith('nostro_live_')) {
    const leg = LEG_BY_BOT[id.slice('nostro_live_'.length)];
    if (!leg) return null;
    return {
      symbol: leg.symbol,
      tf: leg.tf,
      short: leg.symbol,
      // The leg's own label can still promise a rejected timeframe ("NVDA 1h");
      // the desk label must state what it really trades, so the paren is dropped
      // and re-stamped from the actual identity.
      label: `${String(leg.legLabel).replace(/\s*\([^)]*\)/g, '')} · מסחר שוטף`,
      kind: tfKind(leg.tf),
    };
  }

  const cfg = DESKS.find((d) => d.id === id);
  if (cfg) {
    return {
      symbol: cfg.symbol,
      tf: cfg.tf,
      short: cfg.short,
      label: cfg.label,
      kind: cfg.kind,
      venue: cfg.venue,
      horizon: cfg.horizon,
      mandate: cfg.mandate,
      weight: cfg.weight,
    };
  }

  // YouTube bots promise their asset/timeframe in the label: "… (BTCUSDT 1h)".
  const m = String(desk.label || '').match(LABEL_TF);
  if (m) {
    const symbol = m[1].toUpperCase();
    const tf = safeTf(m[2].toLowerCase(), desk.tf || '4h');
    return { symbol, tf, short: symbol, kind: tfKind(tf) };
  }
  return null;
}

/** Rename desk references everywhere they are stored (positions, trades, bots). */
function remapDeskReferences(node, rename, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    node.forEach((v) => remapDeskReferences(v, rename, seen));
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === 'string' && /^desk(Id|_id)$|^sourceDeskId$|^deskId$/.test(key) && rename[value]) {
      node[key] = rename[value];
      continue;
    }
    remapDeskReferences(value, rename, seen);
  }
}

function deskRichness(desk) {
  return (desk?.history?.length || 0) * 1000
    + (desk?.liveTrades?.length || 0) * 100
    + (desk?.version ? 50 : 0)
    + (desk?.metrics ? 40 : 0)
    + (desk?.deepProof ? 20 : 0)
    + (desk?.status === 'live' ? 10 : 0);
}

function unionBy(items, keyOf, cap) {
  const map = new Map();
  for (const item of items) {
    if (!item) continue;
    const k = keyOf(item);
    if (k && !map.has(k)) map.set(k, item);
  }
  return [...map.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, cap);
}

/**
 * Collapse duplicate desks (same id) into one, keeping the richest entry and
 * unioning its version history and live trades. State merges across devices used
 * to append duplicates; this makes the desk list unique without losing history.
 */
export function dedupeDesks(state) {
  const desks = Array.isArray(state?.desks) ? state.desks : [];
  if (desks.length < 2) return [];
  const byId = new Map();
  const removed = [];
  for (const desk of desks) {
    if (!desk?.id) continue;
    const prev = byId.get(desk.id);
    if (!prev) { byId.set(desk.id, desk); continue; }
    const [keep, drop] = deskRichness(desk) > deskRichness(prev) ? [desk, prev] : [prev, desk];
    keep.history = unionBy(
      [...(keep.history || []), ...(drop.history || [])],
      (h) => `${h.version || ''}|${h.at || 0}`,
      60,
    );
    keep.liveTrades = unionBy(
      [...(keep.liveTrades || []), ...(drop.liveTrades || [])],
      (t) => `${t.at || 0}|${t.entry || 0}|${t.exit || 0}|${t.reason || ''}`,
      100,
    );
    if (!keep.metrics && drop.metrics) keep.metrics = drop.metrics;
    if (!keep.oosMetrics && drop.oosMetrics) keep.oosMetrics = drop.oosMetrics;
    if (!keep.deepProof && drop.deepProof) keep.deepProof = drop.deepProof;
    if (!keep.dataWindow && drop.dataWindow) keep.dataWindow = drop.dataWindow;
    if (!keep.params && drop.params) keep.params = drop.params;
    byId.set(desk.id, keep);
    removed.push(drop.id);
  }
  state.desks = [...byId.values()];
  return removed;
}

function remapCloneIds(desks, rename) {
  for (const desk of desks) {
    const id = String(desk.id || '');
    if (!id.startsWith('nostro_live_nostro_clone_')) continue;
    const srcId = id.slice('nostro_live_nostro_clone_'.length);
    if (rename[srcId]) desk.id = `nostro_live_nostro_clone_${rename[srcId]}`;
  }
}

/**
 * Repair every desk identity in `state`. Idempotent. Returns a report of the
 * changes so callers can log exactly what moved.
 */
export function migrateDeskIdentities(state) {
  const report = [];
  if (!Array.isArray(state?.desks) || !state.desks.length) return report;
  const collapsed = dedupeDesks(state);
  for (const id of collapsed) report.push({ type: 'dedupe', from: id, to: id });
  const desks = state.desks;

  // 1) Legacy ids → the timeframe they really trade, including references.
  for (const desk of desks) {
    const next = DESK_ID_RENAMES[desk.id];
    if (!next) continue;
    report.push({ type: 'id', from: desk.id, to: next });
    desk.id = next;
  }
  remapCloneIds(desks, DESK_ID_RENAMES);
  remapDeskReferences(state, DESK_ID_RENAMES);
  // Renaming can collide with an already-renamed desk (e.g. a seeded copy):
  // collapse again so a load can never grow the desk list.
  dedupeDesks(state);

  // 2) Restore each desk to the asset/timeframe its identity promises.
  const byId = new Map(desks.map((d) => [d.id, d]));
  for (const desk of desks) {
    if (!desk.symbol || !desk.tf) continue;
    const canon = canonicalDeskIdentity(desk, byId);
    if (!canon) {
      desk.label = labelForIdentity(desk.label, desk.symbol, desk.tf);
      desk.short = desk.short && desk.short !== desk.symbol ? desk.short : desk.symbol;
      desk.identity = { id: desk.id, symbol: desk.symbol, tf: desk.tf, ok: true };
      continue;
    }

    const symbolChanged = !!canon.symbol && canon.symbol !== desk.symbol;
    const tfChanged = !!canon.tf && canon.tf !== desk.tf;
    if (symbolChanged || tfChanged) {
      const from = `${desk.symbol}·${desk.tf}`;
      // Keep the version history, but make explicit which asset each entry was
      // measured on so nothing is silently attributed to the new identity.
      for (const h of desk.history || []) {
        if (!h.measuredOn) h.measuredOn = { symbol: desk.symbol, tf: desk.tf };
      }
      desk.symbol = canon.symbol || desk.symbol;
      desk.tf = canon.tf || desk.tf;
      // Parameters, metrics and versions were tuned on the old asset: they cannot
      // travel with the desk. They are recomputed from one fresh computation.
      desk.params = null;
      desk.version = null;
      desk.metrics = null;
      desk.oosMetrics = null;
      desk.isMetrics = null;
      desk.assessment = null;
      desk.lastAudit = null;
      desk.deepProof = null;
      desk.equity = [];
      desk.bestReturn = null;
      desk.baselineReturn = null;
      desk.openTrade = null;
      desk.dryRunCycles = 0;
      desk.dryRunLastBarT = 0;
      desk.status = 'research';
      desk.identityReset = { at: Date.now(), from, to: `${desk.symbol}·${desk.tf}` };
      report.push({ type: 'asset', id: desk.id, from, to: `${desk.symbol}·${desk.tf}` });
    }

    if (canon.kind) desk.kind = canon.kind;
    if (canon.venue) desk.venue = canon.venue;
    if (canon.horizon) desk.horizon = canon.horizon;
    if (canon.mandate) desk.mandate = canon.mandate;
    // The config weight is only the INITIAL allocation: once capital has been
    // allocated from the proof (weightAt stamp), identity repair must not reset it.
    if (canon.weight != null && !desk.weightAt) desk.weight = canon.weight;
    desk.short = canon.short || desk.symbol;
    desk.kind = desk.kind || tfKind(desk.tf);
    desk.label = labelForIdentity(canon.label || desk.label, desk.symbol, desk.tf);
    desk.identity = { id: desk.id, symbol: desk.symbol, tf: desk.tf, ok: true };
  }

  // 3) Clone desks mirror their source; recompute after sources were repaired.
  const byIdAfter = new Map(desks.map((d) => [d.id, d]));
  for (const desk of desks) {
    const id = String(desk.id || '');
    if (!id.startsWith('nostro_live_nostro_clone_')) continue;
    const src = byIdAfter.get(id.slice('nostro_live_nostro_clone_'.length));
    if (!src) continue;
    const changed = desk.symbol !== src.symbol || desk.tf !== src.tf;
    desk.symbol = src.symbol;
    desk.tf = src.tf;
    desk.short = src.symbol;
    desk.kind = tfKind(src.tf);
    desk.label = labelForIdentity(`Nostro Pro · ${src.symbol} ${src.tf} · מסחר שוטף`, src.symbol, src.tf);
    desk.identity = { id: desk.id, symbol: desk.symbol, tf: desk.tf, ok: true };
    if (changed) {
      desk.params = null;
      desk.metrics = null;
      desk.oosMetrics = null;
      desk.isMetrics = null;
      desk.deepProof = null;
      desk.equity = [];
      desk.status = 'research';
      report.push({ type: 'asset', id: desk.id, from: 'clone-source', to: `${desk.symbol}·${desk.tf}` });
    }
  }

  return report;
}

/** True when every desk's id/symbol/tf/label agree with its identity source. */
export function auditDeskIdentities(state) {
  const desks = Array.isArray(state?.desks) ? state.desks : [];
  const byId = new Map(desks.map((d) => [d.id, d]));
  const problems = [];
  const seenIdentities = new Map();
  for (const desk of desks) {
    const canon = canonicalDeskIdentity(desk, byId);
    if (canon) {
      if (canon.symbol && canon.symbol !== desk.symbol) {
        problems.push({ id: desk.id, issue: 'symbol', severity: 'error', expected: canon.symbol, actual: desk.symbol });
      }
      if (canon.tf && canon.tf !== desk.tf) {
        problems.push({ id: desk.id, issue: 'tf', severity: 'error', expected: canon.tf, actual: desk.tf });
      }
    }
    if (!String(desk.label || '').includes(`(${desk.symbol} ${desk.tf})`)) {
      problems.push({ id: desk.id, issue: 'label', severity: 'error', expected: `(${desk.symbol} ${desk.tf})`, actual: desk.label });
    }
    // Nostro "live_" desks are deliberate live mirrors of another desk/leg, so
    // they are not duplicates. Two independent bots on the same strategy+asset+tf
    // are flagged as a warning (redundant research), never as an identity error.
    if (!String(desk.id).startsWith('nostro_live_')) {
      const key = `${desk.symbol}·${desk.tf}·${desk.strategyId || '-'}`;
      if (seenIdentities.has(key)) {
        problems.push({ id: desk.id, issue: 'duplicate', severity: 'warning', expected: seenIdentities.get(key), actual: desk.id });
      } else {
        seenIdentities.set(key, desk.id);
      }
    }
  }
  return problems;
}
