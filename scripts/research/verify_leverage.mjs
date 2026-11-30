// Independent audit of the leverage/margin accounting behind the certification gate.
//
// Two independent checks:
//   1. A second implementation of the aggregation (notional/equity per bar, per asset class,
//      free margin) over the same holdout windows, compared with the gate's stored numbers.
//   2. A per-leg cross-check at the exact bar the gate names as its maximum: open notional is
//      rebuilt from a fresh backtest (units × close) and compared leg by leg with the gate.
import { getCandles } from '../../src/market.js';
import { runBacktest } from '../../src/backtest.js';
import { defaultsFor } from '../../src/strategies.js';
import { PROP_FIRM_PROFILES, NOSTRO_BOOK_SYMBOLS, NOSTRO_BOOK_STRATEGIES, runNostroBooks } from '../../src/nostro.js';
import { precomputeLegs, firmCfgFor } from '../../src/book_challenge.js';
import { kindOf } from '../../src/book_builder.js';

const ACCOUNT = 100000;
const firm = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo');
const caps = firm.maxLeverageByKind;
const buffer = firm.marginBufferPct;
const STEP_BARS = 90; // the gate's independent start-date spacing (90 days on 1d data)
const MIN_WINDOW = 30;
// The gate now only judges a window that still has a year of data ahead of it, so the audit must
// scan exactly the same runways instead of every truncatable start.
const MIN_REMAINING = 0; // the gate scans every start date; unresolved windows are still windows

// Every book may use its own universe and depth, so all symbols any book trades are fetched at
// the deepest limit and each book is audited on its own clock.
const booksPre = await runNostroBooks({ firmId: 'ftmo', bars: 4000 });
const symbolsNeeded = [...new Set(booksPre.flatMap((b) => [...(b.legs || []).map((l) => l.symbol), b.clockSymbol]).filter(Boolean))];
const candlesBySymbol = {};
for (const symbol of symbolsNeeded) {
  try {
    const c = await getCandles(symbol, '1d', { limit: 12000 });
    if (Array.isArray(c) && c.length > 200) candlesBySymbol[symbol] = c;
  } catch { /* skip */ }
}
const baseCfg = { capital: ACCOUNT, feeRate: 0.0004, makerFee: 0.00025, takerFee: 0.0004, spread: 0.001, impactFactor: 1, exchangeFee: 0, barsPerYear: 365 };
const cfg = { ...baseCfg, ...firmCfgFor(firm, baseCfg) };
const simWeight = 1 / (Object.keys(candlesBySymbol).length * NOSTRO_BOOK_STRATEGIES.length);

const books = booksPre;
console.log(`\nindependent leverage audit · ${firm.name} caps ${JSON.stringify(caps)} buffer ${buffer}%`);

let allOk = true;
for (const book of books) {
  if (!book.ok) { console.log(`${book.id}: not built`); continue; }
  const s = book.volScale;
  // Each book is aligned to the clock the gate reported for it.
  const clock = (candlesBySymbol[book.clockSymbol] || []).map((c) => c.t);
  if (!clock.length) { console.log(`${book.id}: clock series unavailable → FAIL`); allOk = false; continue; }
  const legs = book.legs.map((l) => ({
    symbol: l.symbol,
    kind: kindOf(l.symbol),
    tf: '1d',
    strategyId: l.strategyId,
    params: defaultsFor(l.strategyId),
    weight: l.weight,
    simWeight,
    risk: 0.02,
    candles: candlesBySymbol[l.symbol],
  }));

  // Paths at the production sub-capital; aggregation below is this script's own.
  const paths = precomputeLegs({ legs: legs.map((l) => ({ ...l, weight: l.simWeight })), cfg, accountSize: ACCOUNT, clock });

  let firstLive = 0;
  for (const p of paths) {
    let i = 0;
    while (i < p.factors.length && !Number.isFinite(p.factors[i])) i += 1;
    if (i >= p.factors.length) continue;
    if (i > firstLive) firstLive = i;
  }
  const scanFrom = Math.max(60, book.split, firstLive + 1);

  const gateAt = book.holdout.maxLeverageAt;
  let maxLev = 0;
  let maxLevAt = null;
  let maxLevDetail = null;
  let minFree = 100;
  let windows = 0;
  const maxByKind = {};
  const totalWeight = legs.reduce((a, l) => a + l.weight, 0);

  for (let start = scanFrom; clock.length - start >= MIN_REMAINING; start += STEP_BARS) {
    windows += 1;
    // Only legs already live at the window start share the account, renormalised — the same rule
    // the gate applies, so an early window cannot be silently under-invested in this audit either.
    const liveWeight = legs.reduce((a, l, k) => (Number.isFinite(paths[k].factors[start]) ? a + l.weight : a), 0) || totalWeight;
    // The gate carries the last known factor through a holiday gap instead of dropping the leg,
    // so the audit has to do the same or it understates notional on mixed calendars.
    const lastF = legs.map((l, k) => paths[k].factors[start]);
    for (let i = start; i < clock.length; i++) {
      let gross = 0;
      const kindNotional = {};
      for (const [k, leg] of legs.entries()) {
        const p = paths[k];
        const f0 = p.factors[start];
        if (!Number.isFinite(f0) || f0 <= 0) continue;
        if (Number.isFinite(p.factors[i]) && p.factors[i] > 0) lastF[k] = p.factors[i];
        const f = lastF[k];
        if (!Number.isFinite(f)) continue;
        const sleeve = (leg.weight / liveWeight) * ACCOUNT * (f / f0);
        gross += sleeve;
        const levRatio = p.levRatio[i] || 0;
        const n = sleeve * levRatio * s;
        kindNotional[leg.kind] = (kindNotional[leg.kind] || 0) + n;
      }
      const equity = ACCOUNT * (1 + s * (gross / ACCOUNT - 1));
      if (!(equity > 0)) continue;
      let totalN = 0;
      let marginUsed = 0;
      for (const [kind, n] of Object.entries(kindNotional)) {
        totalN += n;
        const lev = n / equity;
        if (!maxByKind[kind] || lev > maxByKind[kind]) maxByKind[kind] = lev;
        const cap = caps[kind] || 0;
        if (cap > 0) marginUsed += n / cap;
      }
      if (gateAt && clock[i] === gateAt) {
        console.log(`   gate bar ${new Date(gateAt).toISOString().slice(0,10)} windowStart ${start} i ${i}: gross ${gross.toFixed(0)} notional ${totalN.toFixed(0)} equity ${equity.toFixed(0)} lev ${(totalN/equity).toFixed(3)} per ${JSON.stringify(Object.fromEntries(Object.entries(kindNotional).map(([k,v])=>[k,Math.round(v)])))} legs ${JSON.stringify(legs.map((l,k)=>({s:l.symbol,st:l.strategyId,lr:+(paths[k].levRatio[i]||0).toFixed(3),f:+paths[k].factors[i].toFixed(3),f0:+paths[k].factors[start].toFixed(3)})))}`);
      }
      const lev = totalN / equity;
      if (lev > maxLev) {
        maxLev = lev;
        maxLevAt = clock[i];
        maxLevDetail = { at: clock[i], totalN, equity, kindNotional };
      }
      const free = 100 * (1 - marginUsed / equity);
      if (free < minFree) minFree = free;
    }
  }

  // Phase 2 starts at an arbitrary bar with a reset balance, so its first bar can be the book's
  // real peak leverage. Every possible start index is therefore checked as a fresh account.
  for (let start = scanFrom; clock.length - start >= MIN_REMAINING; start += 1) {
    const liveWeight2 = legs.reduce((a, l, k) => (Number.isFinite(paths[k].factors[start]) ? a + l.weight : a), 0) || totalWeight;
    // The peak of a phase-2 window is not on its first bar, so the whole runway is measured here
    // too; checking only the opening bar was the audit's own blind spot.
    const lastF2 = legs.map((l, k) => paths[k].factors[start]);
    for (let i = start; i < clock.length; i++) {
      let gross = 0;
      const kindNotional = {};
      for (const [k, leg] of legs.entries()) {
        const f0 = paths[k].factors[start];
        if (!Number.isFinite(f0) || f0 <= 0) continue;
        if (Number.isFinite(paths[k].factors[i]) && paths[k].factors[i] > 0) lastF2[k] = paths[k].factors[i];
        const f = lastF2[k];
        if (!Number.isFinite(f)) continue;
        const sleeve = (leg.weight / liveWeight2) * ACCOUNT * (f / f0);
        gross += sleeve;
        const n = sleeve * (paths[k].levRatio[i] || 0) * s;
        kindNotional[leg.kind] = (kindNotional[leg.kind] || 0) + n;
      }
      const equity = ACCOUNT * (1 + s * (gross / ACCOUNT - 1));
      if (!(equity > 0)) continue;
      let totalN = 0;
      let marginUsed = 0;
      for (const [kind, n] of Object.entries(kindNotional)) {
        totalN += n;
        const lev = n / equity;
        if (!maxByKind[kind] || lev > maxByKind[kind]) maxByKind[kind] = lev;
        const cap = caps[kind] || 0;
        if (cap > 0) marginUsed += n / cap;
      }
      const lev = totalN / equity;
      if (lev > maxLev) { maxLev = lev; maxLevAt = clock[i]; maxLevDetail = { start, i, totalN, equity }; }
      const free = 100 * (1 - marginUsed / equity);
      if (free < minFree) minFree = free;
    }
  }

  // Per-leg cross-check at the gate's argmax bar, from a fresh backtest.
  let worstLegDelta = 0;
  if (gateAt) {
    let j = clock.indexOf(gateAt);
    const gateFirst = Math.max(60, book.split, firstLive + 1);
    const winStart = gateFirst + Math.floor((j - gateFirst) / STEP_BARS) * STEP_BARS;
    for (const leg of legs) {
      const res = runBacktest(leg.candles, leg.strategyId, leg.params, { ...cfg, capital: ACCOUNT * simWeight, riskPerTrade: 0.02 });
      let k = res.curve.length - 1;
      while (k > 0 && res.curve[k].t > gateAt) k -= 1;
      const freshRatio = res.curve[k].v > 0 ? (res.exposure[k] || 0) / res.curve[k].v : 0;
      const p = paths[legs.indexOf(leg)];
      const gateRatio = Number.isFinite(p.levRatio[j]) ? p.levRatio[j] : 0;
      const inWindow = Number.isFinite(p.factors[winStart]);
      const delta = inWindow ? Math.abs(freshRatio - gateRatio) : 0;
      if (delta > worstLegDelta) worstLegDelta = delta;
    }
  }

  const reported = book.holdout;
  const okLev = Math.abs(maxLev - reported.maxLeverageUsed) <= 0.02;
  const okFree = Math.abs(minFree - reported.minFreeMarginPct) <= 0.6;
  const okLegs = worstLegDelta <= 0.02;
  const capsOk = Object.entries(maxByKind).every(([k, v]) => v <= (caps[k] || 0) * (1 - buffer / 100));
  // A stress book is a control: it must reproduce the same numbers AND be rejected on margin.
  const expectFail = book.stressTest === true;
  const pass = expectFail
    ? (okLev && okFree && okLegs && !capsOk && !book.certified)
    : (okLev && okFree && okLegs && capsOk && book.certified);
  if (!pass) allOk = false;
  console.log(
    `${book.id}: maxLev ${maxLev.toFixed(2)}x (gate ${reported.maxLeverageUsed}x ${okLev ? 'MATCH' : 'MISMATCH'}) · ` +
    `minFree ${minFree.toFixed(1)}% (gate ${reported.minFreeMarginPct}% ${okFree ? 'MATCH' : 'MISMATCH'}) · ` +
    `per-leg delta at gate argmax ${worstLegDelta.toFixed(4)} ${okLegs ? 'OK' : 'BAD'} · ` +
    `perKind ${JSON.stringify(Object.fromEntries(Object.entries(maxByKind).map(([k, v]) => [k, +v.toFixed(2)])))} capsOk ${capsOk} · ` +
    `windows ${windows}/${reported.windows} · argmax ${maxLevAt ? new Date(maxLevAt).toISOString().slice(0, 10) : '-'} vs gate ${reported.maxLeverageAt ? new Date(reported.maxLeverageAt).toISOString().slice(0, 10) : '-'} · scanFrom ${scanFrom} split ${book.split} · certified ${book.certified} → ${pass ? 'PASS' : 'FAIL'}`,
  );
}
console.log(allOk ? '\nALL BOOKS VERIFIED' : '\nVERIFICATION FAILED');
