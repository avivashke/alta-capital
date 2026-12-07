import { store } from '../store.js';
import { DISCLAIMER } from '../config.js';
import { h, mount, kpi, pct, num, money, section, notice, empty, tag, timeAgo } from '../ui.js';
import { deskCard, feedList, agentCard } from './shared.js';
import { localAdvice } from '../advisor.js';
import { lastAutoFor, autoActionsEnabled } from '../autopilot_actions.js';
import { marketState } from '../market.js';
import { tick, runDeskCycle, ensurePaperPortfolio, getPaperPortfolio } from '../firm.js';
import { quotes } from '../market.js';
import { hubSummary } from '../portfolio_hub.js';

export function renderOverview(root, ui) {
  const state = store.state;
  const s = state.settings;
  const desks = state.desks;
  const versioned = desks.filter((d) => d.version);
  const weightSum = versioned.reduce((sum, d) => sum + (d.weight || 0.2), 0) || 1;
  const weighted = versioned.length
    ? versioned.reduce((sum, d) => sum + (d.bestReturn || 0) * (d.weight || 0.2), 0) / weightSum
    : null;
  const live = desks.filter((d) => d.status === 'live');
  const advice = localAdvice(state);
  const bestDesk = [...desks].sort((a, b) => (b.bestReturn ?? -99) - (a.bestReturn ?? -99))[0];

  // Paper portfolio: prefer the new $50k disciplined main book when present; fallback to archive $100k
  const pf = getPaperPortfolio() || ensurePaperPortfolio();
  const report = pf.getReport(quotes || {});
  const hub = hubSummary(state);
  const mainBook = hub.main;
  const stratCount = hub.books.filter((b) => b.kind === 'strategy').length;
  const mirrorCount = hub.books.filter((b) => b.kind === 'mirror').length;
  const initial = mainBook ? mainBook.initial : (report.initialBalance ?? 100000);
  const equity = mainBook ? mainBook.equity : (report.equity ?? initial);
  const equityChangePct = ((equity / initial) - 1) * 100;
  const netPnlDisplay = mainBook ? mainBook.pnl : (report.netPnL ?? 0);
  const returnPctDisplay = mainBook ? mainBook.pnlPct : (report.returnPct ?? 0);

  const run = async (fn) => {
    try { await fn(); ui.rerender(); } catch (err) { console.error(err); }
  };

  mount(root,
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'חדר מסחר · פעילות צוות' }),
        h('h1', { text: 'סקירת חדר המסחר' }),
        h('p', { text: 'סיכום פעילות הסוכנים, תיק הנייר המשותף והמדדים המרכזיים. הנתונים משקפים מסחר על נייר (אחרי עמלות ומס) לפי פעילות הצוות.' }),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-primary', onclick: () => ui.go('proven') }, '✅ בוטים מוכחים לחיבור חי'),
        h('button', { class: 'btn', onclick: () => run(() => tick({ reason: 'manual' })) }, 'הרץ מחזור עכשיו'),
        h('button', { class: 'btn', onclick: () => ui.go('lab') }, 'למעבדה'),
      ),
    ),

  marketState.synthetic
      ? notice('נתוני השוק כרגע בהדגמה (' + (marketState.error || 'אין חיבור לבורסה') + '); התוצאות להמחשה בלבד.', 'bad')
      : null,

    (() => {
      const nostroBots = state.nostro?.bots || [];
      const passedNostroBot = nostroBots.find((b) => (b.readyFirms || []).length > 0 && !b.isSynthetic);
      if (!passedNostroBot) return null;
      return h('div', {
        class: 'card',
        style: {
          marginBottom: '14px',
          cursor: 'pointer',
          border: '1.5px solid rgba(16, 185, 129, 0.7)',
          background: 'linear-gradient(90deg, rgba(16, 185, 129, 0.18), rgba(6, 78, 59, 0.35))',
          padding: '12px 16px',
        },
        onclick: () => ui.go('nostro'),
      },
        h('div', { class: 'row between wrap', style: { gap: '8px' } },
          h('div', { class: 'row center', style: { gap: '8px' } },
            h('span', { style: { fontSize: '20px' }, text: '🏆' }),
            h('div', {},
              h('strong', { style: { color: '#34d399', fontSize: '14.5px' }, text: `אות נוסטרו VIP: הבוט ${passedNostroBot.name} עבר את כל מבחני הנוסטרו על נתוני אמת!` }),
              h('div', { class: 'tiny muted', text: `מוכן ל-${passedNostroBot.readyFirms.join(', ')} · תשואה: +${passedNostroBot.totalReturnPct}% · עומד בכל 8 כללי הנוסטרו וזכאי למשיכת רווחים` }),
            ),
          ),
          h('button', { class: 'btn btn-sm btn-primary', style: { background: '#10b981', borderColor: '#059669', fontWeight: '700' } }, 'צפה בתוצאות ובצע משיכה ←'),
        ),
      );
    })(),

    h('div', {
      class: 'card',
      style: {
        marginBottom: '14px',
        cursor: 'pointer',
        border: '1px solid rgba(167, 139, 250, 0.45)',
        background: 'linear-gradient(90deg, rgba(88, 28, 135, 0.22), rgba(15, 23, 42, 0.85))',
        padding: '10px 14px',
      },
      onclick: () => ui.go('bots'),
    },
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', {},
          h('strong', { style: { color: '#c4b5fd', fontSize: '13.8px' }, text: '🚦 מרכז כשירות לחיבור אמיתי + 🧠 המוח הפנימי (מסחר רגיל ונוסטרו)' }),
          h('div', { class: 'tiny muted', text: `צפה אילו בוטים עברו הוכחת מציאות קשיחה (Next-Bar Open, פערי סטופ, מימון לילה, עומס ×2 ו-Monte Carlo), חבר לברוקר/נוסטרו ובדוק את מסקנות המוח (${(state.aiLessons || []).length} לקחים שמורים).` }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          h('button', {
            class: 'btn btn-sm',
            style: { borderColor: 'rgba(52,211,153,0.55)', color: '#34d399' },
            onclick: (e) => {
              e.stopPropagation();
              ui.go('bots');
              setTimeout(() => window.altaSwitchToElement?.('polymarket-5m-niulai4'), 90);
            },
          }, '⚡ פולימרקט 5m (NIULAI4)'),
          h('button', {
            class: 'btn btn-sm',
            style: { borderColor: 'rgba(96,165,250,0.55)', color: '#60a5fa' },
            onclick: (e) => {
              e.stopPropagation();
              ui.go('bots');
              setTimeout(() => window.altaSwitchToElement?.('atsa-quant-swarm'), 90);
            },
          }, '🧬 צוות קוואנט AI (ATSA)'),
          h('button', {
            class: 'btn btn-sm',
            style: { borderColor: 'rgba(251,191,36,0.55)', color: '#fbbf24' },
            onclick: (e) => {
              e.stopPropagation();
              ui.go('bots');
              setTimeout(() => window.altaSwitchToElement?.('launch-desk-6seat'), 90);
            },
          }, '🛡️ דסק השקות + Intel Arc GPU'),
          h('button', {
            class: 'btn btn-sm',
            style: { borderColor: 'rgba(245,158,11,0.75)', color: '#fcd34d', background: 'rgba(245,158,11,0.14)', fontWeight: '700' },
            onclick: (e) => {
              e.stopPropagation();
              ui.go('portfolio');
              setTimeout(() => window.altaSwitchToElement?.('top10-world-traders'), 90);
            },
          }, '🏆 חיקוי 10 הסוחרים הרווחיים'),
          h('button', {
            class: 'btn btn-sm',
            style: { borderColor: 'rgba(16,185,129,0.7)', color: '#34d399', background: 'rgba(16,185,129,0.12)', fontWeight: '700' },
            onclick: (e) => {
              e.stopPropagation();
              ui.go('trader-skill');
            },
          }, '🧪 Trader-Skill ($1,000)'),
          h('button', { class: 'btn btn-sm btn-primary' }, 'פתח לוח כשירות וחיבורים ←'),
        ),
      ),
    ),

    h('div', { class: 'grid cols-4', style: { marginBottom: '14px' } },
      kpi(mainBook ? 'תיק ראשי חדש ($50k)' : 'הון מנוהל (נייר)', money(equity), equityChangePct, mainBook?.curve?.length > 1 ? mainBook.curve : null, equityChangePct >= 0 ? 'green' : 'red'),
      kpi('תיקים נפרדים באוויר', `${stratCount} אסטרטגיות · ${mirrorCount} חיקוי`, null, null),
      kpi('רווח/הפסד נטו (תיק ראשי)', money(netPnlDisplay), returnPctDisplay, null, netPnlDisplay >= 0 ? 'green' : 'red'),
      kpi('עסקאות / פתוחות (ראשי)', mainBook ? `${mainBook.closed} סג׳ · ${mainBook.open} פת׳` : num(report.tradeCount || 0), null, null),
    ),

    h('div', { class: 'grid cols-3' },
      h('div', { class: 'card', style: { gridColumn: 'span 2' } },
        h('div', { class: 'card-head' },
          h('div', {},
            h('h2', { text: 'לוח השולחנות' }),
            h('div', { class: 'card-sub', text: 'מקור: ' + marketState.provider + ' · ' + (state.stats.cycles || 0) + ' מחזורים · ' + num(state.stats.backtests || 0) + ' בקטסטים' }),
          ),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => ui.go('desks') }, 'כל השולחנות →'),
        ),
        h('div', { class: 'grid cols-2' },
          desks.map((desk) => deskCard(desk, {
            compact: true,
            onRun: (d) => run(() => runDeskCycle(d)),
            onOpen: (d) => { ui.setDesk(d.id); ui.go('lab'); },
          })),
        ),
      ),

      h('div', { class: 'stack' },
        section('פעולות מומלצות', 'המלצות לפי מצב המערכת',
          h('ul', { class: 'list-clean' }, advice.slice(0, 3).map((a) => h('li', {},
            h('span', { class: 'bul', text: '→' }),
            h('div', { class: 'grow' },
              h('div', { style: { fontWeight: 600 }, text: a.title }),
              h('div', { class: 'tiny muted', text: (a.detail || '').slice(0, 130) }),
              autoActionsEnabled() ? h('div', { class: 'tiny', style: { marginTop: '4px', color: '#34d399' }, text: lastAutoFor(a.id) ? ('✅ בוצע אוטומטית · ' + lastAutoFor(a.id).result) : '🤖 מטופל אוטומטית על ידי האוטופיילוט' }) : null,
              a.action ? h('button', { class: 'btn-link', style: { marginTop: '4px' }, onclick: () => ui.go(a.action.route) }, a.action.label) : null,
            ),
          ))),
        ),
        section('מצב הצוות', (state.agents.filter((a) => a.status === 'busy').length) + ' סוכנים פעילים',
          h('div', { class: 'stack', style: { gap: '8px' } }, state.agents.slice(0, 6).map(agentCard)),
          h('button', { class: 'btn btn-ghost btn-sm', style: { marginTop: '10px' }, onclick: () => ui.go('agents') }, 'לכל הצוות →'),
        ),
      ),
    ),

    h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
      section('יומן פעילות', 'אירועים והחלטות אחרונות', feedList(state.events, 14)),
      section('סיכום תיק נייר', 'שיקוף פעילות המסחר של הצוות',
        h('div', { class: 'grid cols-2', style: { gap: '10px' } },
          h('div', { class: 'metric' }, h('span', { text: 'הון התחלתי' }), h('b', { text: money(initial) })),
          h('div', { class: 'metric' }, h('span', { text: 'שווי נוכחי' }), h('b', { text: money(equity) })),
          h('div', { class: 'metric' }, h('span', { text: 'מזומן' }), h('b', { text: money(mainBook ? (state.portfolioHub?.books?.main_50k?.pf?.cash ?? mainBook.initial) : (report.cash ?? 0)) })),
          h('div', { class: 'metric' }, h('span', { text: 'עמלות + החלקה' }), h('b', { text: money(mainBook ? ((mainBook.fees || 0) + (mainBook.slip || 0)) : ((report.totalFees || 0) + (report.totalTax || 0))) })),
        ),
        h('div', { class: 'row', style: { marginTop: '10px', gap: '6px' } },
          h('button', { class: 'btn btn-sm', onclick: () => ui.go('portfolio') }, 'לתיק ולוג עסקאות'),
          h('button', { class: 'btn btn-sm btn-ghost', onclick: () => ui.go('agents') }, 'צוות ומעבדות'),
        ),
        h('div', { class: 'small muted', style: { marginTop: '8px' } }, 'לתיעוד ברור של רווח/הפסד ויתרה אחרי כל עסקה — ראו "תיק המסחר".'),
      ),
    ),

    h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
      section('השולחן המוביל', bestDesk ? bestDesk.label : '—',
        bestDesk ? h('div', {},
          h('div', { class: 'row', style: { gap: '8px', marginBottom: '8px' } },
            tag(bestDesk.version || 'טרם פורסמה גרסה'),
            tag(bestDesk.strategyId || '—'),
          ),
          h('div', { class: 'grid cols-3' },
            h('div', { class: 'metric' }, h('span', { text: 'OOS' }), h('b', { class: 'green', text: bestDesk.bestReturn == null ? '—' : pct(bestDesk.bestReturn) })),
            h('div', { class: 'metric' }, h('span', { text: 'עסקאות' }), h('b', { text: bestDesk.metrics?.trades ?? '—' })),
            h('div', { class: 'metric' }, h('span', { text: 'Profit Factor' }), h('b', { text: bestDesk.metrics?.profitFactor ?? '—' })),
          ),
          h('div', { class: 'small muted', style: { marginTop: '10px' }, text: bestDesk.mandate || '' }),
        ) : empty('אין עדיין גרסאות'),
      ),
      section('הגבלות וסיכונים', 'חשוב לפני שמחברים הון אמיתי',
        notice(DISCLAIMER, 'bad'),
        h('ul', { class: 'list-clean', style: { marginTop: '10px' } },
          h('li', {}, h('span', { class: 'bul', text: '•' }), h('span', { class: 'grow', text: 'הסוכנים רצים בדפדפן — כשהטאב סגור הם לא עובדים. בפתיחה מתבצע סנכרון/המשך לפי המצב השמור.' })),
          h('li', {}, h('span', { class: 'bul', text: '•' }), h('span', { class: 'grow', text: 'אין שליחת פקודות לכסף אמת (למעט אם הוגדר בנפרד). ברירת המחדל: הרצה על נייר.' })),
        ),
      ),
    ),
  );
}
