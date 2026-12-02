#!/usr/bin/env node
// Institutional Portfolio Allocator & Crisis Stress Runner
// Builds TWO live-capital-ready, decorrelated Risk-Parity portfolios on REAL multi-year market data:
//   1. Flagship Regular Live Portfolio (IBKR/Alpaca + Bybit/Binance)
//   2. Precision Nostro Prop-Firm Book (FTMO Swing / The5ers / Lucid)
// Plus Live Market Regime Radar across all 8 core markets.
// Writes data/research/institutional-portfolios.json.

import fs from 'node:fs';
import { getCandles } from '../src/market.js';
import { buildInstitutionalPortfolio } from '../src/portfolio_allocator.js';
import { scanLiveMarketRegimeRadar } from '../src/live_execution_engine.js';

const MARKETS = [
  { symbol: 'BTCUSDT', tf: '1d', limit: 2500 },
  { symbol: 'ETHUSDT', tf: '1d', limit: 2500 },
  { symbol: 'SOLUSDT', tf: '1d', limit: 1800 },
  { symbol: 'NVDA', tf: '1d', limit: 3500 },
  { symbol: 'SPY', tf: '1d', limit: 3500 },
  { symbol: 'AAPL', tf: '1d', limit: 3500 },
  { symbol: 'QQQ', tf: '1d', limit: 3500 },
  { symbol: 'MSFT', tf: '1d', limit: 3500 },
];

function readJsonSafe(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

async function main() {
  const startedAt = Date.now();
  const qual = readJsonSafe('data/research/strict-qualification.json', { audits: [] });
  const candidates = (qual?.audits || []).filter((a) => a?.ok);
  if (!candidates.length) {
    console.error('No strict qualification audits found — run npm run strict:qualify first.');
    process.exit(1);
  }

  const candleMap = new Map();
  for (const m of MARKETS) {
    process.stdout.write(`[allocator] Fetching REAL candles ${m.symbol} ${m.tf}... `);
    try {
      const candles = await getCandles(m.symbol, m.tf, { limit: m.limit, force: true });
      if (!candles?.length || candles.__synthetic) {
        console.log('SKIPPED (synthetic)');
        continue;
      }
      candleMap.set(`${m.symbol}_${m.tf}`, candles);
      console.log(`OK ${candles.length} bars via ${candles.__provider}`);
    } catch (err) {
      console.log(`FAILED: ${err.message}`);
    }
  }

  // 1. Flagship Regular Live Portfolio (Risk-Parity, max 1/symbol, max 48% crypto, max pairwise |ρ| <= 0.65)
  const regularFlagship = buildInstitutionalPortfolio({
    id: 'alta_regular_flagship_v1',
    name: '💼 Alta Flagship Regular Live Portfolio (Risk-Parity · IBKR/Alpaca + Bybit/Binance)',
    track: 'regular',
    candidates,
    candleMap,
    maxLegs: 7,
    maxPerSymbol: 1,
    maxCryptoShare: 0.48,
    maxPairCorr: 0.65,
    targetRiskPerLeg: 0.015,
    portfolioScale: 3.8,
    capital: 100000,
  });

  // 2. Precision Nostro Prop-Firm Book (Zero-Breach Risk-Parity, max 1/symbol, max 48% crypto, strict <4.5% daily DD)
  const nostroPrecision = buildInstitutionalPortfolio({
    id: 'alta_nostro_precision_v1',
    name: '🏆 Alta Precision Nostro Prop Book (FTMO Swing · The5ers · Lucid)',
    track: 'nostro',
    candidates,
    candleMap,
    maxLegs: 6,
    maxPerSymbol: 1,
    maxCryptoShare: 0.48,
    maxPairCorr: 0.65,
    targetRiskPerLeg: 0.014,
    portfolioScale: 3.1,
    capital: 100000,
  });

  // 3. Live Market Regime Radar Snapshot
  const regimeRadar = await scanLiveMarketRegimeRadar(MARKETS.map((m) => m.symbol));

  const payload = {
    version: '1.0-institutional-allocator',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    regularFlagship,
    nostroPrecision,
    regimeRadar,
  };

  fs.mkdirSync('data/research', { recursive: true });
  fs.writeFileSync('data/research/institutional-portfolios.json', JSON.stringify(payload, null, 2));

  console.log('\n=== INSTITUTIONAL PORTFOLIOS BUILT ===');
  for (const pf of [regularFlagship, nostroPrecision]) {
    if (!pf?.ok) { console.log(`  FAILED: ${pf?.error}`); continue; }
    const m = pf.metrics;
    console.log(`\n${pf.name}`);
    console.log(`  Period: ${pf.from} → ${pf.to} (${pf.spanYears}y) | Split: ${pf.allocationSplit.equityPct}% Equity / ${pf.allocationSplit.cryptoPct}% Crypto | Avg |Corr|: ${pf.avgAbsCorrelation}`);
    console.log(`  Return: +${m.totalReturnPct}% | CAGR: +${m.cagrPct}% | Sharpe: ${m.sharpe} | Sortino: ${m.sortino} | Calmar: ${m.calmar}`);
    console.log(`  MaxCloseDD: ${m.maxCloseDdPct}% | MaxIntrabarDD: ${m.maxIntrabarDdPct}% | WorstDay: ${m.worstDayPct}% | VaR95: ${m.dailyVar95Pct}% | CVaR99: ${m.dailyCvar99Pct}%`);
    console.log(`  Legs: ${pf.legs.map((l) => `${l.symbol}(${l.strategyId} ${l.weightPct}% w / ${l.effectiveRiskPct}% risk)`).join(' + ')}`);
    console.log(`  Crisis Replays:`);
    for (const c of pf.crisisReplays) {
      console.log(`    ${c.survived ? '✅' : '⚠️'} ${c.name}: ret=${c.returnPct >= 0 ? '+' : ''}${c.returnPct}% | IntraDD=${c.maxIntrabarDdPct}%`);
    }
    if (pf.propFirms?.length) {
      console.log(`  Prop-Firm Rolling Audit:`);
      for (const f of pf.propFirms) {
        console.log(`    ${f.qualified ? '🏆' : '⚠️'} ${f.firmName.padEnd(44)} Pass=${String(f.passRatePct).padStart(5)}% Breach=${String(f.breachRatePct).padStart(4)}% IntraDD=${f.worstIntrabarDdPct}% Day=${f.worstDailyDropPct}% Med=${f.medianDaysToPass ?? '—'}d EV=$${f.netEvUsd}`);
      }
    }
  }
  console.log('\nLive Market Regime Radar:');
  for (const r of regimeRadar.rows) {
    console.log(`  ${r.symbol.padEnd(7)} $${String(r.price).padStart(9)} (${r.change1dPct >= 0 ? '+' : ''}${r.change1dPct}%) | Regime=${r.regime.padEnd(8)} | EMA200=${r.emaDistPct >= 0 ? '+' : ''}${r.emaDistPct}% | ATR=${r.atrPct}%`);
  }
  console.log('\nSaved data/research/institutional-portfolios.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
