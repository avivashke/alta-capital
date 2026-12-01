// Deep profitability audit for EVERY desk in the system.
//
// For each desk in data/state.json it loads the deepest available real history
// (BACKTEST_HISTORY for that timeframe, deepest provider wins), proves the desk's
// own strategy/parameters with the same deepProof gate the app uses, and prints a
// measured evidence table: provider, window, bars, years, trades, positive
// walk-forward folds, Monte Carlo probability and the exact pass/veto reason.
//
// Usage:
//   node scripts/research/proof_audit.mjs                 # full table
//   node scripts/research/proof_audit.mjs --only desk_1d  # one desk
//   node scripts/research/proof_audit.mjs --json data/research/proof-audit.json

import fs from 'node:fs';
import path from 'node:path';
import { getCandles } from '../../src/market.js';
import { deepProof, foldsForHistory } from '../../src/stats.js';
import { optimize, repairParams, sampleParams } from '../../src/optimizer.js';
import { BACKTEST_HISTORY, BARS_PER_YEAR, proofMinBarsFor } from '../../src/config.js';
import { STRATEGIES } from '../../src/strategies.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
    return acc;
  }, [])
);

// --state accepts either a raw state file (data/state.json) or the cloud DB
// mirror (data/db.json, which wraps the state under `state`).
const statePath = String(args.state || 'data/state.json');
const stateRoot = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const state = stateRoot.state || stateRoot;
const desks = (state.desks || []).filter((d) => !args.only || d.id === args.only);
const fmt = (t) => (t ? new Date(t).toISOString().slice(0, 10) : '—');

const rows = [];
for (const desk of desks) {
  const tf = desk.tf || '4h';
  const limit = BACKTEST_HISTORY[tf] || 700;
  const t0 = Date.now();
  let candles = [];
  let error = null;
  try {
    candles = await getCandles(desk.symbol, tf, { limit, force: true });
  } catch (err) {
    error = err.message;
  }
  if (!candles.length || candles.length < 80) {
    rows.push({
      id: desk.id, symbol: desk.symbol, tf, status: desk.status,
      strategyId: desk.strategyId, provider: null, bars: 0, from: null, to: null, years: 0,
      trades: 0, folds: 0, positiveFolds: 0, mcProb: null, pass: false,
      reasons: [error || 'לא התקבלו נרות מהספק'], paramsSource: 'none', ms: Date.now() - t0,
    });
    continue;
  }

  // Mirror the app's cfgFor(desk) so the audit reproduces the stored metrics
  // exactly (same capital allocation, fees, spread and bars-per-year).
  const settings = state.settings || {};
  const cfg = {
    capital: Math.max(500, Number(settings.capital || 100000) * (desk.weight || 1 / 10)),
    barsPerYear: BARS_PER_YEAR[tf] || 2190,
    riskPerTrade: settings.riskPerTrade ?? 0.015,
    feeRate: settings.feeRate ?? 0.0004,
    makerFee: settings.makerFee ?? 0.00025,
    takerFee: settings.takerFee ?? 0.0004,
    spread: settings.spread ?? 0.001,
    impactFactor: settings.impactFactor ?? 1,
    exchangeFee: settings.exchangeFee ?? 0,
  };

  // Prefer the parameters the bot actually trades. Desks without a frozen parameter
  // set get the same modest search a research cycle would run, so the verdict is
  // about the desk, not about a random parameter draw.
  let params = desk.params && Object.keys(desk.params).length ? desk.params : null;
  let paramsSource = 'desk';
  if (!params) {
    paramsSource = 'optimized';
    const strategyId = STRATEGIES[desk.strategyId] ? desk.strategyId : 'structure_pullback';
    try {
      const res = await optimize({
        candles, strategyId, cfg, rounds: 20, climb: 10,
      });
      params = res.best?.params || repairParams(strategyId, sampleParams(strategyId));
    } catch {
      params = repairParams(desk.strategyId || 'structure_pullback', sampleParams(desk.strategyId || 'structure_pullback'));
      paramsSource = 'sampled';
    }
  }

  const strategyId = STRATEGIES[desk.strategyId] ? desk.strategyId : 'structure_pullback';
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

  const shortHistory = (proof.reasons || []).some((r) => r.includes('היסטוריה קצרה'));
  rows.push({
    id: desk.id,
    symbol: desk.symbol,
    tf,
    status: desk.status,
    strategyId,
    provider: candles.__provider || null,
    requestedBars: limit,
    minBars: proofMinBarsFor(desk.symbol, tf),
    bars: proof.bars,
    from: proof.from,
    to: proof.to,
    years: proof.years,
    trades: proof.full.trades,
    profitFactor: proof.full.profitFactor,
    returnPct: proof.full.returnPct,
    folds: proof.foldsRun,
    positiveFolds: proof.positiveFolds,
    consistency: proof.consistency,
    avgTradesPerFold: proof.avgTradesPerFold,
    worstFold: proof.worstReturn,
    mcProb: proof.monteCarlo?.probProfit ?? null,
    pass: proof.pass,
    reasons: proof.reasons,
    shortHistory,
    paramsSource,
    ms: Date.now() - t0,
  });
}

const label = (r) => (r.pass ? 'PASS' : 'VETO');
console.log('\n=== Deep proof audit — every desk on real market history ===\n');
console.log(
  ['desk', 'sym', 'tf', 'status', 'provider', 'bars', 'window', 'yrs', 'trades', 'folds', 'MC', 'verdict'].join(' | ')
);
console.log('-'.repeat(140));
for (const r of rows) {
  console.log([
    r.id,
    r.symbol,
    r.tf,
    r.status,
    r.provider || '—',
    r.bars,
    r.bars ? `${fmt(r.from)}→${fmt(r.to)}` : '—',
    r.years,
    r.trades,
    `${r.positiveFolds}/${r.folds}`,
    r.mcProb == null ? '—' : `${Math.round(r.mcProb * 100)}%`,
    `${label(r)}${r.pass ? '' : ` (${(r.reasons || [])[0] || '—'})`}`,
  ].join(' | '));
}

const passed = rows.filter((r) => r.pass).length;
const short = rows.filter((r) => r.shortHistory);
console.log(`\nsummary: ${passed}/${rows.length} pass · ${rows.length - passed} veto · ${short.length} short-history veto`);
if (short.length) {
  console.log('short-history desks (data-chain fixable):', short.map((r) => `${r.id} (${r.bars}/${r.minBars})`).join(', '));
}

if (args.json) {
  const out = String(args.json);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ at: Date.now(), rows, summary: { total: rows.length, passed, shortHistory: short.length } }, null, 2));
  console.log(`wrote ${out}`);
}
