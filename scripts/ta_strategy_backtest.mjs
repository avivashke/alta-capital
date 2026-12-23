// TA strategy backtest. Rules are pre-registered in reports/ta-strategy-preregistration-2026-12-23.md.
// Paper only. Reads raw_bars (read-only). Writes JSON evidence and a markdown report.
// Usage: node scripts/ta_strategy_backtest.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ema, atr, rsi, macd, bollinger, donchian, adx, supertrend } from '../src/indicators.js';
import { resolveCostModel, slippageCostFor, spreadCostFor, commissionFor } from '../src/fee_schedule.js';
import { makeRng } from '../src/gann_proof_engine.js';
import { benjaminiHochberg } from '../src/validation_stats.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_PATH = path.join(ROOT, 'data', 'alta.db');
const EVIDENCE = path.join(ROOT, 'reports', 'ta-strategy-backtest-2026-12-23.json');
const REPORT = path.join(ROOT, 'reports', 'ta-strategy-backtest-2026-12-23.md');
const PREREG = 'reports/ta-strategy-preregistration-2026-12-23.md';
const NOTIONAL = 10000;
const FOLDS = 4;
const PLACEBO_RUNS = 500;
const SEED = 20261223;
const COST = resolveCostModel({ venue: 'crypto' });

const db = new DatabaseSync(DB_PATH, { readOnly: true });

// Closed bars only: a bar is closed when ts + tf <= cut-off.
export function loadBars(symbol, tf, cutoffMs) {
  const tfMs = tf === '4h' ? 4 * 3600e3 : 24 * 3600e3;
  const rows = db.prepare(`SELECT ts, open o, high h, low l, close c FROM raw_bars
    WHERE symbol = ? AND tf = ? ORDER BY ts ASC`).all(symbol, tf);
  return { bars: rows.filter((r) => r.ts + tfMs <= cutoffMs), tfMs };
}

// Friction per fill: taker fee + slippage + half spread (crypto model in fee_schedule.js).
function fillCost(price, units) {
  return commissionFor(COST, { price, units, isTaker: true })
    + slippageCostFor(COST, { price, units, isTaker: true })
    + spreadCostFor(COST, { price, units }) / 2;
}
// Funding: fundingPer8hPct on open notional, per 8 h held.
function holdFunding(tfMs, barsHeld) {
  const hours = (barsHeld * tfMs) / 3600e3;
  return NOTIONAL * (Number(COST.fundingPer8hPct || 0) / 100) * (hours / 8);
}

// One closed trade. Entry at open of entryIdx; exit at exitPrice on exitIdx.
export function makeTrade(bars, tfMs, entryIdx, exitIdx, side, exitPrice) {
  const entry = bars[entryIdx].o;
  const units = NOTIONAL / entry;
  const gross = side * units * (exitPrice - entry);
  const barsHeld = Math.max(1, exitIdx - entryIdx);
  const cost = fillCost(entry, units) + fillCost(exitPrice, units) + holdFunding(tfMs, barsHeld);
  return { entryIdx, exitIdx, side, entry, exit: exitPrice, gross, cost, net: gross - cost, barsHeld };
}

// Rule contract: entryAt(i) -> side (1/-1/0); exitAt(i, pos) -> true to exit at open of i+1;
// stopAt(i, pos) -> stop price or null (intrabar, fill at min(open, stop)); regimeAt(i) -> bool.
export function simulate(bars, tfMs, rule) {
  const trades = [];
  let pos = null;
  const n = bars.length;
  for (let i = 0; i < n - 1; i++) {
    if (pos) {
      const stop = rule.stopAt ? rule.stopAt(i, pos) : null;
      if (stop != null && bars[i].l <= stop) {
        trades.push(makeTrade(bars, tfMs, pos.entryIdx, i, pos.side, Math.min(bars[i].o, stop)));
        pos = null;
      } else if (rule.exitAt(i, pos)) {
        trades.push(makeTrade(bars, tfMs, pos.entryIdx, i + 1, pos.side, bars[i + 1].o));
        const flip = rule.reverse ? rule.reverse(i) : 0;
        pos = flip ? { entryIdx: i + 1, side: flip, atr: null } : null;
      }
    }
    if (!pos) {
      const side = rule.entryAt(i);
      if (side) pos = { entryIdx: i + 1, side, atr: rule.atrAt ? rule.atrAt(i) : null };
    }
  }
  if (pos) trades.push(makeTrade(bars, tfMs, pos.entryIdx, n - 1, pos.side, bars[n - 1].c));
  return trades;
}

export const CANDIDATES = [
  { id: 'C1', name: 'EMA20/50 cross, EMA200 filter', tfs: ['4h', '1d'] },
  { id: 'C2', name: 'Donchian 20/10 + ATR14 2x stop', tfs: ['1d', '4h'] },
  { id: 'C3', name: 'RSI14<30 entry, >55 exit, price>EMA200', tfs: ['4h'] },
  { id: 'C4', name: 'Supertrend 10/3.0 flips', tfs: ['4h'] },
  { id: 'C5', name: 'MACD 12/26/9 hist sign flip, EMA200', tfs: ['1d'] },
  { id: 'C6', name: 'Bollinger 20/2 mean reversion, ADX<20', tfs: ['4h'] },
];

export function buildRule(id, bars) {
  const close = bars.map((b) => b.c);
  const e200 = ema(close, 200);
  const cross = (x, y, i) => x[i] != null && y[i] != null && x[i - 1] != null && y[i - 1] != null;
  if (id === 'C1') {
    const e20 = ema(close, 20), e50 = ema(close, 50);
    return {
      regimeAt: (i) => e200[i] != null && close[i] > e200[i],
      entryAt: (i) => (cross(e20, e50, i) && e20[i - 1] <= e50[i - 1] && e20[i] > e50[i]
        && e200[i] != null && close[i] > e200[i] ? 1 : 0),
      exitAt: (i) => cross(e20, e50, i) && e20[i - 1] >= e50[i - 1] && e20[i] < e50[i],
    };
  }
  if (id === 'C2') {
    const hi = donchian(bars, 20).upper;
    const lo = donchian(bars, 10).lower;
    const a = atr(bars, 14);
    return {
      regimeAt: () => true,
      entryAt: (i) => (hi[i] != null && a[i] != null && close[i] > hi[i] ? 1 : 0),
      atrAt: (i) => a[i],
      stopAt: (i, pos) => (pos.atr != null ? bars[pos.entryIdx].o - 2 * pos.atr : null),
      exitAt: (i) => lo[i] != null && close[i] < lo[i],
    };
  }
  if (id === 'C3') {
    const r = rsi(close, 14);
    return {
      regimeAt: (i) => e200[i] != null && close[i] > e200[i],
      entryAt: (i) => (r[i] != null && e200[i] != null && r[i] < 30 && close[i] > e200[i] ? 1 : 0),
      exitAt: (i) => r[i] != null && r[i] > 55,
    };
  }
  if (id === 'C4') {
    const st = supertrend(bars, 10, 3.0).dir;
    const flip = (i) => (i > 0 && st[i] !== st[i - 1] && st[i] !== 0 ? st[i] : 0);
    return {
      regimeAt: () => true,
      entryAt: (i) => flip(i),
      exitAt: (i) => flip(i) !== 0,
      reverse: (i) => flip(i),
    };
  }
  if (id === 'C5') {
    const h = macd(close, 12, 26, 9).hist;
    return {
      regimeAt: (i) => e200[i] != null && close[i] > e200[i],
      entryAt: (i) => (i > 0 && h[i] != null && h[i - 1] != null && h[i - 1] <= 0 && h[i] > 0
        && e200[i] != null && close[i] > e200[i] ? 1 : 0),
      exitAt: (i) => i > 0 && h[i] != null && h[i - 1] != null && h[i - 1] >= 0 && h[i] < 0,
    };
  }
  if (id === 'C6') {
    const bb = bollinger(close, 20, 2);
    const adxv = adx(bars, 14);
    return {
      regimeAt: (i) => adxv[i] != null && adxv[i] < 20,
      entryAt: (i) => (bb.lower[i] != null && adxv[i] != null && adxv[i] < 20 && close[i] <= bb.lower[i] ? 1 : 0),
      exitAt: (i) => bb.mid[i] != null && close[i] >= bb.mid[i],
    };
  }
  throw new Error(`unknown candidate ${id}`);
}

export function summarize(trades) {
  const net = trades.reduce((s, t) => s + t.net, 0);
  const wins = trades.filter((t) => t.net > 0).length;
  let eq = 0, peak = 0, mdd = 0;
  for (const t of trades) { eq += t.net; peak = Math.max(peak, eq); mdd = Math.max(mdd, peak - eq); }
  const gp = trades.filter((t) => t.net > 0).reduce((s, t) => s + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net < 0).reduce((s, t) => s + t.net, 0));
  return {
    trades: trades.length, netPnl: +net.toFixed(2),
    hitRate: trades.length ? +(wins / trades.length).toFixed(3) : null,
    maxDrawdown: +mdd.toFixed(2), profitFactor: gl > 0 ? +(gp / gl).toFixed(3) : null,
  };
}

// Four equal, consecutive folds. No parameter is fitted, so every fold is out-of-sample.
function foldsOf(trades, n) {
  const fb = Math.ceil(n / FOLDS);
  return Array.from({ length: FOLDS }, (_, f) => trades.filter((t) => Math.floor(t.entryIdx / fb) === f));
}

// Placebo: same trade count, side and hold length; each random entry bar is drawn from bars where
// the candidate's regime filter holds (all bars for C2 and C4, which have no regime filter).
function placeboNets(bars, tfMs, trades, rule, rng) {
  const n = bars.length;
  const eligible = [];
  for (let i = 0; i < n - 1; i++) if (rule.regimeAt(i)) eligible.push(i + 1);
  const nets = [];
  for (let r = 0; r < PLACEBO_RUNS; r++) {
    let total = 0;
    for (const t of trades) {
      const hold = Math.max(1, t.barsHeld);
      const pool = eligible.length ? eligible : Array.from({ length: n - 1 }, (_, k) => k + 1);
      const start = pool[Math.floor(rng() * pool.length)];
      const end = Math.min(n - 1, start + hold);
      total += makeTrade(bars, tfMs, start, end, t.side, bars[end].o).net;
    }
    nets.push(total);
  }
  return nets;
}

function run() {
  const cutoffMs = Date.now();
  const results = [];
  for (const cand of CANDIDATES) {
    for (const symbol of ['BTCUSDT', 'ETHUSDT']) {
      for (const tf of cand.tfs) {
        const { bars, tfMs } = loadBars(symbol, tf, cutoffMs);
        const rule = buildRule(cand.id, bars);
        const trades = simulate(bars, tfMs, rule);
        const folds = foldsOf(trades, bars.length).map((ft, f) => ({ fold: f + 1, ...summarize(ft) }));
        const total = summarize(trades);
        const rng = makeRng(SEED + results.length);
        const nets = placeboNets(bars, tfMs, trades, rule, rng);
        const ge = nets.filter((v) => v >= total.netPnl).length;
        const p = +((1 + ge) / (PLACEBO_RUNS + 1)).toFixed(5);
        results.push({
          id: `${cand.id}_${symbol.replace('USDT', '')}_${tf}`, candidate: cand.id, name: cand.name,
          symbol, tf,
          window: { from: new Date(bars[0].ts).toISOString(), to: new Date(bars[bars.length - 1].ts).toISOString(), bars: bars.length },
          cutoffUtc: new Date(cutoffMs).toISOString(), folds, total,
          placebo: { runs: PLACEBO_RUNS, meanNet: +(nets.reduce((s, v) => s + v, 0) / PLACEBO_RUNS).toFixed(2), p },
        });
      }
    }
  }
  const bh = benjaminiHochberg(results.map((r) => r.placebo.p), 0.05);
  results.forEach((r, i) => {
    r.q = bh.q[i];
    const fail = [];
    if (r.total.trades < 30) fail.push(`trades ${r.total.trades} < 30`);
    if (!(r.total.netPnl > 0)) fail.push('net P&L <= 0 after friction');
    if (!bh.pass[i]) fail.push(`q ${r.q.toFixed(4)} > 0.05`);
    r.verdict = fail.length ? 'FAIL' : 'PASS';
    r.failReasons = fail;
  });
  const evidence = {
    programme: 'TA strategy research', date: '2026-12-23', preregistration: PREREG,
    familySize: results.length, fdrAlpha: 0.05, placeboRuns: PLACEBO_RUNS, seed: SEED, folds: FOLDS,
    notionalUsd: NOTIONAL, cutoffUtc: new Date(cutoffMs).toISOString(),
    friction: { venue: 'crypto', takerFee: COST.takerFee, spreadBps: COST.spreadBps, takerSlippageBps: COST.takerSlippageBps, fundingPer8hPct: COST.fundingPer8hPct },
    results,
  };
  fs.writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
  writeReport(evidence);
  for (const r of results) console.log(`${r.id} trades=${r.total.trades} net=${r.total.netPnl} p=${r.placebo.p} q=${r.q.toFixed(4)} ${r.verdict}`);
}

function writeReport(ev) {
  const L = [];
  L.push('# TA strategy backtest — 2026-12-23', '');
  L.push(`Pre-registration: \`${PREREG}\` (written before these tests). Paper only. No live change.`, '');
  L.push(`Data: \`raw_bars\` in \`data/alta.db\` (read-only). Cut-off (closed bars only): ${ev.cutoffUtc}.`, '');
  L.push(`Friction: crypto model. Taker fee ${COST.takerFee * 100}% per fill, slippage ${COST.takerSlippageBps} bps, spread ${COST.spreadBps} bps (half per fill), funding ${COST.fundingPer8hPct}% per 8 h. Notional $${NOTIONAL} per trade.`, '');
  L.push(`Family: ${ev.familySize} tests, one Benjamini–Hochberg correction at α=${ev.fdrAlpha}. Placebo: ${PLACEBO_RUNS} seeded runs (seed ${SEED}), one-sided p. Folds: ${FOLDS} equal consecutive folds (no fitting, all out-of-sample).`, '');
  L.push('## Verdicts', '');
  L.push('| Test | Window (UTC) | Bars | Trades | Net P&L $ | Hit rate | Max DD $ | Placebo mean $ | p | q | Verdict |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of ev.results) {
    L.push(`| ${r.id} ${r.name} | ${r.window.from.slice(0, 10)} → ${r.window.to.slice(0, 10)} | ${r.window.bars} | ${r.total.trades} | ${r.total.netPnl} | ${r.total.hitRate ?? '—'} | ${r.total.maxDrawdown} | ${r.placebo.meanNet} | ${r.placebo.p} | ${r.q.toFixed(4)} | **${r.verdict}** |`);
  }
  L.push('', '## Per-fold net P&L ($)', '');
  L.push('| Test | F1 | F2 | F3 | F4 | Total |');
  L.push('|---|---|---|---|---|---|');
  for (const r of ev.results) L.push(`| ${r.id} | ${r.folds.map((f) => `${f.netPnl} (${f.trades})`).join(' | ')} | ${r.total.netPnl} |`);
  L.push('', '## Fail reasons', '');
  for (const r of ev.results) L.push(`- ${r.id}: ${r.failReasons.length ? r.failReasons.join('; ') : 'none (PASS)'}`);
  L.push('', 'Evidence: `reports/ta-strategy-backtest-2026-12-23.json`.', '');
  fs.writeFileSync(REPORT, L.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
