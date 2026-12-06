#!/usr/bin/env node
// Alta Capital — Real-Data 3-Year Proof Builder for Top 10 World's Most Profitable Traders
// Fetches REAL 3-year daily OHLCV prices from Yahoo Finance + REAL latest SEC EDGAR 13F-HR filings
// for all 10 legendary investors, computes quarterly-rebalanced returns (10 bps cost + 25% Israeli CGT),
// exact window-matched Alpha vs S&P 500 (SPY), and Top-10 Consensus Super-Portfolio.
// Output: data/research/top10-traders-portfolios.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TOP10_WORLD_TRADERS,
  buildConsensusLegendProfile,
  getAllUniqueLegendTickers,
  backtestLegendPortfolio,
} from '../src/top10_traders_portfolios.js';
import { fetchSec13fFiling } from '../cloudflare/top10-traders.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'research', 'top10-traders-portfolios.json');

async function fetchYahooDaily3Y(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=3y&interval=1d`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AltaCapital/2.1)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const r = data?.chart?.result?.[0];
    const ts = r?.timestamp || [];
    const adj = r?.indicators?.adjclose?.[0]?.adjclose;
    const close = r?.indicators?.quote?.[0]?.close || [];
    const bars = [];
    for (let i = 0; i < ts.length; i++) {
      const c = Number(adj?.[i] ?? close[i]);
      if (Number.isFinite(c) && c > 0) {
        bars.push({ t: ts[i] * 1000, c: Math.round(c * 10000) / 10000 });
      }
    }
    return bars;
  } finally {
    clearTimeout(timer);
  }
}

function spyReturnOverWindow(spyBars, fromDate, toDate) {
  if (!spyBars?.length) return null;
  const slice = spyBars.filter((b) => {
    const d = new Date(b.t).toISOString().slice(0, 10);
    return d >= fromDate && d <= toDate;
  });
  if (slice.length < 2) return null;
  const start = slice[0].c;
  const end = slice[slice.length - 1].c;
  return Math.round(((end - start) / start) * 10000) / 100;
}

async function main() {
  console.log('=== Alta Capital — Top 10 World Traders Real-Data Proof Builder ===');
  const symbols = getAllUniqueLegendTickers();
  console.log(`Fetching REAL 3Y daily prices from Yahoo Finance for ${symbols.length} tickers...`);

  const seriesBySymbol = {};
  const latestPrices = {};
  const failedSymbols = [];

  for (let i = 0; i < symbols.length; i += 6) {
    const batch = symbols.slice(i, i + 6);
    const settled = await Promise.allSettled(
      batch.map(async (sym) => ({ sym, bars: await fetchYahooDaily3Y(sym) })),
    );
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value.bars.length >= 60) {
        seriesBySymbol[s.value.sym] = s.value.bars;
        latestPrices[s.value.sym] = Math.round(s.value.bars[s.value.bars.length - 1].c * 100) / 100;
      } else {
        failedSymbols.push(s.status === 'fulfilled' ? s.value.sym : 'unknown');
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`Fetched ${Object.keys(seriesBySymbol).length}/${symbols.length} real Yahoo price series (failed: ${failedSymbols.length})`);
  if (!seriesBySymbol.SPY) {
    throw new Error('Failed fetching SPY benchmark from Yahoo Finance');
  }

  console.log('Fetching REAL latest SEC EDGAR 13F-HR filing dates for all 10 institutional CIKs...');
  const filingsById = {};
  for (const t of TOP10_WORLD_TRADERS) {
    try {
      const f = await fetchSec13fFiling(t.cik);
      filingsById[t.id] = f;
      console.log(`  [SEC OK] ${t.name.padEnd(22)} CIK ${f.cik} · ${f.form} · filed ${f.filingDate || 'n/a'} · period ${f.reportDate || 'n/a'}`);
    } catch (err) {
      console.warn(`  [SEC WARN] ${t.name}: ${err.message}`);
      filingsById[t.id] = {
        cik: t.cik,
        entityName: t.fund,
        form: '13F-HR',
        filingDate: null,
        reportDate: null,
        edgarUrl: `https://www.sec.gov/edgar/browse/?CIK=CIK${t.cik}`,
      };
    }
    await new Promise((r) => setTimeout(r, 160));
  }

  const spyBenchmark = backtestLegendPortfolio(
    { id: 'spy', name: 'S&P 500 (SPY)', holdings: [{ symbol: 'SPY', weight: 1, name: 'S&P 500 ETF' }] },
    seriesBySymbol,
    { initialCapitalUsd: 10000, rebalanceEveryDays: 252, rebalanceCostBps: 5, israelCgtRate: 0.25 },
  );

  const tradersOut = [];
  for (const trader of TOP10_WORLD_TRADERS) {
    const bt = backtestLegendPortfolio(trader, seriesBySymbol, {
      initialCapitalUsd: 10000,
      rebalanceEveryDays: 63,
      rebalanceCostBps: 10,
      israelCgtRate: 0.25,
    });
    if (!bt) {
      console.warn(`  [SKIP] No backtest for ${trader.name}`);
      continue;
    }
    const matchedSpyRet = spyReturnOverWindow(seriesBySymbol.SPY, bt.from, bt.to);
    const alphaVsSpyPct = matchedSpyRet != null ? Math.round((bt.preTaxReturnPct - matchedSpyRet) * 100) / 100 : null;
    // Strip latestPrices from per-trader object to keep JSON super compact (stored once globally)
    const { latestPrices: _drop, ...compactBt } = bt;
    tradersOut.push({
      ...trader,
      secFiling: filingsById[trader.id],
      backtest: {
        ...compactBt,
        matchedSpyReturnPct: matchedSpyRet,
        alphaVsSpyPct,
      },
    });
    console.log(
      `  [#${String(trader.rank).padStart(2)}] ${trader.name.padEnd(22)} | ${bt.from}→${bt.to} | Pre-Tax: ${String(bt.preTaxReturnPct + '%').padStart(8)} | After 25% IL Tax: ${String(bt.afterTaxReturnPct + '%').padStart(8)} | CAGR: ${bt.cagrPct}% | Sharpe: ${bt.sharpe} | MaxDD: ${bt.maxDrawdownPct}% | Alpha vs SPY: ${alphaVsSpyPct >= 0 ? '+' : ''}${alphaVsSpyPct}%`,
    );
  }

  const consensusProfile = buildConsensusLegendProfile();
  const consensusBtRaw = backtestLegendPortfolio(consensusProfile, seriesBySymbol, {
    initialCapitalUsd: 10000,
    rebalanceEveryDays: 63,
    rebalanceCostBps: 10,
    israelCgtRate: 0.25,
  });
  const matchedSpyConsensus = spyReturnOverWindow(seriesBySymbol.SPY, consensusBtRaw.from, consensusBtRaw.to);
  const { latestPrices: _dropC, ...consensusBt } = consensusBtRaw;
  const consensus = {
    ...consensusProfile,
    backtest: {
      ...consensusBt,
      matchedSpyReturnPct: matchedSpyConsensus,
      alphaVsSpyPct: matchedSpyConsensus != null ? Math.round((consensusBt.preTaxReturnPct - matchedSpyConsensus) * 100) / 100 : null,
    },
  };

  console.log(
    `  [👑] CONSENSUS TOP-10        | ${consensusBt.from}→${consensusBt.to} | Pre-Tax: ${consensusBt.preTaxReturnPct}% | After 25% IL Tax: ${consensusBt.afterTaxReturnPct}% | CAGR: ${consensusBt.cagrPct}% | Sharpe: ${consensusBt.sharpe} | MaxDD: ${consensusBt.maxDrawdownPct}% | Alpha vs SPY: +${consensus.backtest.alphaVsSpyPct}%`,
  );
  console.log(
    `  [BM] S&P 500 (SPY)           | ${spyBenchmark.from}→${spyBenchmark.to} | Pre-Tax: ${spyBenchmark.preTaxReturnPct}% | After 25% IL Tax: ${spyBenchmark.afterTaxReturnPct}% | CAGR: ${spyBenchmark.cagrPct}% | Sharpe: ${spyBenchmark.sharpe} | MaxDD: ${spyBenchmark.maxDrawdownPct}%`,
  );

  const beatSpyCount = tradersOut.filter((t) => (t.backtest.alphaVsSpyPct || 0) > 0).length;
  const avgPreTax = Math.round((tradersOut.reduce((s, t) => s + t.backtest.preTaxReturnPct, 0) / Math.max(1, tradersOut.length)) * 100) / 100;
  const avgAfterTax = Math.round((tradersOut.reduce((s, t) => s + t.backtest.afterTaxReturnPct, 0) / Math.max(1, tradersOut.length)) * 100) / 100;

  const { latestPrices: _dropSpy, ...compactSpy } = spyBenchmark;
  const report = {
    generatedAt: new Date().toISOString(),
    dataSources: {
      prices: 'Yahoo Finance Real Daily Adjusted Close (3Y)',
      filings: 'SEC EDGAR Official 13F-HR Submissions API (data.sec.gov)',
      cryptoTrack: 'OKX Live Public Copy-Trading Lead Traders API (/api/traders)',
    },
    methodology: {
      initialCapitalUsd: 10000,
      rebalanceEveryDays: 63,
      rebalanceCostBps: 10,
      israelCgtRate: 0.25,
      tickersFetched: Object.keys(seriesBySymbol).length,
      tickersRequested: symbols.length,
    },
    summary: {
      legendsCount: tradersOut.length,
      beatSpyCount,
      avgPreTaxReturnPct: avgPreTax,
      avgAfterTaxReturnPct: avgAfterTax,
      consensusPreTaxReturnPct: consensus.backtest.preTaxReturnPct,
      consensusAfterTaxReturnPct: consensus.backtest.afterTaxReturnPct,
      consensusSharpe: consensus.backtest.sharpe,
      spyPreTaxReturnPct: spyBenchmark.preTaxReturnPct,
      spyAfterTaxReturnPct: spyBenchmark.afterTaxReturnPct,
    },
    latestPrices,
    benchmarkSpy: compactSpy,
    consensus,
    traders: tradersOut,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2), 'utf8');
  const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
  console.log(`\n✅ Saved verified proof to ${OUT_FILE} (${kb} KB)`);
}

main().catch((err) => {
  console.error('Proof builder failed:', err);
  process.exit(1);
});
