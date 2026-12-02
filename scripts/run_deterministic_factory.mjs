#!/usr/bin/env node
// Zero-Hallucination Autonomous Research, Intelligence Collection & Bot Evolution Factory
//
// Pipeline (100% deterministic mathematics — ZERO LLM/AI in proof or promotion):
//   1. Harvest fresh public quantitative intel from GitHub + arXiv q-fin (with graceful fallback)
//      and parse deterministically into structured Strategy Blueprints (safe timeframes 4h/1d only).
//   2. Fetch REAL multi-year OHLCV bars across 8 liquid markets (BTC, ETH, SOL, NVDA, SPY, AAPL, QQQ, MSFT).
//   3. Combine Auto-Heal near-miss Shadow bots + fresh Intel Blueprints + Frontier discoveries.
//   4. Evolve each candidate strictly on the 75% Train Slice (Gen 0 Baseline → Gen 1 Filters → Gen 2 ±20% Params)
//      then verify ONCE on the LOCKED 25% Holdout Vault + ±15% Parameter Neighbor Stability + 7-Gate Strict Reality Proof.
//   5. Promote ONLY mathematically graduated bots (with reproducible `evidenceHash`) into:
//      - data/research/deterministic-factory.json
//      - data/research/strict-qualification.json
//      - data/research/internal-brain-report.json
//      - data/research/bot-connection-manifest.json

import fs from 'node:fs';
import { getCandles } from '../src/market.js';
import { guessStrategy, guessSymbol, guessTimeframe, extractFilterHints, scoreIdeaQuality } from '../src/research.js';
import { evolveBotToProfitability, buildAutonomousBlueprints } from '../src/deterministic_research_factory.js';
import { auditMultiAssetNostroBook } from '../src/strict_reality_proof.js';
import { synthesizeInternalBrainReport, buildStrictConnectionManifest, ensureBrainMemory, updateBrainMemory } from '../src/internal_brain.js';

const FACTORY_MARKETS = [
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

async function harvestLivePublicIntel() {
  const ideas = [];
  const sources = { github: 0, arxiv: 0 };

  // 1) Live arXiv q-fin (Quantitative Finance — Trading & Market Microstructure / Portfolio Management)
  try {
    const url = 'https://export.arxiv.org/api/query?search_query=cat:q-fin.TR+OR+cat:q-fin.PM&sortBy=submittedDate&sortOrder=descending&max_results=12';
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const xml = await res.text();
      const entries = xml.split('<entry>').slice(1);
      for (const raw of entries) {
        const title = (raw.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/\s+/g, ' ').trim();
        const summary = (raw.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').replace(/\s+/g, ' ').trim();
        const link = (raw.match(/<id>([\s\S]*?)<\/id>/)?.[1] || '').trim();
        if (!title) continue;
        const hay = `${title} ${summary}`;
        const strategy = guessStrategy(hay) || 'horizon_alignment';
        const symbol = guessSymbol(hay);
        const tf = guessTimeframe(hay);
        const filterHints = extractFilterHints(hay);
        const item = {
          title,
          url: link,
          desc: summary.slice(0, 180),
          source: 'arXiv q-fin',
          strategy,
          symbol,
          timeframe: tf,
          filterHints,
          blueprint: { symbol, tf, strategyId: strategy, filterHints, source: 'arXiv q-fin', title, url: link },
        };
        item.qualityScore = scoreIdeaQuality(item);
        ideas.push(item);
        sources.arxiv += 1;
      }
    }
  } catch (err) {
    console.warn(`[factory] arXiv harvest skipped: ${err.message}`);
  }

  // 2) Live GitHub Quantitative & Gann Strategy Repos
  const ghQueries = ['quant trading strategy walk forward', 'wd gann square of 9 trading', 'volatility breakout momentum strategy'];
  for (const q of ghQueries) {
    try {
      const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=5`;
      const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'AltaCapital-DeterministicFactory' };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(url, { headers, signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) continue;
      const json = await res.json();
      for (const repo of json.items || []) {
        const hay = `${repo.name} ${repo.description || ''} ${(repo.topics || []).join(' ')}`;
        const strategy = guessStrategy(hay) || 'vol_breakout';
        const symbol = guessSymbol(hay);
        const tf = guessTimeframe(hay);
        const filterHints = extractFilterHints(hay);
        const item = {
          title: repo.full_name,
          url: repo.html_url,
          desc: (repo.description || '').slice(0, 180),
          source: 'GitHub',
          stars: repo.stargazers_count,
          strategy,
          symbol,
          timeframe: tf,
          filterHints,
          blueprint: { symbol, tf, strategyId: strategy, filterHints, source: 'GitHub', title: repo.full_name, url: repo.html_url },
        };
        item.qualityScore = scoreIdeaQuality(item);
        ideas.push(item);
        sources.github += 1;
      }
    } catch (err) {
      console.warn(`[factory] GitHub harvest (${q}) skipped: ${err.message}`);
    }
  }

  return { ideas, sources };
}

async function fetchRealMarkets() {
  const map = new Map();
  for (const m of FACTORY_MARKETS) {
    const key = `${m.symbol}_${m.tf}`;
    process.stdout.write(`[factory] Fetching REAL candles ${m.symbol} ${m.tf}... `);
    try {
      const candles = await getCandles(m.symbol, m.tf, { limit: m.limit, force: true });
      if (!candles?.length || candles.__synthetic) {
        console.log(`SKIPPED (synthetic=${!!candles?.__synthetic})`);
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
  const maxBlueprints = Math.max(8, Math.min(40, Number(process.argv.find((a) => a.startsWith('--max='))?.split('=')[1]) || 24));

  console.log('=== ZERO-HALLUCINATION DETERMINISTIC RESEARCH & BOT EVOLUTION FACTORY ===');
  const intel = await harvestLivePublicIntel();
  console.log(`[factory] Harvested live intel: ${intel.ideas.length} ideas (arXiv q-fin=${intel.sources.arxiv}, GitHub=${intel.sources.github})`);

  const candleMap = await fetchRealMarkets();
  if (!candleMap.size) {
    console.error('[factory] No real candles fetched — aborting.');
    process.exit(1);
  }

  const prevQual = readJsonSafe('data/research/strict-qualification.json', { audits: [] });
  const prevBrainMemory = ensureBrainMemory(readJsonSafe('data/research/brain-memory.json', null));
  const appState = readJsonSafe('data/state.json', {});
  const researchState = readJsonSafe('data/research/state.json', null);
  const verdict = readJsonSafe('data/research/verdict.json', null);

  console.log(`[brain] Loaded cumulative Brain Memory: Gen #${prevBrainMemory.generation} · ${prevBrainMemory.totalObservations} observations · ${Object.keys(prevBrainMemory.graveyardMemory || {}).length} tracked combos`);

  const combinedIdeas = [...intel.ideas, ...(appState?.ideas || [])];
  const blueprints = buildAutonomousBlueprints({
    collectedIdeas: combinedIdeas,
    existingAudits: prevQual?.audits || [],
    availableMarkets: Array.from(candleMap.keys()),
    maxBlueprints,
    brainMemory: prevBrainMemory,
  });

  console.log(`\n[factory] Evolving ${blueprints.length} Brain-prioritized blueprints (75% Train ONLY → Locked 25% Holdout + ±15% Stability + 7-Gate Strict Proof)...`);
  const results = [];
  let totalEvaluations = 0;

  for (const bp of blueprints) {
    const candles = candleMap.get(`${bp.symbol}_${bp.tf}`);
    if (!candles) continue;
    const res = evolveBotToProfitability({ blueprint: bp, candles, holdoutFrac: 0.25, brainMemory: prevBrainMemory });
    results.push(res);
    totalEvaluations += res.evaluationsRun || 0;
    const ev = res.evolutionSummary || {};
    const icon = res.status === 'GRADUATED_EVOLVED' ? '🏆' : res.status === 'GRADUATED_BASELINE' ? '✅' : '⛔';
    console.log(
      `  ${icon} ${res.symbol.padEnd(7)} ${res.strategyId.padEnd(22)} [${res.status.padEnd(21)}] ` +
      `Score:${String(ev.baselineReadiness).padStart(2)}→${String(ev.finalReadiness).padStart(2)} ` +
      `Holdout25%:${String(ev.finalHoldoutPct).padStart(6)}% ` +
      `Stab±15%:${String(ev.stabilityPct).padStart(3)}% ` +
      `2xPF:${String(ev.finalStress2xPf).padStart(4)} ` +
      `(${res.source}) ${ev.evidenceHash || ''}`
    );
  }

  const graduated = results.filter((r) => r.graduated);
  const graduatedEvolved = results.filter((r) => r.status === 'GRADUATED_EVOLVED');
  const graduatedBaseline = results.filter((r) => r.status === 'GRADUATED_BASELINE');
  const rejected = results.filter((r) => !r.graduated);

  // Merge graduated factory bots into strict-qualification.json, re-audit Diversified Multi-Asset Nostro Book,
  // and refresh internal-brain-report.json + bot-connection-manifest.json!
  const mergedById = new Map();
  for (const a of (prevQual?.audits || [])) {
    if (a?.ok && a.botId) mergedById.set(a.botId, a);
  }
  for (const g of graduated) {
    if (g.strictAudit?.ok) {
      g.strictAudit.source = `factory:${g.status}`;
      g.strictAudit.factoryEvolution = g.evolutionSummary;
      mergedById.set(g.strictAudit.botId, g.strictAudit);
    }
  }
  const mergedAudits = Array.from(mergedById.values()).sort((a, b) => (b.readinessScore || 0) - (a.readinessScore || 0));

  // CLOSED-LOOP LEARNING: Update persistent Brain Memory from this run's factory results, strict audits & live trades!
  const updatedBrainMemory = updateBrainMemory({
    memory: prevBrainMemory,
    factoryResults: results,
    strictAudits: mergedAudits,
    appState,
  });

  // Audit truly diversified Multi-Asset Nostro Book (max 1 leg per symbol, max 3 crypto legs, volTarget ON)
  const bookCandidates = mergedAudits.filter((a) => a.regular?.verdict === 'QUALIFIED_LIVE' && a.regular?.stress2x?.survives);
  const nostroBook = auditMultiAssetNostroBook({
    legs: bookCandidates,
    candleMap,
    riskPerLeg: 0.0085,
    maxLegs: 8,
  });

  const brainReport = synthesizeInternalBrainReport({
    strictAudits: mergedAudits,
    researchState,
    verdict,
    aiLessons: appState?.aiLessons || [],
    brainMemory: updatedBrainMemory,
  });
  brainReport.nostroBook = nostroBook;
  brainReport.factoryStats = {
    lastRunAt: new Date().toISOString(),
    learningGeneration: updatedBrainMemory.generation,
    intelHarvested: intel.ideas.length,
    blueprintsEvolved: results.length,
    evaluationsRun: totalEvaluations,
    graduatedTotal: graduated.length,
    graduatedEvolved: graduatedEvolved.length,
    graduatedBaseline: graduatedBaseline.length,
    rejectedByRealityGate: rejected.length,
    zeroAiHallucinationEnforced: true,
  };
  if (nostroBook?.ok) {
    brainReport.executiveSummary.nostroBookQualified = !!nostroBook.qualified;
    brainReport.executiveSummary.nostroBookFirms = nostroBook.compatibleFirms || [];
  }

  const manifest = buildStrictConnectionManifest(mergedAudits);
  manifest.nostroBook = nostroBook;

  const factoryReport = {
    version: '1.1-zero-hallucination+cumulative-brain',
    generatedAt: new Date().toISOString(),
    learningGeneration: updatedBrainMemory.generation,
    durationMs: Date.now() - startedAt,
    zeroAiHallucinationGuardrails: [
      'ללא LLM/AI בתהליך ההוכחה, הציון או הקידום — מתמטיקה דטרמיניסטית בלבד',
      'נתוני שוק אמיתיים בלבד (OKX / Yahoo Finance) — חסימה מוחלטת של נתוני הדגמה',
      'פיצול 75% אימון / 25% Holdout נעול (האבולוציה לעולם לא רואה את ה-25% האחרונים)',
      'בדיקת יציבות שכנים ±15% על כל פרמטר (נדרש ≥65% שכנים רווחיים למניעת Overfitting)',
      'ביצוע אמיתי: פתיחת נר הבא + פערי Gap בסטופ + סליפג׳ + מימון לילה + מבחן עומס ×2',
      'למידה מצטברת בייסיאנית (UCB1 + משקלי מוטציות + השהיית מבוי סתום)',
    ],
    intelCollected: {
      total: intel.ideas.length,
      sources: intel.sources,
      topIdeas: intel.ideas.slice(0, 12).map((i) => ({
        title: i.title,
        source: i.source,
        url: i.url,
        strategy: i.strategy,
        symbol: i.symbol,
        timeframe: i.timeframe,
        qualityScore: i.qualityScore,
      })),
    },
    summary: {
      blueprintsEvolved: results.length,
      evaluationsRun: totalEvaluations,
      graduatedTotal: graduated.length,
      graduatedEvolved: graduatedEvolved.length,
      graduatedBaseline: graduatedBaseline.length,
      rejectedCount: rejected.length,
      graduationRatePct: results.length ? Math.round((graduated.length / results.length) * 100) : 0,
    },
    graduatedBots: graduated.map(({ strictAudit, ...rest }) => ({
      ...rest,
      readinessScore: strictAudit?.readinessScore ?? 0,
      oosMetrics: strictAudit?.regular?.oos || null,
      stress2x: strictAudit?.regular?.stress2x || null,
      monteCarlo: strictAudit?.regular?.monteCarlo || null,
      antiHallucination: strictAudit?.antiHallucination || null,
      regularBroker: strictAudit?.regularBroker || null,
    })),
    rejectedGraveyard: rejected.slice(0, 20).map(({ strictAudit, ...rest }) => ({
      ...rest,
      readinessScore: strictAudit?.readinessScore ?? 0,
    })),
    nostroBook,
  };

  const qualificationPayload = {
    ...(prevQual || {}),
    version: '2.2-strict-reality+cumulative-brain',
    generatedAt: new Date().toISOString(),
    summary: brainReport.executiveSummary,
    nostroBook,
    audits: mergedAudits,
  };

  fs.mkdirSync('data/research', { recursive: true });
  fs.writeFileSync('data/research/brain-memory.json', JSON.stringify(updatedBrainMemory, null, 2));
  fs.writeFileSync('data/research/deterministic-factory.json', JSON.stringify(factoryReport, null, 2));
  fs.writeFileSync('data/research/strict-qualification.json', JSON.stringify(qualificationPayload, null, 2));
  fs.writeFileSync('data/research/internal-brain-report.json', JSON.stringify(brainReport, null, 2));
  fs.writeFileSync('data/research/bot-connection-manifest.json', JSON.stringify(manifest, null, 2));

  console.log(`\n=== CUMULATIVE BRAIN GEN #${updatedBrainMemory.generation} COMPLETE ===`);
  console.log(`Cumulative Observations: ${updatedBrainMemory.totalObservations} | Active Cooldowns: ${brainReport.cumulativeLearning?.activeCooldowns?.length || 0} | Discovered Laws: ${updatedBrainMemory.autoDiscoveredLaws.length}`);
  console.log(`Blueprints Evolved: ${results.length} | Backtests Run: ${totalEvaluations} | Duration: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  console.log(`🏆 Graduated Evolved : ${graduatedEvolved.length} | ✅ Graduated Baseline: ${graduatedBaseline.length} | ⛔ Rejected: ${rejected.length}`);
  console.log(`📊 Total Qualified Regular Live Fleet: ${brainReport.executiveSummary.qualifiedRegularCount}`);
  for (const law of updatedBrainMemory.autoDiscoveredLaws) {
    console.log(`  🧠 ${law.title}`);
  }
  if (nostroBook?.ok) {
    console.log(`\n=== DIVERSIFIED MULTI-ASSET NOSTRO BOOK (${nostroBook.legs.length} LEGS · max 1/symbol, max 3 crypto) ===`);
    console.log(`Verdict: ${nostroBook.label} | Combined Return: +${nostroBook.combinedMetrics.totalReturnPct}% | PF: ${nostroBook.combinedMetrics.profitFactor} | Trades: ${nostroBook.combinedMetrics.trades}`);
    console.log(`Legs: ${nostroBook.legs.map((l) => `${l.symbol}:${l.strategyId}`).join(' + ')}`);
    for (const f of nostroBook.firms) {
      console.log(`  ${f.qualified ? '🏆' : '⚠️'} ${f.firmName.padEnd(44)} Pass=${String(f.passRatePct).padStart(5)}% Breach=${String(f.breachRatePct).padStart(5)}% WorstIntraDD=${String(f.worstIntrabarDdPct).padStart(5)}% WorstDay=${String(f.worstDailyDropPct).padStart(4)}% MedDays=${String(f.medianDaysToPass ?? '—').padStart(4)} EV=$${f.netEvUsd}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
