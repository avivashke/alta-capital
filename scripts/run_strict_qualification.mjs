#!/usr/bin/env node
// Dual-Track Strict Real-World Qualification Runner
// Fetches REAL multi-year OHLCV market data (zero synthetic fallback), runs EVERY strategy/bot
// candidate through src/strict_reality_proof.js (BOTH Regular Live Account AND Nostro Prop-Firm),
// and writes:
//   - data/research/strict-qualification.json
//   - data/research/internal-brain-report.json
//   - data/research/bot-connection-manifest.json

import fs from 'node:fs';
import path from 'node:path';
import { getCandles } from '../src/market.js';
import { STRATEGIES, defaultsFor } from '../src/strategies.js';
import { runStrictRealityProof, auditMultiAssetNostroBook } from '../src/strict_reality_proof.js';
import { synthesizeInternalBrainReport, buildStrictConnectionManifest } from '../src/internal_brain.js';

const MARKETS = [
  { symbol: 'BTCUSDT', tf: '1d', limit: 2500 },
  { symbol: 'ETHUSDT', tf: '1d', limit: 2500 },
  { symbol: 'SOLUSDT', tf: '1d', limit: 1800 },
  { symbol: 'SPY', tf: '1d', limit: 3500 },
  { symbol: 'NVDA', tf: '1d', limit: 3500 },
  { symbol: 'AAPL', tf: '1d', limit: 3500 },
  { symbol: 'BTCUSDT', tf: '4h', limit: 4000 },
  { symbol: 'ETHUSDT', tf: '4h', limit: 4000 },
];

// Core validated fleet strategies (from NOSTRO_BOOK_STRATEGIES + top OOS performers)
const CORE_STRATEGIES = [
  'ema_trend',
  'breakout',
  'momentum',
  'supertrend_adx',
  'gann_swing_sq9',
  'gann_time_cycle',
  'macd_swing',
  'horizon_alignment',
  'regime_trend',
  'quant_volatility_stack',
  'structure_pullback',
  'vol_breakout',
  'multi_ema_stack',
  'ignition_continuation',
];

function readJsonSafe(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchRealMarkets() {
  const map = new Map();
  for (const m of MARKETS) {
    const key = `${m.symbol}_${m.tf}`;
    process.stdout.write(`Fetching real candles ${m.symbol} ${m.tf}... `);
    try {
      const candles = await getCandles(m.symbol, m.tf, { limit: m.limit, force: true });
      if (!candles?.length || candles.__synthetic) {
        console.log(`SKIPPED (synthetic=${!!candles?.__synthetic}, bars=${candles?.length || 0})`);
        continue;
      }
      map.set(key, candles);
      const from = new Date(candles[0].t).toISOString().slice(0, 10);
      const to = new Date(candles[candles.length - 1].t).toISOString().slice(0, 10);
      console.log(`OK ${candles.length} bars (${from} → ${to}) via ${candles.__provider}`);
    } catch (err) {
      console.log(`FAILED: ${err.message}`);
    }
  }
  return map;
}

async function main() {
  const startedAt = Date.now();
  const candleMap = await fetchRealMarkets();
  if (!candleMap.size) {
    console.error('No real market data fetched — aborting strict qualification.');
    process.exit(1);
  }

  // Load existing tuned bot configs so we also audit real active fleet bots with their exact tuned params
  const botProf = readJsonSafe('data/research/bot-profitability.json', { rows: [] });
  const researchState = readJsonSafe('data/research/state.json', null);
  const verdict = readJsonSafe('data/research/verdict.json', null);
  const appState = readJsonSafe('data/state.json', {});
  const aiLessons = appState?.aiLessons || [];

  const candidates = [];
  const seenKeys = new Set();

  // 1) Existing fleet tuned bots that map to available real market data
  for (const row of (botProf.rows || [])) {
    if (!row?.strategyId || !STRATEGIES[row.strategyId]) continue;
    const tf = row.liveConfig?.tf || row.tf || '1d';
    const key = `${row.symbol}_${tf}`;
    if (!candleMap.has(key)) continue;
    const dedup = `bot:${row.botId}`;
    if (seenKeys.has(dedup)) continue;
    seenKeys.add(dedup);
    candidates.push({
      botId: row.botId,
      name: row.name || `${STRATEGIES[row.strategyId].label} · ${row.symbol} ${tf}`,
      symbol: row.symbol,
      tf,
      strategyId: row.strategyId,
      params: row.liveConfig?.params || row.baselineParams || defaultsFor(row.strategyId),
      filters: row.liveConfig?.cfg || {},
      source: 'fleet-bot',
    });
  }

  // 2) Core canonical strategy matrix across all real markets (with regimeGate ON via signals.js)
  for (const [mKey, candles] of candleMap.entries()) {
    const [symbol, tf] = mKey.split('_');
    // For 4h, test top momentum/trend/volatility families; for 1d, test full 14-strategy fleet
    const stratList = tf === '4h'
      ? ['supertrend_adx', 'vol_breakout', 'breakout', 'ema_trend', 'horizon_alignment', 'quant_volatility_stack']
      : CORE_STRATEGIES;
    for (const sid of stratList) {
      const botId = `strict_${sid}_${symbol}_${tf}`;
      if (seenKeys.has(botId)) continue;
      seenKeys.add(botId);
      candidates.push({
        botId,
        name: `${STRATEGIES[sid].label} · ${symbol} ${tf}`,
        symbol,
        tf,
        strategyId: sid,
        params: defaultsFor(sid),
        filters: {},
        source: 'core-matrix',
      });
    }
  }

  console.log(`\nRunning Dual-Track Strict Reality Proof on ${candidates.length} candidates...`);
  const audits = [];
  for (const cand of candidates) {
    const candles = candleMap.get(`${cand.symbol}_${cand.tf}`);
    if (!candles) continue;
    const res = runStrictRealityProof({
      botId: cand.botId,
      name: cand.name,
      symbol: cand.symbol,
      tf: cand.tf,
      strategyId: cand.strategyId,
      params: cand.params,
      filters: cand.filters,
      candles,
    });
    res.source = cand.source;
    audits.push(res);
  }

  const valid = audits.filter((a) => a.ok).sort((a, b) => (b.readinessScore || 0) - (a.readinessScore || 0));

  // Build & strictly audit the diversified Multi-Asset Nostro Book from top qualified legs
  const bookCandidates = valid.filter((a) => a.regular?.verdict === 'QUALIFIED_LIVE' && a.regular?.stress2x?.survives);
  const nostroBook = auditMultiAssetNostroBook({
    legs: bookCandidates,
    candleMap,
    riskPerLeg: 0.007,
    maxLegs: 8,
  });

  const brainReport = synthesizeInternalBrainReport({
    strictAudits: valid,
    researchState,
    verdict,
    aiLessons,
  });
  brainReport.nostroBook = nostroBook;
  if (nostroBook?.ok) {
    brainReport.executiveSummary.nostroBookQualified = !!nostroBook.qualified;
    brainReport.executiveSummary.nostroBookFirms = nostroBook.compatibleFirms || [];
    if (nostroBook.qualified) {
      brainReport.executiveSummary.headlineHebrew =
        `נמצאו ${brainReport.executiveSummary.qualifiedRegularCount} בוטים כשירים למסחר רגיל חי + תיק נוסטרו משולב (6 רגליים) שעבר הוכחה קשיחה ל-${nostroBook.compatibleFirms.length} חברות נוסטרו!`;
    }
  }

  const manifest = buildStrictConnectionManifest(valid);
  manifest.nostroBook = nostroBook;

  const qualificationPayload = {
    version: '2.0-strict-reality',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    marketsAudited: Array.from(candleMap.entries()).map(([k, c]) => ({
      key: k,
      bars: c.length,
      provider: c.__provider || 'Live',
      from: new Date(c[0].t).toISOString().slice(0, 10),
      to: new Date(c[c.length - 1].t).toISOString().slice(0, 10),
    })),
    summary: brainReport.executiveSummary,
    nostroBook,
    audits: valid,
  };

  fs.mkdirSync('data/research', { recursive: true });
  fs.writeFileSync('data/research/strict-qualification.json', JSON.stringify(qualificationPayload, null, 2));
  fs.writeFileSync('data/research/internal-brain-report.json', JSON.stringify(brainReport, null, 2));
  fs.writeFileSync('data/research/bot-connection-manifest.json', JSON.stringify(manifest, null, 2));

  const s = brainReport.executiveSummary;
  console.log('\n=== STRICT DUAL-TRACK REALITY PROOF SUMMARY ===');
  console.log(`Audited: ${s.totalAudited} bots | Duration: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  console.log(`✅ Regular Live Qualified : ${s.qualifiedRegularCount}`);
  console.log(`🏆 Nostro Direct Qualified: ${s.qualifiedNostroCount}`);
  console.log(`🧩 Nostro Book Components : ${s.bookComponentCount}`);
  console.log(`🧪 Shadow/Paper Only      : ${s.shadowOnlyCount}`);
  console.log(`⛔ Blocked                : ${s.blockedCount}`);
  console.log(`💪 2x Friction Stress Pass: ${s.stress2xSurvivalCount}/${s.totalAudited} (${s.stress2xSurvivalRatePct}%) | Avg Friction Drag: ${s.avgFrictionDragPct}%`);
  if (nostroBook?.ok) {
    console.log(`\n=== MULTI-ASSET NOSTRO BOOK (${nostroBook.legs.length} LEGS · ${nostroBook.from} → ${nostroBook.to}) ===`);
    console.log(`Verdict: ${nostroBook.label} | Combined Return: +${nostroBook.combinedMetrics.totalReturnPct}% | PF: ${nostroBook.combinedMetrics.profitFactor} | Trades: ${nostroBook.combinedMetrics.trades}`);
    for (const f of nostroBook.firms) {
      console.log(`  ${f.qualified ? '🏆' : '⚠️'} ${f.firmName.padEnd(32)} Pass=${String(f.passRatePct).padStart(5)}% Payout=${String(f.payoutRatePct).padStart(5)}% Breach=${String(f.breachRatePct).padStart(5)}% WorstIntraDD=${String(f.worstIntrabarDdPct).padStart(5)}% WorstDay=${String(f.worstDailyDropPct).padStart(4)}% MedDays=${String(f.medianDaysToPass ?? '—').padStart(4)} EV=$${f.netEvUsd}`);
    }
  }

  console.log('\n--- TOP 12 QUALIFIED / HIGHEST READINESS BOTS ---');
  for (const a of valid.slice(0, 12)) {
    const reg = a.regular;
    const nos = a.nostro;
    console.log(
      `  [${String(a.readinessScore).padStart(3)}/100] ${a.symbol.padEnd(7)} ${a.tf.padEnd(2)} ${a.strategyId.padEnd(22)} ` +
      `OOS: ret=${String(reg.oos.totalReturnPct).padStart(6)}% PF=${String(reg.oos.profitFactor).padStart(4)} exp=${String(reg.oos.expectancyR).padStart(5)}R ` +
      `2xPF=${String(reg.stress2x.profitFactor).padStart(4)} MC95DD=${String(reg.monteCarlo.mc95DrawdownPct).padStart(5)}% ` +
      `| Reg=${reg.verdict.padEnd(17)} | Nos=${nos.verdict}`
    );
  }
  console.log('\nSaved:');
  console.log('  - data/research/strict-qualification.json');
  console.log('  - data/research/internal-brain-report.json');
  console.log('  - data/research/bot-connection-manifest.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
