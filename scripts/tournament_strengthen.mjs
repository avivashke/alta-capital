// Strengthen the best out-of-sample candidate and the weakest link.
//
// Pre-declared rules (written before the runs):
//   - Only general, research-backed changes: volatility-target position sizing
//     (Moreira & Muir 2017; mixed out-of-sample evidence in later work) and a
//     cost-aware entry gate (skip entries whose estimated round-trip cost is
//     more than 10% of 1R).
//   - Keep a change only when pooled OOS net P&L and Sharpe improve, worst
//     drawdown does not rise by more than 1.0 percentage point, and trade count
//     does not fall below 70% of baseline. Otherwise reject and say so.
//   - Parameter plateau: perturb each numeric parameter by +/-10% (integer
//     parameters by +/-1 step) around the declared defaults and report the
//     share of variants that stay OOS-positive, plus CSCV PBO across variants.
//
// Usage: node --no-warnings scripts/tournament_strengthen.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runBacktest } from '../src/backtest.js';
import { STRATEGIES, defaultsFor } from '../src/strategies.js';
import { splitFrozenHoldout } from '../src/holdout.js';
import { repairParams } from '../src/optimizer.js';
import { sharpeStats, probabilityOfBacktestOverfitting } from '../src/validation_stats.js';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'AVAXUSDT'];
const TF = '1d';
const WINDOW_FROM = Date.UTC(2020, 9, 1);
const WINDOW_TO = Date.UTC(2026, 11, 21);
const CAPITAL = 25000;
const RISK = 0.015;
const OOS_PCT = 0.30;
const GAP_BARS = 20;
const BARS_PER_YEAR = 365;

const tour = JSON.parse(fs.readFileSync('reports/strategy-tournament-2026-12-21.json', 'utf8'));
const ranked = Object.entries(tour.byStrategy).sort((a, b) => b[1].oos.netPnlUsd - a[1].oos.netPnlUsd);
const bestId = ranked[0][0];
const secondId = ranked[1][0];
const weakestId = ranked
  .filter(([, a]) => a.oos.trades >= 30)
  .sort((a, b) => a[1].oos.netPnlUsd - b[1].oos.netPnlUsd)[0][0];

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const data = {};
for (const sym of SYMBOLS) {
  const rows = db.prepare('SELECT ts, open, high, low, close, volume FROM raw_bars WHERE symbol=? AND tf=? AND ts>=? AND ts<=? ORDER BY ts ASC')
    .all(sym, TF, WINDOW_FROM, WINDOW_TO);
  const candles = rows.map((r) => ({ t: r.ts, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume }));
  const split = splitFrozenHoldout(candles, { pct: OOS_PCT, gapBars: GAP_BARS, minBars: 200 });
  data[sym] = { candles, split };
}
db.close();

function baseCfg(sym) {
  return {
    capital: CAPITAL, riskPerTrade: RISK, realisticMode: true, costMultiplier: 1,
    symbol: sym, venue: 'crypto', barsPerYear: BARS_PER_YEAR,
  };
}

function blockReturns(run, k = 4) {
  const vals = [CAPITAL, ...run.curve.map((p) => p.v)];
  const n = vals.length - 1;
  const out = [];
  for (let b = 0; b < k; b++) {
    const from = 1 + Math.floor((b * n) / k);
    const to = 1 + Math.floor(((b + 1) * n) / k);
    const startVal = vals[from - 1];
    const endVal = vals[Math.max(from, to - 1)];
    out.push(+((endVal / startVal - 1) * 100).toFixed(2));
  }
  return out;
}

function evalConfig(sid, params, cfgExtra = {}) {
  let totalNet = 0; let worstDd = 0; let trades = 0; let wins = 0; let gw = 0; let gl = 0;
  let sharpes = 0; let skipped = 0;
  const blockAcc = new Array(8).fill(0);
  for (const sym of SYMBOLS) {
    const { candles, split } = data[sym];
    const run = runBacktest(candles, sid, params, { ...baseCfg(sym), startIdx: split.holdoutStart, ...cfgExtra });
    const m = run.metrics;
    totalNet += m.finalEquity - CAPITAL;
    worstDd = Math.max(worstDd, m.maxDrawdownPct);
    trades += m.trades;
    skipped += m.skippedCostlyEntries || 0;
    for (const t of run.trades) {
      if (t.pnl > 0) { wins++; gw += t.pnl; } else gl += Math.abs(t.pnl);
    }
    const st = sharpeStats([{ v: CAPITAL }, ...run.curve.map((p) => ({ v: p.v }))], { barsPerYear: BARS_PER_YEAR });
    sharpes += st.sharpe;
    const blocks = blockReturns(run, 8);
    for (let i = 0; i < 8; i++) blockAcc[i] += (blocks[i] || 0) / SYMBOLS.length;
  }
  return {
    netPnlUsd: +totalNet.toFixed(2),
    returnPct: +((totalNet / (SYMBOLS.length * CAPITAL)) * 100).toFixed(2),
    worstMaxDdPct: +worstDd.toFixed(2),
    avgSharpe: +(sharpes / SYMBOLS.length).toFixed(2),
    profitFactor: gl > 0 ? +(gw / gl).toFixed(2) : (gw > 0 ? 99 : 0),
    winRate: trades ? +((wins / trades) * 100).toFixed(1) : 0,
    trades,
    skippedCostlyEntries: skipped,
    blockReturns8: blockAcc.map((v) => +v.toFixed(3)),
    positiveBlocks8: blockAcc.filter((v) => v > 0).length,
  };
}

const variantDefs = [
  { name: 'volTarget', cfg: { volTarget: true }, why: 'volatility-target position sizing (risk scaled by median ATR% / current ATR%, clamped 0.45-1.5x)' },
  { name: 'costAware10', cfg: { maxCostToRiskPct: 10 }, why: 'skip entries whose estimated round-trip cost is above 10% of 1R' },
  { name: 'volTarget+costAware10', cfg: { volTarget: true, maxCostToRiskPct: 10 }, why: 'both changes together' },
];

function strengthen(sid) {
  const baseParams = defaultsFor(sid);
  const base = evalConfig(sid, baseParams, {});
  const variants = variantDefs.map((v) => {
    const res = evalConfig(sid, baseParams, v.cfg);
    const keep = res.netPnlUsd > base.netPnlUsd
      && res.avgSharpe >= base.avgSharpe
      && res.worstMaxDdPct <= base.worstMaxDdPct + 1.0
      && res.trades >= 0.7 * base.trades;
    return { ...v, result: res, keep, decision: keep ? 'KEEP' : 'REVERT' };
  });
  const kept = variants.filter((v) => v.keep).sort((a, b) => b.result.netPnlUsd - a.result.netPnlUsd)[0] || null;
  const recommended = kept ? { params: baseParams, cfg: kept.cfg, variant: kept.name } : { params: baseParams, cfg: {}, variant: 'baseline' };
  return { strategyId: sid, baseParams, base, variants, recommended };
}

// Parameter plateau: +/-10% on numeric params (integer params +/-1 step).
function plateau(sid) {
  const baseParams = defaultsFor(sid);
  const space = STRATEGIES[sid].space;
  const variants = [{ label: 'base', params: baseParams, result: evalConfig(sid, baseParams, {}) }];
  for (const [key, spec] of Object.entries(space)) {
    const value = baseParams[key];
    if (spec.type === 'bool' || !Number.isFinite(Number(value))) continue;
    const delta = spec.type === 'int'
      ? Math.max(1, Math.round(Math.abs(value) * 0.10))
      : Math.max(spec.step || 0.1, Math.abs(value) * 0.10);
    for (const sign of [-1, 1]) {
      const next = { ...baseParams, [key]: value + sign * delta };
      const repaired = repairParams(sid, next);
      if (JSON.stringify(repaired) === JSON.stringify(baseParams)) continue;
      variants.push({ label: `${key}${sign > 0 ? '+' : '-'}${spec.type === 'int' ? delta : delta.toFixed(3)}`, params: repaired, result: evalConfig(sid, repaired, {}) });
    }
  }
  const positive = variants.filter((v) => v.result.netPnlUsd > 0).length;
  const matrix = variants.map((v) => v.result.blockReturns8);
  const pbo = probabilityOfBacktestOverfitting(matrix);
  return {
    strategyId: sid,
    variantCount: variants.length,
    variantsPositiveOos: positive,
    variantPositiveShare: +(positive / variants.length).toFixed(3),
    bestNetPnlUsd: Math.max(...variants.map((v) => v.result.netPnlUsd)),
    worstNetPnlUsd: Math.min(...variants.map((v) => v.result.netPnlUsd)),
    baseNetPnlUsd: variants[0].result.netPnlUsd,
    pbo,
    variants,
  };
}

const results = {
  generatedAt: new Date().toISOString(),
  protocol: {
    symbols: SYMBOLS, tf: TF, oosPct: OOS_PCT, gapBars: GAP_BARS,
    costModel: 'same as tournament (realisticMode, venue crypto, funding 0.025%/day)',
    decisionRule: 'KEEP only if pooled OOS net P&L and Sharpe both improve, worst DD rises <= 1.0pp, and trades >= 70% of baseline',
    chosen: { best: bestId, second: secondId, weakest: weakestId },
  },
  strengthen: { best: strengthen(bestId), second: strengthen(secondId), weakest: strengthen(weakestId) },
  plateau: { best: plateau(bestId), second: plateau(secondId) },
};
fs.writeFileSync('reports/strategy-tournament-strengthen-2026-12-21.json', JSON.stringify(results, null, 1));

const pct = (v) => `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(2)}%`;
const usd = (v) => `${Number(v) >= 0 ? '+' : '-'}$${Math.abs(Number(v)).toFixed(0)}`;
const L = [];
L.push('# Tournament strengthening — 2026-12-21');
L.push('');
L.push(`Generated ${results.generatedAt}. Paper research only. No bot, desk, promotion or queue change.`);
L.push('');
L.push('Pre-declared: ' + results.protocol.decisionRule + '.');
L.push('');
L.push(`Targets: best OOS = ${bestId}; second = ${secondId}; weakest link with >=30 OOS trades = ${weakestId}.`);
L.push('');
L.push('## Before / after (pooled OOS, 5 symbols, $125k per strategy)');
L.push('');
L.push('| Target | Variant | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | Skipped costly | Positive blocks/8 | Decision |');
L.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
for (const key of ['best', 'second', 'weakest']) {
  const s = results.strengthen[key];
  const rows = [{ name: 'baseline', cfg: {}, result: s.base, decision: '—' }, ...s.variants];
  for (const v of rows) {
    const r = v.result;
    L.push(`| ${s.strategyId} | ${v.name} | ${usd(r.netPnlUsd)} | ${pct(r.returnPct)} | ${r.worstMaxDdPct}% | ${r.avgSharpe} | ${r.profitFactor} | ${r.winRate}% | ${r.trades} | ${r.skippedCostlyEntries} | ${r.positiveBlocks8}/8 | ${v.decision || '—'} |`);
  }
}
L.push('');
L.push('## Parameter plateau (declared defaults +/-10%, integer params +/-1 step)');
L.push('');
L.push('| Strategy | Variants | OOS-positive variants | Share | Base net | Best variant net | Worst variant net | CSCV PBO |');
L.push('|---|---:|---:|---:|---:|---:|---:|---:|');
for (const key of ['best', 'second']) {
  const p = results.plateau[key];
  L.push(`| ${p.strategyId} | ${p.variantCount} | ${p.variantsPositiveOos} | ${p.variantPositiveShare} | ${usd(p.baseNetPnlUsd)} | ${usd(p.bestNetPnlUsd)} | ${usd(p.worstNetPnlUsd)} | ${p.pbo.pbo == null ? '—' : p.pbo.pbo} (${p.pbo.combos} splits) |`);
}
L.push('');
L.push('## What was kept');
L.push('');
for (const key of ['best', 'second', 'weakest']) {
  const s = results.strengthen[key];
  L.push(`- ${s.strategyId}: ${s.recommended.variant === 'baseline' ? 'no change kept (variants rejected)' : `kept ${s.recommended.variant}`}.`);
}
L.push('');
L.push('Notes: funding is charged on both sides; crypto-only universe; OOS is a deep bear market (Feb 2025 - Dec 2026), so long/short trend rules look better than buy-and-hold. A kept variant is only a candidate configuration for further validation, not a promotion.');
L.push('');
fs.writeFileSync('reports/strategy-tournament-strengthen-2026-12-21.md', L.join('\n'));

console.log('=== STRENGTHEN ===');
for (const key of ['best', 'second', 'weakest']) {
  const s = results.strengthen[key];
  console.log(`\n${key}: ${s.strategyId}`);
  console.log(`  base: net=${usd(s.base.netPnlUsd)} ret=${pct(s.base.returnPct)} DD=${s.base.worstMaxDdPct}% Sharpe=${s.base.avgSharpe} PF=${s.base.profitFactor} trades=${s.base.trades}`);
  for (const v of s.variants) {
    const r = v.result;
    console.log(`  ${v.name.padEnd(22)} net=${usd(r.netPnlUsd)} ret=${pct(r.returnPct)} DD=${r.worstMaxDdPct}% Sharpe=${r.avgSharpe} PF=${r.profitFactor} trades=${r.trades} skipped=${r.skippedCostlyEntries} -> ${v.decision}`);
  }
}
console.log('\n=== PLATEAU ===');
for (const key of ['best', 'second']) {
  const p = results.plateau[key];
  console.log(`${p.strategyId}: ${p.variantsPositiveOos}/${p.variantCount} OOS-positive, base=${usd(p.baseNetPnlUsd)}, best=${usd(p.bestNetPnlUsd)}, worst=${usd(p.worstNetPnlUsd)}, PBO=${p.pbo.pbo} (${p.pbo.combos} splits)`);
}
console.log('Wrote reports/strategy-tournament-strengthen-2026-12-21.{json,md}');
