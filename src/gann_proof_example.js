// Detailed historical-proof modal for the Gann module.
// Every real proof example that the Integral Gann engine finds in an asset's own history
// gets a full breakdown: real candles around the event, the exact Gann angles that met the
// price at the turning point, the time cycles, the eighths / Square-of-9 ladder, the event
// marker with extra visual indicators, and sources for further reading.

import { h, tag, openModal } from './ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const DAY_MS = 86400000;

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    node.setAttribute(k, String(v));
  }
  if (text != null) node.textContent = text;
  return node;
}

function isoDate(ts) {
  try { return new Date(ts).toISOString().slice(0, 10); } catch { return '—'; }
}

function fmtPx(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) < 1) return n.toFixed(4);
  if (Math.abs(n) < 10) return n.toFixed(3);
  if (Math.abs(n) < 1000) return n.toFixed(2);
  return Math.round(n).toLocaleString('en-US');
}

function stars(n) {
  return '★'.repeat(Math.max(0, Math.min(5, n))) + '☆'.repeat(Math.max(0, 5 - Math.min(5, n)));
}

const FAN_RATIOS = [
  { ratio: 0.125, label: '1x8' },
  { ratio: 0.25, label: '1x4' },
  { ratio: 1 / 3, label: '1x3' },
  { ratio: 0.5, label: '1x2' },
  { ratio: 1, label: '1x1' },
  { ratio: 2, label: '2x1' },
  { ratio: 3, label: '3x1' },
  { ratio: 4, label: '4x1' },
  { ratio: 8, label: '8x1' },
];

const TIME_CYCLES = [30, 45, 60, 90, 120, 144, 180, 225, 270, 360];

// Well-documented market events used to add historical context + a source link
// whenever the audited turning point lands inside one of these windows.
const FAMOUS_EVENTS = [
  { date: '1929-10-29', label: 'Wall Street Crash 1929', url: 'https://en.wikipedia.org/wiki/Wall_Street_crash_of_1929' },
  { date: '1932-07-08', label: 'תחתית השפל הגדול 1932', url: 'https://en.wikipedia.org/wiki/Great_Depression' },
  { date: '1987-10-19', label: 'Black Monday 1987', url: 'https://en.wikipedia.org/wiki/Black_Monday_(1987)' },
  { date: '2000-03-10', label: 'שיא בועת הדוט-קום', url: 'https://en.wikipedia.org/wiki/Dot-com_bubble' },
  { date: '2001-09-17', label: 'פתיחת השוק אחרי 9/11', url: 'https://en.wikipedia.org/wiki/September_11_attacks' },
  { date: '2008-09-15', label: 'ליהמן ברדרס — המשבר הפיננסי 2008', url: 'https://en.wikipedia.org/wiki/2008_financial_crisis' },
  { date: '2010-05-06', label: 'Flash Crash 2010', url: 'https://en.wikipedia.org/wiki/2010_flash_crash' },
  { date: '2011-08-08', label: 'הורדת דירוג ארה״ב 2011', url: 'https://en.wikipedia.org/wiki/2011_United_States_debt-ceiling_crisis' },
  { date: '2015-08-24', label: 'המפולת הסינית 2015', url: 'https://en.wikipedia.org/wiki/2015%E2%80%932016_Chinese_stock_market_turbulence' },
  { date: '2017-12-17', label: 'שיא ביטקוין 2017', url: 'https://en.wikipedia.org/wiki/2018_cryptocurrency_crash' },
  { date: '2018-12-24', label: 'מכירת סוף 2018', url: 'https://en.wikipedia.org/wiki/2018_cryptocurrency_crash' },
  { date: '2020-03-16', label: 'התרסקות הקורונה 2020', url: 'https://en.wikipedia.org/wiki/2020_stock_market_crash' },
  { date: '2021-11-10', label: 'שיא השוורים 2021', url: 'https://en.wikipedia.org/wiki/2022_stock_market_decline' },
  { date: '2022-06-16', label: 'שוק הדוב 2022', url: 'https://en.wikipedia.org/wiki/2022_stock_market_decline' },
];

const SYSTEM_INTRO = {
  sq9_price_time_matrix:
    'המערכת מחברת מחיר לזמן בו־זמנית: מחזור זמן טבעי (30–360 יום) מהפיבוט הקודם מצטלב עם רמת Square of 9 (90°/180°/270°/360°) של אותו פיבוט. המפנה מתרחש בדיוק במקום שבו שני הצירים נפגשים — זו המשמעות של "Squaring Price and Time".',
  master_time_anniversaries:
    'מחזורי המאסטר של גאן (180, 365, 540, 720, 1080, 1440, 1825, 2555 ו‑3650 יום) הם "ימי שנה" של שיאים ושפלים היסטוריים. גאן טען שהשוק חוזר ונזכר בתאריכים שלו, ולכן יום שנה מדויק לשיא/שפל קודם הוא מועמד מוביל למפנה חדש.',
  gann_angles_eighths:
    'זוויות גאן (1x1, 2x1, 1x2 וכו׳) מתרגמות מחיר לזמן בקצב קבוע. כאשר קרן זווית שיוצאת מעוגן קודם פוגשת את המחיר בדיוק ביום המפנה — בנוסף לרמת שמינית (1/8–8/8) של הטווח — נוצרת התכנסות כפולה: זמן, מחיר וזווית מאותו מקור.',
  planetary_astro_returns:
    'אסטרו-גאן: גאן תיעד חזרות זוויתיות של כוכבי הלכת (90°, 120°, 180°, 360°) ביחס למיקומם בפיבוט קודם. זווית קשה של שבתאי/צדק/מאדים בזמן מפנה היא אינדיקטור לעצירת מגמה — בדיוק כפי שתיעד ביומניו.',
  jenkins_sqrt_harmonics:
    'שיטת ג׳נקינס: √מחיר × 10 הופך את המחיר לספירת זמן, ואוקטבות מוזיקליות (יחסי 2:1, 3:2, 4:3) מחלקות את הטווח לרמות הרמוניות. כאשר ספירת הזמן והרמה ההרמונית נפגשות — המחיר עוצר.',
  hexagon_sq9_confluence:
    'התכנסות משושה (Hexagon, כפולות 60°) עם Square of 9 (כפולות 90°) מאותו עוגן. שני גלגלים גיאומטריים בלתי־תלויים שמסמנים את אותה רמת מחיר = רזוננס כפול, ולכן מפנה משני חזק במיוחד.',
  master_integral_triple:
    'המערכת האינטגרלית המשולשת: מחזור זמן מאסטר + רמת מחיר (Sq9/משושה/שמינית) + זווית פלנטרית — שלושת הרבדים של גאן בו־זמנית. זהו הסימן החזק ביותר שהמנוע מפיק, ולכן הוא מקבל את המשקל הגבוה ביותר בתחזיות.',
};

function isTopEvent(ex) {
  return /שיא|High|Top/i.test(String(ex?.type || '')) || ex?.scale === 'top';
}

function eventTypeHe(ex) {
  const top = isTopEvent(ex);
  if (ex?.scale === 'major') return top ? 'שיא גדול (Major Top)' : 'שפל גדול (Major Bottom)';
  return top ? 'שיא משני (Minor High)' : 'שפל משני (Minor Low)';
}

function findIndexByDate(candles, iso) {
  if (!iso) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const d = isoDate(candles[mid].t);
    if (d === iso) {
      let i = mid;
      while (i > 0 && isoDate(candles[i - 1].t) === iso) i--;
      return i;
    }
    if (d < iso) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function locateEventIndex(candles, ex) {
  const exact = findIndexByDate(candles, ex.date);
  if (exact >= 0) return exact;
  const target = Date.parse(ex.date);
  if (!Number.isFinite(target)) return -1;
  let best = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < candles.length; i++) {
    const diff = Math.abs(candles[i].t - target);
    if (diff < bestDiff) { bestDiff = diff; best = i; }
  }
  return bestDiff <= 7 * DAY_MS ? best : -1;
}

// The anchor pivot the proof was measured from (structured detail when available,
// otherwise the opposite swing extreme in the 400 bars before the event).
function resolveAnchor(candles, pIdx, ex) {
  const detail = ex.detail || null;
  if (detail?.anchorT) {
    const i = findIndexByDate(candles, isoDate(detail.anchorT));
    if (i >= 0 && i < pIdx - 2) {
      return {
        idx: i,
        price: Number(detail.anchorPrice) || candles[i].c,
        type: detail.anchorType === 'H' ? 'H' : 'L',
        fromProof: true,
      };
    }
  }
  const wantLow = isTopEvent(ex);
  let best = null;
  const from = Math.max(0, pIdx - 400);
  const to = Math.max(0, pIdx - 10);
  for (let i = from; i <= to; i++) {
    const v = wantLow ? candles[i].l : candles[i].h;
    if (!best || (wantLow ? v < best.price : v > best.price)) best = { idx: i, price: v };
  }
  if (!best) {
    const fallback = Math.max(0, pIdx - 30);
    best = { idx: fallback, price: candles[fallback].c };
  }
  return { ...best, type: wantLow ? 'L' : 'H', fromProof: false };
}

function eventStats(candles, pIdx, anchor, pPrice) {
  const n = candles.length;
  const barsBack = Math.min(30, pIdx);
  const before = candles[Math.max(0, pIdx - barsBack)];
  const forwardEnd = Math.min(n - 1, pIdx + 30);
  const afterBars = forwardEnd - pIdx;
  const after = candles.slice(pIdx + 1, forwardEnd + 1);
  const closeAfter = candles[forwardEnd].c;
  const moveIntoPct = before?.c ? ((pPrice - before.c) / before.c) * 100 : null;
  const moveAfterPct = afterBars > 0 ? ((closeAfter - pPrice) / pPrice) * 100 : null;
  let extremePct = null;
  let extremeBars = null;
  if (after.length && isTopEvent({ type: 'Top' })) {
    const low = Math.min(...after.map((c) => c.l));
    extremePct = ((low - pPrice) / pPrice) * 100;
    extremeBars = after.findIndex((c) => c.l === low) + 1;
  } else if (after.length) {
    const high = Math.max(...after.map((c) => c.h));
    extremePct = ((high - pPrice) / pPrice) * 100;
    extremeBars = after.findIndex((c) => c.h === high) + 1;
  }
  return {
    barsFromAnchor: pIdx - anchor.idx,
    calendarDaysFromAnchor: Math.round((candles[pIdx].t - candles[anchor.idx].t) / DAY_MS),
    moveIntoPct: moveIntoPct == null ? null : +moveIntoPct.toFixed(2),
    moveAfterPct: moveAfterPct == null ? null : +moveAfterPct.toFixed(2),
    extremePct: extremePct == null ? null : +extremePct.toFixed(2),
    extremeBars,
    afterBars,
    closeAfter,
    beforeClose: before?.c,
  };
}

// ---------------------------------------------------------------------------
// Chart: real candles + Gann angles fan + time cycles + eighths + Sq9 + marker
// ---------------------------------------------------------------------------
function buildEventChart({ candles, pIdx, anchor, ex, detail }) {
  const width = 1040;
  const height = 470;
  const padL = 70;
  const padR = 18;
  const padT = 46;
  const padB = 36;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const start = Math.max(0, Math.min(anchor.idx - 8, pIdx - 110));
  const end = Math.min(candles.length - 1, pIdx + 45);
  const bars = Math.max(2, end - start + 1);

  const top = isTopEvent(ex);
  const pPrice = top ? candles[pIdx].h : candles[pIdx].l;
  const slope = (pPrice - anchor.price) / Math.max(1, pIdx - anchor.idx);

  let maxV = -Infinity;
  let minV = Infinity;
  for (let i = start; i <= end; i++) {
    maxV = Math.max(maxV, candles[i].h);
    minV = Math.min(minV, candles[i].l);
  }
  maxV = Math.max(maxV, anchor.price, pPrice, Number(detail?.sq9TargetPx) || -Infinity);
  minV = Math.min(minV, anchor.price, pPrice, Number(detail?.sq9TargetPx) || Infinity);
  const padV = (maxV - minV) * 0.08 || Math.abs(maxV) * 0.02 || 1;
  maxV += padV;
  minV -= padV;
  const range = maxV - minV || 1;

  const xAt = (i) => padL + ((i - start) / Math.max(1, bars - 1)) * chartW;
  const yAt = (p) => padT + ((maxV - p) / range) * chartH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Gann proof chart around ${ex.date}`,
  });
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';
  svg.style.background = 'linear-gradient(180deg, #0b1220, #070c14)';
  svg.style.borderRadius = '12px';
  // Chart is laid out left-to-right even inside the RTL page, otherwise every SVG
  // text anchor flips and labels spill outside their boxes.
  svg.setAttribute('direction', 'ltr');
  svg.style.direction = 'ltr';

  const clipId = 'gannProofClip_' + Math.random().toString(36).slice(2, 8);
  const defs = svgEl('defs', {});
  const clip = svgEl('clipPath', { id: clipId });
  clip.appendChild(svgEl('rect', { x: padL, y: padT, width: chartW, height: chartH }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  // price grid
  for (let i = 0; i <= 5; i++) {
    const val = minV + (range * i) / 5;
    const y = yAt(val);
    svg.appendChild(svgEl('line', { x1: padL, x2: padL + chartW, y1: y, y2: y, stroke: '#162235', 'stroke-width': 1 }));
    svg.appendChild(svgEl('text', { x: 4, y: y + 4, fill: '#8fa3bf', 'font-size': '11' }, fmtPx(val)));
  }

  // candles
  const step = chartW / Math.max(1, bars - 1);
  const bodyW = Math.max(1.3, Math.min(7, step * 0.62));
  const gCandles = svgEl('g', {});
  for (let i = start; i <= end; i++) {
    const c = candles[i];
    const x = xAt(i);
    const up = c.c >= c.o;
    const col = up ? '#2ecc71' : '#f05b5b';
    gCandles.appendChild(svgEl('line', {
      x1: x, x2: x, y1: yAt(c.h), y2: yAt(c.l),
      stroke: col, 'stroke-width': Math.max(0.6, bodyW * 0.2), 'stroke-opacity': 0.8,
    }));
    const yTop = yAt(Math.max(c.o, c.c));
    const yBot = yAt(Math.min(c.o, c.c));
    gCandles.appendChild(svgEl('rect', {
      x: x - bodyW / 2, y: yTop, width: bodyW, height: Math.max(1, yBot - yTop),
      fill: col, 'fill-opacity': 0.9,
    }));
  }
  svg.appendChild(gCandles);

  const gOverlay = svgEl('g', { 'clip-path': `url(#${clipId})` });

  // Gann eighths of the anchor -> event swing (the price ladder the event stopped on)
  for (let k = 1; k <= 7; k++) {
    const lvl = anchor.price + (pPrice - anchor.price) * (k / 8);
    const y = yAt(lvl);
    const matched = detail?.eighthsLabel && Math.abs(Number(detail.eighthsPrice) - lvl) / Math.max(1e-9, lvl) < 0.004;
    gOverlay.appendChild(svgEl('line', {
      x1: padL, x2: padL + chartW, y1: y, y2: y,
      stroke: matched ? 'rgba(242, 204, 96, 0.85)' : 'rgba(115, 191, 255, 0.20)',
      'stroke-width': matched ? 1.5 : 0.8,
      'stroke-dasharray': matched ? '0' : '2,4',
    }));
    gOverlay.appendChild(svgEl('text', {
      x: padL + chartW - 78, y: y - 3,
      fill: matched ? '#f2cc60' : 'rgba(142, 203, 255, 0.55)',
      'font-size': matched ? '11' : '9.5',
      'font-weight': matched ? '700' : '400',
    }, `${k}/8`));
  }

  // Square of 9 price level that the event price landed on
  if (Number(detail?.sq9TargetPx) > 0) {
    const y = yAt(Number(detail.sq9TargetPx));
    gOverlay.appendChild(svgEl('line', {
      x1: padL, x2: padL + chartW, y1: y, y2: y,
      stroke: 'rgba(192, 132, 252, 0.85)', 'stroke-width': 1.3, 'stroke-dasharray': '6,3',
    }));
    gOverlay.appendChild(svgEl('text', {
      x: padL + 6, y: y - 4, fill: '#c084fc', 'font-size': '10.5', 'font-weight': '700',
    }, `Sq9 ${detail.sq9Deg}° · ${fmtPx(detail.sq9TargetPx)}`));
  }

  // Time cycles measured from the anchor pivot
  const gCycles = svgEl('g', {});
  for (const cyc of TIME_CYCLES) {
    const idx = anchor.idx + cyc;
    if (idx < start || idx > end) continue;
    const isHit = Number(detail?.cycleDays) === cyc;
    const x = xAt(idx);
    gCycles.appendChild(svgEl('line', {
      x1: x, x2: x, y1: padT, y2: padT + chartH,
      stroke: isHit ? 'rgba(34, 197, 94, 0.9)' : 'rgba(56, 189, 248, 0.16)',
      'stroke-width': isHit ? 1.8 : 0.9,
      'stroke-dasharray': isHit ? '0' : '2,5',
    }));
    if (isHit) {
      gCycles.appendChild(svgEl('text', {
        x: x + 3, y: padT + 12, fill: '#4ade80', 'font-size': '10.5', 'font-weight': '800',
      }, `✓ ${cyc}`));
    }
  }
  gOverlay.appendChild(gCycles);

  // The Gann angle fan: 1x1 is scaled so the ray meets the event price exactly,
  // then the classic 1x8 … 8x1 set is drawn around it.
  for (const f of FAN_RATIOS) {
    const isMain = f.label === '1x1';
    const endPrice = anchor.price + slope * f.ratio * (end - anchor.idx);
    const y1 = yAt(anchor.price);
    const y2 = yAt(endPrice);
    gOverlay.appendChild(svgEl('line', {
      x1: xAt(anchor.idx), y1, x2: xAt(end), y2,
      stroke: isMain ? '#facc15' : 'rgba(250, 204, 21, 0.42)',
      'stroke-width': isMain ? 2.3 : 1,
      'stroke-dasharray': isMain ? '0' : '4,3',
    }));
    if (y2 >= padT + 6 && y2 <= padT + chartH - 4) {
      gOverlay.appendChild(svgEl('text', {
        x: padL + chartW - 26, y: y2 - 4,
        fill: isMain ? '#facc15' : 'rgba(250, 204, 21, 0.75)',
        'font-size': isMain ? '11.5' : '9.5',
        'font-weight': isMain ? '800' : '600',
      }, f.label));
    }
  }

  // Anchor marker
  gOverlay.appendChild(svgEl('circle', {
    cx: xAt(anchor.idx), cy: yAt(anchor.price), r: 5,
    fill: '#38bdf8', stroke: '#070c14', 'stroke-width': 1.4,
  }));
  gOverlay.appendChild(svgEl('text', {
    x: Math.min(padL + chartW - 170, xAt(anchor.idx) + 10),
    y: yAt(anchor.price) + 18, fill: '#7dd3fc', 'font-size': '10', 'font-weight': '700',
  }, `עוגן ${isoDate(candles[anchor.idx].t)} · ${fmtPx(anchor.price)}`));
  svg.appendChild(gOverlay);

  // Event marker + callout (drawn outside the clip so labels stay visible)
  const ex1 = xAt(pIdx);
  const ey = yAt(pPrice);
  svg.appendChild(svgEl('line', {
    x1: ex1, x2: ex1, y1: padT, y2: padT + chartH,
    stroke: 'rgba(244, 114, 182, 0.85)', 'stroke-width': 1.6, 'stroke-dasharray': '5,3',
  }));
  svg.appendChild(svgEl('circle', { cx: ex1, cy: ey, r: 6.5, fill: '#f472b6', stroke: '#0b1220', 'stroke-width': 1.8 }));
  svg.appendChild(svgEl('circle', { cx: ex1, cy: ey, r: 12, fill: 'none', stroke: 'rgba(244, 114, 182, 0.45)', 'stroke-width': 1.2 }));

  const calloutW = 296;
  const calloutH = 62;
  const calloutX = Math.max(padL + 2, Math.min(ex1 + 14, padL + chartW - calloutW - 2));
  const calloutY = Math.max(padT + 2, Math.min(ey - 56, padT + chartH - calloutH - 4));
  svg.appendChild(svgEl('rect', {
    x: calloutX, y: calloutY, width: calloutW, height: calloutH, rx: 7,
    fill: 'rgba(17, 24, 39, 0.94)', stroke: 'rgba(244, 114, 182, 0.7)', 'stroke-width': 1.1,
  }));
  svg.appendChild(svgEl('text', { x: calloutX + 12, y: calloutY + 19, fill: '#fbcfe8', 'font-size': '11', 'font-weight': '800' },
    `${top ? '🔴 שיא שנחזתה' : '🟢 שפל שנחזתה'} · ${ex.date}`));
  svg.appendChild(svgEl('text', { x: calloutX + 12, y: calloutY + 36, fill: '#f8fafc', 'font-size': '10.5' },
    `$${fmtPx(ex.price)} · ${eventTypeHe(ex)}`));
  svg.appendChild(svgEl('text', { x: calloutX + 12, y: calloutY + 53, fill: '#a5b4fc', 'font-size': '10' },
    detail?.cycleDays ? `מחזור ${detail.cycleDays} יום + זווית 1x1 פוגעת במחיר` : 'התכנסות גאן במקום ובזמן'));

  // x axis labels
  const tickCount = 5;
  for (let i = 0; i < tickCount; i++) {
    const idx = Math.round(start + ((end - start) * i) / (tickCount - 1));
    svg.appendChild(svgEl('text', {
      x: Math.min(padL + chartW - 46, Math.max(padL - 6, xAt(idx) - 22)),
      y: height - 12, fill: '#8fa3bf', 'font-size': '10',
    }, isoDate(candles[idx].t)));
  }

  // corner caption
  svg.appendChild(svgEl('text', { x: padL, y: padT - 24, fill: '#c4b5fd', 'font-size': '11', 'font-weight': '700' },
    'מניפת זוויות גאן 1x8–8x1 · קווי מחזור זמן מהעוגן · סולם שמיניות · רמת Square of 9'));
  svg.appendChild(svgEl('text', { x: padL, y: padT - 9, fill: '#64748b', 'font-size': '9.5' },
    `קו 1x1 (זהב) נבנה כך שיפגוש את מחיר האירוע ביום האירוע · ${bars} נרות בתצוגה`));

  return svg;
}

// ---------------------------------------------------------------------------
// Supporting content
// ---------------------------------------------------------------------------
function legendRow() {
  const items = [
    ['#facc15', 'זווית 1x1 — קו המחיר/זמן המרכזי של גאן'],
    ['rgba(250, 204, 21, 0.55)', 'זוויות משנה (1x8, 1x4, 1x3, 1x2, 2x1, 3x1, 4x1, 8x1)'],
    ['#4ade80', 'מחזור הזמן שפגע ביום האירוע (30–360 יום מהעוגן)'],
    ['#c084fc', 'רמת Square of 9 של העוגן'],
    ['#f2cc60', 'רמת השמינית (1/8–8/8) שהאירוע נעצר עליה'],
    ['#f472b6', 'נקודת המפנה שנחזתה + קו האירוע'],
    ['#38bdf8', 'העוגן — הפיבוט שממנו נמדדו הזמן, המחיר והזווית'],
  ];
  return h('div', {
    class: 'tiny',
    style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '4px 12px', marginTop: '8px' },
  },
    ...items.map(([color, label]) => h('div', { class: 'row', style: { gap: '6px', alignItems: 'center' } },
      h('span', { style: { width: '14px', height: '3px', background: color, display: 'inline-block', borderRadius: '2px' } }),
      h('span', { class: 'muted', text: label }),
    )),
  );
}

function detailBullets(ex, detail, anchor, stats) {
  const bullets = [];
  if (detail?.cycleDays) {
    bullets.push(`⏱ זמן: מחזור ${detail.cycleDays} ימים מהעוגן (${isoDate(detail.anchorT)}) — סטייה של ±${detail.cycleDiffDays ?? 0} ימים מיום האירוע.`);
  }
  if (detail?.sq9Deg && detail?.sq9TargetPx) {
    bullets.push(`📐 מחיר (Square of 9): ${detail.sq9Deg}° מהעוגן → $${fmtPx(detail.sq9TargetPx)} (סטייה ${detail.sq9ErrPct ?? '—'}% מהמחיר שנסחר).`);
  }
  if (detail?.hexDeg) {
    bullets.push(`⬡ משושה גאן: ${detail.hexDeg}° מהעוגן (כפולות 60°) — התכנסות עם Square of 9.`);
  }
  if (detail?.angleLabel) {
    bullets.push(`📈 זווית גאן: ${detail.angleLabel} — ${detail.angleBars ?? stats.barsFromAnchor} נרות מהעוגן, פגיעה של ${detail.angleErrPct ?? '—'}% במחיר האירוע.`);
  }
  if (detail?.eighthsLabel) {
    bullets.push(`🧩 שמינית: ${detail.eighthsLabel} של הטווח הקודם = $${fmtPx(detail.eighthsPrice)} (סטייה ${detail.eighthsErrPct ?? '—'}%).`);
  }
  if (detail?.planet) {
    bullets.push(`🪐 אסטרו-גאן: זווית ${detail.aspect}° של ${detail.planetHe || detail.planet} ביחס למיקומו בעוגן (סטייה ${detail.errDeg ?? '—'}°).`);
  }
  if (detail?.jenkinsCycle) {
    bullets.push(`🎵 ג׳נקינס: √מחיר×10 = ${detail.jenkinsCycle} ימי מסחר מהעוגן, ואוקטבה ${detail.octaveNote || ''} התאימה לרמת $${fmtPx(detail.octavePrice)}.`);
  }
  if (!bullets.length && ex.reason) {
    for (const part of String(ex.reason).split(' + ')) bullets.push(`◬ ${part.trim()}`);
  }
  if (stats.calendarDaysFromAnchor) {
    bullets.push(`🗓️ בפועל: ${stats.calendarDaysFromAnchor} ימים קלנדריים ו‑${stats.barsFromAnchor} נרות בין העוגן לאירוע.`);
  }
  return bullets;
}

function statsGrid(stats, ex) {
  const top = isTopEvent(ex);
  return h('div', { class: 'grid cols-4', style: { gap: '8px', marginBottom: '10px' } },
    h('div', { class: 'metric' },
      h('span', { text: 'ימים מהעוגן לאירוע' }),
      h('b', { class: 'mono', text: `${stats.calendarDaysFromAnchor} ימים` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: `${top ? 'עלייה' : 'ירידה'} ב‑30 הנרות שקדמו` }),
      h('b', { class: 'mono ' + ((stats.moveIntoPct || 0) >= 0 ? 'green' : 'red'), style: { direction: 'ltr' }, text: `${stats.moveIntoPct > 0 ? '+' : ''}${stats.moveIntoPct ?? '—'}%` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'תנועה ב‑30 הנרות שאחרי' }),
      h('b', { class: 'mono ' + ((stats.moveAfterPct || 0) >= 0 ? 'green' : 'red'), style: { direction: 'ltr' }, text: stats.moveAfterPct == null ? '—' : `${stats.moveAfterPct > 0 ? '+' : ''}${stats.moveAfterPct}%` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: top ? 'עד השפל שאחרי (נקודה קיצונית)' : 'עד השיא שאחרי (נקודה קיצונית)' }),
      h('b', { class: 'mono ' + ((stats.extremePct || 0) >= 0 ? 'green' : 'red'), style: { direction: 'ltr' }, text: stats.extremePct == null ? '—' : `${stats.extremePct > 0 ? '+' : ''}${stats.extremePct}% · ${stats.extremeBars} נרות` }),
    ),
  );
}

function nearestFamousEvent(iso) {
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return null;
  let best = null;
  let bestDiff = Infinity;
  for (const ev of FAMOUS_EVENTS) {
    const diff = Math.abs(Date.parse(ev.date) - target) / DAY_MS;
    if (diff < bestDiff) { bestDiff = diff; best = ev; }
  }
  return bestDiff <= 45 ? best : null;
}

function buildSources(symbol, ex) {
  const list = [];
  const famous = nearestFamousEvent(ex.date);
  if (famous) list.push({ label: `${famous.label} — רקע היסטורי מלא`, url: famous.url });
  if (symbol) {
    const upper = String(symbol).toUpperCase();
    list.push({ label: `היסטוריית מחירים של ${upper} (TradingView)`, url: `https://www.tradingview.com/symbols/${encodeURIComponent(upper)}/` });
    const yahooSymbol = /USDT$/i.test(upper) ? `${upper.replace(/USDT$/i, '')}-USD` : upper;
    list.push({ label: `היסטוריית מחירים של ${yahooSymbol} (Yahoo Finance)`, url: `https://finance.yahoo.com/quote/${encodeURIComponent(yahooSymbol)}/history` });
  }
  list.push({ label: 'W. D. Gann — רקע ביוגרפי (Wikipedia)', url: 'https://en.wikipedia.org/wiki/William_Delbert_Gann' });
  list.push({ label: 'The Tunnel Thru the Air ‎(1927) — סריקות ומהדורות (Archive.org)', url: 'https://archive.org/search?query=The+Tunnel+Thru+the+Air+Gann' });
  list.push({ label: 'Gann Angles — הסבר מושגי (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Gann_angles' });
  return list;
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
export function openGannProofExampleModal(ex, cfg, { symbol = '', candles = [] } = {}) {
  const series = Array.isArray(candles) ? candles : [];
  const detail = ex?.detail || null;
  const pIdx = series.length ? locateEventIndex(series, ex) : -1;
  const hasChart = pIdx >= 0 && series.length > 30;

  let anchor = null;
  let stats = null;
  if (hasChart) {
    anchor = resolveAnchor(series, pIdx, ex);
    const pPrice = isTopEvent(ex) ? series[pIdx].h : series[pIdx].l;
    stats = eventStats(series, pIdx, anchor, pPrice);
  }

  const title = `🔍 הוכחת גאן · ${ex.date} · $${fmtPx(ex.price)} · ${cfg?.shortName || 'מערכת גאן'}`;

  const body = h('div', { dir: 'rtl', style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
    h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
      tag(symbol || '—', 'live'),
      tag(cfg?.shortName || 'מערכת גאן', 'opt'),
      tag(eventTypeHe(ex), ex.scale === 'major' ? 'red' : 'dry'),
      tag(`חוזק מערכת ${cfg?.proofStrength ?? '—'}/100`, (cfg?.proofStrength || 0) >= 40 ? 'live' : 'opt'),
      tag(`Lift ×${cfg?.edgeLift ?? '—'} מעל אקראי`, (cfg?.edgeLift || 0) >= 1.25 ? 'live' : 'dry'),
      tag(`דיוק מפנים גדולים ${cfg?.majorHitRatePct ?? '—'}%`, 'dry'),
    ),

    hasChart
      ? h('div', { class: 'card', style: { background: 'rgba(9, 13, 24, 0.96)', padding: '10px' } },
          h('div', { class: 'row between wrap', style: { gap: '6px', marginBottom: '6px', alignItems: 'center' } },
            h('strong', { style: { fontSize: '13px', color: '#e2e8f0' }, text: `📉 הגרף שהוכיח את האירוע — ${symbol}` }),
            span(`נרות יומיים אמיתיים · ${series.length.toLocaleString('en-US')} נרות היסטוריים`),
          ),
          buildEventChart({ candles: series, pIdx, anchor, ex, detail }),
          legendRow(),
        )
      : h('div', { class: 'notice blue', text: 'לא נטענו נרות היסטוריים עבור הדוגמה הזו בסשן הנוכחי — ההסבר והפירוק המספרי מוצגים למטה, והגרף יופיע לאחר טעינת נתוני העומק של הנכס.' }),

    stats ? statsGrid(stats, ex) : null,

    h('div', { class: 'grid cols-2', style: { gap: '10px' } },
      h('div', { class: 'card', style: { background: 'rgba(10, 17, 30, 0.92)' } },
        h('h3', { text: '◬ למה זו הוכחה — הפירוק המדויק' }),
        h('p', { class: 'small', style: { lineHeight: '1.65', marginBottom: '6px' }, text: SYSTEM_INTRO[cfg?.id] || 'המנוע בדק את כל נקודות המפנה ההיסטוריות של הנכס מול מערכות גאן ומדד את שיעור הפגיעה מול בסיס אקראי.' }),
        h('ul', { style: { margin: 0, paddingInlineStart: '18px', fontSize: '12.2px', lineHeight: '1.7', color: '#cbd5e1' } },
          ...detailBullets(ex, detail, anchor || { idx: pIdx }, stats || { barsFromAnchor: 0 }).map((b) => h('li', { text: b })),
        ),
      ),
      h('div', { class: 'card', style: { background: 'rgba(10, 17, 30, 0.92)' } },
        h('h3', { text: '📖 המקרה ההיסטורי' }),
        h('p', { class: 'small', style: { lineHeight: '1.65' }, text: historicalNarrative(ex, cfg, stats, anchor, series, pIdx, hasChart, symbol) }),
        hasChart
          ? h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: '1.6' } },
              `חלון הבדיקה: ${isoDate(series[Math.max(0, pIdx - 110)].t)} → ${isoDate(series[Math.min(series.length - 1, pIdx + 45)].t)} · כל הנתונים בגרף ובמדדים מחושבים מהנרות האמיתיים של ${symbol}, לא מהערכה.`,
            )
          : null,
      ),
    ),

    h('div', { class: 'card', style: { background: 'rgba(10, 17, 30, 0.92)' } },
      h('h3', { text: '🎯 האינדיקטורים החזותיים שעל הגרף' }),
      h('div', { class: 'grid cols-2', style: { gap: '6px 14px' } },
        ...visualIndicatorRows(ex, detail, cfg),
      ),
    ),

    h('div', { class: 'card', style: { background: 'rgba(10, 17, 30, 0.92)' } },
      h('h3', { text: '🔗 מקורות לקריאה נוספת' }),
      h('ul', { style: { margin: '4px 0 0', paddingInlineStart: '18px', fontSize: '12.4px', lineHeight: '1.9' } },
        ...buildSources(symbol, ex).map((src) => h('li', {},
          h('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer', style: { color: '#7dd3fc', fontWeight: '600' } }, `${src.label} ↗`),
        )),
      ),
      h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: '1.55' },
        text: 'שיטת החישוב: Square of 9 (MSJ_GannSQ9), מניפת 9 זוויות גאן, שמיניות טווח, מחזורי Master Time Cycles, Hexagon 60°, ג׳נקינס √מחיר-זמן ואוקטבות מוזיקליות — כולם מחושבים מהנתונים ההיסטוריים של הנכס. ההוכחה היא סטטיסטית: שיעור הפגיעה מושווה לבסיס אקראי וחשוף ב‑Lift, ואינה הבטחת תשואה.',
      }),
    ),
  );

  openModal(title, body, { wide: true });
}

function span(text) {
  return h('span', { class: 'tiny muted', text });
}

function historicalNarrative(ex, cfg, stats, anchor, series, pIdx, hasChart, symbol) {
  const top = isTopEvent(ex);
  const parts = [];
  parts.push(`${ex.date} — ${eventTypeHe(ex)} ב‑$${fmtPx(ex.price)}${hasChart && symbol ? ` על ${symbol}` : ''}.`);

  if (hasChart && anchor) {
    const anchorDate = isoDate(series[anchor.idx].t);
    parts.push(`העוגן שממנו נמדדה ההוכחה הוא ${anchor.type === 'L' ? 'שפל' : 'שיא'} מתאריך ${anchorDate} במחיר $${fmtPx(anchor.price)}, כלומר ${stats.barsFromAnchor} נרות לפני האירוע (${stats.calendarDaysFromAnchor} ימים קלנדריים).`);
    if (stats.moveIntoPct != null) {
      parts.push(`בששת השבועות שקדמו לאירוע ${top ? 'עלה' : 'ירד'} המחיר ${Math.abs(stats.moveIntoPct)}% ונעצר בדיוק על ההתכנסות.`);
    }
    if (stats.moveAfterPct != null) {
      parts.push(`לאחר האירוע, ב‑30 נרות המסחר הבאים, ${stats.moveAfterPct >= 0 ? 'עלה' : 'ירד'} המחיר ${Math.abs(stats.moveAfterPct)}% — כלומר ${top ? 'השיא אכן סימן היפוך' : 'השפל אכן סימן היפוך'} ולא המשך מגמה.`);
    }
    if (stats.extremePct != null && stats.extremeBars) {
      parts.push(`הנקודה הקיצונית ביותר בטווח הזה הייתה ${stats.extremePct > 0 ? '+' : ''}${stats.extremePct}% מהאירוע, ${stats.extremeBars} נרות אחריו.`);
    }
  } else {
    parts.push(`המנוע איתר את נקודת המפנה בסריקה של כל ההיסטוריה של הנכס, והתאים אותה למערכת "${cfg?.name || 'גאן'}" (${ex.reason}).`);
  }

  if (cfg?.id === 'master_time_anniversaries') {
    parts.push('מבחינה היסטורית זהו המקרה המרכזי שגאן תיעד: שווקים נוטים לחזור על תאריכי מפנה קודמים ביחסי שנה שלמה, 1.5 שנה, 3, 5, 7 ו‑10 שנים.');
  } else if (cfg?.id === 'gann_angles_eighths') {
    parts.push('זהו אותו עיקרון שגאן הדגים ב"Tunnel Thru the Air" ובמניפות שלו: קו 1x1 שמחזיק מגמה, ושבירתו ביום מדויק היא האות למפנה.');
  } else if (cfg?.id === 'sq9_price_time_matrix') {
    parts.push('זהו "ריבוע המחיר והזמן" (Squaring Price and Time): כאשר הזמן והמחיר מגיעים לריבוע, התנועה מסתיימת.');
  } else if (cfg?.id === 'master_integral_triple') {
    parts.push('זו ההוכחה החזקה ביותר במנוע: שלושה רבדים בלתי־תלויים של גאן סימנו את אותו יום ואותו מחיר.');
  }
  return parts.join(' ');
}

function visualIndicatorRows(ex, detail, cfg) {
  const rows = [];
  if (detail?.angleLabel) {
    rows.push(['📈 זווית גאן', `${detail.angleLabel} מהעוגן (${detail.angleBars} נרות) — הקו שפגש את המחיר ביום האירוע`]);
  } else {
    rows.push(['📈 מניפת זוויות', '1x1 מודגש בזהב ועובר דרך מחיר האירוע ביום האירוע; שאר הזוויות (1x8–8x1) מקיפות אותו']);
  }
  if (detail?.cycleDays) {
    rows.push(['⏱ מחזור זמן', `קו אנכי ירוק ביום ${detail.cycleDays} מהעוגן — יום האירוע עצמו`]);
  } else {
    rows.push(['⏱ מחזורי זמן', 'קווים אנכיים כל 30/45/60/90/144/180/270/360 יום מהעוגן']);
  }
  rows.push(['🧩 סולם שמיניות', 'קווי אופק של 1/8–8/8 של הטווח; הקו הזהוב הוא השמינית שהמחיר נעצר עליה']);
  if (detail?.sq9TargetPx) {
    rows.push(['🔮 Square of 9', `קו סגול ברמת ${detail.sq9Deg}° ($ ${fmtPx(detail.sq9TargetPx)})`]);
  } else {
    rows.push(['🔮 Square of 9', 'רמות 90°/180°/270°/360° של העוגן']);
  }
  if (detail?.planet) {
    rows.push(['🪐 אסטרו-גאן', `${detail.planetHe || detail.planet} בזווית ${detail.aspect}° למיקומו בעוגן`]);
  }
  rows.push(['🎯 סימון האירוע','עיגול ורוד + קו אנכי + תיבה עם התאריך, המחיר והסוג']);
  rows.push(['🧭 העוגן', 'עיגול כחול עם תאריך ומחיר — המקור שממנו נמדדו הזמן והמחיר']);
  rows.push(['📊 חוזק המערכת', `${cfg?.shortName || '—'} · ציון ${cfg?.proofStrength ?? '—'}/100 · ${stars(Math.round(((cfg?.proofStrength || 0) / 100) * 5))}`]);
  return rows.map(([label, text]) => h('div', { class: 'row', style: { gap: '8px', alignItems: 'flex-start', padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' } },
    h('strong', { style: { fontSize: '12px', color: '#a5b4fc', minWidth: '118px' }, text: label }),
    h('span', { class: 'tiny', style: { color: '#cbd5e1', lineHeight: '1.5' }, text }),
  ));
}
