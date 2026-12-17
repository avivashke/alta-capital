// Gann Brain — the Gann module's own brain, proof ledger, research feed and bot pipeline.
// Reads the mirrored state.gannBrain (populated by the Base Server every cycle) and, when
// the page is served by the Base Server itself, refreshes from GET /api/gann-brain.

import { store } from '../store.js';
import { h, tag, num, timeAgo, toast } from '../ui.js';

const brainCache = {
  live: null,
  fetchedAt: 0,
  loading: false,
  busy: false,
  filter: 'all',
};

async function fetchLiveBrain(ui, { force = false } = {}) {
  if (typeof window === 'undefined') return;
  if (!force && Date.now() - brainCache.fetchedAt < 60000) return;
  if (brainCache.loading) return;
  brainCache.loading = true;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch('/api/gann-brain', { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      if (data?.ok) brainCache.live = data;
    }
  } catch { /* cloud site: no local brain endpoint — state mirror is used */ }
  brainCache.loading = false;
  brainCache.fetchedAt = Date.now();
  ui?.rerender?.();
}

async function triggerBrainAction(action, ui) {
  if (brainCache.busy) return;
  brainCache.busy = true;
  toast(action === 'research' ? '🔎 מוח גאן סורק אינטרנט ו-YouTube (מייקל ג׳נקינס קודם)…' : '⚡ מריץ שלב מוח גאן על נתוני אמת…', 'info');
  ui?.rerender?.();
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 60000);
    const res = await fetch('/api/gann-brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action }),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    if (data.report) brainCache.live = data.report;
    brainCache.fetchedAt = Date.now();
    const r = data.result || {};
    if (action === 'research') {
      toast(`🔎 המחקר הושלם: ${r.items ?? 0} פריטים (YouTube ${r.youtube ?? 0} · Web ${r.web ?? 0})`, 'ok');
    } else {
      toast(`⚡ מוח גאן: סדרות ${r.proof?.series ?? 0} · מוכחות ${r.proof?.proven ?? 0} · בוטים שעלו ${r.bots?.graduated ?? 0}`, 'ok');
    }
  } catch (err) {
    toast(`הפעולה זמינה רק כשהאתר מחובר לשרת הבסיס (${err.message})`, 'bad');
  }
  brainCache.busy = false;
  ui?.rerender?.();
}

function tsOf(iso) {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? t : 0;
}

const STAGE_LABEL = {
  queued: ['⏳ בתור לבקטסט', 'opt'],
  backtesting: ['⚙️ בקטסט', 'opt'],
  backtested: ['✓ עבר בקטסט', 'live'],
  entity: ['🤖 בוט-ישות פעיל', 'live'],
  live: ['🟢 חי על נתוני אמת', 'live'],
  retired: ['🗑️ הוצא משירות', 'paused'],
  trashed: ['🗑️ נפסל', 'paused'],
};

const KIND_LABEL = {
  cycle_hit: ['⏳ פגיעת מחזור', 'live'],
  level: ['📐 רמה מוכחת', 'opt'],
  window: ['🔮 חלון זמן מוכח', 'opt'],
};

const FILTERS = [
  ['all', 'הכל'],
  ['jenkins', 'מייקל ג׳נקינס'],
  ['youtube', 'YouTube'],
  ['web', 'אינטרנט'],
];

export function renderGannBrainView({ ui } = {}) {
  setTimeout(() => fetchLiveBrain(ui), 0);
  const mirror = store.state?.gannBrain || null;
  const live = brainCache.live;
  const data = live && (!mirror || tsOf(live.updatedAt) >= tsOf(mirror.updatedAt)) ? live : mirror;

  if (!data) {
    return h('div', { class: 'card', style: { marginTop: '12px' } },
      h('div', { class: 'eyebrow', text: 'GANN BRAIN · מוח גאן אוטונומי' }),
      h('h2', { style: { margin: '4px 0' }, text: '🧠 המוח של מודול גאן' }),
      h('div', { class: 'small muted', style: { lineHeight: 1.7 }, text: 'המוח עוד לא השלים סבב ראשון על המחשב. בסבב הוא בודק את כל תיאוריות גאן ומייקל ג׳נקינס על נתוני אמת, סורק אינטרנט ו-YouTube, ובונה מהם בוטים. ברגע שהסבב יסתיים הנתונים יופיעו כאן.' }),
      h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '10px' } },
        h('button', { class: 'btn btn-sm btn-primary', disabled: brainCache.busy, onclick: () => triggerBrainAction('all', ui) }, brainCache.busy ? '⏳ רץ…' : '⚡ הרץ סבב מוח גאן עכשיו'),
      ),
    );
  }

  const t = data.totals || {};
  const methods = data.methods || [];
  const topConfigs = data.topConfigs || [];
  const evolution = data.history || [];
  const events = data.events || [];
  const research = data.research || [];
  const bots = data.bots || [];
  const gates = data.gates || {};
  const desks = (store.state?.desks || []).filter((d) => d && /^gann_/.test(String(d.strategyId || '')));
  const provenMethods = methods.filter((m) => m.status === 'proven').length;
  const testedMethods = methods.filter((m) => m.tested).length;

  const filteredResearch = research.filter((r) => {
    if (brainCache.filter === 'all') return true;
    if (brainCache.filter === 'jenkins') return (r.tags || []).includes('jenkins');
    return r.kind === brainCache.filter;
  });

  return h('div', { style: { marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '14px' } },

    // Header + KPI strip
    h('div', { class: 'card', style: { borderColor: 'rgba(56, 189, 248, 0.45)' } },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '10px' } },
        h('div', {},
          h('div', { class: 'eyebrow', text: 'GANN BRAIN · מוח גאן אוטונומי · W.D. GANN + MICHAEL S. JENKINS' }),
          h('h2', { style: { margin: '2px 0' }, text: '🧠 מוח גאן — מחקר, הוכחה על נתוני אמת, ובוטים שיורדים לאוויר' }),
          h('div', { class: 'card-sub', text: 'המוח בודק את תיאוריות גאן והשיטות של מייקל ג׳נקינס על נרות אמת שנצברים ב-SQLite, סורק אינטרנט ו-YouTube ללא הרף, ומדרג את התוצאות לפי כללים קשיחים. רק קונפיגורציה שמוכחת באותו נכס ובאותה מסגרת זמן מורשית להפוך לבוט.' }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          h('button', { class: 'btn btn-sm', disabled: brainCache.busy, onclick: () => triggerBrainAction('research', ui) }, brainCache.busy ? '⏳ רץ…' : '🔎 חקור עכשיו (אינטרנט + YouTube)'),
          h('button', { class: 'btn btn-sm btn-primary', disabled: brainCache.busy, onclick: () => triggerBrainAction('all', ui) }, brainCache.busy ? '⏳ רץ…' : '⚡ הרץ סבב עכשיו'),
          h('button', { class: 'btn btn-sm', onclick: () => fetchLiveBrain(ui, { force: true }) }, '🔄 רענן'),
        ),
      ),
      h('div', { class: 'grid cols-4', style: { gap: '10px' } },
        h('div', { class: 'metric' },
          h('span', { text: 'הוכחות מצטברות על נתוני אמת' }),
          h('b', { class: 'mono green', text: `${num(t.provenProofs || 0)} / ${num(t.proofs || 0)}` }),
          h('div', { class: 'tiny muted', text: `${num(t.seriesTested || 0)} סדרות נכס×טווח · ${num(t.configsProven || 0)} קונפיגורציות הוכחו` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'תיאוריות גאן שנבדקו' }),
          h('b', { class: 'mono', text: `${provenMethods} מוכחות / ${testedMethods} נבדקות` }),
          h('div', { class: 'tiny muted', text: `${methods.length} שיטות בקטלוג (גאן + ג׳נקינס + עונתיות)` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'מחקרי אינטרנט ו-YouTube' }),
          h('b', { class: 'mono', text: num(t.researchItems || 0) }),
          h('div', { class: 'tiny muted', text: data.lastResearchAt ? `סבב אחרון ${timeAgo(tsOf(data.lastResearchAt))}` : 'טרם רץ מחקר' }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'בוטי גאן על נתוני אמת' }),
          h('b', { class: 'mono ' + ((t.botsLive || 0) > 0 ? 'green' : ''), text: `${num(t.botsLive || 0)} חיים · ${num(t.botsBacktested || 0)} מאומתים` }),
          h('div', { class: 'tiny muted', text: `${num(t.botsEntities || 0)} ישויות $10k→$100k · ${num(t.botsQueued || 0)} בתור · ${num(t.botsTrashed || 0)} נפסלו` }),
        ),
      ),
    ),

    // Pipeline: research → proof → backtest → live
    h('div', { class: 'card' },
      h('h3', { style: { marginBottom: '8px' }, text: '🔁 מצינור העבודה של מוח גאן — ממחקר ועד בוט חי' }),
      h('div', { class: 'grid cols-4', style: { gap: '10px' } },
        h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(10, 20, 36, 0.85)', border: '1px solid rgba(56, 189, 248, 0.25)' } },
          h('div', { class: 'eyebrow', text: '1 · מחקר' }),
          h('div', { class: 'small', style: { marginTop: '4px' }, text: 'סורק אינטרנט (Bing RSS + Google News) ו-YouTube אחרי שיטות גאן ומייקל ג׳נקינס, ומסווג כל ממצא לפי שיטה.' }),
          h('div', { class: 'tiny mono muted', style: { marginTop: '6px' }, text: `${num(t.researchItems || 0)} פריטים נשמרו ב-SQLite` }),
        ),
        h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(10, 20, 36, 0.85)', border: '1px solid rgba(56, 189, 248, 0.25)' } },
          h('div', { class: 'eyebrow', text: '2 · הוכחה היסטורית' }),
          h('div', { class: 'small', style: { marginTop: '4px' }, text: 'מריץ את מעבדת ההוכחות על היסטוריית כל נכס: מדגם, פגיעה, בסיס אקראי וליפט. נשמר מצטבר ונמדד לאורך זמן.' }),
          h('div', { class: 'tiny mono muted', style: { marginTop: '6px' }, text: `${num(t.provenProofs || 0)} הוכחות · ${num(t.events || 0)} אירועי אמת מתועדים` }),
        ),
        h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(10, 20, 36, 0.85)', border: '1px solid rgba(56, 189, 248, 0.25)' } },
          h('div', { class: 'eyebrow', text: '3 · בקטסט והוכחה קשיחה' }),
          h('div', { class: 'small', style: { marginTop: '4px' }, text: 'קונפיגורציה מוכחת הופכת למועמד בוט (gann_swing_sq9 / gann_time_cycle) ועוברת Holdout נעול, יציבות ±15% ושבעת שערי המציאות.' }),
          h('div', { class: 'tiny mono muted', style: { marginTop: '6px' }, text: `${num(t.botsBacktested || 0)} עברו · ${num(t.botsTrashed || 0)} נפסלו` }),
        ),
        h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(10, 20, 36, 0.85)', border: '1px solid rgba(52, 211, 153, 0.3)' } },
          h('div', { class: 'eyebrow', text: '4 · עלייה לאוויר' }),
          h('div', { class: 'small', style: { marginTop: '4px' }, text: 'בוט שעבר נטען כישות עם קרן $10,000 ויעד $100,000 ונפתח כשולחן שעובר Dry-Run ואז מסחר חי על נתוני אמת בזמן אמת.' }),
          h('div', { class: 'tiny mono muted', style: { marginTop: '6px' }, text: `${num(t.gannDesks || 0)} שולחנות גאן · ${num(t.gannDesksLive || 0)} חיים` }),
        ),
      ),
    ),

    // AI digest
    data.digest?.text
      ? h('div', { class: 'card', style: { borderColor: 'rgba(168, 85, 247, 0.4)' } },
          h('div', { class: 'eyebrow', text: `AI DIGEST · מודל מקומי ${data.digest.model || data.digest.provider || ''}`.trim() }),
          h('div', { class: 'small', style: { whiteSpace: 'pre-wrap', lineHeight: 1.7, marginTop: '4px' }, text: data.digest.text }),
          data.digest.at ? h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: `עודכן ${timeAgo(Number(data.digest.at) || tsOf(data.digest.at))}` }) : null,
        )
      : null,

    // Methods catalogue
    h('div', { class: 'card' },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
        h('div', {},
          h('h3', { style: { margin: 0 }, text: '📚 שיטות גאן וג׳נקינס — מה זה, איך זה עובד, ומה הנתונים אומרים' }),
          h('div', { class: 'card-sub', text: 'כל שיטה מוסברת בפשטות, מראה איך המערכת בודקת אותה על נתוני אמת, ומה מצבה כרגע.' }),
        ),
        tag(`שער הוכחה: מדגם ≥${gates.minSamples || 25} · פגיעה ≥${Math.round((gates.minHitRate || 0.55) * 100)}% · ליפט ≥${gates.minLift || 1.15}`, 'opt'),
      ),
      h('div', { class: 'grid cols-2', style: { gap: '10px', marginTop: '10px' } },
        methods.map((m) => h('div', {
          class: 'panel',
          style: {
            padding: '12px',
            borderRadius: '10px',
            background: 'rgba(9, 17, 30, 0.9)',
            border: `1px solid ${m.status === 'proven' ? 'rgba(52, 211, 153, 0.4)' : m.status === 'testing' ? 'rgba(224, 182, 74, 0.3)' : 'rgba(148, 163, 184, 0.2)'}`,
          },
        },
          h('div', { class: 'row between wrap', style: { gap: '6px', marginBottom: '4px' } },
            h('div', { class: 'row center wrap', style: { gap: '6px' } },
              h('span', { style: { fontSize: '17px' }, text: m.icon }),
              h('b', { style: { fontSize: '13.5px' }, text: m.heName }),
            ),
            tag(m.status === 'proven' ? '✓ הוכח על נתוני אמת' : m.status === 'testing' ? '🔬 נבדק — טרם הוכיח' : '🧰 כלי ניתוח', m.status === 'proven' ? 'live' : m.status === 'testing' ? 'opt' : 'dry'),
          ),
          h('div', { class: 'tiny muted', style: { marginBottom: '6px' }, text: `${m.name} · ${m.teacher}` }),
          h('div', { class: 'small', style: { lineHeight: 1.65, marginBottom: '6px' }, text: m.what }),
          h('div', { class: 'tiny', style: { lineHeight: 1.6, color: '#94a3b8', marginBottom: '6px' } },
            h('span', { style: { color: '#7dd3fc', fontWeight: 600 }, text: 'איך המערכת בודקת: ' }),
            h('span', { text: m.how }),
          ),
          h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
            m.tested
              ? tag(`נכסים: ${m.provenAssets}/${m.testedAssets} הוכחו`, m.provenAssets > 0 ? 'live' : 'dry')
              : null,
            m.tested ? tag(`פגיעה ${Math.round((m.avgHitRate || 0) * 100)}% · ליפט ${m.avgLift}`) : null,
            m.tested ? tag(`${m.provenConfigs}/${m.totalConfigs} קונפיגורציות`) : null,
            m.bots ? tag(`🤖 ${m.bots} בוטים במנוע`, 'opt') : null,
            m.sourceUrl
              ? h('a', { href: m.sourceUrl, target: '_blank', rel: 'noopener noreferrer', class: 'tiny', style: { color: '#7dd3fc' }, text: 'מקור ↗' })
              : null,
          ),
          (m.configIds || []).length
            ? h('div', { class: 'tiny muted mono', style: { marginTop: '6px', wordBreak: 'break-word' }, text: m.configIds.join(' · ') })
            : null,
        )),
      ),
    ),

    // Proof ledger + evolution
    h('div', { class: 'grid cols-2', style: { gap: '14px' } },
      h('div', { class: 'card' },
        h('h3', { style: { marginBottom: '8px' }, text: '📒 ספר ההוכחות המצטבר — הקונפיגורציות החזקות' }),
        topConfigs.length
          ? h('div', { style: { overflowX: 'auto', maxHeight: '420px', overflowY: 'auto' } },
              h('table', { class: 'tbl' },
                h('thead', {}, h('tr', {},
                  h('th', { text: 'קונפיגורציה' }),
                  h('th', { text: 'נכסים' }),
                  h('th', { text: 'פגיעה' }),
                  h('th', { text: 'ליפט' }),
                  h('th', { text: 'מדגם' }),
                )),
                h('tbody', {}, topConfigs.map((c) => h('tr', {},
                  h('td', {},
                    h('div', { class: 'small', style: { fontWeight: 600 }, text: c.label }),
                    h('div', { class: 'tiny muted', text: `${c.origin} · ${c.rule}` }),
                  ),
                  h('td', {}, tag(`${c.provenAssets}/${c.testedAssets}`, c.provenAssets > 0 ? 'live' : 'dry')),
                  h('td', { class: 'mono tiny', text: `${Math.round((c.avgHitRate || 0) * 100)}%` }),
                  h('td', { class: 'mono tiny ' + ((c.avgLift || 0) >= 1.15 ? 'green' : ''), text: String(c.avgLift ?? '—') }),
                  h('td', { class: 'mono tiny muted', text: num(c.samples || 0) }),
                ))),
              ),
            )
          : h('div', { class: 'small muted', text: 'אין עדיין הוכחות מצטברות — המוח ימדוד בסבב הבא.' }),
        h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: 1.6 }, text: 'כל שורה נמדדת על ההיסטוריה של כל נכס בנפרד מול בסיס אקראי. "נכסים" = כמה נכסים עמדו בשער מתוך כמה נבדקו.' }),
      ),
      h('div', { class: 'card' },
        h('h3', { style: { marginBottom: '8px' }, text: '📈 התפתחות ההוכחה לאורך זמן' }),
        evolution.length
          ? h('div', {},
              h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '3px', height: '120px', padding: '6px 0', borderBottom: '1px solid rgba(148,163,184,0.2)' } },
                evolution.map((p) => h('div', {
                  title: `${p.at} · פגיעה ${Math.round((p.avgHitRate || 0) * 100)}% · ליפט ${p.avgLift} · הוכחו ${Math.round((p.provenShare || 0) * 100)}%`,
                  style: {
                    flex: '1 1 0',
                    minWidth: '4px',
                    height: `${Math.max(6, Math.round((p.provenShare || 0) * 100))}%`,
                    background: (p.provenShare || 0) > 0.2 ? 'linear-gradient(180deg, #34d399, #0ea5e9)' : 'linear-gradient(180deg, #64748b, #334155)',
                    borderRadius: '3px 3px 0 0',
                  },
                })),
              ),
              h('div', { class: 'row between', style: { marginTop: '6px' } },
                h('span', { class: 'tiny muted', text: evolution[0].at }),
                h('span', { class: 'tiny muted', text: evolution[evolution.length - 1].at }),
              ),
              h('div', { class: 'tiny muted', style: { marginTop: '6px' }, text: 'גובה העמודה = אחוז הקונפיגורציות שעמדו בשער ההוכחה באותה מדידה. כך רואים אם היתרון של גאן מתחזק או נשחק עם הזמן.' }),
            )
          : h('div', { class: 'small muted', text: 'ההיסטוריה תיבנה אחרי שני סבבי מדידה.' }),
        data.lastProofAt
          ? h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: `מדידת הוכחות אחרונה: ${timeAgo(tsOf(data.lastProofAt))}` })
          : null,
      ),
    ),

    // Real events feed
    h('div', { class: 'card' },
      h('h3', { style: { marginBottom: '8px' }, text: '⚡ אירועי אמת מתועדים — היפוכים, פגיעות מחזור ורמות שהחזיקו' }),
      events.length
        ? h('div', { class: 'grid cols-2', style: { gap: '8px' } },
            events.slice(0, 12).map((e) => h('div', { style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(10, 18, 32, 0.8)', border: '1px solid rgba(148, 163, 184, 0.16)' } },
              h('div', { class: 'row between wrap', style: { gap: '6px' } },
                h('b', { class: 'small', text: e.title || '—' }),
                tag((KIND_LABEL[e.kind] || [e.kind || 'אירוע', 'opt'])[0], (KIND_LABEL[e.kind] || ['', 'opt'])[1]),
              ),
              h('div', { class: 'tiny muted', style: { marginTop: '3px' }, text: `${e.date || ''} · ${e.symbol || ''} ${e.tf || ''} · ${e.detail || ''}` }),
            )),
          )
        : h('div', { class: 'small muted', text: 'אין עדיין אירועים מתועדים.' }),
    ),

    // Research feed
    h('div', { class: 'card' },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
        h('div', {},
          h('h3', { style: { margin: 0 }, text: '🔎 מחקרי גאן אחרונים — אינטרנט ו-YouTube' }),
          h('div', { class: 'card-sub', text: 'המוח סורק מקורות על גאן ומייקל ג׳נקינס, מסווג לפי שיטה, ושומר ב-SQLite. הכותרות אמיתיות ומקושרות למקור.' }),
        ),
        h('div', { class: 'row wrap', style: { gap: '5px' } },
          FILTERS.map(([id, lbl]) => h('button', {
            class: `btn btn-xs ${brainCache.filter === id ? 'btn-primary' : 'btn-ghost'}`,
            onclick: () => { brainCache.filter = id; ui?.rerender?.(); },
          }, lbl)),
        ),
      ),
      filteredResearch.length
        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' } },
            filteredResearch.slice(0, 18).map((r) => h('div', { style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(10, 18, 32, 0.8)', border: '1px solid rgba(148, 163, 184, 0.16)' } },
              h('div', { class: 'row between wrap', style: { gap: '6px' } },
                h('a', {
                  href: r.url || '#',
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  class: 'small',
                  style: { color: '#e2e8f0', fontWeight: 600, textDecoration: 'none' },
                  text: `${r.kind === 'youtube' ? '▶️' : '🌐'} ${r.title}`,
                }),
                h('div', { class: 'row wrap', style: { gap: '4px' } },
                  (r.tags || []).slice(0, 4).map((tg) => tag(tg === 'jenkins' ? 'Michael Jenkins' : tg, tg === 'jenkins' ? 'opt' : 'dry')),
                ),
              ),
              h('div', { class: 'tiny muted', style: { marginTop: '3px' }, text: `${r.channel || r.source || r.kind}${r.publishedAt ? ` · ${String(r.publishedAt).slice(0, 16)}` : ''} · נמצא ${timeAgo(tsOf(r.foundAt))}` }),
              r.summary ? h('div', { class: 'tiny muted', style: { marginTop: '3px', lineHeight: 1.5 }, text: r.summary.slice(0, 220) }) : null,
            )),
          )
        : h('div', { class: 'small muted', style: { marginTop: '6px' }, text: brainCache.filter === 'all' ? 'המחקר עוד לא הופעל — לחץ "חקור עכשיו" או המתן לסבב הבא.' : 'אין פריטים בסינון הזה.' }),
    ),

    // Bot pipeline + live Gann desks
    h('div', { class: 'card' },
      h('h3', { style: { marginBottom: '8px' }, text: '🤖 צינור הבוטים של גאן — מהוכחה לבקטסט ולבוט חי' }),
      bots.length
        ? h('div', { style: { overflowX: 'auto' } },
            h('table', { class: 'tbl' },
              h('thead', {}, h('tr', {},
                h('th', { text: 'בוט' }),
                h('th', { text: 'נכס' }),
                h('th', { text: 'שלב' }),
                h('th', { text: 'OOS' }),
                h('th', { text: 'PF' }),
                h('th', { text: 'Holdout' }),
                h('th', { text: 'חי' }),
                h('th', { text: 'הערה' }),
              )),
              h('tbody', {}, bots.map((b) => {
                const st = STAGE_LABEL[b.stage] || [b.stage, 'opt'];
                return h('tr', {},
                  h('td', {},
                    h('div', { class: 'small', text: `${b.strategyId} · ${b.configId || ''}` }),
                    h('div', { class: 'tiny muted', text: timeAgo(tsOf(b.updatedAt)) }),
                  ),
                  h('td', { class: 'mono tiny', text: `${b.symbol} ${b.tf}` }),
                  h('td', {}, tag(st[0], st[1])),
                  h('td', { class: 'mono tiny ' + ((b.oosReturn || 0) > 0 ? 'green' : ''), text: b.oosReturn == null ? '—' : `${num(b.oosReturn, 1)}%` }),
                  h('td', { class: 'mono tiny', text: b.profitFactor == null ? '—' : num(b.profitFactor, 2) }),
                  h('td', { class: 'mono tiny', text: b.holdoutPct == null ? '—' : `${num(b.holdoutPct, 1)}%` }),
                  h('td', { class: 'mono tiny', text: b.liveTrades ? `${num(b.liveReturn, 1)}% (${b.liveTrades})` : '—' }),
                  h('td', { class: 'tiny muted', style: { maxWidth: '280px' }, text: b.note || '' }),
                );
              })),
            ),
          )
        : h('div', { class: 'small muted', text: 'אין עדיין בוטי גאן בצינור. ברגע שקונפיגורציה תוכח על נכס, המוח יפתח ממנה מועמד ויריץ בקטסט.' }),
      desks.length
        ? h('div', { style: { marginTop: '10px', paddingTop: '8px', borderTop: '1px solid rgba(148,163,184,0.2)' } },
            h('div', { class: 'eyebrow', text: 'שולחנות גאן פעילים במערכת' }),
            h('div', { class: 'grid cols-2', style: { gap: '6px', marginTop: '6px' } },
              desks.slice(0, 10).map((d) => h('div', { class: 'row between wrap', style: { gap: '6px', padding: '6px 8px', borderRadius: '8px', background: 'rgba(10, 18, 32, 0.8)', border: '1px solid rgba(148, 163, 184, 0.14)' } },
                h('span', { class: 'small', text: `${d.label || d.id} · ${d.symbol} ${d.tf}` }),
                h('span', { class: 'row wrap', style: { gap: '4px' } },
                  tag(d.status === 'live' ? '🟢 חי' : d.status === 'retired' ? '🗑️ הוצא' : `⚙️ ${d.status}`, d.status === 'live' ? 'live' : d.status === 'retired' ? 'paused' : 'opt'),
                  h('span', { class: 'tiny mono muted', text: `OOS ${num(d.oosMetrics?.returnPct, 1)}%` }),
                ),
              )),
            ),
          )
        : null,
      h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: 1.6 }, text: 'הערה: בוט גאן נפתח רק מקונפיגורציה שמוכחת על אותו נכס ובאותה מסגרת זמן. בוט שעבר בקטסט והוכחה קשיחה נטען כישות ($10,000 → $100,000) ועובר Dry-Run לפני מסחר חי — אין בוט גאן "לפי תחושה".' }),
    ),
  );
}
