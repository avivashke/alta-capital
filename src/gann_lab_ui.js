// Accessible front-end for the Gann module:
//  1) a plain-language map of every tool on the page ("מה רואים כאן") with live numbers,
//  2) the proof lab — every Gann configuration tested on the asset's own history, and the
//     forecast built ONLY from the configurations that cleared the historical gate.

import { h, num, tag, pct } from './ui.js';
import { GANN_GUIDE_TOPICS, gannExplainButton } from './gann_guide.js';
import { runGannLab, gannLabHeadline, GANN_KNOWLEDGE, GANN_LAB_GATES } from './gann_lab.js';

const labCache = new Map();

function labFor(symbol, tf, lookback, candles) {
  if (!Array.isArray(candles) || candles.length < 120) return null;
  const key = `${symbol}|${tf}|${lookback}|${candles.length}|${candles[candles.length - 1].t}`;
  if (labCache.has(key)) return labCache.get(key);
  let lab = null;
  try {
    lab = runGannLab(candles, { lookback });
  } catch (e) {
    lab = { ok: false, error: e.message, rows: [] };
  }
  if (labCache.size > 12) labCache.clear();
  labCache.set(key, lab);
  return lab;
}

/** Shared accessor so other cards (executive forecast) can read the same verified lab. */
export function getGannLabFor(symbol, tf, lookback, candles) {
  return labFor(symbol, tf, lookback, candles);
}

const FAMILY_LABEL = {
  time: 'מחזור זמן',
  confluence: 'התכנסות',
  price: 'רמת Sq9',
  angle: 'זווית מגמה',
  angleBounce: 'זווית כנגיעה',
  box: 'תיבת גאן',
  jenkinsSqrt: 'שורש ג׳נקינס',
  jenkinsTime: 'ריבוע זמן ג׳נקינס',
  jenkinsWave: 'זווית גל ג׳נקינס',
};

/** Card 1 — "מה רואים כאן": every tool explained in plain Hebrew, with the live numbers. */
export function renderGannModuleMapCard(a, cfg, symbol) {
  const topics = Object.entries(GANN_GUIDE_TOPICS);
  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(125, 211, 252, 0.35)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🧭 מה רואים כאן · מפת המודול בעברית פשוטה' }),
        h('div', {
          class: 'card-sub',
          text: `כל כלי בדף הזה מוסבר כאן בשורה אחת: מה הוא רואה, איך קוראים אותו, ומה המספרים אומרים על ${symbol} עכשיו.`,
        }),
      ),
      tag(`${topics.length} כלים`, 'opt'),
    ),
    h('div', {
      class: 'notice',
      style: { fontSize: '12.5px', lineHeight: '1.7', marginBottom: '12px', background: 'rgba(15, 27, 46, 0.9)', borderRight: '3px solid #38bdf8' },
      text: 'איך קוראים את הדף: 1) בחר נכס וטווח זמן. 2) הגרף מציג מחיר אמת + קווי גאן. 3) "מעבדת ההוכחות" למטה בודקת כל קונפיגורציה על ההיסטוריה של הנכס ומראה רק את מה שעמד במבחן. 4) תחזית מוצגת רק מקונפיגורציה שהוכיחה את עצמה — אחרת כתוב במפורש שאין כזו.',
    }),
    h('div', { class: 'grid cols-3', style: { gap: '10px' } },
      topics.map(([id, t]) => {
        const readout = (() => {
          try { return (t.liveReadout?.(a, symbol, cfg) || []).slice(0, 2); } catch { return []; }
        })();
        return h('div', {
          class: 'panel',
          style: { padding: '12px', borderRadius: '10px', background: 'rgba(10, 18, 32, 0.85)', border: '1px solid rgba(56, 189, 248, 0.18)' },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' } },
            h('span', { text: t.icon || '•', style: { fontSize: '16px' } }),
            h('b', { style: { fontSize: '13px' }, text: t.title }),
          ),
          h('div', { class: 'small muted', style: { lineHeight: '1.6', marginBottom: '6px' }, text: t.short }),
          h('div', { class: 'tiny', style: { lineHeight: '1.6', marginBottom: '6px' } },
            h('span', { class: 'muted', text: 'בגרף: ' }),
            h('span', { text: (t.legend || []).length ? `${t.legend.length} סימונים — ${(t.legend[0] || '').slice(0, 90)}…` : '—' }),
          ),
          readout.length
            ? h('ul', { class: 'tiny', style: { margin: '0 0 6px', paddingInlineStart: '16px', lineHeight: '1.65' } },
                readout.map((line) => h('li', { text: String(line) })),
              )
            : null,
          h('div', { class: 'row wrap', style: { gap: '6px' } }, gannExplainButton(id, a, cfg, symbol, '📖 הסבר מלא')),
        );
      }),
    ),
    h('div', { style: { marginTop: '14px' } },
      h('div', { class: 'eyebrow', text: 'מקורות הידע שאוחדו למודול' }),
      h('div', { class: 'grid cols-3', style: { gap: '8px', marginTop: '6px' } },
        GANN_KNOWLEDGE.map((k) => h('a', {
          href: k.url,
          target: '_blank',
          rel: 'noopener noreferrer',
          class: 'tiny',
          style: { display: 'block', padding: '8px 10px', borderRadius: '8px', background: 'rgba(10, 18, 32, 0.8)', border: '1px solid rgba(148, 163, 184, 0.18)', color: '#7dd3fc', textDecoration: 'none' },
        },
          h('div', { style: { fontWeight: 600 }, text: `${k.kind === 'youtube' ? '▶️' : '🐙'} ${k.title}` }),
          h('div', { class: 'muted', style: { marginTop: '2px', color: '#94a3b8' }, text: k.note }),
        )),
      ),
    ),
  );
}

/** Card 2 — the proof lab: configurations that earned the right to forecast. */
export function renderGannProofLabCard({ candles, symbol, tf, lookback = 12, a, onLookback }) {
  const lab = labFor(symbol, tf, lookback, candles);
  if (!lab) {
    return h('div', { class: 'card', style: { marginTop: '14px' } },
      h('h2', { text: '🔬 מעבדת הוכחות גאן' }),
      h('div', { class: 'muted small', text: 'טוען נרות אמת… ברגע שהנתונים יגיעו כל 34 הקונפיגורציות ייבדקו על ההיסטוריה של הנכס.' }),
    );
  }
  if (!lab.ok) {
    return h('div', { class: 'card', style: { marginTop: '14px' } },
      h('h2', { text: '🔬 מעבדת הוכחות גאן' }),
      h('div', { class: 'notice red', text: lab.error || 'אין מספיק נתונים' }),
    );
  }

  const f = lab.forecast;
  const provenLevels = f.levels || [];
  const provenDates = f.dates || [];
  const g = GANN_LAB_GATES;

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(52, 211, 153, 0.4)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: `🔬 מעבדת הוכחות גאן · ${lab.passed}/${lab.tested} קונפיגורציות עמדו במבחן ההיסטורי` }),
        h('div', {
          class: 'card-sub',
          text: `${num(lab.bars, 0)} נרות ${tf} · ${num(lab.pivots, 0)} פיבוטים מרכזיים · בדיקה על ההיסטוריה של ${symbol} עצמו, כולל בסיס השוואה אקראי לכל קונפיגורציה.`,
        }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        [8, 12, 20].map((lb) => h('button', {
          class: 'btn btn-sm' + (link18(lookback, lb) ? ' btn-primary' : ''),
          style: { opacity: lookback === lb ? 1 : 0.7 },
          onclick: () => onLookback?.(lb),
        }, lb === 8 ? 'רגיש (8)' : lb === 12 ? 'מאוזן (12)' : 'שמרן (20)')),
        tag(lab.synthetic ? 'נתוני דמה — לא מוצגת תחזית' : 'נתוני אמת', lab.synthetic ? 'red' : 'live'),
      ),
    ),

    h('div', {
      class: 'notice',
      style: { fontSize: '13px', lineHeight: '1.7', marginBottom: '10px', background: 'rgba(6, 20, 16, 0.9)', borderRight: '3px solid #34d399' },
      text: gannLabHeadline(lab),
    }),

    // Forecast — proven only
    h('div', { class: 'grid cols-3', style: { gap: '10px', marginBottom: '12px' } },
      h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(8, 20, 16, 0.8)', border: '1px solid rgba(52, 211, 153, 0.25)' } },
        h('div', { class: 'eyebrow', text: 'חלונות זמן מוכחים' }),
        provenDates.length
          ? h('div', { style: { marginTop: '6px' } }, provenDates.map((d) => h('div', { class: 'small', style: { marginBottom: '6px' } },
              h('b', { class: 'mono', text: d.date }),
              h('span', { class: 'muted', text: ` · בעוד ${d.daysAhead} ימים · ${d.strength} מחזורים · ביטחון ${d.confidence}%` }),
              h('div', { class: 'tiny muted', text: (d.configs || []).join(' + ') }),
            )))
          : h('div', { class: 'small muted', text: 'אין מחזור זמן שעמד בשער על הנכס הזה — לכן לא מוצג תאריך. תאריך מומצא הוא נזק, לא תחזית.' }),
        f.watch?.length
          ? h('div', { style: { marginTop: '8px', borderTop: '1px dashed rgba(148,163,184,0.25)', paddingTop: '6px' } },
              h('div', { class: 'tiny muted', text: 'חלונות מעקב לא־מוכחים (מידע בלבד, לא תחזית):' }),
              f.watch.map((w) => h('div', { class: 'tiny muted', text: `${w.date} · ${w.config} · פגיעה היסטורית ${Math.round(w.hitRate * 100)}% · ליפט ${w.lift}` })),
            )
          : null,
      ),
      h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(8, 20, 16, 0.8)', border: '1px solid rgba(52, 211, 153, 0.25)' } },
        h('div', { class: 'eyebrow', text: 'רמות מוכחות סביב המחיר' }),
        provenLevels.length
          ? h('div', { style: { marginTop: '6px' } }, provenLevels.map((lv) => h('div', { class: 'small', style: { marginBottom: '5px' } },
              tag(lv.side, lv.side === 'תמיכה' ? 'live' : 'paused'),
              h('b', { class: 'mono', style: { marginInlineStart: '6px' }, text: num(lv.price, 2) }),
              h('span', { class: 'muted', text: ` (${lv.distPct > 0 ? '+' : ''}${lv.distPct}%)` }),
              h('div', { class: 'tiny muted', text: `${lv.config} מעוגן ב${lv.anchorType} ${num(lv.anchor, 2)} · החזיקה ${Math.round(lv.holdRate * 100)}% מהנגיעות` }),
            )))
          : h('div', { class: 'small muted', text: 'אין רמת Sq9 מוכחת בטווח סביר מהמחיר הנוכחי.' }),
      ),
      h('div', { class: 'panel', style: { padding: '10px', borderRadius: '10px', background: 'rgba(8, 20, 16, 0.8)', border: '1px solid rgba(52, 211, 153, 0.25)' } },
        h('div', { class: 'eyebrow', text: 'הטיה ותיבת גאן' }),
        f.bias?.length
          ? f.bias.map((b) => h('div', { class: 'small', style: { marginTop: '6px' } },
              tag(b.above ? 'מעל הקו · שורי' : 'מתחת לקו · דובי', b.above ? 'live' : 'red'),
              h('div', { class: 'tiny muted', text: `${b.config} ב-${num(b.line, 2)} · כיוון נכון ${Math.round(b.hitRate * 100)}% · יתרון ${b.edgePct}%` }),
            ))
          : h('div', { class: 'small muted', text: 'אף זווית לא עברה את שער הכיוון על הנכס הזה — לכן אין הטיית זווית מוצהרת.' }),
        f.box
          ? h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: `${f.box.label}: החזקה ${Math.round(f.box.holdRate * 100)}% מ-${f.box.samples} מבחנים` })
          : null,
        h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: '1.6' }, text: `שערים: מדגם ≥${g.minSamples} · פגיעה ≥${Math.round(g.minHitRate * 100)}% · ליפט ≥${g.minLift} · החזקת רמה ≥${Math.round(g.minPriceBounce * 100)}%` }),
      ),
    ),

    // Full test table
    h('div', { class: 'table-wrap', style: { maxHeight: '430px', overflowY: 'auto' } },
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'קונפיגורציה' }),
          h('th', { text: 'סוג' }),
          h('th', { text: 'מדגם' }),
          h('th', { text: 'פגיעה' }),
          h('th', { text: 'בסיס אקראי' }),
          h('th', { text: 'ליפט' }),
          h('th', { text: 'פסק דין' }),
        )),
        h('tbody', {}, lab.rows.map((r) => h('tr', {},
          h('td', { class: 'small' },
            h('div', { style: { fontWeight: 600 }, text: r.label }),
            h('div', { class: 'tiny muted', text: r.rule }),
          ),
          h('td', { class: 'tiny muted', text: FAMILY_LABEL[r.family] || r.family }),
          h('td', { class: 'num mono tiny', text: num(r.samples, 0) }),
          h('td', { class: 'num mono tiny ' + (r.pass ? 'green' : ''), text: `${Math.round((r.hitRate || 0) * 100)}%` }),
          h('td', { class: 'num mono tiny muted', text: `${Math.round((r.baseline || 0) * 100)}%` }),
          h('td', { class: 'num mono tiny', text: r.lift }),
          h('td', {},
            tag(r.pass ? '✓ מוכח' : '✗ נפסל', r.pass ? 'live' : 'paused'),
            h('div', { class: 'tiny muted', style: { maxWidth: '330px' }, text: r.pass ? (r.origin || '') : ((r.reasons || [])[0] || '') }),
            r.complement && r.complement.hitRate >= 0.6
              ? h('div', { class: 'tiny', style: { color: '#fbbf24' }, text: `↔ מסקנה נגדית: ${r.complement.label} ${Math.round(r.complement.hitRate * 100)}%` })
              : null,
          ),
        ))),
      ),
    ),
    h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: '1.7' },
      text: 'הערה מתודולוגית: כל שורה נמדדה רק על נרות שקדמו לתחזית (אין מבט קדימה). "בסיס אקראי" הוא הסיכוי לנחש נכון בלי גאן על אותו נכס — קונפיגורציה נפסלת אם היא לא מנצחת אותו. שינוי הרגישות משנה את הגדרת הפיבוטים המרכזיים ולכן גם את הפסק דין — זה בכוונה, כדי שתראה כמה התוצאה יציבה.',
    }),
  );
}

// Small helper kept local to avoid importing layout utilities into this presentation file.
function link18(a, b) { return Number(a) === Number(b); }
