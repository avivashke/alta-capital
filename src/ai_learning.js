// AI Team Learning & Continuous Optimization Engine
// Supercharges the free web LLMs (Gemini, Groq, Claude, OpenRouter) into a persistent
// learning, diagnostic, and parameter-tuning powerhouse for the firm's trading agents.

import { store } from './store.js';
import { BACKTEST_HISTORY, GANN_DEEP_HISTORY, BARS_PER_YEAR } from './config.js';
import { STRATEGIES, STRATEGY_IDS, defaultsFor } from './strategies.js';
import { getCandles } from './market.js';
import { runBacktest } from './backtest.js';
import { optimize, detectMarketRegime } from './optimizer.js';
import { chatDetailed, hasModelKey } from './llm.js';
import { parseJsonReply, sanitizePlan } from './ai.js';
import { toast } from './ui.js';
import { loadInternalBrainReport } from './internal_brain.js';
import { runStrictRealityProof } from './strict_reality_proof.js';

// Proven-lesson bar (hardened 2026-12-20). Before: improved && delta > 0.
// A +0.2 delta on a -10.52 OOS marked improved=1 and became a bias.
// After: all four must hold. Thresholds come from existing gates:
//   MIN_OOS_AFTER=1.5 — firm treats OOS < 1.5 as weak (deskWeak in firm.js).
//   MIN_DELTA=1.0 — 10x promotionDelta=0.1 (store.js settings).
//   MIN_TRADES=12 — MIN_OOS_TRADES (bot_profitability.js).
//   MIN_MEASUREMENTS=2 — repeat check; one lucky run is not proof.
export const LESSON_PROVEN_MIN_OOS_AFTER = 1.5;
export const LESSON_PROVEN_MIN_DELTA = 1.0;
export const LESSON_PROVEN_MIN_TRADES = 12;
export const LESSON_PROVEN_MIN_MEASUREMENTS = 2;

export function isLessonProven(outcome, { minOosAfter = LESSON_PROVEN_MIN_OOS_AFTER, minDelta = LESSON_PROVEN_MIN_DELTA, minTrades = LESSON_PROVEN_MIN_TRADES, minMeasurements = LESSON_PROVEN_MIN_MEASUREMENTS } = {}) {
  if (!outcome) return false;
  const after = Number(outcome.oosAfter);
  const delta = Number(outcome.oosDelta);
  const trades = Number(outcome.oosTrades ?? outcome.trades);
  const measurements = Number(outcome.measurements);
  if (!Number.isFinite(after) || !Number.isFinite(delta)) return false;
  if (!(after >= minOosAfter)) return false;
  if (!(delta >= minDelta)) return false;
  if (!Number.isFinite(trades) || !(trades >= minTrades)) return false;
  if (!Number.isFinite(measurements) || !(measurements >= minMeasurements)) return false;
  return true;
}

/**
 * Ensures the firm's persistent AI learning memory structure exists in state.
 */
export function ensureFirmMemory(state = store.state) {
  if (!state.aiLessons || !Array.isArray(state.aiLessons)) {
    state.aiLessons = [];
  }
  if (!state.aiConsultations || !Array.isArray(state.aiConsultations)) {
    state.aiConsultations = [];
  }
  if (!state.aiLearningMetrics || typeof state.aiLearningMetrics !== 'object') {
    state.aiLearningMetrics = {
      totalAnalyzed: 0,
      lastRunAt: null,
      activeProvider: null,
      successRatePct: 100,
    };
  }
  return state.aiLessons;
}

/**
 * Retrieves applicable parameter biases and constraints from the team's persistent AI memory
 * for a specific desk and market regime.
 */
export function getApplicableAiLessons(desk, state = store.state) {
  ensureFirmMemory(state);
  const lessons = state.aiLessons || [];
  const relevant = lessons.filter(
    (l) => l.deskId === desk.id || l.symbol === desk.symbol || l.strategyId === desk.strategyId
  );

  // Evidence gate: a lesson changes parameter search decisions only after it is
  // proven under the hardened bar (see isLessonProven). Before: any delta > 0.
  // Unproven lessons stay as context text for the analyst, never as a bias.
  const proven = relevant.filter((l) => isLessonProven(l.outcome));
  const combinedBias = {};
  const appliedLessonIds = [];
  for (const l of proven) {
    if (l.paramBias && typeof l.paramBias === 'object') {
      let used = false;
      for (const [k, v] of Object.entries(l.paramBias)) {
        if (Array.isArray(v) && v.length === 2) {
          combinedBias[k] = v;
          used = true;
        }
      }
      if (used) appliedLessonIds.push(l.id);
    }
  }

  // Bootstrap: with zero proven lessons the gate above can never fire (chicken-and-egg).
  // Allow ONE trial per desk so its OOS delta can be recorded honestly.
  // A trial bias is used only for that single measurement; it never becomes paramBias.
  // Non-proven lessons stay trial-eligible so a second measurement can happen.
  // A proven lesson must not be trialled again (it already applies as a bias).
  const trial = relevant.filter((l) => !isLessonProven(l.outcome) && l.paramBias && typeof l.paramBias === 'object' && l.id);
  const trialParamBias = {};
  const trialLessonIds = [];
  for (const l of trial.slice(0, 1)) {
    let used = false;
    for (const [k, v] of Object.entries(l.paramBias)) {
      if (Array.isArray(v) && v.length === 2) {
        trialParamBias[k] = v;
        used = true;
      }
    }
    if (used) trialLessonIds.push(l.id);
  }

  return {
    relevantLessons: relevant,
    provenLessons: proven,
    appliedLessonIds,
    paramBias: combinedBias,
    trialLessonIds,
    trialParamBias,
    latestLessonText: relevant[0]?.lessonLearned || null,
  };
}

/**
 * Deeply analyzes a single trading desk using free web LLMs (Gemini / Groq / Claude),
 * producing an actionable root-cause diagnostic, regime-aligned parameter bounds,
 * and a persistent lesson for the team's knowledge base.
 */
export async function analyzeDeskWithFreeAi(desk, state = store.state) {
  if (!desk) return { ok: false, reason: 'no-desk' };
  ensureFirmMemory(state);

  const m = desk.metrics || {};
  const is = desk.isMetrics || {};
  const oos = desk.oosMetrics || {};
  const assessment = desk.assessment || {};
  const regime = desk.marketRegime || {};
  const macro = state.fundamentals?.macro || {};
  const strategyInfo = STRATEGIES[desk.strategyId] || {};

  const allowedParams = strategyInfo.space || {};
  const allowedRanges = Object.entries(allowedParams)
    .filter(([, spec]) => spec.type !== 'bool')
    .map(([k, spec]) => `${k}: [${spec.min}, ${spec.max}] (${spec.type})`)
    .join(', ');

  const system = `אתה סמנכ"ל טכנולוגיות ומיטוב כמותי (Chief AI Optimization Scientist) ב-Alta Capital.
תפקידך לנתח לעומק את ביצועי שולחן המסחר "${desk.label}" (${desk.symbol} · ${desk.tf}), לאבחן מדוע הוא מרוויח או מפסיד,
ולהגדיר טווחי פרמטרים ממוקדים (Parameter Biases) ולקח למידה מתמשך עבור ליה (האופטימייזרית) ואיתי (מנהל הבקטסט).

כללים מחמירים:
1. החזר JSON תקין בלבד, בלי code fences ובלי שום טקסט נוסף מסביב.
2. התבסס אך ורק על המספרים והנתונים שסופקו. אל תמציא נתונים.
3. בחר טווחי פרמטרים בתוך הטווחים המותרים בלבד: ${allowedRanges}.
4. כתוב בעברית מקצועית, חדה, מתמטית ומעשית.`;

  const brainReport = await loadInternalBrainReport().catch(() => null);
  const priorLessons = getApplicableAiLessons(desk, state).relevantLessons.slice(0, 3);
  const brainContextLines = [
    ...(brainReport?.provenRules || []).slice(0, 3).map((r) => `- כלל מוכח: ${r.title}`),
    ...(brainReport?.failurePatterns || []).slice(0, 2).map((f) => `- כשל נפוץ להימנע ממנו: ${f.title} → פתרון: ${f.fix}`),
    ...priorLessons.map((l) => `- לקח עבר של השולחן: ${l.lessonLearned}`),
  ];

  const userPrompt = `נתח את נתוני האמת של שולחן המסחר והפק המלצת מיטוב ולמידה:
נתוני השולחן:
- מזהה: ${desk.id} · נכס: ${desk.symbol} · טווח: ${desk.tf}
- אסטרטגיה נוכחית: ${strategyInfo.label || desk.strategyId} (${desk.version || 'ללא גרסה'})
- פרמטרים נוכחיים: ${JSON.stringify(desk.params || {})}
- תשואת In-Sample (כיול): ${is.returnPct ?? '—'}%
- תשואת Out-Of-Sample (אימות עיוור): ${oos.returnPct ?? '—'}%
- Profit Factor: ${m.profitFactor ?? '—'} · עסקאות: ${m.trades ?? 0} · Win Rate: ${m.winRate ? (m.winRate * 100).toFixed(1) + '%' : '—'}
- Max Drawdown: ${m.maxDrawdownPct ?? '—'}% · חוסן סטטיסטי: ${assessment.robustness ?? '—'}/100
- ביקורת אמת (אמיר): ${desk.lastAudit ? (desk.lastAudit.vetoed ? `נפסל: ${desk.lastAudit.summary}` : `אושר (ציון ${desk.lastAudit.score})`) : 'טרם נבדק'}

סביבת השוק והמאקרו:
- משטר שוק נוכחי: ${regime.label || 'דשדוש'} (יחס יעילות ER: ${regime.er ?? '—'}, מכפיל תנודתיות Vol: ×${regime.volRatio ?? 1})
- משפחות מומלצות למשטר: ${(regime.recommendedFamilies || []).join(', ')}
- מאקרו: VIX: ${macro.vix ?? '—'}, DXY: ${macro.dxy ?? '—'}, 10Y Yield: ${macro.us10yYield ?? '—'}%
${brainContextLines.length ? `\nזיכרון המוח הפנימי (חוקי מציאות מוכחים + לקחי עבר):\n${brainContextLines.join('\n')}` : ''}

החזר JSON לפי המבנה הזה בדיוק:
{
  "deskId": "${desk.id}",
  "diagnostic": "משפט אחד או שניים המאבחנים במדויק מדוע השולחן מרוויח או מפסיד ביחס לתנודתיות ולעמלות",
  "regimeFit": "האם האסטרטגיה מתאימה למשטר הנוכחי ואיך כדאי להתאים אותה",
  "recommendedStrategyId": "${desk.strategyId}",
  "paramBias": {
    "atrStop": [1.5, 2.8],
    "rr": [1.8, 3.2]
  },
  "riskManagementAdvice": "המלצה קצרה על ניהול סיכונים וסטופים",
  "lessonLearned": "לקח תמציתי ומדויק לזיכרון המערכת (עד 150 תווים) כדי שהצוות לעולם לא יחזור על אותה טעות",
  "confidenceScore": 88
}`;

  try {
    const res = await chatDetailed({
      system,
      messages: [{ role: 'user', content: userPrompt }],
      maxTokens: 850,
      preferWeb: true,
      preferLocal: true,
      preferColibri: false,
    });

    const parsed = parseJsonReply(res.text);
    if (!parsed) {
      throw new Error('AI החזיר תשובה שאינה במבנה JSON תקין');
    }

    // Sanitize paramBias against strategy space
    const targetStrategy = STRATEGY_IDS.includes(parsed.recommendedStrategyId)
      ? parsed.recommendedStrategyId
      : desk.strategyId;
    const space = STRATEGIES[targetStrategy]?.space || {};
    const cleanBias = {};

    if (parsed.paramBias && typeof parsed.paramBias === 'object') {
      for (const [k, rng] of Object.entries(parsed.paramBias)) {
        const spec = space[k];
        if (!spec || spec.type === 'bool' || !Array.isArray(rng) || rng.length !== 2) continue;
        const lo = Math.max(spec.min, Math.min(Number(rng[0]), Number(rng[1])));
        const hi = Math.min(spec.max, Math.max(Number(rng[0]), Number(rng[1])));
        if (hi > lo) {
          cleanBias[k] = spec.type === 'int' ? [Math.round(lo), Math.round(hi)] : [+lo.toFixed(2), +hi.toFixed(2)];
        }
      }
    }

    const lessonItem = {
      id: `lesson_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      deskId: desk.id,
      deskLabel: desk.label,
      symbol: desk.symbol,
      tf: desk.tf,
      strategyId: targetStrategy,
      diagnostic: String(parsed.diagnostic || '').slice(0, 300),
      regimeFit: String(parsed.regimeFit || '').slice(0, 200),
      riskManagementAdvice: String(parsed.riskManagementAdvice || '').slice(0, 200),
      paramBias: cleanBias,
      lessonLearned: String(parsed.lessonLearned || '').slice(0, 250),
      confidenceScore: Math.min(100, Math.max(50, Number(parsed.confidenceScore) || 80)),
      provider: res.provider || res.model || 'Gemini',
      at: Date.now(),
    };

    // Store in firm's persistent memory (accumulate up to 300 lessons; brain warehouse keeps all)
    state.aiLessons.unshift(lessonItem);
    if (state.aiLessons.length > 300) state.aiLessons.pop();

    // Attach to desk as active AI Plan for immediate optimization
    desk.aiPlan = {
      strategyId: targetStrategy,
      paramBias: cleanBias,
      rationale: lessonItem.diagnostic,
      lessonLearned: lessonItem.lessonLearned,
      at: Date.now(),
      consumed: false,
      provider: lessonItem.provider,
    };

    // Update global metrics
    state.aiLearningMetrics.totalAnalyzed = (state.aiLearningMetrics.totalAnalyzed || 0) + 1;
    state.aiLearningMetrics.lastRunAt = Date.now();
    state.aiLearningMetrics.activeProvider = lessonItem.provider;

    store.log(
      'info',
      'אוריה · CIO',
      `🧠 מיטוב ולמידת AI הושלמו עבור ${desk.label}: ${lessonItem.lessonLearned} (סופק ע"י ${lessonItem.provider})`
    );

    store.save();
    return { ok: true, lesson: lessonItem, plan: desk.aiPlan, provider: lessonItem.provider };
  } catch (err) {
    console.warn('[analyzeDeskWithFreeAi] Remote model unavailable, applying quantitative heuristics fallback:', err.message);
    const targetStrategy = desk.strategyId;
    const space = STRATEGIES[targetStrategy]?.space || {};
    const cleanBias = {};
    const vol = Number(regime.volRatio) || 1;
    const er = Number(regime.er) || 0.3;

    if (space.atrStop) {
      const minStop = vol > 1.2 ? Math.max(space.atrStop.min, 1.8) : space.atrStop.min;
      const maxStop = Math.min(space.atrStop.max, minStop + (space.atrStop.max - space.atrStop.min) * 0.5);
      cleanBias.atrStop = [+minStop.toFixed(1), +maxStop.toFixed(1)];
    }
    if (space.rr) {
      const minRr = er > 0.4 ? Math.max(space.rr.min, 2.0) : space.rr.min;
      const maxRr = Math.min(space.rr.max, minRr + 1.2);
      cleanBias.rr = [+minRr.toFixed(1), +maxRr.toFixed(1)];
    }

    const lessonItem = {
      id: `lesson_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      deskId: desk.id,
      deskLabel: desk.label,
      symbol: desk.symbol,
      tf: desk.tf,
      strategyId: targetStrategy,
      diagnostic: desk.lastAudit?.vetoed
        ? `ביקורת אמת פסלה קידום: ${desk.lastAudit.summary}`
        : (m.maxDrawdownPct > 10 ? `Drawdown גבוה (${m.maxDrawdownPct}%) — יש להדק ניהול סיכונים ולהרחיב סטופים ביחס לתנודתיות.` : `משטר שוק "${regime.label}" מחייב כיול מחדש ביחס לרמת הרעש והנזילות.`),
      regimeFit: `משטר ${regime.label || 'דשדוש'} (תנודתיות ×${vol.toFixed(2)}, ER ${er.toFixed(2)}).`,
      riskManagementAdvice: 'עבודה ביחס סיכוי/סיכון מינימלי של 1:2.0 והגבלת גודל פוזיציה.',
      paramBias: cleanBias,
      lessonLearned: desk.lastAudit?.vetoed
        ? `חסימת חריגה מסטטיסטיקת אמת: ${desk.lastAudit.summary.slice(0, 100)}`
        : `במשטר ${regime.label || 'דשדוש'} ב-${desk.symbol} (${desk.tf}) יש להגביל את טווח הפרמטרים כדי למנוע התאמת יתר.`,
      confidenceScore: 78,
      provider: 'Quantitative AI Heuristics',
      at: Date.now(),
    };

    state.aiLessons.unshift(lessonItem);
    if (state.aiLessons.length > 30) state.aiLessons.pop();

    desk.aiPlan = {
      strategyId: targetStrategy,
      paramBias: cleanBias,
      rationale: lessonItem.diagnostic,
      lessonLearned: lessonItem.lessonLearned,
      at: Date.now(),
      consumed: false,
      provider: lessonItem.provider,
    };

    state.aiLearningMetrics.totalAnalyzed = (state.aiLearningMetrics.totalAnalyzed || 0) + 1;
    state.aiLearningMetrics.lastRunAt = Date.now();
    state.aiLearningMetrics.activeProvider = lessonItem.provider;
    store.save();
    return { ok: true, lesson: lessonItem, plan: desk.aiPlan, provider: lessonItem.provider };
  }
}

/**
 * Runs a full team learning and optimization cycle across the firm's desks,
 * prioritizing struggling desks or desks vetoed by the truth auditor.
 */
export async function runFullTeamLearningCycle(state = store.state, { maxDesks = 3 } = {}) {
  ensureFirmMemory(state);
  const desks = state.desks || [];
  if (!desks.length) return { ok: false, reason: 'אין שולחנות פעילים' };

  // Rank desks by need of learning (struggling or vetoed first)
  const prioritized = [...desks].sort((a, b) => {
    const scoreA = (a.lastAudit?.vetoed ? -100 : 0) + (a.oosMetrics?.returnPct ?? a.bestReturn ?? 0);
    const scoreB = (b.lastAudit?.vetoed ? -100 : 0) + (b.oosMetrics?.returnPct ?? b.bestReturn ?? 0);
    return scoreA - scoreB;
  });

  const targets = prioritized.slice(0, maxDesks);
  const results = [];

  for (const desk of targets) {
    const res = await analyzeDeskWithFreeAi(desk, state);
    if (res.ok) results.push(res);
  }

  store.save();
  return {
    ok: results.length > 0,
    analyzedCount: results.length,
    results,
    activeProvider: state.aiLearningMetrics?.activeProvider || 'Gemini',
  };
}

/**
 * Deletes a single lesson from the firm's persistent knowledge base.
 */
export function deleteAiLesson(id, state = store.state) {
  ensureFirmMemory(state);
  state.aiLessons = state.aiLessons.filter((l) => l.id !== id);
  store.save();
}

/**
 * Clears all lessons from the firm's persistent knowledge base.
 */
export function clearAllAiLessons(state = store.state) {
  ensureFirmMemory(state);
  state.aiLessons = [];
  store.save();
}

/**
 * Closed-Loop Free AI Consultation + Multi-Year Historical Backtest Verification:
 * 1. Pulls deep multi-year (or multi-decade for Gann) real historical candles.
 * 2. Runs baseline BEFORE backtest on the underperforming bot & builds a full performance report.
 * 3. Sends the report to the free web AI chat (Gemini / Groq / Claude / Pollinations) asking for concrete improvements.
 * 4. IMMEDIATELY tests the AI's advice on the SAME deep historical data (optimize + backtest).
 * 5. Compares BEFORE vs AFTER mathematically and only adopts the improvement if proven better on historical data!
 */
export async function consultFreeAiAndBacktestImprovement(desk, state = store.state) {
  if (!desk) return { ok: false, reason: 'no-desk' };
  ensureFirmMemory(state);

  const isGannStrat = /gann/i.test(desk.strategyId || '');
  const limit = isGannStrat
    ? (GANN_DEEP_HISTORY[desk.tf] || 5000)
    : (BACKTEST_HISTORY[desk.tf] || 4000);

  const candles = await getCandles(desk.symbol, desk.tf, { limit, force: false });
  if (!candles?.length || candles.length < 100) {
    return { ok: false, reason: 'אין מספיק נתוני עבר לבדיקה' };
  }

  const fromDate = candles[0]?.t ? new Date(candles[0].t).toISOString().slice(0, 10) : '—';
  const toDate = candles[candles.length - 1]?.t ? new Date(candles[candles.length - 1].t).toISOString().slice(0, 10) : '—';
  const yearsSpan = candles[0]?.t && candles[candles.length - 1]?.t
    ? +((candles[candles.length - 1].t - candles[0].t) / (365.25 * 86400 * 1000)).toFixed(1)
    : 0;

  const s = state.settings || {};
  const cfg = {
    capital: Number(s.capital) || 100000,
    riskPerTrade: Number(s.riskPerTrade) || 0.01,
    feeRate: Number(s.feeRate) || 0.0004,
    makerFee: Number(s.makerFee) || 0.00025,
    takerFee: Number(s.takerFee) || 0.0004,
    spread: Number(s.spread) || 0.001,
    minTrades: Number(s.minTrades) || 8,
    barsPerYear: BARS_PER_YEAR[desk.tf] || 8760,
  };

  const curStratId = STRATEGIES[desk.strategyId] ? desk.strategyId : 'ema_trend';
  const curParams = desk.params || defaultsFor(curStratId);
  const regime = detectMarketRegime(candles);

  // 1. BEFORE baseline backtest on deep historical data
  const beforeBt = runBacktest(candles, curStratId, curParams, cfg);
  const bm = beforeBt.metrics || {};
  const beforeSnap = {
    strategyId: curStratId,
    strategyLabel: STRATEGIES[curStratId]?.label || curStratId,
    returnPct: +(bm.returnPct || 0).toFixed(2),
    profitFactor: +(bm.profitFactor || 0).toFixed(2),
    maxDrawdownPct: +(bm.maxDrawdownPct || 0).toFixed(2),
    winRatePct: +((bm.winRate || 0) * 100).toFixed(1),
    trades: bm.trades || 0,
    sharpe: +(bm.sharpe || 0).toFixed(2),
  };

  // Attach latest baseline metrics to desk before consulting AI
  const deskSnapshot = {
    ...desk,
    metrics: bm,
    marketRegime: regime,
    dataWindow: { bars: candles.length, from: fromDate, to: toDate, yearsSpan, provider: candles.__provider || 'Live' },
  };

  // 2. Consult Free Web AI Chat with the full performance report
  const aiRes = await analyzeDeskWithFreeAi(deskSnapshot, state);
  const advice = aiRes?.lesson || {};
  const advisedStrategy = (!desk.lockedStrategy && STRATEGY_IDS.includes(advice.strategyId))
    ? advice.strategyId
    : curStratId;
  const advisedBias = (advice.paramBias && Object.keys(advice.paramBias).length) ? advice.paramBias : null;

  // 3. IMMEDIATELY test the AI's advice on the SAME deep multi-year historical data
  const opt = await optimize({
    candles,
    strategyId: advisedStrategy,
    cfg,
    seed: advisedStrategy === curStratId ? curParams : null,
    spaceOverride: advisedBias,
    regime,
    rounds: 24,
    climb: 10,
  });

  const bestCand = opt?.best;
  const afterBt = bestCand
    ? runBacktest(candles, advisedStrategy, bestCand.params, cfg)
    : null;
  const am = afterBt?.metrics || {};
  const afterOosRet = bestCand?.evaluation?.oos?.returnPct ?? am.returnPct ?? 0;

  const afterSnap = {
    strategyId: advisedStrategy,
    strategyLabel: STRATEGIES[advisedStrategy]?.label || advisedStrategy,
    returnPct: +(am.returnPct || 0).toFixed(2),
    oosReturnPct: +(afterOosRet || 0).toFixed(2),
    profitFactor: +(am.profitFactor || 0).toFixed(2),
    maxDrawdownPct: +(am.maxDrawdownPct || 0).toFixed(2),
    winRatePct: +((am.winRate || 0) * 100).toFixed(1),
    trades: am.trades || 0,
    sharpe: +(am.sharpe || 0).toFixed(2),
    params: bestCand?.params || null,
  };

  // 4. Objective proof check: only adopt if multi-year backtest genuinely improved!
  const improved = !!bestCand
    && afterSnap.trades >= Math.max(6, Math.floor((cfg.minTrades || 8) * 0.75))
    && afterSnap.returnPct > beforeSnap.returnPct + 0.5
    && afterSnap.profitFactor >= Math.max(1.05, beforeSnap.profitFactor)
    && afterSnap.maxDrawdownPct <= Math.max(beforeSnap.maxDrawdownPct + 3, 18);

  const bookLocked = desk.status !== 'live' && desk.researchBook?.admissible;
  if (improved && !bookLocked) {
    desk.strategyId = advisedStrategy;
    desk.params = bestCand.params;
    desk.paramsSource = 'local-search';
    desk.metrics = am;
    if (bestCand.evaluation?.oos) desk.oosMetrics = bestCand.evaluation.oos;
    if (bestCand.evaluation?.is) desk.isMetrics = bestCand.evaluation.is;
    desk.bestReturn = +(bestCand.evaluation?.oos?.returnPct ?? am.returnPct).toFixed(2);
    desk.aiPlan = {
      strategyId: advisedStrategy,
      paramBias: advisedBias || {},
      rationale: advice.diagnostic || 'שיפור שאומת בבקטסט היסטורי רב-שנתי',
      lessonLearned: advice.lessonLearned || '',
      at: Date.now(),
      consumed: true,
      appliedAt: Date.now(),
      provider: advice.provider || aiRes.provider || 'Free Web AI',
    };
  }

  const record = {
    id: `consult_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    deskId: desk.id,
    deskLabel: desk.label,
    symbol: desk.symbol,
    tf: desk.tf,
    provider: advice.provider || aiRes.provider || 'Free Web AI',
    dataProvider: candles.__provider || 'Live',
    isSynthetic: !!candles.__synthetic,
    candlesCount: candles.length,
    fromDate,
    toDate,
    yearsSpan,
    aiDiagnostic: advice.diagnostic || 'אבחון כמותי',
    aiLesson: advice.lessonLearned || '',
    paramBias: advisedBias || {},
    before: beforeSnap,
    after: afterSnap,
    improved,
    verdictLabel: improved
      ? `✅ אומץ! שיפור מוכח על ${yearsSpan} שנות נתוני עבר (${beforeSnap.returnPct}% → ${afterSnap.returnPct}%)`
      : `🛡️ נדחה — עצת ה-AI לא גברה על הבוט הנוכחי על ${yearsSpan} שנות היסטוריה`,
  };

  state.aiConsultations.unshift(record);
  if (state.aiConsultations.length > 20) state.aiConsultations.length = 20;

  store.log(
    improved ? 'ok' : 'info',
    'אוריה · ייעוץ AI + בקטסט',
    `${desk.label} (${candles.length} נרות · ${yearsSpan} שנים): ${record.verdictLabel} [${record.provider}]`
  );
  store.save();
  return { ok: true, consultation: record };
}

/**
 * Finds the worst-performing bots in the firm, sends their performance reports to the
 * free AI chat, and backtests every AI improvement suggestion on multi-year historical data.
 */
export async function runUnderperformingBotsAiImprovementLoop(state = store.state, { maxBots = 3 } = {}) {
  ensureFirmMemory(state);
  const desks = state.desks || [];
  if (!desks.length) return { ok: false, reason: 'אין בוטים פעילים לבדיקה' };

  // Prioritize losing / underperforming desks
  const weakDesks = [...desks]
    .sort((a, b) => {
      const scoreA = (a.lastAudit?.vetoed ? -50 : 0) + (a.oosMetrics?.returnPct ?? a.metrics?.returnPct ?? a.bestReturn ?? -10);
      const scoreB = (b.lastAudit?.vetoed ? -50 : 0) + (b.oosMetrics?.returnPct ?? b.metrics?.returnPct ?? b.bestReturn ?? -10);
      return scoreA - scoreB;
    })
    .slice(0, maxBots);

  const consultations = [];
  let improvedCount = 0;

  for (const desk of weakDesks) {
    const res = await consultFreeAiAndBacktestImprovement(desk, state);
    if (res.ok && res.consultation) {
      consultations.push(res.consultation);
      if (res.consultation.improved) improvedCount++;
    }
  }

  store.save();
  return {
    ok: consultations.length > 0,
    testedCount: consultations.length,
    improvedCount,
    consultations,
  };
}

/**
 * Empirically tests an Internal Brain research proposal (BEFORE vs AFTER) on real candles
 * under full Strict Reality Proof (next-bar open, gap stops, slippage, funding, 3-fold OOS, 2x stress)
 * and persists the verified outcome into the firm's AI Lessons memory.
 */
export async function testBrainProposalLive(proposal, state = store.state) {
  if (!proposal?.strategyId || !proposal?.symbol) {
    return { ok: false, error: 'הצעת מחקר לא תקינה' };
  }
  ensureFirmMemory(state);
  const tf = proposal.tf || '1d';
  const candles = await getCandles(proposal.symbol, tf, { limit: BACKTEST_HISTORY[tf] || 3000, force: false });
  if (!candles?.length || candles.length < 220) {
    return { ok: false, error: 'אין מספיק נתוני אמת לבדיקת ההצעה' };
  }

  const baseParams = defaultsFor(proposal.strategyId);
  const before = runStrictRealityProof({
    botId: `${proposal.botId}_before`,
    name: proposal.name,
    symbol: proposal.symbol,
    tf,
    strategyId: proposal.strategyId,
    params: baseParams,
    filters: {},
    candles,
  });

  const after = runStrictRealityProof({
    botId: `${proposal.botId}_after`,
    name: `${proposal.name} (הצעת מוח)`,
    symbol: proposal.symbol,
    tf,
    strategyId: proposal.strategyId,
    params: baseParams,
    filters: proposal.suggestedFilters || {},
    candles,
  });

  const improved = after.ok && before.ok && (
    after.readinessScore > before.readinessScore
    || (after.regular.oos.expectancyR > before.regular.oos.expectancyR + 0.02 && after.regular.stress2x.survives)
  );

  const lesson = {
    id: `brain_exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    deskId: proposal.botId,
    deskLabel: proposal.name,
    symbol: proposal.symbol,
    tf,
    strategyId: proposal.strategyId,
    diagnostic: `ניסוי מוח אוטומטי: ${proposal.hypothesis}`,
    regimeFit: `לפני: ציון ${before.readinessScore}/100 (PF ${before.regular?.oos?.profitFactor}, 2xPF ${before.regular?.stress2x?.profitFactor}) → אחרי: ציון ${after.readinessScore}/100 (PF ${after.regular?.oos?.profitFactor}, 2xPF ${after.regular?.stress2x?.profitFactor})`,
    riskManagementAdvice: improved ? 'ההצעה שדרגה את חוסן הבוט תחת תנאי אמת — מומלץ לאמץ' : 'ההצעה לא גברה על הבסיס תחת תנאי אמת — נשארים עם הבסיס',
    paramBias: {},
    lessonLearned: improved
      ? `✅ אומת: ${proposal.hypothesis.slice(0, 95)} (${before.readinessScore}→${after.readinessScore}/100)`
      : `🛡️ נדחה: ${proposal.hypothesis.slice(0, 95)} לא שיפר תחת חיכוך אמת`,
    confidenceScore: improved ? 92 : 85,
    provider: 'Internal Brain · Strict Reality Lab',
    at: Date.now(),
  };

  state.aiLessons.unshift(lesson);
  if (state.aiLessons.length > 300) state.aiLessons.pop();
  store.log(improved ? 'ok' : 'info', '🧠 מוח המערכת', lesson.lessonLearned);
  store.save();

  return { ok: true, improved, before, after, lesson };
}


