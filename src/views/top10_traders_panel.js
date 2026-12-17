// Alta Capital — Top 10 World's Most Profitable Traders Mirror Portfolios Panel
// Track 1: 10 World Institutional Legends (SEC EDGAR 13F-HR verified CIKs + real 3Y Yahoo proof + 25% Israel CGT)
//          + Top-10 Consensus Super-Portfolio + interactive per-trader shadow/paper mirror ledger
// Track 2: 10 Live Most Profitable Crypto Lead Traders in real time (OKX public copy-trading API + Copy Brain/Mirror)

import { store } from '../store.js';
import { h, pct, num, money, notice, tag, timeAgo, openModal, closeModal, toast } from '../ui.js';
import {
  TOP10_WORLD_TRADERS,
  buildConsensusLegendProfile,
  ensureTop10MirrorsState,
  activateTraderMirror,
  rebalanceTraderMirror,
  computeLiveMirrorValuation,
  buildTop10EquitySvg,
} from '../top10_traders_portfolios.js';
import { fetchLeaders } from '../traders.js';
import { getInvoState, toggleCopyTrader, isCopied, updateInvoState } from '../invo.js';
import { syncMirrors, closeMirrorPosition } from '../copy_mirror.js';
import { confirmCloseTraderMirrorPosition, openConfirmClose } from './close_position.js';
import { runCopyBrainCycle } from '../copy_brain.js';
import { routeBotToBroker } from '../broker_router.js';

// One-shot module state guards (prevent infinite re-render fetch loops!)
let proofAttempted = false;
let proofLoading = false;
let proofData = null;

let liveRefreshBusy = false;
let livePrices = {};
let liveFilings = {};
let liveFetchedAt = null;

let okxAttempted = false;
let okxLoading = false;
let okxLeaders = [];
let okxError = null;
let okxSyncBusy = false;

function scheduleRerender(ui) {
  setTimeout(() => ui?.rerender?.(), 0);
}

function loadProofOnce(ui) {
  if (proofAttempted || proofLoading) return;
  proofAttempted = true;
  proofLoading = true;
  fetch('./data/research/top10-traders-portfolios.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && Array.isArray(data.traders)) {
        proofData = data;
      }
    })
    .catch(() => {})
    .finally(() => {
      proofLoading = false;
      scheduleRerender(ui);
    });
}

function loadOkxLeadersOnce(ui, force = false) {
  if (okxLoading) return;
  if (!force && okxAttempted) return;
  okxAttempted = true;
  okxLoading = true;
  okxError = null;
  fetchLeaders({ limit: 10, force })
    .then((res) => {
      okxLeaders = Array.isArray(res?.traders) ? res.traders.slice(0, 10) : [];
    })
    .catch((err) => {
      okxError = err?.message || 'לא ניתן להתחבר ל-OKX כרגע';
    })
    .finally(() => {
      okxLoading = false;
      scheduleRerender(ui);
    });
}

async function refreshLiveMarketAndSec(ui, force = true) {
  if (liveRefreshBusy) return;
  liveRefreshBusy = true;
  scheduleRerender(ui);
  const endpoints = [
    `/api/top10-traders?action=all&force=${force ? '1' : '0'}`,
    `http://localhost:8181/api/top10-traders?action=all&force=${force ? '1' : '0'}`,
  ];
  let loaded = false;
  for (const url of endpoints) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 14000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.ok) {
        if (data.prices && Object.keys(data.prices).length) livePrices = { ...livePrices, ...data.prices };
        if (data.filings && Object.keys(data.filings).length) liveFilings = { ...liveFilings, ...data.filings };
        liveFetchedAt = Date.now();
        loaded = true;
        toast(`עודכנו ${data.quotesCount || 0} מחירי שוק חיים ו-${data.filingsCount || 0} דיווחי SEC 13F רשמיים`, 'ok');
        break;
      }
    } catch {
      // try next endpoint
    }
  }
  if (!loaded) {
    toast('לא ניתן היה למשוך עדכון חי כרגע — מוצגים מחירי הסגירה המאומתים האחרונים', 'warn');
  }
  liveRefreshBusy = false;
  scheduleRerender(ui);
}

function getMergedPrices() {
  return { ...(proofData?.latestPrices || {}), ...livePrices };
}

function getAllProfiles() {
  const consensus = proofData?.consensus || buildConsensusLegendProfile();
  const baseTraders = proofData?.traders?.length
    ? proofData.traders
    : TOP10_WORLD_TRADERS;
  return [consensus, ...baseTraders];
}

function openTraderDetailModal(trader, mirror, priceMap, ui) {
  const valuation = mirror ? computeLiveMirrorValuation(mirror, priceMap, 0.25) : null;
  const filing = liveFilings[trader.id] || trader.secFiling || null;
  const bt = trader.backtest || null;

  const body = h('div', {},
    h('div', { class: 'small muted', style: { marginBottom: '10px' } },
      `${trader.fund} · ${trader.style}`),
    h('div', { class: 'notice', style: { marginBottom: '10px', fontSize: '12px' } },
      trader.trackRecordNote || 'מבוסס על דיווחי SEC 13F-HR רשמיים.'),
    filing?.edgarUrl
      ? h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '10px', padding: '8px 10px', borderRadius: '8px', background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.25)' } },
          h('div', { class: 'tiny' },
            `🏛️ SEC EDGAR CIK ${filing.cik} · טופס ${filing.form || '13F-HR'} · הוגש: ${filing.filingDate || '—'} · לתקופה: ${filing.reportDate || '—'}`),
          h('a', {
            href: filing.edgarUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
            class: 'btn btn-sm btn-ghost',
          }, 'פתח דיווח רשמי ב-SEC ↗'),
        )
      : null,
    bt
      ? h('div', { class: 'grid cols-4', style: { gap: '8px', marginBottom: '12px' } },
          h('div', { class: 'metric' }, h('span', { text: 'תשואת 3Y (לפני מס)' }), h('b', { class: bt.preTaxReturnPct >= 0 ? 'green mono' : 'red mono', text: pct(bt.preTaxReturnPct) })),
          h('div', { class: 'metric' }, h('span', { text: 'נטו אחרי 25% מס ישראל' }), h('b', { class: bt.afterTaxReturnPct >= 0 ? 'green mono' : 'red mono', text: pct(bt.afterTaxReturnPct) })),
          h('div', { class: 'metric' }, h('span', { text: 'CAGR / Sharpe' }), h('b', { class: 'mono', text: `${bt.cagrPct}% / ${bt.sharpe}` })),
          h('div', { class: 'metric' }, h('span', { text: 'אלפא מול S&P 500' }), h('b', { class: (bt.alphaVsSpyPct || 0) >= 0 ? 'green mono' : 'red mono', text: bt.alphaVsSpyPct != null ? pct(bt.alphaVsSpyPct) : '—' })),
        )
      : null,
    h('div', { class: 'small', style: { fontWeight: '700', marginBottom: '6px' }, text: `פירוט אחזקות התיק (${(trader.holdings || []).length} מניות/תעודות):` }),
    h('div', { style: { overflowX: 'auto', marginBottom: '12px' } },
      h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
        h('thead', {},
          h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.2)', textAlign: 'right' } },
            h('th', { style: { padding: '6px' }, text: 'טיקר' }),
            h('th', { style: { padding: '6px' }, text: 'חברה / נכס' }),
            h('th', { style: { padding: '6px' }, text: 'משקל יעד' }),
            h('th', { style: { padding: '6px' }, text: 'מחיר שוק' }),
            valuation ? h('th', { style: { padding: '6px' }, text: 'מניות בתיק' }) : null,
            valuation ? h('th', { style: { padding: '6px' }, text: 'שווי / PnL' }) : null,
            valuation ? h('th', { style: { padding: '6px' }, text: 'פעולה' }) : null,
          ),
        ),
        h('tbody', {},
          ...(trader.holdings || []).map((hold) => {
            const px = Number(priceMap[hold.symbol]) || 0;
            const livePos = valuation?.positions?.find((p) => p.symbol === hold.symbol);
            return h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.1)' } },
              h('td', { style: { padding: '6px', fontWeight: '700' }, class: 'mono', text: hold.symbol }),
              h('td', { style: { padding: '6px' }, text: hold.ownersCount ? `${hold.name} (${hold.ownersCount} אגדות)` : hold.name }),
              h('td', { style: { padding: '6px' }, class: 'mono', text: `${(hold.weight * 100).toFixed(1)}%` }),
              h('td', { style: { padding: '6px' }, class: 'mono', text: px > 0 ? `$${num(px, 2)}` : '—' }),
              valuation ? h('td', { style: { padding: '6px' }, class: 'mono', text: livePos ? num(livePos.shares, 3) : '—' }) : null,
              valuation
                ? h('td', { style: { padding: '6px' }, class: 'mono ' + ((livePos?.pnlUsd || 0) >= 0 ? 'green' : 'red'), text: livePos ? `${money(livePos.valueUsd)} (${pct(livePos.pnlPct)})` : '—' })
                : null,
              valuation
                ? h('td', { style: { padding: '6px' } }, livePos
                    ? h('button', {
                        class: 'btn btn-sm btn-danger',
                        onclick: () => confirmCloseTraderMirrorPosition(trader.id, trader.heName, hold.symbol, ui, priceMap),
                      }, 'סגור פוזיציה')
                    : h('span', { class: 'tiny muted', text: '—' }))
                : null,
            );
          }),
        ),
      ),
    ),
    mirror?.history?.length
      ? h('div', { style: { marginBottom: '12px' } },
          h('div', { class: 'tiny muted', style: { fontWeight: '700', marginBottom: '4px' }, text: 'יומן פעולות תיק החיקוי:' }),
          ...mirror.history.slice(0, 5).map((ev) =>
            h('div', { class: 'tiny', style: { padding: '4px 8px', marginBottom: '3px', borderRadius: '4px', background: 'rgba(255,255,255,0.03)' } },
              `${timeAgo(ev.at)} · ${ev.text}`)),
        )
      : null,
    h('div', { class: 'row', style: { gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-ghost', onclick: () => closeModal() }, 'סגור'),
      !mirror
        ? h('button', {
            class: 'btn btn-primary',
            onclick: () => {
              const alloc = store.state.top10Mirrors?.defaultAllocationUsd || 10000;
              activateTraderMirror(store.state, trader, priceMap, alloc);
              store.save(true);
              closeModal();
              toast(`הופעל תיק חיקוי ל-${trader.heName} בסך $${alloc.toLocaleString('en-US')}`, 'ok');
              scheduleRerender(ui);
            },
          }, `▶ הפעל תיק חיקוי (${money(store.state.top10Mirrors?.defaultAllocationUsd || 10000)})`)
        : h('button', {
            class: 'btn btn-primary',
            onclick: () => {
              rebalanceTraderMirror(store.state, trader.id, trader, priceMap);
              store.save(true);
              closeModal();
              toast(`בוצע איזון מחדש לתיק ${trader.heName} לפי משקלי 13F`, 'ok');
              scheduleRerender(ui);
            },
          }, '⟳ אזן מחדש עכשיו'),
    ),
  );

  openModal(`${trader.avatar || '🏆'} ${trader.heName} — ${trader.name}`, body);
}

function openBrokerExportModal(trader, mirror, priceMap, ui) {
  const routing = routeBotToBroker({ id: `mirror_${trader.id}`, kind: 'stocks', symbol: trader.holdings?.[0]?.symbol || 'SPY' }, store.state);
  const alloc = mirror?.allocationUsd || store.state.top10Mirrors?.defaultAllocationUsd || 10000;
  const orders = (trader.holdings || []).map((hold) => {
    const px = Number(priceMap[hold.symbol]) || 0;
    const dollars = Math.round(alloc * hold.weight);
    const qty = px > 0 ? (dollars / px).toFixed(3) : '—';
    return { symbol: hold.symbol, weight: hold.weight, dollars, px, qty };
  });

  const body = h('div', {},
    h('div', { class: 'notice', style: { marginBottom: '10px', fontSize: '12px' } },
      `🛡️ מצב בטוח (Dry-Run): פקודות סל החיקוי מוכנות לשידור לברוקר (${routing?.brokerName || 'IBKR / Alpaca'}) ולא ישלחו כסף אמיתי עד שתפעיל Arming במסך חיבורי הברוקרים.`),
    h('div', { class: 'small', style: { marginBottom: '8px' }, text: `סל פקודות קנייה מתוכנן (${orders.length} פקודות · היקף כולל ${money(alloc)}):` }),
    h('div', { style: { maxHeight: '240px', overflowY: 'auto', marginBottom: '12px' } },
      ...orders.map((o) =>
        h('div', { class: 'row between', style: { padding: '5px 8px', borderBottom: '1px solid rgba(148,163,184,0.12)', fontSize: '12px' } },
          h('span', { class: 'mono', style: { fontWeight: '700' }, text: `BUY ${o.symbol}` }),
          h('span', { class: 'muted', text: `${(o.weight * 100).toFixed(1)}% · ${o.qty} יח׳ @ $${o.px > 0 ? num(o.px, 2) : '—'}` }),
          h('span', { class: 'mono green', text: money(o.dollars) }),
        )),
    ),
    h('div', { class: 'row', style: { gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-ghost', onclick: () => closeModal() }, 'סגור'),
      h('button', {
        class: 'btn btn-sm',
        onclick: () => {
          closeModal();
          ui.go('bots');
        },
      }, '🔌 הגדר ברוקר (IBKR / Alpaca)'),
      h('button', {
        class: 'btn btn-primary',
        onclick: () => {
          store.state.events = store.state.events || [];
          store.state.events.unshift({
            id: `ev_top10_${Date.now()}`,
            at: Date.now(),
            kind: 'ok',
            who: 'תיקי 10 האגדות',
            text: `שודר סל Dry-Run של ${trader.heName} (${orders.length} מניות · ${money(alloc)}) דרך ${routing?.brokerName || 'Broker Router'}`,
          });
          if (store.state.events.length > 240) store.state.events.length = 240;
          store.save(true);
          closeModal();
          toast(`סל Dry-Run של ${trader.heName} נרשם ומוכן לביצוע בברוקר`, 'ok');
          scheduleRerender(ui);
        },
      }, '✓ אשר סל Dry-Run ושמור ביומן'),
    ),
  );

  openModal(`🔌 שיגור סל חיקוי לברוקר — ${trader.heName}`, body);
}

/**
 * Renders the two top-level cards for the Top 10 World's Most Profitable Traders feature:
 *   Card 1: 10 Institutional Wall Street Legends (SEC 13F-HR + 3Y Real Proof + Mirror Portfolios)
 *   Card 2: 10 Live OKX Crypto Lead Traders (Real-time position mirroring into paper portfolio)
 */
export function renderTop10TradersPanel(ui) {
  const state = store.state;
  const mState = ensureTop10MirrorsState(state);
  loadProofOnce(ui);
  loadOkxLeadersOnce(ui, false);

  const priceMap = getMergedPrices();
  const profiles = getAllProfiles();
  const activeMap = mState.active || {};
  const activeIds = Object.keys(activeMap);

  // Aggregate live valuation across all active legend mirror portfolios
  let totalAllocatedUsd = 0;
  let totalMarketValUsd = 0;
  let totalPreTaxPnlUsd = 0;
  let totalEstTaxUsd = 0;
  for (const id of activeIds) {
    const val = computeLiveMirrorValuation(activeMap[id], priceMap, 0.25);
    if (!val) continue;
    totalAllocatedUsd += Number(activeMap[id].allocationUsd) || 0;
    totalMarketValUsd += val.marketValueUsd;
    totalPreTaxPnlUsd += val.preTaxPnlUsd;
    totalEstTaxUsd += val.estIsraelTaxUsd;
  }
  const totalAfterTaxPnlUsd = totalPreTaxPnlUsd - totalEstTaxUsd;
  const totalAfterTaxPct = totalAllocatedUsd > 0 ? (totalAfterTaxPnlUsd / totalAllocatedUsd) * 100 : 0;

  const summary = proofData?.summary || null;
  const svgHtml = proofData ? buildTop10EquitySvg(proofData, { width: 760, height: 225 }) : '';

  const activateAll10 = () => {
    const alloc = Number(mState.defaultAllocationUsd) || 10000;
    const legends = profiles.filter((p) => p.id !== 'top10_consensus');
    let count = 0;
    for (const t of legends) {
      activateTraderMirror(state, t, priceMap, alloc);
      count++;
    }
    store.save(true);
    toast(`הופעלו ${count} תיקי חיקוי עצמאיים לכל 10 הסוחרים הרווחיים בעולם (${money(alloc)} לכל תיק)!`, 'ok');
    scheduleRerender(ui);
  };

  const activateConsensus = () => {
    const alloc = Number(mState.defaultAllocationUsd) || 10000;
    const cons = profiles.find((p) => p.id === 'top10_consensus') || buildConsensusLegendProfile();
    activateTraderMirror(state, cons, priceMap, alloc);
    store.save(true);
    toast(`הופעל תיק העל — קונצנזוס 10 האגדות בסך ${money(alloc)}!`, 'ok');
    scheduleRerender(ui);
  };

  const rebalanceAllActive = () => {
    if (!activeIds.length) {
      toast('אין תיקי חיקוי פעילים לאיזון — הפעל לפחות תיק אחד קודם', 'warn');
      return;
    }
    let done = 0;
    for (const id of activeIds) {
      const profile = profiles.find((p) => p.id === id);
      if (profile) {
        rebalanceTraderMirror(state, id, profile, priceMap);
        done++;
      }
    }
    store.save(true);
    toast(`בוצע איזון מחדש לפי SEC 13F ל-${done} תיקי חיקוי פעילים`, 'ok');
    scheduleRerender(ui);
  };

  // ============================================================================
  // CARD 1 — 10 WORLD INSTITUTIONAL LEGENDS (SEC EDGAR 13F-HR + CONSENSUS)
  // ============================================================================
  const legendsCard = h('div', {
    id: 'top10-world-traders',
    class: 'card',
    style: {
      marginBottom: '16px',
      borderColor: 'rgba(251, 191, 36, 0.45)',
      background: 'linear-gradient(180deg, rgba(24, 20, 10, 0.92), rgba(11, 16, 28, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '10px', alignItems: 'flex-start' } },
      h('div', {},
        h('div', { class: 'eyebrow', style: { color: '#fbbf24' }, text: 'SEC EDGAR 13F-HR · Real 3-Year Yahoo Finance Proof · 25% Israeli CGT' }),
        h('h2', { text: '🏆 תיקי חיקוי — 10 הסוחרים הרווחיים בעולם (10 האגדות + קונצנזוס)' }),
        h('div', { class: 'card-sub', text: 'חיקוי ישיר של 10 מנהלי ההשקעות והסוחרים הרווחיים בהיסטוריה לפי דיווחי SEC 13F-HR רשמיים, כולל תיק קונצנזוס משוקלל, חישוב מס רווחי הון בישראל (25%), ושיגור סלים לברוקר.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(proofData ? `✓ נתוני אמת 3Y (${proofData.methodology?.tickersFetched || 45} מניות)` : 'טוען הוכחה…', proofData ? 'live' : 'opt'),
        tag(liveFetchedAt ? `מחירים חיים · ${timeAgo(liveFetchedAt)}` : 'SEC 13F מאומת', 'opt'),
        tag('🛡️ Paper / Dry-Run', 'dry'),
      ),
    ),

    // Top 4 KPIs
    h('div', { class: 'grid cols-4', style: { gap: '10px', marginBottom: '12px' } },
      h('div', { class: 'metric' },
        h('span', { text: 'תיקי חיקוי פעילים אצלך' }),
        h('b', { class: 'mono ' + (activeIds.length ? 'green' : ''), style: { fontSize: '18px' }, text: `${activeIds.length} / 11` }),
        h('div', { class: 'tiny muted', text: activeIds.length ? `הון מוקצה: ${money(totalAllocatedUsd)}` : 'בחר סוחר או הפעל את כל ה-10' }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'שווי תיקי חיקוי (Live)' }),
        h('b', { class: 'mono', style: { fontSize: '18px' }, text: activeIds.length ? money(totalMarketValUsd) : '$0' }),
        h('div', { class: 'tiny ' + (totalAfterTaxPnlUsd >= 0 ? 'green' : 'red'), text: activeIds.length ? `נטו אחרי 25% מס: ${money(totalAfterTaxPnlUsd)} (${pct(totalAfterTaxPct)})` : 'ממתין להפעלת תיק' }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: '👑 קונצנזוס 10 האגדות (3Y נטו)' }),
        h('b', { class: 'mono green', style: { fontSize: '18px' }, text: summary ? pct(summary.consensusAfterTaxReturnPct) : '—' }),
        h('div', { class: 'tiny muted', text: summary ? `לפני מס: ${pct(summary.consensusPreTaxReturnPct)} · Sharpe ${summary.consensusSharpe}` : 'מחשב…' }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'ניצחו את S&P 500 ב-3 שנים' }),
        h('b', { class: 'mono green', style: { fontSize: '18px' }, text: summary ? `${summary.beatSpyCount} / ${summary.legendsCount}` : '—' }),
        h('div', { class: 'tiny muted', text: summary ? `S&P 500 (SPY): ${pct(summary.spyAfterTaxReturnPct)} נטו אחרי מס` : 'נתוני אמת' }),
      ),
    ),

    // Control & 1-Click Activation Bar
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
        h('label', { class: 'tiny muted', text: 'הקצאה לכל תיק ($):' }),
        h('input', {
          type: 'number',
          min: 500,
          step: 500,
          value: String(mState.defaultAllocationUsd || 10000),
          style: { width: '105px', padding: '5px 8px', borderRadius: '6px', background: 'rgba(15,23,42,0.85)', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)' },
          onchange: (e) => {
            const v = Math.max(500, Number(e.target.value) || 10000);
            mState.defaultAllocationUsd = v;
            store.save(true);
            scheduleRerender(ui);
          },
        }),
        h('button', {
          class: 'btn btn-primary btn-sm',
          style: { background: 'linear-gradient(90deg, #f59e0b, #d97706)', borderColor: '#f59e0b', color: '#090d16', fontWeight: '700' },
          onclick: activateAll10,
        }, `⚡ הפעל חיקוי לכל 10 האגדות (${money(mState.defaultAllocationUsd || 10000)}×10)`),
        h('button', {
          class: 'btn btn-sm',
          style: { borderColor: 'rgba(52,211,153,0.6)', color: '#34d399', fontWeight: '700' },
          onclick: activateConsensus,
        }, '👑 הפעל תיק קונצנזוס'),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        activeIds.length
          ? h('button', { class: 'btn btn-sm', onclick: rebalanceAllActive }, '⟳ אזן את כל התיקים')
          : null,
        h('button', {
          class: 'btn btn-sm',
          disabled: liveRefreshBusy,
          onclick: () => refreshLiveMarketAndSec(ui, true),
        }, liveRefreshBusy ? 'מרענן מחירים ו-SEC…' : '🔄 רענן מחירים חיים + SEC 13F'),
      ),
    ),

    // Real 3Y Equity Comparison SVG Chart
    svgHtml
      ? h('div', {
          style: {
            marginBottom: '14px',
            padding: '10px 12px',
            borderRadius: '10px',
            background: 'rgba(15, 23, 42, 0.72)',
            border: '1px solid rgba(148,163,184,0.14)',
          },
        },
          h('div', { class: 'row between wrap', style: { marginBottom: '6px' } },
            h('strong', { style: { fontSize: '12.5px' }, text: '📈 השוואת עקומת הון אמיתית ל-3 שנים ($10,000 התחלתי, איזון רבעוני, אחרי עמלות 10bps)' }),
            h('span', { class: 'tiny muted', text: `${proofData.benchmarkSpy?.from || ''} → ${proofData.benchmarkSpy?.to || ''} · Yahoo Finance Adjusted Close` }),
          ),
          (() => {
            const box = h('div', {});
            box.innerHTML = svgHtml;
            return box;
          })(),
        )
      : null,

    // Responsive 11-Portfolio Table (Consensus + 10 World Legends)
    h('div', { style: { overflowX: 'auto' } },
      h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', minWidth: '860px' } },
        h('thead', {},
          h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.22)', textAlign: 'right', color: '#94a3b8', fontSize: '11.5px' } },
            h('th', { style: { padding: '8px 6px' }, text: '#' }),
            h('th', { style: { padding: '8px 6px' }, text: 'סוחר / קרן' }),
            h('th', { style: { padding: '8px 6px' }, text: 'אחזקות מובילות (SEC 13F)' }),
            h('th', { style: { padding: '8px 6px' }, text: 'תשואת 3Y (לפני / אחרי 25% מס)' }),
            h('th', { style: { padding: '8px 6px' }, text: 'Sharpe / MaxDD' }),
            h('th', { style: { padding: '8px 6px' }, text: 'אלפא מול SPY' }),
            h('th', { style: { padding: '8px 6px' }, text: 'דיווח SEC 13F' }),
            h('th', { style: { padding: '8px 6px' }, text: 'מצב התיק שלך' }),
            h('th', { style: { padding: '8px 6px' }, text: 'פעולות חיקוי' }),
          ),
        ),
        h('tbody', {},
          ...profiles.map((trader) => {
            const isConsensus = trader.id === 'top10_consensus';
            const bt = trader.backtest || null;
            const filing = liveFilings[trader.id] || trader.secFiling || null;
            const mirror = activeMap[trader.id] || null;
            const liveVal = mirror ? computeLiveMirrorValuation(mirror, priceMap, 0.25) : null;
            const topChips = (trader.holdings || []).slice(0, 4);

            return h('tr', {
              style: {
                borderBottom: '1px solid rgba(148,163,184,0.12)',
                background: isConsensus
                  ? 'rgba(52, 211, 153, 0.08)'
                  : mirror
                    ? 'rgba(56, 189, 248, 0.05)'
                    : 'transparent',
              },
            },
              h('td', { style: { padding: '9px 6px', fontWeight: '700' }, class: 'mono', text: isConsensus ? '👑' : String(trader.rank) }),
              h('td', { style: { padding: '9px 6px' } },
                h('div', { style: { fontWeight: '700', color: isConsensus ? '#34d399' : '#f8fafc' }, text: `${trader.avatar || ''} ${trader.heName}` }),
                h('div', { class: 'tiny muted', text: `${trader.name} · ${trader.fund}` }),
              ),
              h('td', { style: { padding: '9px 6px' } },
                h('div', { class: 'row wrap', style: { gap: '4px' } },
                  ...topChips.map((c) => h('span', {
                    class: 'mono',
                    style: {
                      fontSize: '10.5px',
                      padding: '2px 5px',
                      borderRadius: '4px',
                      background: 'rgba(148,163,184,0.12)',
                      color: '#e2e8f0',
                    },
                    text: `${c.symbol} ${Math.round(c.weight * 100)}%`,
                  })),
                  (trader.holdings || []).length > 4
                    ? h('span', { class: 'tiny muted', text: `+${trader.holdings.length - 4}` })
                    : null,
                ),
              ),
              h('td', { style: { padding: '9px 6px' } },
                bt
                  ? h('div', {},
                      h('div', { class: 'mono ' + (bt.afterTaxReturnPct >= 0 ? 'green' : 'red'), style: { fontWeight: '700' }, text: `${pct(bt.afterTaxReturnPct)} נטו` }),
                      h('div', { class: 'tiny muted mono', text: `${pct(bt.preTaxReturnPct)} ברוטו · CAGR ${bt.cagrPct}%` }),
                    )
                  : h('span', { class: 'tiny muted', text: '—' }),
              ),
              h('td', { style: { padding: '9px 6px' } },
                bt
                  ? h('div', { class: 'mono' },
                      h('div', { style: { fontWeight: '600', color: bt.sharpe >= 1.2 ? '#34d399' : '#e2e8f0' }, text: `SR ${bt.sharpe}` }),
                      h('div', { class: 'tiny muted', text: `DD -${bt.maxDrawdownPct}%` }),
                    )
                  : h('span', { class: 'tiny muted', text: '—' }),
              ),
              h('td', { style: { padding: '9px 6px' } },
                bt && bt.alphaVsSpyPct != null
                  ? h('span', {
                      class: 'mono ' + (bt.alphaVsSpyPct >= 0 ? 'green' : 'red'),
                      style: { fontWeight: '700' },
                      text: (bt.alphaVsSpyPct >= 0 ? '+' : '') + bt.alphaVsSpyPct + '%',
                    })
                  : h('span', { class: 'tiny muted', text: '—' }),
              ),
              h('td', { style: { padding: '9px 6px' } },
                filing?.edgarUrl
                  ? h('a', {
                      href: filing.edgarUrl,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      class: 'tiny mono',
                      style: { color: '#38bdf8', textDecoration: 'underline' },
                      title: `CIK ${filing.cik} · ${filing.entityName || trader.fund}`,
                      text: filing.filingDate ? `${filing.filingDate} ↗` : 'EDGAR ↗',
                    })
                  : h('span', { class: 'tiny muted', text: isConsensus ? 'אגרגציית 10 13F' : '—' }),
              ),
              h('td', { style: { padding: '9px 6px' } },
                liveVal
                  ? h('div', {},
                      h('div', { class: 'mono', style: { fontWeight: '700', color: '#38bdf8' }, text: money(liveVal.marketValueUsd) }),
                      h('div', { class: 'tiny mono ' + (liveVal.afterTaxPnlUsd >= 0 ? 'green' : 'red'), text: `${money(liveVal.afterTaxPnlUsd)} (${pct(liveVal.afterTaxReturnPct)})` }),
                    )
                  : h('span', { class: 'tiny muted', text: 'לא פעיל' }),
              ),
              h('td', { style: { padding: '9px 6px' } },
                h('div', { class: 'row wrap', style: { gap: '4px' } },
                  !mirror
                    ? h('button', {
                        class: 'btn btn-sm btn-primary',
                        onclick: () => {
                          const alloc = Number(mState.defaultAllocationUsd) || 10000;
                          activateTraderMirror(state, trader, priceMap, alloc);
                          store.save(true);
                          toast(`הופעל תיק חיקוי ל-${trader.heName} בסך ${money(alloc)}`, 'ok');
                          scheduleRerender(ui);
                        },
                      }, '▶ הפעל')
                    : [
                        h('button', {
                          class: 'btn btn-sm',
                          title: 'איזון מחדש לפי משקלי 13F עדכניים',
                          onclick: () => {
                            rebalanceTraderMirror(state, trader.id, trader, priceMap);
                            store.save(true);
                            toast(`תיק ${trader.heName} אוזן מחדש`, 'ok');
                            scheduleRerender(ui);
                          },
                        }, '⟳ אזן'),
                        h('button', {
                          class: 'btn btn-sm btn-danger',
                          title: 'הפסק חיקוי לתיק זה',
                          onclick: () => {
                            delete state.top10Mirrors.active[trader.id];
                            state.top10Mirrors.updatedAt = Date.now();
                            store.save(true);
                            toast(`תיק החיקוי של ${trader.heName} נסגר`, 'warn');
                            scheduleRerender(ui);
                          },
                        }, '⏹'),
                      ],
                  h('button', {
                    class: 'btn btn-sm btn-ghost',
                    title: 'פירוט כל האחזקות והביצועים',
                    onclick: () => openTraderDetailModal(trader, mirror, priceMap, ui),
                  }, '🔍'),
                  h('button', {
                    class: 'btn btn-sm btn-ghost',
                    title: 'שגר סל לברוקר (Dry-Run)',
                    onclick: () => openBrokerExportModal(trader, mirror, priceMap, ui),
                  }, '🔌'),
                ),
              ),
            );
          }),
        ),
      ),
    ),

    h('div', { class: 'tiny muted', style: { marginTop: '10px' } },
      'הערה שקופה: חיקוי מוסדי מבוסס על דיווחי SEC 13F-HR רבעוניים (אחזקות מניות ציבוריות בארה״ב עם פער דיווח של עד 45 יום). מס רווחי הון בישראל מחושב לפי 25% ריאלי. ביצועי עבר אינם ערובה לעתיד.'),
  );

  // ============================================================================
  // CARD 2 — 10 LIVE MOST PROFITABLE CRYPTO TRADERS (OKX REAL-TIME MIRROR)
  // ============================================================================
  const invo = getInvoState();
  const activeSubs = invo.activeSubscriptions || [];
  const openMirrors = Object.values(invo.mirrors || {});

  const followAllTop10Okx = async () => {
    if (!okxLeaders.length) {
      toast('רשימת סוחרי OKX עדיין נטענת — נסה שוב בעוד רגע', 'warn');
      return;
    }
    const set = new Set(invo.activeSubscriptions || []);
    for (const t of okxLeaders) {
      if (t.id) set.add(t.id);
    }
    updateInvoState({ mirrorEnabled: true, activeSubscriptions: Array.from(set) });
    okxSyncBusy = true;
    scheduleRerender(ui);
    try {
      const res = await syncMirrors({ reason: 'top10-follow-all' });
      toast(
        res?.ok
          ? `מחובר לכל ${okxLeaders.length} סוחרי הקריפטו המובילים! נסרקו ${res.scanned || 0} פוזיציות חיות (נפתחו ${res.opened || 0})`
          : `נרשמת ל-${okxLeaders.length} סוחרים (${res?.error || 'סנכרון ידני זמין'})`,
        res?.ok ? 'ok' : 'warn',
      );
    } finally {
      okxSyncBusy = false;
      scheduleRerender(ui);
    }
  };

  const runLiveOkxSync = async () => {
    okxSyncBusy = true;
    scheduleRerender(ui);
    try {
      const res = await syncMirrors({ reason: 'manual-top10' });
      toast(res?.ok ? `סונכרנו ${res.scanned || 0} פוזיציות חיות · נפתחו ${res.opened || 0} · נסגרו ${res.closed || 0}` : (res?.error || 'סנכרון נכשל'), res?.ok ? 'ok' : 'bad');
    } finally {
      okxSyncBusy = false;
      scheduleRerender(ui);
    }
  };

  const runBrainTop10 = async () => {
    okxSyncBusy = true;
    scheduleRerender(ui);
    try {
      const res = await runCopyBrainCycle({ force: true });
      toast(res?.ok ? `מוח החיקוי קידם את ${res.promotedCount || 10} הסוחרים הרווחיים ביותר (מתוך ${res.totalScanned || 0})` : (res?.reason || 'שגיאה'), res?.ok ? 'ok' : 'warn');
    } finally {
      okxSyncBusy = false;
      scheduleRerender(ui);
    }
  };

  const cryptoCard = h('div', {
    id: 'top10-live-crypto-traders',
    class: 'card',
    style: {
      marginBottom: '16px',
      borderColor: 'rgba(56, 189, 248, 0.42)',
      background: 'linear-gradient(180deg, rgba(10, 22, 38, 0.94), rgba(10, 14, 24, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '10px', alignItems: 'flex-start' } },
      h('div', {},
        h('div', { class: 'eyebrow', style: { color: '#38bdf8' }, text: 'Live OKX Public Copy-Trading API · Real-Time Position Mirroring' }),
        h('h2', { text: '⚡ 10 סוחרי הקריפטו החיים הרווחיים בעולם בזמן אמת (Live Mirror)' }),
        h('div', { class: 'card-sub', text: 'חיקוי פעולות חי בזמן אמת מבורסת OKX — בכל פעם שאחד מ-10 הסוחרים המובילים פותח או סוגר פוזיציה, אלטה קפיטל משכפלת אותה לתיק הנייר בגודל סיכון מבוקר שלך.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`${activeSubs.length} סוחרים במעקב`, activeSubs.length ? 'live' : 'opt'),
        tag(`${openMirrors.length} פוזיציות מועתקות פתוחות`, openMirrors.length ? 'live' : 'dry'),
        tag(`סיכון לעסקה: $${invo.maxRiskPerTradeUsd || 250}`, 'opt'),
      ),
    ),

    h('div', { class: 'row wrap', style: { gap: '8px', marginBottom: '12px' } },
      h('button', {
        class: 'btn btn-primary btn-sm',
        disabled: okxSyncBusy || !okxLeaders.length,
        onclick: followAllTop10Okx,
      }, okxSyncBusy ? 'מסנכרן פוזיציות חיות…' : '⚡ עקוב וחקה את כל 10 המובילים בתיק הנייר'),
      h('button', {
        class: 'btn btn-sm',
        disabled: okxSyncBusy,
        onclick: runBrainTop10,
      }, '🧠 בחירה אוטומטית (Copy Brain Top 10)'),
      h('button', {
        class: 'btn btn-sm',
        disabled: okxSyncBusy,
        onclick: runLiveOkxSync,
      }, '⟳ סנכרן פוזיציות פתוחות עכשיו'),
      h('button', {
        class: 'btn btn-sm btn-ghost',
        disabled: okxLoading,
        onclick: () => loadOkxLeadersOnce(ui, true),
      }, okxLoading ? 'טוען מ-OKX…' : '🔄 רענן דירוג OKX'),
    ),

    openMirrors.length ? h('div', { class: 'table-wrap', style: { marginBottom: '12px' } },
      h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
        h('thead', {}, h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.22)', textAlign: 'right', color: '#94a3b8' } },
          h('th', { style: { padding: '6px' }, text: 'סוחר' }),
          h('th', { style: { padding: '6px' }, text: 'פוזיציה פתוחה' }),
          h('th', { style: { padding: '6px' }, text: 'כניסה / מחיר נוכחי' }),
          h('th', { style: { padding: '6px' }, text: 'PnL' }),
          h('th', { style: { padding: '6px' }, text: 'פעולה' }),
        )),
        h('tbody', {}, ...openMirrors.map((m) => {
          const px = Number(m.mark) || Number(m.entry) || 0;
          const pnlPct = Number(m.pnlPct) || (m.entry > 0 ? ((m.side === 'short' ? -1 : 1) * (px / m.entry - 1) * 100) : 0);
          return h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.1)' } },
            h('td', { style: { padding: '6px' }, class: 'tiny mono muted', text: String(m.traderCode || '').slice(0, 10) }),
            h('td', { style: { padding: '6px' }, class: 'mono', text: `${m.symbol} ${m.side === 'short' ? 'שורט' : 'לונג'}` }),
            h('td', { style: { padding: '6px' }, class: 'tiny mono muted', text: `$${num(m.entry, 2)} → $${num(px, 2)}` }),
            h('td', { style: { padding: '6px' }, class: 'mono ' + (pnlPct >= 0 ? 'green' : 'red'), text: pct(pnlPct) }),
            h('td', { style: { padding: '6px' } }, h('button', {
              class: 'btn btn-sm btn-danger',
              onclick: () => openConfirmClose({
                title: `סגירת פוזיציה · ${m.symbol}`,
                text: `לסגור ידנית את פוזיציית החיקוי ${m.symbol} (${m.side === 'short' ? 'שורט' : 'לונג'}) במחיר $${num(px, 2)}?`,
                detail: 'הפוזיציה תיסגר בתיק הנייר. הסנכרון הבא מול הסוחר עשוי לפתוח אותה שוב כל עוד הסוחר מחזיק בה.',
                onConfirm: () => {
                  const res = closeMirrorPosition(m.key);
                  if (res.ok) toast(`הפוזיציה ${m.symbol} נסגרה ידנית (${money(res.pnlUsd || 0)})`, 'ok');
                  return res;
                },
                ui,
              }),
            }, 'סגור פוזיציה')),
          );
        })),
      ),
    ) : null,

    okxError
      ? notice(`שגיאה בטעינת OKX Live Leaders: ${okxError}`, 'bad')
      : okxLoading && !okxLeaders.length
        ? h('div', { class: 'small muted', style: { padding: '14px 0' }, text: 'טוען בזמן אמת את 10 סוחרי הקריפטו הרווחיים מ-OKX…' })
        : okxLeaders.length
          ? h('div', { style: { overflowX: 'auto' } },
              h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', minWidth: '720px' } },
                h('thead', {},
                  h('tr', { style: { borderBottom: '1px solid rgba(148,163,184,0.22)', textAlign: 'right', color: '#94a3b8', fontSize: '11.5px' } },
                    h('th', { style: { padding: '7px 6px' }, text: '#' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'סוחר (OKX Live)' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'ROI חי' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'רווח מצטבר ($)' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'אחוז פגיעה' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'עוקבים / AUM' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'ימי ותק' }),
                    h('th', { style: { padding: '7px 6px' }, text: 'חיקוי חי' }),
                  ),
                ),
                h('tbody', {},
                  ...okxLeaders.map((t, idx) => {
                    const copied = isCopied(t.id);
                    return h('tr', {
                      style: {
                        borderBottom: '1px solid rgba(148,163,184,0.12)',
                        background: copied ? 'rgba(52,211,153,0.06)' : 'transparent',
                      },
                    },
                      h('td', { style: { padding: '8px 6px' }, class: 'mono', text: String(idx + 1) }),
                      h('td', { style: { padding: '8px 6px' } },
                        h('div', { style: { fontWeight: '700' }, text: t.name || t.id }),
                        h('div', { class: 'tiny muted mono', text: t.id }),
                      ),
                      h('td', { style: { padding: '8px 6px' }, class: 'mono ' + ((t.roiPct || 0) >= 0 ? 'green' : 'red'), text: pct(t.roiPct || 0) }),
                      h('td', { style: { padding: '8px 6px' }, class: 'mono ' + ((t.pnlUsd || 0) >= 0 ? 'green' : 'red'), text: money(t.pnlUsd || 0) }),
                      h('td', { style: { padding: '8px 6px' }, class: 'mono', text: `${num(t.winRatePct || 0, 1)}%` }),
                      h('td', { style: { padding: '8px 6px' }, class: 'tiny mono', text: `${num(t.copiers || 0, 0)} · ${money(t.aumUsd || 0)}` }),
                      h('td', { style: { padding: '8px 6px' }, class: 'mono', text: `${num(t.leadDays || 0, 0)}d` }),
                      h('td', { style: { padding: '8px 6px' } },
                        h('button', {
                          class: 'btn btn-sm ' + (copied ? 'btn-danger' : 'btn-primary'),
                          onclick: () => {
                            const nowOn = toggleCopyTrader(t.id);
                            toast(nowOn ? `הופעל חיקוי חי ל-${t.name}` : `הופסק חיקוי ל-${t.name}`, nowOn ? 'ok' : 'warn');
                            scheduleRerender(ui);
                          },
                        }, copied ? '✓ מועתק (הסר)' : '▶ חקה חי'),
                      ),
                    );
                  }),
                ),
              ),
            )
          : h('div', { class: 'small muted', text: 'לחץ על "רענן דירוג OKX" לטעינת 10 הסוחרים המובילים בזמן אמת.' }),
  );

  return [legendsCard, cryptoCard];
}
