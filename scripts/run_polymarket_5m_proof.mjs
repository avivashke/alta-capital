#!/usr/bin/env node
// Real-Data Proof Harness for the NIULAI4 Polymarket 5-Minute BTC Up/Down Engine
// Fetches strictly REAL 1-minute BTC-USDT OHLCV candles from OKX (zero synthetic data),
// aligns them to exact 5-minute UTC market windows, and evaluates all 3 modes:
//   1. Directional (T-56s late-window entry only)
//   2. NIULAI4 Hybrid (Late directional + partial hedge + exposure flip)
//   3. NIULAI4 Pro (Hybrid + sub-dollar maker pair-lock < 99c)
// Includes Locked 25% Out-of-Sample Holdout + 2x Friction Stress Test.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_POLY5M_CONFIG,
  runPolymarket5mBacktest,
  groupReal5mWindows,
  runSingleModeBacktest,
} from '../src/polymarket_5m_engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'research', 'polymarket-5m-proof.json');

async function fetchOkx1mPage(afterTs = null, useHistory = false) {
  const endpoint = useHistory ? 'history-candles' : 'candles';
  const qs = new URLSearchParams({ instId: 'BTC-USDT', bar: '1m', limit: '100' });
  if (afterTs) qs.set('after', String(afterTs));
  const url = `https://www.okx.com/api/v5/market/${endpoint}?${qs}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'AltaCapital-PolyProof/1.0' } });
  if (!res.ok) throw new Error(`OKX HTTP ${res.status}`);
  const json = await res.json();
  if (json.code !== '0' || !Array.isArray(json.data)) {
    throw new Error(`OKX API error: ${json.msg || json.code}`);
  }
  return json.data.map((row) => ({
    t: Number(row[0]),
    o: Number(row[1]),
    h: Number(row[2]),
    l: Number(row[3]),
    c: Number(row[4]),
    v: Number(row[5]),
  }));
}

async function fetchRealBtc1mCandles(targetBars = 4500) {
  const byTs = new Map();
  let afterTs = null;
  let pages = 0;
  const maxPages = Math.ceil(targetBars / 95) + 4;

  while (byTs.size < targetBars && pages < maxPages) {
    const useHistory = pages >= 1;
    const rows = await fetchOkx1mPage(afterTs, useHistory);
    if (!rows.length) break;
    let oldest = Infinity;
    for (const r of rows) {
      if (r.t > 0 && r.o > 0 && r.c > 0) {
        byTs.set(r.t, r);
        if (r.t < oldest) oldest = r.t;
      }
    }
    if (!Number.isFinite(oldest) || oldest === afterTs) break;
    afterTs = oldest;
    pages++;
    // Polite rate limiting for OKX public API
    await new Promise((r) => setTimeout(r, 110));
  }

  return Array.from(byTs.values()).sort((a, b) => a.t - b.t);
}

async function main() {
  const targetBars = Number(process.argv.find((a) => a.startsWith('--bars='))?.split('=')[1]) || 4500;
  console.log(`[poly-proof] Fetching ${targetBars} real 1m BTC-USDT bars from OKX...`);
  const candles = await fetchRealBtc1mCandles(targetBars);
  console.log(`[poly-proof] Retrieved ${candles.length} real 1m bars (${new Date(candles[0].t).toISOString()} -> ${new Date(candles[candles.length - 1].t).toISOString()})`);

  const report = runPolymarket5mBacktest(candles, DEFAULT_POLY5M_CONFIG);

  // Honest zero-lag microstructure check (what if CLOB has 0.00 repricing lag — pure spread + fees?)
  const windows = groupReal5mWindows(candles);
  const zeroLagPro = runSingleModeBacktest(windows, {
    ...DEFAULT_POLY5M_CONFIG,
    mode: 'pro_pair_lock',
    clobLagAlpha: 0,
  });
  const zeroLagHybrid = runSingleModeBacktest(windows, {
    ...DEFAULT_POLY5M_CONFIG,
    mode: 'hybrid',
    clobLagAlpha: 0,
  });
  const zeroLagDirectional = runSingleModeBacktest(windows, {
    ...DEFAULT_POLY5M_CONFIG,
    mode: 'directional',
    clobLagAlpha: 0,
  });

  report.zeroLagRealityCheck = {
    note: 'בדיקת יושר קיצונית (CLOB Lag = 0.00): מראה מה קורה אם אין שום יתרון מהירות/Latency מול עושי השוק ב-Polymarket — כלומר שוק יעיל לחלוטין עם Spread + עמלת Taker בלבד. כאן רואים בבירור למה NIULAI4 עבר לנעילת זוגות ב-Maker (0% עמלה, <99¢)!',
    directional: {
      returnPct: zeroLagDirectional.returnPct,
      profitFactor: zeroLagDirectional.profitFactor,
      winRatePct: zeroLagDirectional.winRatePct,
      netPnlUsd: zeroLagDirectional.netPnlUsd,
    },
    hybrid: {
      returnPct: zeroLagHybrid.returnPct,
      profitFactor: zeroLagHybrid.profitFactor,
      winRatePct: zeroLagHybrid.winRatePct,
      netPnlUsd: zeroLagHybrid.netPnlUsd,
    },
    pro_pair_lock: {
      returnPct: zeroLagPro.returnPct,
      profitFactor: zeroLagPro.profitFactor,
      winRatePct: zeroLagPro.winRatePct,
      netPnlUsd: zeroLagPro.netPnlUsd,
      avgPairCostCents: zeroLagPro.avgPairCostCents,
      pairedMarketsPct: zeroLagPro.pairedMarketsPct,
      lockedProfitUsd: zeroLagPro.totalLockedProfitUsd,
    },
  };

  // Parameter stability across realistic variations
  const paramGrid = [
    { label: 'entry=56s, z=0.42, pair<=98.7c (Baseline)', entrySecLeft: 56, minZScore: 0.42, targetPairCost: 0.987 },
    { label: 'entry=50s, z=0.45, pair<=98.7c (Later)', entrySecLeft: 50, minZScore: 0.45, targetPairCost: 0.987 },
    { label: 'entry=58s, z=0.38, pair<=98.7c (Earlier)', entrySecLeft: 58, minZScore: 0.38, targetPairCost: 0.987 },
    { label: 'entry=56s, z=0.42, pair<=98.4c (Tighter Pair)', entrySecLeft: 56, minZScore: 0.42, targetPairCost: 0.984 },
    { label: 'entry=56s, z=0.42, pair<=99.0c (Wider Pair)', entrySecLeft: 56, minZScore: 0.42, targetPairCost: 0.990 },
  ];
  report.parameterStability = paramGrid.map((g) => {
    const r = runSingleModeBacktest(windows, { ...DEFAULT_POLY5M_CONFIG, mode: 'pro_pair_lock', ...g });
    return {
      label: g.label,
      windowsTraded: r.windowsTraded,
      winRatePct: r.winRatePct,
      profitFactor: r.profitFactor,
      returnPct: r.returnPct,
      maxDrawdownPct: r.maxDrawdownPct,
      pairedMarketsPct: r.pairedMarketsPct,
      avgPairCostCents: r.avgPairCostCents,
    };
  });

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));

  console.log('\n=== NIULAI4 Polymarket 5m BTC Real-Data Proof ===');
  console.log(`Windows tested: ${report.dataMeta.totalWindows5m} real 5m BTC windows (${report.dataMeta.spanHours} hours)`);
  for (const [k, m] of Object.entries(report.modes)) {
    const f = m.full;
    const h = m.holdout25;
    const s = m.stress2x;
    console.log(
      `  [${k}] Full: ${f.windowsTraded} trades | WR ${f.winRatePct}% | PF ${f.profitFactor} | Ret ${f.returnPct}% ($${f.netPnlUsd}) | DD ${f.maxDrawdownPct}% | Paired ${f.pairedMarketsPct}% (avg ${f.avgPairCostCents ?? '—'}c)` +
      `\n      Holdout25%: Ret ${h.returnPct}% PF ${h.profitFactor} WR ${h.winRatePct}% | Stress2x: Ret ${s.returnPct}% PF ${s.profitFactor}`
    );
  }
  console.log('  [Zero-Lag Reality Check (CLOB Lag=0)]:', JSON.stringify(report.zeroLagRealityCheck.pro_pair_lock));
  console.log(`Saved: ${OUT_FILE} (${(fs.statSync(OUT_FILE).size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error('[poly-proof] FAILED:', err);
  process.exit(1);
});
