// AI director: turns the model into a member of the investment committee.
// It does not compute numbers — it reads the firm digest, picks the desk to focus on,
// proposes a strategy family and a narrowed parameter range for the next optimization cycle.

import { store } from './store.js';
import { STRATEGY_IDS, STRATEGIES } from './strategies.js';
import { chatDetailed, hasModelKey, hasCloudKey, ollamaConfigured } from './llm.js';

const SYSTEM = `אתה סמנכ"ל ההשקעות של Alta Capital, חברת השקעות שמנוהלת על ידי סוכנים.
אתה מקבל נתוני בקטסט, חלונות walk-forward, Monte Carlo, ניתוח טכני (EMA, RSI, MACD, ADX, ATR, Gann Square of 9), נתונים פונדמנטליסטיים רשמיים (SEC EDGAR: הכנסות, רווח נקי, מכפיל P/E, מרווח נקי, חוב לנכסים; CoinGecko: שווי שוק, נפח, היצע) ומאקרו (VIX, תשואת אג"ח 10 שנים, DXY).
תפקידך: לבחור על איזה שולחן להתמקד עכשיו, איזו משפחת אסטרטגיה לנסות, ואיזה טווח פרמטרים יצמצם את החיפוש תוך שילוב ניתוח טכני + פונדמנטליסטי + גאן.

כללים:
- החזר JSON תקין בלבד, בלי טקסט מסביב ובלי code fences.
- אל תמציא מספרים. השתמש רק במה שמופיע בנתונים.
- אל תבטיח תשואות. זו עבודת מחקר ובקטסט.
- אם שולחן כבר חזק ויציב (חוסן גבוה, OOS חיובי), אל תבזבז עליו את המחזור — התמקד בשולחן חלש.
- אם ה-OOS שלילי אבל החלונות מעורבים, הצע משפחה אחרת עם פחות פרמטרים.
- התחשב במאקרו: כש-VIX גבוה (>25) העדף סטופים רחבים יותר וניהול סיכון הדוק; כשנכס חזק פונדמנטלית (P/E סביר, מרווח נקי גבוה) העדף מעקב מגמה.
- rationale ו-nextActions בעברית, קצרים ומעשיים.`;

function deskSummary(desk) {
  const m = desk.metrics;
  const a = desk.assessment;
  return {
    id: desk.id,
    timeframe: desk.tf,
    kind: desk.kind,
    symbol: desk.symbol,
    status: desk.status,
    version: desk.version,
    strategy: desk.strategyId,
    params: desk.params,
    inSampleReturnPct: desk.isMetrics?.returnPct ?? null,
    outOfSampleReturnPct: desk.oosMetrics?.returnPct ?? null,
    bestReturnPct: desk.bestReturn,
    fullReturnPct: m?.returnPct ?? null,
    profitFactor: m?.profitFactor ?? null,
    trades: m?.trades ?? null,
    maxDrawdownPct: m?.maxDrawdownPct ?? null,
    sharpe: m?.sharpe ?? null,
    robustness: a?.robustness ?? desk.robustness ?? null,
    foldReturns: a?.walkForward?.folds?.map((f) => f.returnPct) ?? [],
    monteCarlo: a?.monteCarlo?.available ? {
      probProfit: a.monteCarlo.probProfit,
      p05: a.monteCarlo.p05,
      ddP95: a.monteCarlo.ddP95,
    } : null,
    technical: desk.technical ? {
      bias: desk.technical.biasLabel,
      confidence: desk.technical.confidence,
      trend: desk.technical.trend?.label,
      rsi: desk.technical.momentum?.rsi,
      volatility: desk.technical.volatility?.regime,
    } : null,
    versions: (desk.history || []).slice(0, 4).map((h) => ({ version: h.version, oos: h.oosReturn, robustness: h.robustness })),
  };
}

// Colibri runs at ~1 tok/s and has a 4096-token window, so the full committee brief
// does not fit and its prefill alone would take minutes. This is the same decision in
// the smallest form that still carries the numbers: one line per desk, the allowed
// families with their ranges, and a short JSON schema.
export function buildColibriPlanPrompt(state = store.state) {
  const rows = state.desks.map((d) => {
    const m = d.metrics;
    return [d.id, d.tf, d.status, d.strategyId || '-',
      d.isMetrics?.returnPct ?? '-', d.oosMetrics?.returnPct ?? '-',
      m?.profitFactor ?? '-', m?.trades ?? '-', m?.maxDrawdownPct ?? '-',
      d.assessment?.robustness ?? d.robustness ?? '-'].join('|');
  });
  const families = STRATEGY_IDS.map((id) => {
    const space = STRATEGIES[id].space || {};
    const ranges = Object.entries(space)
      .filter(([, spec]) => spec.type !== 'bool')
      .map(([k, spec]) => `${k} ${spec.min}-${spec.max}`)
      .join(', ');
    return `${id}: ${ranges}`;
  });
  return `ענה ב-JSON בלבד, בלי הסבר ובלי code fences.
שולחנות (id|טווח|סטטוס|אסטרטגיה|IS%|OOS%|PF|עסקאות|DD%|חוסן):
${rows.join('\n')}

משפחות אסטרטגיה וטווחי פרמטרים:
${families.join('\n')}

בחר שולחן חלש להתמקדות, משפחה מתאימה, וטווחי פרמטרים צרים בתוך הטווחים שלמעלה.
החזר:
{"focusDesk":"<id>","strategyId":"<family>","paramBias":{"<param>":[min,max]},"rationale":"משפט קצר בעברית","nextActions":["פעולה","פעולה"]}`;
}

export function buildPrompt(state = store.state) {
  const allowed = Object.fromEntries(STRATEGY_IDS.map((id) => [id, Object.fromEntries(
    Object.entries(STRATEGIES[id].space).map(([k, spec]) => [
      k,
      spec.type === 'bool' ? 'bool' : [spec.min, spec.max],
    ]),
  )]));
  return `מצב החברה (JSON):
${JSON.stringify({
    capital: state.settings.capital,
    riskPerTrade: state.settings.riskPerTrade,
    userDirectives: (state.teamDirectives || []).slice(-5).map((x) => x.text),
    thresholds: {
      promotionDeltaPct: state.settings.promotionDelta,
      minRobustness: state.settings.minRobustness,
      minProfitFactor: state.settings.minProfitFactor,
      minTrades: state.settings.minTrades,
    },
    platform: state.settings.platform,
    desks: state.desks.map(deskSummary),
    macro: state.fundamentals?.macro || null,
    fundamentals: Object.fromEntries(
      Object.entries(state.fundamentals?.assets || {}).map(([sym, f]) => [
        sym,
        { score: f.score, bias: f.bias, pe: f.pe ?? null, netMarginPct: f.netMarginPct ?? null, marketCap: f.marketCap ?? null },
      ]),
    ),
    recentEvents: (state.events || []).slice(0, 8).map((e) => e.text),
  }, null, 2)}

משפחות האסטרטגיה המותרות והטווחים שלהן:
${JSON.stringify(allowed, null, 2)}

החזר JSON עם הסכימה הזו בדיוק:
{
  "focusDesk": "<אחד מה-id של השולחנות>",
  "strategyId": "<אחד ממשפחות האסטרטגיה>",
  "paramBias": { "<שם פרמטר>": [min, max] },
  "rationale": "משפט אחד שמסביר למה זה הצעד הנכון עכשיו",
  "review": { "verdict": "הערכה קצרה של מצב התיק", "risks": ["סיכון 1", "סיכון 2"], "watch": ["מה לעקוב אחריו"] },
  "nextActions": ["פעולה 1", "פעולה 2", "פעולה 3"]
}`;
}

export function parseJsonReply(text) {
  if (!text) return null;
  let cleaned = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = cleaned.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < cleaned.length; i++) {
    if (cleaned[i] === '{') depth++;
    else if (cleaned[i] === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(cleaned.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function pickFocusDesk(desks) {
  const scored = [...desks].sort((a, b) => {
    const ra = a.assessment?.robustness ?? a.robustness ?? -1;
    const rb = b.assessment?.robustness ?? b.robustness ?? -1;
    return ra - rb;
  });
  return scored[0] || desks[0];
}

export function sanitizePlan(raw, state = store.state) {
  const desks = Array.isArray(state?.desks) ? state.desks : [];
  const focus = desks.find((d) => d.id === raw?.focusDesk) || pickFocusDesk(desks);
  if (!focus) {
    const fallbackStrategy = STRATEGY_IDS.includes(raw?.strategyId) ? raw.strategyId : 'ema_trend';
    return {
      focusDesk: null,
      strategyId: fallbackStrategy,
      paramBias: {},
      rationale: String(raw?.rationale || '').slice(0, 400),
      review: null,
      nextActions: [],
    };
  }
  const strategyId = STRATEGY_IDS.includes(raw?.strategyId) ? raw.strategyId : (focus.strategyId || 'ema_trend');
  const space = STRATEGIES[strategyId].space;
  const paramBias = {};

  if (raw?.paramBias && typeof raw.paramBias === 'object') {
    for (const [key, range] of Object.entries(raw.paramBias)) {
      const spec = space[key];
      if (!spec || spec.type === 'bool' || !Array.isArray(range) || range.length !== 2) continue;
      const a = Number(range[0]);
      const b = Number(range[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const lo = Math.max(spec.min, Math.min(a, b));
      const hi = Math.min(spec.max, Math.max(a, b));
      if (hi - lo < (spec.type === 'int' ? 2 : 0.05)) continue;
      paramBias[key] = spec.type === 'int'
        ? [Math.round(lo), Math.round(hi)]
        : [+lo.toFixed(2), +hi.toFixed(2)];
    }
  }

  const review = raw?.review && typeof raw.review === 'object' ? {
    verdict: String(raw.review.verdict || '').slice(0, 300),
    risks: Array.isArray(raw.review.risks) ? raw.review.risks.slice(0, 4).map((r) => String(r).slice(0, 160)) : [],
    watch: Array.isArray(raw.review.watch) ? raw.review.watch.slice(0, 4).map((r) => String(r).slice(0, 160)) : [],
  } : null;

  return {
    focusDesk: focus.id,
    strategyId,
    paramBias,
    rationale: String(raw?.rationale || '').slice(0, 400),
    review,
    nextActions: Array.isArray(raw?.nextActions)
      ? raw.nextActions.slice(0, 4).map((a) => String(a).slice(0, 200))
      : [],
  };
}

export function applyPlan(plan, { source = 'model', model = null } = {}) {
  const state = store.state;
  const desk = state.desks.find((d) => d.id === plan.focusDesk);
  if (!desk) return null;
  desk.aiPlan = {
    strategyId: plan.strategyId,
    paramBias: plan.paramBias,
    rationale: plan.rationale,
    at: Date.now(),
    consumed: false,
  };
  desk.aiReview = plan.review ? { ...plan.review, at: Date.now() } : desk.aiReview;
  state.aiDirector = {
    at: Date.now(),
    source,
    model,
    focusDesk: desk.id,
    focusLabel: desk.label,
    plan,
  };
  store.log(
    'info',
    'אוריה · CIO',
    `החלטת AI: להתמקד ב-${desk.label} · ${STRATEGIES[plan.strategyId]?.label || plan.strategyId}${plan.rationale ? ' — ' + plan.rationale.slice(0, 110) : ''}`,
  );
  store.save();
  store.emit();
  return desk;
}

export function localPlan(state = store.state) {
  const desks = state.desks;
  const focus = [...desks].sort((a, b) => {
    const ra = (a.lastAudit?.vetoed ? -50 : 0) + (a.assessment?.robustness ?? a.robustness ?? -1);
    const rb = (b.lastAudit?.vetoed ? -50 : 0) + (b.assessment?.robustness ?? b.robustness ?? -1);
    return ra - rb;
  })[0];
  const regimePreferred = (focus?.marketRegime?.recommendedFamilies || []).filter((s) => STRATEGY_IDS.includes(s) && s !== focus?.strategyId);
  const fallbackPool = STRATEGY_IDS.filter((s) => s !== focus?.strategyId);
  const nextStrategy = regimePreferred[0] || fallbackPool[Math.floor(Math.random() * fallbackPool.length)] || focus?.strategyId;
  return sanitizePlan({
    focusDesk: focus?.id,
    strategyId: nextStrategy,
    paramBias: focus?.marketRegime?.paramBias || {},
    rationale: focus?.marketRegime?.label
      ? `בחירה מקומית מותאמת משטר (${focus.marketRegime.label}): מעבר של ${focus.label} למשפחת ${STRATEGIES[nextStrategy]?.label || nextStrategy}.`
      : 'בחירה מקומית: השולחן עם החוסן הנמוך ביותר עובר למשפחה חלופית מתוך 10 האסטרטגיות.',
    review: {
      verdict: 'מצב התיק נבדק בכללים כמותיים מותאמי משטר שוק.',
      risks: ['ייתכנו שינויי משטר פתאומיים', 'פער בין בקטסט לנייר חי'],
      watch: ['חוסן מתחת לסף', 'drawdown עולה', 'חותמת אמיר'],
    },
    nextActions: ['להריץ מחזור כיול על השולחן החלש', 'לאמת מול ביקורת האמת של אמיר'],
  }, state);
}

export async function runAiDirector({ useFallback = false } = {}) {
  const state = store.state;
  if (!hasModelKey()) {
    if (!useFallback) return { ok: false, reason: 'no-model-key' };
    const plan = localPlan(state);
    applyPlan(plan, { source: 'local-rules' });
    return { ok: true, source: 'local-rules', plan };
  }
  let reply;
  let used = null;
  try {
    const fullPrompt = buildPrompt(state);
    const localOllamaActive = ollamaConfigured(state);
    const useCompact = (!hasCloudKey(state) && localOllamaActive) || fullPrompt.length > 7500;
    const promptContent = useCompact ? buildColibriPlanPrompt(state) : fullPrompt;
    // Hybrid routing: allow chatDetailed to balance free cloud token pools (Groq/Gemini/OpenRouter/WorkersAI/NVIDIA)
    // seamlessly alongside local Intel Arc Ollama instead of pinning exclusively to one side.
    used = await chatDetailed({
      system: SYSTEM,
      messages: [{ role: 'user', content: promptContent }],
      maxTokens: 900,
      preferWeb: true,
      preferLocal: false,
      preferColibri: false,
    });
    reply = used.text;
  } catch (err) {
    if (!useFallback) return { ok: false, reason: err.message };
    const plan = localPlan(state);
    applyPlan(plan, { source: 'local-rules' });
    return { ok: true, source: 'local-rules', plan, error: err.message };
  }
  const parsed = parseJsonReply(reply);
  if (!parsed) {
    if (!useFallback) return { ok: false, reason: 'invalid-json', raw: String(reply).slice(0, 200) };
    const plan = localPlan(state);
    applyPlan(plan, { source: 'local-rules' });
    return { ok: true, source: 'local-rules', plan, error: 'invalid-json' };
  }
  const plan = sanitizePlan(parsed, state);
  const model = used ? `${used.provider}/${used.model}` : null;
  const desk = applyPlan(plan, { source: 'model', model });
  return {
    ok: true,
    source: 'model',
    plan,
    desk: desk?.id,
    provider: used?.provider || null,
    model: used?.model || null,
    accountId: used?.accountId || null,
    entryLabel: used?.label || null,
    attempts: used?.attempts || [],
  };
}
