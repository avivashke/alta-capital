// Interactive Gann Layer for the Forecast Map (TradingView-style workspace)
// - Horizontal Gann eighths (0/8 … 8/8 + 1/3, 2/3) drawn across the chart with clear labels
// - Clickable pivot handles (swing highs / lows). Clicking a pivot opens a popover with
//   suggestions to stretch a Gann Box (Square of Price & Time) or draw Gann angles,
//   with suggested target points (next/previous opposite pivots, square-out, time cycles)
//   or a manual target picked directly on the chart (live preview + magnet to pivots).
// - User-created boxes / fans are persisted per symbol+timeframe (store → cross-device sync)
//   and every object is individually selectable and deletable.
// All geometry is stored in (time, price) and re-projected through the chart's logical
// index space, so objects stay glued to candles on zoom, pan, resize and history backfill.

import { store } from '../store.js';
import { toast } from '../ui.js';
import { formatPrice } from './i18n.js';
import { square9FromTwoPoints } from '../gann_square9.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const GANN_ANGLES = [
  { id: '8x1', ratio: 8, color: '#f43f5e' },
  { id: '4x1', ratio: 4, color: '#fb923c' },
  { id: '3x1', ratio: 3, color: '#facc15' },
  { id: '2x1', ratio: 2, color: '#a3e635' },
  { id: '1x1', ratio: 1, color: '#38bdf8', main: true },
  { id: '1x2', ratio: 1 / 2, color: '#a3e635' },
  { id: '1x3', ratio: 1 / 3, color: '#facc15' },
  { id: '1x4', ratio: 1 / 4, color: '#fb923c' },
  { id: '1x8', ratio: 1 / 8, color: '#f43f5e' },
];

const EIGHTH_RATIOS = [
  { r: 0, label: '0/8', strong: true },
  { r: 0.125, label: '1/8' },
  { r: 0.25, label: '2/8', strong: true },
  { r: 1 / 3, label: '1/3', third: true },
  { r: 0.375, label: '3/8' },
  { r: 0.5, label: '4/8', strong: true, half: true },
  { r: 0.625, label: '5/8' },
  { r: 2 / 3, label: '2/3', third: true },
  { r: 0.75, label: '6/8', strong: true },
  { r: 0.875, label: '7/8' },
  { r: 1, label: '8/8', strong: true },
];

const EIGHTH_COLORS = {
  '0/8': '#94a3b8', '8/8': '#94a3b8', '4/8': '#f59e0b', '2/8': '#e0b64a', '6/8': '#e0b64a',
  '1/8': '#38bdf8', '7/8': '#38bdf8', '3/8': '#a855f7', '5/8': '#a855f7', '1/3': '#c084fc', '2/3': '#c084fc',
};

const TIME_PRESETS = [30, 45, 60, 90, 144, 180];

function toSec(t) {
  if (t == null) return null;
  if (typeof t === 'string') return Math.floor(new Date(t).getTime() / 1000);
  if (typeof t === 'object' && t.year) return Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
  return t > 1e11 ? Math.floor(t / 1000) : Math.floor(t);
}

function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function fmtDate(sec, tf) {
  const d = new Date(sec * 1000);
  const intraday = /m|h/.test(tf || '');
  return intraday
    ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}`;
}

export class GannInteractiveManager {
  constructor(svg, engine, { container, symbol, tf, getAnalysis, onChange } = {}) {
    this.svg = svg;
    this.engine = engine;
    this.container = container;
    this.symbol = symbol;
    this.tf = tf;
    this.getAnalysis = getAnalysis || (() => null);
    this.onChange = onChange || (() => {});
    this.showPivots = true;
    this.showEighths = true;
    this.objects = [];
    this.picking = null; // { pivot, kind: 'box'|'fan' }
    this.preview = null;
    this.selectedId = null;
    this.popover = null;
    this.raf = null;
    this.load();
    this.bindChart();
  }

  // ---------- persistence ----------
  get key() {
    return `${this.symbol}|${String(this.tf).toLowerCase()}`;
  }

  load() {
    const all = store.state.gannInteractive || {};
    this.objects = Array.isArray(all[this.key]) ? all[this.key].map((o) => ({ ...o })) : [];
  }

  persist() {
    if (!store.state.gannInteractive || typeof store.state.gannInteractive !== 'object') store.state.gannInteractive = {};
    store.state.gannInteractive[this.key] = this.objects;
    try { store.save(); } catch { /* offline save is best-effort */ }
    this.onChange(this.objects);
  }

  setContext(symbol, tf) {
    this.symbol = symbol;
    this.tf = tf;
    this.cancelPicking();
    this.hidePopover();
    this.load();
    this.render();
  }

  addObject(obj) {
    const o = { id: `gi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now(), ...obj };
    this.objects.push(o);
    this.persist();
    this.render();
    return o;
  }

  removeObject(id) {
    this.objects = this.objects.filter((o) => o.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.persist();
    this.hidePopover();
    this.render();
  }

  updateObject(id, patch) {
    const o = this.objects.find((x) => x.id === id);
    if (!o) return;
    Object.assign(o, patch);
    this.persist();
    this.render();
  }

  clearAll() {
    this.objects = [];
    this.persist();
    this.hidePopover();
    this.render();
  }

  // ---------- coordinate helpers ----------
  candles() {
    return this.engine?.candles || [];
  }

  times() {
    const c = this.candles();
    if (this._timesSrc === c && this._timesLen === c.length) return this._times;
    this._times = c.map((k) => toSec(k.t ?? k.time));
    this._timesSrc = c;
    this._timesLen = c.length;
    return this._times;
  }

  barSec() {
    const t = this.times();
    if (t.length < 3) return 3600;
    const diffs = [];
    for (let i = Math.max(1, t.length - 30); i < t.length; i++) diffs.push(t[i] - t[i - 1]);
    diffs.sort((a, b) => a - b);
    return Math.max(60, diffs[Math.floor(diffs.length / 2)] || 3600);
  }

  timeToLogical(sec) {
    const t = this.times();
    const n = t.length;
    if (!n) return null;
    const step = this.barSec();
    if (sec >= t[n - 1]) return n - 1 + (sec - t[n - 1]) / step;
    if (sec <= t[0]) return (sec - t[0]) / step;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t[mid] <= sec) lo = mid; else hi = mid;
    }
    const span = t[hi] - t[lo] || step;
    return lo + (sec - t[lo]) / span;
  }

  logicalToTime(logical) {
    const t = this.times();
    const n = t.length;
    if (!n) return null;
    const step = this.barSec();
    if (logical >= n - 1) return Math.round(t[n - 1] + (logical - (n - 1)) * step);
    if (logical <= 0) return Math.round(t[0] + logical * step);
    const i = Math.floor(logical);
    return Math.round(t[i] + (logical - i) * ((t[i + 1] - t[i]) || step));
  }

  x(sec) {
    const ts = this.engine?.chart?.timeScale();
    if (!ts) return null;
    const lg = this.timeToLogical(sec);
    if (lg == null) return null;
    const v = ts.logicalToCoordinate(lg);
    return v == null ? null : v;
  }

  y(price) {
    const v = this.engine?.mainSeries?.priceToCoordinate(price);
    return v == null ? null : v;
  }

  width() {
    return this.svg.clientWidth || this.container?.clientWidth || 800;
  }

  height() {
    return this.svg.clientHeight || this.container?.clientHeight || 500;
  }

  // Default 1x1 scale: price units per bar, derived from the visible structure (range / time).
  defaultScale() {
    const c = this.candles();
    const n = c.length;
    if (n < 10) return 1;
    const look = Math.min(120, n);
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = n - look; i < n; i++) {
      hi = Math.max(hi, Number(c[i].h ?? c[i].high));
      lo = Math.min(lo, Number(c[i].l ?? c[i].low));
    }
    return Math.max(1e-9, (hi - lo) / look);
  }

  pivots() {
    const a = this.getAnalysis();
    const src = Array.isArray(a?.pivots) ? a.pivots : [];
    return src
      .map((p) => ({ t: toSec(p.t), price: Number(p.price), type: p.type === 'high' ? 'high' : 'low' }))
      .filter((p) => Number.isFinite(p.price) && p.t)
      .sort((a1, b1) => a1.t - b1.t);
  }

  nearestPivot(sec, price, maxBars = 3) {
    const lg = this.timeToLogical(sec);
    let best = null;
    let bestD = Infinity;
    for (const p of this.pivots()) {
      const d = Math.abs(this.timeToLogical(p.t) - lg);
      if (d <= maxBars) {
        const score = d + Math.abs(p.price - price) / Math.max(1e-9, price) * 50;
        if (score < bestD) { bestD = score; best = p; }
      }
    }
    return best;
  }

  // ---------- chart binding ----------
  bindChart() {
    const chart = this.engine?.chart;
    if (!chart) return;
    try {
      chart.timeScale().subscribeVisibleLogicalRangeChange(() => this.scheduleRender());
    } catch { /* noop */ }
    try {
      chart.subscribeClick((param) => this.onChartClick(param));
      chart.subscribeCrosshairMove((param) => this.onCrosshair(param));
    } catch { /* noop */ }
    this._keyHandler = (e) => {
      if (e.key === 'Escape' && (this.picking || this.popover)) {
        this.cancelPicking();
        this.hidePopover();
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedId && !/input|textarea|select/i.test(e.target?.tagName || '')) {
        e.preventDefault();
        this.removeObject(this.selectedId);
        toast('האובייקט נמחק מהגרף', 'ok');
      }
    };
    window.addEventListener('keydown', this._keyHandler);
  }

  scheduleRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.render();
    });
  }

  pointToTimePrice(param) {
    if (!param?.point) return null;
    const ts = this.engine.chart.timeScale();
    const lg = ts.coordinateToLogical(param.point.x);
    const price = this.engine.mainSeries.coordinateToPrice(param.point.y);
    if (lg == null || price == null) return null;
    return { t: this.logicalToTime(lg), price: Number(price) };
  }

  onCrosshair(param) {
    if (!this.picking) return;
    const tp = this.pointToTimePrice(param);
    if (!tp) return;
    const snap = this.nearestPivot(tp.t, tp.price, 2);
    const target = snap && snap.t !== this.picking.pivot.t ? { t: snap.t, price: snap.price, snapped: true } : tp;
    this.preview = this.buildFromTarget(this.picking.kind, this.picking.pivot, target, true);
    this.scheduleRender();
  }

  onChartClick(param) {
    if (!this.picking) return;
    const tp = this.pointToTimePrice(param);
    if (!tp) return;
    const snap = this.nearestPivot(tp.t, tp.price, 2);
    const target = snap && snap.t !== this.picking.pivot.t ? { t: snap.t, price: snap.price } : tp;
    const obj = this.buildFromTarget(this.picking.kind, this.picking.pivot, target, false);
    this.cancelPicking();
    if (obj) {
      const created = this.addObject(obj);
      toast(obj.kind === 'box' ? '▦ ריבוע גאן נמתח לנקודת היעד שבחרת' : '📐 זוויות גאן שורטטו לפי היעד שבחרת', 'ok');
      this.selectedId = created.id;
      this.render();
    }
  }

  startPicking(pivot, kind) {
    this.hidePopover();
    this.picking = { pivot, kind };
    this.svg.style.cursor = 'crosshair';
    this.showHint(kind === 'box'
      ? '▦ לחץ על הגרף לבחירת נקודת היעד של הריבוע (נצמד אוטומטית לנקודות ציר) · Esc לביטול'
      : '📐 לחץ על נקודת יעד — הזווית 1x1 תעבור דרכה וכל המניפה תכויל לפיה · Esc לביטול');
  }

  cancelPicking() {
    this.picking = null;
    this.preview = null;
    if (this.svg) this.svg.style.cursor = 'default';
    this.hideHint();
    this.scheduleRender();
  }

  showHint(text) {
    this.hideHint();
    const d = document.createElement('div');
    d.className = 'tv-gann-hint';
    Object.assign(d.style, {
      position: 'absolute', bottom: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: '27',
      background: 'rgba(15,23,42,0.95)', border: '1px solid rgba(250,204,21,0.6)', color: '#fde68a',
      padding: '6px 12px', borderRadius: '8px', fontSize: '12px', direction: 'rtl', pointerEvents: 'none',
      boxShadow: '0 8px 24px rgba(0,0,0,0.6)', maxWidth: '90%', textAlign: 'center',
    });
    d.textContent = text;
    this.container.appendChild(d);
    this.hintEl = d;
  }

  hideHint() {
    if (this.hintEl) { this.hintEl.remove(); this.hintEl = null; }
  }

  // ---------- object builders ----------
  buildFromTarget(kind, pivot, target, isPreview) {
    if (!pivot || !target) return null;
    const bars = this.timeToLogical(target.t) - this.timeToLogical(pivot.t);
    if (kind === 'box') {
      if (Math.abs(bars) < 1 || Math.abs(target.price - pivot.price) <= 0) return null;
      return {
        kind: 'box', t1: pivot.t, p1: pivot.price, t2: target.t, p2: target.price,
        divisions: 'both', label: isPreview ? 'תצוגה מקדימה' : 'ריבוע ידני', preview: isPreview,
      };
    }
    if (Math.abs(bars) < 1) return null;
    const scale = Math.abs(target.price - pivot.price) / Math.abs(bars);
    const dir = target.price >= pivot.price ? 1 : -1;
    return {
      kind: 'fan', t1: pivot.t, p1: pivot.price, dir, scale: Math.max(1e-9, scale),
      angles: 'all', label: isPreview ? 'תצוגה מקדימה' : 'מניפה מכוילת ליעד', preview: isPreview,
    };
  }

  boxSuggestions(pivot) {
    const piv = this.pivots();
    const opposite = piv.filter((p) => p.type !== pivot.type);
    const step = this.barSec();
    const pivL = this.timeToLogical(pivot.t);
    const after = opposite.filter((p) => p.t > pivot.t).slice(0, 3);
    const before = opposite.filter((p) => p.t < pivot.t).slice(-2).reverse();
    const out = [];
    for (const p of after) {
      const bars = Math.round(this.timeToLogical(p.t) - pivL);
      out.push({
        label: `${p.type === 'high' ? '⬆ לשיא הבא' : '⬇ לשפל הבא'} · ${formatPrice(p.price)} · ${bars} נרות`,
        obj: { kind: 'box', t1: pivot.t, p1: pivot.price, t2: p.t, p2: p.price, divisions: 'both', label: 'ציר → ציר' },
      });
    }
    for (const p of before) {
      const bars = Math.round(pivL - this.timeToLogical(p.t));
      out.push({
        label: `${p.type === 'high' ? '⬆ מהשיא הקודם' : '⬇ מהשפל הקודם'} · ${formatPrice(p.price)} · ${bars} נרות`,
        obj: { kind: 'box', t1: p.t, p1: p.price, t2: pivot.t, p2: pivot.price, divisions: 'both', label: 'ציר קודם → ציר' },
      });
    }
    // Square-out: price range of the swing converted to time through the 1x1 scale
    const ref = after[0] || before[0];
    const scale = this.defaultScale();
    if (ref) {
      const range = Math.abs(ref.price - pivot.price);
      const sqBars = Math.max(5, Math.round(range / scale));
      const dir = ref.price >= pivot.price ? 1 : -1;
      out.push({
        label: `⧈ Square-Out (מחיר = זמן) · ${sqBars} נרות קדימה`,
        obj: { kind: 'box', t1: pivot.t, p1: pivot.price, t2: pivot.t + sqBars * step, p2: pivot.price + dir * range, divisions: 'both', label: 'Square-Out' },
      });
    }
    const dirDefault = pivot.type === 'low' ? 1 : -1;
    for (const b of TIME_PRESETS.slice(0, 4)) {
      out.push({
        label: `⏱ ריבוע זמן ${b} נרות · טווח מחיר ${formatPrice(b * scale)}`,
        obj: { kind: 'box', t1: pivot.t, p1: pivot.price, t2: pivot.t + b * step, p2: pivot.price + dirDefault * b * scale, divisions: 'eighths', label: `ריבוע ${b}` },
      });
    }
    return out;
  }

  fanSuggestions(pivot) {
    const piv = this.pivots();
    const pivL = this.timeToLogical(pivot.t);
    const dirDefault = pivot.type === 'low' ? 1 : -1;
    const scale = this.defaultScale();
    const out = [
      {
        label: `🪭 מניפת 9 זוויות ${dirDefault > 0 ? 'עולה מהשפל' : 'יורדת מהשיא'} (סקאלה אוטומטית)`,
        obj: { kind: 'fan', t1: pivot.t, p1: pivot.price, dir: dirDefault, scale, angles: 'all', label: 'סקאלה אוטומטית' },
      },
      {
        label: `╱ זווית 1x1 בלבד (45° מחיר=זמן)`,
        obj: { kind: 'fan', t1: pivot.t, p1: pivot.price, dir: dirDefault, scale, angles: '1x1', label: '1x1' },
      },
    ];
    const opposite = piv.filter((p) => p.type !== pivot.type && Math.abs(this.timeToLogical(p.t) - pivL) >= 2);
    const targets = [...opposite.filter((p) => p.t > pivot.t).slice(0, 2), ...opposite.filter((p) => p.t < pivot.t).slice(-1)];
    for (const p of targets) {
      const bars = Math.abs(this.timeToLogical(p.t) - pivL);
      const sc = Math.abs(p.price - pivot.price) / Math.max(1, bars);
      out.push({
        label: `🎯 כיול 1x1 דרך ${p.type === 'high' ? 'השיא' : 'השפל'} ${formatPrice(p.price)} (${fmtDate(p.t, this.tf)})`,
        obj: { kind: 'fan', t1: pivot.t, p1: pivot.price, dir: dirDefault, scale: Math.max(1e-9, sc), angles: 'all', label: 'מכויל לציר' },
      });
    }
    return out;
  }

  // ---------- popovers ----------
  hidePopover() {
    if (this.popover) { this.popover.remove(); this.popover = null; }
  }

  makePopover(xPx, yPx) {
    this.hidePopover();
    const pop = document.createElement('div');
    pop.className = 'tv-gann-pivot-popover';
    Object.assign(pop.style, {
      position: 'absolute', zIndex: '28', width: '300px', maxHeight: '70%', overflowY: 'auto',
      background: 'rgba(11,18,32,0.98)', border: '1px solid rgba(250,204,21,0.45)', borderRadius: '10px',
      padding: '10px', boxShadow: '0 16px 40px rgba(0,0,0,0.75)', fontSize: '12px', color: '#e2e8f0',
      direction: 'rtl', pointerEvents: 'auto',
    });
    const W = this.width();
    const H = this.height();
    pop.style.left = `${Math.max(8, Math.min(W - 310, xPx + 14))}px`;
    pop.style.top = `${Math.max(8, Math.min(H - 260, yPx - 20))}px`;
    pop.addEventListener('mousedown', (e) => e.stopPropagation());
    pop.addEventListener('click', (e) => e.stopPropagation());
    this.container.appendChild(pop);
    this.popover = pop;
    return pop;
  }

  section(pop, title) {
    const h = document.createElement('div');
    h.textContent = title;
    Object.assign(h.style, { fontWeight: '700', color: '#fde68a', margin: '8px 0 4px', fontSize: '12px' });
    pop.appendChild(h);
  }

  actionBtn(pop, label, onClick, { primary = false, danger = false } = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    Object.assign(b.style, {
      display: 'block', width: '100%', textAlign: 'right', margin: '2px 0', padding: '5px 8px',
      borderRadius: '6px', cursor: 'pointer', fontSize: '11.5px', direction: 'rtl',
      border: `1px solid ${danger ? 'rgba(248,113,113,0.5)' : primary ? 'rgba(56,189,248,0.55)' : 'rgba(255,255,255,0.1)'}`,
      background: danger ? 'rgba(220,38,38,0.18)' : primary ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.04)',
      color: danger ? '#fca5a5' : '#e2e8f0',
    });
    b.onmouseenter = () => { b.style.background = danger ? 'rgba(220,38,38,0.3)' : 'rgba(56,189,248,0.25)'; };
    b.onmouseleave = () => { b.style.background = danger ? 'rgba(220,38,38,0.18)' : primary ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.04)'; };
    b.onclick = (e) => { e.stopPropagation(); onClick(); };
    pop.appendChild(b);
    return b;
  }

  previewOnHover(btn, obj) {
    btn.addEventListener('mouseenter', () => { this.preview = { ...obj, preview: true }; this.scheduleRender(); });
    btn.addEventListener('mouseleave', () => { this.preview = null; this.scheduleRender(); });
  }

  openPivotMenu(pivot, xPx, yPx) {
    const pop = this.makePopover(xPx, yPx);
    const head = document.createElement('div');
    Object.assign(head.style, { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' });
    const title = document.createElement('strong');
    title.style.color = pivot.type === 'high' ? '#fb7185' : '#34d399';
    title.textContent = `${pivot.type === 'high' ? '▲ שיא' : '▼ שפל'} · ${formatPrice(pivot.price)} · ${fmtDate(pivot.t, this.tf)}`;
    const close = document.createElement('button');
    close.textContent = '✕';
    Object.assign(close.style, { background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '13px' });
    close.onclick = () => { this.preview = null; this.hidePopover(); this.scheduleRender(); };
    head.append(title, close);
    pop.appendChild(head);

    const add = (obj, msg) => {
      this.preview = null;
      const created = this.addObject(obj);
      this.selectedId = created.id;
      this.hidePopover();
      this.render();
      toast(msg, 'ok');
    };

    this.section(pop, '▦ מתיחת ריבוע גאן (מחיר × זמן)');
    for (const s of this.boxSuggestions(pivot)) {
      const b = this.actionBtn(pop, s.label, () => add(s.obj, `▦ נוצר ריבוע גאן: ${s.obj.label}`));
      this.previewOnHover(b, s.obj);
    }
    this.actionBtn(pop, '🖱 בחר נקודת יעד ידנית על הגרף…', () => this.startPicking(pivot, 'box'), { primary: true });

    this.section(pop, '📐 שרטוט זוויות גאן');
    for (const s of this.fanSuggestions(pivot)) {
      const b = this.actionBtn(pop, s.label, () => add(s.obj, `📐 שורטטו זוויות גאן: ${s.obj.label}`));
      this.previewOnHover(b, s.obj);
    }
    this.actionBtn(pop, '🖱 כייל זווית 1x1 לנקודה שתבחר על הגרף…', () => this.startPicking(pivot, 'fan'), { primary: true });

    // Manual range (bars + target price)
    this.section(pop, '✍️ טווח ידני');
    const row = document.createElement('div');
    Object.assign(row.style, { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' });
    const barsIn = document.createElement('input');
    barsIn.type = 'number'; barsIn.min = '2'; barsIn.placeholder = 'נרות (זמן)'; barsIn.value = '90';
    const priceIn = document.createElement('input');
    priceIn.type = 'number'; priceIn.step = 'any';
    priceIn.placeholder = 'מחיר יעד';
    const scale = this.defaultScale();
    priceIn.value = String(+(pivot.price + (pivot.type === 'low' ? 1 : -1) * 90 * scale).toFixed(4));
    for (const inp of [barsIn, priceIn]) {
      inp.className = 'input';
      Object.assign(inp.style, { padding: '4px 6px', fontSize: '11.5px', direction: 'ltr' });
      inp.addEventListener('keydown', (e) => e.stopPropagation());
    }
    row.append(barsIn, priceIn);
    pop.appendChild(row);
    const manualObj = (kind) => {
      const bars = Math.max(2, Number(barsIn.value) || 90);
      const target = Number(priceIn.value);
      if (!Number.isFinite(target) || target === pivot.price) { toast('הזן מחיר יעד שונה ממחיר הציר', 'warn'); return null; }
      const t2 = this.logicalToTime(this.timeToLogical(pivot.t) + bars);
      return kind === 'box'
        ? { kind: 'box', t1: pivot.t, p1: pivot.price, t2, p2: target, divisions: 'both', label: `ידני ${bars} נרות` }
        : { kind: 'fan', t1: pivot.t, p1: pivot.price, dir: target >= pivot.price ? 1 : -1, scale: Math.abs(target - pivot.price) / bars, angles: 'all', label: `ידני ${bars} נרות` };
    };
    const btnRow = document.createElement('div');
    Object.assign(btnRow.style, { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '4px' });
    pop.appendChild(btnRow);
    const bBox = this.actionBtn(btnRow, '▦ צור ריבוע', () => { const o = manualObj('box'); if (o) add(o, '▦ ריבוע ידני נוצר'); }, { primary: true });
    const bFan = this.actionBtn(btnRow, '📐 צור זוויות', () => { const o = manualObj('fan'); if (o) add(o, '📐 זוויות ידניות שורטטו'); }, { primary: true });
    bBox.style.textAlign = 'center';
    bFan.style.textAlign = 'center';
  }

  openObjectMenu(obj, xPx, yPx) {
    this.selectedId = obj.id;
    this.render();
    const pop = this.makePopover(xPx, yPx);
    const title = document.createElement('strong');
    title.style.color = '#38bdf8';
    if (obj.kind === 'box') {
      const bars = Math.round(Math.abs(this.timeToLogical(obj.t2) - this.timeToLogical(obj.t1)));
      title.textContent = `▦ ריבוע גאן · ${formatPrice(Math.min(obj.p1, obj.p2))} – ${formatPrice(Math.max(obj.p1, obj.p2))} · ${bars} נרות`;
    } else {
      title.textContent = `📐 זוויות גאן · 1x1 = ${formatPrice(obj.scale)} לנר · ${obj.dir > 0 ? 'עולה' : 'יורדת'}`;
    }
    pop.appendChild(title);
    if (obj.kind === 'box') {
      this.section(pop, 'חלוקות פנימיות');
      for (const [v, l] of [['eighths', 'שמיניות 1/8'], ['thirds', 'שלישים 1/3'], ['both', 'שמיניות + שלישים']]) {
        this.actionBtn(pop, `${obj.divisions === v ? '● ' : '○ '}${l}`, () => { this.updateObject(obj.id, { divisions: v }); this.openObjectMenu(this.objects.find((o) => o.id === obj.id), xPx, yPx); });
      }
      this.actionBtn(pop, '🪭 הוסף מניפה מתוך פינת הריבוע', () => {
        const bars = Math.abs(this.timeToLogical(obj.t2) - this.timeToLogical(obj.t1)) || 1;
        this.addObject({ kind: 'fan', t1: obj.t1, p1: obj.p1, dir: obj.p2 >= obj.p1 ? 1 : -1, scale: Math.abs(obj.p2 - obj.p1) / bars, angles: 'all', label: 'מניפת ריבוע' });
        this.hidePopover();
      });
    } else {
      this.actionBtn(pop, '⇅ הפוך כיוון מניפה', () => { this.updateObject(obj.id, { dir: -obj.dir }); this.hidePopover(); });
      this.actionBtn(pop, obj.angles === '1x1' ? '🪭 הצג את כל 9 הזוויות' : '╱ הצג רק 1x1', () => { this.updateObject(obj.id, { angles: obj.angles === '1x1' ? 'all' : '1x1' }); this.hidePopover(); });
      this.actionBtn(pop, '× 2 הכפל סקאלה', () => { this.updateObject(obj.id, { scale: obj.scale * 2 }); this.hidePopover(); });
      this.actionBtn(pop, '÷ 2 חצה סקאלה', () => { this.updateObject(obj.id, { scale: obj.scale / 2 }); this.hidePopover(); });
    }
    this.actionBtn(pop, '🗑️ מחק אובייקט זה', () => { this.removeObject(obj.id); toast('האובייקט נמחק', 'ok'); }, { danger: true });
    this.actionBtn(pop, '✕ סגור', () => { this.selectedId = null; this.hidePopover(); this.render(); });
  }

  // ---------- rendering ----------
  render() {
    if (!this.svg || !this.engine?.chart || !this.engine?.mainSeries) return;
    const old = this.svg.querySelector('#tv-gann-interactive-layer');
    if (old) old.remove();
    const g = el('g', { id: 'tv-gann-interactive-layer' });
    if (this.showEighths) this.renderGlobalEighths(g);
    for (const o of this.objects) this.renderObject(g, o);
    if (this.preview) this.renderObject(g, this.preview);
    if (this.showPivots) this.renderPivots(g);
    this.svg.appendChild(g);
  }

  renderGlobalEighths(g) {
    const a = this.getAnalysis();
    const j = a?.jenkins;
    if (!j || !Number.isFinite(j.swingHigh) || !Number.isFinite(j.swingLow)) return;
    const W = this.width();
    const H = this.height();
    const hi = Math.max(j.swingHigh, j.swingLow);
    const lo = Math.min(j.swingHigh, j.swingLow);
    const range = hi - lo;
    if (!(range > 0)) return;
    const priceAxisPad = 70;
    const layer = el('g', { 'data-overlay-type': 'gann_eighths' }, g);
    const placed = [];
    for (const e of EIGHTH_RATIOS) {
      const price = lo + range * e.r;
      const yy = this.y(price);
      if (yy == null || yy < 2 || yy > H - 2) continue;
      const color = EIGHTH_COLORS[e.label] || '#38bdf8';
      el('line', {
        x1: 0, x2: W - priceAxisPad, y1: yy, y2: yy, stroke: color,
        'stroke-width': e.half ? 1.8 : e.strong ? 1.2 : 0.9,
        'stroke-opacity': e.half ? 0.9 : e.strong ? 0.7 : 0.45,
        'stroke-dasharray': e.half ? 'none' : e.third ? '2,4' : '6,4',
      }, layer);
      if (placed.some((p) => Math.abs(p - yy) < 11)) continue; // label collision guard
      placed.push(yy);
      const txt = `${e.label}  ${formatPrice(price)}`;
      const lx = 8;
      el('rect', { x: lx - 3, y: yy - 9, width: txt.length * 6.1 + 6, height: 13, rx: 3, fill: 'rgba(9,15,26,0.82)', stroke: color, 'stroke-opacity': 0.5 }, layer);
      const t = el('text', { x: lx, y: yy + 1, fill: color, 'font-size': 10, 'font-family': 'monospace', 'font-weight': e.strong ? 700 : 500 }, layer);
      t.textContent = txt;
    }
  }

  renderObject(g, o) {
    if (o.kind === 'box') this.renderBox(g, o);
    else if (o.kind === 'fan') this.renderFan(g, o);
  }

  hitHandlers(node, o) {
    if (o.preview) {
      node.style.pointerEvents = 'none';
      return;
    }
    node.style.pointerEvents = 'auto';
    node.style.cursor = 'pointer';
    node.addEventListener('mousedown', (e) => e.stopPropagation());
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = this.container.getBoundingClientRect();
      this.openObjectMenu(o, e.clientX - r.left, e.clientY - r.top);
    });
  }

  renderBox(g, o) {
    const x1 = this.x(o.t1);
    const x2 = this.x(o.t2);
    const y1 = this.y(o.p1);
    const y2 = this.y(o.p2);
    if ([x1, x2, y1, y2].some((v) => v == null)) return;
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bot = Math.max(y1, y2);
    const w = Math.max(2, right - left);
    const hgt = Math.max(2, bot - top);
    const sel = this.selectedId === o.id;
    const grp = el('g', { 'data-overlay-type': 'gann_user_box', opacity: o.preview ? 0.6 : 1 }, g);
    const rect = el('rect', {
      x: left, y: top, width: w, height: hgt,
      fill: o.preview ? 'rgba(250,204,21,0.06)' : 'rgba(56,189,248,0.06)',
      stroke: sel ? '#facc15' : o.preview ? '#facc15' : '#38bdf8',
      'stroke-width': sel ? 2.2 : 1.5, 'stroke-dasharray': o.preview ? '5,4' : 'none',
    }, grp);
    this.hitHandlers(rect, o);

    const lo = Math.min(o.p1, o.p2);
    const hi = Math.max(o.p1, o.p2);
    const div = o.divisions || 'both';
    const ratios = EIGHTH_RATIOS.filter((e) => e.r > 0 && e.r < 1 && (div === 'both' || (div === 'thirds' ? e.third : !e.third)));
    for (const e of ratios) {
      const yy = this.y(lo + (hi - lo) * e.r);
      if (yy == null) continue;
      const color = EIGHTH_COLORS[e.label] || '#38bdf8';
      el('line', { x1: left, x2: right, y1: yy, y2: yy, stroke: color, 'stroke-width': e.half ? 1.5 : 1, 'stroke-opacity': e.half ? 0.9 : 0.55, 'stroke-dasharray': e.half ? 'none' : '3,3', 'pointer-events': 'none' }, grp);
      if (hgt > 70) {
        const t = el('text', { x: right + 4, y: yy + 3, fill: color, 'font-size': 9, 'font-family': 'monospace', 'pointer-events': 'none' }, grp);
        t.textContent = `${e.label} ${formatPrice(lo + (hi - lo) * e.r)}`;
      }
      const xx = left + w * e.r; // matching time division
      el('line', { x1: xx, x2: xx, y1: top, y2: bot, stroke: color, 'stroke-width': 0.8, 'stroke-opacity': e.half ? 0.6 : 0.3, 'stroke-dasharray': '2,4', 'pointer-events': 'none' }, grp);
    }
    // Square of 9 levels driven by the two selected anchors (merged up/down + range eighths)
    try {
      const sq9 = square9FromTwoPoints(o.p1, o.p2);
      const sq9Set = new Set((sq9.levels || []).map((v) => +Number(v).toFixed(6)));
      for (const price of sq9Set) {
        if (!Number.isFinite(price)) continue;
        const yy = this.y(price);
        if (yy == null || yy < top || yy > bot) continue;
        el('line', { x1: left, x2: right, y1: yy, y2: yy, stroke: '#c084fc', 'stroke-width': 0.9, 'stroke-opacity': 0.6, 'stroke-dasharray': '1,2', 'pointer-events': 'none' }, grp);
      }
      // range eighths from the two-point square, labeled
      for (const price of sq9.eighths || []) {
        const yy = this.y(price);
        if (yy == null || yy < top - 1 || yy > bot + 1) continue;
        el('circle', { cx: right + 2, cy: yy, r: 2, fill: '#c084fc', 'pointer-events': 'none' }, grp);
      }
    } catch { /* noop */ }

    // 1x1 diagonals, both directions
    el('line', { x1: left, y1: bot, x2: right, y2: top, stroke: '#34d399', 'stroke-width': 1.3, 'stroke-opacity': 0.75, 'pointer-events': 'none' }, grp);
    el('line', { x1: left, y1: top, x2: right, y2: bot, stroke: '#fb7185', 'stroke-width': 1.3, 'stroke-opacity': 0.75, 'pointer-events': 'none' }, grp);
    // Corner anchors
    for (const [cx, cy] of [[x1, y1], [x2, y2]]) {
      el('circle', { cx, cy, r: sel ? 5 : 3.5, fill: '#facc15', stroke: '#090f1a', 'stroke-width': 1.5, 'pointer-events': 'none' }, grp);
    }
    const bars = Math.round(Math.abs(this.timeToLogical(o.t2) - this.timeToLogical(o.t1)));
    const lbl = el('text', { x: left + 6, y: top - 5, fill: o.preview ? '#fde68a' : '#7dd3fc', 'font-size': 10, 'font-weight': 700, 'font-family': 'Heebo, sans-serif', 'pointer-events': 'none' }, grp);
    lbl.textContent = `▦ ${o.label || 'ריבוע'} · Δ${formatPrice(hi - lo)} · ${bars} נרות`;
  }

  renderFan(g, o) {
    const ts = this.engine.chart.timeScale();
    const x0 = this.x(o.t1);
    const y0 = this.y(o.p1);
    if (x0 == null || y0 == null) return;
    const W = this.width();
    const H = this.height();
    const l0 = this.timeToLogical(o.t1);
    const lEnd = ts.coordinateToLogical(W - 70);
    if (lEnd == null || lEnd <= l0) return;
    const xEnd = ts.logicalToCoordinate(lEnd);
    const sel = this.selectedId === o.id;
    const grp = el('g', { 'data-overlay-type': 'gann_user_fan', opacity: o.preview ? 0.65 : 1 }, g);
    const angles = o.angles === '1x1' ? GANN_ANGLES.filter((a) => a.id === '1x1') : GANN_ANGLES;
    for (const a of angles) {
      const pEnd = o.p1 + o.dir * o.scale * a.ratio * (lEnd - l0);
      let yEnd = this.y(pEnd);
      if (yEnd == null) continue;
      let xe = xEnd;
      // clip ray to the visible pane to keep labels on-screen
      if (yEnd < 0 || yEnd > H) {
        const edge = yEnd < 0 ? 0 : H;
        const f = (edge - y0) / (yEnd - y0);
        if (f > 0 && f < 1) { xe = x0 + (xEnd - x0) * f; yEnd = edge; }
      }
      const line = el('line', {
        x1: x0, y1: y0, x2: xe, y2: yEnd, stroke: a.color,
        'stroke-width': a.main ? (sel ? 2.6 : 2) : (sel ? 1.5 : 1),
        'stroke-opacity': a.main ? 0.95 : 0.6, 'stroke-dasharray': a.main ? 'none' : '5,3',
      }, grp);
      this.hitHandlers(line, o);
      // thicker invisible hit area
      const hit = el('line', { x1: x0, y1: y0, x2: xe, y2: yEnd, stroke: 'transparent', 'stroke-width': 8 }, grp);
      this.hitHandlers(hit, o);
      if (yEnd > 8 && yEnd < H - 4) {
        const t = el('text', { x: Math.min(xe - 30, W - 110), y: yEnd - 3, fill: a.color, 'font-size': a.main ? 10.5 : 9, 'font-weight': a.main ? 800 : 600, 'font-family': 'monospace', 'pointer-events': 'none' }, grp);
        t.textContent = `${a.id} ${formatPrice(pEnd)}`;
      }
    }
    el('circle', { cx: x0, cy: y0, r: sel ? 6 : 4.5, fill: '#facc15', stroke: '#090f1a', 'stroke-width': 2, 'pointer-events': 'none' }, grp);
  }

  renderPivots(g) {
    const H = this.height();
    const W = this.width();
    const layer = el('g', { 'data-overlay-type': 'gann_pivot_handles' }, g);
    const piv = this.pivots();
    for (const p of piv) {
      const xx = this.x(p.t);
      const yy = this.y(p.price);
      if (xx == null || yy == null || xx < 0 || xx > W - 60 || yy < 0 || yy > H) continue;
      const isHigh = p.type === 'high';
      const cy = isHigh ? yy - 9 : yy + 9;
      const active = this.picking?.pivot?.t === p.t;
      const c = el('circle', {
        cx: xx, cy, r: active ? 7 : 5.5,
        fill: isHigh ? 'rgba(244,63,94,0.85)' : 'rgba(16,185,129,0.85)',
        stroke: active ? '#facc15' : '#0b1220', 'stroke-width': active ? 2.5 : 1.5,
      }, layer);
      c.style.pointerEvents = 'auto';
      c.style.cursor = 'pointer';
      const tip = el('title', {}, c);
      tip.textContent = `${isHigh ? 'שיא' : 'שפל'} ${formatPrice(p.price)} · לחץ להצעות ריבוע/זוויות`;
      c.addEventListener('mousedown', (e) => e.stopPropagation());
      c.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.picking) {
          // picking mode: pivot click acts as target
          const obj = this.buildFromTarget(this.picking.kind, this.picking.pivot, p, false);
          this.cancelPicking();
          if (obj) { const created = this.addObject(obj); this.selectedId = created.id; this.render(); toast('נוצר לפי נקודת הציר שנבחרה', 'ok'); }
          return;
        }
        const r = this.container.getBoundingClientRect();
        this.openPivotMenu(p, e.clientX - r.left, e.clientY - r.top);
      });
      c.addEventListener('mouseenter', () => c.setAttribute('r', '7.5'));
      c.addEventListener('mouseleave', () => c.setAttribute('r', active ? '7' : '5.5'));
    }
  }

  destroy() {
    this.hidePopover();
    this.hideHint();
    if (this._keyHandler) window.removeEventListener('keydown', this._keyHandler);
    if (this.raf) cancelAnimationFrame(this.raf);
  }
}
