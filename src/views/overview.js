import { store } from '../store.js';
import { DISCLAIMER } from '../config.js';
import { h, mount, pct, num, money, section, notice, empty, tag, chart, timeAgo } from '../ui.js';
import { deskCard, feedList } from './shared.js';
import { confirmCloseDesk, confirmCloseBookPosition } from './close_position.js';
import { localAdvice } from '../advisor.js';
import { lastAutoFor, autoActionsEnabled } from '../autopilot_actions.js';
import { marketState, quotes } from '../market.js';
import { tick, runDeskCycle, ensurePaperPortfolio, getPaperPortfolio } from '../firm.js';
import { MAIN_BOOK_ID, GANN_PRO_BOOK_ID, hubSummary, mainEligibility, HUB_DEFAULTS } from '../portfolio_hub.js';
import { getNostroSummary } from '../nostro.js';
import { dbState } from '../db.js';

function computeMainPositionRows(rawBook, liveQuotes = {}) {
  const positions = rawBook?.pf?.positions || {};
  const marks = rawBook?.marks || {};
  const rows = [];
  let invested = 0;
  for (const [key, p] of Object.entries(positions)) {
    const qty = Number(p.quantity) || 0;
    if (!(qty > 0)) continue;
    const symbol = p.symbol || String(key).split('@')[0];
    const entry = Number(p.averageEntryPrice) || 0;
    const dir = (Number(p.dir) || 1) < 0 ? -1 : 1;
    const mark = Number(liveQuotes[symbol]?.price) || Number(marks[symbol]) || entry;
    const notional = Math.abs(qty * mark);
    invested += notional;
    const unrealized = dir * (mark - entry) * qty;
    const unrealizedPct = entry > 0 ? dir * ((mark - entry) / entry) * 100 : 0;
    rows.push({ symbol, dir, qty, entry, mark, notional, unrealized, unrealizedPct, deskId: p.deskId || null });
  }
  return { rows: rows.sort((a, b) => b.notional - a.notional), invested };
}

export function renderOverview(root, ui) {
  const state = store.state;
  const desks = state.desks || [];
  const advice = localAdvice(state);

  // Portfolio Hub: ALWAYS lead with the $50,000 Main Portfolio (main_50k)
  const pf = getPaperPortfolio() || ensurePaperPortfolio();
  const report = pf.getReport(quotes || {});
  const hub = hubSummary(state);
  const mainBook = hub.main;
  const rawMain = state.portfolioHub?.books?.[MAIN_BOOK_ID] || null;
  const gannBook = hub.books.find((b) => b.id === GANN_PRO_BOOK_ID) || null;
  const stratBooks = hub.books
    .filter((b) => b.kind === 'strategy' && b.id !== GANN_PRO_BOOK_ID)
    .sort((a, b) => (b.pnlPct - a.pnlPct) || (b.open - a.open));
  const mirrorBooks = hub.books
    .filter((b) => b.kind === 'mirror')
    .sort((a, b) => (b.pnlPct - a.pnlPct) || (b.open - a.open));

  const initial = mainBook ? mainBook.initial : (report.initialBalance ?? 50000);
  const equity = mainBook ? mainBook.equity : (report.equity ?? initial);
  const netPnl = mainBook ? mainBook.pnl : (report.netPnL ?? 0);
  const netPnlPct = mainBook ? mainBook.pnlPct : (report.returnPct ?? 0);
  const cash = rawMain ? Number(rawMain.pf?.cash ?? initial) : Number(report.cash ?? initial);
  const { rows: openRows, invested } = computeMainPositionRows(rawMain, quotes || {});
  const utilPct = equity > 0 ? Math.min(100, (invested / equity) * 100) : 0;
  const ddFactor = mainBook?.factor ?? 1;
  const mainCfg = { ...HUB_DEFAULTS.main, ...(state.portfolioHub?.cfg?.main || {}) };
  const eligibleLiveDesks = desks.filter((d) => mainEligibility(d, mainCfg).ok);

  // Top active desks only (live first, then dry-run) — never dump 50+ desks onto overview
  const activeDesks = [...desks]
    .filter((d) => d.status === 'live' || d.status === 'dry-run')
    .sort((a, b) => {
      const rank = (d) => (d.status === 'live' ? 2 : 1) * 100 + (d.openTrade ? 20 : 0) + (Number(d.oosMetrics?.returnPct ?? d.bestReturn) || 0);
      return rank(b) - rank(a);
    });
  const topDesks = activeDesks.slice(0, 6);

  // Nostro summary (canonical single source of truth shared across all tabs)
  const nostroSum = getNostroSummary(state);
  const squadBestFirm = nostroSum.squadBestFirm;

  const run = async (fn) => {
    try { await fn(); ui.rerender(); } catch (err) { console.error(err); }
  };

  mount(root,
    // Compact Header
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Alta Capital · מרכז שליטה ותיק ראשי' }),
        h('h1', { text: 'סקירה ותיק ראשי' }),
        h('p', { text: 'מצב התיק הראשי ($50,000), פוזיציות חיות, ביצועי בוט גאן Pro, מוכנות נוסטרו וסטטוס שרת הבסיס 24/7.' }),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-primary', onclick: () => run(() => tick({ reason: 'manual' })) }, '⚡ הרץ מחזור עכשיו'),
        h('button', { class: 'btn', onclick: () => ui.go('portfolio') }, '💼 כל התיקים'),
        h('button', { class: 'btn', onclick: () => ui.go('docs') }, '📖 מדריך חיבור לחשבון אמת'),
      ),
    ),

    marketState.synthetic
      ? notice('נתוני השוק כרגע בהדגמה (' + (marketState.error || 'אין חיבור לבורסה') + '); התוצאות להמחשה בלבד.', 'bad')
      : null,

    // =========================================================================
    // BLOCK 1 (FIRST!): MAIN PORTFOLIO ($50,000 · main_50k) HERO CARD
    // =========================================================================
    h('div', { class: 'card overview-main-hero' },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '10px', marginBottom: '12px' } },
        h('div', {},
          h('div', { class: 'row center wrap', style: { gap: '8px' } },
            h('h2', { style: { margin: 0 }, text: '⭐ התיק הראשי · $50,000 (main_50k)' }),
            tag(openRows.length > 0 ? `${openRows.length} פוזיציות פתוחות` : 'ממתין לאות מאושר', openRows.length > 0 ? 'live' : 'opt'),
            tag(`מדרגת סיכון ×${ddFactor}`, ddFactor >= 1 ? 'live' : ddFactor > 0 ? 'opt' : 'red'),
          ),
          h('div', {
            class: 'card-sub',
            text: `תיק מוסדי מאוחד (${eligibleLiveDesks.length} שולחנות מוכחים זכאים + שרוול חיקוי OKX · סיכון ${(mainCfg.baseRiskPct * 100).toFixed(1)}% לעסקה · תקרת חשיפה לנכס ${Math.round(mainCfg.assetCapPct * 100)}% · עמלות והחלקה אמיתיות)`,
          }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          h('button', { class: 'btn btn-sm btn-primary', onclick: () => ui.go('portfolio') }, 'פתח יומן עסקאות וכל התיקים ←'),
          h('button', { class: 'btn btn-sm', onclick: () => ui.go('bots') }, '🔌 חיבור לברוקר אמיתי'),
        ),
      ),

      // 4 Primary Main Portfolio Metrics
      h('div', { class: 'grid cols-4', style: { gap: '10px', marginBottom: '12px' } },
        h('div', { class: 'metric' },
          h('span', { text: 'שווי התיק הראשי (Equity)' }),
          h('b', { class: 'mono ' + (netPnl >= 0 ? 'green' : 'red'), text: money(equity) }),
          h('div', { class: 'tiny muted', text: `הון התחלתי: ${money(initial)}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'רווח / הפסד נטו' }),
          h('b', { class: 'mono ' + (netPnl >= 0 ? 'green' : 'red'), text: `${netPnl >= 0 ? '+' : ''}${money(netPnl)} (${pct(netPnlPct)})` }),
          h('div', { class: 'tiny muted', text: `Max DD: ${num(mainBook?.maxDdPct || 0, 2)}% · עמלות+החלקה: ${money((mainBook?.fees || 0) + (mainBook?.slip || 0))}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'ניצולת הון / מזומן זמין' }),
          h('b', { class: 'mono', text: `${num(utilPct, 1)}% מושקע` }),
          h('div', { class: 'tiny muted', text: `מושקע: ${money(invested)} · מזומן: ${money(cash)}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'עסקאות סגורות / שיעור הצלחה' }),
          h('b', { class: 'mono', text: `${mainBook?.closed ?? 0} סג׳ · ${openRows.length} פת׳` }),
          h('div', { class: 'tiny muted', text: mainBook?.winRate != null ? `Win Rate: ${num(mainBook.winRate, 1)}%` : `${eligibleLiveDesks.length} מנועים זכאים באוויר` }),
        ),
      ),

      // Equity Sparkline if >= 2 points
      (mainBook?.curve?.length >= 2)
        ? h('div', { style: { marginBottom: '12px' } },
            chart(mainBook.curve, { height: 74, color: netPnl >= 0 ? 'green' : 'red', showZero: false }),
          )
        : null,

      // Open Positions Table for Main Portfolio
      openRows.length > 0
        ? h('div', { class: 'table-wrap', style: { marginBottom: '6px' } },
            h('table', {},
              h('thead', {}, h('tr', {},
                h('th', { text: 'נכס' }),
                h('th', { text: 'כיוון' }),
                h('th', { class: 'num', text: 'שווי פוזיציה' }),
                h('th', { class: 'num', text: 'כניסה' }),
                h('th', { class: 'num', text: 'מחיר חי' }),
                h('th', { class: 'num', text: 'רווח/הפסד צף' }),
                h('th', { text: 'מקור' }),
                h('th', { text: 'פעולה' }),
              )),
              h('tbody', {}, openRows.map((r) => h('tr', {},
                h('td', { class: 'mono', style: { fontWeight: 700 }, text: r.symbol }),
                h('td', {}, tag(r.dir > 0 ? 'LONG' : 'SHORT', r.dir > 0 ? 'live' : 'red')),
                h('td', { class: 'num mono', text: money(r.notional) }),
                h('td', { class: 'num mono', text: num(r.entry, r.entry >= 100 ? 2 : 4) }),
                h('td', { class: 'num mono', text: num(r.mark, r.mark >= 100 ? 2 : 4) }),
                h('td', { class: 'num mono ' + (r.unrealized >= 0 ? 'green' : 'red'), text: `${r.unrealized >= 0 ? '+' : ''}${money(r.unrealized)} (${pct(r.unrealizedPct)})` }),
                h('td', { class: 'tiny muted', text: r.deskId || 'main_50k' }),
                h('td', {}, (() => {
                  const linkedDesk = desks.find((d) => d.openTrade && d.id === r.deskId && d.symbol === r.symbol);
                  return h('button', {
                    class: 'btn btn-sm btn-danger',
                    onclick: () => (linkedDesk
                      ? confirmCloseDesk(linkedDesk.id, ui)
                      : confirmCloseBookPosition(MAIN_BOOK_ID, r.symbol, ui, { label: 'תיק ראשי $50k' })),
                  }, 'סגור פוזיציה');
                })()),
              ))),
            ),
          )
        : h('div', { class: 'tiny muted', style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)' } },
            `אין כרגע פוזיציה פתוחה בתיק הראשי. ${eligibleLiveDesks.length} שולחנות מוכחים (כולל Gann Pro, 4h/1d) + שרוול OKX מנוטרים ברצף ויפתחו פוזיציה מיד באות כניסה מאושר.`,
          ),

      // Compact Portfolio Hub Strip: Gann Pro Book + Strategy Books + OKX Mirror Books
      h('div', { class: 'overview-hub-strip' },
        h('div', { class: 'overview-mini-book', onclick: () => ui.go('gann') },
          h('div', { class: 'row between', style: { marginBottom: '4px' } },
            h('strong', { style: { fontSize: '13px' }, text: '🔯 בוט גאן Pro ($10k)' }),
            tag(gannBook ? `${gannBook.open} פת׳` : 'מוכן', gannBook?.open ? 'live' : 'opt'),
          ),
          h('div', { class: 'mono ' + ((gannBook?.pnl ?? 0) >= 0 ? 'green' : 'red'), style: { fontWeight: 700, fontSize: '15px' }, text: gannBook ? `${money(gannBook.equity)} (${pct(gannBook.pnlPct)})` : '$10,000 (0.0%)' }),
          h('div', { class: 'tiny muted', text: '7 נכסי Walk-Forward · Swing + Sq9 + Cycles + GPL' }),
        ),
        h('div', { class: 'overview-mini-book', onclick: () => ui.go('portfolio') },
          h('div', { class: 'row between', style: { marginBottom: '4px' } },
            h('strong', { style: { fontSize: '13px' }, text: `🤖 תיקי אסטרטגיות (${stratBooks.length})` }),
            tag(`${stratBooks.filter((b) => b.open > 0).length} פעילים`, 'opt'),
          ),
          h('div', { class: 'mono', style: { fontWeight: 700, fontSize: '14px' }, text: stratBooks[0] ? `מוביל: ${stratBooks[0].name.replace(/^🤖\s*/, '').slice(0, 22)} (${pct(stratBooks[0].pnlPct)})` : 'מוכן לשיקוף אסטרטגיות' }),
          h('div', { class: 'tiny muted', text: 'שיקוף עצמאי לכל רובוט ואסטרטגיה באוויר' }),
        ),
        h('div', { class: 'overview-mini-book', onclick: () => ui.go('invo') },
          h('div', { class: 'row between', style: { marginBottom: '4px' } },
            h('strong', { style: { fontSize: '13px' }, text: `👥 חיקוי סוחרים OKX (${mirrorBooks.length})` }),
            tag(`${mirrorBooks.filter((b) => b.open > 0).length} בפוזיציה`, mirrorBooks.some((b) => b.open > 0) ? 'live' : 'opt'),
          ),
          h('div', { class: 'mono', style: { fontWeight: 700, fontSize: '14px' }, text: mirrorBooks[0] ? `מוביל: ${mirrorBooks[0].name.slice(0, 22)} (${pct(mirrorBooks[0].pnlPct)})` : 'מסונכרן מ-OKX Public API' }),
          h('div', { class: 'tiny muted', text: 'תיק מבודד לכל סוחר מוביל ללא מינוף מסוכן' }),
        ),
      ),
    ),

    // =========================================================================
    // BLOCK 2: TOP ACTIVE DESKS (MAX 6) + NOSTRO READINESS & SYSTEM STATUS
    // =========================================================================
    h('div', { class: 'grid cols-3' },
      h('div', { class: 'card', style: { gridColumn: 'span 2' } },
        h('div', { class: 'card-head' },
          h('div', {},
            h('h2', { text: `שולחנות פעילים מובילים (${topDesks.length} מתוך ${desks.length})` }),
            h('div', { class: 'card-sub', text: `מקור: ${marketState.provider || 'Live'} · ${state.stats.cycles || 0} מחזורים · ${num(state.stats.backtests || 0)} בקטסטים` }),
          ),
          h('div', { class: 'row', style: { gap: '6px' } },
            h('button', { class: 'btn btn-ghost btn-sm', onclick: () => ui.go('desks') }, `כל השולחנות (${desks.length}) →`),
            h('button', { class: 'btn btn-ghost btn-sm', onclick: () => ui.go('lab') }, 'מעבדה →'),
          ),
        ),
        topDesks.length
          ? h('div', { class: 'grid cols-2' },
              topDesks.map((desk) => deskCard(desk, {
                state,
                compact: true,
                onRun: (d) => run(() => runDeskCycle(d)),
                onOpen: (d) => { ui.setDesk(d.id); ui.go('lab'); },
                onClose: (d) => confirmCloseDesk(d.id, ui),
              })),
            )
          : empty('אין עדיין שולחנות פעילים — הפעל מחזור מחקר או היכנס לשולחנות המסחר.'),
      ),

      h('div', { class: 'stack' },
        // Nostro Readiness Card
        section('🏆 מוכנות נוסטרו ומשיכות', `${nostroSum.readyBots.length}/${nostroSum.activeBots.length} בוטים עוברים · ${nostroSum.roomActive} בחדר המסחר`,
          h('div', { class: 'grid cols-2', style: { gap: '8px', marginBottom: '10px' } },
            h('div', { class: 'metric' },
              h('span', { text: 'בוטים עוברים / EV+' }),
              h('b', { class: (nostroSum.readyBots.length > 0 ? 'green ' : 'gold ') + 'mono', text: `${nostroSum.readyBots.length} / ${nostroSum.activeBots.length} (${nostroSum.evPositiveBots.length} EV+)` }),
            ),
            h('div', { class: 'metric' },
              h('span', { text: 'נבחרת Alpha Squad' }),
              h('b', { class: (squadBestFirm?.payoutSuccessRatePct >= 50 ? 'green ' : 'mono'), text: squadBestFirm ? `${squadBestFirm.payoutSuccessRatePct}% משיכה` : 'בתהליך בישול' }),
            ),
          ),
          squadBestFirm
            ? h('div', { class: 'tiny muted', style: { marginBottom: '8px' }, text: `${squadBestFirm.firmName}: תוחלת +$${num(squadBestFirm.expectedValuePerAttemptUsd, 0)} למבחן · שריפה ${squadBestFirm.blownRatePct}% · כספת מוגנת: ${money(nostroSum.vaultBalance)}` })
            : h('div', { class: 'tiny muted', style: { marginBottom: '8px' }, text: 'מנוע הנוסטרו מבשל ואומד בוטים מתגלגלים על 4h/1d עם איפוס שלבים ו-DD תוך-נרי.' }),
          h('div', { class: 'row wrap', style: { gap: '6px' } },
            h('button', { class: 'btn btn-sm btn-primary', onclick: () => ui.go('nostro') }, 'פתח מרכז נוסטרו ←'),
            h('button', { class: 'btn btn-sm', onclick: () => ui.go('docs') }, '📖 חיבור חי'),
          ),
        ),

        // Base Server + AI Team Status Card
        section('⚡ שרת בסיס 24/7 וצוות AI', `${state.agents.filter((a) => a.status === 'busy').length} סוכנים פעילים`,
          h('div', { class: 'grid cols-2', style: { gap: '8px', marginBottom: '8px' } },
            h('div', { class: 'metric' },
              h('span', { text: 'תשתית ריצה' }),
              h('b', { class: 'green', style: { fontSize: '13px' }, text: dbState.baseServerConnected ? 'ASUS + ענן 24/7' : 'Cloudflare 24/7' }),
            ),
            h('div', { class: 'metric' },
              h('span', { text: 'עדכון אחרון' }),
              h('b', { class: 'mono', style: { fontSize: '13px' }, text: state.lastTickAt ? timeAgo(state.lastTickAt) : '—' }),
            ),
          ),
          h('div', { class: 'row wrap', style: { gap: '6px' } },
            h('button', { class: 'btn btn-sm', onclick: () => ui.go('agents') }, '🤖 צוות ואוטומציה'),
            h('button', { class: 'btn btn-sm', onclick: () => ui.go('bots') }, '🚦 כשירות וברוקרים'),
          ),
        ),
      ),
    ),

    // =========================================================================
    // BLOCK 3: RECENT ACTIVITY + RECOMMENDED ACTIONS & RISK NOTE
    // =========================================================================
    h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
      section('יומן פעילות אחרון', 'החלטות סוכנים וביצוע עסקאות', feedList(state.events, 10)),
      section('פעולות מומלצות וניהול סיכון', 'סטטוס תפעולי והבהרת אחריות',
        advice.length
          ? h('ul', { class: 'list-clean', style: { marginBottom: '12px' } }, advice.slice(0, 3).map((a) => h('li', {},
              h('span', { class: 'bul', text: '→' }),
              h('div', { class: 'grow' },
                h('div', { style: { fontWeight: 600 }, text: a.title }),
                h('div', { class: 'tiny muted', text: (a.detail || '').slice(0, 120) }),
                autoActionsEnabled() ? h('div', { class: 'tiny', style: { marginTop: '3px', color: '#34d399' }, text: lastAutoFor(a.id) ? ('✅ בוצע אוטומטית · ' + lastAutoFor(a.id).result) : '🤖 מנוטר ע״י האוטופיילוט 24/7' }) : null,
                a.action ? h('button', { class: 'btn-link', style: { marginTop: '3px' }, onclick: () => ui.go(a.action.route) }, a.action.label) : null,
              ),
            )))
          : null,
        notice(DISCLAIMER, 'bad'),
        h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: 'האוטופיילוט רץ 24/7 על שרת הבסיס (ASUS Intel Arc + Ollama) ו-Cloudflare Worker Cron. ברירת המחדל היא מסחר נייר בלבד עד חיבור ידני וחימוש ברוקר/נוסטרו.' }),
      ),
    ),
  );
}
