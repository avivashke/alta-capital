// ZIV_WK_RETEST proof run — pre-registered in reports/ziv-wk-retest-preregistration-2026-12-27.md.
// Ziv Hakshorian (Cycles Trading) weekly retest system, from the full teaching corpus
// (~/workspace/research_notes/ziv-hakshorian/METHOD-KB.md). Paper only. Yahoo daily bars
// are snapshotted to data/raw/ziv/ for reproducibility; alta.db is not touched.
// Usage: node scripts/ziv_wk_retest_proof.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PROOF_DEFAULTS, splitWalkForward, makeRng, hashSeed } from '../src/gann_proof_engine.js';
import { benjaminiHochberg } from '../src/validation_stats.js';
import { fetchYahooDaily, computeAssetTrade } from '../src/asset_ta_forward_ledgers_rules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE = path.join(ROOT, 'reports', 'ziv-wk-retest-proof-v2-2026-12-27.json');
const REPORT = path.join(ROOT, 'reports', 'ziv-wk-retest-proof-v2-2026-12-27.md');
const SNAP_DIR = path.join(ROOT, 'data', 'raw', 'ziv');
const PREREG = 'reports/ziv-wk-retest-preregistration-v2-2026-12-27.md (amends v1)';
const PLACEBO_RUNS = 500;
const SYMBOLS = ['SPY', 'QQQ', 'NVDA', 'AAPL', 'MSFT'];
const NOTIONAL = 10000;
const DAY = 86400000;

// ---------- weekly resample (ISO weeks, Monday-anchored) ----------
function toWeekly(daily) {
  const weeks = new Map();
  for (const b of daily) {
    const d = new Date(b.t);
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    let w = weeks.get(monday);
    if (!w) { w = { t: monday, o: b.o, h: b.h, l: b.l, c: b.c, v: 0 }; weeks.set(monday, w); }
    w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; w.v += b.v || 0;
  }
  const out = [...weeks.values()].sort((a, b) => a.t - b.t);
  // drop the final partial week (still in progress)
  const now = Date.now();
  return out.filter((w) => w.t + 7 * DAY <= now);
}

// ---------- Wilder ATR(14) on weekly bars ----------
function atrWilder(bars, period = 14) {
  const n = bars.length; const atr = new Array(n).fill(null); const tr = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
  }
  if (n > period) {
    let s = 0; for (let i = 1; i <= period; i++) s += tr[i];
    atr[period] = s / period;
    for (let i = period + 1; i < n; i++) atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

// ---------- fractal pivots (2 each side), usable from confirmation week ----------
function pivots(bars, W = 5) {
  const highs = [], lows = [];
  for (let i = W; i < bars.length - W; i++) {
    let isH = true, isL = true;
    for (let k = i - W; k <= i + W; k++) {
      if (bars[k].h > bars[i].h) isH = false;
      if (bars[k].l < bars[i].l) isL = false;
    }
    if (isH) highs.push({ idx: i, price: bars[i].h, confirmIdx: i + W });
    if (isL) lows.push({ idx: i, price: bars[i].l, confirmIdx: i + W });
  }
  return { highs, lows };
}

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const LEDGER = { ledgerId: 'ziv-wk-retest-proof', specId: 'ZIV_WK_RETEST', venue: 'equity', notionalUsd: NOTIONAL, tf: '1w' };

function makeTrade(bars, symbol, entryIdx, exitIdx, exitPx, reason) {
  const tr = computeAssetTrade({ ...LEDGER, asset: symbol }, {
    side: 1, entryAt: iso(bars[entryIdx].t), exitAt: iso(bars[exitIdx].t),
    entryPx: bars[entryIdx].o, exitPx: exitPx, barsHeld: Math.max(1, exitIdx - entryIdx), exitReason: reason,
  });
  return { entryIdx, exitIdx, entry: bars[entryIdx].o, exit: exitPx, reason, net: tr.netPnlUsd, netAfterTax: tr.netAfterTaxUsd, friction: tr.frictionUsd };
}

// ---------- the pre-registered system ----------
function simulate(bars, symbol, atr, pv) {
  const n = bars.length;
  const trades = [];
  let pos = null;
  let level = null, levelPivotIdx = -1, state = 'watch', aboveCount = 0, attempts = 0;
  const confirmed = (arr, t) => arr.filter((p) => p.confirmIdx <= t);
  for (let t = 0; t < n - 1; t++) {
    if (pos) {
      if (bars[t].l <= pos.stop) {
        trades.push(makeTrade(bars, pos.symbol, pos.entryIdx, t, Math.min(bars[t].o, pos.stop), 'stop'));
        pos = null; continue;
      }
      const newLows = pv.lows.filter((p) => p.confirmIdx <= t && p.idx >= pos.entryIdx);
      if (newLows.length) {
        const pl = newLows[newLows.length - 1].price;
        if (bars[t].c < pl) {
          trades.push(makeTrade(bars, pos.symbol, pos.entryIdx, t + 1, bars[t + 1].o, 'structure'));
          pos = null; continue;
        }
      }
      continue;
    }
    const ph = confirmed(pv.highs, t), pl = confirmed(pv.lows, t);
    if (ph.length < 2 || pl.length < 2 || atr[t] == null) continue;
    const L = ph[ph.length - 1].price, lpIdx = ph[ph.length - 1].idx;
    if (level === null || lpIdx !== levelPivotIdx) { level = L; levelPivotIdx = lpIdx; state = 'watch'; aboveCount = 0; attempts = 0; }
    const trendUp = ph[ph.length - 1].price > ph[ph.length - 2].price
      && pl[pl.length - 1].price > pl[pl.length - 2].price
      && (pl[pl.length - 1].idx - pl[pl.length - 2].idx) >= 13;
    if (state === 'watch') {
      if (trendUp && bars[t].c > L && bars[t - 1] && bars[t - 1].c <= L) { state = 'validating'; aboveCount = 1; }
    } else if (state === 'validating') {
      if (bars[t].c > L) { aboveCount++; if (aboveCount >= 4) state = 'armed'; }
      else { state = 'watch'; aboveCount = 0; }
    } else if (state === 'armed') {
      if (bars[t].c < L) { state = 'watch'; aboveCount = 0; continue; }
      const retest = bars[t].l <= L * 1.02 && bars[t].c >= L;
      if (retest && attempts < 2) {
        const stop = L - atr[t];
        const entryEst = L * 1.01;
        if (entryEst > stop) {
          const older = ph.slice(0, -1).filter((p) => p.price > L).pop();
          const rrOk = !older || (older.price - entryEst) >= 2 * (entryEst - stop);
          if (rrOk) {
            pos = { entryIdx: t + 1, stop, symbol, level: L };
            attempts++;
            state = 'watch'; aboveCount = 0;
          }
        }
      }
    }
  }
  if (pos) trades.push(makeTrade(bars, pos.symbol, pos.entryIdx, n - 1, bars[n - 1].c, 'eod'));
  return trades;
}

function summarize(trades) {
  const net = trades.reduce((s, t) => s + t.net, 0);
  const wins = trades.filter((t) => t.net > 0).length;
  let eq = 0, peak = 0, mdd = 0;
  for (const t of trades) { eq += t.net; peak = Math.max(peak, eq); mdd = Math.max(mdd, peak - eq); }
  const gp = trades.filter((t) => t.net > 0).reduce((s, t) => s + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((s, t) => s + t.net, 0));
  return {
    trades: trades.length, netPnl: +net.toFixed(2),
    hitRate: trades.length ? +(wins / trades.length).toFixed(3) : null,
    expectancy: trades.length ? +(net / trades.length).toFixed(2) : null,
    maxDrawdown: +mdd.toFixed(2), profitFactor: gl > 0 ? +(gp / gl).toFixed(3) : null,
  };
}

// Placebo (ta_proof_engine convention): same count/side/hold; entry shifted 3..6 weeks.
function placeboTotal(bars, symbol, trades, folds, rng) {
  const n = bars.length;
  const foldOf = (idx) => folds.findIndex((f) => idx >= f.testStart && idx <= f.testEnd);
  const minShift = PROOF_DEFAULTS.minShiftBars || 3, maxShift = PROOF_DEFAULTS.maxShiftBars || 6;
  let total = 0;
  for (const t of trades) {
    const hold = Math.max(1, t.exitIdx - t.entryIdx);
    const f = foldOf(t.entryIdx);
    let start = t.entryIdx;
    for (let tries = 0; tries < 20; tries++) {
      const mag = minShift + Math.floor(rng() * (maxShift - minShift + 1));
      const cand = t.entryIdx + (rng() < 0.5 ? -mag : mag);
      if (cand < 1 || cand + hold >= n) continue;
      start = cand;
      if (f < 0 || (cand >= folds[f].testStart && cand <= folds[f].testEnd)) break;
    }
    const end = Math.min(n - 1, start + hold);
    total += makeTrade(bars, symbol, start, end, bars[end].o, 'placebo').net;
  }
  return total;
}

async function run() {
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  const results = [];
  for (const symbol of SYMBOLS) {
    const daily = await fetchYahooDaily(symbol);
    const snapPath = path.join(SNAP_DIR, `${symbol}_1d.json`);
    fs.writeFileSync(snapPath, JSON.stringify(daily));
    const snapHash = crypto.createHash('sha256').update(fs.readFileSync(snapPath)).digest('hex').slice(0, 16);
    const bars = toWeekly(daily);
    const atr = atrWilder(bars);
    const pv = pivots(bars);
    const trades = simulate(bars, symbol, atr, pv);
    const plan = splitWalkForward(bars.length, { folds: PROOF_DEFAULTS.folds, minTrainShare: PROOF_DEFAULTS.minTrainShare });
    const foldTrades = plan.map((f) => trades.filter((t) => t.entryIdx >= f.testStart && t.entryIdx <= f.testEnd));
    const folds = plan.map((f, k) => ({
      fold: f.fold, testStart: iso(bars[f.testStart].t), testEnd: iso(bars[f.testEnd].t), ...summarize(foldTrades[k]),
    }));
    const total = summarize(trades);
    const oosNet = folds.slice(1).reduce((a, f) => a + f.netPnl, 0);
    const seed = (PROOF_DEFAULTS.seed ^ hashSeed(`ZIV_WK_RETEST:${symbol}`)) >>> 0;
    const rng = makeRng(seed);
    const nets = [];
    for (let r = 0; r < PLACEBO_RUNS; r++) nets.push(placeboTotal(bars, symbol, trades, plan, rng));
    const ge = nets.filter((v) => v >= total.netPnl).length;
    const p = +((1 + ge) / (PLACEBO_RUNS + 1)).toFixed(5);
    results.push({
      _placeboNets: nets, _foldNets: folds.map((f) => f.netPnl),
      id: `ZIV_WK_RETEST_${symbol}`, symbol, tf: '1w',
      window: { from: iso(bars[0].t), to: iso(bars[bars.length - 1].t), weeklyBars: bars.length, dailyBars: daily.length },
      snapshot: { file: `data/raw/ziv/${symbol}_1d.json`, sha256_16: snapHash },
      seed, folds, total, oosNet: +oosNet.toFixed(2),
      placebo: { runs: PLACEBO_RUNS, meanNet: +(nets.reduce((a, v) => a + v, 0) / PLACEBO_RUNS).toFixed(2), p },
      trades: trades.map((t) => ({
        entry: iso(bars[t.entryIdx].t), exit: iso(bars[t.exitIdx].t), reason: t.reason,
        entryPx: +t.entry.toFixed(2), exitPx: +t.exit.toFixed(2), net: +t.net.toFixed(2), netAfterTax: +t.netAfterTax.toFixed(2),
      })),
    });
  }
  // POOLED test (pre-registration v2): all symbols' trades combined.
  {
    const allTrades = results.flatMap((r) => r.trades.map((t) => ({ net: t.net })));
    const total = summarize(allTrades);
    const pooledNets = [];
    for (let r = 0; r < PLACEBO_RUNS; r++) pooledNets.push(results.reduce((a, res) => a + res._placeboNets[r], 0));
    const ge = pooledNets.filter((v) => v >= total.netPnl).length;
    const pPooled = +((1 + ge) / (PLACEBO_RUNS + 1)).toFixed(5);
    const maxFolds = Math.max(...results.map((res) => res._foldNets.length));
    const foldNets = Array.from({ length: maxFolds }, (_, k) => +results.reduce((a, res) => a + (res._foldNets[k] || 0), 0).toFixed(2));
    results.push({
      id: 'ZIV_WK_RETEST_POOLED', symbol: 'POOLED', tf: '1w',
      window: { from: results.map((r) => r.window.from).sort()[0], to: results.map((r) => r.window.to).sort().slice(-1)[0], weeklyBars: null, dailyBars: null },
      snapshot: { file: 'data/raw/ziv/<SYM>_1d.json (per symbol)', sha256_16: null },
      seed: null,
      folds: foldNets.map((netPnl, k) => ({ fold: k + 1, netPnl })),
      total, oosNet: +foldNets.slice(1).reduce((a, v) => a + v, 0).toFixed(2),
      placebo: { runs: PLACEBO_RUNS, meanNet: +(pooledNets.reduce((a, v) => a + v, 0) / PLACEBO_RUNS).toFixed(2), p: pPooled },
      trades: results.flatMap((r) => r.trades.map((t) => ({ symbol: r.symbol, ...t }))),
    });
  }
  const bh = benjaminiHochberg(results.map((r) => r.placebo.p), 0.05);
  results.forEach((r, i) => {
    r.q = bh.q[i];
    const t = r.total;
    r.bottomLine = { pass: t.netPnl > 0 && t.expectancy > 0 && r.placebo.p <= 0.05 && r.q <= 0.05 && t.trades >= 30 };
    r.gannSwing = { pass: t.hitRate !== null && t.hitRate >= 0.70 && t.netPnl > 0 && r.placebo.p <= 0.05 && r.q <= 0.05 && t.trades >= 30 };
    r.verdict = r.gannSwing.pass ? 'pass' : 'fail';
  });
  for (const r of results) { delete r._placeboNets; delete r._foldNets; }
  const evidence = {
    spec: 'ZIV_WK_RETEST', prereg: PREREG, runAt: new Date().toISOString(), paperOnly: true,
    promotionAllowed: false, survivorshipCaveat: 'Universe = large caps Ziv analyses today, tested over full history; survivorship bias applies.',
    results,
  };
  fs.writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 1));
  const lines = [
    '# ZIV_WK_RETEST — proof run v2 (2026-12-27)', '',
    `Pre-registration: \`${PREREG}\`. Paper only. promotionAllowed=false.`, '',
    '| Test | n | Hit | Net $ | OOS net $ | Expectancy $ | PF | MaxDD $ | Placebo p | BH q | Bottom-line | gann_swing gate |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${r.total.trades} | ${r.total.hitRate} | ${r.total.netPnl} | ${r.oosNet} | ${r.total.expectancy} | ${r.total.profitFactor} | ${r.total.maxDrawdown} | ${r.placebo.p} | ${r.q} | ${r.bottomLine.pass ? 'PASS' : 'FAIL'} | ${r.gannSwing.pass ? 'PASS' : 'FAIL'} |`),
    '',
    'Registry status follows the registered family class gate (gann_swing). The bottom-line',
    'column is reported because Ziv\'s own stated expectancy model is ~40% hit rate at >=1:2 R:R;',
    'the tension is recorded, not resolved by picking the friendlier gate.',
  ];
  fs.writeFileSync(REPORT, lines.join('\n') + '\n');
  console.log(JSON.stringify(results.map((r) => ({ id: r.id, ...r.total, oosNet: r.oosNet, p: r.placebo.p, q: r.q, bottomLine: r.bottomLine.pass, gannSwing: r.gannSwing.pass })), null, 1));
}

run().catch((e) => { console.error('FAIL', e); process.exit(1); });
