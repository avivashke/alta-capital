// ONE-SHOT VALIDATION. The spec below was fixed BEFORE any result was seen.
//
// Research set (already used, must never judge again): BTC ETH SOL BNB XRP DOGE LINK AVAX
//   on 15m/1h/4h/1d, recent windows.
//
// Validation set:
//   · 10 symbols that never appeared in the research set
//   · 4h in two windows: recent, and an older window ending 2024-07-01
//     (time-disjoint from the research 4h window, which starts ~2024-08)
//   · 1d full history (symbol-disjoint only; 1d research already covered most of history)
//
// Costs, engine, filters and the selection rule are the production ones. Nothing here
// may be re-tuned after the run: the numbers are read once and reported as they are.
//
// Usage: node scripts/research/validate.mjs [--tag=setA]

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(new URL('../../', import.meta.url).pathname);
const OUT_DIR = '/tmp/alta-validation';

// ---- fixed specs (do not edit after a run) --------------------------------
// setA was opened once, judged, and is never reused for selection.
// setB is a later, fully independent validation slice (different symbols).
const COMMON_SETS = [
  { label: '4h-recent', tf: '4h', interval: '4h', bars: 4000, endTime: null },
  { label: '4h-older', tf: '4h', interval: '4h', bars: 4000, endTime: Date.parse('2024-07-01T00:00:00Z') },
  { label: '1d-full', tf: '1d', interval: '1d', bars: 2500, endTime: null },
];

export const SPECS = Object.freeze({
  setA: Object.freeze({
    symbols: ['ADAUSDT', 'TRXUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT', 'ATOMUSDT', 'NEARUSDT', 'FILUSDT', 'APTUSDT', 'ARBUSDT'],
    sets: COMMON_SETS,
    rounds: 30,
    climb: 14,
    seed: 20261130,
  }),
  setB: Object.freeze({
    symbols: ['XLMUSDT', 'ETCUSDT', 'ALGOUSDT', 'VETUSDT', 'HBARUSDT', 'ICPUSDT', 'SANDUSDT', 'MANAUSDT', 'AXSUSDT', 'GRTUSDT'],
    sets: COMMON_SETS,
    rounds: 30,
    climb: 14,
    seed: 20261215,
  }),
});

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const SPEC_NAME = arg('spec', 'setA');
const SPEC = SPECS[SPEC_NAME];
if (!SPEC) throw new Error(`unknown spec ${SPEC_NAME}`);
const TAG = arg('tag', SPEC_NAME);

function mulberry32(seed) {
  return function rng() {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function fetchKlines(symbol, interval, bars, endTime) {
  const out = [];
  let end = endTime || Date.now();
  while (out.length < bars) {
    const batch = Math.min(1000, bars - out.length);
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${batch}&endTime=${end}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${symbol} ${interval}: HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    end = +rows[0][0] - 1;
    if (rows.length < batch) break;
  }
  return out;
}

async function ensure(symbol, set) {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, `${symbol}-${set.label}.json`);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const data = JSON.parse(raw);
    if (data.length >= 250) return data;
  } catch { /* fetch below */ }
  const candles = await fetchKlines(symbol, set.interval, set.bars, set.endTime);
  await fs.writeFile(file, JSON.stringify(candles));
  console.log(`fetched ${symbol} ${set.label}: ${candles.length} bars`);
  return candles;
}

const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0);
const median = (l) => {
  const s = [...l].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

async function main() {
  const { STRATEGY_IDS } = await import(path.join(ROOT, 'src/strategies.js'));
  const { optimize } = await import(path.join(ROOT, 'src/optimizer.js'));
  const { evaluate, runBacktest } = await import(path.join(ROOT, 'src/backtest.js'));

  Math.random = mulberry32(SPEC.seed);
  await fs.mkdir(OUT_DIR, { recursive: true });

  const rows = [];
  const perSet = {};

  for (const set of SPEC.sets) {
    for (const symbol of SPEC.symbols) {
      const candles = await ensure(symbol, set);
      if (candles.length < 400) { console.log(`skip ${symbol} ${set.label}: ${candles.length} bars`); continue; }
      const split = Math.floor(candles.length * 0.7);

      let winner = null;
      for (const strategyId of STRATEGY_IDS) {
        const res = await optimize({
          candles,
          strategyId,
          cfg: {},
          rounds: SPEC.rounds,
          climb: SPEC.climb,
        });
        if (res?.best && (!winner || res.best.score > winner.score)) winner = res.best;
      }
      if (!winner) { console.log(`no winner ${symbol} ${set.label}`); continue; }

      const oos = runBacktest(candles, winner.strategyId, winner.params, { startIdx: split });
      const oosTrades = oos.trades || [];
      const wins = oosTrades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
      const losses = Math.abs(oosTrades.filter((t) => t.pnl <= 0).reduce((a, t) => a + t.pnl, 0));
      const ev = evaluate(candles, winner.strategyId, winner.params);

      const row = {
        set: set.label, tf: set.tf, symbol,
        strategy: winner.strategyId,
        params: winner.params,
        score: +winner.score.toFixed(2),
        oosReturn: +(ev.oos.returnPct || 0).toFixed(2),
        oosTrades: oosTrades.length,
        oosDd: +(ev.oos.maxDrawdownPct || 0).toFixed(2),
        oosPf: losses > 0 ? +(wins / losses).toFixed(2) : (wins > 0 ? 99 : 0),
        oosWinRate: oosTrades.length ? +(100 * oosTrades.filter((t) => t.pnl > 0).length / oosTrades.length).toFixed(1) : 0,
        isReturn: +(ev.is.returnPct || 0).toFixed(2),
        isValReturn: +(ev.isVal.returnPct || 0).toFixed(2),
        winPnl: +wins.toFixed(2),
        lossPnl: +losses.toFixed(2),
      };
      rows.push(row);
      console.log(`${set.label} ${symbol.padEnd(9)} ${winner.strategyId.padEnd(22)} OOS ${String(row.oosReturn).padStart(7)}% trades ${String(row.oosTrades).padStart(3)} pf ${row.oosPf}`);
    }
  }

  for (const tf of ['4h', '1d']) {
    const set = rows.filter((r) => r.tf === tf);
    if (!set.length) continue;
    const wins = set.reduce((a, r) => a + r.winPnl, 0);
    const losses = set.reduce((a, r) => a + r.lossPnl, 0);
    perSet[tf] = {
      datasets: set.length,
      trades: set.reduce((a, r) => a + r.oosTrades, 0),
      meanReturn: +mean(set.map((r) => r.oosReturn)).toFixed(2),
      medianReturn: +median(set.map((r) => r.oosReturn)).toFixed(2),
      meanDd: +mean(set.map((r) => r.oosDd)).toFixed(2),
      positiveShare: +(100 * set.filter((r) => r.oosReturn > 0).length / set.length).toFixed(0),
      aggregatePf: losses > 0 ? +(wins / losses).toFixed(2) : 99,
      meanTrades: +mean(set.map((r) => r.oosTrades)).toFixed(1),
      meanWinRate: +mean(set.map((r) => r.oosWinRate)).toFixed(1),
    };
  }

  console.log('\n=== VALIDATION (one shot, production config) ===');
  for (const [tf, s] of Object.entries(perSet)) {
    console.log(`${tf}: n=${s.datasets} trades=${s.trades} mean ${s.meanReturn}% median ${s.medianReturn}% DD ${s.meanDd}% pos ${s.positiveShare}% aggPF ${s.aggregatePf} WR ${s.meanWinRate}%`);
  }
  const all = rows;
  const wins = all.reduce((a, r) => a + r.winPnl, 0);
  const losses = all.reduce((a, r) => a + r.lossPnl, 0);
  console.log(`all: n=${all.length} trades=${all.reduce((a, r) => a + r.oosTrades, 0)} mean ${mean(all.map((r) => r.oosReturn)).toFixed(2)}% aggPF ${(losses ? wins / losses : 99).toFixed(2)}`);

  await fs.writeFile(path.join(OUT_DIR, `validation-${TAG}.json`), JSON.stringify({ specName: SPEC_NAME, spec: SPEC, perSet, rows }, null, 1));
  console.log(`wrote ${OUT_DIR}/validation-${TAG}.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
