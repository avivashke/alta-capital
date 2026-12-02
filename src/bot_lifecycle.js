// Bot Lifecycle & Continuous-Improvement Engine
// Every trading bot is scored from its real numbers on each cycle:
//   • champions keep trading (and get a larger allocation),
//   • under-performers are pulled out of trading and sent back to optimization,
//   • bots that cross the failure threshold are retired from the book (kept in an archive).
// The deterministic scoring rules are the safety floor; the AI committee (cloud models with
// the local Ollama model as fallback) reviews the marginal bots, explains the decision and
// writes an actionable lesson back into the team's persistent memory.

import { store } from './store.js';
import { syncLiveLabel } from './research_book.js';
import { chatDetailed } from './llm.js';
import { parseJsonReply } from './ai.js';

export const LIFECYCLE_RULES = {
  minTradesForVerdict: 10,
  minLiveTradesForVerdict: 8,
  championScore: 62,
  retuneScore: 38,
  retireScore: 18,
  retireAfterWeakReviews: 2,
  weakReviewScore: 44,
  maxLiveDesks: 12,
  decisionsCap: 150,
  archiveCap: 40,
};

const AI_TIMEOUT_MS = 25000;

function withTimeout(promise, ms = AI_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('AI timeout')), ms)),
  ]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function ensureLifecycleMemory(state = store.state) {
  if (!state || typeof state !== 'object') return null;
  if (!state.botLifecycle || typeof state.botLifecycle !== 'object') {
    state.botLifecycle = {
      lastRunAt: null,
      runs: 0,
      ai: null,
      stats: { champions: 0, retuning: 0, retired: 0, evaluated: 0 },
      decisions: [],
      archive: [],
      lessons: [],
    };
  }
  const life = state.botLifecycle;
  life.decisions = Array.isArray(life.decisions) ? life.decisions : [];
  life.archive = Array.isArray(life.archive) ? life.archive : [];
  life.lessons = Array.isArray(life.lessons) ? life.lessons : [];
  life.stats = life.stats && typeof life.stats === 'object'
    ? life.stats
    : { champions: 0, retuning: 0, retired: 0, evaluated: 0 };
  if (!Array.isArray(state.aiLessons)) state.aiLessons = [];
  return life;
}

/**
 * Scores a bot 0–100 from its own numbers (out-of-sample first, in-sample second,
 * live paper P&L third) plus drawdown, profit factor, audit verdict and robustness.
 */
export function scoreBot(desk) {
  const m = desk.metrics || {};
  const oos = desk.oosMetrics || {};
  const liveTrades = Array.isArray(desk.liveTrades) ? desk.liveTrades : [];
  const liveN = liveTrades.length;
  const liveWins = liveTrades.filter((t) => num(t.pct) > 0).length;
  const liveWinRate = liveN ? liveWins / liveN : null;
  const livePnl = num(desk.livePnl);
  const oosReturn = num(oos.returnPct ?? desk.bestReturn);
  const isReturn = num(m.returnPct);
  const trades = num(m.trades);
  const pf = num(m.profitFactor);
  const dd = num(m.maxDrawdownPct);
  const robustness = num(desk.assessment?.robustness, 50);
  const blendedReturn = oosReturn * 0.65 + isReturn * 0.35;

  let score = 50;
  const notes = [];

  if (blendedReturn > 0) {
    score += Math.min(26, blendedReturn * 0.5);
    notes.push(`תשואה משוקללת ${blendedReturn.toFixed(1)}% (OOS ${oosReturn.toFixed(1)}%)`);
  } else if (blendedReturn < 0) {
    score += Math.max(-36, blendedReturn * 0.9);
    notes.push(`תשואה שלילית ${blendedReturn.toFixed(1)}% (OOS ${oosReturn.toFixed(1)}%)`);
  }

  if (liveN >= 5) {
    if (livePnl > 0) {
      score += Math.min(20, livePnl * 2.5);
      notes.push(`PnL נייר חיובי ${livePnl.toFixed(1)}%`);
    } else if (livePnl < 0) {
      score += Math.max(-28, livePnl * 3.5);
      notes.push(`PnL נייר שלילי ${livePnl.toFixed(1)}%`);
    }
    if (liveWinRate != null) score += clamp((liveWinRate - 0.5) * 22, -10, 10);
  }

  if (trades >= 10) {
    score += clamp((pf - 1) * 14, -14, 14);
    if (pf > 0) notes.push(`Profit Factor ${pf.toFixed(2)}`);
  }
  if (dd > 12) {
    score -= clamp((dd - 12) * 0.7, 0, 18);
    if (dd >= 20) notes.push(`Drawdown גבוה ${dd.toFixed(1)}%`);
  }
  const audit = desk.lastAudit;
  if (audit?.vetoed) {
    score -= 24;
    notes.push(`ביקורת אמת פסלה: ${audit.summary || 'ללא פירוט'}`);
  } else if (num(audit?.score, 0) >= 70) {
    score += 6;
  }
  score += clamp((robustness - 50) * 0.22, -9, 9);

  const sampleOk = trades >= LIFECYCLE_RULES.minTradesForVerdict || liveN >= LIFECYCLE_RULES.minLiveTradesForVerdict;
  if (!sampleOk) {
    // Without a real sample the score is pulled toward neutral, not toward a verdict.
    score = 50 + (score - 50) * 0.45;
    notes.push('מדגם עסקאות קטן — אין הכרעה חדה');
  }

  score = Math.round(clamp(score, 0, 100));
  const grade = score >= 75 ? 'A' : score >= 62 ? 'B' : score >= 38 ? 'C' : score >= 18 ? 'D' : 'F';
  return {
    score,
    grade,
    sampleOk,
    trades,
    liveTrades: liveN,
    liveWinRate,
    livePnl,
    oosReturn,
    isReturn,
    profitFactor: pf,
    maxDrawdownPct: dd,
    notes,
  };
}

/**
 * Deterministic lifecycle verdict. This is the guardrail the AI cannot override upward.
 */
export function decideBot(desk) {
  const s = scoreBot(desk);
  const status = desk.status || 'research';
  const life = desk.lifecycle || {};
  const weakReviews = num(life.weakReviews);
  const rules = LIFECYCLE_RULES;

  if (status === 'retired') {
    return { ...s, action: 'stay-retired', reason: desk.lifecycle?.reason || 'הוצא מהמשחק' };
  }

  // A bot that proved profitability on its own full history keeps trading until its
  // LIVE sample argues otherwise: a thin (or empty) live sample must not bench an
  // edge that passed walk-forward and Monte Carlo.
  const proofOk = !!desk.deepProof?.pass && !!desk.metricsStamp?.paramsHash;
  if (proofOk && !s.sampleOk && (status === 'live' || status === 'dry-run')) {
    return {
      ...s,
      action: status === 'live' ? 'keep-trading' : 'promote-candidate',
      reason: `הוכחה מעמיקה עברה (${desk.deepProof.positiveFolds}/${desk.deepProof.foldsRun} חלונות · MC ${Math.round((desk.deepProof.monteCarlo?.probProfit || 0) * 100)}%) — ממשיך על סמך ההוכחה עד שיהיה מדגם חי`,
    };
  }

  const canRetire = s.sampleOk && (
    s.score <= rules.retireScore ||
    (weakReviews + 1 >= rules.retireAfterWeakReviews && s.score < rules.weakReviewScore && s.livePnl < 0)
  );
  if (canRetire) {
    return {
      ...s,
      action: 'retire',
      reason: s.score <= rules.retireScore
        ? `ציון ${s.score}/100 מתחת לרף ההוצאה (${rules.retireScore})`
        : `${weakReviews + 1} סקירות חלשות רצופות וציון ${s.score}/100`,
    };
  }

  if (s.score < rules.retuneScore) {
    return {
      ...s,
      action: status === 'live' ? 'retune' : 'incubate',
      reason: `ציון ${s.score}/100 מתחת לרף הכיול (${rules.retuneScore})`,
    };
  }

  if (s.score >= rules.championScore && s.sampleOk) {
    if (status === 'live') {
      return { ...s, action: 'keep-trading', reason: `אלוף: ציון ${s.score}/100 — ממשיך לסחור` };
    }
    if (status === 'dry-run') {
      return { ...s, action: 'promote-candidate', reason: `מועמד לקידום: ציון ${s.score}/100` };
    }
    return { ...s, action: 'incubate', reason: `מבטיח (${s.score}/100) אך טרם עבר את שערי הקידום` };
  }

  return {
    ...s,
    action: status === 'live' ? 'keep-watch' : 'incubate',
    reason: s.score >= rules.retuneScore
      ? `בינוני (${s.score}/100) — במעקב`
      : `חלש (${s.score}/100)`,
  };
}

function compactForAi(desk, decision) {
  return {
    id: desk.id,
    name: desk.label || desk.symbol,
    symbol: desk.symbol,
    tf: desk.tf,
    status: desk.status,
    strategy: desk.strategyId || null,
    version: desk.version || null,
    score: decision.score,
    grade: decision.grade,
    ruleVerdict: decision.action,
    oosReturnPct: +num(decision.oosReturn).toFixed(2),
    isReturnPct: +num(decision.isReturn).toFixed(2),
    livePnlPct: +num(decision.livePnl).toFixed(2),
    profitFactor: +num(decision.profitFactor).toFixed(2),
    maxDrawdownPct: +num(decision.maxDrawdownPct).toFixed(2),
    backtestTrades: decision.trades,
    liveTrades: decision.liveTrades,
    liveWinRatePct: decision.liveWinRate == null ? null : +(decision.liveWinRate * 100).toFixed(1),
    robustness: num(desk.assessment?.robustness, null),
    auditVetoed: !!desk.lastAudit?.vetoed,
    regime: desk.marketRegime?.label || null,
  };
}

async function askAiCommittee(bots) {
  const rules = LIFECYCLE_RULES;
  const system = `אתה יו"ר ועדת ההשקעות והבקרה של Alta Capital — מנהל מחזור החיים של הבוטים הסוחרים.
תפקידך להחליט לכל בוט: keep (ימשיך לסחור), retune (יורד לכוונון ולשיפור) או retire (יוצא מהמשחק).
כללים:
1. עדיף בוט רווחי עם Profit Factor יציב ו-Drawdown נמוך — keep.
2. בוט שמפסיד אבל עם מדגם קטן או תוצאות מעורבות — retune, לא retire.
3. retire רק כשהמספרים רעים בעקביות: תשואה שלילית, PF נמוך, DD גבוה או פסילת ביקורת אמת.
4. בוט עם ביקורת אמת פסולה לא נשאר live.
5. החזר JSON תקין בלבד, בלי code fences, במבנה:
{"bots":[{"id":"...","verdict":"keep|retune|retire","reason":"משפט קצר בעברית"}],"lesson":"לקח אחד תמציתי לצוות (עד 160 תווים)"}
6. רף הציונים: ${rules.championScore}+ = אלוף, ${rules.retuneScore}-${rules.championScore} = בינוני, מתחת ל-${rules.retuneScore} = חלש, ${rules.retireScore} ומטה = כישלון.`;

  const user = `נתוני הבוטים (אמת מהמערכת, אל תמציא מספרים):\n${JSON.stringify(bots)}\n\nהחזר את החלטת הוועדה לכל בוט לפי ה-id.`;

  const messages = [{ role: 'user', content: user }];
  const attempts = [];
  // 1) Cloud / web pool (Gemini, Groq, Claude, OpenRouter, proxies…)
  try {
    const res = await chatDetailed({ system, messages, maxTokens: 900, preferWeb: true });
    const parsed = parseJsonReply(res.text);
    if (parsed) {
      return { ok: true, parsed, provider: res.provider || res.label || 'cloud', model: res.model || null, attempts };
    }
    attempts.push({ provider: res.provider || 'cloud', error: 'invalid-json' });
  } catch (err) {
    attempts.push({ provider: 'cloud', error: err.message });
  }
  // 2) Local model on this machine (Ollama / Colibri) — explicitly preferred now
  try {
    const res = await chatDetailed({ system, messages, maxTokens: 900, preferWeb: false, preferColibri: true });
    const parsed = parseJsonReply(res.text);
    if (parsed) {
      return { ok: true, parsed, provider: res.provider || res.label || 'local', model: res.model || null, attempts };
    }
    attempts.push({ provider: res.provider || 'local', error: 'invalid-json' });
  } catch (err) {
    attempts.push({ provider: 'local', error: err.message });
  }
  return { ok: false, attempts };
}

function mergeAiVerdicts(decision, aiBot) {
  const det = decision.action;
  if (!aiBot || det === 'retire' || det === 'stay-retired') return { action: det, aiSkipped: true };
  const v = String(aiBot.verdict || '').toLowerCase();
  if (!['keep', 'retune', 'retire'].includes(v)) return { action: det, aiSkipped: true };
  // The AI may not kill a healthy bot, and may not preserve a clearly weak one.
  if (v === 'retire' && decision.score >= LIFECYCLE_RULES.retuneScore) return { action: det, aiRejected: true };
  if (v === 'keep' && !decision.sampleOk) return { action: det, aiRejected: true };
  if (v === 'keep') return { action: det === 'keep-trading' ? 'keep-trading' : det };
  if (v === 'retune') return { action: 'retune' };
  if (v === 'retire') return { action: 'retire' };
  return { action: det, aiSkipped: true };
}

function defaultWeight(state) {
  const n = Math.max(1, (state.desks || []).length);
  return +(1 / n).toFixed(3);
}

function addDeskLesson(state, desk, text) {
  if (!Array.isArray(state.aiLessons)) state.aiLessons = [];
  state.aiLessons.unshift({
    at: Date.now(),
    deskId: desk.id,
    symbol: desk.symbol,
    strategyId: desk.strategyId || null,
    source: 'bot_lifecycle',
    lessonLearned: String(text).slice(0, 240),
    paramBias: null,
  });
  if (state.aiLessons.length > 120) state.aiLessons.length = 120;
}

function logDecision(state, desk, decision, extra = {}) {
  const life = ensureLifecycleMemory(state);
  const entry = {
    at: Date.now(),
    deskId: desk.id,
    label: desk.label || desk.symbol,
    symbol: desk.symbol,
    action: decision.action,
    score: decision.score,
    grade: decision.grade,
    reason: decision.reason,
    ai: (extra && extra.ai) || null,
    aiReason: (extra && extra.aiReason) || null,
  };
  life.decisions.unshift(entry);
  if (life.decisions.length > LIFECYCLE_RULES.decisionsCap) life.decisions.length = LIFECYCLE_RULES.decisionsCap;
  return entry;
}

function applyDecision(desk, decision, state, aiInfo) {
  const now = Date.now();
  const prev = desk.lifecycle || {};
  desk.baseWeight = Number(desk.baseWeight) > 0 ? Number(desk.baseWeight) : Number(desk.weight) || defaultWeight(state);
  const base = Number(desk.baseWeight);
  let action = decision.action;

  if (action === 'retire') {
    desk.status = 'retired';
    desk.retiredAt = now;
    desk.retireReason = decision.reason;
    desk.openTrade = null;
    desk.weight = 0;
    const life = ensureLifecycleMemory(state);
    life.archive.unshift({
      id: desk.id,
      label: desk.label || desk.symbol,
      symbol: desk.symbol,
      tf: desk.tf,
      strategyId: desk.strategyId || null,
      version: desk.version || null,
      score: decision.score,
      reason: decision.reason,
      retiredAt: now,
      metrics: {
        oosReturnPct: decision.oosReturn,
        isReturnPct: decision.isReturn,
        livePnlPct: decision.livePnl,
        profitFactor: decision.profitFactor,
        maxDrawdownPct: decision.maxDrawdownPct,
        trades: decision.trades,
      },
    });
    if (life.archive.length > LIFECYCLE_RULES.archiveCap) life.archive.length = LIFECYCLE_RULES.archiveCap;
    store.log('bad', 'דניאל · מחזור חיים',
      `${desk.label}: הוצא מהמשחק — ${decision.reason}. ההיסטוריה נשמרת בארכיון לניתוח לקחים`);
    addDeskLesson(state, desk, `הבוט הוצא מהמשחק (ציון ${decision.score}/100): ${decision.reason}. אין לחזור על שילוב האסטרטגיה והפרמטרים האלה בלי שינוי מהותי.`);
  } else if (action === 'retune') {
    if (desk.status === 'live') {
      desk.status = 'optimizing';
      desk.openTrade = null;
      desk.liveSince = null;
    }
    desk.dryRunCycles = 0;
    desk.weight = +Math.max(0.04, base * 0.55).toFixed(3);
    store.log('warn', 'דניאל · מחזור חיים',
      `${desk.label}: יורד לכוונון ולשיפור — ${decision.reason}. הקצאת ההון הופחתה ל-${Math.round((desk.weight / base) * 100)}% מהבסיס`);
    addDeskLesson(state, desk, `הבוט ירד לכוונון (ציון ${decision.score}/100): ${decision.reason}. יש לבדוק מחדש טווחי פרמטרים, התאמה למשטר השוק ועמלות לפני קידום חוזר.`);
  } else if (action === 'keep-trading') {
    if (desk.status !== 'live') { desk.status = 'live'; syncLiveLabel(desk); }
    desk.weight = +Math.min(0.4, Math.max(base, base * 1.3)).toFixed(3);
    store.log('ok', 'דניאל · מחזור חיים',
      `${desk.label}: אלוף — ${decision.reason}. ממשיך לסחור עם הקצאה מוגדלת`);
  } else if (action === 'keep-watch') {
    desk.weight = +Math.max(0.05, Math.min(base, base * 0.9)).toFixed(3);
  } else if (action === 'promote-candidate') {
    desk.weight = +Math.min(0.35, Math.max(base, base * 1.15)).toFixed(3);
  }

  const weakNow = decision.sampleOk && decision.score < LIFECYCLE_RULES.weakReviewScore;
  desk.lifecycle = {
    ...prev,
    score: decision.score,
    grade: decision.grade,
    action,
    reason: decision.reason,
    notes: decision.notes,
    evaluatedAt: now,
    evaluations: num(prev.evaluations) + 1,
    weakReviews: weakNow ? num(prev.weakReviews) + 1 : 0,
    hero: action === 'keep-trading',
    ai: aiInfo || prev.ai || null,
  };
  return logDecision(state, desk, { ...decision, action }, aiInfo);
}

/**
 * Runs one lifecycle review over every bot. Deterministic rules always run; the AI
 * committee is consulted for marginal bots (or on demand) and writes its lesson back.
 */
export async function runBotLifecycle({ reason = 'manual', useAi = true } = {}) {
  const state = store.state;
  const life = ensureLifecycleMemory(state);
  const desks = Array.isArray(state.desks) ? state.desks : [];
  if (!desks.length) return { ok: false, reason: 'אין בוטים להערכה' };

  const evaluations = desks.map((desk) => ({ desk, decision: decideBot(desk) }));

  let aiResult = { ok: false };
  const marginal = evaluations.filter(({ decision }) =>
    decision.action === 'retune' ||
    decision.action === 'retire' ||
    (decision.score >= LIFECYCLE_RULES.retuneScore && decision.score <= LIFECYCLE_RULES.championScore + 6)
  );
  const shouldAskAi = useAi && marginal.length > 0 && state.settings?.lifecycleAi !== false;
  if (shouldAskAi) {
    try {
      aiResult = await withTimeout(askAiCommittee(marginal.map(({ desk, decision }) => compactForAi(desk, decision))));
    } catch (err) {
      aiResult = { ok: false, error: err.message };
    }
    life.ai = {
      at: Date.now(),
      ok: !!aiResult.ok,
      provider: aiResult.provider || null,
      model: aiResult.model || null,
      error: aiResult.ok ? null : (aiResult.attempts || []).map((a) => `${a.provider}: ${a.error}`).join(' · ') || 'AI לא זמין',
    };
    if (aiResult.ok && aiResult.parsed?.lesson) {
      life.lessons.unshift({ at: Date.now(), text: String(aiResult.parsed.lesson).slice(0, 220), source: aiResult.provider || 'ai' });
      if (life.lessons.length > 60) life.lessons.length = 60;
      state.aiLessons.unshift({
        at: Date.now(),
        source: 'bot_lifecycle_committee',
        provider: aiResult.provider || null,
        model: aiResult.model || null,
        lessonLearned: String(aiResult.parsed.lesson).slice(0, 220),
        scope: 'firm',
      });
      if (state.aiLessons.length > 120) state.aiLessons.length = 120;
    }
  }

  const aiById = new Map();
  if (aiResult.ok && Array.isArray(aiResult.parsed?.bots)) {
    for (const b of aiResult.parsed.bots) {
      if (b?.id) aiById.set(b.id, b);
    }
  }

  const decisions = [];
  for (const { desk, decision } of evaluations) {
    const aiBot = aiById.get(desk.id);
    const merged = mergeAiVerdicts(decision, aiBot);
    const finalDecision = { ...decision, action: merged.action, aiReason: aiBot?.reason || null };
    const aiInfo = aiBot
      ? {
          verdict: aiBot.verdict,
          reason: String(aiBot.reason || '').slice(0, 300),
          provider: aiResult.provider || null,
          model: aiResult.model || null,
          rejected: !!merged.aiRejected,
        }
      : (aiResult.ok ? { verdict: null, provider: aiResult.provider || null, model: aiResult.model || null } : null);
    decisions.push(applyDecision(desk, finalDecision, state, aiInfo));
  }

  // Keep the live book fully invested but never over-allocated: scale the active
  // weights down if the champion bonuses pushed the sum above 98% of capital.
  const activeDesks = desks.filter((d) => d.status !== 'retired' && Number(d.weight) > 0);
  const weightSum = activeDesks.reduce((sum, d) => sum + (Number(d.weight) || 0), 0);
  if (weightSum > 0.98) {
    const scale = 0.98 / weightSum;
    for (const d of activeDesks) d.weight = +(Number(d.weight) * scale).toFixed(3);
  }

  // Hand one freshly demoted bot to the AI optimizer for real parameter retuning.
  const retuneTarget = decisions.find((d) => d.action === 'retune');
  const allowDeepAi = useAi && !['auto', 'catchup'].includes(reason) && state.settings?.lifecycleDeepAi !== false;
  if (allowDeepAi && retuneTarget) {
    try {
      const desk = desks.find((d) => d.id === retuneTarget.deskId);
      if (desk) {
        const { analyzeDeskWithFreeAi } = await import('./ai_learning.js');
        await analyzeDeskWithFreeAi(desk, state);
        store.log('info', 'דניאל · מחזור חיים',
          `${desk.label}: קיבל תוכנית כיוונון ממוקדת מה-AI (ענן + מודל מקומי) ונשמרה לזיכרון הצוות`);
      }
    } catch (err) {
      console.warn('[bot_lifecycle] AI retune skipped:', err.message);
    }
  }

  const stats = {
    champions: desks.filter((d) => d.lifecycle?.hero && d.status === 'live').length,
    retuning: desks.filter((d) => ['optimizing', 'dry-run', 'research', 'paused'].includes(d.status)).length,
    retired: desks.filter((d) => d.status === 'retired').length,
    live: desks.filter((d) => d.status === 'live').length,
    evaluated: desks.length,
  };
  life.stats = stats;
  life.runs = num(life.runs) + 1;
  life.lastRunAt = Date.now();
  life.lastReason = reason;

  store.save(true);
  store.emit();
  return { ok: true, at: life.lastRunAt, ai: life.ai, stats, decisions, archive: life.archive.slice(0, 10) };
}

/** Manual control: send a bot back to optimization (never from retired without revive). */
export function queueBotForRetune(deskId, why = 'הוחלט ידנית על כוונון') {
  const state = store.state;
  const desk = state.desks.find((d) => d.id === deskId);
  if (!desk) return { ok: false, error: 'בוט לא נמצא' };
  if (desk.status === 'retired') return { ok: false, error: 'הבוט הוצא מהמשחק — אפשר להחזיר אותו מהארכיון קודם' };
  desk.baseWeight = Number(desk.baseWeight) > 0 ? Number(desk.baseWeight) : Number(desk.weight) || defaultWeight(state);
  desk.status = 'optimizing';
  desk.openTrade = null;
  desk.dryRunCycles = 0;
  desk.weight = +Math.max(0.04, Number(desk.baseWeight) * 0.55).toFixed(3);
  desk.lifecycle = { ...(desk.lifecycle || {}), action: 'retune', reason: why, evaluatedAt: Date.now() };
  const dec = { score: num(desk.lifecycle.score), grade: desk.lifecycle.grade || '—', action: 'retune', reason: why };
  logDecision(state, desk, dec);
  store.log('info', 'דניאל · מחזור חיים', `${desk.label}: נשלח לכוונון — ${why}`);
  store.save(true);
  store.emit();
  return { ok: true };
}

/** Manual control: retire a bot now (it leaves the book and its allocation goes to zero). */
export function retireDeskBot(deskId, why = 'הוצא מהמשחק ידנית') {
  const state = store.state;
  const desk = state.desks.find((d) => d.id === deskId);
  if (!desk) return { ok: false, error: 'בוט לא נמצא' };
  if (desk.status === 'retired') return { ok: false, error: 'הבוט כבר בארכיון' };
  const decision = decideBot(desk);
  applyDecision(desk, { ...decision, action: 'retire', reason: why }, state, null);
  ensureLifecycleMemory(state).stats = {
    ...ensureLifecycleMemory(state).stats,
    retired: state.desks.filter((d) => d.status === 'retired').length,
  };
  store.save(true);
  store.emit();
  return { ok: true };
}

/** Restore a retired bot from the archive for a fresh optimization cycle. */
export function reviveDeskBot(deskId, why = 'הוחזר מהארכיון לכוונון מחדש') {
  const state = store.state;
  const desk = state.desks.find((d) => d.id === deskId);
  if (!desk) return { ok: false, error: 'בוט לא נמצא' };
  if (desk.status !== 'retired') return { ok: false, error: 'הבוט אינו בארכיון' };
  desk.status = 'optimizing';
  desk.retiredAt = null;
  desk.retireReason = null;
  desk.openTrade = null;
  desk.dryRunCycles = 0;
  desk.livePnl = 0;
  desk.livePeakPnl = 0;
  desk.liveTrades = [];
  desk.weight = +Math.max(0.04, Number(desk.baseWeight) || defaultWeight(state)).toFixed(3);
  desk.lifecycle = {
    ...(desk.lifecycle || {}),
    action: 'revived',
    reason: why,
    weakReviews: 0,
    evaluatedAt: Date.now(),
  };
  const life = ensureLifecycleMemory(state);
  life.archive = life.archive.filter((a) => a.id !== desk.id);
  logDecision(state, desk, { score: num(desk.lifecycle.score), grade: '—', action: 'revived', reason: why });
  store.log('info', 'דניאל · מחזור חיים', `${desk.label}: ${why}`);
  store.save(true);
  store.emit();
  return { ok: true };
}

export function lifecycleSnapshot(state = store.state) {
  const life = ensureLifecycleMemory(state);
  const desks = Array.isArray(state.desks) ? state.desks : [];
  return {
    life,
    rows: desks.map((desk) => ({
      desk,
      decision: decideBot(desk),
      lifecycle: desk.lifecycle || null,
    })),
    stats: life.stats,
  };
}
