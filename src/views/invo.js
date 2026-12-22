// Copy-trading rooms (#/invo) — real lead traders, live positions, working mirroring.
//
// Data: OKX public copy-trading API through /api/traders (keyless). Every metric on
// this screen is read from the exchange; nothing is fabricated. Copying opens and
// closes paper positions in the shared paper portfolio via src/copy_mirror.js.

import { h, mount, tag, num, money, pct, chart, notice, toast } from '../ui.js';
import { getInvoState, updateInvoState, toggleCopyTrader } from '../invo.js';
import { fetchLeaders, fetchPositions, fetchHistory } from '../traders.js';
import { syncMirrors, startMirrorLoop } from '../copy_mirror.js';
import { getPaperPortfolio } from '../firm.js';
import { ensureCopyBrain, runCopyBrainCycle, startCopyBrainLoop } from '../copy_brain.js';
import { store } from '../store.js';
import { getBook, hubSummary, syncMirrorBooks } from '../portfolio_hub.js';
import { confirmCloseBookPosition } from './close_position.js';

const LEADS_TTL_MS = 60_000;

const viewState = {
  status: 'idle',
  traders: [],
  error: null,
  at: null,
  expanded: new Set(),
  positions: new Map(),
  profiles: new Map(),
  syncing: false,
  syncedAt: null,
  copyRunning: false,
  copyBrain: { status: 'idle', data: null, error: null, at: null },
};

const COPY_BRAIN_TTL_MS = 60_000;

async function copyBrainRequest(method = 'GET', body = null) {
  let lastErr = null;
  for (const base of ['/api/copy-brain', 'http://localhost:8181/api/copy-brain']) {
    try {
      const res = await fetch(base, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.ok && !data?.stats) throw new Error(data?.error || 'שגיאה בטעינת מוח החיקוי');
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('אין חיבור למוח החיקוי');
}

function ensureCopyBrainReport(ui, { force = false } = {}) {
  const c = viewState.copyBrain;
  if (c.status === 'loading' || viewState.copyRunning) return;
  if (!force && c.data && c.at && Date.now() - c.at < COPY_BRAIN_TTL_MS) return;
  viewState.copyBrain = { ...c, status: 'loading', error: null };
  copyBrainRequest('GET')
    .then((data) => { viewState.copyBrain = { status: 'ready', data, error: null, at: Date.now() }; })
    .catch((err) => { viewState.copyBrain = { status: 'error', data: viewState.copyBrain.data, error: err.message, at: viewState.copyBrain.at }; })
    .finally(() => ui.rerender());
}

const COPY_STAGE_LABEL = {
  live_testing: '🚀 בבדיקה חיה',
  proven: '✅ מוכח חי',
  backtested: '🧪 עבר בקטסט (דמיון חלקי)',
  researching: '🔬 במחקר',
  collecting: '📥 אוסף נתונים',
  rejected: '❌ נדחה',
};
const COPY_STAGE_TONE = {
  live_testing: 'live',
  proven: 'live',
  backtested: 'opt',
  researching: 'paused',
  collecting: 'paused',
  rejected: 'paused',
};

function fmtHoldMinutes(m) {
  const v = Number(m) || 0;
  if (v >= 1440) return `${(v / 1440).toFixed(1)} ימים`;
  if (v >= 60) return `${(v / 60).toFixed(1)} שע׳`;
  return `${Math.round(v)} דק׳`;
}

function copyStyleGroup(cbData, key) {
  const style = cbData?.styles?.[key] || { count: 0 };
  const list = cbData?.groups?.[key] || [];
  return h('div', { style: { marginTop: '10px' } },
    h('div', { class: 'row wrap', style: { gap: '8px', alignItems: 'center' } },
      h('strong', { text: style.label || key }),
      tag(`${style.count} סוחרים`, 'opt'),
      h('span', { class: 'tiny muted', text: style.note || '' }),
    ),
    list.length
      ? h('div', { class: 'table-wrap', style: { marginTop: '6px' } },
          h('table', { class: 'table' },
            h('thead', {},
              h('tr', {},
                ['סוחר', 'עסקאות במאגר', 'Win-rate', 'רווח ממוצע', 'PF', 'חציון החזקה', 'דפוסים מוכחים', 'בוט חיקוי'].map((t) => h('th', { text: t })),
              ),
            ),
            h('tbody', {},
              list.map((t) => {
                const b = t.bot;
                return h('tr', {},
                  h('td', { class: 'mono small', text: t.name || t.code }),
                  h('td', { class: 'mono', text: `${t.tradesAnalyzed}` }),
                  h('td', { class: 'mono', text: `${num(t.histWinRate, 1)}%` }),
                  h('td', { class: (t.histAvgPnlPct >= 0 ? 'green' : 'red') + ' mono', text: pct(t.histAvgPnlPct) }),
                  h('td', { class: 'mono', text: `${num(t.histProfitFactor, 2)}` }),
                  h('td', { class: 'mono small', text: fmtHoldMinutes(t.histMedianHoldMinutes) }),
                  h('td', { class: 'mono', text: `${t.provenPatternsCount}` }),
                  h('td', {},
                    b
                      ? h('div', {},
                          tag(COPY_STAGE_LABEL[b.stage] || b.stage, COPY_STAGE_TONE[b.stage] || 'paused'),
                          h('div', { class: 'tiny muted', text: b.rules?.text ? `${b.rules.text} · כיסוי ${num(b.coverage, 0)}%` : (b.note || '') }),
                        )
                      : h('span', { class: 'tiny muted', text: '—' }),
                  ),
                );
              }),
            ),
          ),
        )
      : h('div', { class: 'small muted', style: { marginTop: '4px' }, text: 'טרם נטענו סוחרים מהקבוצה הזו.' }),
  );
}

function ensureLeaders(ui, { force = false } = {}) {
  const stale = !viewState.at || Date.now() - viewState.at > LEADS_TTL_MS;
  if (viewState.status === 'loading' || (!force && !stale)) return;
  viewState.status = 'loading';
  viewState.error = null;
  fetchLeaders({ force })
    .then((data) => {
      viewState.traders = data.traders || [];
      viewState.at = Date.now();
      viewState.status = 'ready';
    })
    .catch((err) => {
      viewState.status = 'error';
      viewState.error = err.message || String(err);
    })
    .finally(() => ui.rerender());
}

function loadPositions(code, ui) {
  const entry = viewState.positions.get(code);
  if (entry?.status === 'loading') return;
  if (entry?.at && Date.now() - entry.at < 20_000) return;
  viewState.positions.set(code, { status: 'loading', data: entry?.data || [], at: entry?.at || null });
  fetchPositions(code, { force: true })
    .then((data) => viewState.positions.set(code, { status: 'ready', data: data.positions || [], at: Date.now() }))
    .catch((err) => viewState.positions.set(code, { status: 'error', error: err.message, data: entry?.data || [], at: null }))
    .finally(() => ui.rerender());
}

function loadProfile(code, ui) {
  const entry = viewState.profiles.get(code);
  if (entry?.status === 'loading') return;
  if (entry?.at && Date.now() - entry.at < 120_000) return;
  viewState.profiles.set(code, { status: 'loading', data: entry?.data || null, at: entry?.at || null });
  fetchHistory(code, { force: true })
    .then((data) => viewState.profiles.set(code, { status: 'ready', data, at: Date.now() }))
    .catch((err) => viewState.profiles.set(code, { status: 'error', error: err.message, data: entry?.data || null, at: null }))
    .finally(() => ui.rerender());
}

function toggleSection(code, kind, ui) {
  if (viewState.expanded.has(`${kind}:${code}`)) viewState.expanded.delete(`${kind}:${code}`);
  else {
    viewState.expanded.add(`${kind}:${code}`);
    if (kind === 'pos') loadPositions(code, ui);
    else loadProfile(code, ui);
  }
  ui.rerender();
}

function runSync(ui) {
  if (viewState.syncing) return;
  viewState.syncing = true;
  const s = getInvoState();
  if (!(s.activeSubscriptions || []).length) {
    viewState.syncing = false;
    toast('בחר לפחות סוחר אחד לחיקוי', 'bad');
    ui.rerender();
    return;
  }
  syncMirrors({ reason: 'manual' })
    .then((res) => {
      viewState.syncedAt = Date.now();
      if (res.ok) toast(`סונכרן: ${res.opened || 0} פתיחות · ${res.closed || 0} סגירות`, 'ok');
      else toast(res.error || 'הסנכרון נכשל', 'bad');
    })
    .catch((err) => toast(err.message, 'bad'))
    .finally(() => {
      viewState.syncing = false;
      ui.rerender();
    });
}

function confidenceTag(trader) {
  if (trader.leadDays >= 180 && trader.aumUsd >= 250_000) return tag('רקורד ארוך', 'live');
  if (trader.leadDays >= 60) return tag('רקורד בינוני', 'opt');
  return tag('רקורד קצר', 'paused');
}

function traderCard(trader, ui, state) {
  const copied = (state.activeSubscriptions || []).includes(trader.id);
  const posKey = `pos:${trader.id}`;
  const profKey = `prof:${trader.id}`;
  const showPositions = viewState.expanded.has(posKey);
  const showProfile = viewState.expanded.has(profKey);
  const posEntry = viewState.positions.get(trader.id);
  const profEntry = viewState.profiles.get(trader.id);

  const mirrorBookId = `mirror_${trader.id}`;
  const mBook = getBook(store.state, mirrorBookId);
  const mirrorPositions = mBook?.pf?.positions || {};

  const positionsBlock = showPositions
    ? h('div', { style: { marginTop: '10px' } },
        posEntry?.status === 'loading'
          ? h('div', { class: 'small muted', text: 'טוען פוזיציות חיות…' })
          : posEntry?.status === 'error'
            ? h('div', { class: 'small red', text: 'שגיאה בטעינת פוזיציות: ' + posEntry.error })
            : (posEntry?.data || []).length
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                  posEntry.data.slice(0, 10).map((p) => h('div', {
                    class: 'row between',
                    style: { fontSize: '11.5px', padding: '4px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: '5px' },
                  },
                    h('span', { class: 'mono', style: { color: '#38bdf8' }, text: `${p.symbol} ${p.side === 'short' ? 'שורט' : 'לונג'}` }),
                    h('span', { class: 'tiny muted', text: `×${num(p.lever, 0)} · כניסה $${num(p.entry, 2)}` }),
                    h('span', { class: 'tiny muted', text: `סימון $${num(p.mark, 2)}` }),
                    h('span', { class: (p.pnlPct >= 0 ? 'green' : 'red') + ' mono', text: pct(p.pnlPct) }),
                    Object.entries(mirrorPositions).some(([k, mp]) => (mp?.symbol || k.split('@')[0]) === p.symbol && Math.abs(Number(mp?.quantity) || 0) > 0)
                      ? h('button', {
                          class: 'btn btn-sm btn-danger',
                          style: { padding: '2px 6px', fontSize: '10.5px' },
                          onclick: () => confirmCloseBookPosition(mirrorBookId, p.symbol, ui, { label: trader.name }),
                        }, 'סגור פוזיציה')
                      : null,
                  )))
              : h('div', { class: 'small muted', text: 'אין פוזיציות פתוחות כרגע אצל הסוחר.' })
      )
    : null;

  const profile = profEntry?.data?.profile;
  const profileBlock = showProfile
    ? h('div', { style: { marginTop: '10px', fontSize: '11.5px' } },
        profEntry?.status === 'loading'
          ? h('div', { class: 'small muted', text: 'מנתח את היסטוריית העסקאות…' })
          : profEntry?.status === 'error'
            ? h('div', { class: 'small red', text: 'שגיאה בטעינת ההיסטוריה: ' + profEntry.error })
            : profile
              ? h('div', { class: 'grid cols-2', style: { gap: '6px' } },
                  h('div', { class: 'metric' }, h('span', { text: 'Win rate (סגירות)' }), h('b', { class: 'mono', text: `${profile.winRatePct.toFixed(1)}%` })),
                  h('div', { class: 'metric' }, h('span', { text: 'רווח ממוצע לעסקה' }), h('b', { class: 'mono', text: pct(profile.avgPnlPct) })),
                  h('div', { class: 'metric' }, h('span', { text: 'זמן החזקה ממוצע' }), h('b', { class: 'mono', text: profile.avgHoldMinutes >= 60 ? `${(profile.avgHoldMinutes / 60).toFixed(1)} שע׳` : `${Math.round(profile.avgHoldMinutes)} דק׳` })),
                  h('div', { class: 'metric' }, h('span', { text: 'מינוף ממוצע' }), h('b', { class: 'mono', text: `×${num(profile.avgLever, 1)}` })),
                  h('div', { class: 'metric' }, h('span', { text: 'נטייה ללונג' }), h('b', { class: 'mono', text: `${profile.longBiasPct.toFixed(0)}%` })),
                  h('div', { class: 'metric' }, h('span', { text: 'מדגם' }), h('b', { class: 'mono', text: `${profile.samples} עסקאות` })),
                )
              : h('div', { class: 'small muted', text: 'אין היסטוריית עסקאות ציבורית לסוחר הזה.' })
      )
    : null;

  const curve = (trader.curve || []).map((p) => p.roi).filter((v) => Number.isFinite(v));
  const mEq = mBook?.stats?.equity ?? mBook?.initialBalance;
  const mPnl = mBook ? (mEq - mBook.initialBalance) : 0;
  const mPnlPct = mBook?.initialBalance ? (mPnl / mBook.initialBalance) * 100 : 0;
  const mOpen = Object.keys(mBook?.pf?.positions || {}).length;
  const mClosed = mBook?.stats?.closed || 0;

  return h('div', {
    class: 'card',
    style: {
      background: 'rgba(15, 23, 42, 0.65)',
      border: copied ? '1px solid #10b981' : '1px solid rgba(255, 255, 255, 0.08)',
      boxShadow: copied ? '0 0 20px rgba(16, 185, 129, 0.15)' : 'none',
    },
  },
    h('div', { class: 'card-head', style: { marginBottom: '8px' } },
      h('div', {},
        h('div', { class: 'row', style: { gap: '6px', alignItems: 'center', flexWrap: 'wrap' } },
          h('h3', { style: { margin: '0', fontSize: '15px' }, text: trader.name }),
          tag('LIVE · OKX', 'live'),
          confidenceTag(trader),
        ),
        h('div', { class: 'small muted', text: `קוד סוחר: ${trader.id} · ${num(trader.copiers)} מעתיקים · ${num(trader.leadDays)} ימי רקורד` }),
      ),
      h('button', {
        class: `btn btn-sm ${copied ? 'btn-primary' : 'btn-ghost'}`,
        style: copied
          ? { background: 'linear-gradient(90deg, #10b981, #059669)', border: '1px solid rgba(255,255,255,0.15)' }
          : { border: '1px solid rgba(255,255,255,0.15)' },
        onclick: () => {
          const nowCopied = toggleCopyTrader(trader.id);
          toast(nowCopied ? `${trader.name} נוסף לחיקוי — מסנכרן פוזיציות…` : `חיקוי ${trader.name} הופסק`, 'ok');
          ui.rerender();
          if (nowCopied) runSync(ui);
        },
      }, copied ? '✓ בחיקוי פעיל' : '＋ הפעל חיקוי'),
    ),

    h('div', { class: 'grid cols-4', style: { gap: '6px', background: 'rgba(0,0,0,0.25)', padding: '8px', borderRadius: '8px' } },
      h('div', { style: { textAlign: 'center' } },
        h('div', { class: 'small muted', text: 'ROI מצטבר' }),
        h('b', { class: (trader.roiPct >= 0 ? 'green' : 'red') + ' mono', text: pct(trader.roiPct) }),
      ),
      h('div', { style: { textAlign: 'center' } },
        h('div', { class: 'small muted', text: 'AUM' }),
        h('b', { class: 'gold mono', text: `$${num(trader.aumUsd, 0)}` }),
      ),
      h('div', { style: { textAlign: 'center' } },
        h('div', { class: 'small muted', text: 'Win rate' }),
        h('b', { class: 'mono', text: `${trader.winRatePct.toFixed(1)}%` }),
      ),
      h('div', { style: { textAlign: 'center' } },
        h('div', { class: 'small muted', text: 'PnL ממומש' }),
        h('b', { class: (trader.pnlUsd >= 0 ? 'green' : 'red') + ' mono', text: `$${num(trader.pnlUsd, 0)}` }),
      ),
    ),

    curve.length > 1 ? h('div', { style: { marginTop: '8px' } }, chart(curve, { height: 34, color: 'green' })) : null,

    mBook
      ? h('div', {
          class: 'row between wrap',
          style: {
            marginTop: '8px', padding: '6px 9px', borderRadius: '7px',
            background: 'rgba(139, 92, 246, 0.12)', border: '1px solid rgba(167, 139, 250, 0.28)', fontSize: '11.5px',
          },
        },
          h('span', { text: `🪞 תיק חיקוי עצמאי ($10k): ${money(mEq)}` }),
          h('span', { class: (mPnl >= 0 ? 'green' : 'red') + ' mono', text: `${pct(mPnlPct)} (${money(mPnl)})` }),
          h('span', { class: 'tiny muted mono', text: `${mOpen} פתוחות · ${mClosed} סגורות` }),
        )
      : null,

    h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '8px' } },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => toggleSection(trader.id, 'pos', ui) },
        showPositions ? '▲ הסתר פוזיציות חיות' : '👁 פוזיציות חיות'),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => toggleSection(trader.id, 'prof', ui) },
        showProfile ? '▲ הסתר פרופיל שיטה' : '📊 פרופיל שיטה'),
    ),

    positionsBlock,
    profileBlock,
  );
}

export function renderInvo(root, ui) {
  const state = getInvoState();
  const brain = ensureCopyBrain(state);
  startCopyBrainLoop();
  const subscriptions = state.activeSubscriptions || [];
  const mirrors = Object.values(state.mirrors || {});
  const closedTrades = (state.replicatedTrades || []).filter((t) => t.action === 'CLOSE');
  const realizedPnl = closedTrades.reduce((sum, t) => sum + (Number(t.pnlUsd) || 0), 0);

  ensureLeaders(ui);
  ensureCopyBrainReport(ui);
  startMirrorLoop();
  if (subscriptions.length && !state.lastMirrorAt && !viewState.syncing) {
    viewState.syncing = true;
    syncMirrors({ reason: 'first-load' })
      .then(() => { viewState.syncedAt = Date.now(); })
      .catch(() => {})
      .finally(() => { viewState.syncing = false; ui.rerender(); });
  }

  const header = h('div', { class: 'page-head' },
    h('div', {},
      h('div', { class: 'eyebrow' }, 'Copy Trading · נתוני סוחרים בזמן אמת ', tag('OKX Public API', 'live')),
      h('h1', { text: 'חדרי חיקוי הסוחרים המצליחים' }),
      h('p', { text: 'דירוג חי של סוחרי Lead אמיתיים שמשתפים את המסחר שלהם בפומבי, עם הפוזיציות הפתוחות וההיסטוריה שלהם. בוט החיקוי פותח וסוגר פוזיציות בתיק הנייר לפי מה שהסוחר עושה בפועל — לא לפי דמו.' }),
    ),
    h('div', { class: 'head-actions', style: { gap: '8px', flexWrap: 'wrap' } },
      h('button', {
        class: 'btn btn-sm',
        disabled: viewState.status === 'loading',
        onclick: () => { ensureLeaders(ui, { force: true }); toast('מרענן את דירוג הסוחרים…', ''); },
      }, viewState.status === 'loading' ? '⏳ טוען…' : '🔄 רענן סוחרים'),
      h('button', {
        class: 'btn btn-sm btn-primary',
        disabled: viewState.syncing || !subscriptions.length,
        onclick: () => runSync(ui),
      }, viewState.syncing ? '⏳ מסנכרן…' : '⟳ סנכרן חיקוי עכשיו'),
    ),
  );

  const kpis = h('div', { class: 'grid cols-4', style: { marginTop: '14px' } },
    h('div', { class: 'metric' },
      h('span', { text: 'סוחרים בחיקוי פעיל' }),
      h('b', { class: 'mono', text: `${subscriptions.length}` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'פוזיציות חיקוי פתוחות' }),
      h('b', { class: 'mono', text: `${mirrors.length}` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'רווח ממומש מחיקוי (נייר)' }),
      h('b', { class: (realizedPnl >= 0 ? 'green' : 'red') + ' mono', text: `$${num(realizedPnl, 2)}` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'סנכרון אחרון' }),
      h('b', { class: 'mono', text: state.lastMirrorAt ? new Date(state.lastMirrorAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : 'טרם רץ' }),
    ),
  );

  const budgetInput = h('input', { type: 'number', min: '25', step: '25', value: String(state.maxRiskPerTradeUsd ?? 250), style: { width: '100px' } });
  const maxInput = h('input', { type: 'number', min: '1', max: '60', step: '1', value: String(state.maxOpenMirrors ?? 20), style: { width: '80px' } });

  const controls = h('div', { class: 'card', style: { marginTop: '14px', padding: '12px 14px' } },
    h('div', { class: 'row wrap', style: { gap: '14px', alignItems: 'center', justifyContent: 'space-between' } },
      h('div', { class: 'row wrap', style: { gap: '14px', alignItems: 'center' } },
        h('label', { class: 'row', style: { gap: '7px', alignItems: 'center', fontSize: '12.5px' } },
          h('input', {
            type: 'checkbox',
            checked: state.mirrorEnabled !== false,
            onchange: (e) => { updateInvoState({ mirrorEnabled: e.target.checked }); toast(e.target.checked ? 'חיקוי אוטומטי הופעל' : 'חיקוי אוטומטי כבוי', 'ok'); ui.rerender(); },
          }),
          'חיקוי אוטומטי ברקע (כל 2 דקות)',
        ),
        h('label', { class: 'row', style: { gap: '7px', alignItems: 'center', fontSize: '12.5px' } },
          'תקציב לפוזיציה ($)', budgetInput,
        ),
        h('label', { class: 'row', style: { gap: '7px', alignItems: 'center', fontSize: '12.5px' } },
          'מקסימום פוזיציות', maxInput,
        ),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => {
            const budget = Math.max(25, Number(budgetInput.value) || 250);
            const max = Math.max(1, Math.min(60, Number(maxInput.value) || 20));
            updateInvoState({ maxRiskPerTradeUsd: budget, maxOpenMirrors: max });
            toast(`נשמר: $${budget} לפוזיציה · עד ${max} פוזיציות`, 'ok');
            ui.rerender();
          },
        }, 'שמור הגדרות'),
      ),
      h('div', { class: 'tiny muted', text: 'החיקוי פועל על תיק הנייר המשותף (עמלות ומס מחושבים).' }),
    ),
  );

  const sourceNote = viewState.status === 'error'
    ? notice(`טעינת נתוני הסוחרים נכשלה: ${viewState.error}. ודא שהשרת פעיל ונסה לרענן.`, 'bad')
    : notice('הנתונים בעמוד נטענים בזמן אמת מ-OKX Copy Trading (API ציבורי, ללא מפתח). חשבון Invo עצמו דורש טוקן אישי ולכן אינו מחובר כאן — החיקוי מתבצע על תיק הנייר.', 'blue');

  const brainSummary = brain?.lastSummary;
  const promoted = brain?.promoted || [];

  const brainCard = h('div', { class: 'card', style: { marginTop: '14px', padding: '12px 14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🧠 מוח מרכזי · למידה מסוחרים מוצלחים' }),
        h('div', { class: 'card-sub', text: 'מדרג את הסוחרים המוצלחים ביותר שנצפו, מקדם אוטומטית את הרווחיים לתיק הדמה (נייר), ומשאיר מתג לחיבור עתידי לתיק אמיתי.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('label', { class: 'row', style: { gap: '6px', alignItems: 'center', fontSize: '12.5px' } },
          h('input', { type: 'checkbox', checked: brain.enabled !== false, onchange: (e) => { brain.enabled = e.target.checked; updateInvoState({ copyBrain: { ...brain } }); toast(e.target.checked ? 'מוח מרכזי הופעל' : 'מוח מרכזי כבוי', 'ok'); ui.rerender(); } }),
          'למידה אוטומטית',
        ),
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: viewState.syncing,
          onclick: async () => {
            viewState.syncing = true; ui.rerender();
            try {
              const res = await runCopyBrainCycle({ force: true });
              toast(res.ok ? `מוח: ${res.scanned} נסרקו · ${res.eligible} מתאימים · ${res.promoted} מקודמים` : (res.reason || 'fail'), res.ok ? 'ok' : 'bad');
            } catch (err) {
              toast(err.message, 'bad');
            } finally {
              viewState.syncing = false; ui.rerender();
            }
          },
        }, viewState.syncing ? '⏳ לומד…' : '🔄 הרץ למידה עכשיו'),
      ),
    ),
    h('div', { class: 'grid cols-4', style: { marginTop: '10px', gap: '6px' } },
      h('div', { class: 'metric' }, h('span', { text: 'נסרקו' }), h('b', { class: 'mono', text: `${brainSummary?.scanned ?? '—'}` })),
      h('div', { class: 'metric' }, h('span', { text: 'מתאימים' }), h('b', { class: 'mono', text: `${brainSummary?.eligible ?? '—'}` })),
      h('div', { class: 'metric' }, h('span', { text: 'מקודמים לתיק דמה' }), h('b', { class: 'mono', text: `${promoted.length}` })),
      h('div', { class: 'metric' }, h('span', { text: 'סנכרון אחרון' }), h('b', { class: 'mono', text: brain.lastRunAt ? new Date(brain.lastRunAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : 'טרם רץ' })),
    ),
    promoted.length
      ? h('div', { style: { marginTop: '10px' } },
          h('div', { class: 'small muted', style: { marginBottom: '6px' }, text: 'סוחרים רווחיים שקודמו לתיק הדמה:' }),
          h('div', { class: 'table-wrap' },
            h('table', { class: 'table' },
              h('thead', {}, h('tr', {},
                h('th', { text: 'סוחר' }),
                h('th', { text: 'ניקוד' }),
                h('th', { text: 'ROI' }),
                h('th', { text: 'Win rate' }),
                h('th', { text: 'PnL ממומש' }),
                h('th', { text: 'רווח נייר (חיקוי)' }),
              )),
              h('tbody', {},
                promoted.map((p) => h('tr', {},
                  h('td', { class: 'mono small', text: p.name || p.traderId }),
                  h('td', { class: 'mono', text: `${p.score}` }),
                  h('td', { class: (Number(p.roiPct) >= 0 ? 'green' : 'red') + ' mono', text: `${Number(p.roiPct).toFixed(1)}%` }),
                  h('td', { class: 'mono', text: `${Number(p.winRatePct).toFixed(1)}%` }),
                  h('td', { class: (Number(p.pnlUsd) >= 0 ? 'green' : 'red') + ' mono', text: `$${Number(p.pnlUsd).toLocaleString()}` }),
                  h('td', { class: (Number(p.paperRealizedPnl) >= 0 ? 'green' : 'red') + ' mono', text: `$${Number(p.paperRealizedPnl || 0).toFixed(2)}` }),
                )),
              ),
            ),
          ),
        )
      : h('div', { class: 'small muted', style: { marginTop: '10px' }, text: 'טרם קודמו סוחרים. לחץ "הרץ למידה עכשיו" כדי לנתח ול קודם את הרווחיים.' }),
    h('div', { class: 'row wrap', style: { gap: '10px', marginTop: '10px', alignItems: 'center' } },
      h('label', { class: 'row', style: { gap: '6px', alignItems: 'center', fontSize: '12.5px' } },
        h('input', { type: 'checkbox', checked: !!brain.connectToRealPortfolio, onchange: (e) => { brain.connectToRealPortfolio = e.target.checked; updateInvoState({ copyBrain: { ...brain } }); toast(e.target.checked ? 'סומן לחיבור עתידי לתיק אמיתי' : 'חיבור לתיק אמיתי בוטל', 'ok'); ui.rerender(); } }),
        'סימון לחיבור עתידי לתיק אמיתי (לא שולח פקודות כרגע)',
      ),
      h('div', { class: 'tiny muted', text: 'מוכן לחיבור עתידי לתיק אמיתי (לא שולח פקודות כרגע)' }),
    ),
  );

  const cb = viewState.copyBrain;
  const cbData = cb?.data || null;
  const copyBrainCard = h('div', { class: 'card', style: { marginTop: '14px', padding: '12px 14px', borderColor: 'rgba(56, 189, 248, 0.35)' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🧠 מוח חיקוי הסוחרים — נתוני אמת, פיצול יומי / סווינג ובוטים מחקים' }),
        h('div', { class: 'card-sub', text: 'המוח הפנימי רץ על הסוחרים המובילים מ-OKX (API ציבורי, נתוני אמת): מחלק לסוחרים יומיים וסווינג לפי זמני ההחזקה, בונה מאגר נפרד לכל סוחר, מגלה את הדפוסים שלו ובונה בוט שמחקה אותם. בוט עובר לבדיקה חיה על פוזיציות אמת רק אם הדפוס שחזר את הסוחר גם מחוץ למדגם האימון.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: viewState.copyRunning,
          onclick: async () => {
            viewState.copyRunning = true;
            viewState.copyBrain = { ...viewState.copyBrain, status: 'loading' };
            ui.rerender();
            try {
              const res = await copyBrainRequest('POST', { action: 'all' });
              viewState.copyBrain = { status: 'ready', data: res.report || null, error: null, at: Date.now() };
              toast(res.ok ? `מוח החיקוי סונכרן: ${res.result?.summary?.synced ?? 0} סוחרים · ${res.result?.summary?.liveTesting ?? 0} בבדיקה חיה` : (res.error || 'שגיאה'), res.ok ? 'ok' : 'bad');
            } catch (err) {
              toast(err.message, 'bad');
              viewState.copyBrain = { ...viewState.copyBrain, status: 'error', error: err.message };
            } finally {
              viewState.copyRunning = false;
              ui.rerender();
            }
          },
        }, viewState.copyRunning ? '⏳ לומד מחדש…' : '⟳ סנכרן מוח חיקוי עכשיו'),
        h('button', { class: 'btn btn-sm', onclick: () => ensureCopyBrainReport(ui, { force: true }) }, 'רענן דוח'),
      ),
    ),
    cb.status === 'error' && !cbData
      ? notice(`טעינת מוח החיקוי נכשלה: ${cb.error}`, 'bad')
      : !cbData
        ? h('div', { class: 'small muted', style: { marginTop: '8px' }, text: 'טוען את מאגר הסוחרים והבוטים…' })
        : h('div', {},
            h('div', { class: 'grid cols-4', style: { gap: '6px', marginTop: '8px' } },
              h('div', { class: 'metric' }, h('span', { text: 'סוחרים אמיתיים במאגר' }), h('b', { class: 'mono', text: `${cbData.stats?.traders ?? 0}` })),
              h('div', { class: 'metric' }, h('span', { text: 'יומיים / סווינג' }), h('b', { class: 'mono', text: `${cbData.stats?.day ?? 0} / ${cbData.stats?.swing ?? 0}` })),
              h('div', { class: 'metric' }, h('span', { text: 'עסקאות אמת שנשמרו' }), h('b', { class: 'mono', text: `${cbData.stats?.trades ?? 0}` })),
              h('div', { class: 'metric' }, h('span', { text: 'בוטים בבדיקה חיה / מוכחים' }), h('b', { class: 'mono', text: `${cbData.stats?.liveTesting ?? 0} / ${cbData.stats?.proven ?? 0}` })),
            ),
            copyStyleGroup(cbData, 'day'),
            copyStyleGroup(cbData, 'swing'),
            (cbData.follows || []).length
              ? h('div', { style: { marginTop: '12px' } },
                  h('div', { class: 'small muted', style: { marginBottom: '6px' }, text: `מעקב חי אחרי פוזיציות שמתאימות לחוקי הבוט (${cbData.stats?.follows ?? 0} רשומות · ${cbData.stats?.followsOpen ?? 0} פתוחות):` }),
                  h('div', { class: 'table-wrap' },
                    h('table', { class: 'table' },
                      h('thead', {},
                        h('tr', {},
                          ['סוחר', 'נכס', 'כיוון', 'כניסה', 'סימון/יציאה', 'סטטוס', 'PnL % (סוחר)', 'נפתח'].map((t) => h('th', { text: t })),
                        ),
                      ),
                      h('tbody', {},
                        (cbData.follows || []).slice(0, 12).map((f) => h('tr', {},
                          h('td', { class: 'mono small', text: f.traderCode }),
                          h('td', { class: 'mono', text: f.symbol }),
                          h('td', {}, tag(f.side === 'short' ? 'SHORT' : 'LONG', f.side === 'short' ? 'paused' : 'live')),
                          h('td', { class: 'mono', text: `$${num(f.entry, 2)}` }),
                          h('td', { class: 'mono', text: `$${num(f.status === 'closed' ? f.exit : f.mark, 2)}` }),
                          h('td', {}, tag(f.status === 'closed' ? 'נסגר' : 'פתוח', f.status === 'closed' ? 'opt' : 'active')),
                          h('td', { class: (Number(f.pnlPct ?? f.traderPnlPct ?? 0) >= 0 ? 'green' : 'red') + ' mono', text: f.status === 'closed' && f.pnlPct != null ? `${num(f.pnlPct, 2)}%` : (f.traderPnlPct != null ? `${num(f.traderPnlPct, 2)}%` : '—') }),
                          h('td', { class: 'tiny muted', text: f.openedAt ? new Date(f.openedAt).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—' }),
                        )),
                      ),
                    ),
                  ),
                )
              : null,
          ),
  );

  const tradersBlock = viewState.status === 'loading' && !viewState.traders.length
    ? h('div', { class: 'card', style: { marginTop: '14px' } }, h('div', { class: 'small muted', text: 'טוען סוחרים מצליחים בזמן אמת…' }))
    : h('div', { class: 'grid cols-2', style: { gap: '14px', marginTop: '10px' } },
        viewState.traders.slice(0, 12).map((trader) => traderCard(trader, ui, state)),
      );

  const tableSection = h('div', { class: 'card', style: { marginTop: '18px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '📋 יומן חיקוי — פתיחות וסגירות אמיתיות' }),
        h('div', { class: 'card-sub', text: 'כל שורה היא פעולה שהבוט ביצע בתיק הנייר בעקבות פוזיציה חיה של הסוחר.' }),
      ),
    ),
    (state.replicatedTrades || []).length
      ? h('div', { class: 'table-wrap' },
          h('table', { class: 'table' },
            h('thead', {},
              h('tr', {},
                h('th', { text: 'פעולה' }),
                h('th', { text: 'סוחר' }),
                h('th', { text: 'נכס' }),
                h('th', { text: 'כיוון' }),
                h('th', { text: 'כניסה' }),
                h('th', { text: 'יציאה' }),
                h('th', { text: 'רווח ($)' }),
                h('th', { text: 'זמן' }),
              ),
            ),
            h('tbody', {},
              state.replicatedTrades.slice(0, 40).map((t) => h('tr', {},
                h('td', {}, tag(t.action === 'OPEN' ? 'פתיחה' : 'סגירה', t.action === 'OPEN' ? 'active' : 'paused')),
                h('td', { class: 'mono small', text: t.traderCode }),
                h('td', { class: 'mono', text: t.symbol }),
                h('td', {}, tag(t.side === 'short' ? 'SHORT' : 'LONG', t.side === 'short' ? 'paused' : 'live')),
                h('td', { class: 'mono', text: `$${num(t.entry, 2)}` }),
                h('td', { class: 'mono', text: t.exit ? `$${num(t.exit, 2)}` : '—' }),
                h('td', { class: (t.pnlUsd >= 0 ? 'green' : 'red') + ' mono', text: `${t.pnlUsd >= 0 ? '+' : ''}$${num(t.pnlUsd, 2)}` }),
                h('td', { class: 'tiny muted', text: t.time }),
              )),
            ),
          ),
        )
      : h('div', { class: 'empty', text: 'עוד לא בוצעו פעולות חיקוי. בחר סוחר ולחץ "סנכרן חיקוי עכשיו".' }),
  );

  const paper = getPaperPortfolio();
  const report = paper.getReport();
  const portfolioNote = h('div', { class: 'tiny muted', style: { marginTop: '10px' } },
    `תיק הנייר: הון ${money(report.equity)} · מזומן ${money(report.cash)} · ${report.tradeCount} עסקאות · ${mirrors.length} פוזיציות חיקוי פתוחות.`,
  );

  const hub = hubSummary(store.state);
  const mirrorBooks = hub.books.filter((b) => b.kind === 'mirror');
  const mirEq = mirrorBooks.reduce((s, b) => s + b.equity, 0);
  const mirInit = mirrorBooks.reduce((s, b) => s + b.initial, 0);
  const mirPnl = mirEq - mirInit;

  const mirrorHubCard = h('div', {
    class: 'card',
    style: { marginTop: '14px', padding: '12px 14px', borderColor: 'rgba(167, 139, 250, 0.4)' },
  },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: `🪞 תיקים עצמאיים לבוטי חיקוי ($10,000 לכל סוחר · ${mirrorBooks.length} תיקים)` }),
        h('div', { class: 'card-sub', text: 'שיקוף ביצועים נפרד לכל סוחר מוביל ב-Invo/OKX בלי לערבב תוצאות.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '8px' } },
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: viewState.syncing,
          onclick: async () => {
            viewState.syncing = true; ui.rerender();
            try {
              const res = await syncMirrorBooks(store.state, {
                leaders: () => fetchLeaders({ force: true }),
                positions: (c) => fetchPositions(c, { force: true }),
              }, { force: true });
              store.save(true);
              toast(res?.ok ? `תיקי החיקוי סונכרנו (${mirrorBooks.length || res.added} תיקים · ${res.opened} פתיחות)` : (res?.reason || 'שגיאה'), res?.ok ? 'ok' : 'bad');
            } catch (err) { toast(err.message, 'bad'); }
            finally { viewState.syncing = false; ui.rerender(); }
          },
        }, '⟳ סנכרן תיקים מבודדים'),
        h('button', { class: 'btn btn-sm', onclick: () => ui.go('portfolio') }, 'השוואה מלאה בתיק המסחר ←'),
      ),
    ),
    h('div', { class: 'grid cols-4', style: { gap: '8px' } },
      h('div', { class: 'metric' }, h('span', { text: 'תיקי סוחרים פעילים' }), h('b', { class: 'mono', text: `${mirrorBooks.length}` })),
      h('div', { class: 'metric' }, h('span', { text: 'הון מנוהל בחיקוי' }), h('b', { class: 'mono', text: money(mirEq) })),
      h('div', { class: 'metric' }, h('span', { text: 'רווח/הפסד מצרפי' }), h('b', { class: (mirPnl >= 0 ? 'green' : 'red') + ' mono', text: money(mirPnl) })),
      h('div', { class: 'metric' }, h('span', { text: 'פוזיציות פתוחות בתיקים' }), h('b', { class: 'mono', text: `${mirrorBooks.reduce((s, b) => s + b.open, 0)}` })),
    ),
  );

  mount(root, header, kpis, sourceNote, mirrorHubCard, copyBrainCard, controls, brainCard, tradersBlock, tableSection, portfolioNote);
}
