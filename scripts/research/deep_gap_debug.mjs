// Pinpoint the deep-book leverage gap: reconstruct the exact gate window that produced the stored
// maximum and compare, bar by bar, the gate's notional/equity with an independent recomputation.
import { getCandles } from '../../src/market.js';
import { defaultsFor } from '../../src/strategies.js';
import { precomputeLegs, firmCfgFor, bookWindow } from '../../src/book_challenge.js';
import { PROP_FIRM_PROFILES, NOSTRO_BOOK_STRATEGIES, NOSTRO_DEEP_SYMBOLS, runNostroBooks } from '../../src/nostro.js';
import { kindOf } from '../../src/book_builder.js';

const ACCOUNT = 100000;
const firm = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo');
const books = await runNostroBooks({ firmId: 'ftmo', bars: 4000 });
const book = books.find((b) => b.id === 'book-deep-15');
console.log(`gate: maxLev ${book.leverage.maxLeverageUsed}x at ${new Date(book.leverage.maxLeverageAt).toISOString().slice(0, 10)} free ${book.leverage.minFreeMarginPct}% split ${book.split} clock ${book.clockSymbol}`);

const cb = {};
for (const s of NOSTRO_DEEP_SYMBOLS) {
  const c = await getCandles(s, '1d', { limit: 12000 });
  if (c?.length > 200) cb[s] = c;
}
const clock = cb[book.clockSymbol].map((c) => c.t);
const cfg = { capital: ACCOUNT, feeRate: 0.0004, makerFee: 0.00025, takerFee: 0.0004, spread: 0.001, impactFactor: 1, exchangeFee: 0, barsPerYear: 365, ...firmCfgFor(firm, { capital: ACCOUNT, barsPerYear: 365 }) };
const legs = book.legs.map((l) => ({ symbol: l.symbol, kind: kindOf(l.symbol), tf: '1d', strategyId: l.strategyId, params: defaultsFor(l.strategyId), weight: l.weight, risk: 0.02, candles: cb[l.symbol] }));
const pre = precomputeLegs({ legs, cfg, accountSize: ACCOUNT, clock });

// The gate stores the timestamp of its maximum; fall back to a full scan if an older record lacks it.
let target = book.leverage.maxLeverageAt;
if (!Number.isFinite(target)) {
  let best = { lev: 0, at: null };
  for (let start = Math.max(60, book.split); start + 30 <= clock.length; start += 1) {
    const w = bookWindow({ legsPre: pre, accountSize: ACCOUNT, startIdx: start, endIdx: clock.length, volScale: book.volScale });
    const live = pre.filter((leg) => Number.isFinite(leg.factors[start]) && leg.factors[start] > 0);
    const liveWeight = live.reduce((s, leg) => s + leg.weight, 0) || 1;
    for (let i = start; i < clock.length; i++) {
      let notional = 0;
      for (const leg of live) {
        const f0 = leg.factors[start];
        const f = leg.factors[i] || f0;
        notional += (leg.weight / liveWeight) * ACCOUNT / f0 * f * (leg.levRatio[i] || 0);
      }
      const eq = w.curve[i - start].v;
      const lev = (book.volScale * notional) / eq;
      if (lev > best.lev) best = { lev, at: clock[i] };
    }
  }
  target = best.at;
  console.log(`scan found max ${best.lev.toFixed(3)} at ${new Date(best.at).toISOString().slice(0, 10)}`);
}
const iTarget = clock.indexOf(target);
console.log(`target bar index ${iTarget} of ${clock.length}`);

// Scan every start the gate can use, find the window whose bar at iTarget reproduces the stored max.
let best = null;
for (let start = Math.max(60, book.split); start + 30 <= clock.length; start += 1) {
  if (iTarget < start) continue;
  const w = bookWindow({ legsPre: pre, accountSize: ACCOUNT, startIdx: start, endIdx: clock.length, volScale: book.volScale, leverage: { limits: firm.maxLeverageByKind, bufferPct: firm.marginBufferPct } });
  const barIdx = iTarget - start;
  if (barIdx < 0 || barIdx >= w.curve.length) continue;
  // bookWindow does not expose per-bar leverage, so recompute the aggregate here the same way.
  const live = pre.filter((leg) => Number.isFinite(leg.factors[start]) && leg.factors[start] > 0);
  const liveWeight = live.reduce((s, leg) => s + leg.weight, 0) || 1;
  let notional = 0;
  for (const leg of live) {
    const f0 = leg.factors[start];
    const f = leg.factors[iTarget] || f0;
    const scale = (leg.weight / liveWeight) * ACCOUNT / f0;
    notional += scale * f * (leg.levRatio[iTarget] || 0);
  }
  const eq = w.curve[barIdx].v;
  const lev = (book.volScale * notional) / eq;
  if (!best || lev > best.lev) best = { start, lev, eq, notional, liveWeight };
}
console.log(`best start ${best.start} (${new Date(clock[best.start]).toISOString().slice(0, 10)}): lev ${best.lev.toFixed(3)} notional ${best.notional.toFixed(0)} equity ${best.eq.toFixed(0)} liveW ${best.liveWeight.toFixed(4)}`);

// Same bar, same start, but with the gate's own window curve (which is what the audit trusted).
const w = bookWindow({ legsPre: pre, accountSize: ACCOUNT, startIdx: best.start, endIdx: clock.length, volScale: book.volScale });
console.log(`gate window has ${w.curve.length} bars; bar at target: ${JSON.stringify(w.curve[iTarget - best.start])}`);
console.log(`legs live at start: ${pre.filter((leg) => Number.isFinite(leg.factors[best.start])).length}/${pre.length}`);
for (const leg of pre) {
  const liveAtStart = Number.isFinite(leg.factors[best.start]) && leg.factors[best.start] > 0;
  const fHere = leg.factors[iTarget];
  console.log(` ${leg.symbol.padEnd(9)} ${String(leg.strategyId).padEnd(16)} live@start ${liveAtStart ? 'y' : 'n'} f0 ${leg.factors[best.start]?.toFixed(3)} f@bar ${Number.isFinite(fHere) ? fHere.toFixed(3) : 'NaN'} levRatio ${(leg.levRatio[iTarget] || 0).toFixed(3)} w ${leg.weight.toFixed(4)}`);
}
