// Alta Capital — Dedicated Module for jakeschincariol/trader-skill ($1,000 Isolated Paper Account)
// Integrates all 11 skills from https://github.com/jakeschincariol/trader-skill (MIT):
//   trader-copycat, trader-pelosi, trader-analyst, trader-screener, trader-news,
//   trader-budget, trader-risk, trader-rebalance, trader-tax, trader-alerts, trader-broker

import { store } from '../store.js';
import { h, pct, num, money, notice, tag, timeAgo, kpi, toast } from '../ui.js';
import {
  TRADER_SKILL_REPO,
  TRADER_SKILL_SKILLS,
  TRADER_SKILL_FILERS,
  createFreshTraderSkillAccount,
  ensureTraderSkillAccount,
  sizeBudgetOrders,
  checkRiskFirewall,
  proposeRebalanceOrders,
  computeTraderSkillValuation,
  executeApprovedOrdersOnAccount,
  closeTraderSkillPosition,
  evaluateTraderSkillAlerts,
  buildTraderSkillEquitySvg,
} from '../trader_skill_engine.js';
import { confirmCloseTraderSkillPosition } from './close_position.js';

// One-shot async loaders (prevent infinite re-render fetch loops)
let evalAttempted = false;
let evalLoading = false;
let evalData = null;

let congressAttempted = false;
let congressLoading = false;
let congressData = null;

let newsAttempted = false;
let newsLoading = false;
let newsItems = [];

let liveBusy = false;
let live13fBusyCik = null;
let live13fFetched = {}; // cik -> parsed live 13F XML object

function scheduleRerender(ui) {
  setTimeout(() => ui?.rerender?.(), 0);
}

async function fetchTraderSkillApi(query) {
  const endpoints = [
    `/api/trader-skill?${query}`,
    `https://alta-capital.avivashke95.workers.dev/api/trader-skill?${query}`,
  ];
  for (const url of endpoints) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 14000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.ok) return data;
    } catch {
      // try next
    }
  }
  return null;
}

function loadEvalOnce(ui) {
  if (evalAttempted || evalLoading) return;
  evalAttempted = true;
  evalLoading = true;
  fetch('./data/research/trader-skill-1000-eval.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d && Array.isArray(d.strategies)) evalData = d;
    })
    .catch(() => {})
    .finally(() => {
      evalLoading = false;
      scheduleRerender(ui);
    });
}

function loadCongressOnce(ui, force = false) {
  if (congressLoading) return;
  if (!force && congressAttempted) return;
  congressAttempted = true;
  congressLoading = true;
  fetchTraderSkillApi('action=congress')
    .then((d) => { if (d?.ok) congressData = d; })
    .finally(() => {
      congressLoading = false;
      scheduleRerender(ui);
    });
}

function loadNewsOnce(ui, symbols = ['AAPL', 'NVDA', 'MSFT'], force = false) {
  if (newsLoading) return;
  if (!force && newsAttempted) return;
  newsAttempted = true;
  newsLoading = true;
  const q = new URLSearchParams({ action: 'news', symbols: symbols.slice(0, 6).join(',') }).toString();
  fetchTraderSkillApi(q)
    .then((d) => { if (d?.ok && Array.isArray(d.items)) newsItems = d.items; })
    .finally(() => {
      newsLoading = false;
      scheduleRerender(ui);
    });
}

function getMergedPrices(acc) {
  return { ...(evalData?.latestPrices || {}), ...(acc?.lastMarks || {}) };
}

function getTargetHoldingsForSelection(acc) {
  const selId = acc.activeFilerId || 'berkshire';
  // 1) If user fetched live 13F XML for this CIK, use it!
  if (acc.activeFilerCik && live13fFetched[acc.activeFilerCik]?.holdings?.length) {
    return live13fFetched[acc.activeFilerCik].holdings;
  }
  // 2) Check evaluated real-data strategies (including live parsed 13F XML + XBRL Screener)
  const evMatch = (evalData?.strategies || []).find((s) => s.id === selId || s.id === `copycat_${selId}`);
  if (evMatch?.holdings?.length) return evMatch.holdings;
  // 3) Check static filer defaults
  const filer = TRADER_SKILL_FILERS.find((f) => f.id === selId);
  if (filer?.defaultHoldings?.length) return filer.defaultHoldings;
  return TRADER_SKILL_FILERS[0].defaultHoldings;
}

export function renderTraderSkill(root, ui) {
  const state = store.state;
  const acc = ensureTraderSkillAccount(state);
  loadEvalOnce(ui);
  loadCongressOnce(ui, false);

  const heldSyms = acc.positions.map((p) => p.symbol);
  loadNewsOnce(ui, heldSyms.length ? heldSyms : ['AAPL', 'NVDA', 'MSFT'], false);

  const priceMap = getMergedPrices(acc);
  const val = computeTraderSkillValuation(acc, priceMap);
  const alertsTriggered = evaluateTraderSkillAlerts(acc, priceMap);
  const currentTargets = getTargetHoldingsForSelection(acc);

  const refreshLiveQuotes = async (extraSymbols = []) => {
    if (liveBusy) return;
    liveBusy = true;
    scheduleRerender(ui);
    try {
      const syms = Array.from(new Set([
        ...acc.positions.map((p) => p.symbol),
        ...currentTargets.map((t) => t.symbol),
        ...extraSymbols,
        'SPY',
      ]));
      const res = await fetchTraderSkillApi(`action=quotes&symbols=${encodeURIComponent(syms.join(','))}`);
      if (res?.ok && res.prices) {
        acc.lastMarks = { ...(acc.lastMarks || {}), ...res.prices };
        const v2 = computeTraderSkillValuation(acc, acc.lastMarks);
        acc.equityHistory.push({ t: Date.now(), eq: v2.equity, cash: v2.cash });
        if (acc.equityHistory.length > 180) acc.equityHistory = acc.equityHistory.slice(-180);
        acc.updatedAt = Date.now();
        store.save(true);
        toast(`עודכנו ${res.count || Object.keys(res.prices).length} מחירים חיים · שווי תיק $1,000: ${money(v2.equity)}`, 'ok');
      } else {
        toast('לא ניתן היה למשוך מחירים חיים כרגע', 'warn');
      }
    } finally {
      liveBusy = false;
      scheduleRerender(ui);
    }
  };

  const stageBudgetOrders = async () => {
    const syms = currentTargets.map((t) => t.symbol);
    const missing = syms.filter((s) => !(Number(priceMap[s]) > 0));
    if (missing.length) {
      await refreshLiveQuotes(missing);
    }
    const px = getMergedPrices(acc);
    const cfgForSize = { ...acc.config, budget: acc.positions.length === 0 ? acc.cash : val.equity };
    const sized = sizeBudgetOrders(currentTargets, cfgForSize, px);
    const risk = checkRiskFirewall(sized.orders, acc, px, acc.config, acc.orderHistory);
    acc.lastRiskReport = risk;
    acc.pendingTickets = risk.verdicts;
    acc.updatedAt = Date.now();
    store.save(true);
    toast(
      `trader-budget יצר ${sized.orders.length} פקודות · trader-risk: ${risk.passedCount} PASS / ${risk.blockedCount} BLOCK — ממתין לאישור שלך (trader-broker)`,
      risk.blockedCount > 0 ? 'warn' : 'ok',
    );
    scheduleRerender(ui);
  };

  const stageRebalanceOrders = () => {
    const px = getMergedPrices(acc);
    const reb = proposeRebalanceOrders(acc, currentTargets, px, acc.config, { sellUntracked: true });
    if (!reb.orders.length) {
      toast(`אין סטייה מעל רצועת ${acc.config.rebalance_band_pct}% — התיק מאוזן (trader-rebalance)`, 'ok');
      return;
    }
    const risk = checkRiskFirewall(reb.orders, acc, px, acc.config, acc.orderHistory);
    acc.lastRiskReport = risk;
    acc.pendingTickets = risk.verdicts;
    acc.updatedAt = Date.now();
    store.save(true);
    toast(`trader-rebalance הציע ${reb.orders.length} פקודות (מכירות קודם) · Risk: ${risk.passedCount} PASS`, 'ok');
    scheduleRerender(ui);
  };

  const approveAndExecuteTickets = () => {
    const passTickets = (acc.pendingTickets || []).filter((v) => v.verdict === 'PASS');
    if (!passTickets.length) {
      toast('אין פקודות שעברו את חומת הסיכונים לאישור', 'warn');
      return;
    }
    const px = getMergedPrices(acc);
    const res = executeApprovedOrdersOnAccount(acc, passTickets, px);
    acc.pendingTickets = [];
    store.state.events = store.state.events || [];
    store.state.events.unshift({
      id: `ev_ts_${Date.now()}`,
      at: Date.now(),
      kind: 'ok',
      who: '🧪 Trader-Skill ($1,000)',
      text: `אושרו ובוצעו ${res.fills.length} פקודות נייר (${acc.activeFilerName}) · שווי תיק: ${money(res.valuation.equity)}`,
    });
    if (store.state.events.length > 240) store.state.events.length = 240;
    store.save(true);
    toast(`בוצעו ${res.fills.length} פקודות בתיק הנייר ($1,000) · שווי נוכחי ${money(res.valuation.equity)}`, 'ok');
    scheduleRerender(ui);
  };

  const selectStrategyTarget = async (id, label, cik = null) => {
    acc.activeFilerId = id;
    acc.activeFilerName = label;
    acc.activeFilerCik = cik;
    acc.pendingTickets = [];
    acc.updatedAt = Date.now();
    store.save(true);
    toast(`נבחרה אסטרטגיית יעד: ${label} — לחץ "חשב הקצאה ($1,000)" כדי לייצר כרטיסי אישור`, 'ok');
    scheduleRerender(ui);
  };

  const fetchLive13fForFiler = async (filer) => {
    if (live13fBusyCik) return;
    live13fBusyCik = filer.cik;
    scheduleRerender(ui);
    try {
      const res = await fetchTraderSkillApi(`action=13f&cik=${encodeURIComponent(filer.cik)}&top=10`);
      if (res?.ok && res.holdings?.length) {
        live13fFetched[filer.cik] = res;
        acc.activeFilerId = filer.id;
        acc.activeFilerName = `${filer.heLabel} (13F חי ${res.filingDate})`;
        acc.activeFilerCik = filer.cik;
        store.save(true);
        await refreshLiveQuotes(res.holdings.map((x) => x.symbol));
        toast(`נשלף 13F-HR XML חי עבור ${filer.name}: ${res.resolvedCount} מניות (${res.filingDate})`, 'ok');
      } else {
        toast(`לא נמצאו אחזקות מניות ארה״ב פתוחות ב-13F של ${filer.name}`, 'warn');
      }
    } finally {
      live13fBusyCik = null;
      scheduleRerender(ui);
    }
  };

  const summary = evalData?.summary || null;
  const svgHtml = evalData ? buildTraderSkillEquitySvg(evalData, { width: 760, height: 225 }) : '';
  const eqCurve = (acc.equityHistory || []).map((pt) => Number(pt.eq)).filter(Number.isFinite);

  // ============================================================================
  // PAGE HEADER + TOP KPI STRIP (pinned above subnav tabs)
  // ============================================================================
  const pageHead = h('div', { class: 'page-head' },
    h('div', {},
      h('div', { class: 'eyebrow', text: 'Dedicated Evaluation Lab · jakeschincariol/trader-skill (MIT · 11 Skills)' }),
      h('h1', { text: '🧪 מודול Trader-Skill · חשבון נייר נפרד $1,000' }),
      h('p', { text: 'אינטגרציה מלאה של 11 המיומנויות מ־jakeschincariol/trader-skill לבחינת היעילות והרווחיות על חשבון נייר מבודד של $1,000 בתנאי שוק אמיתיים (SEC 13F XML, XBRL, קונגרס, חומת סיכונים ו־25% מס ישראלי).' }),
    ),
    h('div', { class: 'head-actions', style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
      h('a', {
        href: TRADER_SKILL_REPO.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        class: 'btn btn-sm btn-ghost',
      }, 'GitHub: trader-skill ↗'),
      h('button', {
        class: 'btn btn-sm btn-primary',
        disabled: liveBusy,
        onclick: () => refreshLiveQuotes(),
      }, liveBusy ? 'מעדכן מחירים…' : '🔄 עדכן מחירים חיים'),
      tag('חשבון נייר מבודד · $1,000', 'live'),
    ),
  );

  const topKpis = h('div', { class: 'grid cols-5 kpi-grid', style: { marginBottom: '14px' } },
    kpi('שווי חשבון $1,000', money(val.equity), val.preTaxReturnPct, eqCurve.length > 1 ? eqCurve : null, val.preTaxPnlUsd >= 0 ? 'green' : 'red'),
    kpi('מזומן פנוי (כרית ' + acc.config.cash_buffer_pct + '%)', `${money(val.cash)} (${val.cashPct}%)`, null, null),
    kpi('רווח נטו אחרי 25% מס', money(val.afterTaxPnlUsd), val.afterTaxReturnPct, null, val.afterTaxPnlUsd >= 0 ? 'green' : 'red'),
    kpi('פוזיציות / שכבות מס', `${val.positions.length} מניות · ${val.positions.reduce((s, p) => s + p.lotsCount, 0)} lots`, null, null),
    kpi('עמלות + החלקה + מס', money(val.totalFeesUsd + val.totalSlippageUsd + val.totalTaxPaidUsd), null, null),
  );

  // ============================================================================
  // CARD 1 — ISOLATED $1,000 LIVE PAPER ACCOUNT + 11-SKILL PIPELINE STEPPER
  // ============================================================================
  const strategyOptions = [
    ...(evalData?.strategies || []).map((s) => ({ id: s.id, label: `${s.heName} (3Y נטו: ${pct(s.afterTaxReturnPct)})`, cik: s.cik || null })),
    ...TRADER_SKILL_FILERS
      .filter((f) => !(evalData?.strategies || []).some((s) => s.cik === f.cik))
      .slice(0, 4)
      .map((f) => ({ id: f.id, label: `${f.heLabel} (${f.name})`, cik: f.cik })),
  ];

  const card1PaperAccount = h('div', {
    id: 'ts-paper-1000',
    class: 'card',
    style: {
      marginBottom: '16px',
      borderColor: 'rgba(16, 185, 129, 0.5)',
      background: 'linear-gradient(180deg, rgba(6, 36, 30, 0.92), rgba(10, 15, 26, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '💵 חשבון נייר מבודד $1,000 — צינור עבודה 11 מיומנויות (Paper Sandbox)' }),
        h('div', { class: 'card-sub', text: `יעד פעיל: ${acc.activeFilerName} · 100% נפרד מהתיק הראשי ($50,000) · שום פקודה לא מבוצעת בלי מעבר trader-risk ואישור אנושי שלך (trader-broker).` }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`DD נוכחי: -${val.currentDdPct}% (מקס׳ -${val.maxDdPct}%)`, val.currentDdPct >= 5 ? 'paused' : 'live'),
        tag(`Wash-Sales: ${val.washSalesCount}`, val.washSalesCount > 0 ? 'paused' : 'opt'),
      ),
    ),

    alertsTriggered.length
      ? notice(`🔔 התראות פעילות (trader-alerts): ${alertsTriggered.map((a) => `${a.label} (${a.currentValue})`).join(' · ')}`, alertsTriggered.some((a) => a.severity === 'bad') ? 'bad' : 'blue')
      : null,

    // Pipeline Control Bar
    h('div', {
      class: 'row between wrap',
      style: {
        gap: '8px',
        padding: '10px 12px',
        marginBottom: '12px',
        borderRadius: '10px',
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(148,163,184,0.16)',
        alignItems: 'center',
      },
    },
      h('div', { class: 'row wrap', style: { gap: '8px', alignItems: 'center' } },
        h('label', { class: 'tiny muted', text: 'אסטרטגיית יעד:' }),
        h('select', {
          style: { padding: '6px 10px', borderRadius: '6px', background: 'rgba(15,23,42,0.9)', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.35)', fontSize: '12.5px' },
          onchange: (e) => {
            const opt = strategyOptions.find((o) => o.id === e.target.value);
            if (opt) selectStrategyTarget(opt.id, opt.label, opt.cik);
          },
        },
          ...strategyOptions.map((o) => h('option', {
            value: o.id,
            selected: acc.activeFilerId === o.id || `copycat_${acc.activeFilerId}` === o.id,
            text: o.label,
          })),
        ),
        h('button', {
          class: 'btn btn-sm btn-primary',
          style: { background: 'linear-gradient(90deg, #10b981, #059669)', borderColor: '#10b981', fontWeight: '700' },
          onclick: stageBudgetOrders,
        }, '1. 💵 חשב הקצאה ($1,000) + Risk Check'),
        h('button', {
          class: 'btn btn-sm',
          onclick: stageRebalanceOrders,
        }, `2. ⚖️ בדוק איזון (רצועת ${acc.config.rebalance_band_pct}%)`),
      ),
      h('button', {
        class: 'btn btn-sm btn-danger',
        onclick: () => {
          state.traderSkillAccount = createFreshTraderSkillAccount(acc.config);
          store.save(true);
          toast('חשבון הנייר של trader-skill אופס מחדש ל-$1,000.00', 'warn');
          scheduleRerender(ui);
        },
      }, '↺ אפס ל-$1,000'),
    ),

    // Step 3: Human-in-the-Loop Broker Approval Queue (trader-broker + trader-risk)
    (acc.pendingTickets || []).length
      ? h('div', {
          style: {
            marginBottom: '14px',
            padding: '12px',
            borderRadius: '10px',
            border: '1.5px solid rgba(251, 191, 36, 0.55)',
            background: 'rgba(251, 191, 36, 0.08)',
          },
        },
          h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '8px', alignItems: 'center' } },
            h('div', {},
              h('strong', { style: { color: '#fcd34d', fontSize: '13.5px' }, text: `🎟️ תור אישור אנושי (trader-broker) — ${acc.pendingTickets.length} כרטיסי פקודה ממתינים ל"כן" שלך` }),
              h('div', { class: 'tiny muted', text: `כל פקודה נבדקה ברצף מול 9 שערי trader-risk (${acc.pendingTickets.filter((v) => v.verdict === 'PASS').length} PASS · ${acc.pendingTickets.filter((v) => v.verdict === 'BLOCK').length} BLOCK)` }),
            ),
            h('div', { class: 'row wrap', style: { gap: '6px' } },
              h('button', {
                class: 'btn btn-sm btn-primary',
                style: { background: '#10b981', borderColor: '#059669', fontWeight: '700' },
                onclick: approveAndExecuteTickets,
              }, '✓ אשר ובצע בתיק הנייר ($1,000)'),
              h('button', {
                class: 'btn btn-sm btn-ghost',
                onclick: () => {
                  acc.pendingTickets = [];
                  store.save(true);
                  scheduleRerender(ui);
                },
              }, '✕ בטל תור'),
            ),
          ),
          h('div', { style: { overflowX: 'auto' } },
            h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
              h('thead', {},
                h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.2)', textAlign: 'right', color: '#94a3b8' } },
                  h('th', { style: { padding: '5px' }, text: 'סטטוס Risk' }),
                  h('th', { style: { padding: '5px' }, text: 'פעולה' }),
                  h('th', { style: { padding: '5px' }, text: 'מניה' }),
                  h('th', { style: { padding: '5px' }, text: 'סכום ($)' }),
                  h('th', { style: { padding: '5px' }, text: 'כמות מוערכת' }),
                  h('th', { style: { padding: '5px' }, text: 'טביעת אצבע (FP)' }),
                  h('th', { style: { padding: '5px' }, text: 'פירוט / סיבת חסימה' }),
                ),
              ),
              h('tbody', {},
                ...acc.pendingTickets.map((v) => h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.1)' } },
                  h('td', { style: { padding: '5px' } }, tag(v.verdict, v.verdict === 'PASS' ? 'live' : 'paused')),
                  h('td', { style: { padding: '5px', fontWeight: '700' }, class: v.order.side === 'buy' ? 'green mono' : 'red mono', text: v.order.side.toUpperCase() }),
                  h('td', { style: { padding: '5px', fontWeight: '700' }, class: 'mono', text: v.order.symbol }),
                  h('td', { style: { padding: '5px' }, class: 'mono', text: money(v.order.notional) }),
                  h('td', { style: { padding: '5px' }, class: 'mono', text: v.order.qty ? num(v.order.qty, 4) : '—' }),
                  h('td', { style: { padding: '5px' }, class: 'tiny mono muted', text: v.fingerprint }),
                  h('td', { style: { padding: '5px' }, class: 'tiny ' + (v.verdict === 'PASS' ? 'muted' : 'red'), text: v.verdict === 'PASS' ? (v.order.reason || 'עבר את כל 9 שערי הסיכון') : v.reasons.join(' · ') }),
                )),
              ),
            ),
          ),
        )
      : null,

    // Open Positions in the $1,000 Paper Account
    h('div', { style: { marginBottom: '12px' } },
      h('div', { class: 'row between', style: { marginBottom: '6px' } },
        h('strong', { style: { fontSize: '13px' }, text: `אחזקות פעילות בחשבון ה-$1,000 (${val.positions.length} מניות · שווי ${money(val.holdingsValue)})` }),
        h('span', { class: 'tiny muted', text: `מזומן פנוי: ${money(val.cash)} (כרית יעד ${acc.config.cash_buffer_pct}%)` }),
      ),
      val.positions.length
        ? h('div', { style: { overflowX: 'auto' } },
            h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' } },
              h('thead', {},
                h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.2)', textAlign: 'right', color: '#94a3b8' } },
                  h('th', { style: { padding: '6px' }, text: 'מניה' }),
                  h('th', { style: { padding: '6px' }, text: 'כמות (שברי מניות)' }),
                  h('th', { style: { padding: '6px' }, text: 'עלות ממוצעת' }),
                  h('th', { style: { padding: '6px' }, text: 'מחיר שוק חי' }),
                  h('th', { style: { padding: '6px' }, text: 'שווי ($)' }),
                  h('th', { style: { padding: '6px' }, text: 'רווח/הפסד לא ממומש' }),
                  h('th', { style: { padding: '6px' }, text: 'שכבות מס (Lots)' }),
                  h('th', { style: { padding: '6px' }, text: 'פעולה' }),
                ),
              ),
              h('tbody', {},
                ...val.positions.map((p) => h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.1)' } },
                  h('td', { style: { padding: '7px 6px', fontWeight: '700' }, class: 'mono', text: p.symbol }),
                  h('td', { style: { padding: '7px 6px' }, class: 'mono', text: num(p.shares, 4) }),
                  h('td', { style: { padding: '7px 6px' }, class: 'mono', text: `$${num(p.avgCost, 2)}` }),
                  h('td', { style: { padding: '7px 6px' }, class: 'mono', text: `$${num(p.livePrice, 2)}` }),
                  h('td', { style: { padding: '7px 6px', fontWeight: '600' }, class: 'mono', text: money(p.marketValue) }),
                  h('td', { style: { padding: '7px 6px', fontWeight: '700' }, class: 'mono ' + (p.unrealizedUsd >= 0 ? 'green' : 'red'), text: `${money(p.unrealizedUsd)} (${pct(p.unrealizedPct)})` }),
                  h('td', { style: { padding: '7px 6px' }, class: 'tiny muted mono', text: `${p.lotsCount} (${acc.config.lot_method.toUpperCase()})` }),
                  h('td', { style: { padding: '7px 6px' } },
                    h('button', {
                      class: 'btn btn-sm btn-danger',
                      onclick: () => {
                        const pxNow = Number(getMergedPrices(acc)[p.symbol]) || p.livePrice;
                        confirmCloseTraderSkillPosition(p.symbol, ui, {
                          price: pxNow,
                          shares: p.shares,
                          entryPrice: p.avgCost,
                          onConfirm: () => {
                            const px = getMergedPrices(acc);
                            const res = closeTraderSkillPosition(acc, p.symbol, { ...px, [p.symbol]: pxNow });
                            if (!res.ok) return res;
                            store.state.events = store.state.events || [];
                            store.state.events.unshift({
                              id: `ev_ts_close_${Date.now()}`,
                              at: Date.now(),
                              kind: 'ok',
                              who: '🧪 Trader-Skill ($1,000)',
                              text: `נסגרה פוזיציה ידנית ${p.symbol}: ${num(res.fill.shares, 4)} מניות @ $${num(res.fill.price, 2)} · תמורה ${money(res.fill.notional)}${res.fill.gainUsd != null ? ` · PnL ${money(res.fill.gainUsd)}` : ''}`,
                            });
                            if (store.state.events.length > 240) store.state.events.length = 240;
                            store.save(true);
                            toast(`הפוזיציה ${p.symbol} נסגרה ידנית · תמורה ${money(res.fill.notional)}`, 'ok');
                            return res;
                          },
                        });
                      },
                    }, 'סגור פוזיציה')),
                )),
              ),
            ),
          )
        : h('div', { class: 'notice', style: { fontSize: '12.5px' } },
            'חשבון הנייר של $1,000 טעון במזומן מלא ($1,000.00). לחץ למעלה על "1. 💵 חשב הקצאה ($1,000) + Risk Check" כדי להפעיל את צינור trader-budget → trader-risk → trader-broker!'),
    ),

    // Recent Executed Order Fills
    acc.orderHistory.length
      ? h('div', {},
          h('div', { class: 'tiny muted', style: { fontWeight: '700', marginBottom: '5px' }, text: `יומן ביצועים בחשבון $1,000 (${acc.orderHistory.length} פקודות):` }),
          h('div', { class: 'stack', style: { gap: '4px', maxHeight: '150px', overflowY: 'auto' } },
            ...acc.orderHistory.slice(0, 12).map((o) => h('div', {
              class: 'row between wrap',
              style: { padding: '5px 8px', borderRadius: '5px', background: 'rgba(255,255,255,0.03)', fontSize: '11.5px', borderRight: `3px solid ${o.side === 'buy' ? '#10b981' : '#f59e0b'}` },
            },
              h('span', { class: 'mono', text: `${o.date} · ${o.side.toUpperCase()} ${o.symbol} (${num(o.shares, 4)} @ $${num(o.price, 2)})` }),
              h('span', { class: 'mono', text: `${money(o.notional)} · עמלה $${num(o.fee, 2)}${o.gainUsd != null ? ` · PnL ${money(o.gainUsd)}` : ''}` }),
              h('span', { class: 'tiny muted mono', text: o.fingerprint || '' }),
            )),
          ),
        )
      : null,
  );

  // ============================================================================
  // CARD 2 — REAL-MARKET 3-YEAR EFFECTIVENESS & PROFITABILITY PROOF ($1,000)
  // ============================================================================
  const card2EvalProof = h('div', {
    id: 'ts-eval-proof',
    class: 'card',
    style: {
      marginBottom: '16px',
      borderColor: 'rgba(96, 165, 250, 0.45)',
      background: 'linear-gradient(180deg, rgba(12, 22, 42, 0.94), rgba(10, 14, 24, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '📊 בחינת יעילות ורווחיות על $1,000 בתנאי שוק אמיתיים (3 שנים)' }),
        h('div', { class: 'card-sub', text: 'הרצת הצינור המלא (13F XML חי + XBRL Screener + Budget 10% Buffer + Cap 25% + 5% Drift Rebalance + Wash-Sale + החלקה 8bps + עמלה 5bps + 25% מס ישראל) מול מדד S&P 500.' }),
      ),
      summary ? tag(summary.verdict === 'EFFECTIVE' ? '✅ VERDICT: EFFECTIVE' : '⚠️ VERDICT: ' + summary.verdict, summary.verdict === 'EFFECTIVE' ? 'live' : 'opt') : tag('טוען דוח…', 'opt'),
    ),

    summary
      ? [
          h('div', { class: 'notice', style: { marginBottom: '12px', borderColor: 'rgba(16,185,129,0.45)', background: 'rgba(16,185,129,0.1)', fontWeight: '600' } }, summary.verdictHe),
          h('div', { class: 'grid cols-4', style: { gap: '10px', marginBottom: '12px' } },
            h('div', { class: 'metric' }, h('span', { text: 'ניצחו את SPY (נטו אחרי מס)' }), h('b', { class: 'green mono', style: { fontSize: '18px' }, text: `${summary.beatSpyCount} / ${summary.testedStrategies}` })),
            h('div', { class: 'metric' }, h('span', { text: 'ממוצע תשואה נטו ($1,000)' }), h('b', { class: 'green mono', style: { fontSize: '18px' }, text: pct(summary.avgAfterTaxReturnPct) })),
            h('div', { class: 'metric' }, h('span', { text: 'האסטרטגיה המובילה ($1,000 →)' }), h('b', { class: 'green mono', style: { fontSize: '18px' }, text: money(summary.bestFinalAfterTaxUsd) }), h('div', { class: 'tiny muted', text: summary.bestStrategyName })),
            h('div', { class: 'metric' }, h('span', { text: 'מדד הייחוס S&P 500 ($1,000 →)' }), h('b', { class: 'mono', style: { fontSize: '18px' }, text: money(summary.spyFinalAfterTaxUsd) }), h('div', { class: 'tiny muted', text: `נטו אחרי 25% מס: ${pct(summary.spyAfterTaxReturnPct)}` })),
          ),
        ]
      : null,

    svgHtml
      ? h('div', { style: { marginBottom: '14px', padding: '10px 12px', borderRadius: '10px', background: 'rgba(15,23,42,0.75)', border: '1px solid rgba(148,163,184,0.15)' } },
          h('div', { class: 'row between wrap', style: { marginBottom: '6px' } },
            h('strong', { style: { fontSize: '12.5px' }, text: '📈 עקומת הון אמיתית על $1,000 התחלתי (Yahoo Finance 3Y Adjusted Close + SEC 13F XML)' }),
            h('span', { class: 'tiny muted', text: `${evalData.benchmarkSpy?.from || ''} → ${evalData.benchmarkSpy?.to || ''}` }),
          ),
          (() => { const d = h('div', {}); d.innerHTML = svgHtml; return d; })(),
        )
      : null,

    evalData?.strategies?.length
      ? h('div', { style: { overflowX: 'auto', marginBottom: '14px' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', minWidth: '820px' } },
            h('thead', {},
              h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.22)', textAlign: 'right', color: '#94a3b8', fontSize: '11.5px' } },
                h('th', { style: { padding: '7px 6px' }, text: 'אסטרטגיית trader-skill' }),
                h('th', { style: { padding: '7px 6px' }, text: 'מקור נתונים' }),
                h('th', { style: { padding: '7px 6px' }, text: '$1,000 → סופי נטו (25% מס)' }),
                h('th', { style: { padding: '7px 6px' }, text: 'ברוטו / CAGR' }),
                h('th', { style: { padding: '7px 6px' }, text: 'Sharpe / MaxDD' }),
                h('th', { style: { padding: '7px 6px' }, text: 'אלפא מול SPY' }),
                h('th', { style: { padding: '7px 6px' }, text: 'איזונים / Wash-Sale' }),
                h('th', { style: { padding: '7px 6px' }, text: 'הרצה בתיק $1,000' }),
              ),
            ),
            h('tbody', {},
              ...evalData.strategies.map((s) => h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.12)', background: s.beatsSpy ? 'rgba(16,185,129,0.05)' : 'transparent' } },
                h('td', { style: { padding: '8px 6px', fontWeight: '700' } },
                  h('div', { text: s.heName }),
                  h('div', { class: 'tiny muted mono', text: (s.holdings || []).slice(0, 4).map((x) => `${x.symbol} ${Math.round(x.weight * 100)}%`).join(' · ') }),
                ),
                h('td', { style: { padding: '8px 6px' } },
                  s.edgarUrl
                    ? h('a', { href: s.edgarUrl, target: '_blank', rel: 'noopener noreferrer', class: 'tiny mono', style: { color: '#38bdf8', textDecoration: 'underline' }, text: `${s.sourceType} (${s.filingDate || 'SEC'}) ↗` })
                    : h('span', { class: 'tiny muted', text: s.sourceType }),
                ),
                h('td', { style: { padding: '8px 6px' } },
                  h('div', { class: 'mono green', style: { fontWeight: '700' }, text: `${money(s.finalAfterTaxUsd)} (${pct(s.afterTaxReturnPct)})` }),
                  h('div', { class: 'tiny muted mono', text: `עמלות+החלקה $${num(s.totalFeesUsd + s.totalSlippageUsd, 2)}` }),
                ),
                h('td', { style: { padding: '8px 6px' }, class: 'mono tiny', text: `${pct(s.preTaxReturnPct)} · CAGR ${s.cagrPct}%` }),
                h('td', { style: { padding: '8px 6px' }, class: 'mono tiny', text: `SR ${s.sharpe} · DD -${s.maxDrawdownPct}%` }),
                h('td', { style: { padding: '8px 6px', fontWeight: '700' }, class: 'mono ' + (s.alphaAfterTaxPct >= 0 ? 'green' : 'red'), text: `${s.alphaAfterTaxPct >= 0 ? '+' : ''}${s.alphaAfterTaxPct}%` }),
                h('td', { style: { padding: '8px 6px' }, class: 'mono tiny', text: `${s.rebalanceEvents} איזונים · ${s.washSalesCount} WS` }),
                h('td', { style: { padding: '8px 6px' } },
                  h('button', {
                    class: 'btn btn-sm btn-primary',
                    onclick: () => {
                      selectStrategyTarget(s.id, s.heName, s.cik || null);
                      setTimeout(() => window.altaSwitchToElement?.('ts-paper-1000'), 80);
                    },
                  }, '▶ טען ל-$1,000'),
                ),
              )),
              evalData.benchmarkSpy
                ? h('tr', { style: { background: 'rgba(148,163,184,0.08)', fontWeight: '600' } },
                    h('td', { style: { padding: '8px 6px' }, text: '📏 מדד ייחוס: S&P 500 (SPY Buy & Hold)' }),
                    h('td', { style: { padding: '8px 6px' }, class: 'tiny muted', text: 'Yahoo Finance SPY' }),
                    h('td', { style: { padding: '8px 6px' }, class: 'mono', text: `${money(evalData.benchmarkSpy.finalAfterTaxUsd)} (${pct(evalData.benchmarkSpy.afterTaxReturnPct)})` }),
                    h('td', { style: { padding: '8px 6px' }, class: 'mono tiny', text: `${pct(evalData.benchmarkSpy.preTaxReturnPct)} · CAGR ${evalData.benchmarkSpy.cagrPct}%` }),
                    h('td', { style: { padding: '8px 6px' }, class: 'mono tiny', text: `SR ${evalData.benchmarkSpy.sharpe} · DD -${evalData.benchmarkSpy.maxDrawdownPct}%` }),
                    h('td', { style: { padding: '8px 6px' }, class: 'mono muted', text: '0.00%' }),
                    h('td', { style: { padding: '8px 6px' }, class: 'tiny muted', text: '0 איזונים' }),
                    h('td', { style: { padding: '8px 6px' }, class: 'tiny muted', text: 'Benchmark' }),
                  )
                : null,
            ),
          ),
        )
      : null,

    // Scientific Ablation Study on $1,000
    evalData?.ablationStudy?.rows?.length
      ? h('div', { style: { padding: '10px 12px', borderRadius: '10px', background: 'rgba(255,255,255,0.025)', border: '1px solid rgba(148,163,184,0.16)' } },
          h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: `🔬 מחקר השפעת כללים (Ablation Study על $1,000 — ${evalData.ablationStudy.subject})` }),
          h('div', { style: { overflowX: 'auto' } },
            h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
              h('thead', {},
                h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.2)', textAlign: 'right', color: '#94a3b8' } },
                  h('th', { style: { padding: '5px' }, text: 'תצורת כללים' }),
                  h('th', { style: { padding: '5px' }, text: '$1,000 → סופי נטו' }),
                  h('th', { style: { padding: '5px' }, text: 'תשואה נטו' }),
                  h('th', { style: { padding: '5px' }, text: 'Sharpe' }),
                  h('th', { style: { padding: '5px' }, text: 'Max DD' }),
                  h('th', { style: { padding: '5px' }, text: 'פקודות / עלויות' }),
                  h('th', { style: { padding: '5px' }, text: 'מזומן סופי' }),
                ),
              ),
              h('tbody', {},
                ...evalData.ablationStudy.rows.map((r) => h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.1)' } },
                  h('td', { style: { padding: '6px 5px' }, text: r.label }),
                  h('td', { style: { padding: '6px 5px', fontWeight: '700' }, class: 'mono green', text: money(r.finalAfterTaxUsd) }),
                  h('td', { style: { padding: '6px 5px' }, class: 'mono', text: pct(r.afterTaxReturnPct) }),
                  h('td', { style: { padding: '6px 5px' }, class: 'mono', text: String(r.sharpe) }),
                  h('td', { style: { padding: '6px 5px' }, class: 'mono', text: `-${r.maxDrawdownPct}%` }),
                  h('td', { style: { padding: '6px 5px' }, class: 'mono tiny', text: `${r.ordersExecuted} פקודות ($${r.feesAndSlipUsd})` }),
                  h('td', { style: { padding: '6px 5px' }, class: 'mono tiny', text: money(r.endingCashUsd) }),
                )),
              ),
            ),
          ),
        )
      : null,
  );

  // ============================================================================
  // CARD 3 — 23 VERIFIED 13F FILERS + CONGRESS (PELOSI PTR) + XBRL SCREENER + NEWS
  // ============================================================================
  const card3Intel = h('div', {
    id: 'ts-filers-intel',
    class: 'card',
    style: { marginBottom: '16px', borderColor: 'rgba(167, 139, 250, 0.4)' },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🔍 23 משקיעי 13F-HR (Copycat) + קונגרס (Pelosi PTR) + סורק XBRL + חדשות' }),
        h('div', { class: 'card-sub', text: 'שליפת SEC 13F-HR XML חיה לכל אחד מ־23 המשקיעים ב־filers.json, תוצאות סורק XBRL פונדמנטלי, דיווחי קונגרס חיים וחדשות RSS.' }),
      ),
      tag(`${TRADER_SKILL_FILERS.length} קרנות SEC מאומתות`, 'live'),
    ),

    // 23 Filers Grid
    h('div', { class: 'grid cols-3', style: { gap: '8px', marginBottom: '14px' } },
      ...TRADER_SKILL_FILERS.map((f) => {
        const fetched = live13fFetched[f.cik];
        const busy = live13fBusyCik === f.cik;
        return h('div', {
          style: {
            padding: '8px 10px',
            borderRadius: '8px',
            background: acc.activeFilerCik === f.cik ? 'rgba(16,185,129,0.1)' : 'rgba(255,255,255,0.03)',
            border: `1px solid ${acc.activeFilerCik === f.cik ? 'rgba(16,185,129,0.5)' : 'rgba(148,163,184,0.15)'}`,
          },
        },
          h('div', { class: 'row between', style: { gap: '6px', alignItems: 'center' } },
            h('div', {},
              h('div', { style: { fontWeight: '700', fontSize: '12.5px' }, text: f.heLabel }),
              h('div', { class: 'tiny muted', text: `${f.name} · CIK ${f.cik}` }),
            ),
            h('button', {
              class: 'btn btn-sm',
              disabled: !!live13fBusyCik,
              onclick: () => fetchLive13fForFiler(f),
            }, busy ? 'שולף…' : fetched ? '✓ 13F חי' : 'שלוף 13F'),
          ),
          fetched
            ? h('div', { class: 'tiny mono', style: { marginTop: '5px', color: '#34d399' }, text: `${fetched.filingDate}: ${fetched.holdings.slice(0, 4).map((x) => `${x.symbol} ${Math.round(x.weight * 100)}%`).join(' · ')}` })
            : null,
        );
      }),
    ),

    // Split: XBRL Screener + Congress PTR + News
    h('div', { class: 'grid cols-2', style: { gap: '12px' } },
      // XBRL Screener results
      h('div', { style: { padding: '10px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' } },
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🎯 תוצאות trader-analyst + trader-screener (SEC XBRL)' }),
        h('div', { class: 'tiny muted', style: { marginBottom: '8px' }, text: 'כללים: צמיחת הכנסות ≥10% · שולי תפעול ≥25% · EPS > 0 · P/E ≤ 35' }),
        ...(evalData?.screenerReport?.passed || []).map((p) => h('div', {
          class: 'row between',
          style: { padding: '5px 7px', marginBottom: '4px', borderRadius: '5px', background: 'rgba(16,185,129,0.1)', fontSize: '12px' },
        },
          h('span', { class: 'mono green', style: { fontWeight: '700' }, text: `✓ ${p.symbol} (Score ${p.score})` }),
          h('span', { class: 'tiny mono', text: `Rev +${p.revenue_growth_yoy}% · OM ${p.operating_margin}% · PE ${p.pe}` }),
        )),
        ...(evalData?.screenerReport?.rejected || []).slice(0, 5).map((r) => h('div', {
          class: 'row between',
          style: { padding: '4px 7px', marginBottom: '3px', borderRadius: '5px', background: 'rgba(255,255,255,0.02)', fontSize: '11.5px' },
        },
          h('span', { class: 'mono muted', text: `✕ ${r.symbol}` }),
          h('span', { class: 'tiny muted', text: (r.failedReasons || []).slice(0, 2).join(', ') }),
        )),
      ),

      // Congress PTR + News
      h('div', { class: 'stack', style: { gap: '10px' } },
        h('div', { style: { padding: '10px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' } },
          h('div', { class: 'row between', style: { marginBottom: '6px' } },
            h('strong', { style: { fontSize: '13px' }, text: '🦅 דיווחי קונגרס חיים (trader-pelosi · House PTR)' }),
            h('button', { class: 'btn btn-sm btn-ghost', onclick: () => loadCongressOnce(ui, true) }, congressLoading ? 'טוען…' : '🔄'),
          ),
          congressData?.latest?.length
            ? h('div', { class: 'stack', style: { gap: '4px', maxHeight: '150px', overflowY: 'auto' } },
                ...congressData.latest.slice(0, 8).map((m) => h('div', { class: 'row between', style: { fontSize: '11.5px', padding: '3px 0', borderBottom: '1px solid rgba(148,163,184,0.1)' } },
                  h('span', { style: { fontWeight: m.isPelosi ? '700' : '400', color: m.isPelosi ? '#fbbf24' : '#e2e8f0' }, text: `${m.isPelosi ? '⭐ ' : ''}${m.member} (${m.stateDst})` }),
                  h('a', { href: m.pdfUrl, target: '_blank', rel: 'noopener noreferrer', class: 'tiny mono', style: { color: '#38bdf8' }, text: `${m.filingDate} PDF ↗` }),
                )),
              )
            : h('div', { class: 'tiny muted', text: congressLoading ? 'טוען דיווחי House Clerk PTR…' : (congressData?.note || 'לחץ רענון למשיכת דיווחי קונגרס') }),
        ),
        h('div', { style: { padding: '10px', borderRadius: '8px', background: 'rgba(15,23,42,0.65)', border: '1px solid rgba(148,163,184,0.16)' } },
          h('div', { class: 'row between', style: { marginBottom: '6px' } },
            h('strong', { style: { fontSize: '13px' }, text: '📰 חדשות אחזקות חיות (trader-news)' }),
            h('button', { class: 'btn btn-sm btn-ghost', onclick: () => loadNewsOnce(ui, heldSyms.length ? heldSyms : ['AAPL', 'NVDA', 'MSFT'], true) }, newsLoading ? 'טוען…' : '🔄'),
          ),
          newsItems.length
            ? h('div', { class: 'stack', style: { gap: '4px', maxHeight: '140px', overflowY: 'auto' } },
                ...newsItems.slice(0, 6).map((n) => h('div', { style: { fontSize: '11.5px', padding: '3px 0', borderBottom: '1px solid rgba(148,163,184,0.1)' } },
                  h('span', { class: 'mono', style: { color: '#38bdf8', marginLeft: '6px', fontWeight: '700' }, text: n.symbol }),
                  h('a', { href: n.link || '#', target: '_blank', rel: 'noopener noreferrer', style: { color: '#e2e8f0' }, text: n.title }),
                )),
              )
            : h('div', { class: 'tiny muted', text: newsLoading ? 'טוען חדשות…' : 'אין חדשות זמינות כרגע' }),
        ),
      ),
    ),
  );

  // ============================================================================
  // CARD 4 — RISK FIREWALL CONFIG, TAX LOTS / TLH, ALERTS & ALL 11 SKILLS STATUS
  // ============================================================================
  const numInput = (label, key, min, max, step = 1) => h('div', { class: 'metric' },
    h('span', { text: label }),
    h('input', {
      type: 'number',
      min,
      max,
      step,
      value: String(acc.config[key]),
      style: { width: '100%', marginTop: '4px', padding: '5px 8px', borderRadius: '6px', background: 'rgba(15,23,42,0.9)', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)' },
      onchange: (e) => {
        acc.config[key] = Math.max(min, Math.min(max, Number(e.target.value) || 0));
        store.save(true);
        toast(`עודכן ${label}: ${acc.config[key]}`, 'ok');
        scheduleRerender(ui);
      },
    }),
  );

  const card4RiskTax = h('div', {
    id: 'ts-risk-tax-alerts',
    class: 'card',
    style: { marginBottom: '16px', borderColor: 'rgba(251, 191, 36, 0.35)' },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🛡️ חומת סיכונים (trader-risk), מס (trader-tax) ו־11 המיומנויות' }),
        h('div', { class: 'card-sub', text: 'הגדרות הגנה על חשבון ה-$1,000, מצב קצירת הפסדי מס (TLH), מעקב Wash-Sale ל־30 יום ומפת כל 11 המיומנויות המשולבות.' }),
      ),
      tag('11/11 Skills Active', 'live'),
    ),

    h('div', { class: 'grid cols-5', style: { gap: '8px', marginBottom: '14px' } },
      numInput('כרית מזומן (%)', 'cash_buffer_pct', 0, 50, 1),
      numInput('תקרה למניה (%)', 'max_position_pct', 5, 100, 1),
      numInput('מקסימום הזמנה ($)', 'max_order_usd', 25, 1000, 25),
      numInput('רצועת איזון (%)', 'rebalance_band_pct', 1, 25, 1),
      h('div', { class: 'metric' },
        h('span', { text: 'שיטת שכבות מס / שברי מניות' }),
        h('div', { class: 'row', style: { gap: '6px', marginTop: '6px' } },
          h('button', {
            class: 'btn btn-sm',
            onclick: () => {
              acc.config.lot_method = acc.config.lot_method === 'fifo' ? 'hifo' : 'fifo';
              store.save(true);
              scheduleRerender(ui);
            },
          }, acc.config.lot_method.toUpperCase()),
          h('button', {
            class: 'btn btn-sm',
            onclick: () => {
              acc.config.fractional = !acc.config.fractional;
              store.save(true);
              scheduleRerender(ui);
            },
          }, acc.config.fractional ? 'שברי מניות ✓' : 'מניות שלמות'),
        ),
      ),
    ),

    h('div', { class: 'grid cols-3', style: { gap: '8px' } },
      ...TRADER_SKILL_SKILLS.map((sk) => h('div', {
        style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(148,163,184,0.14)' },
      },
        h('div', { class: 'row between', style: { marginBottom: '3px' } },
          h('strong', { style: { fontSize: '12.5px' }, text: `${sk.icon} ${sk.name}` }),
          tag('פעיל', 'live'),
        ),
        h('div', { class: 'tiny muted', text: sk.desc }),
      )),
    ),
  );

  root.append(pageHead, topKpis, card1PaperAccount, card2EvalProof, card3Intel, card4RiskTax);
}
