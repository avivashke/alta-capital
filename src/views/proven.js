// Proven Profitable Bots Hub — Dedicated, clear showcase for mathematically proven bots.
// Shows deduplicated bots verified under strict real-world conditions (Walk-Forward OOS,
// fees/slippage/funding, 2x stress, Monte Carlo), with plain-Hebrew readiness summaries
// for Regular Live Accounts vs. Nostro Prop Firms, direct broker connection modals,
// code export, and tailored step-by-step setup guides.

import { mount, h, pct, num, money, tag, notice, empty, openModal, closeModal, downloadFile, toast } from '../ui.js';
import { store } from '../store.js';
import { PLATFORMS } from '../config.js';
import { buildArtifact } from '../platforms.js';
import { loadStrictQualificationReport } from '../internal_brain.js';
import { loadInstitutionalPortfolios } from '../portfolio_allocator.js';
import { getNostroSummary } from '../nostro.js';
import {
  BROKER_TYPES,
  ensureBrokerRouterState,
  getAllBrokerStatuses,
  getBotBindings,
  connectBroker,
  saveBrokerCredentials,
  bindBotToBroker,
  unbindBotFromBroker,
} from '../broker_router.js';

let strictCache = null;
let portfolioCache = null;
let loading = false;
let trackFilter = 'ALL'; // ALL | LIVE | NOSTRO | BOUND
let symbolFilter = 'ALL';
let sortBy = 'score'; // score | pf | oos | dd
let selectedBotId = null;

function ensureData(ui, force = false) {
  if (loading) return;
  if (!force && strictCache) return;
  loading = true;
  Promise.all([
    loadStrictQualificationReport({ force }),
    loadInstitutionalPortfolios({ force }),
  ])
    .then(([sq, pf]) => {
      if (sq) strictCache = sq;
      if (pf) portfolioCache = pf;
      loading = false;
      ui.rerender();
    })
    .catch(() => {
      loading = false;
    });
}

function isCrypto(symbol = '') {
  return /USDT|USD$|BTC|ETH|SOL|BNB|XRP|DOGE|ADA|AVAX/i.test(String(symbol)) && !/^(NVDA|AAPL|MSFT|SPY|QQQ|AMZN|META|TSLA|GOOG)$/i.test(String(symbol));
}

function cleanBotName(name = '') {
  return String(name).replace(/^[🔧🏭📡🤖🏆⚡]\s*/u, '').trim();
}

function deduplicateProvenAudits(audits = []) {
  const qualified = audits.filter((a) =>
    a?.regular?.verdict === 'QUALIFIED_LIVE' ||
    a?.nostro?.verdict === 'QUALIFIED_NOSTRO' ||
    a?.nostro?.verdict === 'BOOK_COMPONENT_ONLY',
  );

  const byKey = new Map();
  for (const a of qualified) {
    const key = `${a.symbol}|${a.tf}|${a.strategyId}`;
    const prev = byKey.get(key);
    const curScore = Number(a.readinessScore || 0);
    const prevScore = Number(prev?.readinessScore || 0);
    const curPf = Number(a.regular?.oos?.profitFactor || 0);
    const prevPf = Number(prev?.regular?.oos?.profitFactor || 0);
    const curHasAnti = a.antiHallucination?.passed ? 1 : 0;
    const prevHasAnti = prev?.antiHallucination?.passed ? 1 : 0;

    if (
      !prev ||
      curHasAnti > prevHasAnti ||
      (curHasAnti === prevHasAnti && curScore > prevScore) ||
      (curHasAnti === prevHasAnti && curScore === prevScore && curPf > prevPf)
    ) {
      byKey.set(key, a);
    }
  }

  return [...byKey.values()];
}

function sortProven(list) {
  const copy = [...list];
  if (sortBy === 'pf') {
    copy.sort((a, b) => (b.regular?.oos?.profitFactor || 0) - (a.regular?.oos?.profitFactor || 0));
  } else if (sortBy === 'oos') {
    copy.sort((a, b) => (b.regular?.oos?.totalReturnPct || 0) - (a.regular?.oos?.totalReturnPct || 0));
  } else if (sortBy === 'dd') {
    copy.sort((a, b) => (a.regular?.oos?.maxDrawdownPct ?? 99) - (b.regular?.oos?.maxDrawdownPct ?? 99));
  } else {
    copy.sort((a, b) =>
      (b.readinessScore || 0) - (a.readinessScore || 0) ||
      (b.regular?.oos?.profitFactor || 0) - (a.regular?.oos?.profitFactor || 0),
    );
  }
  return copy;
}

function makeRingSvg(score, color) {
  const v = Math.max(0, Math.min(100, Number(score) || 0));
  const r = 28;
  const circ = 2 * Math.PI * r;
  const dash = (v / 100) * circ;
  return `
    <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
      <circle cx="34" cy="34" r="${r}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="5" />
      <circle cx="34" cy="34" r="${r}" fill="none" stroke="${color}" stroke-width="5"
        stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" />
    </svg>
  `;
}

function buildRegularSummary(audit) {
  const reg = audit.regular || {};
  const oos = reg.oos || {};
  const s2 = reg.stress2x || {};
  const mc = reg.monteCarlo || {};
  const dm = audit.dataMeta || {};
  const broker = BROKER_TYPES[audit.regularBroker]?.name || (isCrypto(audit.symbol) ? 'Bybit / Binance' : 'Interactive Brokers / Alpaca');
  const isReady = reg.verdict === 'QUALIFIED_LIVE';

  if (isReady) {
    return {
      ready: true,
      badge: '✅ מוכן לחיבור לתיק אמיתי',
      tone: '#2ecc71',
      brokerName: broker,
      text: `הבוט הוכיח רווחיות עקבית על ${dm.spanYears || 'מספר'} שנות אמת (${oos.trades || 0} עסקאות OOS שלא נראו באימון) עם תשואה נטו של ${pct(oos.totalReturnPct)}, יחס רווח/הפסד PF ${oos.profitFactor}, תוחלת ${oos.expectancyR}R ו־Drawdown של ${oos.maxDrawdownPct}% בלבד. הוא שרד הכפלת עמלות/סליפג׳ (PF ${s2.profitFactor}) והסתברות הרווח במונטה־קרלו היא ${mc.mcProbPositivePct}%. מומלץ לחבר אל ${broker} — תחילה 7–14 יום במצב Shadow/Paper ורק לאחר מכן לעבור להון אמיתי.`,
    };
  }
  return {
    ready: false,
    badge: '🧪 מתאים ל־Shadow / נייר בלבד',
    tone: '#fbbf24',
    brokerName: broker,
    text: `הבוט עבר ${reg.passedGates || 0}/${reg.totalGates || 7} שערי מציאות קשיחה. מומלץ להריץ אותו כרגע בחשבון Shadow או דמו בלבד עד להשלמת כל השערים.`,
  };
}

function buildNostroSummary(audit) {
  const nos = audit.nostro || {};
  const firms = Array.isArray(nos.firms) ? nos.firms : [];
  const bestFirm = firms[0];
  const ddStr = bestFirm ? `${bestFirm.worstIntrabarDdPct}%` : `${audit.regular?.oos?.maxDrawdownPct ?? '—'}%`;
  const breachStr = bestFirm ? `${bestFirm.breachRatePct}%` : '—';
  const blockers = Array.isArray(nos.blockers) ? nos.blockers : [];

  if (nos.verdict === 'QUALIFIED_NOSTRO') {
    return {
      mode: 'ready',
      badge: '🏆 מוכן לחשבון נוסטרו עצמאי',
      tone: '#fbbf24',
      text: `הבוט עומד בכללי Prop Firm מחמירים (Drawdown תוך־נרי שיא ${ddStr}, שיעור פסילות ${breachStr}) ומוכן לחיבור ישיר לחשבון נוסטרו כמו ${bestFirm?.firmName || 'FTMO / The5ers'}.`,
    };
  }
  if (nos.verdict === 'BOOK_COMPONENT_ONLY') {
    const reason = blockers.length ? ` הסיבה שאינו רץ לבדו: ${blockers.join(' · ')}.` : '';
    return {
      mode: 'book',
      badge: '🧩 מוכן כחלק מתיק נוסטרו משולב (Book)',
      tone: '#38bdf8',
      text: `הבוט שומר על משמעת סיכון מעולה לנוסטרו (Drawdown תוך־נרי שיא ${ddStr}, שיעור פסילות ${breachStr}), ולכן הוא מאושר כרגל בתוך Book נוסטרו משולב (3–5 בוטים בלתי־תלויים ב־FTMO / The5ers / Lucid).${reason}`,
    };
  }
  return {
    mode: 'blocked',
    badge: '⛔ לא מומלץ לנוסטרו כרגע',
    tone: '#f87171',
    text: `לבוט זה יש חריגות מול כללי Prop Firm${blockers.length ? ` (${blockers.join(' · ')})` : ''}. מתאים לתיק אישי רגיל ולא לאתגר נוסטרו ממונף.`,
  };
}

// ---------- Modals: Guides & Broker Connection ----------
function openRealAccountGuideModal(audit, ui) {
  const crypto = isCrypto(audit.symbol);
  const recBrokerId = audit.regularBroker || (crypto ? 'bybit' : 'interactivebrokers');
  const recBroker = BROKER_TYPES[recBrokerId];

  const steps = crypto
    ? [
        {
          title: '1. פתיחת חשבון דמו / Testnet ב־Bybit או Binance',
          detail: 'צור חשבון ב־Bybit (Demo Trading) או Binance Testnet והפק API Key עם הרשאת Trade בלבד — לעולם אל תפעיל הרשאת Withdraw (משיכת כספים).',
        },
        {
          title: '2. הזנת המפתחות ובדיקת חיבור חי',
          detail: 'לחץ על "⚙️ הגדר מפתחות ברוקר" כאן בדף, בחר את Bybit או Binance, הזן API Key + Secret במצב testnet ולחץ "בדוק חיבור חי" לאימות.',
        },
        {
          title: '3. שיוך הבוט במצב Shadow / Paper ל־7–14 יום',
          detail: `שייך את ${audit.symbol} (${audit.tf}) במצב Shadow או Paper עם סיכון מומלץ של 0.75%–1.0% לעסקה ומגן הפסד יומי 3%–4%. ודא שהאותות תואמים לגרף.`,
        },
        {
          title: '4. מעבר מבוקר להון אמיתי (Live) או הרצה ב־Freqtrade',
          detail: 'אחרי 7–14 ימי אימות נקיים, ניתן להפעיל Live API (עם הון התחלתי קטן + Kill-Switch זמין) או לייצא את קוד הבוט ל־Freqtrade / TradingView.',
        },
      ]
    : [
        {
          title: '1. בחירת ברוקר מניות/ETF ארה״ב (Interactive Brokers או Alpaca)',
          detail: 'למניות כמו NVDA ו־AAPL מומלץ Interactive Brokers US (דרך Client Portal Gateway מקומי על פורט 5000, חשבון Paper מתחיל ב־DU) או Alpaca Markets REST API (חשבון Paper חינמי תוך דקה).',
        },
        {
          title: '2. אימות חיבור ה־API במערכת',
          detail: 'לחץ "⚙️ הגדר מפתחות ברוקר", בחר את הברוקר שלך, הזן את פרטי ה־Paper API ולחץ "בדוק חיבור חי" כדי לאשר שהשרת מזהה את היתרה.',
        },
        {
          title: '3. שיוך הבוט עם מגיני סיכון קשיחים',
          detail: `שייך את ${audit.symbol} (${audit.tf}) עם סיכון של 0.75%–1.0% לעסקה, Stop-Loss אוטומטי מבוסס ATR ומגן הפסד יומי של 3%.`,
        },
        {
          title: '4. תקופת הרצה בדמו ומעבר מדורג ל־Live',
          detail: 'עקוב אחרי סורק האותות החיים ב־"🚦 כשירות, חיבורים ובוטים" במשך שבועיים. רק לאחר שהביצוע בפועל תואם להנחות הסליפג׳ — עבור לחשבון Live.',
        },
      ];

  const body = h('div', { class: 'stack', style: { gap: '12px' } },
    notice(
      `מדריך זה מותאם אישית לבוט ${cleanBotName(audit.name)} (${audit.symbol} · ${audit.tf}) · ברוקר מומלץ: ${recBroker?.name || recBrokerId}.`,
      'blue',
    ),
    h('div', { class: 'pb-guide-steps' },
      ...steps.map((s) => h('div', { class: 'pb-guide-step' },
        h('div', { class: 'pb-guide-step-title', text: s.title }),
        h('div', { class: 'pb-guide-step-text', text: s.detail }),
      )),
    ),
    h('div', { class: 'pb-guide-links' },
      recBroker?.signupUrl
        ? h('a', { class: 'btn btn-ghost btn-sm', href: recBroker.signupUrl, target: '_blank', rel: 'noreferrer' }, `פתח אתר ${recBroker.name.split('(')[0].trim()} ↗`)
        : null,
      h('button', {
        type: 'button',
        class: 'btn btn-sm',
        onclick: () => { closeModal(); openBrokerSetupModal(recBrokerId, ui); },
      }, '⚙️ הגדר מפתחות ברוקר עכשיו'),
      h('button', {
        type: 'button',
        class: 'btn btn-primary btn-sm',
        onclick: () => { closeModal(); openConnectModal(audit, ui, recBrokerId); },
      }, '🔌 חבר את הבוט לתיק'),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => { closeModal(); ui.go('docs'); },
      }, '📖 למדריך ההקמה המלא'),
    ),
  );

  openModal(`📘 מדריך חיבור לתיק אמיתי · ${audit.symbol} ${audit.tf}`, body, { wide: true });
}

function openNostroGuideModal(audit, ui) {
  const nos = audit.nostro || {};
  const bestFirm = nos.firms?.[0];
  const steps = [
    {
      title: '1. למה משלבים בוטים ל־Book נוסטרו ולא תלויים בבוט יחיד',
      detail: 'חברות Prop (כמו FTMO Swing, The5ers High Stakes ו־Lucid) אוכפות חוק הפסד יומי (4%–5%), חוק Drawdown כולל (8%–10%) וחוק עקביות. שילוב של 3–5 בוטים מוכחים בנכסים שונים מוריד דרמטית את התנודתיות ומונע פסילות.',
    },
    {
      title: '2. בחירת חברת נוסטרו מתאימה לפרופיל הבוט',
      detail: `בוט זה נמדד על נרות יומיים (${audit.tf}) ולכן דורש חשבון ללא איסור החזקה בסוף שבוע — כגון FTMO Swing או The5ers High Stakes. לחוזים עתידיים (Topstep / Apex) משתמשים ב־Webhook (TradersPost / PickMyTrade).`,
    },
    {
      title: '3. חיבור טכני בטוח דרך MetaApi (MT5) או Webhook',
      detail: 'פותחים חשבון דמו/אתגר בחברת הנוסטרו, מחברים את חשבון ה־MT5 ב־MetaApi (או יוצרים Webhook ב־TradersPost), ומזינים את ה־Token ב־"⚙️ הגדר מפתחות ברוקר" תחת חברת הנוסטרו הרלוונטית.',
    },
    {
      title: '4. הגבלת סיכון קשיחה לחצי אחוז (0.25%–0.5% לעסקה)',
      detail: 'בנוסטרו לעולם לא מסכנים 1%–2% לעסקה. הגדר 0.35%–0.5% לרגל ומגן הפסד יומי של 2.5% במערכת (מתחת לתקרת ה־5% של החברה) כדי לייצר כרית ביטחון.',
    },
  ];

  const body = h('div', { class: 'stack', style: { gap: '12px' } },
    notice(
      `סטטוס נוסטרו לבוט זה: ${nos.label || 'רכיב Book'} · ${bestFirm ? `נמדד מול ${bestFirm.firmName} (שיא DD תוך־נרי ${bestFirm.worstIntrabarDdPct}%, פסילות ${bestFirm.breachRatePct}%)` : 'מתאים לשילוב ב־Book רב־נכסי'}.`,
      'blue',
    ),
    h('div', { class: 'pb-guide-steps' },
      ...steps.map((s) => h('div', { class: 'pb-guide-step' },
        h('div', { class: 'pb-guide-step-title', text: s.title }),
        h('div', { class: 'pb-guide-step-text', text: s.detail }),
      )),
    ),
    h('div', { class: 'pb-guide-links' },
      h('button', {
        type: 'button',
        class: 'btn btn-primary btn-sm',
        onclick: () => { closeModal(); openConnectModal(audit, ui, 'ftmo'); },
      }, '🏆 חבר ל־FTMO / The5ers'),
      h('button', {
        type: 'button',
        class: 'btn btn-sm',
        onclick: () => { closeModal(); ui.go('nostro'); },
      }, '🏆 פתח חדר מבחני נוסטרו'),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => { closeModal(); ui.go('bots'); },
      }, '🏛️ לתיק Book נוסטרו משולב'),
    ),
  );

  openModal(`🏆 מדריך חיבור לחשבון נוסטרו · ${audit.symbol} ${audit.tf}`, body, { wide: true });
}

function openConnectModal(audit, ui, preferredBrokerId = null) {
  const state = store.state;
  const router = ensureBrokerRouterState(state);
  const existing = router.bindings?.[audit.botId] || null;
  const brokers = Object.values(BROKER_TYPES);

  let selectedBrokerId = preferredBrokerId || existing?.brokerId || audit.regularBroker || (isCrypto(audit.symbol) ? 'bybit' : 'interactivebrokers');
  if (!BROKER_TYPES[selectedBrokerId]) selectedBrokerId = brokers[0]?.id || 'interactivebrokers';
  let selectedMode = existing?.mode || 'shadow';
  const defaultBroker = BROKER_TYPES[selectedBrokerId];
  let maxRiskPct = existing?.maxRiskPct || +((defaultBroker?.maxRiskPerTrade || 0.0075) * 100).toFixed(2);
  let maxDailyLossPct = existing?.maxDailyLossPct || (defaultBroker?.maxDailyLossPct || 3);

  const riskInput = h('input', {
    type: 'number',
    step: '0.05',
    min: '0.1',
    max: '2.5',
    value: String(maxRiskPct),
    oninput: (e) => { maxRiskPct = Number(e.target.value); },
  });
  const ddInput = h('input', {
    type: 'number',
    step: '0.5',
    min: '1',
    max: '10',
    value: String(maxDailyLossPct),
    oninput: (e) => { maxDailyLossPct = Number(e.target.value); },
  });

  const brokerSelect = h('select', {
    onchange: (e) => {
      selectedBrokerId = e.target.value;
      const b = BROKER_TYPES[selectedBrokerId];
      if (b) {
        riskInput.value = +(b.maxRiskPerTrade * 100).toFixed(2);
        ddInput.value = b.maxDailyLossPct;
        maxRiskPct = Number(riskInput.value);
        maxDailyLossPct = Number(ddInput.value);
      }
    },
  }, brokers.map((b) => h('option', { value: b.id, selected: b.id === selectedBrokerId }, `${b.track === 'nostro' ? '🏆 נוסטרו · ' : b.track === 'regular' ? '💼 תיק אמיתי · ' : '🧪 נייר · '}${b.name}`)));

  const modeSelect = h('select', {
    onchange: (e) => { selectedMode = e.target.value; },
  }, [
    h('option', { value: 'shadow', selected: selectedMode === 'shadow' }, '🧪 Shadow / Dry-Run (בטוח — ללא שליחת כסף)'),
    h('option', { value: 'paper', selected: selectedMode === 'paper' }, '📄 Paper / Testnet API (חשבון דמו בברוקר)'),
    h('option', { value: 'live', selected: selectedMode === 'live' }, '🔴 LIVE ARMED (הון אמיתי — לבוט מוכח בלבד)'),
  ]);

  const body = h('div', { class: 'stack', style: { gap: '12px' } },
    h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
      h('strong', { text: `${cleanBotName(audit.name)} (${audit.symbol} · ${audit.tf})` }),
      tag(`ציון מוכנות ${audit.readinessScore}/100`, 'live'),
    ),
    notice('מומלץ להתחיל תמיד במצב Shadow או Paper/Testnet ל־7–14 יום כדי לאמת את זרימת הפקודות מול הברוקר לפני מעבר להון אמיתי.', 'blue'),
    h('div', { class: 'grid cols-2', style: { gap: '10px' } },
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'ברוקר / חשבון יעד' }), brokerSelect),
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'מצב הפעלה (Safety Mode)' }), modeSelect),
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'סיכון מקסימלי לעסקה (%)' }), riskInput),
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'מגן הפסד יומי (%)' }), ddInput),
    ),
    h('div', { class: 'row between wrap', style: { gap: '8px', marginTop: '6px' } },
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => { closeModal(); openBrokerSetupModal(selectedBrokerId, ui); },
      }, '⚙️ הגדר מפתחות API לברוקר'),
      h('div', { class: 'row', style: { gap: '8px' } },
        existing ? h('button', {
          type: 'button',
          class: 'btn btn-danger btn-sm',
          onclick: () => {
            unbindBotFromBroker(audit.botId, state);
            toast('שיוך הבוט הוסר', 'ok');
            closeModal();
            ui.rerender();
          },
        }, 'נתק שיוך') : null,
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: closeModal }, 'ביטול'),
        h('button', {
          type: 'button',
          class: 'btn btn-primary btn-sm',
          onclick: () => {
            const res = bindBotToBroker({
              botId: audit.botId,
              botName: cleanBotName(audit.name),
              symbol: audit.symbol,
              tf: audit.tf,
              strategyId: audit.strategyId,
              brokerId: selectedBrokerId,
              mode: selectedMode,
              maxRiskPct,
              maxDailyLossPct,
              qualification: audit,
            }, state);
            if (!res.ok) {
              toast(res.error || 'השיוך נחסם', 'bad');
              return;
            }
            toast(`✅ הבוט חובר אל ${res.binding.brokerName} במצב ${selectedMode.toUpperCase()}`, 'ok');
            closeModal();
            ui.rerender();
          },
        }, '✓ חבר ושייך לתיק'),
      ),
    ),
  );

  openModal('🔌 חיבור בוט מוכח לתיק אמיתי / נוסטרו', body);
}

function openBrokerSetupModal(brokerId, ui) {
  const state = store.state;
  const brokers = getAllBrokerStatuses(state);
  let activeId = brokers.find((b) => b.id === brokerId)?.id || brokers[0]?.id;

  const contentWrap = h('div', { class: 'stack', style: { gap: '10px' } });

  function renderBrokerForm() {
    const broker = getAllBrokerStatuses(state).find((b) => b.id === activeId);
    if (!broker) return;
    const creds = { ...(broker.credentials || {}) };
    const statusLine = h('div', {
      class: 'tiny',
      style: { color: broker.connected ? '#34d399' : broker.lastError ? '#f87171' : '#94a3b8' },
      text: broker.lastError ? `שגיאה אחרונה: ${broker.lastError}` : (broker.connected ? '✅ החיבור אומת ופעיל' : 'טרם אומת חיבור מול הברוקר'),
    });

    const fields = (broker.credentialFields || []).map((f) => h('label', { class: 'stack', style: { gap: '4px' } },
      h('span', { class: 'tiny muted', text: f.label }),
      h('input', {
        type: f.secret ? 'password' : 'text',
        placeholder: f.placeholder || '',
        value: creds[f.key] || broker[f.key] || '',
        oninput: (e) => { creds[f.key] = e.target.value; },
      }),
    ));

    contentWrap.replaceChildren(
      h('div', { class: 'small muted', text: broker.description }),
      h('div', { class: 'grid cols-3', style: { gap: '8px' } },
        h('div', { class: 'bw-kpi-box' }, h('span', { text: 'סיכון מקס׳/עסקה' }), h('b', { text: `${(broker.maxRiskPerTrade * 100).toFixed(2)}%` })),
        h('div', { class: 'bw-kpi-box' }, h('span', { text: 'מגן הפסד יומי' }), h('b', { text: `${broker.maxDailyLossPct}%` })),
        h('div', { class: 'bw-kpi-box' }, h('span', { text: 'מגן DD כולל' }), h('b', { text: `${broker.maxTotalDdPct}%` })),
      ),
      fields.length ? h('div', { class: 'stack', style: { gap: '8px' } }, ...fields) : notice('חשבון נייר פנימי — אין צורך במפתחות API.', 'blue'),
      statusLine,
      h('div', { class: 'row between wrap', style: { gap: '8px', marginTop: '6px' } },
        broker.signupUrl
          ? h('a', { class: 'btn btn-ghost btn-sm', href: broker.signupUrl, target: '_blank', rel: 'noreferrer' }, 'פתח אתר הברוקר ↗')
          : h('span'),
        h('div', { class: 'row', style: { gap: '6px' } },
          h('button', {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => {
              saveBrokerCredentials(broker.id, creds, state);
              toast('פרטי הברוקר נשמרו מקומית', 'ok');
            },
          }, 'שמור מפתחות'),
          h('button', {
            type: 'button',
            class: 'btn btn-primary btn-sm',
            onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              btn.textContent = 'בודק חיבור…';
              const res = await connectBroker(broker.id, creds, state);
              btn.disabled = false;
              btn.textContent = '🔌 בדוק חיבור חי';
              statusLine.textContent = res.ok ? '✅ חיבור אומת בהצלחה!' : `❌ ${res.error || 'החיבור נכשל'}`;
              statusLine.style.color = res.ok ? '#34d399' : '#f87171';
              toast(res.ok ? `${broker.name} מחובר ומאומת!` : (res.error || 'בדיקת חיבור נכשלה'), res.ok ? 'ok' : 'bad');
              ui.rerender();
            },
          }, '🔌 בדוק חיבור חי'),
        ),
      ),
    );
  }

  const brokerSelector = h('select', {
    onchange: (e) => {
      activeId = e.target.value;
      renderBrokerForm();
    },
  }, brokers.map((b) => h('option', { value: b.id, selected: b.id === activeId }, `${b.connected ? '✅ ' : ''}${b.track === 'nostro' ? '🏆 נוסטרו · ' : b.track === 'regular' ? '💼 תיק אמיתי · ' : '🧪 נייר · '}${b.name}`)));

  renderBrokerForm();
  openModal('⚙️ הגדרת חיבורים לברוקרים אמיתיים ונוסטרו', h('div', { class: 'stack', style: { gap: '12px' } },
    h('label', { class: 'stack', style: { gap: '4px' } },
      h('span', { class: 'tiny muted', text: 'בחר ברוקר או חברת נוסטרו להגדרה' }),
      brokerSelector,
    ),
    contentWrap,
  ));
}

function openExportCodeModal(audit) {
  let platform = store.state.settings?.platform || 'freqtrade';
  const codeWrap = h('div', { class: 'stack', style: { gap: '8px' } });

  function renderCode() {
    const oos = audit.regular?.oos || {};
    const art = buildArtifact({
      id: audit.botId,
      label: cleanBotName(audit.name),
      symbol: audit.symbol,
      tf: audit.tf,
      version: 1,
      strategyId: audit.strategyId,
      params: audit.params || {},
      metrics: {
        returnPct: oos.totalReturnPct || 0,
        profitFactor: oos.profitFactor || 0,
        maxDrawdownPct: oos.maxDrawdownPct || 0,
        trades: oos.trades || 0,
        sharpe: '—',
      },
      oosMetrics: { returnPct: oos.totalReturnPct || 0 },
    }, platform);

    codeWrap.replaceChildren(
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('span', { class: 'tiny mono muted', text: art.filename }),
        h('div', { class: 'row', style: { gap: '6px' } },
          h('button', {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => navigator.clipboard?.writeText(art.code).then(() => toast('קוד הבוט הועתק', 'ok')),
          }, '📋 העתק קוד'),
          h('button', {
            type: 'button',
            class: 'btn btn-primary btn-sm',
            onclick: () => downloadFile(art.filename, art.code, 'text/plain'),
          }, '⬇ הורד קובץ'),
        ),
      ),
      h('pre', { class: 'code', style: { maxHeight: '360px', overflow: 'auto' }, text: art.code }),
    );
  }

  const platSelect = h('select', {
    onchange: (e) => {
      platform = e.target.value;
      renderCode();
    },
  }, Object.entries(PLATFORMS).map(([id, p]) => h('option', { value: id, selected: id === platform }, `${p.label} (${p.lang})`)));

  renderCode();
  openModal(`📦 ייצוא קוד בוט מוכח · ${audit.symbol} ${audit.tf}`, h('div', { class: 'stack', style: { gap: '10px' } },
    h('label', { class: 'stack', style: { gap: '4px' } },
      h('span', { class: 'tiny muted', text: 'פורמט ייצוא' }),
      platSelect,
    ),
    codeWrap,
  ), { wide: true });
}

// ---------- Main View ----------
export function renderProven(root, ui) {
  const state = store.state;
  ensureBrokerRouterState(state);
  ensureData(ui);

  const bindings = getBotBindings(state);
  const bindingByBot = Object.fromEntries(bindings.map((b) => [b.botId, b]));
  const rawAudits = strictCache?.audits || [];
  const allProven = deduplicateProvenAudits(rawAudits);
  const symbols = [...new Set(allProven.map((a) => a.symbol))].sort();

  const liveReadyCount = allProven.filter((a) => a.regular?.verdict === 'QUALIFIED_LIVE').length;
  const nostroReadyCount = allProven.filter((a) =>
    a.nostro?.verdict === 'QUALIFIED_NOSTRO' || a.nostro?.verdict === 'BOOK_COMPONENT_ONLY',
  ).length;
  const boundCount = allProven.filter((a) => !!bindingByBot[a.botId]).length;

  let filtered = allProven.filter((a) => {
    if (symbolFilter !== 'ALL' && a.symbol !== symbolFilter) return false;
    if (trackFilter === 'LIVE') return a.regular?.verdict === 'QUALIFIED_LIVE';
    if (trackFilter === 'NOSTRO') return a.nostro?.verdict === 'QUALIFIED_NOSTRO' || a.nostro?.verdict === 'BOOK_COMPONENT_ONLY';
    if (trackFilter === 'BOUND') return !!bindingByBot[a.botId];
    return true;
  });
  filtered = sortProven(filtered);

  if (!selectedBotId || !filtered.some((a) => a.botId === selectedBotId)) {
    selectedBotId = filtered[0]?.botId || null;
  }
  const active = filtered.find((a) => a.botId === selectedBotId) || null;

  // Mount everything inside one unified container so module_subnav never splits this view into "חלק 1 / חלק 2"
  const shell = h('div', { class: 'pb-shell' });

  // 1. Executive Header
  shell.appendChild(
    h('div', { class: 'pb-hero' },
      h('div', { class: 'pb-hero-main' },
        h('div', { class: 'pb-kicker' },
          h('span', { class: 'pb-dot' }),
          h('span', { text: 'PROVEN PROFITABLE BOTS · READY FOR DEPLOYMENT' }),
        ),
        h('h1', { class: 'pb-h1', text: '✅ בוטים מוכחים ורווחיים · מוכנים לחיבור' }),
        h('p', {
          class: 'pb-lead',
          text: 'מרכז אחד נקי וברור שמציג רק בוטים שעברו הוכחה מתמטית קשיחה על נתוני אמת רב־שנתיים — עם תקציר מוכנות לתיק אמיתי או נוסטרו, כל המספרים האמיתיים וכפתורי חיבור ומדריכים.',
        }),
      ),
      h('div', { class: 'pb-hero-actions' },
        h('button', {
          type: 'button',
          class: 'btn btn-primary btn-sm',
          onclick: () => openBrokerSetupModal('interactivebrokers', ui),
        }, '⚙️ חיבורי ברוקרים אמיתיים'),
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          onclick: () => ui.go('docs'),
        }, '📖 מדריך הקמה'),
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          onclick: () => ensureData(ui, true),
        }, '⟳ רענן נתונים'),
      ),
    ),
  );

  // 2. Clean 4-Metric Summary Strip
  shell.appendChild(
    h('div', { class: 'pb-summary-strip' },
      h('div', { class: 'pb-stat-card' },
        h('span', { text: 'בוטים מוכחים (ללא כפילויות)' }),
        h('b', { style: { color: '#f8fafc' }, text: String(allProven.length) }),
      ),
      h('div', { class: 'pb-stat-card', style: { '--accent': '#2ecc71' } },
        h('span', { text: 'מוכנים לתיק אמיתי (7/7 שערים)' }),
        h('b', { style: { color: '#2ecc71' }, text: String(liveReadyCount) }),
      ),
      h('div', { class: 'pb-stat-card', style: { '--accent': '#fbbf24' } },
        h('span', { text: 'רכיבי Book + צי נוסטרו פעיל' }),
        h('b', { style: { color: '#fbbf24' }, text: `${nostroReadyCount} Book · ${getNostroSummary(state).readyBots.length}/${getNostroSummary(state).activeBots.length} בצי` }),
      ),
      h('div', { class: 'pb-stat-card', style: { '--accent': '#38bdf8' } },
        h('span', { text: 'מחוברים כרגע לחשבון' }),
        h('b', { style: { color: '#38bdf8' }, text: String(boundCount) }),
      ),
    ),
  );

  if (loading && !strictCache) {
    shell.appendChild(notice('טוען את דוח ההוכחה הקשיחה של הבוטים הרווחיים…', 'blue'));
    mount(root, shell);
    return;
  }

  if (!allProven.length) {
    shell.appendChild(empty('עדיין לא נטענו בוטים מוכחים. לחץ "⟳ רענן נתונים" או הרץ אימות במסך כשירות ובוטים.'));
    mount(root, shell);
    return;
  }

  // 3. Single-Row Filter & Sort Bar
  shell.appendChild(
    h('div', { class: 'pb-toolbar' },
      h('div', { class: 'pb-filter-pills' },
        ...[
          ['ALL', `הכל (${allProven.length})`, '#38bdf8'],
          ['LIVE', `💼 לתיק אמיתי (${liveReadyCount})`, '#2ecc71'],
          ['NOSTRO', `🏆 לנוסטרו Book (${nostroReadyCount})`, '#fbbf24'],
          ['BOUND', `🔗 מחוברים (${boundCount})`, '#a855f7'],
        ].map(([id, label, color]) => h('button', {
          type: 'button',
          class: 'bw-pill-btn' + (trackFilter === id ? ' is-active' : ''),
          style: { '--pill-accent': color },
          onclick: () => { trackFilter = id; ui.rerender(); },
        }, label)),
      ),
      h('div', { class: 'pb-filter-right' },
        h('select', {
          class: 'bw-select',
          'aria-label': 'סינון לפי נכס',
          onchange: (e) => { symbolFilter = e.target.value; ui.rerender(); },
        }, [
          h('option', { value: 'ALL', selected: symbolFilter === 'ALL' }, 'כל הנכסים'),
          ...symbols.map((sym) => h('option', { value: sym, selected: symbolFilter === sym }, sym)),
        ]),
        h('select', {
          class: 'bw-select',
          'aria-label': 'מיון בוטים',
          onchange: (e) => { sortBy = e.target.value; ui.rerender(); },
        }, [
          h('option', { value: 'score', selected: sortBy === 'score' }, 'מיון: ציון מוכנות'),
          h('option', { value: 'pf', selected: sortBy === 'pf' }, 'מיון: Profit Factor'),
          h('option', { value: 'oos', selected: sortBy === 'oos' }, 'מיון: תשואת OOS'),
          h('option', { value: 'dd', selected: sortBy === 'dd' }, 'מיון: DD הנמוך ביותר'),
        ]),
      ),
    ),
  );

  // 4. Split Workspace: Clean Proven Bot List + Full Entity Dossier
  const listCol = h('div', { class: 'pb-list-col' },
    h('div', { class: 'pb-list-head' },
      h('span', { text: `נבחרת הבוטים המוכחים (${filtered.length})` }),
      h('span', { class: 'tiny muted', text: 'לחץ על בוט לצפייה בתיק המלא' }),
    ),
    h('div', { class: 'pb-list-scroll' },
      ...(filtered.length
        ? filtered.map((a) => {
            const oos = a.regular?.oos || {};
            const isSel = a.botId === selectedBotId;
            const bound = bindingByBot[a.botId];
            const nosOk = a.nostro?.verdict === 'QUALIFIED_NOSTRO' || a.nostro?.verdict === 'BOOK_COMPONENT_ONLY';
            return h('button', {
              type: 'button',
              class: 'pb-bot-row' + (isSel ? ' is-selected' : ''),
              'aria-pressed': String(isSel),
              onclick: () => {
                selectedBotId = a.botId;
                ui.rerender();
              },
            },
              h('div', { class: 'pb-bot-row-top' },
                h('div', { class: 'pb-bot-row-title' },
                  h('span', { class: 'pb-sym-badge', text: `${a.symbol} · ${a.tf}` }),
                  h('strong', { text: a.strategyLabel || cleanBotName(a.name) }),
                ),
                h('span', { class: 'pb-score-pill', text: `${a.readinessScore}/100` }),
              ),
              h('div', { class: 'pb-bot-row-metrics' },
                h('span', { class: 'green', text: `OOS ${pct(oos.totalReturnPct)}` }),
                h('span', { text: `PF ${oos.profitFactor}` }),
                h('span', { text: `DD ${oos.maxDrawdownPct}%` }),
                h('span', { class: 'muted', text: `${oos.trades} עסק׳` }),
              ),
              h('div', { class: 'pb-bot-row-tags' },
                a.regular?.verdict === 'QUALIFIED_LIVE'
                  ? h('span', { class: 'pb-mini-tag is-live', text: '✅ מוכן לתיק אמיתי' })
                  : h('span', { class: 'pb-mini-tag is-warn', text: '🧪 נייר בלבד' }),
                nosOk
                  ? h('span', { class: 'pb-mini-tag is-nostro', text: a.nostro?.verdict === 'QUALIFIED_NOSTRO' ? '🏆 נוסטרו ישיר' : '🧩 Book נוסטרו' })
                  : null,
                bound
                  ? h('span', { class: 'pb-mini-tag is-bound', text: `🔗 ${bound.brokerName.split('(')[0].trim()} (${bound.mode})` })
                  : null,
              ),
            );
          })
        : [empty('אין בוטים תואמים לסינון שנבחר.')]),
    ),
  );

  // Full Bot Entity Dossier
  let dossierCol;
  if (!active) {
    dossierCol = h('div', { class: 'pb-dossier' }, empty('בחר בוט מהרשימה כדי לראות את כל הנתונים והחיבורים שלו.'));
  } else {
    const reg = active.regular || {};
    const oos = reg.oos || {};
    const full = reg.fullRealistic || {};
    const s2 = reg.stress2x || {};
    const mc = reg.monteCarlo || {};
    const dm = active.dataMeta || {};
    const nos = active.nostro || {};
    const bound = bindingByBot[active.botId] || null;
    const regSum = buildRegularSummary(active);
    const nosSum = buildNostroSummary(active);
    const ringColor = active.readinessScore >= 85 ? '#2ecc71' : active.readinessScore >= 65 ? '#38bdf8' : '#fbbf24';

    const kpis = [
      ['תשואת OOS נטו', pct(oos.totalReturnPct), [h('span', { text: 'ברוטו ' }), h('span', { dir: 'ltr', text: pct(oos.grossReturnPct) }), h('span', { text: ' · חיכוך ' }), h('span', { dir: 'ltr', text: `-${oos.frictionDragPct ?? 0}%` })], '#2ecc71'],
      ['Profit Factor (OOS)', String(oos.profitFactor ?? '—'), [h('span', { text: 'תוחלת ' }), h('span', { dir: 'ltr', text: `${oos.expectancyR ?? 0}R` }), h('span', { text: ' לעסקה' })], '#67e8f9'],
      ['אחוז הצלחה ומדגם', `${oos.winRate ?? 0}%`, `${oos.wins ?? 0}/${oos.trades ?? 0} עסקאות OOS`, '#f8fafc'],
      ['Drawdown מקסימלי', `${oos.maxDrawdownPct ?? '—'}%`, [h('span', { text: 'תוך־נרי מלא: ' }), h('span', { dir: 'ltr', text: `${full.intrabarMaxDrawdownPct ?? '—'}%` })], '#fbbf24'],
      ['מבחן עומס ×2 עלויות', s2.survives ? '✅ שרד' : '❌ נפל', h('span', { dir: 'ltr', text: `PF ${s2.profitFactor ?? '—'} · ${pct(s2.returnPct)}` }), s2.survives ? '#2ecc71' : '#f87171'],
      ['Monte Carlo (400)', `${mc.mcProbPositivePct ?? '—'}% רווח`, h('span', { dir: 'ltr', text: `95% DD: ${mc.mc95DrawdownPct ?? '—'}%` }), '#c4b5fd'],
      ['תשואה רב־שנתית מלאה', pct(full.returnPct), `${full.trades ?? 0} עסקאות · ${dm.spanYears ?? '—'} שנים`, '#86efac'],
      ['עלויות חיכוך אמיתיות', money((oos.totalFees || 0) + (oos.totalFunding || 0) + (oos.totalSlippage || 0)), `עמלות ${money(oos.totalFees || 0)} · מימון ${money(oos.totalFunding || 0)}`, '#cbd5e1'],
    ];

    dossierCol = h('section', { class: 'pb-dossier', 'aria-label': 'תיק יישות בוט מוכח' },
      // Dossier Header
      h('div', { class: 'pb-dossier-head' },
        h('div', { style: { minWidth: 0 } },
          h('div', { class: 'pb-dossier-badges' },
            h('span', { class: 'pb-sym-badge is-lg', text: `${active.symbol} · ${active.tf}` }),
            bound
              ? h('span', { class: 'pb-mini-tag is-bound', text: `🔗 מחובר אל ${bound.brokerName} (${bound.mode.toUpperCase()})` })
              : h('span', { class: 'pb-mini-tag is-live', text: 'מוכן לחיבור' }),
            active.antiHallucination?.passed
              ? h('span', { class: 'pb-mini-tag is-live', text: '🛡️ הוכחה מתמטית מאומתת' })
              : null,
          ),
          h('h2', { class: 'pb-dossier-title', text: cleanBotName(active.name) }),
          h('div', {
            class: 'tiny muted',
            text: `נבדק על ${num(dm.bars || 0)} נרות אמת (${dm.from || '—'} → ${dm.to || '—'} · ${dm.spanYears || '—'} שנים · מקור ${dm.provider || 'Live'}) · החזקה ממוצעת ${oos.avgHoldBars || '—'} נרות`,
          }),
        ),
        h('div', { class: 'pb-ring-wrap' },
          h('div', { html: makeRingSvg(active.readinessScore, ringColor) }),
          h('div', { class: 'pb-ring-center' },
            h('b', { style: { color: ringColor }, text: String(active.readinessScore) }),
            h('span', { text: 'מוכנות' }),
          ),
        ),
      ),

      // Executive Readiness Summaries: Regular Live vs Nostro
      h('div', { class: 'pb-verdicts-grid' },
        h('div', { class: 'pb-verdict-card', style: { '--v-color': regSum.tone } },
          h('div', { class: 'pb-verdict-top' },
            h('strong', { text: '💼 תקציר מוכנות לתיק אמיתי (ברוקר רגיל)' }),
            h('span', { class: 'pb-verdict-pill', text: regSum.badge }),
          ),
          h('p', { class: 'pb-verdict-text', text: regSum.text }),
          h('div', { class: 'pb-verdict-actions' },
            h('button', {
              type: 'button',
              class: 'btn btn-primary btn-sm',
              onclick: () => openConnectModal(active, ui, active.regularBroker),
            }, `🔌 חבר ל־${regSum.brokerName.split('(')[0].trim()}`),
            h('button', {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => openRealAccountGuideModal(active, ui),
            }, '📘 מדריך חיבור לתיק אמיתי'),
          ),
        ),

        h('div', { class: 'pb-verdict-card', style: { '--v-color': nosSum.tone } },
          h('div', { class: 'pb-verdict-top' },
            h('strong', { text: '🏆 תקציר מוכנות לנוסטרו (Prop Firm)' }),
            h('span', { class: 'pb-verdict-pill', text: nosSum.badge }),
          ),
          h('p', { class: 'pb-verdict-text', text: nosSum.text }),
          h('div', { class: 'pb-verdict-actions' },
            h('button', {
              type: 'button',
              class: 'btn btn-sm',
              onclick: () => openConnectModal(active, ui, 'ftmo'),
            }, '🏆 חבר לחשבון נוסטרו'),
            h('button', {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => openNostroGuideModal(active, ui),
            }, '📖 מדריך חיבור לנוסטרו'),
          ),
        ),
      ),

      // 8 Crisp Real Metrics
      h('div', { class: 'pb-section-label', text: '📊 כל מדדי ההוכחה האמיתיים (אחרי עמלות, Spread, Slippage ומימון)' }),
      h('div', { class: 'pb-kpis-grid' },
        ...kpis.map(([label, val, sub, color]) => h('div', { class: 'pb-kpi-card' },
          h('span', { class: 'pb-kpi-label', text: label }),
          h('b', { class: 'pb-kpi-val', style: { color }, text: val }),
          typeof sub === 'string'
            ? h('span', { class: 'pb-kpi-sub', text: sub })
            : h('span', { class: 'pb-kpi-sub' }, ...(Array.isArray(sub) ? sub : [sub])),
        )),
      ),

      // 7 Hard Gates Checklist
      h('div', { class: 'pb-section-label', text: `🛡️ שערי ההוכחה שהבוט עבר (${reg.passedGates || 0}/${reg.totalGates || 7})` }),
      h('div', { class: 'pb-gates-grid' },
        ...(reg.gates || []).map((g) => h('div', { class: 'pb-gate-item' + (g.pass ? ' is-pass' : ' is-fail') },
          h('span', { text: `${g.pass ? '✅' : '❌'} ${g.label}` }),
          h('b', { class: 'mono', dir: 'ltr', text: g.actual }),
        )),
      ),

      // Walk-Forward OOS Folds Table
      reg.folds?.length ? h('div', {},
        h('div', { class: 'pb-section-label', text: '📅 ביצועים ב־3 חלונות Walk-Forward נפרדים (תקופות שלא נראו באימון)' }),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'חלון' }),
            h('th', { text: 'תקופה' }),
            h('th', { class: 'num', text: 'עסקאות' }),
            h('th', { class: 'num', text: 'תשואה נטו' }),
            h('th', { class: 'num', text: 'PF' }),
            h('th', { class: 'num', text: 'תוחלת R' }),
            h('th', { class: 'num', text: 'DD תוך־נרי' }),
          )),
          h('tbody', {}, reg.folds.map((f) => h('tr', {},
            h('td', { class: 'mono', text: `#${f.fold}` }),
            h('td', { class: 'tiny mono', dir: 'ltr', text: `${f.from} → ${f.to}` }),
            h('td', { class: 'num mono', text: String(f.trades) }),
            h('td', { class: 'num mono ' + (f.returnPct >= 0 ? 'green' : 'red'), dir: 'ltr', text: pct(f.returnPct) }),
            h('td', { class: 'num mono', text: String(f.profitFactor) }),
            h('td', { class: 'num mono', dir: 'ltr', text: `${f.expectancyR}R` }),
            h('td', { class: 'num mono', dir: 'ltr', text: `${f.intrabarDdPct}%` }),
          ))),
        )),
      ) : null,

      // Action Hub: Connections, Guides, Code Export & Direct Navigation
      h('div', { class: 'pb-action-hub' },
        h('div', { class: 'pb-section-label', style: { marginBottom: '8px' }, text: '🚀 פעולות מהירות, חיבורים ומדריכים' }),
        h('div', { class: 'pb-action-buttons' },
          h('button', {
            type: 'button',
            class: 'btn btn-primary btn-sm',
            onclick: () => openConnectModal(active, ui, active.regularBroker),
          }, '🔌 חבר לתיק אמיתי / דמו'),
          h('button', {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => openBrokerSetupModal(active.regularBroker, ui),
          }, '⚙️ הגדר מפתחות ברוקר (IBKR / Alpaca / Bybit / FTMO)'),
          h('button', {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => openExportCodeModal(active),
          }, '📦 ייצא קוד בוט (Freqtrade / Pine Script)'),
          h('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => openRealAccountGuideModal(active, ui),
          }, '📘 מדריך תיק אמיתי'),
          h('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => openNostroGuideModal(active, ui),
          }, '🏆 מדריך נוסטרו'),
          h('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => ui.go('bots'),
          }, '📡 לסורק אותות חיים ותיקים מוסדיים →'),
          h('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => ui.go('nostro'),
          }, '🏆 לחדר מבחני נוסטרו →'),
          h('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => ui.go('settings'),
          }, '🔑 הגדרות ומפתחות →'),
        ),
      ),
    );
  }

  shell.appendChild(h('div', { class: 'pb-workspace' }, listCol, dossierCol));
  mount(root, shell);
}
