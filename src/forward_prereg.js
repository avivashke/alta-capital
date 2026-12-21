// Paper-only forward-ledger pre-registration guard.
// Freezes strategy/universe/entry/exit rules + start timestamp via SHA-256 hash
// and enforces raw_bars freshness before any forward paper entry is accepted.
import crypto from 'node:crypto';
import { readRawBarsFreshness } from './raw_freshness.js';

function stableSortValue(val) {
  if (Array.isArray(val)) return val.map(stableSortValue);
  if (val && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) out[k] = stableSortValue(val[k]);
    return out;
  }
  return val;
}

export function canonicalSpecPayload(spec = {}) {
  const universe = Array.isArray(spec.universe) ? [...new Set(spec.universe.map((s) => String(s).trim().toUpperCase()))].sort() : [];
  return {
    strategyId: String(spec.strategyId || ''),
    tf: String(spec.tf || ''),
    universe,
    entryRules: stableSortValue(spec.entryRules || {}),
    exitRules: stableSortValue(spec.exitRules || {}),
    riskParams: stableSortValue(spec.riskParams || {}),
    startAtTs: Number(spec.startAtTs) || 0,
    paperOnly: spec.paperOnly !== false,
  };
}

export function canonicalSpecHash(spec = {}) {
  const payload = canonicalSpecPayload(spec);
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function buildForwardPreregSpec({
  strategyId,
  tf,
  universe = [],
  entryRules = {},
  exitRules = {},
  riskParams = {},
  startAtTs = Date.now(),
  registeredAt = new Date().toISOString(),
} = {}) {
  const payload = canonicalSpecPayload({
    strategyId,
    tf,
    universe,
    entryRules,
    exitRules,
    riskParams,
    startAtTs,
    paperOnly: true,
  });
  return {
    ...payload,
    registeredAt,
    specHash: canonicalSpecHash(payload),
  };
}

export function verifyForwardEntryGuard({
  spec,
  candidateSpec = null,
  symbol,
  tf,
  barTs,
  rawFreshness = null,
  dbPath = null,
  now = Date.now(),
} = {}) {
  if (!spec || spec.paperOnly !== true) {
    return { allow: false, code: 'live_trading_prohibited', reason: 'pre-registration must be paperOnly=true' };
  }
  const expectedHash = spec.specHash || canonicalSpecHash(spec);
  if (candidateSpec) {
    if (candidateSpec.paperOnly === false) {
      return { allow: false, code: 'live_trading_prohibited', reason: 'candidate spec cannot disable paperOnly' };
    }
    const candHash = canonicalSpecHash(candidateSpec);
    if (candHash !== expectedHash) {
      return {
        allow: false,
        code: 'prereg_hash_mismatch',
        reason: `rules/spec modified after pre-registration (${candHash.slice(0, 12)} !== ${expectedHash.slice(0, 12)})`,
        expectedHash,
        actualHash: candHash,
      };
    }
  }

  const normSym = String(symbol || '').trim().toUpperCase();
  const normTf = String(tf || '').trim();
  if (!Array.isArray(spec.universe) || !spec.universe.includes(normSym) || normTf !== spec.tf) {
    return { allow: false, code: 'universe_mismatch', reason: `${normSym} ${normTf} is outside pre-registered universe/tf` };
  }

  if (!(Number(barTs) >= Number(spec.startAtTs))) {
    return {
      allow: false,
      code: 'before_prereg_start',
      reason: `barTs ${barTs} precedes forward startAtTs ${spec.startAtTs}`,
    };
  }

  const freshness = rawFreshness || (dbPath ? readRawBarsFreshness({ dbPath, now }) : null);
  if (!freshness || freshness.verdict === 'EMPTY') {
    return { allow: false, code: 'raw_bars_empty', reason: 'raw_bars table is empty or unavailable' };
  }

  const series = (freshness.series || []).find((s) => s.symbol === normSym && s.tf === normTf);
  if (!series) {
    return { allow: false, code: 'raw_bars_missing_series', reason: `no raw_bars series for ${normSym} ${normTf}` };
  }
  if (series.status !== 'FRESH') {
    return {
      allow: false,
      code: 'raw_bars_stale',
      reason: `${normSym} ${normTf} raw_bars STALE (${series.barAgeHours}h > ${series.thresholdHours}h)`,
      barAgeHours: series.barAgeHours,
      thresholdHours: series.thresholdHours,
    };
  }

  return {
    allow: true,
    code: 'ok',
    specHash: expectedHash,
    freshnessStatus: series.status,
    barAgeHours: series.barAgeHours,
    thresholdHours: series.thresholdHours,
  };
}
