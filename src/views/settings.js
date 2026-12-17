import { mount } from '../ui.js';
import { store } from '../store.js';
import { LLM_PROVIDERS, PLATFORMS, DISCLAIMER } from '../config.js';
import { testConnection, testPoolEntry } from '../llm.js';
import { PROVIDERS, PROVIDER_ORDER } from '../providers.js';
import { addPoolEntry, entryStatus, limitsFor, movePoolEntry, parseCloudflareKeys, parseWorkerProxies, poolEntries, poolStats, removePoolEntry, resetCooldowns } from '../keypool.js';
import { h, notice, toast, openModal, downloadFile, timeAgo, tag, copyText, commandBlock } from '../ui.js';
import { syncFromCloud, syncBidirectional, buildMagicSyncUrl } from '../remote.js';
import { dbState, testDatabaseConnection, pushStateToDatabase, pullFromDatabase, checkBaseServerHealth } from '../db.js';
import * as webllm from '../webllm.js';
import { discoverLocalAiModels, syncLocalModelsToPool, RECOMMENDED_LOCAL_MODELS } from '../local_ai.js';

let localAiScanState = { scanning: false, result: null };

export function renderSettings(root, ui) {
  const s = store.state.settings;

  const provider = h('select', {
    onchange: (e) => {
      const p = LLM_PROVIDERS[e.target.value];
      if (p) {
        baseUrl.value = p.baseUrl;
        model.value = p.model;
        keyInput.placeholder = p.keyHint || '';
      }
    },
  }, Object.entries(LLM_PROVIDERS).map(([k, p]) => h('option', { value: k, selected: s.llm.provider === k }, p.label)));

  const baseUrl = h('input', { type: 'url', value: s.llm.baseUrl || '', placeholder: 'https://api.openai.com/v1', dir: 'ltr' });
  const model = h('input', { type: 'text', value: s.llm.model || '', placeholder: 'gpt-4o-mini', dir: 'ltr' });
  const keyInput = h('input', { type: 'password', value: s.llm.apiKey || '', placeholder: 'sk-...', dir: 'ltr', autocomplete: 'off' });
  const temperature = h('input', { type: 'number', min: '0', max: '1.5', step: '0.1', value: s.llm.temperature });
  const preferColibri = h('input', { type: 'checkbox', checked: s.llm.preferColibri !== false });

  const autopilot = h('input', { type: 'checkbox', checked: s.autopilot });
  const tickSeconds = h('input', { type: 'number', min: '3', max: '120', value: s.tickSeconds });
  const capital = h('input', { type: 'number', min: '100', step: '500', value: s.capital });
  const risk = h('input', { type: 'number', min: '0.1', max: '10', step: '0.1', value: +(s.riskPerTrade * 100).toFixed(2) });
  const maxDd = h('input', { type: 'number', min: '5', max: '90', step: '1', value: +(s.maxDrawdown * 100).toFixed(0) });
  const minTrades = h('input', { type: 'number', min: '3', max: '100', value: s.minTrades });
  const minPf = h('input', { type: 'number', min: '0.5', max: '3', step: '0.05', value: s.minProfitFactor });
  const minRobust = h('input', { type: 'number', min: '0', max: '100', step: '1', value: s.minRobustness ?? 50 });
  const cloudSync = h('input', { type: 'checkbox', checked: s.cloudSync !== false });
  const delta = h('input', { type: 'number', min: '0.1', max: '20', step: '0.1', value: s.promotionDelta });
  const platform = h('select', {}, Object.entries(PLATFORMS).map(([k, p]) => h('option', { value: k, selected: s.platform === k }, `${p.label} (${p.lang})`)));

  const ghToken = h('input', { type: 'password', value: s.github.token || '', placeholder: 'github_pat_...', dir: 'ltr', autocomplete: 'off' });
  const ghOwner = h('input', { type: 'text', value: s.github.owner || '', placeholder: 'your-username', dir: 'ltr' });
  const ghRepo = h('input', { type: 'text', value: s.github.repo || '', placeholder: 'alta-context', dir: 'ltr' });
  const ghPath = h('input', { type: 'text', value: s.github.path || 'firm/context.json', dir: 'ltr' });

  const newsEndpoint = h('input', { type: 'url', value: s.news.endpoint || '', placeholder: 'https://newsapi.org/v2/everything?q=bitcoin&language=he', dir: 'ltr' });
  const newsKey = h('input', { type: 'password', value: s.news.apiKey || '', placeholder: 'API key', dir: 'ltr', autocomplete: 'off' });

  const save = () => {
    store.mutate((st) => {
      st.settings.llm = {
        // Keep every other brain setting (preferColibri, cooldowns, chosen local model)
        // instead of wiping the object on each save.
        ...(st.settings.llm || {}),
        provider: provider.value,
        baseUrl: baseUrl.value.trim(),
        model: model.value.trim(),
        apiKey: keyInput.value.trim(),
        temperature: Number(temperature.value) || 0.4,
        preferColibri: preferColibri.checked,
      };
      st.settings.autopilot = autopilot.checked;
      st.settings.tickSeconds = Math.max(3, Number(tickSeconds.value) || 7);
      st.settings.capital = Math.max(100, Number(capital.value) || 25000);
      st.settings.riskPerTrade = Math.min(0.1, Math.max(0.001, (Number(risk.value) || 1.5) / 100));
      st.settings.maxDrawdown = Math.min(0.9, Math.max(0.05, (Number(maxDd.value) || 30) / 100));
      st.settings.minTrades = Math.max(3, Number(minTrades.value) || 10);
      st.settings.minProfitFactor = Math.max(0.5, Number(minPf.value) || 1.15);
      st.settings.minRobustness = Math.max(0, Math.min(100, Number(minRobust.value) || 50));
      st.settings.cloudSync = cloudSync.checked;
      st.settings.promotionDelta = Math.max(0.1, Number(delta.value) || 0.1);
      st.settings.platform = platform.value;
      st.settings.github = { token: ghToken.value.trim(), owner: ghOwner.value.trim(), repo: ghRepo.value.trim(), path: ghPath.value.trim() || 'firm/context.json' };
      st.settings.news = { endpoint: newsEndpoint.value.trim(), apiKey: newsKey.value.trim() };
      store.log('info', 'ניהול', 'ההגדרות עודכנו');
    });
    toast('ההגדרות נשמרו', 'ok');
  };

  const importFile = h('input', {
    type: 'file',
    accept: '.json,application/json',
    style: { display: 'none' },
    onchange: async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        store.importJson(await file.text());
        toast('המצב נטען מהקובץ', 'ok');
        ui.go('overview');
      } catch (err) {
        toast('טעינה נכשלה: ' + err.message, 'bad');
      }
    },
  });

  mount(root, 
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Control room · Database · Model Pool · Netlify 24/7' }),
        h('h1', { text: 'הגדרות, מסד נתונים ובריכת מודלים' }),
        h('p', { text: 'חיבור מסד הנתונים (מסד נתונים מקומי SQLite / Cloudflare), בריכת המודלים (API + Cloudflare Workers Proxies), וריצה 24/7 ב-Netlify.' }),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-primary', onclick: async () => { save(); try { const r = await testConnection(); toast('בריכת המודלים ענתה: ' + r, 'ok'); } catch (err) { toast('בדיקת חיבור נכשלה: ' + err.message, 'bad'); } } }, 'שמור ובדוק בריכת מודלים'),
      ),
    ),
  );

  mount(root, dbCard(ui));
  mount(root, setupGuideCard());

  const directApiCard = h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'הגדרת חיבור API ישיר (Direct LLM API / Custom Endpoint)' }),
        h('div', { class: 'card-sub', text: 'חיבור ישיר לכל ספק מודל (OpenAI, Groq, Gemini, Anthropic, OpenRouter, Cloudflare או שרת פרוקסי מותאם)' }),
      ),
      tag(s.llm?.apiKey ? 'מפתח API מוגדר' : 'ללא מפתח ישיר', s.llm?.apiKey ? 'live' : 'dry'),
    ),
    h('div', { class: 'form-grid' },
      field('ספק מודל (Provider)', provider),
      field('שם מודל (Model)', model),
      h('div', { class: 'full' }, field('כתובת API / Proxy Base URL', baseUrl)),
      field('מפתח API / Token', keyInput),
      field('Temperature (יצירתיות 0-1.5)', temperature),
      field('מוח הצוות: Colibri מקומי לפני הענן (איטי אך פרטי)', preferColibri),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '12px' } },
      h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: () => {
          save();
          if (keyInput.value.trim() || baseUrl.value.trim()) {
            addPoolEntry(store.state, {
              provider: provider.value in PROVIDERS ? provider.value : 'custom',
              baseUrl: baseUrl.value.trim(),
              model: model.value.trim(),
              key: keyInput.value.trim(),
              label: `API · ${LLM_PROVIDERS[provider.value]?.label || provider.value}`,
            });
            store.save(true);
            store.emit();
          }
          toast('הגדרות ה-API הישיר נשמרו ונוספו לבריכה', 'ok');
          ui.rerender();
        },
      }, 'שמור חיבור API והוסף לבריכה'),
      h('button', {
        class: 'btn btn-sm',
        onclick: async () => {
          save();
          try {
            const r = await testConnection();
            toast('חיבור ה-API ענה בהצלחה: ' + r, 'ok');
          } catch (err) {
            toast('בדיקת ה-API נכשלה: ' + err.message, 'bad');
          }
        },
      }, 'בדוק חיבור API'),
    ),
  );

  const binanceCfg = s.binance || {};
  const binKey = h('input', { type: 'password', value: binanceCfg.apiKey || '', placeholder: 'Binance Testnet API Key', dir: 'ltr', autocomplete: 'off' });
  const binSecret = h('input', { type: 'password', value: binanceCfg.apiSecret || '', placeholder: 'Binance Testnet Secret Key', dir: 'ltr', autocomplete: 'off' });
  const binProxy = h('input', { type: 'url', value: binanceCfg.proxyUrl || '', placeholder: 'https://your-market-proxy.workers.dev (אופציונלי)', dir: 'ltr' });

  const exchangeApiCard = h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'הגדרת API ופרוקסי לבורסה (Binance Testnet & Market Proxy)' }),
        h('div', { class: 'card-sub', text: 'מפתחות API למסחר דמה מול Binance Testnet ופרוקסי אופציונלי לנתוני שוק' }),
      ),
      tag(binanceCfg.apiKey ? 'Binance API מוגדר' : 'סימולציה מקומית', binanceCfg.apiKey ? 'live' : 'dry'),
    ),
    h('div', { class: 'form-grid' },
      field('Binance Testnet API Key', binKey),
      field('Binance Testnet Secret Key', binSecret),
      h('div', { class: 'full' }, field('כתובת פרוקסי לנתוני שוק / בורסה (Proxy URL — אופציונלי)', binProxy)),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '12px' } },
      h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: () => {
          store.mutate((st) => {
            st.settings.binance = {
              ...(st.settings.binance || {}),
              apiKey: binKey.value.trim(),
              apiSecret: binSecret.value.trim(),
              proxyUrl: binProxy.value.trim(),
            };
          });
          toast('הגדרות ה-API והפרוקסי לבורסה נשמרו', 'ok');
          ui.rerender();
        },
      }, 'שמור מפתחות ופרוקסי בורסה'),
    ),
  );

  mount(root, h('section', { 'aria-label': 'חיבור AI ובריכת מודלים', style: { marginTop: '14px' } },
    h('h2', { style: { margin: '0 0 6px', fontSize: '20px' }, text: 'הגדרת פרוקסי, חיבורי API ובריכת מודלים' }),
    h('p', { class: 'small muted', style: { margin: '0 0 10px', lineHeight: '1.7' } },
      'הסוכנים עובדים עם בריכת מודלים משולבת: פרוקסים של Cloudflare Workers, חיבור API ישיר, חשבונות Cloudflare Workers AI, מפתחות ספקים (Groq, Gemini, OpenRouter ועוד) וגיבוי אוטומטי דרך Netlify Function Proxy (/api/llm).'),
    proxyCard(ui),
    directApiCard,
    poolCard(ui),
    localComputeAiCard(ui),
    exchangeApiCard,
    webllmCard(ui),
  ));

  mount(root, tradingviewCard(ui));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'סיכון והפעלה' }), h('div', { class: 'card-sub', text: 'שערי הקידום והקצאת ההון' }))),
    h('div', { class: 'form-grid' },
      h('div', { class: 'full' }, h('label', { class: 'check' }, autopilot, 'אוטופיילוט — הסוכנים רצים לבד כל כמה שניות')),
      field('שניות בין מחזורים', tickSeconds),
      field('הון מדומה ($)', capital),
      field('סיכון לעסקה (%)', risk),
      field('Max DD (%)', maxDd),
      field('מינימום עסקאות', minTrades),
      field('Profit Factor מינימלי', minPf),
      field('חוסן סטטיסטי מינימלי (0-100)', minRobust),
      field('סף שיפור לגרסה (%)', delta),
      h('div', { class: 'full' }, field('פלטפורמת יעד לקוד', platform)),
    ),
    h('div', { class: 'small muted', style: { marginTop: '8px' } },
      'הסף קובע מתי נפתחת גרסה חדשה: שיפור של ' + s.promotionDelta + '% ומעלה ב-OOS, בתנאי שהמדדים עוברים את שערי הסיכון.',
    ),
  ));

  mount(root, h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'זיכרון החברה ב-GitHub' }), h('div', { class: 'card-sub', text: 'Contents API · טוקן fine-grained עם contents:write' }))),
      h('div', { class: 'form-grid' },
        h('div', { class: 'full' }, field('טוקן GitHub', ghToken)),
        field('Owner', ghOwner),
        field('Repository', ghRepo),
        h('div', { class: 'full' }, field('נתיב הקובץ בריפו', ghPath)),
      ),
      fun('אפשר לשמור את הקונטקסט (פרמטרים, מדדים, רעיונות) בכל מחזור או ידנית ממסך המחקר.'),
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'חדשות ורשתות' }), h('div', { class: 'card-sub', text: 'endpoint שמחזיר JSON עם articles/items/data' }))),
      h('div', { class: 'form-grid' },
        h('div', { class: 'full' }, field('כתובת endpoint', newsEndpoint)),
        h('div', { class: 'full' }, field('מפתח (אופציונלי)', newsKey)),
      ),
      fun('דוגמה: NewsAPI — https://newsapi.org/v2/everything?q=bitcoin&language=he. אפשר גם RSS-to-JSON. Reddit ו-Fear & Greed עובדים ללא מפתח.'),
    ),
  ));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'הרצה 24/7 בענן' }), h('div', { class: 'card-sub', text: 'GitHub Actions כותב data/state.json והדשבורד קורא משם' })),
      store.state.remote?.updatedAt ? tag('ענן מחובר', 'live') : tag('מקומי בלבד', 'dry'),
    ),
    h('div', { class: 'form-grid' },
      h('div', { class: 'full' }, h('label', { class: 'check' }, cloudSync, 'טען מצב מהענן אוטומטית (מכבה אוטופיילוט מקומי כדי שלא ירוצו שני מנועים)')),
      h('div', { class: 'full' },
        h('div', { class: 'small muted' },
          store.state.remote?.updatedAt
            ? `עדכון אחרון מהענן: ${new Date(store.state.remote.updatedAt).toLocaleString('he-IL')} · ${store.state.remote.cycles || 0} מחזורים · מקור ${store.state.remote.source}`
            : 'לא נמצא data/state.json. אחרי שה־runner הראשון ידחוף אותו, הדשבורד ייטען ממנו לבד.',
        ),
      ),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
      h('button', {
        class: 'btn btn-sm',
        onclick: async () => {
          try {
            const res = await syncFromCloud({ force: true });
            toast(res.ok ? `נטען עדכון מהענן · ${timeAgo(Date.parse(res.updatedAt))}` : res.reason, res.ok ? 'ok' : 'bad');
            ui.rerender();
          } catch (err) { toast(err.message, 'bad'); }
        },
      }, '⟳ סנכרן מהענן עכשיו'),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => ui.go('docs') }, 'הוראות הגדרת 24/7 →'),
    ),
    notice('הדשבורד הציבורי הוא לקריאה בלבד: אין בו נתיב כתיבה לשרת, וכל שינוי שאתה עושה נשמר רק בדפדפן שלך. את המצב המשותף כותב רק ה־workflow שאתה מפעיל.', 'blue'),
  ));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'נתונים וניהול מצב' }), h('div', { class: 'card-sub', text: 'ייצוא, ייבוא ואיפוס' }))),
    h('div', { class: 'row wrap', style: { gap: '8px' } },
      h('button', { class: 'btn btn-sm', onclick: () => downloadFile(`alta-state-${new Date().toISOString().slice(0, 10)}.json`, store.exportJson(), 'application/json') }, '⬇ ייצוא מצב מלא'),
      h('button', { class: 'btn btn-sm', onclick: () => importFile.click() }, '⬆ ייבוא מצב'),
      h('button', {
        class: 'btn btn-sm btn-ghost',
        onclick: () => openModal('מצב גולמי', h('pre', { class: 'code', text: store.exportJson().slice(0, 20000) }), { wide: true }),
      }, '👁 תצוגת JSON'),
      h('button', {
        class: 'btn btn-sm btn-danger',
        onclick: () => {
          if (confirm('לאפס את כל המצב? גרסאות, היסטוריה והגדרות יימחקו מהדפדפן הזה.')) {
            store.reset();
            toast('המצב אופס', '');
            ui.go('overview');
          }
        },
      }, 'אפס הכל'),
      importFile,
    ),
    h('div', { class: 'small muted', style: { marginTop: '10px' } },
      `מחזורים: ${store.state.stats.cycles || 0} · בקטסטים: ${store.state.stats.backtests || 0} · גרסאות: ${store.state.stats.deployments || 0} · סריקות: ${store.state.stats.scans || 0}`,
    ),
    notice(DISCLAIMER, 'bad'),
  ));

  // Debug log output - shows recent store events for debugging
  const events = store.state.events;
  const maxEvents = 50;
  const recentEvents = events.slice(0, maxEvents);
  const logPanel = h('div', { class: 'card alert-card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'לוגים ומסרים' }), h('div', { class: 'card-sub', text: 'אירועים אחרונים מהאפליקציה' })),
      h('button', {
        class: 'btn btn-sm btn-ghost',
        style: { float: 'right' },
        onclick: () => {
          const current = logPanel.style.display;
          logPanel.style.display = current === 'none' ? 'block' : 'none';
        },
      }, 'הסתיר'),
    ),
    h('div', { class: 'card-body', style: { maxHeight: '300px', overflow: 'auto' } },
      recentEvents.length === 0
        ? h('div', { class: 'small muted' }, 'אין אירועים — הפעל מחזור כדי לייצר פעילות')
        : h('div', {}, recentEvents.map((e, i) =>
          h('div', { class: 'row', style: { gap: '4px', fontSize: '12px', marginBottom: '4px' } },
            h('span', { class: 'tiny muted', style: { width: '120px' }, text: new Date(e.at).toLocaleTimeString('he-IL') }),
            h('span', { class: 'grow', text: `[${e.level}] ${e.actor || '—'}: ${e.text || '—'}` }),
            h('span', { class: 'small muted', text: '' }),
          ),
        )),
    ),
  );
  mount(root, logPanel);

  // Agent thought bubbles panel - shows what agents are doing
  const agentActivities = generateAgentActivities(store.state);
  const activityPanel = h('div', { class: 'card thought-bubbles-card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'פעילות סוכנים' }), h('div', { class: 'card-sub', text: 'מה הסוכנים עושים כרגע' })),
      h('div', { class: 'card-foot', style: { background: 'var(--card-background, #1a1a2e)', padding: '8px' } },
        h('button', { class: 'btn btn-sm btn-ghost', style: { float: 'right' }, onclick: () => ui.rerender() }, 'רענון')
      ),
    ),
    h('div', { class: 'card-body', style: { maxHeight: '400px', overflow: 'auto' } },
      agentActivities.length === 0
        ? h('div', { class: 'small muted text-center py-8' }, 'אין פעילות סוכנים — הפעל אוטופיילוט או הרץ מחזור ידני')
        : h('div', {}, agentActivities.map((a, i) =>
          h('div', { class: 'thought-bubble', style: { borderColor: getBubbleColor(a.priority) }, key: i },
            h('div', { class: 'bubble-header' },
              h('span', { class: 'bubble-agent', text: a.agent }),
              h('span', { class: 'bubble-time', text: a.time })
            ),
            h('p', { class: 'bubble-text', text: a.summary }),
            h('small', { class: 'bubble-detail', text: a.detail }),
          ),
        )),
    ),
  );
  mount(root, activityPanel);
}

const ENV_HINT = {
  groq: 'GROQ_API_KEY', gemini: 'GEMINI_API_KEY', zai: 'ZAI_API_KEY', openrouter: 'OPENROUTER_API_KEY',
  cloudflare: 'CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID', mistral: 'MISTRAL_API_KEY', nvidia: 'NVIDIA_API_KEY',
  cohere: 'COHERE_API_KEY', xai: 'XAI_API_KEY', deepseek: 'DEEPSEEK_API_KEY', together: 'TOGETHER_API_KEY',
  openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', gateway: 'LLM_GATEWAY_URL + LLM_GATEWAY_KEY', ollama: '—', webllm: '— (רץ בדפדפן)', custom: 'LLM_KEYS (JSON)',
};

const STATUS_LABEL = {
  ready: ['מוכן', 'green'], cooling: ['קירור', 'opt'], exhausted: ['נגמר היומי', 'dry'],
  throttled: ['מגבלת דקה', 'dry'], invalid: ['מפתח פסול', 'red'], disabled: ['מושבת', 'red'],
};

function localComputeAiCard(ui) {
  const localInPool = poolEntries(store.state).filter((e) => e.provider === 'ollama');
  const scanResult = localAiScanState.result;

  const scanBtn = h('button', {
    class: 'btn btn-sm btn-primary',
    disabled: localAiScanState.scanning,
    onclick: async () => {
      localAiScanState.scanning = true;
      ui.rerender();
      try {
        const baseUrl = store.state.settings?.db?.baseServerUrl || '';
        const found = await discoverLocalAiModels({ baseServerUrl: baseUrl });
        localAiScanState.result = found;
        if (found.ok && found.models.length) {
          const synced = syncLocalModelsToPool(store.state, found.models);
          store.save(true);
          toast(`נמצאו ${found.models.length} מודלים מקומיים (${synced.addedCount} נוספו לבריכה)!`, 'ok');
        } else {
          toast('לא זוהה מנוע AI מקומי פעיל — הרץ את פקודת ההתקנה במחשב והפעל Ollama', 'bad');
        }
      } catch (err) {
        toast('סריקת מודלים מקומיים נכשלה: ' + err.message, 'bad');
      } finally {
        localAiScanState.scanning = false;
        ui.rerender();
      }
    },
  }, localAiScanState.scanning ? '⏳ סורק מודלים מקומיים…' : '🔍 סרוק והוסף מודלים מקומיים לבריכה');

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(46, 204, 113, 0.38)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🖥️ מודלים חינמיים על כוח המחשוב של המחשב המקומי (Ollama / LM Studio)' }),
        h('div', { class: 'card-sub', text: 'מנצל את ה-GPU/CPU של המחשב שלך ככוח בינה מלאכותית נוסף בחינם וללא מגבלות — גם לשרת הבסיס, גם לדפדפן וגם לנייד ברשת הביתית' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(localInPool.length ? `${localInPool.length} מודלים מקומיים בבריכה` : 'טרם חובר מנוע מקומי', localInPool.length ? 'live' : 'dry'),
        scanBtn,
      ),
    ),

    scanResult?.ok
      ? h('div', { class: 'notice ok', style: { marginBottom: '10px' } },
        `✔ זוהו ${scanResult.models.length} מודלים מקומיים פעילים: ${scanResult.models.map((m) => `${m.model}${m.sizeGB ? ` (${m.sizeGB}GB)` : ''}`).join(' · ')}`,
      )
      : localEngineProbe.loaded && localEngineProbe.ok
        ? h('div', { class: 'notice ok', style: { marginBottom: '10px' } },
          `🟢 מנוע Ollama המקומי פעיל${localEngineProbe.gpu ? ' · GPU' : ''}: ${(localEngineProbe.models || []).join(' · ')}${localEngineProbe.source === 'synced' ? ' · מסונכרן משרת הבסיס' : ''}`,
        )
        : notice('להתקנה חד-פעמית על המחשב שלך (Windows / Mac / Linux) הרץ את הפקודה למטה — הסקריפט מתקין Ollama, פותח CORS, בוחר אוטומטית את המודלים הכי מתאימים ל-RAM/GPU שלך ומחבר אותם לבריכת ה-AI.', 'blue'),

    h('div', { class: 'grid cols-2', style: { gap: '10px', marginTop: '10px' } },
      h('div', { class: 'card', style: { background: 'rgba(8, 14, 24, 0.85)', padding: '10px 12px' } },
        h('div', { style: { fontWeight: '700', marginBottom: '6px', color: '#7dd3fc' }, text: '🪟 התקנה בלחיצה אחת ב-Windows (PowerShell)' }),
        commandBlock('powershell -ExecutionPolicy Bypass -File .\\scripts\\install-local-ai-windows.ps1'),
        h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: 'או דרך npm: npm run setup:local-ai:win' }),
      ),
      h('div', { class: 'card', style: { background: 'rgba(8, 14, 24, 0.85)', padding: '10px 12px' } },
        h('div', { style: { fontWeight: '700', marginBottom: '6px', color: '#4ade80' }, text: '🐧 / 🍎 התקנה ב-Linux או macOS' }),
        commandBlock('bash scripts/install-local-ai-unix.sh'),
        h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: 'או דרך npm: npm run setup:local-ai' }),
      ),
    ),

    h('div', { class: 'table-wrap', style: { marginTop: '10px' } },
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'מודל חינמי מומלץ' }),
          h('th', { text: 'גודל' }),
          h('th', { text: 'דרישת RAM' }),
          h('th', { text: 'ייעוד במערכת' }),
        )),
        h('tbody', {}, RECOMMENDED_LOCAL_MODELS.map((m) => h('tr', {},
          h('td', { class: 'mono', text: m.id }),
          h('td', { class: 'mono muted', text: m.size }),
          h('td', { class: 'tiny', text: m.ram }),
          h('td', { class: 'small muted', text: m.role }),
        ))),
      ),
    ),
  );
}

function webllmCard(ui) {
  const supported = webllm.isSupported();
  const st = webllm.state();
  const modelSel = h('select', {}, webllm.WEBLLM_MODELS.map((m) => h('option', { value: m.id, selected: m.id === (st.currentModel || webllm.WEBLLM_MODELS[0].id) }, `${m.label} (${m.size})`)));
  const statusEl = h('div', { class: 'small muted', text: supported
    ? (st.engine ? 'מודל טעון: ' + (st.currentModel || '') : 'לא טעון — לחץ "טען מודל" (הורדה חד-פעמית)')
    : 'הדפדפן לא תומך ב-WebGPU' });
  const progressEl = h('div', { class: 'bar', style: { marginTop: '6px' } }, h('i', { style: { width: (st.progress * 100).toFixed(0) + '%' } }));
  const loadBtn = h('button', {
    class: 'btn btn-sm btn-primary',
    disabled: !supported || st.loading,
    onclick: async () => {
      loadBtn.disabled = true;
      loadBtn.textContent = 'טוען...';
      const id = modelSel.value;
      try {
        await webllm.loadModel(id, ({ progress: p, text }) => {
          progressEl.querySelector('i').style.width = (p * 100).toFixed(0) + '%';
          statusEl.textContent = text || ('טוען ' + (p * 100).toFixed(0) + '%');
        });
        toast('מודל WebLLM טעון — inference ללא מגבלה', 'ok');
      } catch (err) {
        toast('טעינת מודל נכשלה: ' + err.message, 'bad');
      } finally {
        loadBtn.disabled = false;
        loadBtn.textContent = 'טען מודל';
        ui.rerender();
      }
    },
  }, 'טען מודל');
  const unloadBtn = h('button', {
    class: 'btn btn-sm btn-ghost',
    disabled: !st.engine,
    onclick: async () => { await webllm.unload(); toast('מודל שוחרר', ''); ui.rerender(); },
  }, 'שחרר');

  return h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'מודל מקומי בדפדפן (WebLLM)' }),
        h('div', { class: 'card-sub', text: 'הרצה על ה-GPU של הדפדפן — ללא מפתח, ללא מגבלה, ללא רשת אחרי הורדה' })),
      tag(st.engine ? 'טעון' : (supported ? 'לא טעון' : 'לא נתמך'), st.engine ? 'live' : 'dry'),
    ),
    notice('זהו הפתרון ל"מודלים חינמיים ללא מגבלת API בדפדפן": המודל (1-3B) רץ על ה-GPU שלך דרך WebGPU. אחרי הורדה חד-פעמית (~0.7-2GB) אין קריאות רשת ואין rate limits. האיכות נמוכה ממודלים גדולים בענן, אבל זמינות היא 100%.', 'blue'),
    h('div', { class: 'form-grid', style: { marginTop: '10px' } },
      field('מודל', modelSel),
      h('div', { class: 'full' }, statusEl),
      h('div', { class: 'full' }, progressEl),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
      loadBtn, unloadBtn,
      h('span', { class: 'tiny muted', text: supported ? 'Chrome/Edge 113+ או Safari עדכני' : 'נדרש דפדפן עם WebGPU' }),
    ),
    h('div', { class: 'small muted', style: { marginTop: '8px' } },
      'כשמודל טעון הוא מתווסף אוטומטית לרשימת המועמדים של היועץ ושל סמנכ״ל ההשקעות: קודם הבריכה בענן, ואם כולה נופלת — הדפדפן עצמו עונה. ' +
      'לריצה 24/7 ללא מגבלות בענן צריך GPU בשרת: הרץ Ollama על runner self-hosted והגדר LLM_BASE_URL=http://localhost:11434/v1.',
    ),
  );
}

function tradingviewCard(ui) {
  const pineBtn = h('button', {
    class: 'btn btn-sm btn-primary',
    onclick: () => {
      const desk = store.state.desks.find((d) => d.version) || store.state.desks[0];
      if (!desk || !desk.version) { toast('אין גרסה מאושרת — הרץ מחזור קודם', 'bad'); return; }
      import('../platforms.js').then(({ buildArtifact }) => {
        const art = buildArtifact(desk, 'tradingview');
        downloadFile(art.filename, art.code, 'text/plain');
        toast('Pine Script הורד — הדבק ב-TradingView Pine Editor', 'ok');
      }).catch((e) => toast('שגיאה: ' + e.message, 'bad'));
    },
  }, 'ייצא Pine Script');

  return h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'TradingView · paper trading' }),
        h('div', { class: 'card-sub', text: 'paper trading - no public order API' })),
      tag('paper only', 'dry'),
    ),
    notice('מגבלת כנות: ל-TradingView אין API פומבי לפקודות, ולכן אי אפשר "לחבר" את חשבון הנייר באופן אוטומטי. מה שכן אפשר: (1) לייצא את האסטרטגיה כ-Pine Script ולהריץ אותה על התרשים — TradingView עצמה תדמה כניסות ויציאות בחשבון הנייר, (2) לשלוח סיגנלים דרך Alerts → Webhook לשרת שלך, (3) לחבר broker לנייר עם API אמיתי (Alpaca/OKX demo) ולראות את התרשימים ב-TradingView.', 'bad'),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
      pineBtn,
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => {
        const cmd = 'TradingView Alert -> Webhook URL: https://your-endpoint/alta-signal\nPayload: {"symbol":"{{ticker}}","action":"{{strategy.order.action}}","price":"{{close}}"}';
        copyText(cmd);
      } }, 'העתק תבנית alert'),
      h('a', { class: 'btn btn-sm btn-ghost', href: 'https://www.tradingview.com/support/solutions/43000529348-how-to-set-up-a-webhook/', target: '_blank', rel: 'noopener', text: 'TradingView Webhook guide ↗' }),
    ),
    h('div', { class: 'small muted', style: { marginTop: '8px' } },
      'איך מריצים: בחר "TradingView (Pine Script)" כשפת הפלטפורמה, הרץ מחזורים עד שגרסה עוברת את ספי הקידום, ואז לחץ "ייצא Pine Script" והדבק ב-Pine Editor. הוסף לתרשים ולחץ "Add to chart" — מעכשיו TradingView מדמה כל כניסה ויציאה בחשבון הנייר שלה, בזמן אמת.',
    ),
  );
}

function proxyCard(ui) {
  const st = store.state.settings;
  const proxyUrl = h('input', { type: 'url', id: 'cf-proxy-url', value: st.cloudflareProxyUrl || '', placeholder: 'https://your-worker.your-subdomain.workers.dev/chat', dir: 'ltr', 'aria-describedby': 'cf-url-help', style: { width: '100%' } });
  const proxyKey = h('input', { type: 'password', id: 'cf-proxy-key', value: st.cloudflareProxyKey || '', placeholder: 'אופציונלי — רק אם ה-Worker דורש מפתח/טוקן', dir: 'ltr', autocomplete: 'off', style: { width: '100%' } });
  const modelIn = h('input', { type: 'text', id: 'cf-proxy-model', value: st.cloudflareProxyModel || 'openai/gpt-oss-120b', placeholder: 'openai/gpt-oss-120b', dir: 'ltr', list: 'cf-models', style: { width: '100%' } });
  const modelsDl = h('datalist', { id: 'cf-models' },
    h('option', { value: 'openai/gpt-oss-120b' }),
    h('option', { value: 'openai/gpt-oss-20b' }),
    h('option', { value: 'qwen/qwen3.6-27b' }),
  );

  const bulkProxies = h('textarea', {
    rows: '2',
    dir: 'ltr',
    placeholder: 'https://worker-1.workers.dev/v1,openai/gpt-oss-120b\nhttps://worker-2.workers.dev/chat,qwen/qwen3.8-27b,OPTIONAL_KEY',
    style: { width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: '12px' },
  });

  const addBulkProxies = () => {
    const list = parseWorkerProxies(bulkProxies.value);
    if (!list.length) { toast('הזן לפחות כתובת Worker אחת תקינה (https://...)', 'bad'); return; }
    let added = 0;
    for (const item of list) {
      let hostLabel = 'Cloudflare Worker Proxy';
      try { hostLabel = `CF Worker · ${new URL(item.url).hostname.split('.')[0]}`; } catch {}
      const res = addPoolEntry(store.state, {
        provider: 'gateway',
        baseUrl: item.url,
        model: item.model || 'openai/gpt-oss-120b',
        key: item.key || '',
        label: hostLabel,
      });
      if (!res.duplicate) added++;
    }
    store.save(true);
    store.emit();
    toast(`${added}/${list.length} פרוקסים נוספו לבריכת הבינה המלאכותית`, added ? 'ok' : 'bad');
    ui.rerender();
  };

  const addProxy = () => {
    const url = proxyUrl.value.trim();
    if (!url) { toast('יש להזין כתובת Worker (URL)', 'bad'); proxyUrl.focus(); return; }
    if (!/^https?:\/\//i.test(url)) { toast('כתובת ה-Worker חייבת להתחיל ב-https://', 'bad'); proxyUrl.focus(); return; }
    store.mutate((x) => {
      x.settings.cloudflareProxyUrl = url;
      x.settings.cloudflareProxyKey = proxyKey.value.trim();
      x.settings.cloudflareProxyModel = modelIn.value.trim() || 'openai/gpt-oss-120b';
    });
    let hostLabel = 'Cloudflare Worker Proxy';
    try { hostLabel = `CF Worker · ${new URL(url).hostname.split('.')[0]}`; } catch {}
    const res = addPoolEntry(store.state, {
      provider: 'gateway',
      model: modelIn.value.trim() || 'openai/gpt-oss-120b',
      key: proxyKey.value.trim(),
      baseUrl: url,
      label: hostLabel,
    });
    store.save(true);
    store.emit();
    toast(res.duplicate ? 'פרוקסי Cloudflare עודכן בבריכה' : 'פרוקסי Cloudflare נוסף לבריכה ונשמר', 'ok');
    ui.rerender();
  };

  const status = (() => {
    const pool = poolEntries(store.state).filter((e) => e.provider === 'gateway');
    if (!pool.length) return tag('לא מחובר', 'dry');
    const s = entryStatus(pool[0]);
    const [label, color] = STATUS_LABEL[s] || [s, 'dry'];
    return tag(`${pool.length} פרוקסים · ${label}`, color === 'green' ? 'live' : (color === 'red' ? 'dry' : 'opt'));
  })();

  return h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'פרוקסים של Cloudflare Workers בבריכה' }),
        h('div', { class: 'card-sub', text: 'אפשר להוסיף פרוקסי אחד או כמה וורקרים שיסתובבו יחד עם מפתחות ה-API בבריכה' }),
      ),
      status,
    ),
    notice('כל Worker שתוסיף כאן מצטרף לבריכת המודלים (ללא מחיקת מפתחות או וורקרים קיימים) ומשמש את הסוכנים למיטוב האסטרטגיות.', 'blue'),

    h('div', { role: 'group', 'aria-label': 'הגדרות פרוקסי Cloudflare', style: { marginTop: '12px' } },
      h('div', { class: 'form-grid' },
        h('div', { class: 'full' },
          h('label', { for: 'cf-proxy-url', class: 'field' },
            h('span', { text: 'כתובת Worker (URL) — שדה חובה' }),
            proxyUrl,
          ),
          h('div', { id: 'cf-url-help', class: 'small muted', style: { marginTop: '4px' }, text: 'הדבק את כתובת ה-Worker המלאה, לדוגמה: https://gefen-proxy.kkar1953.workers.dev/chat' }),
        ),
        h('div', {},
          h('label', { for: 'cf-proxy-key', class: 'field' },
            h('span', { text: 'מפתח/טוקן ל-Proxy (אופציונלי)' }),
            proxyKey,
          ),
          h('div', { class: 'small muted', style: { marginTop: '4px' }, text: 'השאר ריק אם ה-Worker לא מבקש אימות ומחזיק את ה-API key כסוד בצד השרת (מומלץ).' }),
        ),
        h('div', {},
          h('label', { for: 'cf-proxy-model', class: 'field' },
            h('span', { text: 'מודל' }),
            h('div', {}, modelIn, modelsDl),
          ),
          h('div', { class: 'small muted', style: { marginTop: '4px' }, text: 'ברירת מחדל: openai/gpt-oss-120b (ניתן לבחור מהרשימה או להקליד).' }),
        ),
      ),
      h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '12px' } },
        h('button', { class: 'btn btn-sm btn-primary', onclick: addProxy }, 'שמור והוסף פרוקסי לבריכה'),
        h('button', { class: 'btn btn-sm', onclick: async () => {
          addProxy();
          try { const r = await testConnection(); toast('הפרוקסי ענה: ' + r, 'ok'); }
          catch (err) { toast('בדיקת חיבור נכשלה: ' + err.message, 'bad'); }
          ui.rerender();
        } }, 'שמור ובדוק חיבור'),
      ),
      h('div', { style: { marginTop: '12px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.08)' } },
        field('הוספת כמה פרוקסים בבת אחת (שורה לכל Worker: URL,MODEL,KEY)', bulkProxies),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '8px' } },
          h('button', { class: 'btn btn-sm', onclick: addBulkProxies }, '+ הוסף כמה פרוקסים לבריכה'),
          h('span', { class: 'tiny muted', text: 'כל הפרוקסים שנוספים כאן מסתובבים אוטומטית עם מפתחות ה-API בבריכה.' }),
        ),
      ),
    ),

    h('details', { open: true, style: { marginTop: '14px', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '10px', padding: '12px 14px' } },
      h('summary', { style: { cursor: 'pointer', fontWeight: '600' }, text: 'איך מחברים — הסבר שלב-אחר-שלב' }),
      h('ol', { style: { margin: '10px 0 0', paddingInlineStart: '20px', lineHeight: '1.7' } },
        h('li', {},
          h('b', { text: 'צור Worker ב-Cloudflare: ' }),
          h('span', { text: 'היכנס ל-Cloudflare Dashboard → Workers & Pages → Create Worker. הדבק קוד שמקבל ' }),
          h('code', { text: 'POST /chat' }),
          h('span', { text: ' ומעביר את הבקשה ל-API של המודל (למשל Groq: ' }),
          h('code', { text: 'https://api.groq.com/openai/v1/chat/completions' }),
          h('span', { text: ').' }),
        ),
        h('li', {},
          h('b', { text: 'הגדר סוד (Secret) ב-Worker: ' }),
          h('span', { text: 'בהגדרות ה-Worker הוסף משתנה סודי ' }),
          h('code', { text: 'GROQ_API_KEY' }),
          h('span', { text: ' (או המפתח המתאים) — כך המפתח לא נחשף בדפדפן.' }),
        ),
        h('li', {},
          h('b', { text: 'פרוס והעתק כתובת: ' }),
          h('span', { text: 'לחץ Deploy והעתק את כתובת ה-Worker שמסתיימת ב-' }),
          h('code', { text: '/chat' }),
          h('span', { text: ' (למשל ' }),
          h('code', { text: 'https://name.workers.dev/chat' }),
          h('span', { text: ').' }),
        ),
        h('li', {},
          h('b', { text: 'הדבק כאן ושמור: ' }),
          h('span', { text: 'הדבק את הכתובת בשדה "כתובת Worker", ודא שהמודל נכון, לחץ "שמור והפעל פרוקסי" ואז "שמור ובדוק חיבור".' }),
        ),
      ),
      h('div', { class: 'small muted', style: { marginTop: '10px' } },
        h('b', { text: 'טיפ: ' }),
        h('span', { text: 'אם ה-Worker מוגן בטוקן גישה משלך, הזן אותו בשדה האופציונלי. אם אין הגנה — השאר ריק. לריצה 24/7 ב-GitHub Actions ניתן להגדיר Secrets מתאימים (למשל GROQ_API_KEY / LLM_GATEWAY_URL) ב-Repository.' }),
      ),
    ),
  );
}

let envPoolCache = { loaded: false, loading: false, items: [], lastTest: {} };

function refreshEnvPool(ui) {
  if (envPoolCache.loading) return;
  envPoolCache.loading = true;
  fetch('/api/llm')
    .then((r) => r.json())
    .then((d) => {
      envPoolCache.loaded = true;
      envPoolCache.items = Array.isArray(d?.envPool) ? d.envPool : [];
    })
    .catch(() => { envPoolCache.loaded = true; })
    .finally(() => {
      envPoolCache.loading = false;
      ui.rerender();
    });
}

const autoProbe = { at: 0, running: false };

// Auto-connected entries (base-server proxy, cloud bridge, free web fallback) have no
// manual test until the user clicks. Probe them quietly once when Settings opens so the
// badge shows the real state now, not an error left over from an older build.
function refreshConnectionProbe(ui) {
  if (autoProbe.running || Date.now() - autoProbe.at < 60_000) return;
  const now = Date.now();
  const targets = poolEntries(store.state).filter((e) => e.provider !== 'ollama' && e.enabled !== false && e.valid !== false
    && !(e.cooldownUntil > now + 2 * 60_000)
    && (!e.lastCheckedAt || now - e.lastCheckedAt > 60_000 || e.lastOk !== true));
  if (!targets.length) { autoProbe.at = now; return; }
  autoProbe.running = true;
  (async () => {
    for (const e of targets) {
      try { await testPoolEntry(e.id); } catch { /* keep the entry, try again later */ }
    }
  })().finally(() => { autoProbe.running = false; autoProbe.at = Date.now(); ui.rerender(); });
}

const localEngineProbe = { loaded: false, loading: false, ok: false, gpu: false, models: [], source: '' };

function refreshLocalEngineProbe(ui) {
  if (localEngineProbe.loading) return;
  localEngineProbe.loading = true;
  const baseUrl = store.state.settings?.db?.baseServerUrl || '';
  const applyProbe = (found, source) => {
    const models = (found?.models || []).filter((m) => m.engine === 'ollama' || typeof m === 'string')
      .map((m) => (typeof m === 'string' ? m : m.model))
      .filter(Boolean);
    localEngineProbe.ok = !!found?.ok && models.length > 0;
    localEngineProbe.gpu = typeof found?.gpu === 'boolean'
      ? found.gpu
      : (found?.engines || []).some((e) => e.engine === 'ollama' && e.gpuAccelerated);
    localEngineProbe.models = models;
    localEngineProbe.source = source;
  };
  const applySynced = () => {
    const synced = store.state.localAi;
    if (synced && Array.isArray(synced.models) && synced.models.length) {
      applyProbe({ ok: !!synced.ok, gpu: !!synced.gpu, models: synced.models }, 'synced');
      return true;
    }
    return false;
  };
  discoverLocalAiModels({ baseServerUrl: baseUrl })
    .then(async (found) => {
      const models = (found?.models || []).filter((m) => m.engine === 'ollama').map((m) => m.model);
      if (found?.ok && models.length) {
        applyProbe({ ok: true, gpu: (found.engines || []).some((e) => e.engine === 'ollama' && e.gpuAccelerated), models }, 'direct');
        return;
      }
      // A remote HTTPS page cannot reach localhost: read the status the Base Server synced.
      if (!applySynced() && typeof window !== 'undefined') {
        try {
          const r = await fetch('/api/db?meta=1');
          const meta = await r.json();
          if (meta?.localAi?.ok && Array.isArray(meta.localAi.models) && meta.localAi.models.length) {
            applyProbe(meta.localAi, 'synced');
            return;
          }
        } catch { /* keep the direct result */ }
      }
      applyProbe(found, 'direct');
    })
    .catch(() => {
      if (!applySynced()) { localEngineProbe.ok = false; localEngineProbe.models = []; localEngineProbe.source = 'direct'; }
    })
    .finally(() => { localEngineProbe.loading = false; localEngineProbe.loaded = true; ui.rerender(); });
}

function poolCard(ui) {
  const now = Date.now();
  const stats = poolStats(store.state, now);
  const entries = poolEntries(store.state);
  if (!envPoolCache.loaded && !envPoolCache.loading) refreshEnvPool(ui);
  if (!localEngineProbe.loaded && !localEngineProbe.loading) refreshLocalEngineProbe(ui);
  refreshConnectionProbe(ui);

  const providerSel = h('select', {}, PROVIDER_ORDER.map((k) => h('option', {
    value: k,
    selected: k === 'groq',
  }, PROVIDERS[k].free ? `${PROVIDERS[k].label} · חינם` : PROVIDERS[k].label)));
  const modelIn = h('input', { type: 'text', list: 'pool-models', placeholder: 'בחר או הקלד שם מודל', dir: 'ltr' });
  const keyIn = h('input', { type: 'password', placeholder: 'מפתח API', dir: 'ltr', autocomplete: 'off' });
  const accountIn = h('input', { type: 'text', placeholder: 'Account ID (רק Cloudflare)', dir: 'ltr' });
  const baseIn = h('input', { type: 'url', placeholder: 'כתובת API (רק gateway/custom)', dir: 'ltr' });
  const datalist = h('datalist', { id: 'pool-models' }, PROVIDER_ORDER.flatMap((k) => (PROVIDERS[k].models || []).map((m) => h('option', { value: m }))));
  const cfBulk = h('textarea', {
    rows: '3',
    dir: 'ltr',
    placeholder: 'ACCOUNT_ID,TOKEN\nACCOUNT_ID,TOKEN,MODEL',
    style: { width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: '12px' },
  });

  const add = () => {
    const provider = providerSel.value;
    const def = PROVIDERS[provider];
    if (provider === 'cloudflare' && !accountIn.value.trim()) {
      toast('ל-Cloudflare צריך גם Account ID', 'bad');
      return;
    }
    if (!keyIn.value.trim() && provider !== 'ollama' && provider !== 'webllm') {
      toast('חסר מפתח API', 'bad');
      return;
    }
    const res = addPoolEntry(store.state, {
      provider,
      model: modelIn.value.trim() || def.models?.[0] || '',
      key: keyIn.value.trim(),
      accountId: accountIn.value.trim(),
      baseUrl: baseIn.value.trim(),
    });
    if (res.duplicate) {
      toast('המפתח הזה כבר בבריכה', 'bad');
      return;
    }
    store.save(true);
    store.emit();
    toast(`${def.label} נוסף לבריכה ונשמר`, 'ok');
    ui.rerender();
  };

  const addBulk = () => {
    const list = parseCloudflareKeys(cfBulk.value);
    if (!list.length) {
      toast('לא זוהו חשבונות — כל שורה: ACCOUNT_ID,TOKEN', 'bad');
      return;
    }
    let added = 0;
    for (const item of list) {
      const res = addPoolEntry(store.state, { provider: 'cloudflare', accountId: item.accountId, key: item.key, model: item.model });
      if (!res.duplicate) added++;
    }
    store.save(true);
    store.emit();
    toast(`${added}/${list.length} חשבונות נוספו ונשמרו`, added ? 'ok' : 'bad');
    ui.rerender();
  };

  const rows = entries.map((entry, idx) => {
    const def = PROVIDERS[entry.provider] || { label: entry.provider };
    const status = entryStatus(entry, now);
    const [label, color] = STATUS_LABEL[status] || [status, 'dry'];
    const lim = limitsFor(entry);
    const cooling = entry.cooldownUntil > now ? Math.ceil((entry.cooldownUntil - now) / 1000) : 0;
    // Local Ollama entries are judged by the live engine probe, not by a stale error.
    const localLive = entry.provider === 'ollama' && localEngineProbe.loaded && localEngineProbe.ok
      && (localEngineProbe.models || []).includes(entry.model);
    const isHealthy = status === 'ready' && entry.lastOk === true;
    const isBroken = !localLive
      && (status === 'invalid' || status === 'disabled' || status === 'cooling' || entry.lastOk === false || !!entry.lastError);
    const healthBadge = localLive
      ? tag(`🟢 מחובר למנוע מקומי${localEngineProbe.gpu ? ' · GPU' : ''}${localEngineProbe.source === 'synced' ? ' · מסונכרן משרת הבסיס' : ''}`, 'live')
      : isHealthy
        ? tag(`🟢 תקין${entry.lastLatencyMs ? ' · ' + entry.lastLatencyMs + 'ms' : ''}`, 'live')
        : isBroken
          ? tag(`🔴 לא תקין (${label})`, 'red')
          : autoProbe.running
            ? tag('⏳ בודק חיבור…', 'opt')
            : tag(`⚪ מוכן (טרם נבדק)`, 'opt');

    return h('div', { class: 'row', style: { gap: '10px', padding: '10px 0', borderTop: '1px solid rgba(255,255,255,0.06)', alignItems: 'flex-start' } },
      h('div', { class: 'grow' },
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          h('b', { style: { fontSize: '13px' }, text: entry.label || def.label }),
          tag(entry.model || '—', 'dry'),
          healthBadge,
        ),
        h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: [
          entry.key ? '••••' + entry.key.slice(-4) : (def.noKey ? 'חיבור פתוח ללא מפתח' : 'ללא מפתח'),
          entry.accountId ? 'acct ' + entry.accountId.slice(0, 8) + '…' : null,
          `${entry.dayCount || 0}${lim.rpd ? '/' + lim.rpd : ''} בקשות היום`,
          cooling ? `קירור ${cooling}s` : null,
          entry.lastError && !localLive ? 'שגיאה: ' + entry.lastError.slice(0, 90) : null,
        ].filter(Boolean).join(' · ') }),
      ),
      h('div', { class: 'row wrap', style: { gap: '4px' } },
        !isHealthy ? h('button', {
          class: 'btn btn-sm',
          style: { borderColor: 'rgba(224, 182, 74, 0.45)', color: '#f0d28a' },
          onclick: () => showConnectionGuideModal(entry),
        }, '📖 מדריך חיבור') : null,
        h('button', {
          class: 'btn btn-sm',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = '…';
            const res = await testPoolEntry(entry.id);
            toast(res.ok ? `${def.label} ענה (${res.ms}ms): ${res.reply}` : `${def.label}: ${res.error}`, res.ok ? 'ok' : 'bad');
            ui.rerender();
          },
        }, 'בדוק'),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => { entry.enabled = !entry.enabled; if (entry.enabled) { entry.valid = true; entry.cooldownUntil = 0; } store.save(true); store.emit(); ui.rerender(); },
        }, entry.enabled ? 'השבת' : 'הפעל'),
        h('button', { class: 'btn btn-sm btn-ghost', disabled: idx === 0, onclick: () => { movePoolEntry(store.state, entry.id, -1); store.save(true); ui.rerender(); } }, '▲'),
        h('button', { class: 'btn btn-sm btn-ghost', disabled: idx === entries.length - 1, onclick: () => { movePoolEntry(store.state, entry.id, 1); store.save(true); ui.rerender(); } }, '▼'),
        h('button', { class: 'btn btn-sm btn-danger', onclick: () => { removePoolEntry(store.state, entry.id); store.save(true); store.emit(); ui.rerender(); } }, 'הסר'),
      ),
    );
  });

  return h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'בריכת מודלים חינמיים' }),
        h('div', { class: 'card-sub', text: `${stats.total} מפתחות · ${stats.ready} מוכנים · ${stats.requestsToday} בקשות היום · ${stats.providers} ספקים` })),
      h('div', { class: 'row', style: { gap: '6px' } },
        tag(stats.ready ? 'בריכה פעילה' : 'אין מפתחות זמינים', stats.ready ? 'live' : 'dry'),
      ),
    ),
    h('p', { class: 'small muted', style: { marginTop: '4px' } },
      'כל מפתח שנוסף כאן נכנס לתור אחד: הבקשה הולכת למפתח שהכי מזמן לא נוצל, 429 מכניס אותו לקירור מעריכי, 401 משבית אותו, ומגבלות ה-RPM/RPD של כל ספק נאכפות. כשספק נופל — הבקשה ממשיכה לספק הבא, כך שהסוכנים ממשיכים לעבוד גם כשמודל חינמי נגמר.',
    ),
    h('div', { class: 'form-grid', style: { marginTop: '12px' } },
      field('ספק', providerSel),
      field('מודל', h('div', {}, modelIn, datalist)),
      field('מפתח API', keyIn),
      field('Account ID', accountIn),
      h('div', { class: 'full' }, field('כתובת API (אופציונלי)', baseIn)),
      h('div', { class: 'full' }, field('Cloudflare — כמה חשבונות בבת אחת (ACCOUNT_ID,TOKEN בכל שורה)', cfBulk)),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '8px' } },
      h('button', { class: 'btn btn-sm', onclick: addBulk }, '+ הוסף חשבונות Cloudflare'),
      h('span', { class: 'tiny muted', text: 'לכל חשבון מכסה יומית נפרדת של 10,000 Neurons — הבריכה תסובב ביניהם.' }),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
      h('button', { class: 'btn btn-sm btn-primary', onclick: add }, '+ הוסף לבריכה'),
      h('button', {
        class: 'btn btn-sm',
        onclick: async () => {
          const all = poolEntries(store.state);
          if (!all.length) { toast('הבריכה ריקה', 'bad'); return; }
          let ok = 0;
          for (const entry of all) {
            const res = await testPoolEntry(entry.id);
            if (res.ok) ok++;
          }
          toast(`${ok}/${all.length} מפתחות ענו`, ok ? 'ok' : 'bad');
          ui.rerender();
        },
      }, 'בדוק את כולם'),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => { resetCooldowns(store.state); store.save(true); store.emit(); ui.rerender(); } }, 'אפס קירורים'),
      h('a', { class: 'btn btn-sm btn-ghost', href: 'https://github.com/open-free-llm-api/awesome-freellm-apis', target: '_blank', rel: 'noopener', text: 'רשימת הספקים החינמיים ↗' }),
    ),
    helpBlock(providerSel),
    rows.length ? h('div', { style: { marginTop: '8px' } }, rows) : h('div', { class: 'small muted', style: { marginTop: '10px' }, text: 'הבריכה ריקה. הוסף מפתח אחד ומעלה — Groq ו-Gemini הם ההתחלה המומלצת.' }),
    h('div', { style: { marginTop: '14px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.08)' } },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '6px' } },
        h('b', { style: { fontSize: '14px' }, text: 'ספקי AI בענן Cloudflare / Netlify (Workers AI & Environment Variables)' }),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => { envPoolCache.loaded = false; refreshEnvPool(ui); },
        }, '⟳ רענן סטטוס שרת'),
      ),
      envPoolCache.items.length
        ? h('div', { class: 'grid cols-2', style: { gap: '8px' } }, ...envPoolCache.items.map((item) => {
          const t = envPoolCache.lastTest[item.provider];
          const envStatus = item.status || 'ready';
          const coolMin = Math.ceil((Number(item.cooldownSec) || 0) / 60);
          const statusBadge = t
            ? tag(t.ok ? `🟢 פעיל · ${t.ms}ms` : '🔴 נכשל', t.ok ? 'live' : 'red')
            : envStatus === 'exhausted'
              ? tag('⛔ אזלה המכסה היומית', 'red')
              : envStatus === 'cooling'
                ? tag(`🟡 קירור${coolMin ? ' · ' + coolMin + ' דק\'' : ''}`, 'opt')
                : tag(item.provider === 'cloudflare-bridge' ? '🟢 גשר ענן חינמי' : item.provider === 'pollinations' ? '🟢 חינם ללא מפתח' : item.native ? '🟢 פעיל (Workers AI GPU)' : '🟢 מוגדר ב-Cloudflare Env', 'live');
          return h('div', { class: 'card', style: { padding: '10px 12px', background: 'rgba(8, 13, 22, 0.85)' } },
            h('div', { class: 'row between wrap', style: { gap: '6px' } },
              h('b', { style: { fontSize: '13px' }, text: item.label || item.provider }),
              statusBadge,
            ),
            h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: `מודל: ${item.model || '—'}` }),
            t && !t.ok ? h('div', { class: 'tiny red', style: { marginTop: '4px' }, text: t.error }) : null,
            !t && item.lastError && envStatus !== 'ready' ? h('div', { class: 'tiny red', style: { marginTop: '4px' }, text: item.lastError }) : null,
            h('div', { style: { marginTop: '6px' } },
              h('button', {
                class: 'btn btn-sm',
                onclick: async (e) => {
                  const btn = e.currentTarget;
                  btn.disabled = true;
                  btn.textContent = 'בודק…';
                  try {
                    const r = await fetch('/api/llm', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'env_test', provider: item.provider }),
                    });
                    const res = await r.json();
                    envPoolCache.lastTest[item.provider] = res;
                    toast(res.ok ? `${item.label} ענה (${res.ms}ms): ${res.text}` : `${item.label}: ${res.error}`, res.ok ? 'ok' : 'bad');
                  } catch (err) {
                    toast('שגיאה: ' + err.message, 'bad');
                  } finally {
                    btn.disabled = false;
                    ui.rerender();
                  }
                },
              }, 'בדוק חיבור שרת'),
            ),
          );
        }))
        : h('div', { class: 'small muted', text: 'לא זוהו עדיין משתני סביבה בשרת זה. ב-Cloudflare Workers AI הוא פעיל אוטומטית, או הוסף GROQ_API_KEY / GEMINI_API_KEY וכו׳ ב-Cloudflare Dashboard / .dev.vars.' }),
    ),
    notice('בדפדפן המפתחות נשמרים מקומית בלבד. כדי שהסוכנים בענן ישתמשו בהם, הוסף אותם כסודות ב-Cloudflare / GitHub Environment Variables — הבריכה נבנית מהם אוטומטית.', 'blue'),
  );
}

function helpBlock(providerSel) {
  const keyLink = h('a', {
    class: 'btn btn-sm btn-ghost',
    href: PROVIDERS[providerSel.value]?.keyUrl || '#',
    target: '_blank',
    rel: 'noopener',
    text: keyLabel(providerSel.value),
  });
  const note = h('div', { class: 'small muted', text: PROVIDERS[providerSel.value]?.note || '' });
  const envName = h('code', { text: ENV_HINT[providerSel.value] || '—' });
  providerSel.addEventListener('change', () => {
    const p = providerSel.value;
    const def = PROVIDERS[p] || {};
    keyLink.href = def.keyUrl || '#';
    keyLink.textContent = keyLabel(p);
    note.textContent = def.note || '';
    envName.textContent = ENV_HINT[p] || '—';
  });

  const step = (title, body) => h('li', { style: { marginBottom: '10px' } },
    h('b', { style: { fontSize: '13px' }, text: title }),
    body,
  );

  return h('details', { style: { marginTop: '12px', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '10px', padding: '10px 12px' } },
    h('summary', { style: { cursor: 'pointer', fontSize: '13px' }, text: 'איך מחברים מודל — הוראות צעד אחר צעד' }),
    h('ol', { class: 'list-clean', style: { marginTop: '10px' } },
      step('1. הנפק מפתח אצל הספק', h('div', {},
        h('div', { class: 'small muted', text: 'בחר ספק למעלה ולחץ על הקישור. ההרשמה חינמית ולא דורשת כרטיס אשראי אצל Groq, Gemini, Z.ai, OpenRouter ו-Cloudflare.' }),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '6px' } }, keyLink),
        note,
      )),
      step('2. הוסף אותו לבריכה', h('div', { class: 'small muted' },
        'הדבק את המפתח בשדה "מפתח API", בחר מודל (אפשר להקליד ידנית), ולחץ "+ הוסף לבריכה". לחץ "בדוק" כדי לוודא שהמפתח עונה, ואם לא — השגיאה תופיע ליד השורה. מפתח אחד מספיק כדי להתחיל; כל מפתח נוסף מגדיל את התקרה היומית.',
      )),
      step('3. אותו מפתח לענן (24/7)', h('div', {},
        h('div', { class: 'small muted', text: 'הבוט שרץ ב-GitHub Actions לא רואה את הדפדפן. הוסף את המפתח כסוד בריפו בשם המדויק:' }),
        h('div', { class: 'row wrap', style: { gap: '6px', margin: '6px 0' } }, h('span', { class: 'small', text: 'שם הסוד:' }), envName),
        h('pre', { class: 'code', text: 'gh secret set GROQ_API_KEY' }),
        h('div', { class: 'small muted', text: 'או בדפדפן: Settings → Secrets and variables → Actions → New repository secret. שם הסוד חייב להיות בדיוק כמו בטבלה, אחרת הבריכה לא תזהה אותו.' }),
      )),
      step('4. בדוק שזה עבד', h('div', { class: 'small muted' },
        'הרץ את Firm loop ידנית וחפש בלוג את השורה model pool: … ואת answered by … ב-data/last-run.json. אם ספק נכשל תמיד תופיע שורת fallback from … עם הסיבה.',
      )),
    ),
    h('div', { style: { marginTop: '6px' } },
      h('div', { class: 'small', style: { marginBottom: '4px' }, text: 'רוצה רשימה מפורשת עם מודלים שונים לאותו ספק? השתמש בסוד אחד:' }),
      h('pre', { class: 'code', text: 'LLM_KEYS=[{"provider":"groq","key":"gsk_...","model":"qwen/qwen3.8-27b"},\n          {"provider":"cloudflare","key":"cf_...","accountId":"...","model":"@cf/meta/llama-3.3-70b-instruct-fp8-fast"}]' }),
    ),
    h('ul', { class: 'list-clean', style: { marginTop: '8px' } },
      h('li', { class: 'small muted', text: 'הבריכה בוחרת את המפתח שהכי מזמן לא נוצל, מכבדת RPM/RPD, ומדלגת אוטומטית על מפתח בקירור או כזה שנגמרה לו המכסה היומית.' }),
      h('li', { class: 'small muted', text: 'ספקים כמו Groq ו-NVIDIA חוסמים קריאה ישירה מהדפדפן (CORS) — הבדיקה כאן תחזיר שגיאת רשת, אבל הריצה בענן תקינה. Gemini ו-OpenRouter עובדים גם כאן.' }),
      h('li', { class: 'small muted', text: 'כל המפתחות נשמרים מקומית בדפדפן הזה, וה-runner מנקה אותם מ-data/state.json לפני כל commit.' }),
    ),
  );
}

function dbCard(ui) {
  const dbCfg = store.state.settings.db || {};
  const modeSel = h('select', {}, [
    ['auto', 'אוטומטי (Cloudflare D1 / שרת בסיס SQLite)'],
    ['worker', 'Cloudflare Worker (D1 SQL / KV / Edge)'],
    ['netlify', 'Cloud API / Netlify (/api/db)'],
  ].map(([val, label]) => h('option', { value: val, selected: (dbCfg.mode || 'auto') === val }, label)));

  const cloudApiUrl = h('input', {
    type: 'url',
    value: dbCfg.cloudApiUrl || '',
    placeholder: 'https://your-site.pages.dev/api/db (אופציונלי — לגישור ענן Cloudflare / Netlify)',
    dir: 'ltr',
  });
  const baseServerUrl = h('input', {
    type: 'url',
    value: dbCfg.baseServerUrl || '',
    placeholder: 'http://192.168.1.x:8181 או כתובת Tunnel לשרת הבסיס שלך',
    dir: 'ltr',
  });
  const baseServerToken = h('input', {
    type: 'password',
    value: dbCfg.baseServerToken || '',
    placeholder: 'טוקן שרת בסיס (אופציונלי — אם מוגדר BASE_SERVER_TOKEN)',
    dir: 'ltr',
    autocomplete: 'off',
  });
  const workerDbUrl = h('input', {
    type: 'url',
    value: dbCfg.workerDbUrl || '',
    placeholder: 'https://alta-db.your-subdomain.workers.dev',
    dir: 'ltr',
  });
  const netlifyTok = h('input', {
    type: 'password',
    value: dbCfg.netlifyToken || '',
    placeholder: 'Netlify / Cloud Auth Token (אופציונלי)',
    dir: 'ltr',
    autocomplete: 'off',
  });

  const saveDb = () => {
    store.mutate((st) => {
      st.settings.db = {
        ...(st.settings.db || {}),
        enabled: true,
        mode: modeSel.value,
        supabaseUrl: '',
        supabaseKey: '',
        cloudApiUrl: cloudApiUrl.value.trim(),
        baseServerUrl: baseServerUrl.value.trim(),
        baseServerToken: baseServerToken.value.trim(),
        workerDbUrl: workerDbUrl.value.trim(),
        netlifyToken: netlifyTok.value.trim(),
        apiEndpoint: '/api/db',
      };
    });
  };

  if (!dbState.lastSyncAt && !dbState.saving) {
    pullFromDatabase().then(() => ui.rerender()).catch(() => {});
  }

  const supaBadge = dbState.supabaseConnected
    ? tag('🟢 מסד נתונים מקומי (SQLite) פעיל', 'live')
    : tag('🔴 מסד נתונים מקומי לא מחובר', 'red');

  const baseBadge = dbState.baseServerConnected
    ? tag('🖥 שרת בסיס מחובר', 'live')
    : tag('🖥 שרת בסיס: לא מחובר', 'dry');

  const pfTrades = Math.max(
    Number(store.state.paperPortfolio?.totalTradesCount) || 0,
    store.state.paperPortfolio?.trades?.length || 0,
  );

  const bsInfo = dbState.baseServerInfo;
  const lanHint = bsInfo?.lanUrls?.length ? bsInfo.lanUrls.join(' · ') : null;

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: (dbState.supabaseConnected || dbState.baseServerConnected) ? 'rgba(46, 204, 113, 0.55)' : 'rgba(224, 182, 74, 0.4)' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'סנכרון חוצה מכשירים · ענן 24/7 + שרת בסיס (Base Server)' }),
        h('div', { class: 'card-sub', text: 'מיזוג חכם ומונוטוני של יתרת התיק, היסטוריית עסקאות, גרסאות רובוטים ומחזורים — אף מכשיר לא מאפס את ההתקדמות' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        supaBadge,
        baseBadge,
        tag(dbState.connected ? `מסד פעיל · ${dbState.provider}` : 'מוכן לסנכרון', dbState.connected ? 'live' : 'opt'),
        tag(`עסקאות תיק: ${pfTrades}`, 'dry'),
        tag(`מחזורים: ${Math.max(dbState.counts.cycles || 0, store.state.stats.cycles || 0)}`, 'dry'),
        tag(`גרסה #${store.state.stateRevision || 0}`, 'dry'),
      ),
    ),
    notice(
      dbState.baseServerConnected
        ? '✅ שרת הבסיס המקומי פעיל ושומר הכל במסד נתונים רלציוני מקומי (SQLite) + גיבויים שעתיים. מכשירים ברשת הביתית ניגשים אליו דרך כתובת ה-LAN.'
        : 'שרת הבסיס המקומי לא מחובר. הפעל אותו במחשב (npm run base-server) או הזן את כתובתו למטה.',
      'blue',
    ),
    lanHint ? h('div', { class: 'small muted', style: { marginTop: '6px' }, text: `כתובות שרת הבסיס ברשת המקומית: ${lanHint}` }) : null,
    h('div', { class: 'form-grid', style: { marginTop: '12px' } },
      field('מצב מסד נתונים', modeSel),
      field('כתובת Cloud API (Netlify — אופציונלי)', cloudApiUrl),
      field('כתובת שרת הבסיס (המחשב שלך — LAN / Tunnel)', baseServerUrl),
      field('טוקן שרת בסיס (אופציונלי)', baseServerToken),
      field('Cloudflare D1 Worker URL (אופציונלי)', workerDbUrl),
      field('Netlify / Cloud Auth Token (אופציונלי)', netlifyTok),
    ),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '12px' } },
      h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          saveDb();
          try {
            const res = await testDatabaseConnection();
            if (res?.ok) {
              toast(`מסד הנתונים סונכרן בהצלחה (${res.provider || 'Cloud DB'})`, 'ok');
            } else {
              toast(`שגיאה בחיבור למסד הנתונים: ${res?.error || res?.reason || 'לא זמין'}`, 'bad');
            }
          } catch (err) {
            toast('שגיאת מסד נתונים: ' + err.message, 'bad');
          } finally {
            btn.disabled = false;
            ui.rerender();
          }
        },
      }, 'שמור וסנכרן עם הדאטה-בייס'),
      h('button', {
        class: 'btn btn-sm',
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'מסנכרן…';
          try {
            const res = await syncBidirectional();
            if (res?.ok) {
              toast(`סנכרון דו-כיווני הושלם (${res.provider || 'ענן'})`, 'ok');
            } else {
              toast('לא ניתן היה לסנכרן — בדוק הגדרות חיבור', 'bad');
            }
          } catch (err) {
            toast('שגיאת סנכרון: ' + err.message, 'bad');
          } finally {
            btn.disabled = false;
            btn.textContent = '⟳ סנכרן דו-כיוונית עכשיו';
            ui.rerender();
          }
        },
      }, '⟳ סנכרן דו-כיוונית עכשיו'),
      h('button', {
        class: 'btn btn-sm',
        style: { borderColor: 'rgba(56, 189, 248, 0.5)', color: '#7dd3fc' },
        onclick: () => {
          saveDb();
          const link = buildMagicSyncUrl(store.state);
          copyText(link, 'קישור סנכרון חוצה-מכשירים הועתק! פתח אותו בטלפון או במחשב אחר כדי לקבל מיד את אותם הנתונים.');
        },
      }, '🔗 העתק קישור סנכרון לטלפון / מחשב אחר'),
      h('button', {
        class: 'btn btn-sm',
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          saveDb();
          const hRes = await checkBaseServerHealth(baseServerUrl.value.trim());
          btn.disabled = false;
          if (hRes?.ok) {
            toast(`שרת הבסיס פעיל (${hRes.hostname || 'local'} · ${hRes.stats?.cycles || 0} מחזורים · ${hRes.portfolio?.tradesCount || 0} עסקאות)`, 'ok');
          } else {
            toast(`שרת הבסיס לא זמין: ${hRes?.error || 'אין תגובה'}`, 'bad');
          }
          ui.rerender();
        },
      }, '🖥 בדוק שרת בסיס'),
      h('button', {
        class: 'btn btn-sm',
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'מריץ מחזור שרת…';
          try {
            const res = await fetch('/api/firm-cron', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ cycles: 2, deep: false }),
            });
            const data = await res.json();
            if (data?.ok) {
              await syncFromCloud({ force: true });
              toast(`מחזור שרת 24/7 הושלם ונשמר בדאטה-בייס (${data.summary?.length || 2} שולחנות)`, 'ok');
            } else {
              toast('שגיאה בהרצת מחזור שרת: ' + (data?.error || 'נכשל'), 'bad');
            }
          } catch (err) {
            toast('שגיאה: ' + err.message, 'bad');
          } finally {
            btn.disabled = false;
            btn.textContent = '⚡ הרץ מחזור אופטימיזציה בשרת';
            ui.rerender();
          }
        },
      }, '⚡ הרץ מחזור אופטימיזציה בשרת'),
    ),
    h('details', { style: { marginTop: '12px', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '10px', padding: '10px 12px' } },
      h('summary', { style: { cursor: 'pointer', fontWeight: '700', fontSize: '13px' }, text: '🖥 הפיכת המחשב שלך לשרת בסיס קבוע (Base Server) שמסתנכרן עם הענן 24/7' }),
      h('div', { class: 'small muted', style: { marginTop: '8px', lineHeight: '1.7' } },
        'שרת הבסיס רץ קבוע על המחשב שלך (גם אחרי הפעלה מחדש), שומר את כל התיק וההיסטוריה בדיסק המקומי + גיבויים שעתיים, במסד נתונים רלציוני מקומי (SQLite), ותמיד זמין ב-LAN.'),
      h('div', { style: { marginTop: '8px' } },
        h('div', { class: 'small', text: '1. העתק .env.example ל-.env (המסד המקומי פעיל עם DB_MODE=local):' }),
        h('pre', { class: 'code', text: 'cp .env.example .env' }),
        h('div', { class: 'small', style: { marginTop: '6px' }, text: '2. התקן כשירות קבוע במערכת ההפעלה (עולה אוטומטית בהפעלת המחשב):' }),
        h('pre', { class: 'code', text: '# macOS:\nbash scripts/install-base-server-macos.sh\n\n# Windows (PowerShell):\npowershell -ExecutionPolicy Bypass -File scripts\\install-base-server-windows.ps1\n\n# Linux:\nbash scripts/install-base-server-linux.sh\n\n# או הרצה ישירה עם auto-restart:\nnpm run base-server' }),
      ),
    ),
    dbState.lastError ? h('div', { class: 'small red', style: { marginTop: '8px' }, text: `שגיאה אחרונה: ${dbState.lastError}` }) : null,
  );
}

function showConnectionGuideModal(entry) {
  const def = PROVIDERS[entry.provider] || {};
  const isGateway = entry.provider === 'gateway';
  const isCf = entry.provider === 'cloudflare';
  const body = h('div', { style: { lineHeight: '1.7' } },
    entry.lastError ? notice('שגיאה אחרונה בחיבור: ' + entry.lastError, 'bad') : null,
    h('h3', { style: { marginTop: '10px' }, text: `איך מחברים ומתקנים: ${entry.label || def.label || entry.provider}` }),
    isGateway ? h('ol', { style: { paddingInlineStart: '20px' } },
      h('li', {}, 'היכנס ל-Cloudflare Dashboard → Workers & Pages → בחר את ה-Worker שלך.'),
      h('li', {}, 'ודא שיש ל-Worker משתנה סודי (Settings → Variables and Secrets) בשם GROQ_API_KEY או מפתח ספק תקף.'),
      h('li', {}, 'ודא שכתובת ה-Worker מסתיימת ב-/v1 או /chat ומחזירה כותרות CORS פתוחות.'),
      h('li', {}, 'אם ה-Worker מוגן בטוקן, הדבק את הטוקן בשדה המפתח ולחץ "בדוק".'),
    ) : isCf ? h('ol', { style: { paddingInlineStart: '20px' } },
      h('li', {}, 'ב-Cloudflare Dashboard → Workers & Pages → Overview העתק את ה-Account ID (32 תווים).'),
      h('li', {}, 'לחץ על הפרופיל (למעלה מימין) → My Profile → API Tokens → Create Token → בחר תבנית Workers AI.'),
      h('li', {}, 'הזן Account ID + Token בבריכת המודלים (או כ-CLOUDFLARE_ACCOUNT_ID ו-CLOUDFLARE_API_TOKEN ב-Netlify).'),
    ) : h('ol', { style: { paddingInlineStart: '20px' } },
      h('li', {}, `היכנס לדף המפתחות של ${def.label || entry.provider}: `, def.keyUrl ? h('a', { href: def.keyUrl, target: '_blank', rel: 'noopener', text: def.keyUrl }) : '—'),
      h('li', {}, 'צור מפתח API חדש (API Keys → Create Key) והדבק אותו כאן בבריכת המודלים.'),
      h('li', {}, `הגדר גם ב-Netlify → Site configuration → Environment variables את המשתנה: ${ENV_HINT[entry.provider] || 'API_KEY'}.`),
      h('li', {}, 'אם הספק חוסם CORS בדפדפן, המערכת מנתבת אוטומטית דרך /api/llm ב-Netlify.'),
    ),
  );
  openModal(`מדריך חיבור · ${entry.label || def.label || entry.provider}`, body);
}

function setupGuideCard() {
  return h('details', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(88, 166, 255, 0.3)' } },
    h('summary', { style: { cursor: 'pointer', padding: '4px 2px', fontWeight: '800', fontSize: '16px' } },
      '📘 מדריך הקמה מלא (Netlify Environment Variables + Cloudflare + AI Pool)',
    ),
    h('div', { style: { marginTop: '12px', lineHeight: '1.75' } },
      notice('כדי שהמערכת תרוץ 24/7 ב-Netlify ותאסוף נתונים באופן רציף, הגדר את המשתנים הבאים ב-Netlify Dashboard → Site configuration → Environment variables:', 'blue'),
      h('div', { class: 'grid cols-2', style: { gap: '12px', marginTop: '10px' } },
        h('div', { class: 'card', style: { background: 'rgba(8, 13, 22, 0.85)' } },
          h('h3', { text: '1. Cloudflare Workers & Free AI Pool' }),
          h('div', { class: 'small muted', text: 'Cloudflare Dashboard / Groq / Gemini / OpenRouter:' }),
          h('pre', { class: 'code', style: { marginTop: '6px' }, text: 'LLM_GATEWAY_URL=https://alta-groq.avivashke95.workers.dev/v1\nCLOUDFLARE_ACCOUNT_ID=...\nCLOUDFLARE_API_TOKEN=...\nGROQ_API_KEY=gsk_...\nGEMINI_API_KEY=AIza...\nOPENROUTER_API_KEY=sk-or-...' }),
        ),
      ),
    ),
  );
}

function keyLabel(providerId) {
  const def = PROVIDERS[providerId];
  if (!def?.keyUrl) return 'אין דף מפתחות לספק הזה';
  return `הנפק מפתח ${def.label} ↗`;
}

function field(label, input) {
  return h('label', { class: 'field' }, label, input);
}

function fun(text) {
  return h('div', { class: 'small muted', style: { marginTop: '10px' } }, text);
}

function getBubbleColor(priority) {
  const colors = { high: "var(--danger, #ff4757)", medium: "var(--warning, #ffa502)", low: "var(--info, #4ecdc4)" };
  return colors[priority] || colors.low;
}

function generateAgentActivities(state) {
  const agents = ["אוריה · CIO", "נועה · אופטימיזציה", "דניאל · סיכונים", "תמר · ביצוע", "ליה · ניתוח"];
  const now = Date.now();
  const activities = [];
  // Get recent events and group by agent
  const recentEvents = state.events.slice(0, 30);
  const agentEvents = {};
  for (const event of recentEvents) {
    if (event.actor && !agentEvents[event.actor]) {
      agentEvents[event.actor] = [];
    }
    if (event.actor) {
      agentEvents[event.actor].push(event);
    }
  }
  // Generate activity summary for each agent
  for (const agent of agents) {
    const events = agentEvents[agent] || [];
    const lastEvent = events[0];
    let summary = "מחכה לפעילות";
    let detail = "";
    let priority = "low";
    if (lastEvent) {
      summary = lastEvent.text.slice(0, 40) + (lastEvent.text.length > 40 ? "…" : "");
      detail = `מאת ${lastEvent.at ? new Date(lastEvent.at).toLocaleTimeString("he-IL") : "לא ידוע"}`;
      if (lastEvent.level === "ok") priority = "low";
      else if (lastEvent.level === "warn") priority = "medium";
      else if (lastEvent.level === "bad") priority = "high";
    }
    activities.push({ agent, summary, detail, priority });
  }
  // Also add system-level activities
  if (state.desks && state.desks.length > 0) {
    const activeDesk = state.desks.find((d) => d.version) || state.desks[0];
    activities.unshift({
      agent: "מערכת",
      summary: activeDesk ? `גרסת ${activeDesk.label}` : "אין גרסה פעילה",
      detail: activeDesk ? `סימון: ${activeDesk.symbol} · ${activeDesk.tf}` : "אין הגדרות",
      priority: "medium"
    });
  }
  return activities;
}
