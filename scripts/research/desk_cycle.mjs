// Completes the 1d desk cycle that the browser throttled away, with the same inputs
// the app uses (ETHUSDT 1d, 12,000 bars, swing budget 30/14, regime-aware challengers)
// and writes the result to a file so the applied 1d configuration is the product of a
// finished run rather than an interrupted one.
//
// Usage: node scripts/research/desk_cycle.mjs [--symbol=ETHUSDT] [--strategy=supertrend_adx]

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(new URL('../../', import.meta.url).pathname);
const OUT = '/tmp/alta-validation';
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};

const SYMBOL = arg('symbol', 'ETHUSDT');
const START_STRATEGY = arg('strategy', 'supertrend_adx');
const BARS = 12000;

function mulberry32(seed) {
  return function rng() {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function fetchKlines(symbol, interval, bars) {
  const out = [];
  let end = Date.now();
  while (out.length < bars) {
    const batch = Math.min(1000, bars - out.length);
    const res = await fetch(`https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${batch}&endTime=${end}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    if (!rows.length) break;
    out.unshift(...rows.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    end = +rows[0][0] - 1;
    if (rows.length < batch) break;
  }
  return out;
}

async function main() {
  const { STRATEGIES } = await import(path.join(ROOT, 'src/strategies.js'));
  const { optimize, detectMarketRegime } = await import(path.join(ROOT, 'src/optimizer.js'));
  const { runBacktest, passesGates } = await import(path.join(ROOT, 'src/backtest.js'));
  Math.random = mulberry32(20261130);

  const candles = await fetchKlines(SYMBOL, '1d', BARS);
  console.log(`bars ${candles.length} ${SYMBOL} 1d (${new Date(candles[0].t).toISOString().slice(0, 10)} → ${new Date(candles.at(-1).t).toISOString().slice(0, 10)})`);
  const regime = detectMarketRegime(candles);
  console.log(`regime ${regime.label} · ER ${regime.er} · vol×${regime.volRatio}`);

  const t0 = Date.now();
  let winner = (await optimize({ candles, strategyId: START_STRATEGY, cfg: {}, regime, rounds: 30, climb: 14 })).best;
  console.log(`main ${START_STRATEGY}: score ${winner?.score?.toFixed(2)} · IS ${winner?.evaluation.is.returnPct}% · isVal ${winner?.evaluation.isVal.returnPct}% · OOS ${winner?.evaluation.oos.returnPct}% (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

  const challengers = (regime.recommendedFamilies || [])
    .filter((id, i, arr) => STRATEGIES[id] && id !== START_STRATEGY && arr.indexOf(id) === i)
    .slice(0, 3);
  const tried = [];
  for (const challengerId of challengers) {
    const res = await optimize({ candles, strategyId: challengerId, cfg: {}, regime, rounds: 18, climb: 8 });
    const cb = res.best;
    tried.push({ strategyId: challengerId, score: cb?.score, isVal: cb?.evaluation.isVal.returnPct, oos: cb?.evaluation.oos.returnPct, params: cb?.params, evaluation: cb?.evaluation });
    if (!cb || !winner) continue;
    const incWeak = (winner.evaluation?.full?.profitFactor ?? 0) < 1.15 || (winner.evaluation?.full?.returnPct ?? 0) <= 0;
    const chalPositive = (cb.evaluation?.oos?.returnPct ?? -999) > 0 && (cb.evaluation?.full?.returnPct ?? -999) > 0;
    const beatsInc = cb.score > winner.score + 0.8 && (
      (cb.evaluation?.oos?.returnPct ?? -999) > (winner.evaluation?.oos?.returnPct ?? -999) + 0.3
      || (incWeak && chalPositive)
    );
    console.log(`challenger ${challengerId}: score ${cb.score.toFixed(2)} · isVal ${cb.evaluation.isVal.returnPct}% · OOS ${cb.evaluation.oos.returnPct}% → ${beatsInc ? 'WINS' : 'kept incumbent'}`);
    if (beatsInc) winner = cb;
  }

  const settings = { minTrades: 6, minProfitFactor: 1.1, maxDrawdown: 35 };
  const gates = passesGates(winner.evaluation.full, settings);
  const oosGates = passesGates({ ...winner.evaluation.oos, maxDrawdownPct: winner.evaluation.oos.maxDrawdownPct }, settings);
  const result = {
    at: new Date().toISOString(),
    symbol: SYMBOL,
    tf: '1d',
    bars: candles.length,
    from: new Date(candles[0].t).toISOString().slice(0, 10),
    to: new Date(candles.at(-1).t).toISOString().slice(0, 10),
    regime: { label: regime.label, er: regime.er, volRatio: regime.volRatio },
    startStrategy: START_STRATEGY,
    winnerStrategy: winner.strategyId,
    params: winner.params,
    score: +winner.score.toFixed(2),
    is: winner.evaluation.is,
    isVal: winner.evaluation.isVal,
    oos: winner.evaluation.oos,
    full: winner.evaluation.full,
    gates,
    oosGates,
    challengers: tried.map((t) => ({ strategyId: t.strategyId, score: t.score && +t.score.toFixed(2), isVal: t.isVal, oos: t.oos })),
    elapsedSec: +((Date.now() - t0) / 1000).toFixed(0),
  };
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(path.join(OUT, `desk-cycle-${SYMBOL}-1d.json`), JSON.stringify(result, null, 1));

  const r = (v) => (v == null ? 'n/a' : Math.round(v * 10) / 10);
  console.log(`\nWINNER ${winner.strategyId} on ${SYMBOL} 1d`);
  console.log(`IS ${r(winner.evaluation.is.returnPct)}% · isVal ${r(winner.evaluation.isVal.returnPct)}% · OOS ${r(winner.evaluation.oos.returnPct)}% (${winner.evaluation.oos.trades} trades) · full ${r(winner.evaluation.full.returnPct)}% PF ${r(winner.evaluation.full.profitFactor)} DD ${r(winner.evaluation.full.maxDrawdownPct)}%`);
  console.log(`gates full: ${gates.ok ? 'PASS' : `FAIL (${gates.reasons.join(' · ')})`} · gates OOS: ${oosGates.ok ? 'PASS' : `FAIL (${oosGates.reasons.join(' · ')})`}`);
  console.log(`wrote ${OUT}/desk-cycle-${SYMBOL}-1d.json · ${result.elapsedSec}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
