// Why do challenge windows end unresolved? Measured on the training slice only.
import { getCandles } from '../../src/market.js';
import { defaultsFor } from '../../src/strategies.js';
import { precomputeLegs, firmCfgFor, bookWindow } from '../../src/book_challenge.js';
import { evaluateCurveAgainstNostro } from '../../src/nostro_limits.js';
import { PROP_FIRM_PROFILES, NOSTRO_BOOK_SYMBOLS, NOSTRO_BOOK_STRATEGIES } from '../../src/nostro.js';
import { kindOf } from '../../src/book_builder.js';

const firm = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo');
const ACCOUNT = 100000;
const candlesBySymbol = {};
for (const s of NOSTRO_BOOK_SYMBOLS) {
  try { const c = await getCandles(s, '1d', { limit: 4000 }); if (c?.length > 200) candlesBySymbol[s] = c; } catch {}
}
const startOf = (sym) => candlesBySymbol[sym][0]?.t ?? 0;
const clockSymbol = Object.keys(candlesBySymbol).sort((a, b) => (startOf(b) - startOf(a)) || a.localeCompare(b))[0];
const clock = candlesBySymbol[clockSymbol].map((c) => c.t);
const split = Math.floor(clock.length * 0.7);

// Use the production book definitions but only up to the training slice.
const books = [];
for (const [id, legCount, vol] of [['book-core-6', 6, 20], ['book-mid-10', 10, 20], ['book-broad-15', 15, 20]]) {
  const legsAll = [];
  for (const s of Object.keys(candlesBySymbol)) for (const st of NOSTRO_BOOK_STRATEGIES) {
    legsAll.push({ symbol: s, kind: kindOf(s), tf: '1d', strategyId: st, params: defaultsFor(st), weight: 1 / (Object.keys(candlesBySymbol).length * NOSTRO_BOOK_STRATEGIES.length), risk: 0.02, candles: candlesBySymbol[s] });
  }
  const baseCfg = { capital: ACCOUNT, feeRate: 0.0004, makerFee: 0.00025, takerFee: 0.0004, spread: 0.001, impactFactor: 1, exchangeFee: 0, barsPerYear: 365 };
  const cfg = { ...baseCfg, ...firmCfgFor(firm, baseCfg) };
  const pre = precomputeLegs({ legs: legsAll, cfg, accountSize: ACCOUNT, clock });
  let rankStart = 60;
  for (const p of pre) { let i = 0; while (i < p.factors.length && !Number.isFinite(p.factors[i])) i += 1; if (i < p.factors.length && i > rankStart) rankStart = i + 1; }
  const ranked = pre.map((p, idx) => {
    const w = bookWindow({ legsPre: [p], accountSize: ACCOUNT, startIdx: rankStart, endIdx: split });
    const v = w.curve.map((x) => x.v);
    const ret = (v[v.length - 1] / v[0] - 1) * 100;
    return { idx, ret };
  }).sort((a, b) => b.ret - a.ret).slice(0, legCount);
  const weight = 1 / ranked.length;
  const legs = ranked.map((r) => ({ ...pre[r.idx], weight }));
  const raw = bookWindow({ legsPre: legs, accountSize: ACCOUNT, startIdx: rankStart, endIdx: split });
  const vv = raw.curve;
  const rets = [];
  for (let i = 1; i < vv.length; i++) rets.push(Math.log(vv[i].v / vv[i - 1].v));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  const volScale = sd > 0 ? 0.20 / (sd * Math.sqrt(365)) : 1;
  books.push({ id, legs, volScale });
}

const rules = { accountSize: ACCOUNT, phase1TargetPct: 10, phase2TargetPct: 0, maxDailyLossPct: firm.maxDailyLossPct, maxTotalDdPct: firm.maxTotalDdPct, minTrades: 1, minTradingDays: firm.minTradingDays, trailingDd: false };
console.log(`\nUNRESOLVED DIAGNOSTIC · training slice only (${clock.length} bars, split ${split})`);
for (const book of books) {
  const rows = [];
  for (let start = split - Math.floor(clock.length * 0.2); start + 30 <= split; start += 30) {
    const w = bookWindow({ legsPre: book.legs, accountSize: ACCOUNT, startIdx: start, endIdx: split, volScale: book.volScale });
    const ev = evaluateCurveAgainstNostro(w.curve, w.trades, rules);
    const last = w.curve[w.curve.length - 1].v;
    const peak = Math.max(...w.curve.map((p) => p.v));
    rows.push({
      start: new Date(clock[start]).toISOString().slice(0, 10),
      bars: split - start,
      days: split - start,
      status: ev.breached ? 'breach' : ev.status === 'funded' ? 'pass' : 'unresolved',
      retPct: +((last / ACCOUNT - 1) * 100).toFixed(1),
      peakPct: +((peak / ACCOUNT - 1) * 100).toFixed(1),
      trades: w.trades.length,
    });
  }
  const unres = rows.filter((r) => r.status === 'unresolved');
  const passes = rows.filter((r) => r.status === 'pass');
  const breaches = rows.filter((r) => r.status === 'breach');
  const shortUnres = unres.filter((r) => r.days < 365);
  const longUnres = unres.filter((r) => r.days >= 365);
  console.log(`\n${book.id} (volScale ${book.volScale.toFixed(2)}): windows ${rows.length} pass ${passes.length} breach ${breaches.length} unresolved ${unres.length}`);
  console.log(`  unresolved with <365 days left: ${shortUnres.length} · with ≥365 days left: ${longUnres.length}`);
  if (longUnres.length) {
    const avgRet = longUnres.reduce((a, r) => a + r.retPct, 0) / longUnres.length;
    const avgPeak = longUnres.reduce((a, r) => a + r.peakPct, 0) / longUnres.length;
    const avgTr = longUnres.reduce((a, r) => a + r.trades, 0) / longUnres.length;
    console.log(`  long unresolved: avg final return ${avgRet.toFixed(1)}% · avg peak ${avgPeak.toFixed(1)}% · avg trades ${avgTr.toFixed(0)}`);
  }
  const passPeak = passes.length ? passes.reduce((a, r) => a + r.trades, 0) / passes.length : 0;
  console.log(`  avg trades: pass ${passPeak.toFixed(0)} · unresolved ${unres.length ? (unres.reduce((a, r) => a + r.trades, 0) / unres.length).toFixed(0) : 0}`);
}
