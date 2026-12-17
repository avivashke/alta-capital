// Local 24/7 Brain learning step for the Base Server cron.
// - SQLite Brain Warehouse: backfill experiments, sync AI lessons, live stats
// - Cumulative Bayesian Brain Memory: live drift + laws + deterministic factory evolution every 4h
// - Mirrors discovered laws into state.aiLessons so every UI + cloud mirror shows the learning
// Pure math only (no LLM hallucination), same logic as runner/run.mjs.

import fs from 'node:fs';
import path from 'node:path';

export async function runBrainLearningStep(state, { spawnBot = null, log = () => {} } = {}) {
  const out = {
    ok: false,
    experiments: 0,
    lessonsSynced: 0,
    blueprints: 0,
    graduated: 0,
    generation: null,
    observations: 0,
    laws: 0,
    gannBrain: null,
    gannProven: 0,
    gannResearch: 0,
    gannBots: 0,
  };
  if (!state || typeof state !== 'object') return out;

  const dataDir = path.resolve(process.cwd(), 'data');
  const researchDir = path.join(dataDir, 'research');
  const brainMemFile = path.join(researchDir, 'brain-memory.json');
  const reportFile = path.join(researchDir, 'internal-brain-report.json');
  const canWriteFs = !process.env.NETLIFY && !process.env.CF_PAGES;

  // 1) SQLite Brain Warehouse
  try {
    const brain = await import('./brain_db.mjs');
    if (brain.isBrainDbAvailable()) {
      out.experiments = brain.backfillExperimentsFromHistory();
      if (Array.isArray(state.aiLessons) && state.aiLessons.length) {
        out.lessonsSynced = brain.syncAiLessonsToBrain(state.aiLessons);
      }
      state.brainDb = brain.getBrainStats();
    }
  } catch (err) {
    log(`[brain] sqlite brain step skipped: ${err.message}`);
  }

  // 2) Cumulative Brain Memory + Deterministic Factory
  try {
    const { ensureBrainMemory, updateBrainMemory, synthesizeInternalBrainReport } = await import('./src/internal_brain.js');
    let fileMem = null;
    try {
      if (fs.existsSync(brainMemFile)) fileMem = JSON.parse(fs.readFileSync(brainMemFile, 'utf8'));
    } catch { /* fall back to state */ }
    let brainMem = ensureBrainMemory(fileMem || state.brainMemory || null);
    // Local file may lag behind the synced state snapshot (e.g. after an update); keep the richer one.
    if (state.brainMemory && (Number(state.brainMemory.totalObservations) || 0) > (Number(brainMem.totalObservations) || 0)) {
      brainMem = ensureBrainMemory(state.brainMemory);
    }

    // Mirror existing Brain laws into state.aiLessons before evolving
    if (Array.isArray(brainMem.autoDiscoveredLaws) && brainMem.autoDiscoveredLaws.length) {
      state.aiLessons = Array.isArray(state.aiLessons) ? state.aiLessons : [];
      const seen = new Set(state.aiLessons.map((l) => l.id || l.title));
      for (const law of brainMem.autoDiscoveredLaws) {
        if (!law?.title || seen.has(law.id) || seen.has(law.title)) continue;
        state.aiLessons.unshift({
          id: law.id || `brain_${Date.now()}`,
          at: Date.now(),
          source: 'internal_brain',
          kind: law.kind || 'bayesian_law',
          title: law.title,
          detail: law.detail || '',
        });
        seen.add(law.id || law.title);
      }
      if (state.aiLessons.length > 300) state.aiLessons.length = 300;
    }

    const factoryResults = [];
    let brainLabStep = null;
    const lastFactoryAt = Number(state.deterministicFactoryLastAt) || 0;
    if (Date.now() - lastFactoryAt > 4 * 3600_000) {
      try {
        const { buildAutonomousBlueprints, evolveBotToProfitability } = await import('./src/deterministic_research_factory.js');
        const { getCandles } = await import('./src/market.js');
        const bps = buildAutonomousBlueprints({
          collectedIdeas: state.ideas || [],
          existingAudits: [],
          availableMarkets: ['BTCUSDT_1d', 'ETHUSDT_1d', 'SOLUSDT_1d', 'NVDA_1d', 'SPY_1d', 'AAPL_1d', 'QQQ_1d', 'MSFT_1d'],
          maxBlueprints: 4,
          brainMemory: brainMem,
        });
        out.blueprints = bps.length;
        let graduatedCount = 0;
        for (const bp of bps) {
          try {
            const candles = await getCandles(bp.symbol, bp.tf, { limit: 2500, force: false }).catch(() => null);
            if (!candles?.length || candles.__synthetic || candles.length < 300) continue;
            const ev = evolveBotToProfitability({ blueprint: bp, candles, holdoutFrac: 0.25, brainMemory: brainMem });
            factoryResults.push(ev);
            if (ev.graduated) {
              graduatedCount += 1;
              out.graduated += 1;
              const hash = ev.evolutionSummary?.evidenceHash || '';
              state.events = state.events || [];
              state.events.unshift({
                at: Date.now(),
                level: 'ok',
                actor: '🏭 מפעל מחקר (ללא AI)',
                text: `בוט עבר הוכחה קשיחה (${ev.status}): ${ev.name} · Holdout +${ev.evolutionSummary?.finalHoldoutPct ?? 0}% · Stability ${ev.evolutionSummary?.stabilityPct ?? 0}% [${hash}]`,
              });
              if (state.events.length > 350) state.events.length = 350;
              if (spawnBot && !(state.desks || []).some((d) => d.id === ev.botId)) {
                const factoryDesks = (state.desks || []).filter((d) => d.source === 'deterministic_factory');
                if (factoryDesks.length < 4) {
                  await spawnBot({
                    deskId: ev.botId,
                    label: ev.name,
                    symbol: ev.symbol,
                    tf: ev.tf,
                    strategyId: ev.strategyId,
                    params: ev.winningParams,
                    source: 'deterministic_factory',
                  }).catch((e) => log(`[brain] spawn failed: ${e.message}`));
                }
              }
            }
          } catch (err) {
            log(`[brain] blueprint failed: ${err.message}`);
          }
        }
        state.deterministicFactoryLastAt = Date.now();
        log(`[brain] Deterministic Factory: evolved ${bps.length} blueprints · ${graduatedCount} graduated`);
      } catch (err) {
        log(`[brain] factory skipped: ${err.message}`);
      }
    }

    // Continuous Inner-Brain Lab: test strategies on real SQLite-cached candles, trash failing
    // ones, upload graduates as $10k → $100k Bot Entities and heal failing desks.
    try {
      const { runEntityBrainStep } = await import('./src/bot_entity_engine.mjs');
      brainLabStep = await runEntityBrainStep(state, {
        budgetMs: Number(process.env.BRAIN_ENGINE_BUDGET_MS) || 120000,
        maxTests: Number(process.env.BRAIN_ENGINE_MAX_TESTS) || 8,
        maxHeal: Number(process.env.BRAIN_ENGINE_MAX_HEAL) || 3,
        brainMemory: brainMem,
        log,
      });
      if (Array.isArray(brainLabStep.results)) factoryResults.push(...brainLabStep.results);
      out.brainLab = brainLabStep.lab || null;
      out.tested = brainLabStep.tested;
      out.promoted = brainLabStep.promoted;
      out.trashed = brainLabStep.trashed;
      out.entitiesActive = brainLabStep.entitiesActive;
      out.entitiesGoal = brainLabStep.entitiesGoal;
      out.healed = brainLabStep.healed;
      out.provedUnprofitable = brainLabStep.provedUnprofitable;
      log(`[brain] Inner-Brain Lab: tested=${brainLabStep.tested} promoted=${brainLabStep.promoted} trashed=${brainLabStep.trashed} entities=${brainLabStep.entitiesActive}(${brainLabStep.entitiesGoal}🎯) healed=${brainLabStep.healed} provedUnprofitable=${brainLabStep.provedUnprofitable} warehouse+${brainLabStep.warehouseRefreshed}`);
    } catch (err) {
      log(`[brain] inner-brain lab skipped: ${err.message}`);
    }

    // Gann Brain: prove Gann/Jenkins theories on real data, research web + YouTube (Michael
    // Jenkins first) and turn proven configurations into Gann bots that go on air.
    try {
      const { runGannBrainStep } = await import('./src/gann_brain.mjs');
      const gannStep = await runGannBrainStep(state, {
        spawnBot,
        budgetMs: Number(process.env.GANN_BRAIN_BUDGET_MS) || 90000,
        maxProofSeries: Number(process.env.GANN_BRAIN_MAX_SERIES) || 4,
        maxBotTests: Number(process.env.GANN_BRAIN_MAX_TESTS) || 2,
        log,
      });
      out.gannBrain = gannStep.summary?.totals || null;
      out.gannProven = gannStep.proof?.proven || 0;
      out.gannResearch = gannStep.research?.items || 0;
      out.gannBots = gannStep.bots?.graduated || 0;
      log(`[brain] Gann Brain: proof series+${gannStep.proof?.series || 0} proven+${gannStep.proof?.proven || 0} · research items ${gannStep.research?.items || 0} · bots queued+${gannStep.bots?.queued || 0} tested ${gannStep.bots?.tested || 0} graduated ${gannStep.bots?.graduated || 0} live ${gannStep.bots?.live || 0}`);
    } catch (err) {
      log(`[brain] gann brain skipped: ${err.message}`);
    }

    // Copy-Trader Brain: split the best real lead traders into day / swing, keep a data
    // store per trader, discover their patterns and build mimic bots that go to live testing.
    try {
      const { runCopyTraderBrainStep } = await import('./src/copy_trader_brain.mjs');
      const copyStep = await runCopyTraderBrainStep(state, {
        budgetMs: Number(process.env.COPY_BRAIN_BUDGET_MS) || 120000,
        maxTraders: Number(process.env.COPY_BRAIN_MAX_TRADERS) || 12,
        log,
      });
      out.copyTraderBrain = copyStep.summary || null;
      out.copyTraders = copyStep.summary?.synced || 0;
      out.copyDay = copyStep.summary?.day || 0;
      out.copySwing = copyStep.summary?.swing || 0;
      out.copyLiveTesting = copyStep.summary?.liveTesting || 0;
      out.copyProven = copyStep.summary?.proven || 0;
    } catch (err) {
      log(`[brain] copy trader brain skipped: ${err.message}`);
    }

    // Always update cumulative Brain Memory from live/paper trades + new evolutions
    brainMem = updateBrainMemory({
      memory: brainMem,
      factoryResults,
      strictAudits: [],
      appState: state,
    });
    state.brainMemory = {
      generation: brainMem.generation,
      totalObservations: brainMem.totalObservations,
      updatedAt: brainMem.updatedAt,
      autoDiscoveredLaws: brainMem.autoDiscoveredLaws,
      liveDrift: brainMem.liveDrift,
    };
    out.generation = brainMem.generation;
    out.observations = brainMem.totalObservations;
    out.laws = (brainMem.autoDiscoveredLaws || []).length;

    // Mirror newly discovered laws into state.aiLessons
    if (Array.isArray(brainMem.autoDiscoveredLaws) && brainMem.autoDiscoveredLaws.length) {
      state.aiLessons = Array.isArray(state.aiLessons) ? state.aiLessons : [];
      const seen = new Set(state.aiLessons.map((l) => l.id || l.title));
      for (const law of brainMem.autoDiscoveredLaws) {
        if (!law?.title || seen.has(law.id) || seen.has(law.title)) continue;
        state.aiLessons.unshift({
          id: law.id || `brain_${Date.now()}`,
          at: Date.now(),
          source: 'internal_brain',
          kind: law.kind || 'bayesian_law',
          title: law.title,
          detail: law.detail || '',
        });
        seen.add(law.id || law.title);
      }
      if (state.aiLessons.length > 300) state.aiLessons.length = 300;
    }

    // Persist brain memory + refresh internal brain report so AI prompts read latest laws
    try {
      if (canWriteFs) {
        fs.mkdirSync(researchDir, { recursive: true });
        fs.writeFileSync(brainMemFile, JSON.stringify(brainMem, null, 2));
      }
    } catch (err) {
      log(`[brain] brain-memory.json not written: ${err.message}`);
    }
    try {
      const qualFile = path.join(researchDir, 'strict-qualification.json');
      const prevQual = fs.existsSync(qualFile) ? JSON.parse(fs.readFileSync(qualFile, 'utf8')) : { audits: [] };
      const report = synthesizeInternalBrainReport({
        strictAudits: prevQual?.audits || [],
        researchState: null,
        verdict: null,
        aiLessons: state.aiLessons || [],
        brainMemory: brainMem,
      });
      if (canWriteFs) {
        fs.mkdirSync(researchDir, { recursive: true });
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
      }
    } catch (err) {
      log(`[brain] report refresh skipped: ${err.message}`);
    }

    // Sync laws + full lesson list to the SQLite lessons table once more
    try {
      const brain = await import('./brain_db.mjs');
      if (brain.isBrainDbAvailable()) {
        out.lessonsSynced = Math.max(out.lessonsSynced, brain.syncAiLessonsToBrain(state.aiLessons || []));
        try { brain.optimizeBrainDb?.({ aggressive: false }); } catch { /* ignore */ }
        state.brainDb = brain.getBrainStats();
      }
    } catch { /* ignore */ }

    out.ok = true;
  } catch (err) {
    log(`[brain] memory step failed: ${err.message}`);
  }
  return out;
}
