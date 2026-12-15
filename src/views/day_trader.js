// Alta Capital — Dedicated Module for Jakeschincariol/day-trader-skill (Claude Day Trader v2)
// Integrates all 11 intraday trading skills from https://github.com/Jakeschincariol/day-trader-skill (MIT):
//   trader-scanner, trader-news, trader-entry, trader-exit, trader-timemachine (10,000x),
//   trader-budget, trader-risk (11 gates), trader-broker (human YES gate), trader-alerts,
//   trader-analyst (SEC XBRL), trader-pelosi (Congress PTR)

import { store } from '../store.js';
import { h, pct, num, money, notice, tag, timeAgo, kpi, toast } from '../ui.js';
import {
  DAY_TRADER_REPO,
  DAY_TRADER_SKILLS,
  DEFAULT_SCAN_UNIVERSE,
  ensureDayTraderState,
  createFreshDayTraderState,
  getNyMarketStatus,
  sizeDayTradeBracket,
  checkDayTradeRisk,
  computeDayTraderValuation,
  executeApprovedDayTrade,
  closeDayTradePosition,
  tickDayTraderPositions,
  buildTimeMachineFanSvg,
} from '../day_trader_engine.js';

// Module-level UI state (survives background re-renders without infinite loops)
let scanAttempted = false;
let scanLoading = false;
let scanData = null;

let tmLoading = false;
let tmData = null;
let tmError = '';

let newsLoading = false;
let newsData = null;
let analystLoading = false;
let analystData = null;
let congressLoading = false;
let congressData = null;
let congressAttempted = false;

let aiBusy = false;
let aiOpinion = null;

let marksBusy = false;

// Form selections
const form = {
  symbolsText: DEFAULT_SCAN_UNIVERSE.join(', '),
  orMinutes: 15,
  setup: 'orb',
  symbol: 'TSLA',
  stopRule: 'or-mid',
  targetRule: '1.5R',
  entryTime: '10:15',
  flatBy: '15:55',
  replays: 10000,
  seed: 19,
  customEntry: '',
  customStop: '',
  ignoreWindowForPaper: true,
};

function scheduleRerender(ui) {
  setTimeout(() => ui?.rerender?.(), 0);
}

async function fetchEdgeApi(path) {
  const urls = [
    path,
    `https://alta-capital.avivashke95.workers.dev${path}`,
  ];
  let lastErr = 'שגיאת תקשורת';
  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 18000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) return data;
      if (data?.error) lastErr = data.error;
    } catch (e) {
      lastErr = e?.message || lastErr;
    }
  }
  return { ok: false, error: lastErr };
}

async function runLiveScan(ui) {
  if (scanLoading) return;
  scanLoading = true;
  scanAttempted = true;
  scheduleRerender(ui);
  const q = new URLSearchParams({
    action: 'scan',
    symbols: form.symbolsText,
    orMinutes: String(form.orMinutes),
    setup: form.setup,
    stopRule: form.stopRule,
    targetRule: form.targetRule,
  }).toString();
  const res = await fetchEdgeApi(`/api/day-trader?${q}`);
  scanLoading = false;
  if (res?.ok) {
    scanData = res;
    // Update marks on open positions if any scanned symbol matches
    const dt = ensureDayTraderState(store.state);
    const quotes = {};
    for (const r of (res.rows || [])) {
      if (r.price > 0) quotes[r.symbol] = r.price;
    }
    if (Object.keys(quotes).length) {
      const tick = tickDayTraderPositions(dt, quotes);
      if (tick.closed.length) {
        toast(tick.triggeredAlerts.join(' · '));
        store.save?.();
      }
    }
  } else {
    toast(`שגיאה בסריקת ORB: ${res?.error || 'לא זמין'}`, 'err');
  }
  scheduleRerender(ui);
}

async function runLiveTimeMachine(ui, overrideSymbol = null) {
  if (tmLoading) return;
  if (overrideSymbol) {
    form.symbol = String(overrideSymbol).toUpperCase().trim();
    form.customEntry = '';
    form.customStop = '';
  }
  tmLoading = true;
  tmError = '';
  aiOpinion = null;
  scheduleRerender(ui);

  const params = new URLSearchParams({
    action: 'timemachine',
    symbol: form.symbol,
    orMinutes: String(form.orMinutes),
    stopRule: form.stopRule,
    targetRule: form.targetRule,
    flatBy: form.flatBy,
    replays: String(form.replays),
    seed: String(form.seed),
  });
  if (form.entryTime) params.set('entryTime', form.entryTime);
  if (Number(form.customEntry) > 0) params.set('entry', String(form.customEntry));
  if (Number(form.customStop) > 0) params.set('stop', String(form.customStop));

  const res = await fetchEdgeApi(`/api/day-trader?${params.toString()}`);
  tmLoading = false;
  if (res?.ok) {
    tmData = res;
    toast(`מכונת הזמן הושלמה: ${res.symbol} (${num(res.mc.replays)} סימולציות על ${res.sessionsUsed} ימי מסחר)`);
    // Also refresh symbol news & XBRL analyst quietly in background
    loadSymbolIntel(ui, res.symbol);
  } else {
    tmError = res?.error || 'שגיאה בהרצת מכונת הזמן';
    toast(tmError, 'err');
  }
  scheduleRerender(ui);
}

async function loadSymbolIntel(ui, sym) {
  const s = String(sym || form.symbol || 'TSLA').toUpperCase().trim();
  newsLoading = true;
  analystLoading = true;
  scheduleRerender(ui);
  const [nRes, aRes] = await Promise.all([
    fetchEdgeApi(`/api/day-trader?action=news&symbol=${encodeURIComponent(s)}`),
    fetchEdgeApi(`/api/trader-skill?action=analyst&symbol=${encodeURIComponent(s)}`),
  ]);
  newsLoading = false;
  analystLoading = false;
  if (nRes?.ok) newsData = nRes;
  if (aRes?.ok) analystData = aRes;
  scheduleRerender(ui);
}

async function loadCongressOnce(ui, force = false) {
  if (congressLoading || (!force && congressAttempted)) return;
  congressAttempted = true;
  congressLoading = true;
  const res = await fetchEdgeApi('/api/trader-skill?action=congress');
  congressLoading = false;
  if (res?.ok) congressData = res;
  scheduleRerender(ui);
}

async function refreshOpenPositionMarks(ui) {
  const dt = ensureDayTraderState(store.state);
  const syms = Object.keys(dt.positions || {});
  if (!syms.length) {
    toast('אין כרגע פוזיציות פתוחות לעדכון מחיר');
    return;
  }
  if (marksBusy) return;
  marksBusy = true;
  scheduleRerender(ui);
  const res = await fetchEdgeApi(`/api/day-trader?action=quotes&symbols=${encodeURIComponent(syms.join(','))}`);
  marksBusy = false;
  if (res?.ok && res.prices) {
    const tick = tickDayTraderPositions(dt, res.prices);
    store.save?.();
    if (tick.closed.length) {
      toast(tick.triggeredAlerts.join(' · '));
    } else {
      toast(`עודכנו מחירי אמת ל־${syms.length} פוזיציות`);
    }
  } else {
    toast('שגיאה במשיכת מחירי אמת', 'err');
  }
  scheduleRerender(ui);
}

async function askAiSecondOpinion(ui) {
  if (aiBusy || !tmData?.ok) return;
  aiBusy = true;
  scheduleRerender(ui);
  const dt = ensureDayTraderState(store.state);
  const sized = sizeDayTradeBracket(tmData.plan, dt.config, dt.cash);
  const prompt = [
    `אתה מנהל סיכונים של דסק Day Trading מקצועי המשתמש ב־Claude Day Trader Skill v2.`,
    `נתח את העסקה הבאה ותן חוות דעת קצרה, כנה וממוקדת בעברית (עד 6 שורות) — האם לקחת את העסקה או לוותר:`,
    `- מניה: ${tmData.symbol} | סטאפ: ${tmData.plan.setup.toUpperCase()} (${tmData.plan.opening_range.minutes}m OR: $${tmData.plan.opening_range.low}–$${tmData.plan.opening_range.high})`,
    `- תכנית: כניסה $${tmData.plan.entry}, סטופ $${tmData.plan.stop} (${tmData.plan.stop_rule}), יעד $${tmData.plan.target} (${tmData.plan.target_r}R), סגירה ${tmData.plan.flat_by} ET`,
    `- מכונת הזמן (10,000 סימולציות על ${tmData.sessionsUsed} ימים): יעד קודם ${(tmData.mc.p_target * 100).toFixed(1)}%, סטופ קודם ${(tmData.mc.p_stop * 100).toFixed(1)}%, פתוח בסגירה ${(tmData.mc.p_neither * 100).toFixed(1)}%, תוחלת ${tmData.mc.avg_R}R`,
    `- בקטסט היסטורי: הופעל ${tmData.history.triggered}/${tmData.history.sessions} ימים (${tmData.history.target} יעד, ${tmData.history.stop} סטופ, ממוצע ${tmData.history.avg_R ?? 'N/A'}R)`,
    `- גודל פוזיציה: ${sized.sizing?.qty || 0} מניות ($${sized.sizing?.notionalUsd || 0}), הפסד מקסימלי $${sized.sizing?.maxLossUsd || 0}`,
    newsData?.hasEarningsRisk ? `- ⚠️ אזהרת חדשות: כותרות דוחות כספיים (Earnings) פעילות על ${tmData.symbol}!` : '- חדשות: אין אינדיקציה מיידית לדוחות היום.',
  ].join('\n');

  const urls = ['/api/llm', 'https://alta-capital.avivashke95.workers.dev/api/llm'];
  let result = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'env_chat',
          system: 'אתה מנהל סיכונים קשוח ואובייקטיבי למסחר תוך-יומי. ענה בעברית ברורה, בלי מליצות ובלי הבטחות רווח.',
          messages: [{ role: 'user', content: prompt }],
          maxTokens: 350,
          temperature: 0.3,
        }),
      });
      const d = await res.json();
      if (d?.ok && d.text) {
        result = d;
        break;
      }
    } catch {
      // try next
    }
  }
  aiBusy = false;
  if (result) {
    aiOpinion = { text: result.text, provider: result.label || result.provider, model: result.model, ms: result.ms };
  } else {
    toast('בריכת ה־AI לא הגיבה כרגע — נסה שוב בעוד רגע', 'err');
  }
  scheduleRerender(ui);
}

function statusPill(status) {
  if (status === 'triggered') return tag('🟢 TRIGGERED · פריצה', 'ok');
  if (status === 'waiting') return tag('🟡 WAITING · ממתין', 'warn');
  if (status === 'expired') return tag('⚪ EXPIRED · סוף יום', '');
  return tag('שגיאה', 'err');
}

function verdictBannerStyle(tone) {
  if (tone === 'strong-positive' || tone === 'positive') {
    return { borderColor: 'rgba(34,197,94,0.45)', background: 'rgba(34,197,94,0.10)' };
  }
  if (tone === 'strong-negative' || tone === 'negative') {
    return { borderColor: 'rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.10)' };
  }
  return { borderColor: 'rgba(250,204,21,0.40)', background: 'rgba(250,204,21,0.08)' };
}

function renderScannerSection(ui) {
  const rows = scanData?.rows || [];
  const market = scanData?.market || getNyMarketStatus();

  return h('section', { class: 'card', id: 'dt-scanner' },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🔍 סורק ORB, VWAP וזמן כניסה (/trader-scanner + /trader-entry)' }),
        h('div', { class: 'small muted', text: `סריקה חיה על נרות 5 דקות אמיתיים מ־Yahoo Finance · שעון ניו יורק: ${market.hhmm} ET (${market.labelHe})` }),
      ),
      h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        h('button', {
          type: 'button',
          class: 'btn btn-primary btn-sm',
          disabled: scanLoading,
          onclick: () => runLiveScan(ui),
        }, scanLoading ? '⏳ סורק גרפים...' : '🔄 סרוק גרפים עכשיו'),
      ),
    ),

    // Controls row
    h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '12px', alignItems: 'flex-end' } },
      h('label', { class: 'small', style: { flex: '1 1 280px' } },
        'רשימת מניות לסריקה (עד 16 טיקרים):',
        h('input', {
          type: 'text',
          class: 'input',
          value: form.symbolsText,
          oninput: (e) => { form.symbolsText = e.target.value; },
          placeholder: 'TSLA, NVDA, AAPL, SPY, QQQ...',
          style: { width: '100%', marginTop: '4px' },
        }),
      ),
      h('label', { class: 'small' },
        'טווח פתיחה (OR):',
        h('select', {
          class: 'input',
          value: String(form.orMinutes),
          onchange: (e) => { form.orMinutes = Number(e.target.value) || 15; },
          style: { marginTop: '4px', display: 'block' },
        },
          h('option', { value: '5', text: '5 דקות' }),
          h('option', { value: '15', text: '15 דקות (ברירת מחדל)' }),
          h('option', { value: '30', text: '30 דקות' }),
        ),
      ),
      h('label', { class: 'small' },
        'סטאפ כניסה:',
        h('select', {
          class: 'input',
          value: form.setup,
          onchange: (e) => { form.setup = e.target.value; },
          style: { marginTop: '4px', display: 'block' },
        },
          h('option', { value: 'orb', text: 'ORB · פריצת טווח פתיחה' }),
          h('option', { value: 'vwap', text: 'VWAP · חצייה מעל VWAP' }),
        ),
      ),
    ),

    scanLoading && !rows.length
      ? notice('⏳ מושך נרות 5 דקות חיים מ־Yahoo Finance ומחשב טווחי פתיחה (ORB), נפח יחסי (RVOL) ו־VWAP...', 'info')
      : rows.length === 0
        ? notice('לחץ על "סרוק גרפים עכשיו" כדי לסרוק פריצות ORB בזמן אמת.', 'info')
        : h('div', { class: 'table-wrap', style: { marginTop: '14px' } },
            h('table', { class: 'tbl' },
              h('thead', {},
                h('tr', {},
                  h('th', { text: 'מניה' }),
                  h('th', { text: 'סטטוס כניסה' }),
                  h('th', { text: 'מחיר חי' }),
                  h('th', { text: 'טווח פתיחה (OR)' }),
                  h('th', { text: 'VWAP' }),
                  h('th', { text: 'RVOL' }),
                  h('th', { text: 'שינוי יומי' }),
                  h('th', { text: 'פעולה' }),
                ),
              ),
              h('tbody', {},
                ...rows.map((r) => h('tr', {},
                  h('td', {}, h('strong', { text: r.symbol }), h('div', { class: 'small muted', text: r.date || '' })),
                  h('td', {}, statusPill(r.status), r.entryTime ? h('div', { class: 'small muted', text: r.planningMode ? `תכנון ${r.entryTime}` : `נר ${r.entryTime}` }) : null),
                  h('td', { text: r.price ? `$${r.price.toFixed(2)}` : '—' }),
                  h('td', {},
                    r.openingRange
                      ? h('div', {},
                          h('span', { text: `$${r.openingRange.low.toFixed(2)} – $${r.openingRange.high.toFixed(2)}` }),
                          h('div', { class: 'small muted', text: `רוחב ${r.openingRange.widthPct}% · אמצע $${r.openingRange.mid.toFixed(2)}` }),
                        )
                      : '—',
                  ),
                  h('td', {}, r.vwap ? tag(`$${r.vwap.toFixed(2)}`, r.aboveVwap ? 'ok' : '') : '—'),
                  h('td', {}, r.rvol ? tag(`${r.rvol.toFixed(2)}x`, r.rvol >= 1.5 ? 'ok' : '') : '—'),
                  h('td', { style: { color: (r.dayChangePct || 0) >= 0 ? 'var(--ok)' : 'var(--bad)' }, text: r.dayChangePct != null ? `${r.dayChangePct >= 0 ? '+' : ''}${r.dayChangePct.toFixed(2)}%` : '—' }),
                  h('td', {},
                    h('button', {
                      type: 'button',
                      class: 'btn btn-sm btn-primary',
                      disabled: tmLoading,
                      onclick: () => runLiveTimeMachine(ui, r.symbol),
                    }, '⏳ מכונת זמן'),
                  ),
                )),
              ),
            ),
          ),
  );
}

function renderTimeMachineSection(ui) {
  const tm = tmData;
  const fanWrap = h('div', { style: { marginTop: '12px' } });
  if (tm?.ok) {
    fanWrap.innerHTML = buildTimeMachineFanSvg(tm);
  }

  return h('section', { class: 'card', id: 'dt-timemachine' },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '⏳ מכונת הזמן (10,000 סימולציות) + מתכנן יציאה (/trader-exit + /trader-timemachine)' }),
        h('div', { class: 'small muted', text: 'מריץ 10,000 הרצות מונטה-קרלו על נרות 5 דקות אמיתיים מ־60 ימי המסחר האחרונים של המניה + בקטסט היסטורי מלא לפני סיכון דולר אחד.' }),
      ),
      h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        h('button', {
          type: 'button',
          class: 'btn btn-primary btn-sm',
          disabled: tmLoading,
          onclick: () => runLiveTimeMachine(ui),
        }, tmLoading ? '⏳ מריץ 10,000 סימולציות...' : '⏳ הרץ מכונת זמן (10,000x)'),
        tm?.ok ? h('button', {
          type: 'button',
          class: 'btn btn-sm',
          disabled: aiBusy,
          onclick: () => askAiSecondOpinion(ui),
        }, aiBusy ? '🤖 מנתח...' : '✦ חוות דעת AI (בריכה חינמית)') : null,
      ),
    ),

    // Exit planner & Time Machine parameter bar
    h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '12px', alignItems: 'flex-end' } },
      h('label', { class: 'small' },
        'מניה:',
        h('input', {
          type: 'text',
          class: 'input',
          value: form.symbol,
          oninput: (e) => { form.symbol = e.target.value.toUpperCase().trim(); },
          style: { width: '90px', marginTop: '4px', display: 'block', textTransform: 'uppercase' },
        }),
      ),
      h('label', { class: 'small' },
        'חוק סטופ (Stop Rule):',
        h('select', {
          class: 'input',
          value: form.stopRule,
          onchange: (e) => { form.stopRule = e.target.value; },
          style: { marginTop: '4px', display: 'block' },
        },
          h('option', { value: 'or-mid', text: 'OR Midpoint (אמצע טווח פתיחה)' }),
          h('option', { value: 'or-low', text: 'OR Low (שפל טווח פתיחה)' }),
          h('option', { value: 'atr:1.5', text: 'ATR × 1.5' }),
          h('option', { value: 'pct:1.0', text: '1.0% מתחת לכניסה' }),
          h('option', { value: 'pct:1.5', text: '1.5% מתחת לכניסה' }),
        ),
      ),
      h('label', { class: 'small' },
        'יעד רווח (Target):',
        h('select', {
          class: 'input',
          value: form.targetRule,
          onchange: (e) => { form.targetRule = e.target.value; },
          style: { marginTop: '4px', display: 'block' },
        },
          h('option', { value: '1R', text: '1R (1× סיכון)' }),
          h('option', { value: '1.5R', text: '1.5R (מומלץ)' }),
          h('option', { value: '2R', text: '2R (2× סיכון)' }),
          h('option', { value: '3R', text: '3R (3× סיכון)' }),
        ),
      ),
      h('label', { class: 'small' },
        'שעת כניסה (ET):',
        h('select', {
          class: 'input',
          value: form.entryTime,
          onchange: (e) => { form.entryTime = e.target.value; },
          style: { marginTop: '4px', display: 'block' },
        },
          h('option', { value: '09:50', text: '09:50 ET' }),
          h('option', { value: '10:00', text: '10:00 ET' }),
          h('option', { value: '10:15', text: '10:15 ET (קלאסי)' }),
          h('option', { value: '10:30', text: '10:30 ET' }),
          h('option', { value: '11:00', text: '11:00 ET' }),
        ),
      ),
      h('label', { class: 'small' },
        'סגירה כפויה (Flat By):',
        h('input', {
          type: 'text',
          class: 'input',
          value: form.flatBy,
          oninput: (e) => { form.flatBy = e.target.value.trim(); },
          style: { width: '74px', marginTop: '4px', display: 'block' },
        }),
      ),
      h('label', { class: 'small' },
        'כניסה ידנית (אופציונלי):',
        h('input', {
          type: 'number',
          step: '0.01',
          class: 'input',
          value: form.customEntry,
          placeholder: 'אוטומטי',
          oninput: (e) => { form.customEntry = e.target.value; },
          style: { width: '96px', marginTop: '4px', display: 'block' },
        }),
      ),
      h('label', { class: 'small' },
        'סטופ ידני (אופציונלי):',
        h('input', {
          type: 'number',
          step: '0.01',
          class: 'input',
          value: form.customStop,
          placeholder: 'אוטומטי',
          oninput: (e) => { form.customStop = e.target.value; },
          style: { width: '96px', marginTop: '4px', display: 'block' },
        }),
      ),
    ),

    tmError ? notice(`⚠️ ${tmError}`, 'err') : null,

    !tm?.ok
      ? notice('בחר מניה מהסורק או הזן טיקר למעלה ולחץ "הרץ מכונת זמן (10,000x)" כדי לקבל סיכויי הצלחה אמיתיים, גרף מניפה ובקטסט של 60 ימי מסחר.', 'info')
      : h('div', { style: { marginTop: '14px' } },
          // Verdict box
          h('div', { class: 'card', style: { padding: '12px 14px', ...verdictBannerStyle(tm.verdict.tone) } },
            h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' } },
              h('div', {},
                h('strong', { style: { fontSize: '15px' }, text: `פסק דין מכונת הזמן (${tm.symbol}): ${tm.verdict.headline}` }),
                h('div', { class: 'small', style: { marginTop: '4px' }, text: tm.verdict.detailHe }),
              ),
              tag(`${tm.sessionsUsed} ימי מסחר אמיתיים · ${num(tm.mc.replays)} הרצות`, 'ok'),
            ),
          ),

          // KPI strip
          h('div', { class: 'kpis', style: { marginTop: '12px' } },
            kpi('יעד קודם (Target First)', `${(tm.mc.p_target * 100).toFixed(1)}%`, `יעד $${tm.plan.target.toFixed(2)} (${tm.plan.target_r}R)`),
            kpi('סטופ קודם (Stop First)', `${(tm.mc.p_stop * 100).toFixed(1)}%`, `סטופ $${tm.plan.stop.toFixed(2)} (-$${tm.plan.risk_per_share.toFixed(2)}/מניה)`),
            kpi('פתוח בסגירה (15:55 ET)', `${(tm.mc.p_neither * 100).toFixed(1)}%`, `ירוק בסגירה ${(tm.mc.p_green * 100).toFixed(1)}%`),
            kpi('תוחלת מונטה-קרלו (Avg R)', `${tm.mc.avg_R >= 0 ? '+' : ''}${tm.mc.avg_R}R`, `חציון סגירה $${tm.mc.median_close.toFixed(2)}`),
            kpi('היסטוריה אמיתית (60d)', `${tm.history.target}W / ${tm.history.stop}L / ${tm.history.close}C`, `הופעל ${tm.history.triggered}/${tm.history.sessions} ימים · Avg ${tm.history.avg_R != null ? (tm.history.avg_R >= 0 ? '+' : '') + tm.history.avg_R + 'R' : '—'}`),
          ),

          // Fan Chart SVG
          fanWrap,

          // AI Second Opinion Card (if requested)
          aiOpinion ? h('div', { class: 'card', style: { marginTop: '12px', borderColor: 'rgba(139,92,246,0.45)', background: 'rgba(139,92,246,0.08)' } },
            h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '6px' } },
              h('strong', { text: '✦ חוות דעת מנהל סיכונים AI (לפני ביצוע)' }),
              tag(`${aiOpinion.provider} · ${aiOpinion.model} (${aiOpinion.ms}ms)`, ''),
            ),
            h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: '1.55', fontSize: '13px' }, text: aiOpinion.text }),
          ) : null,

          // Historical Session Replay Table
          tm.history?.trades?.length
            ? h('details', { style: { marginTop: '12px' } },
                h('summary', { class: 'small', style: { cursor: 'pointer', fontWeight: '600' }, text: `📜 יומן בקטסט היסטורי אמיתי (${tm.history.triggered} ימי מסחר שבהם כלל ה־ORB הופעל על ${tm.symbol})` }),
                h('div', { class: 'table-wrap', style: { marginTop: '8px' } },
                  h('table', { class: 'tbl' },
                    h('thead', {},
                      h('tr', {},
                        h('th', { text: 'תאריך' }),
                        h('th', { text: 'שעת פריצה' }),
                        h('th', { text: 'כניסה' }),
                        h('th', { text: 'סטופ' }),
                        h('th', { text: 'יעד' }),
                        h('th', { text: 'תוצאה' }),
                        h('th', { text: 'R' }),
                      ),
                    ),
                    h('tbody', {},
                      ...tm.history.trades.slice(0, 20).map((t) => h('tr', {},
                        h('td', { text: t.date }),
                        h('td', { text: t.time }),
                        h('td', { text: `$${t.entry.toFixed(2)}` }),
                        h('td', { text: `$${t.stop.toFixed(2)}` }),
                        h('td', { text: `$${t.target.toFixed(2)}` }),
                        h('td', {}, t.outcome === 'target' ? tag('🎯 יעד', 'ok') : t.outcome === 'stop' ? tag('🛑 סטופ', 'err') : tag('⏰ סגירה', '')),
                        h('td', { style: { color: t.R >= 0 ? 'var(--ok)' : 'var(--bad)', fontWeight: '600' }, text: `${t.R >= 0 ? '+' : ''}${t.R}R` }),
                      )),
                    ),
                  ),
                ),
              )
            : null,
        ),
  );
}

function renderRiskAndBrokerSection(ui, dt) {
  const val = computeDayTraderValuation(dt);
  const activePlan = tmData?.ok ? tmData.plan : (scanData?.rows?.find((r) => r.plan)?.plan || null);
  const sized = activePlan ? sizeDayTradeBracket(activePlan, dt.config, dt.cash) : null;
  const risk = sized?.order ? checkDayTradeRisk(sized.order, dt, { ignoreMarketWindow: form.ignoreWindowForPaper }) : null;

  return h('section', { class: 'card', id: 'dt-risk-broker' },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🛡️ חומת סיכונים (11 שערים), כרטיס פקודה ותיק נייר Day Trader ($5,000)' }),
        h('div', { class: 'small muted', text: 'אף פקודה לא מבוצעת בלי Risk PASS + אישור מפורש שלך (Paper כברירת מחדל). סטופ, יעד ו־15:55 ET נאכפים אוטומטית.' }),
      ),
      h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        h('button', {
          type: 'button',
          class: 'btn btn-sm',
          disabled: marksBusy,
          onclick: () => refreshOpenPositionMarks(ui),
        }, marksBusy ? '⏳ מעדכן...' : '📡 עדכן מחירי אמת'),
        val.openCount > 0 ? h('button', {
          type: 'button',
          class: 'btn btn-sm',
          style: { borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' },
          onclick: () => {
            for (const p of val.openList) {
              closeDayTradePosition(dt, p.symbol, p.markPrice, 'manual_flatten_all');
            }
            store.save?.();
            toast('כל הפוזיציות התוך-יומיות נסגרו (Flatten All)');
            ui.rerender();
          },
        }, '🛑 סגור הכל (Flatten)') : null,
        h('button', {
          type: 'button',
          class: 'btn btn-sm',
          onclick: () => {
            if (!confirm('לאפס את חשבון הנייר של Day Trader בחזרה ל־$5,000?')) return;
            store.state.dayTrader = createFreshDayTraderState(dt.config.budget || 5000);
            store.save?.();
            toast('חשבון הנייר של Day Trader אופס');
            ui.rerender();
          },
        }, '↺ אפס חשבון נייר'),
      ),
    ),

    // Paper Account KPIs
    h('div', { class: 'kpis', style: { marginTop: '12px' } },
      kpi('שווי חשבון Day Trader', money(val.equity), `${val.totalReturnPct >= 0 ? '+' : ''}${val.totalReturnPct.toFixed(2)}% מ־${money(val.initial)}`),
      kpi('מזומן זמין', money(val.cash), `כרית ביטחון ${dt.config.cash_buffer_pct}% (${money(val.equity * dt.config.cash_buffer_pct / 100)})`),
      kpi('רווח/הפסד מצטבר', `${val.totalPnl >= 0 ? '+' : ''}${money(val.totalPnl)}`, `ממומש ${money(val.realizedPnl)} · פתוח ${money(val.unrealizedPnl)}`),
      kpi('פוזיציות פתוחות / סגורות', `${val.openCount} פתוחות / ${val.closedCount} סגורות`, `אחוז הצלחה ${val.winRate}% · ממוצע ${val.avgR >= 0 ? '+' : ''}${val.avgR}R`),
    ),

    // Risk budget quick settings
    h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '12px', alignItems: 'flex-end', padding: '10px', borderRadius: '8px', background: 'rgba(255,255,255,0.025)' } },
      h('label', { class: 'small' },
        'הפסד מקסימלי לעסקה ($):',
        h('input', {
          type: 'number',
          class: 'input',
          value: String(dt.config.max_loss_per_trade_usd),
          onchange: (e) => { dt.config.max_loss_per_trade_usd = Math.max(5, Number(e.target.value) || 50); store.save?.(); ui.rerender(); },
          style: { width: '84px', marginTop: '4px', display: 'block' },
        }),
      ),
      h('label', { class: 'small' },
        'תקרת הפסד יומי ($):',
        h('input', {
          type: 'number',
          class: 'input',
          value: String(dt.config.max_daily_loss_usd),
          onchange: (e) => { dt.config.max_daily_loss_usd = Math.max(10, Number(e.target.value) || 150); store.save?.(); ui.rerender(); },
          style: { width: '84px', marginTop: '4px', display: 'block' },
        }),
      ),
      h('label', { class: 'small' },
        'מקס׳ עסקאות ביום:',
        h('input', {
          type: 'number',
          class: 'input',
          value: String(dt.config.max_trades_per_day),
          onchange: (e) => { dt.config.max_trades_per_day = Math.max(1, Number(e.target.value) || 3); store.save?.(); ui.rerender(); },
          style: { width: '70px', marginTop: '4px', display: 'block' },
        }),
      ),
      h('label', { class: 'small', style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } },
        h('input', {
          type: 'checkbox',
          checked: !!dt.config.pdt_guard,
          onchange: (e) => { dt.config.pdt_guard = e.target.checked; store.save?.(); ui.rerender(); },
        }),
        'PDT Guard (מקס׳ 3 עסקאות ב־5 ימים)',
      ),
      h('label', { class: 'small', style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } },
        h('input', {
          type: 'checkbox',
          checked: !!form.ignoreWindowForPaper,
          onchange: (e) => { form.ignoreWindowForPaper = e.target.checked; ui.rerender(); },
        }),
        'אפשר תרגול Paper מחוץ לשעות ניו יורק',
      ),
    ),

    // Active Broker Ticket + 11-Gate Risk Firewall
    activePlan && sized?.order && risk
      ? h('div', { class: 'grid2', style: { marginTop: '14px', gap: '14px' } },
          // Left: Broker Ticket (Plain-language human confirmation gate)
          h('div', { class: 'card', style: { borderColor: risk.passed ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)' } },
            h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'center' } },
              h('strong', { text: `🎟️ כרטיס פקודת Bracket — ${sized.order.symbol}` }),
              risk.passed ? tag('RISK PASS · מוכן לאישור', 'ok') : tag('RISK BLOCK · חסום', 'err'),
            ),
            h('div', { style: { marginTop: '10px', lineHeight: '1.7', fontSize: '13.5px' } },
              h('div', {}, `קנייה (Paper): `, h('strong', { text: `${sized.order.qty} מניות ${sized.order.symbol}` }), ` ב־$${sized.order.limit_price.toFixed(2)} (שווי $${sized.order.notional_usd.toLocaleString()})`),
              h('div', {}, `🛑 Stop-Loss: `, h('strong', { style: { color: 'var(--bad)' }, text: `$${sized.order.stop_loss_stop_price.toFixed(2)}` }), ` · הפסד מקסימלי: `, h('strong', { text: `$${sized.order.max_loss_usd.toFixed(2)}` })),
              h('div', {}, `🎯 Take-Profit: `, h('strong', { style: { color: 'var(--ok)' }, text: `$${sized.order.take_profit_limit_price.toFixed(2)}` }), ` · רווח יעד: `, h('strong', { text: `+$${sized.order.max_gain_usd.toFixed(2)} (${sized.order.reward_risk}R)` })),
              h('div', { class: 'small muted', text: `⏰ סגירה כפויה: ${sized.order.flat_by} ET · חותמת פקודה: ${sized.order.fingerprint}` }),
            ),
            risk.reasons.length
              ? notice(`חסימת סיכון: ${risk.reasons.join(' | ')}`, 'err')
              : null,
            h('div', { class: 'row', style: { gap: '8px', marginTop: '12px', flexWrap: 'wrap' } },
              h('button', {
                type: 'button',
                class: 'btn btn-primary',
                disabled: !risk.passed || !sized.ok,
                onclick: () => {
                  const res = executeApprovedDayTrade(dt, sized.order, risk);
                  if (!res.ok) {
                    toast(res.error, 'err');
                  } else {
                    store.save?.();
                    toast(`✅ בוצעה פקודת נייר מאושרת: ${sized.order.qty} ${sized.order.symbol} @ $${res.fillPrice} (SL $${sized.order.stop_loss_stop_price} / TP $${sized.order.take_profit_limit_price})`);
                  }
                  ui.rerender();
                },
              }, '✅ YES — אשר ושגר פקודת נייר'),
              h('button', {
                type: 'button',
                class: 'btn btn-sm',
                onclick: () => {
                  dt.ticketsLog.unshift({
                    at: Date.now(),
                    date: activePlan.date,
                    symbol: sized.order.symbol,
                    action: 'DECLINED_BY_USER',
                    qty: sized.order.qty,
                    price: sized.order.limit_price,
                    fingerprint: sized.order.fingerprint,
                  });
                  store.save?.();
                  toast(`פקודה על ${sized.order.symbol} נדחתה ונרשמה ביומן`);
                  ui.rerender();
                },
              }, '✕ דחה פקודה'),
            ),
          ),

          // Right: 11 Risk Gates Checklist
          h('div', { class: 'card' },
            h('strong', { text: '🛡️ פירוט 11 שערי חומת הסיכונים (/trader-risk)' }),
            h('div', { style: { marginTop: '8px', display: 'grid', gap: '5px' } },
              ...risk.gates.map((g) => h('div', { class: 'row', style: { justifyContent: 'space-between', fontSize: '12px', padding: '4px 6px', borderRadius: '6px', background: 'rgba(255,255,255,0.02)' } },
                h('span', { text: g.label }),
                h('span', { class: 'row', style: { gap: '6px', alignItems: 'center' } },
                  h('span', { class: 'muted', text: g.detail }),
                  g.status === 'PASS' ? tag('PASS', 'ok') : g.status === 'WARN' ? tag('WARN', 'warn') : tag('BLOCK', 'err'),
                ),
              )),
            ),
          ),
        )
      : notice('הרץ קודם את הסורק או מכונת הזמן כדי לייצר כרטיס פקודת Bracket מותאם סיכון.', 'info'),

    // Open Positions Table
    h('div', { style: { marginTop: '16px' } },
      h('h3', { text: `📌 פוזיציות תוך-יומיות פתוחות (${val.openCount})` }),
      val.openCount === 0
        ? h('div', { class: 'small muted', text: 'אין פוזיציות פתוחות כרגע. פוזיציה נפתחת רק אחרי אישור מפורש שלך בכרטיס הפקודה.' })
        : h('div', { class: 'table-wrap', style: { marginTop: '8px' } },
            h('table', { class: 'tbl' },
              h('thead', {},
                h('tr', {},
                  h('th', { text: 'מניה' }),
                  h('th', { text: 'כמות' }),
                  h('th', { text: 'כניסה' }),
                  h('th', { text: 'מחיר שוק' }),
                  h('th', { text: 'סטופ / יעד' }),
                  h('th', { text: 'רווח/הפסד' }),
                  h('th', { text: 'סגירה' }),
                ),
              ),
              h('tbody', {},
                ...val.openList.map((p) => h('tr', {},
                  h('td', {}, h('strong', { text: p.symbol }), h('div', { class: 'small muted', text: `Flat ${p.flatBy} ET` })),
                  h('td', { text: String(p.qty) }),
                  h('td', { text: `$${p.entry.toFixed(2)}` }),
                  h('td', { text: `$${p.markPrice.toFixed(2)}` }),
                  h('td', {}, tag(`SL $${p.stop.toFixed(2)}`, 'err'), ' ', tag(`TP $${p.target.toFixed(2)}`, 'ok')),
                  h('td', { style: { color: p.unrealizedPnl >= 0 ? 'var(--ok)' : 'var(--bad)', fontWeight: '600' }, text: `${p.unrealizedPnl >= 0 ? '+' : ''}${money(p.unrealizedPnl)} (${p.currentR >= 0 ? '+' : ''}${p.currentR}R)` }),
                  h('td', {},
                    h('button', {
                      type: 'button',
                      class: 'btn btn-sm',
                      onclick: () => {
                        closeDayTradePosition(dt, p.symbol, p.markPrice, 'manual_close');
                        store.save?.();
                        toast(`נסגרה פוזיציה ${p.symbol} ב־$${p.markPrice}`);
                        ui.rerender();
                      },
                    }, 'סגור עכשיו'),
                  ),
                )),
              ),
            ),
          ),
    ),

    // Closed Trades Journal
    dt.trades.length
      ? h('div', { style: { marginTop: '16px' } },
          h('h3', { text: `📒 יומן עסקאות סגורות (${dt.trades.length})` }),
          h('div', { class: 'table-wrap', style: { marginTop: '8px' } },
            h('table', { class: 'tbl' },
              h('thead', {},
                h('tr', {},
                  h('th', { text: 'תאריך' }),
                  h('th', { text: 'מניה' }),
                  h('th', { text: 'כמות' }),
                  h('th', { text: 'כניסה → יציאה' }),
                  h('th', { text: 'סיבת סגירה' }),
                  h('th', { text: 'P&L / R' }),
                ),
              ),
              h('tbody', {},
                ...dt.trades.slice(0, 20).map((t) => h('tr', {},
                  h('td', { text: t.date }),
                  h('td', {}, h('strong', { text: t.symbol })),
                  h('td', { text: String(t.qty) }),
                  h('td', { text: `$${t.entry.toFixed(2)} → $${t.exit.toFixed(2)}` }),
                  h('td', {}, tag(t.reason, t.reason === 'target' ? 'ok' : t.reason === 'stop' ? 'err' : '')),
                  h('td', { style: { color: t.pnl >= 0 ? 'var(--ok)' : 'var(--bad)', fontWeight: '600' }, text: `${t.pnl >= 0 ? '+' : ''}${money(t.pnl)} (${t.R >= 0 ? '+' : ''}${t.R}R)` }),
                )),
              ),
            ),
          ),
        )
      : null,
  );
}

function renderIntelAndSkillsSection(ui) {
  const sym = form.symbol || 'TSLA';
  const newsItems = newsData?.items || [];
  const filings = congressData?.filings || [];

  return h('section', { class: 'card', id: 'dt-intel-skills' },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: `📰 חדשות 8-K, דוחות XBRL, קונגרס ו־11 מיומנויות Day Trader (${sym})` }),
        h('div', { class: 'small muted', text: 'מודיעין לפני כניסה: /trader-news + /trader-analyst + /trader-pelosi + מיפוי מלא של כל 11 מיומנויות Claude Day Trader v2.' }),
      ),
      h('button', {
        type: 'button',
        class: 'btn btn-sm',
        disabled: newsLoading || analystLoading,
        onclick: () => { loadSymbolIntel(ui, sym); loadCongressOnce(ui, true); },
      }, newsLoading ? '⏳ טוען...' : `🔄 רענן מודיעין ל־${sym}`),
    ),

    newsData?.hasEarningsRisk
      ? notice(`⚠️ אזהרת Earnings על ${sym}: זוהו כותרות דוחות כספיים פעילות! במסחר תוך-יומי ודא סגירה לפני תום המסחר (15:55 ET) כדי להימנע מסיכון גאפ לילה.`, 'warn')
      : null,

    h('div', { class: 'grid2', style: { marginTop: '12px', gap: '14px' } },
      // Breaking News
      h('div', { class: 'card' },
        h('strong', { text: `📰 כותרות וקטליסטים חיים — ${sym} (/trader-news)` }),
        newsItems.length === 0
          ? h('div', { class: 'small muted', style: { marginTop: '8px' }, text: newsLoading ? 'טוען כותרות...' : 'לחץ "רענן מודיעין" לטעינת כותרות חיות.' })
          : h('div', { style: { marginTop: '8px', display: 'grid', gap: '8px' } },
              ...newsItems.slice(0, 6).map((it) => h('div', { style: { paddingBottom: '6px', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
                h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginBottom: '3px' } },
                  ...(it.tags || []).map((t) => tag(t, t === 'earnings' || t === 'offering' ? 'warn' : 'ok')),
                  h('span', { class: 'small muted', text: it.publishedAt ? timeAgo(it.publishedAt) : '' }),
                ),
                h('a', { href: it.link || '#', target: '_blank', rel: 'noopener', style: { fontSize: '12.5px' }, text: it.title }),
              )),
            ),
      ),

      // XBRL Earnings Analyst + Congress PTR
      h('div', { class: 'card' },
        h('strong', { text: `📊 דוחות SEC XBRL (${sym}) + קונגרס (/trader-analyst + /trader-pelosi)` }),
        analystData?.ok
          ? h('div', { class: 'kpis', style: { marginTop: '8px' } },
              kpi('צמיחת הכנסות YoY', analystData.metrics?.revenueGrowthYoY != null ? `${analystData.metrics.revenueGrowthYoY.toFixed(1)}%` : '—'),
              kpi('שולי רווח תפעולי', analystData.metrics?.operatingMargin != null ? `${analystData.metrics.operatingMargin.toFixed(1)}%` : '—'),
              kpi('EPS TTM', analystData.metrics?.epsTtm != null ? `$${analystData.metrics.epsTtm.toFixed(2)}` : '—'),
            )
          : h('div', { class: 'small muted', style: { marginTop: '6px' }, text: analystLoading ? 'מושך XBRL מ־SEC EDGAR...' : 'נתוני XBRL נטענים אוטומטית בהרצת מכונת הזמן.' }),

        h('div', { style: { marginTop: '12px' } },
          h('strong', { class: 'small', text: `🦅 דיווחי קונגרס אחרונים (${filings.length}):` }),
          filings.length === 0
            ? h('div', { class: 'small muted', style: { marginTop: '4px' }, text: congressLoading ? 'טוען דיווחי House Clerk...' : 'לא נטענו דיווחי קונגרס עדיין.' })
            : h('div', { style: { marginTop: '6px', display: 'grid', gap: '4px' } },
                ...filings.slice(0, 5).map((f) => h('div', { class: 'small', style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } },
                  h('span', { text: `${f.member || f.name || 'חבר קונגרס'} (${f.state || f.party || 'US'})` }),
                  h('span', { class: 'muted', text: f.filingDate || f.date || '' }),
                )),
              ),
        ),
      ),
    ),

    // All 11 Day Trader Skills Grid
    h('div', { style: { marginTop: '16px' } },
      h('h3', { text: '🧩 כל 11 מיומנויות Claude Day Trader Skill v2 (מוטמעות במלואן)' }),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '10px', marginTop: '10px' } },
        ...DAY_TRADER_SKILLS.map((sk) => h('div', { class: 'card', style: { padding: '10px 12px', margin: 0 } },
          h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'center' } },
            h('strong', { style: { fontSize: '13px' }, text: `${sk.icon} ${sk.name}` }),
            tag('פעיל', 'ok'),
          ),
          h('div', { class: 'small muted', style: { marginTop: '4px', lineHeight: '1.45' }, text: sk.desc }),
          h('code', { class: 'small', style: { display: 'inline-block', marginTop: '6px', opacity: 0.75 }, text: `/${sk.id}` }),
        )),
      ),
    ),
  );
}

export function renderDayTrader(ui) {
  const dt = ensureDayTraderState(store.state);
  const market = getNyMarketStatus();

  // Trigger initial live scan & Congress feed once on first visit
  if (!scanAttempted && !scanLoading) runLiveScan(ui);
  if (!congressAttempted && !congressLoading) loadCongressOnce(ui);

  return h('div', { class: 'stack' },
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: `אינטגרציה מלאה · ${DAY_TRADER_REPO.owner}/${DAY_TRADER_REPO.repo} (${DAY_TRADER_REPO.license})` }),
        h('h1', { text: '⚡ Claude Day Trader Skill (v2) — מכונת זמן, סורק ORB וחומת סיכונים' }),
        h('div', { class: 'small muted', text: '11 מיומנויות מסחר תוך-יומי על נתוני אמת (Yahoo 5m + SEC EDGAR + House Clerk): סורק ORB, מכונת זמן של 10,000 סימולציות, 11 שערי סיכון וכרטיס אישור אנושי לפני כל עסקה.' }),
      ),
      h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        tag(`ניו יורק ${market.hhmm} ET · ${market.labelHe}`, market.phase === 'open' ? 'ok' : ''),
        h('a', { class: 'btn btn-sm', href: DAY_TRADER_REPO.url, target: '_blank', rel: 'noopener' }, 'GitHub מקורי ↗'),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => ui.go('trader-skill') }, '🧪 Trader-Skill v1 ($1,000)'),
      ),
    ),

    renderScannerSection(ui),
    renderTimeMachineSection(ui),
    renderRiskAndBrokerSection(ui, dt),
    renderIntelAndSkillsSection(ui),
  );
}
