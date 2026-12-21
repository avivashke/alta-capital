// Deterministic Market Price Validator & lastPrice Fail-Safe (Paper Trading Safety Layer)
//
// Guarantees that missing, zero/negative, synthetic, stale, clock-skewed, or implausible
// ticks NEVER value positions directly or trigger phantom stop/target/signal exits.
// Provides a safe last-known-good fallback (`usablePrice` + `priceStale: true`) for
// read-only valuation while blocking entries and price-triggered exits on bad data.

import { atr } from './indicators.js';

const CRYPTO_BARE_ALIASES = new Set([
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'DOGE', 'SUI', 'LINK', 'LTC', 'DOT', 'UNI',
  'AAVE', 'ARB', 'OP', 'TON', 'PEPE', 'WIF', 'NEAR', 'APT', 'ATOM', 'TRX', 'BCH', 'ETC', 'FIL',
  'INJ', 'SEI', 'TIA', 'HYPE', 'ZEC',
]);

export const TF_MS = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
  '1w': 7 * 24 * 60 * 60_000,
};

// Maximum allowed quote age before a tick is flagged stale.
// Equities/Forex/Commodities close over weekends, so weekend-aware staleness is supported when `allowWeekendClosure` is true.
export function maxQuoteAgeMsForTf(tf = '1h') {
  const span = TF_MS[tf] || TF_MS['1h'];
  if (tf === '1m' || tf === '5m') return 10 * 60_000;
  if (tf === '15m') return 25 * 60_000;
  if (tf === '1h') return 45 * 60_000;
  if (tf === '4h') return 6 * 60 * 60_000;
  if (tf === '1d') return 36 * 60 * 60_000;
  if (tf === '1w') return 10 * 24 * 60 * 60_000;
  return Math.max(15 * 60_000, span * 2);
}

/**
 * Canonicalize bare crypto symbols from copy-trading feeds (e.g. OKX "SOL" / "SOL-USDT-SWAP" -> "SOLUSDT")
 * while keeping equity/ETF/forex/commodity symbols intact ("NVDA", "SPY", "GC=F", "EURUSD=X", "TEVA.TA").
 */
export function canonicalSymbol(rawSymbol) {
  const s = String(rawSymbol || '').trim().toUpperCase();
  if (!s) return '';
  const swapMatch = s.match(/^([A-Z0-9]+)-USDT(?:-SWAP)?$/);
  if (swapMatch) return `${swapMatch[1]}USDT`;
  if (CRYPTO_BARE_ALIASES.has(s)) return `${s}USDT`;
  return s;
}

export function isCryptoAsset(symbol) {
  const c = canonicalSymbol(symbol);
  return /(USDT|USDC|BUSD|FDUSD)$/i.test(c) && !c.includes('=');
}

/**
 * Check if a non-crypto market is currently in a normal weekend closure (Saturday/Sunday UTC).
 */
export function isWeekendMarketClosed(symbol, now = Date.now()) {
  if (isCryptoAsset(symbol)) return false;
  const d = new Date(now);
  const day = d.getUTCDay(); // 0 = Sun, 6 = Sat
  const hour = d.getUTCHours();
  if (day === 6) return true;
  if (day === 0 && hour < 22) return true;
  if (day === 5 && hour >= 22) return true;
  return false;
}

// In-memory registry of last validated good prices per canonical symbol
const lastGoodRegistry = new Map();

export function recordLastGoodPrice(symbol, price, { at = Date.now(), source = 'verified', tf = '1h' } = {}) {
  const sym = canonicalSymbol(symbol);
  const px = Number(price);
  if (!sym || !Number.isFinite(px) || !(px > 0)) return null;
  const rec = { symbol: sym, price: px, at: Number(at) || Date.now(), source, tf };
  lastGoodRegistry.set(sym, rec);
  return rec;
}

export function getLastGoodPrice(symbol) {
  return lastGoodRegistry.get(canonicalSymbol(symbol)) || null;
}

export function clearLastGoodPrices() {
  lastGoodRegistry.clear();
}

/**
 * Resolve a quote object from a quotes/marks map across both raw and canonical symbols.
 */
export function resolveQuoteEntry(symbol, quotesMap = {}, marksMap = {}) {
  const raw = String(symbol || '').trim().toUpperCase();
  const canon = canonicalSymbol(raw);
  const q = quotesMap?.[raw] ?? quotesMap?.[canon] ?? null;
  if (q != null) {
    if (typeof q === 'object') {
      return {
        price: Number(q.price),
        at: q.at != null ? Number(q.at) : null,
        synthetic: !!q.synthetic,
        source: q.provider || 'quote',
      };
    }
    return { price: Number(q), at: null, synthetic: false, source: 'quote_num' };
  }
  const m = marksMap?.[raw] ?? marksMap?.[canon] ?? null;
  if (m != null) {
    if (typeof m === 'object') {
      return { price: Number(m.price), at: m.at != null ? Number(m.at) : null, synthetic: false, source: 'book_mark' };
    }
    return { price: Number(m), at: null, synthetic: false, source: 'book_mark_legacy' };
  }
  return null;
}

/**
 * Core lastPrice fail-safe validator.
 *
 * Checks:
 *  1. Missing / NaN / <= 0 (including halted or delisted symbols returning 0/null)
 *  2. Synthetic / demo quote flag
 *  3. Clock skew (`quoteAt > now + maxFutureSkewMs`)
 *  4. Staleness (`now - quoteAt > maxAgeMs`, weekend-aware if `allowWeekendHold` is true for valuation)
 *  5. Implausibility vs recent clean candles (`|price - refClose| / refClose > maxJumpPct` or `> maxAtrMult * ATR14`)
 *
 * Fail-Safe Contract:
 *  - If valid: updates `lastGoodRegistry`, returns `valid: true, usablePrice: px, blockEntries: false, blockExits: false`.
 *  - If invalid: NEVER returns the bad `price` as `usablePrice`!
 *    * Sets `blockEntries: true` and `blockExits: true` so no orders open and no stop/TP/signal exits trigger on bad data.
 *    * Falls back to `lastGoodPrice` (from `lastGoodRegistry` or `fallbackGoodPrice`) with `priceStale: true, fallbackUsed: true`
 *      for safe non-distorted position valuation, OR sets `valuationBlocked: true, usablePrice: null` if no prior good price exists.
 */
export function validateMarketPrice({
  symbol,
  price,
  quoteAt = null,
  synthetic = false,
  candles = null,
  tf = '1h',
  now = Date.now(),
  maxAgeMs = null,
  maxFutureSkewMs = 60_000,
  maxJumpPct = 0.35,
  maxAtrMult = 10,
  fallbackGoodPrice = null,
  fallbackGoodAt = null,
  allowWeekendValuation = false,
  requireTimestamp = false,
} = {}) {
  const sym = canonicalSymbol(symbol);
  const px = price === null || price === undefined || price === '' ? NaN : Number(price);

  // Extract reference close & ATR from clean non-synthetic candles if supplied
  let refClose = null;
  let refBarAt = null;
  let refAtr = null;
  if (Array.isArray(candles) && !candles.__synthetic && candles.length > 0) {
    for (let i = candles.length - 1; i >= 0; i--) {
      const b = candles[i];
      const bc = Number(b?.c);
      const bh = Number(b?.h);
      const bl = Number(b?.l);
      const bo = Number(b?.o);
      if (bc > 0 && bo > 0 && bh >= bl && bh >= Math.max(bo, bc) * 0.98 && bl <= Math.min(bo, bc) * 1.02) {
        refClose = bc;
        refBarAt = Number(b.t) || null;
        break;
      }
    }
    if (candles.length >= 16) {
      try {
        const atrArr = atr(candles, 14);
        for (let i = atrArr.length - 1; i >= 0; i--) {
          if (Number(atrArr[i]) > 0) { refAtr = Number(atrArr[i]); break; }
        }
      } catch { /* ignore */ }
    }
  }

  const buildFallback = (code, reason, extra = {}) => {
    const reg = getLastGoodPrice(sym);
    const fbPx = Number(reg?.price) > 0
      ? Number(reg.price)
      : (Number(fallbackGoodPrice) > 0 ? Number(fallbackGoodPrice) : (Number(refClose) > 0 && code !== 'synthetic_data' ? Number(refClose) : null));
    const fbAt = reg?.at || fallbackGoodAt || refBarAt || null;
    const hasFallback = Number.isFinite(fbPx) && fbPx > 0;
    return {
      valid: false,
      code,
      reason,
      symbol: sym,
      rawPrice: Number.isFinite(px) ? px : null,
      usablePrice: hasFallback ? fbPx : null,
      priceStale: true,
      fallbackUsed: hasFallback,
      fallbackSource: reg?.price > 0 ? 'last_good_registry' : (Number(fallbackGoodPrice) > 0 ? 'position_last_good' : (hasFallback ? 'last_clean_candle' : 'none')),
      fallbackAt: fbAt,
      valuationBlocked: !hasFallback,
      blockEntries: true,
      blockExits: true,
      alert: true,
      ...extra,
    };
  };

  // 1. Synthetic data check
  if (synthetic || candles?.__synthetic) {
    return buildFallback('synthetic_data', `${sym || 'UNKNOWN'}: synthetic/demo quote rejected`);
  }

  // 2. Missing, NaN, zero, or negative price (includes halted/delisted symbols returning 0/null)
  if (!Number.isFinite(px) || !(px > 0)) {
    return buildFallback('missing_or_zero_price', `${sym || 'UNKNOWN'}: missing, zero, or negative price (${price})`);
  }

  // 3. Timestamp / Clock-Skew / Staleness checks
  const effectiveAt = quoteAt != null && Number.isFinite(Number(quoteAt))
    ? Number(quoteAt)
    : (refBarAt != null && Math.abs(px - (refClose || 0)) < 1e-9 ? refBarAt : null);

  if (requireTimestamp && effectiveAt == null) {
    return buildFallback('missing_timestamp', `${sym}: price ${px} has no timestamp`);
  }

  let ageMs = null;
  let skewMs = 0;
  if (effectiveAt != null) {
    if (!(effectiveAt > 0)) {
      return buildFallback('invalid_timestamp', `${sym}: non-positive timestamp (${effectiveAt})`);
    }
    ageMs = now - effectiveAt;
    if (ageMs < -maxFutureSkewMs) {
      skewMs = -ageMs;
      return buildFallback('clock_skew', `${sym}: quote timestamp is ${Math.round(skewMs / 1000)}s in the future (clock skew)`, { skewMs, ageMs });
    }
    const baseLimit = Number(maxAgeMs) > 0 ? Number(maxAgeMs) : maxQuoteAgeMsForTf(tf);
    const weekendClosed = allowWeekendValuation && isWeekendMarketClosed(sym, now);
    const effectiveLimit = weekendClosed ? Math.max(baseLimit, 72 * 60 * 60_000) : baseLimit;
    if (ageMs > effectiveLimit) {
      return buildFallback('stale_price', `${sym}: price ${px} is stale (age ${Math.round(ageMs / 1000)}s > limit ${Math.round(effectiveLimit / 1000)}s)`, { ageMs, maxAgeMs: effectiveLimit });
    }
  }

  // 4. Plausibility check against recent candles (or lastGoodPrice when candles aren't passed)
  const baselinePx = refClose ?? getLastGoodPrice(sym)?.price ?? null;
  let jumpPct = 0;
  if (baselinePx && baselinePx > 0) {
    jumpPct = Math.abs(px - baselinePx) / baselinePx;
    if (jumpPct > maxJumpPct) {
      return buildFallback(
        'implausible_price',
        `${sym}: implausible price jump ${(jumpPct * 100).toFixed(1)}% (${baselinePx} -> ${px} exceeds ${(maxJumpPct * 100).toFixed(0)}%)`,
        { jumpPct: +(jumpPct * 100).toFixed(2), baselinePx },
      );
    }
    if (refAtr && refAtr > 0 && maxAtrMult > 0) {
      const atrJump = Math.abs(px - baselinePx) / refAtr;
      // Only enforce ATR jump when jump is also at least 8% so ultra-low-vol squeezes don't false-positive on normal 1% moves
      if (atrJump > maxAtrMult && jumpPct > 0.08) {
        return buildFallback(
          'implausible_atr_spike',
          `${sym}: implausible ${atrJump.toFixed(1)}x ATR spike (${baselinePx} -> ${px})`,
          { atrJump: +atrJump.toFixed(2), jumpPct: +(jumpPct * 100).toFixed(2), baselinePx },
        );
      }
    }
  }

  // Validated! Record as last known good price.
  recordLastGoodPrice(sym, px, { at: effectiveAt || now, tf, source: 'validated' });

  return {
    valid: true,
    code: 'ok',
    reason: null,
    symbol: sym,
    rawPrice: px,
    usablePrice: px,
    priceStale: false,
    fallbackUsed: false,
    fallbackSource: null,
    fallbackAt: effectiveAt || now,
    valuationBlocked: false,
    blockEntries: false,
    blockExits: false,
    alert: false,
    ageMs,
    skewMs,
    jumpPct: +(jumpPct * 100).toFixed(3),
  };
}
