// Head-to-head strategy tournament under one honest protocol.
//
// Same data, same common window, same costs (fees + half spread + impact +
// slippage + funding), same split with a 20-bar purge gap between in-sample and
// out-of-sample, next-bar-open execution, and multiple-testing correction
// (Benjamini-Hochberg FDR + deflated Sharpe) across the whole test family.
//
// Candidates: every strategy in src/strategies.js at its declared default params
// (no parameter search on the evaluation window, so the OOS window is truly
// untouched). Baselines: buy-and-hold and a naive 50-bar SMA long/flat rule run
// through the same engine and cost model.
//
// Usage: node --no-warnings scripts/strategy_tournament.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runBacktest } from '../src/backtest.js';
import { STRATEGIES, STRATEGY_IDS, defaultsFor } from '../src/strategies.js';
import { splitFrozenHoldout } from '../src/holdout.js';
import { resolveCostModel, roundTripCostFor } from '../src/fee_schedule.js';
import {
  sharpeStats, benjaminiHochberg, deflatedSharpe, trialSharpeSd,
} from '../src/validation_stats.js';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'AVAXUSDT'];
const TF = '1d';
const WINDOW_FROM = Date.UTC(2020, 9, 1);
const WINDOW_TO = Date.UTC(2026, 11, 21);
const CAPITAL = 25000;
const RISK = 0.015;
const OOS_PCT = 0.30;
const GAP_BARS = 20;
const BARS_PER_YEAR = 365;
const FUNDING_PER_DAY = 0.00025;

function baseCfg(symbol) {
  return {
    capital: CAPITAL,
    riskPerTrade: RISK,
    realisticMode: true,
    costMultiplier: 1,
    symbol,
    venue: 'crypto',
    barsPerYear: BARS_PER_YEAR,
  };
}

// Naive baseline that uses the same engine, fills and costs as every candidate.
if (!STRATEGIES.__naive_sma50) {
  STRATEGIES.__naive_sma50 = {
    label: 'Naive baseline: long above 50-bar SMA',
    warmup: 60,
    space: {},
    positions(candles) {
      const closes = candles.map((c) => c.c);
      const out = new Array(closes.length).fill(0);
      let sum = 0;
      for (let i = 0; i < closes.length; i++) {
        sum += closes[i];
        if (i >= 50) sum -= closes[i - 50];
        if (i >= 49) out[i] = closes[i] > sum / 50 ? 1 : 0;
      }
      return out;
    },
  };
}

function loadCandles(db, symbol, tf) {
  const rows = db.prepare('SELECT ts, open, high, low, close, volume FROM raw_bars WHERE symbol=? AND tf=? AND ts>=? AND ts<=? ORDER BY ts ASC')
    .all(symbol, tf, WINDOW_FROM, WINDOW_TO);
  return rows.map((r) => ({ t: r.ts, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume }));
}

function tradeStats(trades) {
  let wins = 0; let grossWin = 0; let grossLoss = 0;
  for (const t of trades || []) {
    if (t.pnl > 0) { wins++; grossWin += t.pnl; } else grossLoss += Math.abs(t.pnl);
  }
  return { wins, grossWin: +grossWin.toFixed(4), grossLoss: +grossLoss.toFixed(4) };
}

function summarizeRun(run, cfg) {
  const m = run.metrics;
  const ts = tradeStats(run.trades);
  const curve = [{ v: CAPITAL }, ...run.curve.map((p) => ({ v: p.v }))];
  const st = sharpeStats(curve, { barsPerYear: BARS_PER_YEAR });
  const netPnlUsd = +(m.finalEquity - CAPITAL).toFixed(2);
  return {
    netPnlUsd,
    returnPct: m.returnPct,
    maxDrawdownPct: m.maxDrawdownPct,
    sharpe: m.sharpe,
    profitFactor: m.profitFactor,
    winRate: m.winRate,
    trades: m.trades,
    avgR: m.avgR,
    expectancy: m.expectancy,
    totalFees: m.totalFees,
    totalFunding: m.totalFunding,
    totalSlippage: m.totalSlippage,
    grossReturnPct: m.grossReturnPct,
    grossWin: ts.grossWin,
    grossLoss: ts.grossLoss,
    wins: ts.wins,
    tStat: st.tStat,
    pValue: st.pValueNum,
    skew: st.skew,
    kurt: st.kurt,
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

function avgDollarVolume(candles, idx) {
  const from = Math.max(0, idx - 60);
  const to = Math.min(candles.length, Math.max(idx, 1));
  let sum = 0; let n = 0;
  for (let i = from; i < to; i++) {
    const dv = (Number(candles[i].c) || 0) * (Number(candles[i].v) || 0);
    if (dv > 0) { sum += dv; n++; }
  }
  return n ? sum / n : 0;
}

// Buy-and-hold on the same bars with the same cost schedule and funding rate.
function buyHoldRun(candles, startIdx, cfg) {
  const seg = candles.slice(startIdx);
  if (seg.length < 2) return null;
  const first = seg[0];
  const last = seg[seg.length - 1];
  const units = CAPITAL / first.o;
  const model = resolveCostModel(cfg);
  const cost = roundTripCostFor(model, {
    entryPrice: first.o,
    exitPrice: last.c,
    units,
    avgDailyNotional: avgDollarVolume(candles, startIdx),
    dailyVolatility: 0.03,
  });
  const days = Math.max(1, (last.t - first.t) / 86400000);
  const funding = units * first.o * FUNDING_PER_DAY * days;
  const netPnlUsd = +((last.c - first.o) * units - cost.total - funding).toFixed(2);
  const curve = seg.map((bar) => {
    const elapsed = (bar.t - first.t) / 86400000;
    return { v: CAPITAL + units * (bar.c - first.o) - cost.total - funding * (elapsed / days) };
  });
  const st = sharpeStats(curve, { barsPerYear: BARS_PER_YEAR });
  const returnPct = +((netPnlUsd / CAPITAL) * 100).toFixed(2);
  return {
    netPnlUsd,
    returnPct,
    maxDrawdownPct: st.maxDrawdownPct,
    sharpe: st.sharpe,
    profitFactor: netPnlUsd > 0 ? 99 : 0,
    winRate: netPnlUsd > 0 ? 100 : 0,
    trades: 1,
    avgR: 0,
    expectancy: netPnlUsd,
    totalFees: +cost.commission.toFixed(4),
    totalFunding: +funding.toFixed(4),
    totalSlippage: +(cost.slippage + cost.spread + cost.impact).toFixed(4),
    grossReturnPct: +(((last.c / first.o - 1) * 100)).toFixed(2),
    grossWin: netPnlUsd > 0 ? netPnlUsd : 0,
    grossLoss: netPnlUsd > 0 ? 0 : -netPnlUsd,
    wins: netPnlUsd > 0 ? 1 : 0,
    tStat: st.tStat,
    pValue: st.pValueNum,
    skew: st.skew,
    kurt: st.kurt,
  };
}

function aggregate(rows, side) {
  const list = rows.map((r) => r[side]).filter(Boolean);
  if (!list.length) return null;
  const totalNet = list.reduce((s, x) => s + x.netPnlUsd, 0);
  const gw = list.reduce((s, x) => s + x.grossWin, 0);
  const gl = list.reduce((s, x) => s + x.grossLoss, 0);
  const trades = list.reduce((s, x) => s + x.trades, 0);
  const wins = list.reduce((s, x) => s + x.wins, 0);
  return {
    netPnlUsd: +totalNet.toFixed(2),
    returnPct: +((totalNet / (list.length * CAPITAL)) * 100).toFixed(2),
    worstMaxDdPct: +Math.max(...list.map((x) => x.maxDrawdownPct)).toFixed(2),
    avgSharpe: +(list.reduce((s, x) => s + x.sharpe, 0) / list.length).toFixed(2),
    profitFactor: gl > 0 ? +(gw / gl).toFixed(2) : (gw > 0 ? 99 : 0),
    winRate: trades ? +((wins / trades) * 100).toFixed(1) : 0,
    trades,
    totalFees: +list.reduce((s, x) => s + x.totalFees, 0).toFixed(2),
    totalFunding: +list.reduce((s, x) => s + x.totalFunding, 0).toFixed(2),
    totalSlippage: +list.reduce((s, x) => s + x.totalSlippage, 0).toFixed(2),
  };
}

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const data = {};
for (const sym of SYMBOLS) {
  const candles = loadCandles(db, sym, TF);
  const split = splitFrozenHoldout(candles, { pct: OOS_PCT, gapBars: GAP_BARS, minBars: 200 });
  data[sym] = { candles, split };
  console.log(`[data] ${sym} bars=${candles.length} IS=${split.trainEnd} gap=${split.gapBars} OOS=${split.holdoutStart}..${split.holdoutEnd}`);
}
db.close();

const cfgBySymbol = Object.fromEntries(SYMBOLS.map((s) => [s, baseCfg(s)]));
const generatedAt = new Date().toISOString();
const tests = [];
const baselines = {};

for (const sym of SYMBOLS) {
  const { candles, split } = data[sym];
  const cfg = cfgBySymbol[sym];
  const isCandles = candles.slice(0, split.trainEnd);

  // Baselines on the same bars and costs.
  const bhIs = buyHoldRun(candles, 0, cfg);
  const bhOos = buyHoldRun(candles, split.holdoutStart, cfg);
  const naiveParams = { atrStop: 2.5, rr: 3 };
  const naiveIsRun = runBacktest(isCandles, '__naive_sma50', naiveParams, cfg);
  const naiveOosRun = runBacktest(candles, '__naive_sma50', naiveParams, { ...cfg, startIdx: split.holdoutStart });
  const naiveIs = summarizeRun(naiveIsRun, cfg);
  const naiveOos = summarizeRun(naiveOosRun, cfg);
  baselines[sym] = {
    buyHold: { is: bhIs, oos: bhOos },
    naiveSma50: { is: naiveIs, oos: { ...naiveOos, blockReturns: blockReturns(naiveOosRun), positiveBlocks: blockReturns(naiveOosRun).filter((v) => v > 0).length } },
  };

  for (const sid of STRATEGY_IDS) {
    const params = defaultsFor(sid);
    const isRun = runBacktest(isCandles, sid, params, cfg);
    const oosRun = runBacktest(candles, sid, params, { ...cfg, startIdx: split.holdoutStart });
    const is = summarizeRun(isRun, cfg);
    const oosBase = summarizeRun(oosRun, cfg);
    const blocks = blockReturns(oosRun);
    const oos = { ...oosBase, blockReturns: blocks, positiveBlocks: blocks.filter((v) => v > 0).length };
    tests.push({
      symbol: sym, tf: TF, strategyId: sid, params,
      window: {
        from: new Date(candles[0].t).toISOString().slice(0, 10),
        to: new Date(candles[candles.length - 1].t).toISOString().slice(0, 10),
        isBars: split.trainEnd,
        gapBars: split.gapBars,
        oosBars: split.holdoutEnd - split.holdoutStart,
        oosFrom: new Date(candles[split.holdoutStart].t).toISOString().slice(0, 10),
        oosTo: new Date(candles[candles.length - 1].t).toISOString().slice(0, 10),
      },
      is, oos,
    });
  }
}

// Multiple-testing correction across the full family of tests.
const bh = benjaminiHochberg(tests.map((t) => t.oos.pValue), 0.05);
const sdTrials = trialSharpeSd(tests.map((t) => t.oos.sharpe), BARS_PER_YEAR);
for (let i = 0; i < tests.length; i++) {
  tests[i].oos.q = bh.q[i];
  tests[i].oos.fdrPass = bh.pass[i];
  tests[i].oos.dsr = deflatedSharpe({
    sharpe: tests[i].oos.sharpe,
    periods: tests[i].oos.tStat ? Math.pow(tests[i].oos.tStat / (tests[i].oos.sharpe / Math.sqrt(BARS_PER_YEAR)), 2) : 0,
    skew: tests[i].oos.skew,
    kurt: tests[i].oos.kurt,
    trials: tests.length,
    trialSharpeSd: sdTrials,
    barsPerYear: BARS_PER_YEAR,
  }).dsr;
}

// 2x-cost stress on the top 3 pooled OOS strategies.
const byStrategy = {};
for (const sid of STRATEGY_IDS) {
  const rows = tests.filter((t) => t.strategyId === sid);
  const aggIs = aggregate(rows, 'is');
  const aggOos = aggregate(rows, 'oos');
  const bestRow = [...rows].sort((a, b) => b.oos.sharpe - a.oos.sharpe)[0];
  byStrategy[sid] = {
    is: aggIs,
    oos: aggOos,
    minQ: Math.min(...rows.map((t) => t.oos.q)),
    maxDsr: Math.max(...rows.map((t) => t.oos.dsr)),
    bestSymbolBySharpe: bestRow?.symbol || null,
    fdrPasses: rows.filter((t) => t.oos.fdrPass).length,
    testsPositive: rows.filter((t) => t.oos.netPnlUsd > 0).length,
    symbolOos: Object.fromEntries(rows.map((t) => [t.symbol, t.oos])),
  };
}
const ranked = Object.entries(byStrategy).sort((a, b) => b[1].oos.netPnlUsd - a[1].oos.netPnlUsd);
for (const [sid, entry] of ranked.slice(0, 3)) {
  const runs = {};
  for (const sym of SYMBOLS) {
    const { candles, split } = data[sym];
    const r = runBacktest(candles, sid, defaultsFor(sid), { ...cfgBySymbol[sym], startIdx: split.holdoutStart, costMultiplier: 2 });
    runs[sym] = { netPnlUsd: +(r.metrics.finalEquity - CAPITAL).toFixed(2), returnPct: r.metrics.returnPct, trades: r.metrics.trades };
  }
  const total = Object.values(runs).reduce((s, x) => s + x.netPnlUsd, 0);
  entry.oosDoubleCost = {
    netPnlUsd: +total.toFixed(2),
    returnPct: +((total / (SYMBOLS.length * CAPITAL)) * 100).toFixed(2),
    bySymbol: runs,
  };
}
const baselinePooled = {
  buyHold: {
    is: aggregate(SYMBOLS.map((s) => ({ is: baselines[s].buyHold.is })), 'is'),
    oos: aggregate(SYMBOLS.map((s) => ({ oos: baselines[s].buyHold.oos })), 'oos'),
  },
  naiveSma50: {
    is: aggregate(SYMBOLS.map((s) => ({ is: baselines[s].naiveSma50.is })), 'is'),
    oos: aggregate(SYMBOLS.map((s) => ({ oos: baselines[s].naiveSma50.oos })), 'oos'),
  },
};

const out = {
  generatedAt,
  protocol: {
    symbols: SYMBOLS,
    tf: TF,
    window: {
      from: new Date(WINDOW_FROM).toISOString().slice(0, 10),
      to: new Date(WINDOW_TO).toISOString().slice(0, 10),
    },
    split: `last ${OOS_PCT * 100}% out-of-sample, ${GAP_BARS}-bar purge gap between IS and OOS`,
    capitalPerSymbol: CAPITAL,
    riskPerTrade: RISK,
    costs: 'realisticMode: venue crypto fees (0.055% taker), half spread (1bp/side), slippage (4bps entry/10bps stop), square-root impact on real volume, funding 0.025%/day (~9.1%/yr)',
    execution: 'signal on bar close, entry and signal exits at next bar open, gap-through stops, stop checked before target',
    selection: 'declared default params only; no parameter search on the evaluation window',
    multipleTesting: {
      familySize: tests.length,
      method: 'Benjamini-Hochberg FDR q <= 0.05 on one-sided OOS bar-return t-test; deflated Sharpe with N = family size and trial Sharpe sd = ' + sdTrials.toFixed(6),
      trialSharpeSdPerPeriod: +sdTrials.toFixed(6),
      anyFdrPass: bh.anyPass,
    },
    notes: [
      'Funding is charged on both long and short positions in the engine, so the cost side is conservative.',
      'Universe is the 8 crypto symbols currently in raw_bars (5 with full common window); survivorship and selection bias are not eliminated and this is a limit.',
      'IS = bars before the gap; OOS = last 30% of the common window after the gap. Baselines use the same bars, split and cost model.',
    ],
  },
  baselines: { pooled: baselinePooled, bySymbol: baselines },
  byStrategy,
  tests,
};

fs.writeFileSync('reports/strategy-tournament-2026-12-21.json', JSON.stringify(out, null, 1));

// Markdown report.
const fmt = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d));
const pct = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const usd = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : `${Number(v) >= 0 ? '+' : '-'}$${Math.abs(Number(v)).toFixed(0)}`);
const L = [];
L.push('# Head-to-head strategy tournament — 2026-12-21');
L.push('');
L.push(`Generated ${generatedAt}. Paper research only. No bot, desk, promotion or queue change.`);
L.push('');
L.push('## Protocol');
L.push('');
L.push(`- Symbols: ${SYMBOLS.join(', ')} (${TF}), common window ${out.protocol.window.from} to ${out.protocol.window.to}.`);
L.push(`- Split: ${out.protocol.split}. IS = bars before the gap; OOS = ${out.tests[0].window.oosFrom} to ${out.tests[0].window.oosTo} (${out.tests[0].window.oosBars} bars).`);
L.push(`- Execution: ${out.protocol.execution}.`);
L.push(`- Costs: ${out.protocol.costs}.`);
L.push(`- Selection: ${out.protocol.selection}. No strategy gets credit for in-sample-only profit.`);
L.push(`- Multiple testing: ${out.protocol.multipleTesting.method}. Family size ${tests.length}. Any BH FDR pass: ${bh.anyPass ? 'yes' : 'NO'}.`);
L.push('');
L.push('## Pooled table (5 symbols, $25k each = $125k notional per strategy)');
L.push('');
L.push('| Rank | Strategy | IS net | IS ret | IS Sharpe | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | min BH q | max DSR | 2x-cost OOS ret |');
L.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
const rowLine = (label, rank, a) => {
  const b2 = a.oosDoubleCost ? pct(a.oosDoubleCost.returnPct) : '—';
  L.push(`| ${rank} | ${label} | ${usd(a.is.netPnlUsd)} | ${pct(a.is.returnPct)} | ${fmt(a.is.avgSharpe)} | ${usd(a.oos.netPnlUsd)} | ${pct(a.oos.returnPct)} | ${fmt(a.oos.worstMaxDdPct)}% | ${fmt(a.oos.avgSharpe)} | ${fmt(a.oos.profitFactor)} | ${fmt(a.oos.winRate, 1)}% | ${a.oos.trades} | ${a.minQ == null ? '—' : a.minQ} | ${fmt(a.maxDsr)} | ${b2} |`);
};
let rank = 1;
for (const [sid, a] of ranked) rowLine(sid, rank++, a);
const bhP = baselinePooled.buyHold;
rowLine('BASELINE buy-and-hold', '—', { is: bhP.is, oos: bhP.oos, minQ: null, maxDsr: null });
const nvP = baselinePooled.naiveSma50;
rowLine('BASELINE naive SMA50 long/flat', '—', { is: nvP.is, oos: nvP.oos, minQ: null, maxDsr: null });
L.push('');
L.push('Legend: IS/OOS net = after all costs in USD on $25k per symbol; ret = net / capital; min BH q = smallest q among the strategy\'s 5 symbol tests; max DSR = deflated Sharpe (N=100 trials); 2x-cost = OOS net return when all costs double (top 3 only).');
L.push('');
L.push('## Per-symbol OOS detail (top 5 strategies by pooled OOS net)');
L.push('');
L.push('| Strategy | Symbol | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | p | BH q | DSR | +blocks/4 |');
L.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const [sid] of ranked.slice(0, 5)) {
  for (const sym of SYMBOLS) {
    const o = byStrategy[sid].symbolOos[sym];
    L.push(`| ${sid} | ${sym} | ${usd(o.netPnlUsd)} | ${pct(o.returnPct)} | ${fmt(o.maxDrawdownPct)}% | ${fmt(o.sharpe)} | ${fmt(o.profitFactor)} | ${fmt(o.winRate, 1)}% | ${o.trades} | ${Number(o.pValue).toExponential(2)} | ${o.q} | ${fmt(o.dsr, 3)} | ${o.positiveBlocks}/4 |`);
  }
}
L.push('');
L.push('## Baselines per symbol (OOS)');
L.push('');
L.push('| Symbol | Buy&hold net | Buy&hold ret | Buy&hold maxDD | Naive SMA50 net | Naive SMA50 ret | Naive SMA50 maxDD | Naive SMA50 Sharpe | Naive SMA50 trades |');
L.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const sym of SYMBOLS) {
  const b = baselines[sym];
  L.push(`| ${sym} | ${usd(b.buyHold.oos.netPnlUsd)} | ${pct(b.buyHold.oos.returnPct)} | ${fmt(b.buyHold.oos.maxDrawdownPct)}% | ${usd(b.naiveSma50.oos.netPnlUsd)} | ${pct(b.naiveSma50.oos.returnPct)} | ${fmt(b.naiveSma50.oos.maxDrawdownPct)}% | ${fmt(b.naiveSma50.oos.sharpe)} | ${b.naiveSma50.oos.trades} |`);
}
L.push('');
L.push('## Audit fixes applied in this step');
L.push('');
L.push('- `src/backtest.js`: in strict next-bar-open mode, signal-only exits (flip / flat / time stop) now fill at the NEXT bar open, not the same bar close. Before this fix those exits had a one-bar free look at the close.');
L.push('- `src/validation_stats.js`: added BH FDR, deflated Sharpe and CSCV PBO.');
L.push('- Tests: `scripts/test_backtest_engine.mjs`.');
L.push('');
L.push('## Proof limits');
L.push('');
L.push('- Default params are declared, not fitted here. They were chosen earlier by the project, so this is not a fully pre-registered first look; the OOS window is untouched by this run.');
L.push('- Funding is charged on both sides; crypto universe only; survivorship over the current symbol list is not eliminated.');
L.push('');
fs.writeFileSync('reports/strategy-tournament-2026-12-21.md', L.join('\n'));

console.log('\n=== TOURNAMENT (pooled OOS, 5 symbols, $125k per strategy) ===');
for (const [sid, a] of ranked) {
  console.log(`${sid.padEnd(24)} OOS net=${usd(a.oos.netPnlUsd)} ret=${pct(a.oos.returnPct)} DD=${fmt(a.oos.worstMaxDdPct)}% Sharpe=${fmt(a.oos.avgSharpe)} PF=${fmt(a.oos.profitFactor)} trades=${a.oos.trades} minQ=${a.minQ} maxDSR=${fmt(a.maxDsr,3)}`);
}
console.log(`BASELINE buy-hold        OOS net=${usd(baselinePooled.buyHold.oos.netPnlUsd)} ret=${pct(baselinePooled.buyHold.oos.returnPct)} DD=${fmt(baselinePooled.buyHold.oos.worstMaxDdPct)}% Sharpe=${fmt(baselinePooled.buyHold.oos.avgSharpe)}`);
console.log(`BASELINE naive SMA50     OOS net=${usd(baselinePooled.naiveSma50.oos.netPnlUsd)} ret=${pct(baselinePooled.naiveSma50.oos.returnPct)} DD=${fmt(baselinePooled.naiveSma50.oos.worstMaxDdPct)}% Sharpe=${fmt(baselinePooled.naiveSma50.oos.avgSharpe)} PF=${fmt(baselinePooled.naiveSma50.oos.profitFactor)}`);
console.log(`BH FDR passes: ${tests.filter((t) => t.oos.fdrPass).length}/${tests.length}; any=${bh.anyPass}`);
console.log('Wrote reports/strategy-tournament-2026-12-21.{json,md}');
