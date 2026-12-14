import { store } from '../store.js';
import { LLM_PROVIDERS } from '../config.js';
import { PROVIDERS } from '../providers.js';
import { addPoolEntry, poolEntries, poolStats } from '../keypool.js';
import { testConnection, colibriConfigured, ollamaPoolSummary, chatDetailed } from '../llm.js';
import { h, num, section, notice, timeAgo, toast, tag } from '../ui.js';
import { feedList } from './shared.js';
import { tick } from '../firm.js';
import { runAiDirector } from '../ai.js';
import { auditSystemTruth } from '../auditor.js';
import { marketState } from '../market.js';
import { renderEducationalChatWidget } from './academy.js';
import { handleTeamCommand, runAutoActions, autoActionsEnabled, recentAutoActions } from '../autopilot_actions.js';
import {
  ensureFirmMemory,
  analyzeDeskWithFreeAi,
  runFullTeamLearningCycle,
  consultFreeAiAndBacktestImprovement,
  runUnderperformingBotsAiImprovementLoop,
  deleteAiLesson,
  clearAllAiLessons
} from '../ai_learning.js';
import { openFreeAiConnectModal } from '../page_context.js';
import { getAutoConnectedAiSummary } from '../local_ai.js';
import { renderTeamTower } from '../team_floors.js';
import { getNostroSummary } from '../nostro.js';

const viewUi = {
  showProxyPanel: false,
  cloudPool: null,
  cloudPoolAt: 0,
  cloudPoolBusy: false,
  warmBusy: false,
  warmLog: null,
};

async function refreshCloudPoolStatus(ui, force = false) {
  if (viewUi.cloudPoolBusy) return;
  if (!force && viewUi.cloudPool && Date.now() - viewUi.cloudPoolAt < 45_000) return;
  viewUi.cloudPoolBusy = true;
  try {
    const urls = ['/api/llm'];
    if (typeof window !== 'undefined' && /localhost|127\.0\.0\.1/.test(window.location.hostname)) {
      urls.push('https://alta-capital.avivashke95.workers.dev/api/llm');
    }
    const results = await Promise.all(urls.map((u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    const cf = results.find((r) => r?.workersAiAvailable || (r?.envPool || []).some((e) => e.provider === 'groq' || e.provider === 'gemini'));
    const local = results[0];
    viewUi.cloudPool = {
      cloud: cf?.envPool || [],
      cloudSummary: cf?.summary || null,
      local: local?.envPool || [],
    };
    viewUi.cloudPoolAt = Date.now();
  } catch { /* ignore */ } finally {
    viewUi.cloudPoolBusy = false;
    ui?.rerender?.();
  }
}

async function runHybridPoolWarmup(ui) {
  if (viewUi.warmBusy) return;
  viewUi.warmBusy = true;
  ui.rerender();
  const lines = [];
  try {
    // 1) Fire a real Free-Cloud rotating call
    const tCloud = Date.now();
    try {
      const cRes = await chatDetailed({
        system: 'You are a concise trading analyst. Reply in 1 short Hebrew sentence.',
        messages: [{ role: 'user', content: 'אשר חיבור תקין לבריכת הטוקנים החינמיים של Alta Capital.' }],
        maxTokens: 90,
        preferWeb: true,
        preferLocal: false,
      });
      lines.push(`☁️ ענן חינמי: ✅ ${cRes.provider}/${cRes.model} (${Date.now() - tCloud}ms)`);
    } catch (err) {
      lines.push(`☁️ ענן חינמי: ⚠️ ${err.message}`);
    }
    // 2) Fire a real Local Intel Arc Ollama call
    const tLoc = Date.now();
    try {
      const lRes = await chatDetailed({
        system: 'You are a concise trading analyst. Reply in 1 short Hebrew sentence.',
        messages: [{ role: 'user', content: 'אשר חימום Intel Arc Ollama מקומי ב-Alta Capital.' }],
        maxTokens: 90,
        preferLocal: true,
        preferWeb: false,
      });
      lines.push(`⚡ Intel Arc Ollama: ✅ ${lRes.provider}/${lRes.model} (${Date.now() - tLoc}ms)`);
    } catch (err) {
      lines.push(`⚡ Intel Arc Ollama: ⚠️ ${err.message}`);
    }
    viewUi.warmLog = { at: Date.now(), lines };
    toast('בדיקת חימום ואיזון בריכת AI הושלמה!', 'ok');
    await refreshCloudPoolStatus(ui, true);
  } finally {
    viewUi.warmBusy = false;
    ui.rerender();
  }
}

function renderWarmAiPoolCard(state, ui) {
  if (!viewUi.cloudPool && !viewUi.cloudPoolBusy) {
    setTimeout(() => refreshCloudPoolStatus(ui, false), 60);
  }
  const tel = state.aiPoolTelemetry || {};
  const pStats = poolStats(state);
  const arc = ollamaPoolSummary(state);
  const cloudList = viewUi.cloudPool?.cloud || [];
  const cloudReady = cloudList.filter((e) => e.status === 'ready').length;
  const cloudCalls = Number(tel.cloudCalls) || 0;
  const ollamaCalls = Number(tel.ollamaCalls) || 0;
  const totalCalls = Math.max(cloudCalls + ollamaCalls, Number(tel.okCalls) || 0);
  const cloudPct = totalCalls > 0 ? Math.round((cloudCalls / totalCalls) * 100) : 0;
  const ollamaPct = totalCalls > 0 ? Math.max(0, 100 - cloudPct) : 0;
  const byProv = Object.values(tel.byProvider || {}).sort((a, b) => (b.calls || 0) - (a.calls || 0));

  return h('div', { class: 'card', style: { marginBottom: '14px', borderColor: 'rgba(56, 189, 248, 0.45)', background: 'rgba(12, 20, 34, 0.94)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px', marginBottom: '10px' } },
      h('div', {},
        h('div', { class: 'row center wrap', style: { gap: '8px' } },
          h('h2', { style: { margin: 0 }, text: '⚡ בריכת AI חמה · טוקנים חינמיים + Intel Arc Ollama' }),
          tag(arc.count > 0 ? `Ollama 100% GPU (${arc.primary})` : 'Ollama במעקב', arc.count > 0 ? 'live' : 'opt'),
          cloudList.length ? tag(`☁️ ענן חינמי: ${cloudReady}/${cloudList.length} זמינים`, cloudReady > 0 ? 'live' : 'opt') : null,
        ),
        h('div', { class: 'card-sub', text: 'סבב מאוזן-מכסה בין כל המודלים החינמיים בענן (Groq ×4 · Gemini ×3 · OpenRouter ×3 · Workers AI 70B · NVIDIA ×2 · Z.ai) במשולב רציף עם Intel Arc Ollama מקומי.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: viewUi.warmBusy,
          onclick: () => runHybridPoolWarmup(ui),
        }, viewUi.warmBusy ? '⏳ מחמם ענן + Ollama…' : '⚡ בדוק וחמם ענן + Ollama עכשיו'),
        h('button', {
          class: 'btn btn-sm',
          disabled: viewUi.cloudPoolBusy,
          onclick: () => refreshCloudPoolStatus(ui, true),
        }, '⟳ רענן סטטוס בריכה'),
      ),
    ),

    h('div', { class: 'grid cols-4', style: { gap: '8px', marginBottom: '10px' } },
      h('div', { class: 'metric' },
        h('span', { text: 'קריאות AI היום (סה״כ)' }),
        h('b', { class: 'mono green', text: `${num(totalCalls || pStats.requestsToday)} קריאות` }),
        h('div', { class: 'tiny muted', text: `ענן חינמי: ${cloudCalls} (${cloudPct}%) · Ollama: ${ollamaCalls} (${ollamaPct}%)` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'טוקנים חינמיים שנוצלו היום (אומדן)' }),
        h('b', { class: 'mono', text: num(tel.estTokensTotal || 0) }),
        h('div', { class: 'tiny muted', text: `ענן: ${num(tel.estCloudTokens || 0)} · מקומי: ${num(tel.estOllamaTokens || 0)}` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'ספקים מוכנים בבריכה' }),
        h('b', { class: 'mono', text: `${pStats.ready}/${pStats.total} מקומי · ${cloudReady}/${cloudList.length || '—'} ענן` }),
        h('div', { class: 'tiny muted', text: `מודל אחרון: ${tel.lastProvider ? `${tel.lastProvider}/${tel.lastModel}` : (state.aiDirector?.model || '—')}` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'פולס סיכון Intel Arc (24/7)' }),
        h('b', { class: 'mono', style: { fontSize: '12.5px' }, text: state.aiBriefing?.at ? timeAgo(state.aiBriefing.at) : 'ממתין לסבב' }),
        h('div', { class: 'tiny muted', text: state.aiBriefing?.model ? `${state.aiBriefing.provider}/${state.aiBriefing.model}` : 'מופעל כל 15 דק׳ בקרון' }),
      ),
    ),

    state.aiBriefing?.text
      ? h('div', { class: 'tiny', style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.28)', marginBottom: '10px', color: '#e2e8f0' } },
          h('strong', { style: { color: '#34d399' }, text: `⚡ פולס אחרון (${state.aiBriefing.provider}/${state.aiBriefing.model}): ` }),
          state.aiBriefing.text,
        )
      : null,

    viewUi.warmLog
      ? h('div', { class: 'tiny mono', style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid rgba(56, 189, 248, 0.3)', marginBottom: '10px' } },
          ...viewUi.warmLog.lines.map((ln) => h('div', { text: ln })),
        )
      : null,

    (byProv.length || cloudList.length)
      ? h('div', { class: 'table-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'ספק / מודל' }),
              h('th', { text: 'סוג' }),
              h('th', { text: 'סטטוס' }),
              h('th', { class: 'num', text: 'קריאות היום' }),
              h('th', { class: 'num', text: 'טוקנים (אומדן)' }),
              h('th', { class: 'num', text: 'זמן תגובה' }),
            )),
            h('tbody', {},
              ...[
                ...byProv.map((r) => h('tr', {},
                  h('td', { class: 'mono tiny', style: { fontWeight: 700 }, text: `${r.provider} · ${r.lastModel || ''}` }),
                  h('td', {}, tag(r.isLocal ? '⚡ Ollama מקומי' : '☁️ ענן חינמי', r.isLocal ? 'live' : 'opt')),
                  h('td', {}, tag(r.lastError ? '⚠ קירור' : '✅ חם ופעיל', r.lastError ? 'opt' : 'live')),
                  h('td', { class: 'num mono', text: String(r.calls || 0) }),
                  h('td', { class: 'num mono', text: num(r.estTokens || 0) }),
                  h('td', { class: 'num mono tiny', text: r.lastLatencyMs ? `${r.lastLatencyMs}ms` : '—' }),
                )),
                ...cloudList
                  .filter((c) => !byProv.some((r) => r.provider === c.provider))
                  .slice(0, 8)
                  .map((c) => h('tr', {},
                    h('td', { class: 'mono tiny', text: `${c.provider} · ${c.model}` }),
                    h('td', {}, tag('☁️ ענן חינמי', 'opt')),
                    h('td', {}, tag(c.status === 'ready' ? '✅ זמין' : c.status === 'exhausted' ? '⏳ מוצה היום' : `⏳ קירור ${c.cooldownSec}s`, c.status === 'ready' ? 'live' : 'dry')),
                    h('td', { class: 'num mono', text: String(c.usesToday || 0) }),
                    h('td', { class: 'num mono', text: num(c.estTokensToday || 0) }),
                    h('td', { class: 'num mono tiny', text: '—' }),
                  )),
              ],
            ),
          ),
        )
      : null,
  );
}

const PIPELINE = [
  ['סריקה', 'איסוף אסטרטגיות, קוד ומחקר מ-GitHub, חדשות ומקורות פתוחים'],
  ['מחקר גאן וזמן', 'ניתוח רב-שנתי של נתונים וגרפים: מחזורי זמן, לוח שנה מסחרי, זוויות/רמות גאן ודפוסים חוזרים'],
  ['בקטסט', 'הרצה על נתוני עבר עם עמלות, walk-forward וניהול סיכון'],
  ['אופטימיזציה', 'כיול מתמטי מותאם למשטר השוק הנוכחי: grid/random search, hill-climb ו-Walk-Forward'],
  ['ביקורת אמת (אמיר)', 'אימות מחמיר של נתוני אמת, חסימת הזיות/נתונים סינתטיים ומניעת Overfitting לפני קידום'],
  ['שערי סיכון', 'PF, DD, יציבות, OOS, expectancy ומספר עסקאות מינימלי'],
  ['גרסה/רובוט', 'אריזת קוד, יצירת רובוט חדש או עדכון קיים לאסטרטגיות שעברו אימות'],
  ['dry-run', 'הרצה על נייר בזמן אמת לאימות לפני קידום'],
  ['חי על נייר', 'מעקב ביצועים, ניתוח סטיות והמשך מיטוב רציף'],
];

function buildOpsTelemetry() {
  const s = store.state || {};
  const nSum = getNostroSummary(s);
  const topPassRate = nSum.squadBestFirm?.payoutSuccessRatePct
    || nSum.readyBots[0]?.strictProof?.payoutSuccessRatePct
    || nSum.evPositiveBots[0]?.strictProof?.payoutSuccessRatePct
    || 0;
  const desks = s.desks || [];
  const liveDesks = desks.filter((d) => d.status === 'live').length;
  const aiLessons = (s.aiMemory?.lessons || []).length;
  return {
    readyCount: nSum.readyBots.length,
    activeCount: nSum.activeBots.length,
    evPosCount: nSum.evPositiveBots.length,
    topPassRate,
    roomActive: nSum.roomActive,
    activeTrials: nSum.roomTrials,
    burnedCount: nSum.roomBlown,
    liveDesks,
    totalDesks: desks.length,
    aiLessons,
  };
}

function renderExecutiveTelemetryCard() {
  const tel = buildOpsTelemetry();
  return h('div', { class: 'card', style: { marginBottom: '14px', padding: '12px 14px', borderColor: 'rgba(56, 189, 248, 0.3)' } },
    h('div', { class: 'grid cols-4', style: { gap: '10px' } },
      h('div', { class: 'metric' }, h('span', { text: 'מוכנות נוסטרו (נבחרת / צי)' }), h('b', { class: 'green mono', text: `${tel.topPassRate}% משיכה · ${tel.readyCount}/${tel.activeCount} עוברים` })),
      h('div', { class: 'metric' }, h('span', { text: 'שולחנות מסחר פעילים' }), h('b', { class: 'mono', text: `${tel.liveDesks} / ${tel.totalDesks} שולחנות` })),
      h('div', { class: 'metric' }, h('span', { text: 'חדר מסחר נוסטרו · שריפה' }), h('b', { class: 'mono', text: `${tel.roomActive} פעילים (${tel.activeTrials} Trial) · ${tel.burnedCount} נשרפו` })),
      h('div', { class: 'metric' }, h('span', { text: 'תפוקת מחקר ו-AI' }), h('b', { class: 'mono', text: `${num(store.state?.stats?.cycles || 0)} מחזורים · ${tel.aiLessons} לקחים` })),
    ),
  );
}

function renderQuickProxyApiPanel(ui) {
  const s = store.state.settings;
  const proxyUrlIn = h('input', {
    type: 'url',
    value: s.cloudflareProxyUrl || 'https://alta-groq.avivashke95.workers.dev/v1',
    placeholder: 'https://your-worker.workers.dev/v1',
    dir: 'ltr',
  });
  const proxyModelIn = h('input', {
    type: 'text',
    value: s.cloudflareProxyModel || 'openai/gpt-oss-120b',
    placeholder: 'openai/gpt-oss-120b',
    dir: 'ltr',
  });
  const proxyKeyIn = h('input', {
    type: 'password',
    value: s.cloudflareProxyKey || '',
    placeholder: 'טוקן לפרוקסי (אופציונלי)',
    dir: 'ltr',
  });

  const apiProviderSel = h('select', {}, Object.entries(LLM_PROVIDERS).map(([k, p]) =>
    h('option', { value: k, selected: (s.llm?.provider || 'groq') === k }, p.label)
  ));
  const apiKeyIn = h('input', {
    type: 'password',
    value: s.llm?.apiKey || '',
    placeholder: 'הדבק מפתח API (gsk_... / AIza... / sk-...)',
    dir: 'ltr',
  });
  const apiModelIn = h('input', {
    type: 'text',
    value: s.llm?.model || 'llama-3.3-70b-versatile',
    placeholder: 'שם מודל (למשל llama-3.3-70b-versatile)',
    dir: 'ltr',
  });

  const activeCount = poolEntries(store.state).length;

  return h('div', { class: 'card', style: { marginBottom: '14px', borderColor: 'rgba(0, 229, 255, 0.4)' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🔌 הגדרת פרוקסי (Cloudflare Worker) וחיבורי API לסוכנים' }),
        h('div', { class: 'card-sub', text: 'הגדר או הוסף כתובת פרוקסי ומפתחות API ישירות מכאן — הכל נשמר אוטומטית בבריכת המודלים ובדאטה-בייס' }),
      ),
      h('div', { class: 'row', style: { gap: '6px' } },
        tag(`${activeCount} חיבורים בבריכה`, 'live'),
        h('button', { class: 'btn btn-sm btn-ghost', onclick: () => ui.go('settings') }, 'הגדרות מלאות ⚙'),
      ),
    ),
    h('div', { class: 'grid cols-2', style: { gap: '14px' } },
      h('div', { class: 'card', style: { background: 'rgba(8, 14, 23, 0.85)' } },
        h('h3', { style: { color: '#7dd3fc', marginBottom: '8px' }, text: '1. פרוקסי Cloudflare Worker' }),
        h('div', { class: 'form-grid' },
          h('div', { class: 'full' }, h('label', { class: 'field' }, 'כתובת Worker Proxy (URL)', proxyUrlIn)),
          h('label', { class: 'field' }, 'מודל הפרוקסי', proxyModelIn),
          h('label', { class: 'field' }, 'מפתח פרוקסי (אופציונלי)', proxyKeyIn),
        ),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
          h('button', {
            class: 'btn btn-sm btn-primary',
            onclick: () => {
              const url = proxyUrlIn.value.trim();
              if (!url) { toast('הזן כתובת פרוקסי תקפה', 'bad'); return; }
              store.mutate((st) => {
                st.settings.cloudflareProxyUrl = url;
                st.settings.cloudflareProxyModel = proxyModelIn.value.trim() || 'openai/gpt-oss-120b';
                st.settings.cloudflareProxyKey = proxyKeyIn.value.trim();
              });
              addPoolEntry(store.state, {
                provider: 'gateway',
                baseUrl: url,
                model: proxyModelIn.value.trim() || 'openai/gpt-oss-120b',
                key: proxyKeyIn.value.trim(),
                label: 'Cloudflare Worker Proxy',
              });
              store.save(true);
              toast('פרוקסי Cloudflare נשמר ונוסף לבריכה!', 'ok');
              ui.rerender();
            },
          }, 'שמור והוסף פרוקסי'),
        ),
      ),

      h('div', { class: 'card', style: { background: 'rgba(8, 14, 23, 0.85)' } },
        h('h3', { style: { color: '#4ade80', marginBottom: '8px' }, text: '2. חיבור API ישיר והוספה לבריכת המודלים' }),
        h('div', { class: 'form-grid' },
          h('label', { class: 'field' }, 'ספק API', apiProviderSel),
          h('label', { class: 'field' }, 'שם מודל', apiModelIn),
          h('div', { class: 'full' }, h('label', { class: 'field' }, 'מפתח API (API Key / Token)', apiKeyIn)),
        ),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
          h('button', {
            class: 'btn btn-sm btn-primary',
            onclick: () => {
              const prov = apiProviderSel.value;
              const key = apiKeyIn.value.trim();
              const mod = apiModelIn.value.trim() || PROVIDERS[prov]?.models?.[0] || 'gpt-4o-mini';
              if (!key && prov !== 'ollama') { toast('הזן מפתח API', 'bad'); return; }
              store.mutate((st) => {
                st.settings.llm = {
                  ...(st.settings.llm || {}),
                  provider: prov,
                  baseUrl: LLM_PROVIDERS[prov]?.baseUrl || PROVIDERS[prov]?.baseUrl || 'https://api.openai.com/v1',
                  model: mod,
                  apiKey: key,
                };
              });
              addPoolEntry(store.state, {
                provider: prov in PROVIDERS ? prov : 'custom',
                baseUrl: LLM_PROVIDERS[prov]?.baseUrl || PROVIDERS[prov]?.baseUrl || '',
                model: mod,
                key,
                label: `API · ${LLM_PROVIDERS[prov]?.label || prov}`,
              });
              store.save(true);
              toast('מפתח ה-API נשמר ונוסף לבריכת המודלים!', 'ok');
              ui.rerender();
            },
          }, 'שמור API והוסף לבריכה'),
          h('button', {
            class: 'btn btn-sm',
            onclick: async () => {
              try {
                const r = await testConnection();
                toast('החיבור ענה: ' + r, 'ok');
              } catch (err) {
                toast('בדיקת החיבור נכשלה: ' + err.message, 'bad');
              }
            },
          }, 'בדוק חיבור עכשיו'),
        ),
      ),
    ),
  );
}

function mount(root, ...children) {
  for (const child of children.flat(6)) {
    if (child == null || child === false) continue;
    root.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return root;
}

// ---------- AI Research Analyst (local Ollama compute working for the team) ----------
const researchUi = { data: null, loading: false, fetchedAt: 0 };
async function loadResearch(ui, { run = false } = {}) {
  if (researchUi.loading) return;
  researchUi.loading = true;
  ui.rerender();
  try {
    const origins = [''];
    if (typeof window !== 'undefined' && (window.location?.protocol === 'https:' || window.location?.port !== '8181')) {
      origins.push('http://127.0.0.1:8181');
    }
    let loaded = null;
    for (const base of origins) {
      try {
        if (run) await fetch(`${base}/api/ai-research/run`, { method: 'POST' }).catch(() => {});
        const r = await fetch(`${base}/api/ai-research?limit=5`, { cache: 'no-store' });
        if (!r.ok) continue;
        const ct = String(r.headers.get('content-type') || '');
        if (!/json/i.test(ct)) continue;
        const parsed = await r.json();
        if (parsed) {
          loaded = parsed;
          break;
        }
      } catch { /* try next origin */ }
    }
    researchUi.data = loaded || { ok: false, reason: 'האנליסט זמין כששרת הבסיס פעיל במחשב', notes: [] };
    researchUi.fetchedAt = Date.now();
  } catch (err) {
    researchUi.data = { ok: false, reason: err.message, notes: [] };
  } finally {
    researchUi.loading = false;
    ui.rerender();
  }
}

function renderAiResearchCard(ui) {
  if (!researchUi.data && !researchUi.loading) setTimeout(() => loadResearch(ui), 60);
  else if (Date.now() - researchUi.fetchedAt > 120000 && !researchUi.loading) setTimeout(() => loadResearch(ui), 60);
  const d = researchUi.data;
  const latest = d?.notes?.[0];
  const list = (title, arr, fmt) => (arr?.length ? h('div', { style: { marginTop: '8px' } },
    h('strong', { class: 'small', text: title }),
    h('ul', { class: 'list-clean' }, ...arr.map((x) => h('li', { class: 'small', style: { overflowWrap: 'anywhere' }, text: fmt(x) })))) : null);
  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(56, 189, 248, 0.45)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🧪 אנליסט מחקר AI — ניתוח אוטומטי של השולחנות והתיק' }),
        h('div', { class: 'card-sub', text: `מנתח את השולחנות והתיק כל ${d?.intervalMin || 10} דקות עם ${d?.model || 'מודל ה-AI'} ומציע שיפורי רווחיות וסיכון.` })),
      h('button', { class: 'btn btn-sm btn-primary', disabled: researchUi.loading, onclick: () => loadResearch(ui, { run: true }) }, researchUi.loading ? '⏳ מנתח…' : '⚡ הרץ ניתוח עכשיו')),
    !d ? h('div', { class: 'small muted', text: 'טוען…' })
      : !d.ok ? h('div', { class: 'small muted', text: `האנליסט לא פעיל: ${d.reason || 'שגיאה'}` })
      : !latest ? h('div', { class: 'small muted', text: 'עדיין אין ניתוחים — הניתוח הראשון ירוץ תוך דקה מהפעלת השרת, או לחץ "הרץ ניתוח עכשיו".' })
      : h('div', {},
          h('div', { class: 'tiny muted', text: `עודכן ${timeAgo(Date.parse(latest.createdAt))} · ${latest.model}${d.lastRun?.error ? ` · ריצה אחרונה נכשלה: ${d.lastRun.error}` : ''}` }),
          h('div', { class: 'small', style: { marginTop: '6px', lineHeight: '1.6', overflowWrap: 'anywhere' }, text: latest.summary }),
          list('ממצאים', latest.findings, (x) => `${x.desk ? `[${x.desk}] ` : ''}${x.issue || ''}${x.suggestion ? ` ← ${x.suggestion}` : ''}`),
          list('רעיונות לפרמטרים', latest.parameterIdeas, (x) => `${x.desk ? `[${x.desk}] ` : ''}${x.param || ''}: ${x.change || ''}${x.reason ? ` (${x.reason})` : ''}`),
          list('דגלי סיכון', latest.riskFlags, (x) => String(x)),
          list('פעולות בעדיפות', latest.priorityActions, (x) => String(x))),
  );
}
// ---------- Team command center: the machine runs by itself, the owner steps in with plain text ----------
const cmdUi = { draft: '', busy: false, thread: [] };

async function sendTeamCommand(ui) {
  const text = (cmdUi.draft || '').trim();
  if (!text || cmdUi.busy) return;
  cmdUi.draft = '';
  cmdUi.busy = true;
  cmdUi.thread.push({ role: 'user', text });
  ui.rerender();
  try {
    const res = await handleTeamCommand(text);
    cmdUi.thread.push({ role: 'team', text: res.reply || (res.ok ? 'בוצע.' : 'לא הצלחתי לבצע.') });
  } catch (err) {
    cmdUi.thread.push({ role: 'team', text: `⚠️ שגיאה: ${err.message}` });
  } finally {
    cmdUi.busy = false;
    cmdUi.thread = cmdUi.thread.slice(-12);
    ui.rerender();
  }
}

function renderTeamCommandCard(ui) {
  const enabled = autoActionsEnabled();
  const recent = recentAutoActions(6);
  const bubble = (m) => h('div', {
    style: { margin: '5px 0', padding: '8px 10px', borderRadius: '10px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: '1.55', fontSize: '13px',
      background: m.role === 'user' ? 'rgba(59, 130, 246, 0.16)' : 'rgba(15, 29, 48, 0.92)' },
  }, h('div', { class: 'tiny muted', text: m.role === 'user' ? 'אתה' : 'הצוות' }), m.text);
  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: enabled ? 'rgba(46, 204, 113, 0.5)' : 'rgba(224, 182, 74, 0.5)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🎛️ מרכז פיקוד הצוות — האוטופיילוט רץ לבד, ואתה מתערב בטקסט' }),
        h('div', { class: 'card-sub', text: 'הפעולות המומלצות מתבצעות אוטומטית. כתוב לצוות חופשי, למשל: "הרץ כיול על 1h" · "סיכון 1%" · "עצור אוטומציה" · או כל הנחיה ("התמקד בקריפטו").' })),
      tag(enabled ? '🤖 אוטופיילוט פעיל' : '⏸ אוטופיילוט כבוי', enabled ? 'live' : 'opt')),
    recent.length ? h('div', { style: { marginBottom: '8px' } },
      h('strong', { class: 'small', text: 'פעולות אחרונות שבוצעו לבד:' }),
      h('ul', { class: 'list-clean' }, ...recent.map((x) => h('li', { class: 'tiny', style: { overflowWrap: 'anywhere' }, text: `${timeAgo(x.at)} · ${x.title}: ${x.result}` })))) : null,
    ...cmdUi.thread.map(bubble),
    h('div', { class: 'row', style: { gap: '8px', marginTop: '8px' } },
      h('input', {
        class: 'input', style: { flex: '1' }, placeholder: 'כתוב הוראה לצוות…', value: cmdUi.draft,
        oninput: (e) => { cmdUi.draft = e.target.value; },
        onkeydown: (e) => { if (e.key === 'Enter') sendTeamCommand(ui); },
      }),
      h('button', { class: 'btn btn-sm btn-primary', disabled: cmdUi.busy, onclick: () => sendTeamCommand(ui) }, cmdUi.busy ? '⏳' : 'שלח'),
      h('button', { class: 'btn btn-sm', onclick: () => runAutoActions({ force: true }).then(() => ui.rerender()) }, '▶ הרץ פעולות מומלצות עכשיו')),
  );
}

export function renderAgents(root, ui) {
  const state = store.state;
  const arc = ollamaPoolSummary(state);
  mount(root,
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'QUANT OPS · COMMAND & AUTOMATION' }),
        h('h1', { text: 'מרכז הפיקוד, צוות הסוכנים ואוטומציה' }),
        h('p', { text: 'ניטור אנליטי של חטיבות המחקר, בקרת אימות הנתונים, מרכז פעולות אוטומטיות והאצת AI על Intel Arc GPU ללא אנימציות מיותרות.' }),
        h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '8px' } },
          arc.count > 0
            ? tag(`⚡ Intel Arc Ollama בבריכת ה-AI (${arc.count} מודלים · ${arc.primary})`, 'live')
            : tag(colibriConfigured() ? 'מוח הצוות: Colibri / מודל מקומי' : 'AI מקומי / ענן פעיל', colibriConfigured() ? 'live' : 'opt'),
          colibriConfigured() && arc.count > 0 ? tag('גיבוי: Colibri + ענן', 'dry') : null,
          state.aiDirector
            ? tag(`החלטה אחרונה: ${state.aiDirector.source === 'model' ? (state.aiDirector.model || 'מודל') : 'כללים מקומיים'} · ${timeAgo(state.aiDirector.at)}`)
            : tag('טרם התקבלה החלטת AI', 'dry'),
        ),
      ),
      h('div', { class: 'head-actions' },
        h('button', {
          class: 'btn btn-sm ' + (viewUi.showProxyPanel ? 'btn-primary' : ''),
          onclick: () => { viewUi.showProxyPanel = !viewUi.showProxyPanel; ui.rerender(); },
        }, '🔌 הגדרת פרוקסי ו-API'),
        h('button', {
          class: 'btn btn-sm btn-primary',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              if (colibriConfigured()) toast('מריץ ניתוח AI מקומי על המערכת...', '');
              await runAiDirector({ useFallback: true }).catch(() => {});
              await tick({ reason: 'manual' });
              ui.rerender();
            } finally {
              btn.disabled = false;
            }
          },
        }, '⚡ הרץ מחזור אופטימיזציה'),
      ),
    ),
  );

  mount(root, renderWarmAiPoolCard(state, ui));
  mount(root, renderExecutiveTelemetryCard());
  mount(root, renderTeamTower(state));
  if (viewUi.showProxyPanel) mount(root, renderQuickProxyApiPanel(ui));

  mount(root, renderTruthAuditorCard(state, ui));
  mount(root, renderTeamCommandCard(ui));
  mount(root, renderAiResearchCard(ui));
  mount(root, renderAiTeamLearningLab(state, ui));
  mount(root, renderEducationalChatWidget(ui, { compact: false }));
  if (!viewUi.showProxyPanel) mount(root, renderQuickProxyApiPanel(ui));

  mount(root, h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
    section('יומן פעילות ומערכת', 'מחקר, אימות, אופטימיזציה והחלטות', feedList(state.events, 45)),
    section('צינור עבודה ותפוקה', 'שלבי העיבוד הכמותיים של הפירמה',
      h('div', { class: 'grid cols-2', style: { marginBottom: '12px' } },
        stat('מחזורים', num(state.stats.cycles || 0)),
        stat('בקטסטים', num(state.stats.backtests || 0)),
        stat('גרסאות/רובוטים', num(state.stats.deployments || 0)),
        stat('סריקות מחקר', num(state.stats.scans || 0)),
      ),
      h('div', { class: 'ops-list' },
        PIPELINE.map(([title, desc], i) => h('div', { class: 'ops-row', title: desc },
          h('div', { class: 'ops-row-main' },
            h('span', { class: 'ops-glyph mono', text: String(i + 1).padStart(2, '0') }),
            h('div', {}, h('div', { class: 'ops-name', text: title }), h('div', { class: 'tiny muted', text: desc })),
          ),
        )),
      ),
    ),
  ));
}

function renderTruthAuditorCard(state, ui) {
  const audit = state.truthAudit || auditSystemTruth(state, marketState);
  const statusTagCls = audit.status === 'verified' ? 'live' : audit.status === 'warning' ? 'opt' : 'paused';
  const statusLabel = audit.status === 'verified' ? 'מאומת · נתוני אמת' : audit.status === 'warning' ? 'מעקב פעיל' : 'הגנת וטו פעילה';

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: audit.status === 'blocked' ? 'rgba(240, 91, 91, 0.5)' : 'rgba(46, 204, 113, 0.4)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '⚖ אמיר · מבקר אמת, אימות עובדות ומניעת הזיות (Anti-Hallucination)' }),
        h('div', { class: 'card-sub', text: 'בודק בכל מחזור שהמערכת פועלת אך ורק על נתוני אמת מהשוק, חוסם Overfitting/עמלות חסרות/המלצות AI מומצאות ומאמת ביצועי אסטרטגיות' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`ציון אמינות: ${audit.score}/100`, statusTagCls),
        tag(statusLabel, statusTagCls),
        tag(`וטו מצטבר: ${audit.vetoesTotal || 0}`, 'dry'),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => {
            store.state.truthAudit = auditSystemTruth(store.state, marketState);
            store.log('info', 'אמיר · ביקורת אמת', store.state.truthAudit.summary);
            store.save();
            toast(`אמיר השלים ביקורת אמת: ${store.state.truthAudit.score}/100`, store.state.truthAudit.status === 'blocked' ? 'bad' : 'ok');
            ui.rerender();
          },
        }, '⚖ הרץ ביקורת אמת עכשיו'),
      ),
    ),
    h('div', { class: 'grid cols-2', style: { gap: '8px', marginTop: '6px' } },
      ...(audit.checks || []).map((c) => h('div', {
        class: 'card',
        style: {
          padding: '9px 11px',
          background: 'rgba(8, 14, 24, 0.85)',
          borderColor: c.status === 'veto' ? 'rgba(240, 91, 91, 0.45)' : c.status === 'warn' ? 'rgba(245, 158, 11, 0.4)' : 'rgba(46, 204, 113, 0.25)',
        },
      },
        h('div', { class: 'row between', style: { marginBottom: '3px' } },
          h('strong', { style: { fontSize: '12.5px', color: '#f8fafc' }, text: c.label }),
          tag(c.status === 'pass' ? '✔ עבר' : c.status === 'warn' ? '⚠ מעקב' : '⛔ וטו', c.status === 'pass' ? 'live' : c.status === 'warn' ? 'opt' : 'paused'),
        ),
        h('div', { class: 'tiny muted', text: c.detail }),
      )),
    ),
    h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: `${audit.summary} · נבדק ${timeAgo(audit.checkedAt)}` }),
  );
}

function stat(label, value) {
  return h('div', { class: 'metric' }, h('span', { text: label }), h('b', { text: value }));
}

function renderAiTeamLearningLab(state, ui) {
  ensureFirmMemory(state);
  const lessons = state.aiLessons || [];
  const metrics = state.aiLearningMetrics || {};
  const desks = state.desks || [];

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(56, 189, 248, 0.45)', background: 'linear-gradient(180deg, rgba(8, 18, 36, 0.95) 0%, rgba(10, 15, 26, 0.95) 100%)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🧠 מעבדת למידת AI מתמשכת ומיטוב פרמטרים (Free AI Team Learning & Optimization Lab)' }),
        h('div', { class: 'card-sub', text: 'מינוף מנועי AI חינמיים ברשת (Gemini, Groq, Claude) לאבחון מעמיק של שולחנות המסחר, זיקוק לקחים ארגוניים מתמשכים והזנת טווחי פרמטרים חדים לליה (Optimizer) ואיתי (Backtester).' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`לקחים בזיכרון: ${lessons.length}`, 'live'),
        tag(`מנוע פעיל: ${metrics.activeProvider || 'Gemini 2.5 Flash (Free Web)'}`, 'opt'),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          style: { background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(52,211,153,0.35)', color: '#6ee7b7' },
          title: 'חשבונות ה-AI מחוברים אוטומטית — לחץ רק להוספת מפתח נוסף',
          onclick: () => openFreeAiConnectModal(ui),
        }, getAutoConnectedAiSummary(state).badgeText),
        h('button', {
          class: 'btn btn-sm btn-primary',
          style: { background: 'linear-gradient(135deg, #0ea5e9, #10b981)', color: '#04131d', border: 'none', fontWeight: '700' },
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = '⏳ מתייעץ עם AI ומריץ בקטסט רב-שנתי...';
            try {
              toast('שולח דוחות ביצועים של בוטים חלשים לצ׳אט ה-AI החינמי ובודק את העצות על שנים של נתוני עבר...', 'info');
              const res = await runUnderperformingBotsAiImprovementLoop(state, { maxBots: 3 });
              if (res.ok) {
                toast(`נבדקו ${res.testedCount} בוטים על היסטוריה רב-שנתית · ${res.improvedCount} שופרו ואומצו בהוכחה!`, res.improvedCount > 0 ? 'ok' : 'info');
              } else {
                toast(res.reason || 'לא נמצאו בוטים לבדיקה', 'warn');
              }
              ui.rerender();
            } catch (err) {
              toast(`שגיאה בתהליך: ${err.message}`, 'bad');
            } finally {
              btn.disabled = false;
              btn.textContent = '🧪 ייעוץ AI לבוטים חלשים + בקטסט רב-שנתי';
            }
          },
        }, '🧪 ייעוץ AI לבוטים חלשים + בקטסט רב-שנתי'),
        h('button', {
          class: 'btn btn-sm',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = '⏳ מריץ למידה...';
            try {
              toast('הצוות מנתח את השולחנות ומחלץ לקחי אופטימיזציה באמצעות AI חינמי...', 'info');
              const res = await runFullTeamLearningCycle(state, { maxDesks: 4 });
              if (res.ok) {
                toast(`הושלם בהצלחה! ${res.analyzedCount} שולחנות עברו אבחון והופקו לקחי פרמטרים (${res.activeProvider})`, 'ok');
              } else {
                toast(res.reason || 'לא בוצעה למידה', 'warn');
              }
              ui.rerender();
            } catch (err) {
              toast(`שגיאה בלמידת AI: ${err.message}`, 'bad');
            } finally {
              btn.disabled = false;
              btn.textContent = '⚡ סבב למידה מהיר';
            }
          },
        }, '⚡ סבב למידה מהיר'),
        lessons.length > 0
          ? h('button', {
              class: 'btn btn-sm btn-ghost',
              style: { color: '#f87171' },
              onclick: () => {
                if (confirm('האם לאפס את כל לקחי ה-AI המצטברים מזיכרון הפירמה?')) {
                  clearAllAiLessons(state);
                  toast('זיכרון ה-AI של הפירמה אופס', 'info');
                  ui.rerender();
                }
              },
            }, '🗑️ נקה מאגר לקחים')
          : null,
      ),
    ),

    // Closed-Loop AI Consultation -> Multi-Year Backtest Proof Log (Before vs After)
    (state.aiConsultations || []).length > 0
      ? h('div', { style: { marginTop: '12px', padding: '10px 12px', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.06)', border: '1px solid rgba(16, 185, 129, 0.3)' } },
          h('div', { class: 'row between wrap', style: { marginBottom: '8px', gap: '6px' } },
            h('strong', { style: { fontSize: '13px', color: '#34d399' }, text: `🧪 יומן ייעוץ AI חינמי + אימות בקטסט על שנים אחורה (${state.aiConsultations.length})` }),
            h('span', { class: 'tiny muted', text: 'כל עצה מה-AI נבדקת מיד מול נתוני עבר אמיתיים ומאומצת רק אם הוכיחה שיפור' }),
          ),
          h('div', { class: 'grid cols-1', style: { gap: '8px', maxHeight: '300px', overflowY: 'auto' } },
            ...(state.aiConsultations || []).slice(0, 8).map((c) => h('div', {
              style: {
                padding: '9px 11px',
                borderRadius: '8px',
                background: 'rgba(8, 14, 24, 0.9)',
                border: `1px solid ${c.improved ? 'rgba(52, 211, 153, 0.45)' : 'rgba(148, 163, 184, 0.22)'}`,
              },
            },
              h('div', { class: 'row between wrap', style: { gap: '6px', marginBottom: '4px' } },
                h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
                  h('strong', { style: { color: '#f8fafc', fontSize: '13px' }, text: `${c.deskLabel} (${c.symbol} · ${c.tf})` }),
                  tag(`${c.candlesCount} נרות · ${c.yearsSpan} שנים (${c.fromDate}→${c.toDate})`, 'dry'),
                  tag(c.provider || 'Free AI', 'opt'),
                ),
                tag(c.improved ? '✅ שיפור הוכח ואומץ' : '🛡️ נדחה (לא שיפר)', c.improved ? 'live' : 'paused'),
              ),
              h('div', { class: 'small', style: { color: '#7dd3fc', marginBottom: '4px' }, text: `עצת ה-AI: ${c.aiDiagnostic}` }),
              h('div', { class: 'grid cols-2', style: { gap: '8px', fontSize: '11.5px' } },
                h('div', { style: { padding: '6px 8px', borderRadius: '6px', background: 'rgba(255,255,255,0.03)' } },
                  h('div', { class: 'tiny muted', text: `לפני (${c.before?.strategyLabel || '—'})` }),
                  h('div', { class: 'mono', text: `תשואה ${c.before?.returnPct}% · PF ${c.before?.profitFactor} · DD ${c.before?.maxDrawdownPct}% · ${c.before?.trades} עסקאות` }),
                ),
                h('div', { style: { padding: '6px 8px', borderRadius: '6px', background: c.improved ? 'rgba(16,185,129,0.1)' : 'rgba(255,255,255,0.03)' } },
                  h('div', { class: 'tiny muted', text: `אחרי עצת ה-AI (${c.after?.strategyLabel || '—'})` }),
                  h('div', { class: 'mono ' + (c.improved ? 'green' : ''), text: `תשואה ${c.after?.returnPct}% · PF ${c.after?.profitFactor} · DD ${c.after?.maxDrawdownPct}% · ${c.after?.trades} עסקאות` }),
                ),
              ),
            )),
          ),
        )
      : null,

    // Active Desks Diagnostics Panel
    h('div', { style: { marginTop: '12px' } },
      h('div', { class: 'row between', style: { marginBottom: '8px' } },
        h('strong', { style: { fontSize: '13px', color: '#93c5fd' }, text: '🔬 דיאגנוסטיקת שולחנות וטווחי פרמטרים מומלצים (Live Desk AI Diagnostics)' }),
        h('span', { class: 'tiny muted', text: 'לחץ על שולחן כדי לאבחן מיידית ולהזריק אילוצים לאופטימייזר' }),
      ),
      h('div', { class: 'grid cols-2', style: { gap: '10px' } },
        ...desks.slice(0, 6).map((desk) => {
          const plan = desk.aiPlan;
          const isVetoed = desk.lastAudit?.vetoed;
          const oosRet = desk.oosMetrics?.returnPct ?? desk.bestReturn ?? null;
          const badgeCls = isVetoed ? 'paused' : (oosRet != null && oosRet > 0 ? 'live' : 'dry');
          return h('div', {
            class: 'card',
            style: {
              padding: '10px 12px',
              background: 'rgba(15, 23, 42, 0.75)',
              border: isVetoed ? '1px solid rgba(248, 113, 113, 0.4)' : '1px solid rgba(56, 189, 248, 0.25)',
            },
          },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('div', { class: 'row', style: { gap: '6px', alignItems: 'center' } },
                h('strong', { style: { color: '#f8fafc' }, text: desk.label }),
                tag(`${desk.symbol} · ${desk.tf}`, 'dry'),
              ),
              h('div', { class: 'row', style: { gap: '6px' } },
                tag(isVetoed ? '⛔ נפסל באמיר' : (oosRet != null ? `OOS: ${oosRet}%` : 'טרם כויל'), badgeCls),
                h('button', {
                  class: 'btn btn-xs btn-primary',
                  onclick: async (e) => {
                    const b = e.currentTarget;
                    b.disabled = true;
                    b.textContent = '⏳ מייעץ ובודק...';
                    try {
                      const res = await consultFreeAiAndBacktestImprovement(desk, state);
                      if (res.ok && res.consultation) {
                        toast(`${desk.label}: ${res.consultation.verdictLabel}`, res.consultation.improved ? 'ok' : 'info');
                      } else {
                        toast(`שגיאה בבדיקה: ${res.reason}`, 'bad');
                      }
                      ui.rerender();
                    } finally {
                      b.disabled = false;
                      b.textContent = '🧪 התייעץ + בדוק בעבר';
                    }
                  },
                }, '🧪 התייעץ + בדוק בעבר'),
              ),
            ),
            plan
              ? h('div', { style: { fontSize: '12px', lineHeight: '1.45', color: '#cbd5e1' } },
                  h('div', { style: { color: '#38bdf8', marginBottom: '3px' } }, `💡 אבחנה: ${plan.rationale || '—'}`),
                  plan.lessonLearned ? h('div', { style: { color: '#fbbf24', marginBottom: '4px' } }, `📌 לקח: ${plan.lessonLearned}`) : null,
                  plan.paramBias && Object.keys(plan.paramBias).length
                    ? h('div', { class: 'row wrap', style: { gap: '4px', marginTop: '4px' } },
                        h('span', { class: 'tiny muted', text: 'טווחי פרמטרים שננעלו:' }),
                        ...Object.entries(plan.paramBias).map(([k, [min, max]]) =>
                          h('span', {
                            style: {
                              fontSize: '11px',
                              background: 'rgba(56, 189, 248, 0.15)',
                              border: '1px solid rgba(56, 189, 248, 0.35)',
                              borderRadius: '4px',
                              padding: '1px 5px',
                              color: '#7dd3fc',
                              fontFamily: 'monospace',
                            },
                            text: `${k}: [${min}, ${max}]`,
                          })
                        ),
                      )
                    : null,
                  h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: `סופק ע"י ${plan.provider || 'AI'} · ${timeAgo(plan.at)}` }),
                )
              : h('div', { class: 'tiny muted', text: 'שולחן זה טרם נותח ע"י AI. לחץ על "אבחן עם AI" כדי לחלץ לקחים וטווחי פרמטרים ממוקדים.' })
          );
        }),
      ),
    ),

    // Persistent Lessons Memory Table / List
    h('div', { style: { marginTop: '14px', borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: '12px' } },
      h('div', { class: 'row between', style: { marginBottom: '8px' } },
        h('strong', { style: { fontSize: '13px', color: '#34d399' }, text: `📚 מאגר הלקחים והזיכרון הארגוני של הפירמה (${lessons.length} לקחים פעילים)` }),
        h('span', { class: 'tiny muted', text: 'לקחים אלו מוזרקים ישירות לאלגוריתם המיטוב ומונעים חזרה על טעויות' }),
      ),
      lessons.length === 0
        ? h('div', {
            style: {
              padding: '14px',
              textAlign: 'center',
              color: '#94a3b8',
              fontSize: '12.5px',
              background: 'rgba(255, 255, 255, 0.02)',
              borderRadius: '6px',
            },
            text: 'מאגר הלקחים עדיין ריק. ברגע שתריץ מחזור למידה או תאבחן שולחן, ה-AI יפיק לקחים קבועים וטווחי פרמטרים שיישמרו כאן.',
          })
        : h('div', { class: 'grid cols-1', style: { gap: '8px', maxHeight: '340px', overflowY: 'auto', paddingRight: '4px' } },
            ...lessons.map((lesson) => h('div', {
              class: 'card',
              style: {
                padding: '9px 12px',
                background: 'rgba(8, 14, 24, 0.85)',
                border: '1px solid rgba(52, 211, 153, 0.3)',
              },
            },
              h('div', { class: 'row between', style: { marginBottom: '4px' } },
                h('div', { class: 'row', style: { gap: '6px', alignItems: 'center' } },
                  h('strong', { style: { color: '#34d399', fontSize: '13px' }, text: lesson.deskLabel || lesson.symbol }),
                  tag(`${lesson.symbol} · ${lesson.tf}`, 'dry'),
                  tag(`ביטחון: ${lesson.confidenceScore}%`, 'live'),
                  tag(lesson.provider || 'Gemini', 'opt'),
                ),
                h('div', { class: 'row', style: { gap: '6px', alignItems: 'center' } },
                  h('span', { class: 'tiny muted', text: timeAgo(lesson.at) }),
                  h('button', {
                    class: 'btn btn-xs btn-ghost',
                    style: { color: '#f87171', padding: '2px 6px', fontSize: '11px' },
                    title: 'מחק לקח זה מזיכרון הפירמה',
                    onclick: () => {
                      deleteAiLesson(lesson.id, state);
                      toast('הלקח נמחק מהזיכרון הארגוני', 'ok');
                      ui.rerender();
                    },
                  }, '🗑️ מחק לקח'),
                ),
              ),
              h('div', { style: { fontSize: '12px', color: '#f1f5f9', marginBottom: '3px' } },
                h('b', { style: { color: '#fbbf24' }, text: '📌 לקח ארגוני: ' }),
                lesson.lessonLearned,
              ),
              lesson.diagnostic ? h('div', { class: 'tiny muted', style: { marginBottom: '3px' }, text: `אבחנה: ${lesson.diagnostic}` }) : null,
              lesson.paramBias && Object.keys(lesson.paramBias).length
                ? h('div', { class: 'row wrap', style: { gap: '4px', marginTop: '3px' } },
                    h('span', { class: 'tiny muted', text: 'אילוצי פרמטרים מיושמים:' }),
                    ...Object.entries(lesson.paramBias).map(([k, [min, max]]) =>
                      h('span', {
                        style: {
                          fontSize: '10.5px',
                          background: 'rgba(52, 211, 153, 0.15)',
                          border: '1px solid rgba(52, 211, 153, 0.35)',
                          borderRadius: '3px',
                          padding: '1px 5px',
                          color: '#6ee7b7',
                          fontFamily: 'monospace',
                        },
                        text: `${k}: [${min}, ${max}]`,
                      })
                    ),
                  )
                : null,
            )),
          ),
    ),
  );
}
