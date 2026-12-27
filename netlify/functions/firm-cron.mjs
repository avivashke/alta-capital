// Netlify Scheduled Function & API Endpoint: /api/firm-cron (/.netlify/functions/firm-cron)
// Runs every 15 minutes on Netlify (or on-demand from the dashboard) to:
// 1. Load state from the database
// 2. Build the AI Model Pool + Cloudflare Worker proxies
// 3. Run the AI Director to focus optimization & strategy selection
// 4. Execute walk-forward optimization cycles on the trading desks
// 5. Update paper trading positions & promote validated dry-run strategies
// 6. Save all updated state, published versions, trades, and cycle logs to the database

import path from 'node:path';
import { installFileStorage } from '../../runner/localstorage.mjs';
import { handleDbRequest } from './db.mjs';
import { handleTradersRequest } from './traders.mjs';

const STORAGE_KEY = 'alta-capital-firm-v1';

export async function runFirmCronJob({ cycles = 2, deep = false, onProgress = null } = {}) {
  const started = Date.now();
  const dataDir = path.resolve(process.cwd(), 'data');
  installFileStorage({
    cacheFile: '/tmp/alta-localstorage.json',
    seedFile: path.join(dataDir, 'state.json'),
    key: STORAGE_KEY,
  });

  const { store } = await import('../../src/store.js');
  const firm = await import('../../src/firm.js');
  const ai = await import('../../src/ai.js');
  const { buildPoolFromEnv, mergePoolUsage } = await import('../../src/keypool.js');
  const { mergeFirmStates } = await import('../../src/state_merge.js');

  store.load();

  // Pull latest state from DB & merge non-destructively
  const pulled = await handleDbRequest('GET', { action: 'pull' });
  if (pulled?.state && Array.isArray(pulled.state.desks) && pulled.state.desks.length) {
    const merged = mergeFirmStates(store.state, pulled.state);
    store.state = {
      ...store.state,
      ...merged,
      settings: { ...store.state.settings, ...(pulled.state.settings || {}) },
    };
    store.markReloaded();
  }
  store.ensureTeam();
  store.ensureCloudflareProxy();
  firm.ensureDeskFields();
  firm.rehydratePaperPortfolio();

  // Register the local models this host really serves (Ollama / LM Studio), so the pool
  // is evidence from the machine and not a guess. The status is saved to state.localAi
  // so the remote UI shows the real engine state instead of a blocked localhost probe.
  store.state.localAi = { ok: false, gpu: false, models: [], engines: [], checkedAt: Date.now() };
  try {
    const { discoverLocalAiModels, syncLocalModelsToPool } = await import('../../src/local_ai.js');
    const localFound = await discoverLocalAiModels();
    const ollamaModels = (localFound?.models || []).filter((m) => m.engine === 'ollama').map((m) => m.model);
    const ollamaEng = (localFound?.engines || []).find((e) => e.engine === 'ollama');
    store.state.localAi = {
      ok: !!localFound?.ok && ollamaModels.length > 0,
      gpu: !!(ollamaEng?.gpuAccelerated),
      models: ollamaModels,
      engines: (localFound?.engines || []).map((e) => ({ engine: e.engine, label: e.label, gpuAccelerated: !!e.gpuAccelerated, count: e.count || 0 })),
      checkedAt: Date.now(),
    };
    if (localFound.ok && localFound.models.length) syncLocalModelsToPool(store.state, localFound.models);
  } catch { /* no local AI engine on this host */ }

  // Merge environment model pool if configured on Netlify
  const envPool = buildPoolFromEnv(process.env);
  if (envPool.length) {
    mergePoolUsage(store.state, envPool);
    const existingGateways = (store.state.settings.pool?.entries || []).filter((e) => e.provider === 'gateway');
    // Keep the discovered local models: replacing the pool with the env list deleted the
    // GPU host's own entry on every cycle.
    const existingLocal = (store.state.settings.pool?.entries || []).filter((e) => e.provider === 'ollama');
    const seenEntry = new Set();
    const entries = [...existingGateways, ...existingLocal, ...envPool].filter((e) => {
      const key = `${e.provider}|${e.baseUrl || ''}|${e.model || ''}`;
      if (seenEntry.has(key)) return false;
      seenEntry.add(key);
      return true;
    });
    store.state.settings.pool = { entries, updatedAt: Date.now() };
  }

  let aiResult = null;
  try {
    aiResult = await ai.runAiDirector({ useFallback: true });
  } catch (err) {
    aiResult = { ok: false, reason: err.message };
  }

  // Warm Hybrid AI Utilization Pack (every 15-min cycle):
  // Consistently exercises BOTH the free cloud token pool (Groq/Gemini/OpenRouter/WorkersAI/NVIDIA/Z.ai)
  // AND local Intel Arc Ollama so every free daily allowance stays warm & produces real desk improvements.
  let aiWarmPack = { deskDiag: null, localPulse: null };
  try {
    const { analyzeDeskWithFreeAi } = await import('../../src/ai_learning.js');
    const { chatDetailed, ollamaConfigured } = await import('../../src/llm.js');
    // 1) Deep AI root-cause diagnostic on the weakest / stalest active desk (rotates onto next free cloud/Ollama model)
    const activeDesks = (store.state.desks || []).filter((d) => d.status === 'live' || d.status === 'dry-run' || d.status === 'optimizing');
    const targetDesk = [...activeDesks].sort((a, b) => {
      const staleA = Number(a.lastAiDiagnosticAt) || 0;
      const staleB = Number(b.lastAiDiagnosticAt) || 0;
      if (staleA !== staleB) return staleA - staleB;
      return (Number(a.oosMetrics?.returnPct) || 0) - (Number(b.oosMetrics?.returnPct) || 0);
    })[0];
    if (targetDesk) {
      const diag = await analyzeDeskWithFreeAi(targetDesk, store.state).catch((e) => ({ ok: false, error: e.message }));
      targetDesk.lastAiDiagnosticAt = Date.now();
      aiWarmPack.deskDiag = { deskId: targetDesk.id, ok: !!diag?.ok, provider: diag?.provider || null, model: diag?.model || null };
    }
    // 2) Local Intel Arc Ollama concise Risk & Regime Pulse (keeps qwen3 hot in GPU VRAM + zero-cost synergy)
    if (ollamaConfigured(store.state)) {
      const mainBook = store.state.portfolioHub?.books?.main_50k;
      const eq = Math.round(Number(mainBook?.stats?.equity) || 50000);
      const dd = Number(mainBook?.stats?.ddPct) || 0;
      const openCnt = Object.keys(mainBook?.pf?.positions || {}).length;
      const liveCnt = (store.state.desks || []).filter((d) => d.status === 'live').length;
      const pulse = await chatDetailed({
        system: 'אתה קצין סיכונים כמותי ב-Alta Capital. השב ב-2 משפטים תמציתיים בעברית בלבד על מצב התיק והסיכון.',
        messages: [{ role: 'user', content: `תיק ראשי: $${eq}, DD: ${dd}%, פוזיציות פתוחות: ${openCnt}, שולחנות חיים: ${liveCnt}, החלטת CIO אחרונה: ${aiResult?.plan?.rationale || 'בדיקה שוטפת'}.` }],
        maxTokens: 180,
        preferLocal: true,
        preferWeb: false,
      }).catch((e) => ({ ok: false, error: e.message }));
      if (pulse?.text) {
        store.state.aiBriefing = {
          at: Date.now(),
          provider: pulse.provider,
          model: pulse.model,
          label: pulse.label,
          text: String(pulse.text).slice(0, 500),
        };
        aiWarmPack.localPulse = { ok: true, provider: pulse.provider, model: pulse.model };
      }

      // 3) Local Ollama learning from desk data: compact numeric brief → saved lesson.
      if (targetDesk) {
        const oos = targetDesk.oosMetrics || {};
        const is = targetDesk.metrics || {};
        const brief = `Desk ${targetDesk.symbol} ${targetDesk.tf} | strategy ${targetDesk.strategyId} | IS return ${is.returnPct ?? 0}% | OOS return ${oos.returnPct ?? 0}% | PF ${oos.profitFactor ?? 0} | trades ${oos.trades ?? 0} | win ${Math.round((oos.winRate || 0) * 100)}% | maxDD ${oos.maxDrawdownPct ?? 0}% | params ${JSON.stringify(targetDesk.params || {})}`;
        const lessonRes = await chatDetailed({
          system: 'אתה אנליסט כמותי ב-Alta Capital. כתוב משפט אחד בעברית עם לקח מעשי לשיפור האסטרטגיה, על בסיס המספרים בלבד. החזר טקסט פשוט בלי JSON.',
          messages: [{ role: 'user', content: brief }],
          maxTokens: 140,
          preferLocal: true,
          preferWeb: false,
        }).catch(() => null);
        const lessonText = String(lessonRes?.text || '').trim().slice(0, 250);
        if (lessonText) {
          store.state.aiLessons = Array.isArray(store.state.aiLessons) ? store.state.aiLessons : [];
          const dup = store.state.aiLessons.some((l) => l.source === 'ollama_local' && l.lessonLearned === lessonText);
          if (!dup) {
            store.state.aiLessons.unshift({
              id: `lesson_ollama_${Date.now()}`,
              source: lessonRes.isLocal ? 'ollama_local' : 'ai_pair',
              deskId: targetDesk.id,
              deskLabel: targetDesk.label,
              symbol: targetDesk.symbol,
              tf: targetDesk.tf,
              strategyId: targetDesk.strategyId,
              diagnostic: lessonText,
              lessonLearned: lessonText,
              provider: lessonRes.provider || 'ollama',
              model: lessonRes.model || null,
              isLocal: !!lessonRes.isLocal,
              at: Date.now(),
            });
            if (store.state.aiLessons.length > 300) store.state.aiLessons.length = 300;
          }
          aiWarmPack.ollamaLesson = { ok: true, isLocal: !!lessonRes.isLocal, provider: lessonRes.provider, model: lessonRes.model };
        }
      }
    }
  } catch (err) {
    aiWarmPack.error = err.message;
  }

  const summary = [];
  for (let i = 0; i < cycles; i++) {
    const desk = firm.nextDesk(store.state);
    try {
      const result = await firm.runDeskCycle(desk, { deep: deep && i === 0 });
      store.state.stats.cycles = (store.state.stats.cycles || 0) + 1;
      store.state.lastTickAt = Date.now();
      if (typeof onProgress === 'function') {
        try {
          onProgress({ cycles: store.state.stats.cycles || 0, lastTickAt: store.state.lastTickAt });
        } catch { /* progress must never break the cycle */ }
      }
      const cycleLog = {
        id: `cyc_${Date.now()}_${i}`,
        desk_id: desk.id,
        symbol: desk.symbol,
        tf: desk.tf,
        strategy_id: desk.strategyId,
        ok: !!result?.ok,
        published: !!result?.published,
        version: desk.version || null,
        oos_return: desk.oosMetrics?.returnPct ?? null,
        robustness: desk.assessment?.robustness ?? null,
        ai_provider: aiResult?.provider || aiResult?.source || null,
        ai_model: aiResult?.model || null,
        created_at: new Date().toISOString(),
      };
      summary.push(cycleLog);
      await handleDbRequest('POST', { action: 'record_cycle', record: cycleLog });
      // Persist unbounded experiment + params into Local SQLite Brain Warehouse (data/alta.db)
      try {
        const brain = await import('../../brain_db.mjs');
        brain.recordExperiment({
          id: cycleLog.id,
          deskId: desk.id,
          symbol: desk.symbol,
          tf: desk.tf,
          strategyId: desk.strategyId,
          params: desk.params || null,
          oosReturn: desk.oosMetrics?.returnPct ?? null,
          inSampleReturn: desk.metrics?.returnPct ?? null,
          profitFactor: desk.oosMetrics?.profitFactor ?? desk.metrics?.profitFactor ?? null,
          maxDd: desk.oosMetrics?.maxDrawdownPct ?? desk.metrics?.maxDrawdownPct ?? null,
          trades: desk.oosMetrics?.trades ?? desk.metrics?.trades ?? 0,
          robustness: desk.assessment?.robustness ?? null,
          published: !!result?.published,
          aiProvider: aiResult?.provider || aiResult?.source || null,
        });
      } catch { /* non-fatal on non-local runners */ }
    } catch (err) {
      summary.push({ desk_id: desk.id, tf: desk.tf, ok: false, error: err.message });
    }
  }

  // Maintain model continuity: migrate retired models and revive cooled entries on every cron.
  try { const { migrateRetiredModels, reviveEntries, poolEntries, entryStatus, resetCooldowns } = await import('../../src/keypool.js'); migrateRetiredModels(store.state); reviveEntries(store.state);
    const entries = poolEntries(store.state);
    if (entries.length > 0 && entries.every((e) => entryStatus(e) !== 'ready')) { resetCooldowns(store.state); console.warn('[ai-pool] All entries on cooldown — reset to maintain 24/7 service'); }
  } catch { /* ignore */ }
  // The risk governor runs before any new position: a bleeding desk is paused and a
  // 12% book drawdown stops the whole live book in the 24/7 path too, not only in a tab.
  try { firm.enforceLiveRiskControls(); } catch { /* ignore */ }
  try { await firm.tickLive(); } catch { /* ignore */ }
  try { await firm.promoteDryRuns(); } catch { /* ignore */ }
  let portfolioHub = null;
  try {
    const { maintainHub } = await import('../../src/portfolio_hub.js');
    const traders = {
      leaders: () => handleTradersRequest({ action: 'leaders', limit: '24' }),
      positions: (code) => handleTradersRequest({ action: 'positions', uniqueCode: code }),
    };
    portfolioHub = await maintainHub(store.state, { traders });
  } catch (err) {
    portfolioHub = { ok: false, error: err.message };
  }
  // Paper protection guard: enforce SL/TP each cycle; never auto-close positions missing protection.
  let bookProtection = null;
  try {
    const { enforceBookProtection, refreshStaleHubMarks } = await import('../../src/portfolio_hub.js');
    const markFresh = await refreshStaleHubMarks(store.state);
    if (markFresh?.refreshed?.length) {
      console.log('[book-marks]', JSON.stringify(markFresh.refreshed.map((r) => `${r.bookId}:${r.symbol} ${r.oldMark}->${r.mark}`)));
    }
    bookProtection = enforceBookProtection(store.state, { prices: markFresh?.prices || {}, closeMissing: false, closeHits: true, repairMissing: true });
    if (bookProtection?.stopped?.length || bookProtection?.targeted?.length || bookProtection?.missing?.length || bookProtection?.repaired?.length || bookProtection?.orphanTracks?.length) {
      console.log('[book-guard]', JSON.stringify({
        scanned: bookProtection.scanned,
        stopped: bookProtection.stopped.length,
        targeted: bookProtection.targeted.length,
        missing: bookProtection.missing.length,
        repaired: (bookProtection.repaired || []).map((r) => `${r.bookId}:${r.symbol}:SL${r.stopLoss}/TP${r.takeProfit}`),
        orphanTracks: (bookProtection.orphanTracks || []).map((r) => `${r.bookId}:${r.key}`),
        closed: [...bookProtection.stopped, ...bookProtection.targeted].map((r) => `${r.bookId}:${r.symbol}:${r.pnl}`),
      }));
    }
  } catch (err) {
    bookProtection = { ok: false, error: err.message };
    console.warn('[book-guard] failed', err.message);
  }
  // Autonomous profit proof in the 24/7 path: one FULL round (every desk measured,
  // every failure searched through the research library, winners promoted). Progress
  // is printed per desk so the cron log shows exactly where the round stands.
  let proofSweep = null;
  try {
    const { runFullProofRound } = await import('../../src/proof_sweep.js');
    proofSweep = await runFullProofRound({
      budgetMs: Number(process.env.PROOF_ROUND_BUDGET_MS) || 10 * 60_000,
      onProgress: ({ note }) => console.log('[proof-round]', note),
    });
  } catch (err) {
    proofSweep = { ok: false, error: err.message };
  }
  // Bot lifecycle: promote the winners, demote the weak to re-optimization, retire failures.
  // The AI committee (cloud models, local Ollama as fallback) reviews the marginal bots.
  let lifecycle = null;
  try {
    const { runBotLifecycle } = await import('../../src/bot_lifecycle.js');
    lifecycle = await runBotLifecycle({ reason: 'firm-cron', useAi: true });
  } catch (err) {
    lifecycle = { ok: false, error: err.message };
  }
  // Constant AI research & optimization: deeply analyze desks, produce lessons, and optimize strategy/bot design.
  // Uses the full AI pool (local qwen3 + free cloud models) for intelligent research.
  try {
    const { runFullTeamLearningCycle, runUnderperformingBotsAiImprovementLoop } = await import('../../src/ai_learning.js');
    const learningRes = await runFullTeamLearningCycle(store.state, { maxDesks: 2 });
    console.log(`[ai-learning] cycle: analyzed ${learningRes.analyzedCount || 0} desks`);
  } catch (err) { console.warn('[ai-learning] cycle skipped', err.message); }
  try {
    const { runUnderperformingBotsAiImprovementLoop } = await import('../../src/ai_learning.js');
    const improveRes = await runUnderperformingBotsAiImprovementLoop(store.state, { maxBots: 2 });
    console.log(`[ai-improvement] tested ${improveRes.testedCount || 0} bots, improved ${improveRes.improvedCount || 0}`);
  } catch (err) { console.warn('[ai-improvement] loop skipped', err.message); }
  try {
    const nostro = await import('../../src/nostro.js');
    // The base server can afford the full multi-year history + autonomous cooking; a short function uses capped bars.
    const maxBars = process.env.ALTA_BASE_SERVER === '1' ? 0 : 1200;
    await nostro.cookNostroBotsIfDue(store.state, { maxBars });
    // The live Nostro room must tick on the 24/7 server cycle, not only when a browser page opens.
    const roomRes = await nostro.tickNostroTradingRoom({ state: store.state });
    console.log(`[nostro-room] ticked ${roomRes.updated || 0}/${roomRes.accounts || 0} accounts · trades moved ${roomRes.tradesMoved || 0}`);
  } catch (err) { console.log('[nostro-room] tick skipped', err.message); }
  try { await firm.promoteNostroWinnersToLive(); } catch { /* ignore */ }
  try {
    const gann = await import('../../src/gann.js');
    await gann.runAutonomousGannLibraryAuditIfDue();
  } catch { /* ignore */ }
  // The catalogue-wide Gann gate must be fresh before the Gann bots run: it is the only
  // source of proven levels/dates, and a stale or missing gate closes them by design.
  let gannGate = null;
  try {
    const { refreshGannGateIfDue } = await import('../../src/gann_gate_service.js');
    gannGate = await refreshGannGateIfDue({
      ttlMs: 6 * 60 * 60 * 1000,
      onProgress: ({ done, total, symbol, passed, gateOpen }) => {
        if (done % 20 === 0 || done === total) console.log('[gann-gate]', `${done}/${total} ${symbol} · ${passed} מוכחות · ${gateOpen ? 'פתוח' : 'סגור'}`);
      },
    });
    console.log('[gann-gate] coverage', JSON.stringify(gannGate?.coverages || { '1d': gannGate?.coverage } || {}).slice(0, 600));
  } catch (err) {
    gannGate = { ok: false, error: err.message };
    console.log('[gann-gate] failed', err.message);
  }

  // Capital follows the proof: re-apply the proof-based allocation after the
  // lifecycle review so the book's weights always mirror the evidence.
  try {
    const { applyProofAllocation } = await import('../../src/proof_sweep.js');
    applyProofAllocation(store.state);
  } catch { /* allocation stays as-is */ }

  // Local 24/7 Brain: SQLite warehouse + AI lessons sync + cumulative memory + deterministic
  // factory evolution (every 4h). This is what keeps the local brain learning on the PC.
  let brainStep = null;
  try {
    const { runBrainLearningStep } = await import('../../brain_cycle.mjs');
    brainStep = await runBrainLearningStep(store.state, {
      spawnBot: (bp) => firm.spawnDedicatedStrategyBot(bp, { runNow: false }),
      log: (m) => console.log(m),
    });
    console.log(`[firm-cron] Brain step: ok=${brainStep.ok} gen=#${brainStep.generation} obs=${brainStep.observations} laws=${brainStep.laws} lessonsSynced=${brainStep.lessonsSynced} graduated=${brainStep.graduated} labTested=${brainStep.tested ?? 0} labPromoted=${brainStep.promoted ?? 0} labTrashed=${brainStep.trashed ?? 0} entities=${brainStep.entitiesActive ?? 0}(${brainStep.entitiesGoal ?? 0}🎯) healed=${brainStep.healed ?? 0} proved=${brainStep.provedUnprofitable ?? 0} gannProven=${brainStep.gannProven ?? 0} gannResearch=${brainStep.gannResearch ?? 0} gannBots=${brainStep.gannBots ?? 0} copyTraders=${brainStep.copyTraders ?? 0}(day=${brainStep.copyDay ?? 0}/swing=${brainStep.copySwing ?? 0}) copyLiveTesting=${brainStep.copyLiveTesting ?? 0} copyProven=${brainStep.copyProven ?? 0}`);
  } catch (err) {
    console.warn('[firm-cron] Brain step failed:', err.message);
  }

  firm.savePaperPortfolio();
  store.state.updatedAt = new Date().toISOString();
  store.state.remote = {
    updatedAt: store.state.updatedAt,
    source: process.env.ALTA_BASE_SERVER === '1' ? 'base-server-24-7' : 'netlify-24-7',
    cycles: store.state.stats.cycles || 0,
    desks: store.state.desks.length,
  };
  store.save(true);

  const dbSave = await handleDbRequest('POST', { action: 'push_state', state: store.state });

  return {
    ok: true,
    durationMs: Date.now() - started,
    ai: aiResult,
    lifecycle,
    gannGate: gannGate && {
      skipped: !!gannGate.skipped,
      builtAt: gannGate.builtAt || null,
      coverage: gannGate.coverage || null,
      coverages: gannGate.coverages || null,
      error: gannGate.error || null,
    },
    summary,
    portfolioHub,
    stats: store.state.stats,
    brain: brainStep,
    proofSweep: proofSweep && {
      ok: proofSweep.ok,
      proved: proofSweep.summary?.proven ?? null,
      total: proofSweep.summary?.total ?? null,
      drift: proofSweep.drift?.issues?.length ?? null,
      promoted: proofSweep.promoted?.length ?? 0,
      searched: proofSweep.searched?.length ?? 0,
      durationMs: proofSweep.durationMs ?? null,
    },
    counts: dbSave.counts,
    updatedAt: store.state.updatedAt,
  };
}

export const handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
  };
  if (event?.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }
  try {
    const body = event?.body ? JSON.parse(event.body) : {};
    const cycles = Math.max(1, Math.min(5, Number(body.cycles) || 2));
    const res = await runFirmCronJob({ cycles, deep: !!body.deep });
    return { statusCode: 200, headers, body: JSON.stringify(res) };
  } catch (err) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ ok: false, error: err.message }),
    };
  }
};
