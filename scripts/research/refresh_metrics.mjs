// Refreshes every stored desk metric from ONE computation, on the deepest real
// history of the desk's own asset and timeframe.
//
// Stored metrics used to drift from the current engine/data (desk_1d showed 226
// trades while a fresh backtest produced 101). Here `desk.metrics` is literally
// `deepProof.full` — the exact backtest the promotion gate judged — and
// `oosMetrics`/`isMetrics`/`equity` come from the same candles, cfg and params in
// the same run. A fresh audit therefore reproduces the stored trade count.
//
// Usage:
//   node scripts/research/refresh_metrics.mjs                      # data/state.json
//   node scripts/research/refresh_metrics.mjs --state data/db.json
//   node scripts/research/refresh_metrics.mjs --only desk_1w --dry

import fs from 'node:fs';
import path from 'node:path';
import { getCandles } from '../../src/market.js';
import { evaluate } from '../../src/backtest.js';
import { deepProof, foldsForHistory } from '../../src/stats.js';
import { optimize, repairParams, sampleParams } from '../../src/optimizer.js';
import { BACKTEST_HISTORY, BARS_PER_YEAR, DESKS } from '../../src/config.js';
import { STRATEGIES } from '../../src/strategies.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
    return acc;
  }, [])
);

const file = String(args.state || 'data/state.json');
const root = JSON.parse(fs.readFileSync(file, 'utf8'));
const state = root.state || root;
const wrapsState = !!root.state;
const settings = state.settings || {};

/** The exact cfg the app's cycle uses (capital = the desk's allocation). */
function cfgFor(desk) {
  const capital = Math.max(500, Number(settings.capital || 100000) * (desk.weight || 1 / DESKS.length));
  return {
    capital,
    riskPerTrade: settings.riskPerTrade ?? 0.015,
    feeRate: settings.feeRate ?? 0.0004,
    makerFee: settings.makerFee ?? 0.00025,
    takerFee: settings.takerFee ?? 0.0004,
    spread: settings.spread ?? 0.001,
    impactFactor: settings.impactFactor ?? 1,
    exchangeFee: settings.exchangeFee ?? 0,
    barsPerYear: BARS_PER_YEAR[desk.tf] || 8760,
  };
}

function downsample(values, target = 240) {
  if (!Array.isArray(values) || values.length <= target) return values || [];
  const step = Math.ceil(values.length / target);
  const out = [];
  for (let i = 0; i < values.length; i += step) out.push(values[i]);
  if (out[out.length - 1] !== values[values.length - 1]) out.push(values[values.length - 1]);
  return out;
}

const desks = (state.desks || []).filter((d) => !args.only || d.id === args.only);
const rows = [];

for (const desk of desks) {
  const tf = desk.tf || '4h';
  const limit = BACKTEST_HISTORY[tf] || 700;
  const candles = await getCandles(desk.symbol, tf, { limit, force: true });
  if (!candles || candles.length < 80) {
    rows.push({ id: desk.id, error: 'no candles' });
    continue;
  }
  const cfg = cfgFor(desk);
  const strategyId = STRATEGIES[desk.strategyId] ? desk.strategyId : 'structure_pullback';

  let params = desk.params && Object.keys(desk.params).length ? desk.params : null;
  let paramsSource = 'desk';
  if (!params) {
    paramsSource = 'optimized';
    try {
      const res = await optimize({ candles, strategyId, cfg, rounds: 26, climb: 12 });
      params = res.best?.params || repairParams(strategyId, sampleParams(strategyId));
    } catch {
      params = repairParams(strategyId, sampleParams(strategyId));
      paramsSource = 'sampled';
    }
  }

  const ev = evaluate(candles, strategyId, params, cfg);
  const proof = deepProof({
    candles,
    strategyId,
    params,
    cfg,
    tf,
    symbol: desk.symbol,
    folds: foldsForHistory(candles.length),
    mcIterations: 2000,
  });

  const lastBarT = candles[candles.length - 1]?.t || 0;
  const from = candles[0].t;
  const to = lastBarT;
  const before = desk.metrics?.trades ?? null;

  desk.strategyId = strategyId;
  desk.params = { ...params };
  desk.metrics = proof.full;            // exactly what the gate judged
  desk.oosMetrics = ev.oos;
  desk.isMetrics = ev.is;
  desk.equity = downsample(ev.curve.map((p) => p.v));
  desk.deepProof = { ...proof, key: `${strategyId}|${JSON.stringify(params)}|${candles.length}|${lastBarT}` };
  desk.dataWindow = {
    bars: candles.length,
    from,
    to,
    years: +((to - from) / (365.25 * 86400 * 1000)).toFixed(1),
    provider: candles.__provider || null,
    synthetic: !!candles.__synthetic,
    requested: limit,
    adequate: candles.length >= proof.requiredBars,
  };
  desk.metricsStamp = {
    at: Date.now(),
    bars: candles.length,
    lastBarT,
    strategyId,
    paramsSource,
    trades: proof.full.trades,
    proofPass: proof.pass,
    source: 'deepProof',
  };
  desk.lastCandles = candles.length;

  // A desk without valid evidence may not stay live or in dry-run.
  if (!proof.pass && (desk.status === 'live' || desk.status === 'dry-run')) {
    desk.status = 'optimizing';
    desk.dryRunCycles = 0;
    desk.dryRunLastBarT = 0;
    desk.openTrade = null;
  }

  rows.push({
    id: desk.id, symbol: desk.symbol, tf, provider: candles.__provider, bars: candles.length,
    years: desk.dataWindow.years, trades: proof.full.trades, before, folds: `${proof.positiveFolds}/${proof.foldsRun}`,
    mc: proof.monteCarlo?.probProfit ?? null, pass: proof.pass, status: desk.status, paramsSource, reasons: proof.reasons,
  });
}

console.log('\n=== Metrics refresh (one computation per desk) ===\n');
for (const r of rows) {
  if (r.error) { console.log(`${r.id}: ${r.error}`); continue; }
  console.log([
    String(r.id).padEnd(50),
    `${r.symbol} ${r.tf}`.padEnd(11),
    `${r.bars} bars`,
    `${r.years}y`,
    `${r.provider}`,
    `trades ${r.before ?? '-'}→${r.trades}`,
    `folds ${r.folds}`,
    r.mc == null ? '-' : `MC ${Math.round(r.mc * 100)}%`,
    r.pass ? 'PASS' : `VETO (${(r.reasons || [])[0] || '-'})`,
    r.status,
    r.paramsSource,
  ].join(' · '));
}

if (!args.dry) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(path.dirname(file), 'backups', `${path.basename(file, '.json')}.pre-metrics-${stamp}.json`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(file, backup);
  fs.writeFileSync(file, JSON.stringify(wrapsState ? { ...root, state } : state, null, 2));
  console.log(`\nwrote ${file}\nbackup ${backup}`);
} else {
  console.log('\n(dry run — nothing written)');
}
