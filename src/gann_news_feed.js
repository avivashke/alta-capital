// Gann Times — a news-style forecast feed for the Gann module.
// Turns the integral proof's multi-horizon turning-point windows into a readable
// "front page": lead story, secondary briefs, technical context, and a *tentative*
// correspondence to fundamental events (earnings season, FOMC/CPI, market holidays,
// geopolitical risk) plus the prediction-market consensus when it is available.

import { h, tag } from './ui.js';
import { gateWindows } from './gann_gate.js';
import { getCachedPredictions, fetchPredictionMarkets } from './prediction_markets.js';
import { groupAssetCatalog, assetLabel } from './market.js';

const DAY_MS = 86400000;

const feedState = {
  horizon: '6M',
  expanded: {}, // windowKey -> bool
};

const HORIZONS = [
  { key: '1M', label: 'חודש' },
  { key: '6M', label: 'חצי שנה' },
  { key: '1Y', label: 'שנה' },
  { key: 'MULTI_Y', label: '2–5 שנים' },
];

const FOMC_2026 = [
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17',
  '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
];

const MARKET_HOLIDAYS = [
  { date: '2026-12-25', label: 'חג המולד — וול סטריט סגור', icon: '🎄' },
  { date: '2027-01-01', label: 'ראש השנה האזרחי — וול סטריט סגור', icon: '🎉' },
  { date: '2027-01-18', label: 'יום מרטין לותר קינג — וול סטריט סגור', icon: '🕊️' },
  { date: '2027-02-15', label: 'יום הנשיאים — וול סטריט סגור', icon: '🏛️' },
  { date: '2027-03-26', label: 'יום שישי הטוב — וול סטריט סגור', icon: '✝️' },
  { date: '2027-05-31', label: 'יום הזיכרון — וול סטריט סגור', icon: '🎖️' },
  { date: '2027-06-18', label: 'Juneteenth — וול סטריט סגור', icon: '✊' },
  { date: '2027-07-05', label: 'יום העצמאות (נדחה) — וול סטריט סגור', icon: '🇺🇸' },
  { date: '2027-09-06', label: 'יום העבודה — וול סטריט סגור', icon: '🛠️' },
  { date: '2027-11-25', label: 'חג ההודיה — וול סטריט סגור', icon: '🦃' },
];

const ISRAEL_HOLIDAYS = [
  { date: '2027-04-22', label: 'פסח — בורסת ת״א סגורה (משוער)', icon: '🍷' },
  { date: '2027-05-12', label: 'יום העצמאות — בורסת ת״א סגורה (משוער)', icon: '🇮🇱' },
  { date: '2027-10-02', label: 'ראש השנה — בורסת ת״א סגורה (משוער)', icon: '🍎' },
  { date: '2027-10-11', label: 'יום כיפור — בורסת ת״א סגורה (משוער)', icon: '🕯️' },
];

const CRYPTO_EVENTS = [
  { date: '2028-04-20', label: 'חציית ביטקוין (Halving) — מחזור 2028 (משוער)', icon: '⛏️' },
  { date: '2027-01-10', label: 'חלון אישור ETF אמריקאי חדש (עונתי, משוער)', icon: '📈' },
];

function tsOf(dateStr) {
  if (!dateStr) return NaN;
  const iso = String(dateStr).slice(0, 10);
  const ts = new Date(`${iso}T12:00:00Z`).getTime();
  return Number.isFinite(ts) ? ts : NaN;
}

function fmtHebDate(ts, { withYear = true } = {}) {
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleDateString('he-IL', { day: '2-digit', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

function daysFromNow(ts) {
  if (!Number.isFinite(ts)) return null;
  return Math.round((ts - Date.now()) / DAY_MS);
}

function isStockLike(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (/USDT|USD$|-USD|^W?BTC|^ETH|^SOL|^XRP|^DOGE|^ADA|^BNB/.test(s)) return false;
  if (/=X$|=F$|^\^/.test(s)) return false;
  return /^[A-Z]{1,5}(\.TA)?$/.test(s) || /\.TA$/.test(s);
}

function isIsraelSymbol(symbol) {
  return /\.TA$/.test(String(symbol || '').toUpperCase());
}

function isCryptoSymbol(symbol) {
  return /USDT$|^BTC|^ETH|^SOL|^XRP|^DOGE|^ADA|^BNB/.test(String(symbol || '').toUpperCase());
}

/**
 * Tentative fundamental calendar: only *approximate* windows, clearly labelled as
 * such. Everything here is a risk/attention marker for a Gann time window, never a
 * claim about what will happen.
 */
export function buildFundamentalCalendar(symbol, { monthsAhead = 16 } = {}) {
  const now = Date.now();
  const horizonEnd = now + monthsAhead * 30 * DAY_MS;
  const events = [];
  const push = (ev) => {
    const ts = tsOf(ev.date);
    if (!Number.isFinite(ts) || ts < now - 3 * DAY_MS || ts > horizonEnd) return;
    events.push({ ...ev, ts });
  };

  // Earnings seasons (stocks / ETFs): roughly 6 weeks after each quarter end.
  if (isStockLike(symbol)) {
    const seasonStarts = ['01-12', '04-12', '07-12', '10-12'];
    for (let y = new Date().getFullYear(); y <= new Date().getFullYear() + 2; y++) {
      for (const md of seasonStarts) {
        push({
          date: `${y}-${md}`,
          label: 'פתיחת עונת הדוחות הרבעונית (משוער)',
          icon: '📊',
          category: 'earnings',
          note: `בשבועות אלה מתפרסמות עיקר תוצאות הרבעון של ${symbol} ושל הסקטור. תנודתיות מוגברת ופערי מחיר (Gaps) אופייניים, ולעיתים נקודת מפנה של גאן נופלת בדיוק ביום דוח.`,
        });
      }
    }
  }

  // FOMC decisions + CPI prints (approximate).
  for (const d of FOMC_2026) {
    push({
      date: d,
      label: 'החלטת ריבית של הפד (FOMC)',
      icon: '🏦',
      category: 'macro',
      note: 'אירוע המאקרו המשפיע ביותר על תמחור סיכון. לעיתים קרובות יוצר מפנה מקומי — שווה להצליב עם חלון מפנה של גאן.',
    });
  }
  for (let m = 0; m < 16; m++) {
    const d = new Date(Date.UTC(now ? new Date().getUTCFullYear() : 2026, new Date().getUTCMonth() + m, 12));
    push({
      date: d.toISOString().slice(0, 10),
      label: 'פרסום מדד המחירים לצרכן בארה״ב (CPI, משוער)',
      icon: '📈',
      category: 'macro',
      note: 'נתון אינפלציה חודשי — משפיע ישירות על תשואות האג״ח ועל תיאבון הסיכון. התאריך משוער (בדרך כלל סביב ה-10–15 בחודש).',
    });
  }

  for (const hol of MARKET_HOLIDAYS) push({ ...hol, category: 'holiday', note: 'סגירת מסחר דקה בנפח ובנזילות — פריצות/כשלים קרובים לחג נוטים להיות פחות אמינים.' });
  if (isIsraelSymbol(symbol)) {
    for (const hol of ISRAEL_HOLIDAYS) push({ ...hol, category: 'holiday', note: 'סגירת בורסת ת״א — נזילות דקה לפני ואחרי החג.' });
  }
  if (isCryptoSymbol(symbol)) {
    for (const ev of CRYPTO_EVENTS) push({ ...ev, category: 'macro', note: 'אירוע מבני היסטורי בקצב מחזורי — משמש כעוגן מחזורי ארוך טווח.' });
  }

  // Ongoing geopolitical / war risk — no fixed date, always flagged as active watch.
  events.push({
    date: null,
    ts: NaN,
    label: 'מעקב מתמשך: מלחמות, מתיחות גיאופוליטית וסנקציות',
    icon: '⚔️',
    category: 'geopolitics',
    note: 'אירועי פתע (מלחמה, תקיפה, סנקציות, אמברגו) אינם מתוזמנים ולכן אינם מופיעים ביומן. הם נוטים לקדם או לבטל נקודות מפנה של גאן — יש להתייחס אליהם כסיכון פעיל בכל חלון תחזית.',
  });

  return events.sort((a, b) => (Number.isFinite(a.ts) ? a.ts : Infinity) - (Number.isFinite(b.ts) ? b.ts : Infinity));
}

function parseWindowRange(windowRange, fallbackDate) {
  const text = String(windowRange || '');
  const parts = text.split('→').map((s) => s.trim()).filter(Boolean);
  const start = tsOf(parts[0] || fallbackDate);
  const end = tsOf(parts[1] || parts[0] || fallbackDate);
  if (!Number.isFinite(start)) return null;
  return { start, end: Number.isFinite(end) ? end : start };
}

function hookEventsToWindow(range, calendar, { toleranceDays = 12 } = {}) {
  if (!range) return [];
  const hooks = [];
  for (const ev of calendar) {
    if (!Number.isFinite(ev.ts)) continue;
    const distance = ev.ts < range.start ? (range.start - ev.ts) / DAY_MS : ev.ts > range.end ? (ev.ts - range.end) / DAY_MS : 0;
    if (distance > toleranceDays) continue;
    hooks.push({
      ...ev,
      distanceDays: Math.round(distance),
      affinity: distance <= 3 ? 'גבוהה' : distance <= 7 ? 'בינונית' : 'נמוכה',
    });
  }
  return hooks.sort((a, b) => a.distanceDays - b.distanceDays).slice(0, 3);
}

function directionOfWindow(win, currentPrice) {
  const resistance = Number(win.projectedResistance || 0);
  const support = Number(win.projectedSupport || 0);
  const upDist = resistance && currentPrice ? ((resistance - currentPrice) / currentPrice) * 100 : 0;
  const downDist = support && currentPrice ? ((support - currentPrice) / currentPrice) * 100 : 0;
  if (Math.abs(upDist) >= Math.abs(downDist)) {
    return { dir: 'up', pct: upDist, label: 'מטרה עולה', tone: 'live' };
  }
  return { dir: 'down', pct: downDist, label: 'מטרה יורדת', tone: 'red' };
}

function headlineFor(win, symbol, currentPrice) {
  const dir = directionOfWindow(win, currentPrice);
  const zone = dir.dir === 'up' ? win.projectedResistance : win.projectedSupport;
  const days = win.aheadDays;
  const scaleWord = win.scale === 'major' ? 'מפנה גדול' : 'מפנה משני';
  const verb = dir.dir === 'up' ? 'בדרך לאזור' : 'בסיכון לרדת לאזור';
  return `${symbol} ${verb} ${zone ? zone.toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—'} · ${scaleWord} בעוד ${days} יום`;
}

function confidencePill(pct) {
  const tone = pct >= 75 ? '#2ecc71' : pct >= 60 ? '#f2cc60' : '#93c5fd';
  return h('span', {
    class: 'mono',
    style: {
      display: 'inline-flex', alignItems: 'center', gap: '6px',
      padding: '2px 9px', borderRadius: '999px', fontSize: '11.5px',
      border: `1px solid ${tone}55`, color: tone, background: 'rgba(9,15,26,0.7)',
    },
  },
    h('span', { style: { width: '6px', height: '6px', borderRadius: '50%', background: tone } }),
    `ביטחון ${pct}%`,
  );
}

function miniPathSvg(win, currentPrice, color) {
  const target = Number(win.projectedResistance || currentPrice || 0);
  const support = Number(win.projectedSupport || currentPrice || 0);
  const lo = Math.min(currentPrice || 0, support || target) * 0.999;
  const hi = Math.max(currentPrice || 0, target) * 1.001;
  const span = Math.max(1e-6, hi - lo);
  const y = (v) => 46 - ((v - lo) / span) * 38;
  const endY = y(target);
  return h('svg', {
    viewBox: '0 0 240 56',
    width: '100%',
    height: '56',
    style: { display: 'block', marginTop: '4px' },
    'aria-label': 'מסלול מחיר משוער לחלון הזמן',
  },
    h('line', { x1: 4, y1: y(currentPrice), x2: 236, y2: y(currentPrice), stroke: '#334155', 'stroke-dasharray': '3 4', 'stroke-width': 1 }),
    h('path', {
      d: `M 6 ${y(currentPrice)} C 70 ${y(currentPrice) * 0.98}, 150 ${endY * 1.02}, 226 ${endY}`,
      fill: 'none',
      stroke: color,
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
    }),
    h('circle', { cx: 226, cy: endY, r: 4, fill: color }),
    h('text', { x: 8, y: 12, fill: '#64748b', 'font-size': '9' }, 'עכשיו'),
    h('text', { x: 190, y: endY > 24 ? endY - 8 : endY + 14, fill: color, 'font-size': '9.5' }, `יעד ${Math.round(target).toLocaleString('en-US')}`),
  );
}

function eventChip(ev) {
  const icon = ev.icon || '•';
  const when = Number.isFinite(ev.ts) ? fmtHebDate(ev.ts, { withYear: false }) : 'מתמשך';
  const dist = Number.isFinite(ev.ts) ? ` · ${ev.distanceDays === 0 ? 'בתוך החלון' : `±${ev.distanceDays} ימים`}` : '';
  return h('div', {
    style: {
      display: 'flex', gap: '8px', alignItems: 'flex-start',
      padding: '7px 9px', borderRadius: '8px',
      background: 'rgba(15, 23, 42, 0.75)',
      border: '1px solid rgba(148, 163, 184, 0.18)',
      flex: '1 1 220px', minWidth: '200px',
    },
    title: ev.note,
  },
    h('span', { style: { fontSize: '15px', lineHeight: 1.1 }, text: icon }),
    h('div', { style: { minWidth: 0 } },
      h('div', { style: { fontSize: '12px', color: '#e2e8f0', fontWeight: '600', lineHeight: 1.35 }, text: ev.label }),
      h('div', { class: 'tiny muted', text: `${when}${dist} · התאמה ${ev.affinity}` }),
    ),
  );
}

function leadStory(win, { symbol, currentPrice, calendar, predictions, horizonLabel }) {
  const dir = directionOfWindow(win, currentPrice);
  const color = dir.dir === 'down' ? '#f05b5b' : '#2ecc71';
  const hooks = hookEventsToWindow(parseWindowRange(win.windowRange, win.date), calendar);
  const predLine = predictions?.consensus ? predictions.consensus.summary : null;

  return h('div', {
    style: {
      display: 'grid', gap: '14px', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)',
      padding: '16px', borderRadius: '12px',
      background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.95), rgba(8, 12, 22, 0.95))',
      border: '1px solid rgba(148, 163, 184, 0.22)',
    },
  },
    h('div', { style: { minWidth: 0 } },
      h('div', { class: 'row wrap', style: { gap: '8px', alignItems: 'center', marginBottom: '6px' } },
        h('span', {
          class: 'tiny',
          style: { color: '#f2cc60', letterSpacing: '1.2px', fontWeight: '700' },
          text: 'תחזית ראשית · GANN TIMES',
        }),
        tag(win.scaleLabel, win.scale === 'major' ? 'red' : 'opt'),
        confidencePill(win.confidencePct),
      ),
      h('h3', {
        style: {
          fontFamily: 'Georgia, "Times New Roman", serif',
          fontSize: '22px', lineHeight: 1.32, margin: '2px 0 8px',
          color: '#f8fafc', fontWeight: '700',
        },
        text: headlineFor(win, symbol, currentPrice),
      }),
      h('div', { class: 'small', style: { color: '#cbd5e1', lineHeight: 1.7 } },
        `חלון הזמן המחושב: `,
        h('b', { class: 'mono', style: { color: '#93c5fd' }, text: win.windowRange }),
        ` (${win.aheadDays} ימים מהיום) · ${win.confluenceCount} איתותים מ-${win.systemsCount} מערכות גאן · אופק ${horizonLabel}. `,
        `מטרה עולה: `,
        h('b', { class: 'mono green', text: win.projectedResistance ? win.projectedResistance.toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—' }),
        ` · תמיכה: `,
        h('b', { class: 'mono red', text: win.projectedSupport ? win.projectedSupport.toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—' }),
        ` · הקשר: ${win.bias}.`,
      ),
      win.reasons?.length
        ? h('ul', { style: { margin: '10px 0 0', paddingInlineStart: '18px', color: '#94a3b8', fontSize: '12.5px', lineHeight: 1.75 } },
          ...win.reasons.map((r) => h('li', { text: r })))
        : null,
      miniPathSvg(win, currentPrice, color),
    ),

    h('div', { style: { minWidth: 0, borderInlineStart: '1px solid rgba(148,163,184,0.18)', paddingInlineStart: '14px' } },
      h('div', { class: 'tiny', style: { color: '#f2cc60', letterSpacing: '1px', fontWeight: '700', marginBottom: '6px' }, text: 'הקבלה פונדמנטליסטית (טנטטיבית)' }),
      hooks.length
        ? h('div', { style: { display: 'grid', gap: '6px' } }, ...hooks.map(eventChip))
        : h('div', { class: 'small muted', style: { lineHeight: 1.65 }, text: 'לא נמצא אירוע מאקרו מתוזמן בתוך החלון או בסמוך לו (±12 יום). המשמעות: חלון "נקי" מבחינת יומן — רגיש בעיקר לאירועי פתע (מלחמה, הפתעת ריבית, דוח מפתיע).' }),
      predLine
        ? h('div', { class: 'tiny', style: { marginTop: '8px', color: '#93c5fd', lineHeight: 1.5 }, text: `שוק החיזוי: ${predLine}` })
        : null,
      h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: 1.5 }, text: 'ההקבלה היא כלי תשומת-לב, לא הוכחת סיבתיות: אירוע פונדמנטלי שנופל בתוך חלון גאן מגביר את הסיכוי לתנודה, אך אינו מבטיח כיוון.' }),
    ),
  );
}

function briefCard(win, { symbol, currentPrice, calendar, ui }) {
  const dir = directionOfWindow(win, currentPrice);
  const hooks = hookEventsToWindow(parseWindowRange(win.windowRange, win.date), calendar, { toleranceDays: 8 });
  const key = `${win.date}-${win.aheadDays}`;
  const expanded = !!feedState.expanded[key];

  return h('div', {
    style: {
      padding: '12px', borderRadius: '10px',
      background: 'rgba(11, 18, 32, 0.9)',
      border: `1px solid ${win.scale === 'major' ? 'rgba(240,91,91,0.35)' : 'rgba(148,163,184,0.18)'}`,
      display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0,
    },
  },
    h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
      h('span', { class: 'tiny mono', style: { color: '#94a3b8' }, text: `בעוד ${win.aheadDays} ימים` }),
      tag(win.proven ? '✓ מוכח היסטורית' : '✗ לא מוכח · מידע בלבד', win.proven ? 'live' : 'paused'),
      tag(win.scale === 'major' ? 'מפנה גדול' : 'מפנה משני', win.scale === 'major' ? 'red' : 'opt'),
      h('span', { class: 'tiny mono', style: { color: dir.dir === 'down' ? '#f8a5a5' : '#9be7c0' }, text: `${dir.dir === 'up' ? '↑' : '↓'} ${Math.abs(dir.pct).toFixed(1)}%` }),
    ),
    h('div', {
      style: { fontSize: '14.5px', fontWeight: '700', color: '#e2e8f0', lineHeight: 1.45, fontFamily: 'Georgia, serif' },
      text: `${fmtHebDate(tsOf(win.date), { withYear: true })} · ${win.scale === 'major' ? 'נקודת מפנה מרכזית' : 'תיקון/המשך'} ב-${symbol}`,
    }),
    h('div', { class: 'tiny muted', text: `${win.windowRange} · ביטחון ${win.confidencePct}% · ${win.systemsCount} מערכות` }),
    h('div', { class: 'tiny', style: { color: '#cbd5e1', lineHeight: 1.6 } },
      `יעד: `, h('b', { class: 'mono green', text: (win.projectedResistance || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }) }),
      ` · תמיכה: `, h('b', { class: 'mono red', text: (win.projectedSupport || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }) }),
    ),
    hooks.length
      ? h('div', { class: 'tiny', style: { color: '#f2cc60', lineHeight: 1.5 } },
        `📌 ${hooks[0].icon} ${hooks[0].label} (${hooks[0].distanceDays === 0 ? 'בתוך החלון' : `±${hooks[0].distanceDays} ימים`})${hooks.length > 1 ? ` +${hooks.length - 1}` : ''}`)
      : h('div', { class: 'tiny muted', text: '📌 ללא אירוע פונדמנטלי מתוזמן בסמיכות' }),
    h('button', {
      class: 'btn btn-sm btn-ghost',
      style: { alignSelf: 'flex-start', marginTop: '2px' },
      onclick: () => { feedState.expanded[key] = !expanded; ui.rerender(); },
    }, expanded ? 'סגור הסבר' : 'ההסבר הטכני'),
    expanded
      ? h('div', { class: 'tiny', style: { color: '#94a3b8', lineHeight: 1.7, borderTop: '1px dashed rgba(148,163,184,0.25)', paddingTop: '6px' } },
        h('div', { text: `איך זה מחושב: ${win.confluenceCount} איתותי גאן התכנסו לחלון של ${win.windowRange}.` }),
        ...(win.reasons || []).map((r) => h('div', { text: `• ${r}` })),
        h('div', { style: { marginTop: '4px' }, text: `הטיה מחושבת: ${win.bias}. ככל שמספר המערכות הבלתי-תלויות גבוה יותר, כך הסיכוי שמדובר במפנה אמיתי ולא ברעש.` }),
      )
      : null,
  );
}

export function renderGannForecastFeed({ symbol, ip, currentPrice, ui, onSelectAsset, gate = null }) {
  const predictions = getCachedPredictions(symbol);
  if (!predictions) {
    setTimeout(async () => {
      await fetchPredictionMarkets(symbol);
      ui.rerender();
    }, 400);
  }
  const calendar = buildFundamentalCalendar(symbol);
  const horizon = feedState.horizon;
  const horizonLabel = HORIZONS.find((x) => x.key === horizon)?.label || horizon;

  if (!ip?.ok) {
    return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(242,204,96,0.4)' } },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: `📰 Gann Times · פיד תחזיות (${symbol})` }),
          h('div', { class: 'card-sub', text: 'כותרות תחזית בעיצוב חדשותי, עם ההקשר הטכני וההקבלה הפונדמנטליסטית.' }),
        ),
      ),
      h('div', { class: 'small muted', text: '⏳ ממתין לנתוני ההוכחה האינטגרלית של הנכס — הפיד ייבנה אוטומטית.' }),
    );
  }

  const forecast = ip.forecasts?.[horizon] || { windows: [], priceTargets: ip.priceTargets };
  // Every window is labelled by the proof gate: a Gann time window that did not beat its
  // historical baseline is shown as an unproven watch window, never as a forecast.
  const windows = gateWindows(forecast.windows || [], gate);
  const provenCount = windows.filter((w) => w.proven).length;
  const price = Number(currentPrice || ip.currentPrice || 0);
  const [lead, ...rest] = windows;

  return h('div', {
    class: 'card',
    style: {
      marginTop: '14px',
      borderColor: 'rgba(242, 204, 96, 0.42)',
      background: 'linear-gradient(180deg, rgba(20, 18, 12, 0.55), rgba(8, 11, 20, 0.9))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid rgba(148,163,184,0.2)', paddingBottom: '10px' } },
      h('div', { style: { minWidth: 0 } },
        h('div', { class: 'tiny', style: { color: '#f2cc60', letterSpacing: '2px', fontWeight: '800' }, text: 'GANN TIMES · מהדורת תחזיות' }),
        h('h2', { text: `📰 Gann Times · ${symbol} · ${windows.length} חלונות באופק ${horizonLabel} · ${provenCount} מוכחים` }),
        h('div', { class: 'card-sub', text: `מחיר נוכחי ${price ? price.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'} · ${new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · מבוסס הוכחה אינטגרלית של גאן` }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
        tag(provenCount ? `🔬 ${provenCount}/${windows.length} חלונות מוכחים` : '🔬 0 חלונות מוכחים — מידע בלבד', provenCount ? 'live' : 'paused'),
        onSelectAsset
          ? h('select', {
            class: 'input',
            style: { minWidth: '150px', maxWidth: '210px' },
            value: symbol,
            onchange: (e) => { if (e.target.value) onSelectAsset(e.target.value); },
          }, groupAssetCatalog().map(([groupLabel, items]) => h('optgroup', { label: groupLabel },
            ...items.map((it) => h('option', { value: it.symbol, selected: it.symbol === symbol }, assetLabel(it.symbol))))))
          : null,
        ...HORIZONS.map((hz) => h('button', {
          class: `btn btn-sm ${horizon === hz.key ? 'btn-primary' : 'btn-ghost'}`,
          onclick: () => { feedState.horizon = hz.key; ui.rerender(); },
        }, hz.label)),
      ),
    ),

    !windows.length
      ? h('div', { class: 'small muted', style: { padding: '10px 2px' }, text: 'לא נמצאו חלונות מפנה באופק הזה — נסה אופק ארוך יותר.' })
      : h('div', { style: { paddingTop: '12px' } },
        leadStory(lead, { symbol, currentPrice: price, calendar, predictions, horizonLabel }),
        rest.length
          ? h('div', { style: { marginTop: '12px' } },
            h('div', { class: 'tiny', style: { color: '#94a3b8', letterSpacing: '1px', fontWeight: '700', marginBottom: '6px' }, text: 'עוד בכותרות' }),
            h('div', { style: { display: 'grid', gap: '10px', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' } },
              ...rest.slice(0, 6).map((win) => briefCard(win, { symbol, currentPrice: price, calendar, ui }))),
          )
          : null,

        h('div', { style: { marginTop: '14px', borderTop: '1px solid rgba(148,163,184,0.18)', paddingTop: '10px' } },
          h('div', { class: 'tiny', style: { color: '#f2cc60', letterSpacing: '1px', fontWeight: '700', marginBottom: '6px' }, text: '🗓️ יומן האירועים שמסביב לאופק (הערכה טנטטיבית)' }),
          h('div', { class: 'row wrap', style: { gap: '6px' } },
            ...calendar.slice(0, 6).map((ev) => eventChip({ ...ev, distanceDays: 0, affinity: 'לפי יומן' }))),
          h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: 1.6 } },
            'התאריכים הפונדמנטליים משוערים בלבד (עונות דוחות, פגישות פד, חגים) ומשמשים כנקודות תשומת-לב לחלונות גאן. אירועי מלחמה ומשבר אינם ניתנים לתזמון ומופיעים כ"מעקב מתמשך".'),
        ),
      ),
  );
}
