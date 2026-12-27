// Strategy Registry & Proof Dashboard (#/strategies)
//
// Every strategy in the system as its own entity: backtest verdict (historical
// screening — NOT proof) next to its forward paper proof state (the real surface:
// forward ledgers, the Nostro challenge accounts, the paper firm's books).
// Data: data/research/strategy-registry.json, rebuilt by scripts/build_strategy_registry.mjs.
// Paper only. promotionAllowed=false. An honest "failed" here is a result, not an error.

import { h, mount, tag, money, num, notice, empty } from '../ui.js';

let cache = null;
let loadError = null;
let loading = false;
let filter = 'ALL';

const STATUS_META = {
  in_forward_proof: { label: 'בהוכחה קדימה (נייר)', color: '#2f9e6e' },
  passed: { label: 'עבר', color: '#2f9e6e' },
  failed: { label: 'נכשל בבקטסט', color: '#c0453e' },
  candidate: { label: 'מועמד', color: '#b98a1c' },
  draft: { label: 'טיוטה — ממתין להקפאה', color: '#7a6ff0' },
  analysis_only: { label: 'ניתוח בלבד', color: '#888' },
  paper_book: { label: 'ספר נייר', color: '#3e7cb1' },
};

const FAMILY_LABEL = {
  asset_ta: 'טכני (Asset-TA)', nostro: 'נוסטרו', gann: 'גאן', rumers: 'Rumers',
  rumers_box: 'Rumers Box', ziv_cycles: 'זיו — מחזורים', us_open: 'פתיחת ארה"ב',
  desk_engine: 'מנוע שולחנות', value_books: 'ספרי ערך', exit_overlay: 'שכבת יציאה',
  copy_mirror: 'חיקוי (Copy)',
};

async function load(root, ui, force = false) {
  if (loading || (cache && !force)) return;
  loading = true;
  try {
    const r = await fetch('./data/research/strategy-registry.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    cache = await r.json();
    loadError = null;
  } catch (e) {
    loadError = String(e && e.message || e);
  }
  loading = false;
  renderStrategies(root, ui);
}

function statusChip(s) {
  const m = STATUS_META[s] || { label: s, color: '#888' };
  return h('span', {
    class: 'tag',
    style: { background: m.color + '22', color: m.color, border: `1px solid ${m.color}55`, fontWeight: 600 },
  }, m.label);
}

function backtestCell(s) {
  const b = s.backtest || {};
  if (b.status === 'pass') {
    const m = b.metrics || {};
    return h('div', {},
      tag('PASS ✓', 'good'),
      h('div', { style: { fontSize: '11px', opacity: 0.85, marginTop: '2px' } },
        `נטו ${money(m.netPnl)} · ${num(m.trades)} עסקאות · hit ${m.hitRate ?? '—'} · p=${m.placeboP ?? '—'} · q=${m.q ?? '—'}`));
  }
  if (b.status === 'fail') {
    const m = b.metrics || {};
    return h('div', {},
      tag('FAIL ✗', 'bad'),
      m.netPnl != null
        ? h('div', { style: { fontSize: '11px', opacity: 0.85, marginTop: '2px' } }, `נטו ${money(m.netPnl)} · ${num(m.trades)} עסקאות`)
        : null);
  }
  if (b.status === 'not_run') return tag('לא נבחן', 'warn');
  return tag(b.status || '—');
}

function forwardCell(s) {
  const f = s.forward || {};
  if (f.status === 'active') {
    const parts = [tag('פעיל — נייר חי', 'good')];
    if (f.targetTrades) {
      const done = f.tradesClosed || 0;
      const pctDone = Math.min(100, Math.round((done / f.targetTrades) * 100));
      parts.push(h('div', { style: { marginTop: '4px' } },
        h('div', { style: { height: '6px', background: '#ffffff1a', borderRadius: '3px', overflow: 'hidden' } },
          h('div', { style: { height: '100%', width: pctDone + '%', background: '#2f9e6e' } })),
        h('div', { style: { fontSize: '11px', opacity: 0.85, marginTop: '2px' } },
          `${done}/${f.targetTrades} עסקאות סגורות${f.netPnl != null ? ` · נטו ${money(f.netPnl)}` : ''}`)));
    } else if (f.accounts) {
      parts.push(h('div', { style: { fontSize: '11px', opacity: 0.85, marginTop: '2px' } },
        f.accounts.map((a) => `${a.firm}: ${a.status}`).join(' · ')));
    }
    return h('div', {}, ...parts);
  }
  if (f.status === 'blocked_by_gate') return tag('חסום — שער ההוכחה', 'warn');
  if (f.status === 'not_applicable') return tag('לא רלוונטי', '');
  return tag(f.status || '—');
}

function row(s) {
  return h('tr', {},
    h('td', {},
      h('div', { style: { fontWeight: 600 } }, s.name),
      h('div', { style: { fontSize: '11px', opacity: 0.7 } }, `${s.id} · ${s.origin || ''}`),
      s.backtest?.note ? h('div', { style: { fontSize: '11px', opacity: 0.75, marginTop: '2px', maxWidth: '520px' } }, s.backtest.note) : null,
      s.forward?.note ? h('div', { style: { fontSize: '11px', opacity: 0.75, marginTop: '2px', maxWidth: '520px' } }, s.forward.note) : null),
    h('td', {}, FAMILY_LABEL[s.family] || s.family),
    h('td', {}, `${(s.instruments || []).join(', ')} · ${s.timeframe || ''}`),
    h('td', {}, backtestCell(s)),
    h('td', {}, forwardCell(s)),
    h('td', {}, statusChip(s.status),
      s.mtPrep?.state && s.mtPrep.state !== 'not_started'
        ? h('div', { style: { marginTop: '4px' } }, tag(`MT: ${s.mtPrep.state}`, 'warn'))
        : null));
}

export function renderStrategies(root, ui) {
  if (!cache && !loadError) {
    mount(root, h('div', { class: 'view' }, empty('טוען את רישום האסטרטגיות…')));
    load(root, ui);
    return;
  }
  if (loadError) {
    mount(root, h('div', { class: 'view' }, notice(`שגיאה בטעינת רישום האסטרטגיות: ${loadError}`, 'bad')));
    return;
  }
  const all = cache.strategies || [];
  const counts = cache.counts?.byStatus || {};
  const statuses = ['ALL', ...Object.keys(STATUS_META).filter((k) => counts[k])];
  const shown = filter === 'ALL' ? all : all.filter((s) => s.status === filter);

  mount(root,
    h('div', { class: 'view' },
      h('h2', {}, '🗂 רישום אסטרטגיות — הוכחת רווחיות'),
      notice('בקטסט הוא סינון היסטורי, לא הוכחה. ההוכחה האמיתית היא נייר קדימה: לדג\'רים פעילים, חשבונות אתגר הנוסטרו, וספרי הפירמה. שום דבר כאן אינו חי — promotionAllowed=false.', ''),
      h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '10px 0' } },
        ...statuses.map((st) => h('button', {
          class: 'btn' + (filter === st ? ' primary' : ''),
          onclick: () => { filter = st; renderStrategies(root, ui); },
        }, st === 'ALL' ? `הכול (${all.length})` : `${STATUS_META[st].label} (${counts[st] || 0})`)),
        h('button', { class: 'btn', onclick: () => load(root, ui, true) }, '↻ רענן')),
      h('div', { style: { fontSize: '12px', opacity: 0.8, marginBottom: '8px' } },
        `עודכן: ${cache.generatedAt ? new Date(cache.generatedAt).toLocaleString('he-IL') : '—'} · מדיניות שערים — גאן/סווינג: hit ≥ 0.70 + נטו > 0 + פלצבו p ≤ 0.05 + ‏q ≤ 0.05 + ‏n ≥ 30 · קצר־טווח: שורת רווח נטו אחרי חיכוך + פלצבו + FDR.`),
      shown.length
        ? h('table', { class: 'table', style: { width: '100%' } },
            h('thead', {}, h('tr', {},
              h('th', {}, 'אסטרטגיה'), h('th', {}, 'משפחה'), h('th', {}, 'מכשירים · זמן'),
              h('th', {}, 'בקטסט (סינון)'), h('th', {}, 'הוכחה קדימה (נייר)'), h('th', {}, 'סטטוס'))),
            h('tbody', {}, ...shown.map(row)))
        : empty('אין אסטרטגיות בסטטוס הזה.')));
}
