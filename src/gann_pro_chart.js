// Interactive 2D Gann Pro Canvas Chart Engine (Optuma / GannTrader / TradingView Grade)
// Features:
//  - Full 2D Zoom & Pan in ALL dimensions (X time axis + Y price axis independently or 1x1 locked)
//  - Deep Historical Navigation with interactive bottom Minimap Scrubber + Range Presets (3M..MAX)
//  - Interactive Multi-Anchor Gann Drawing Tools:
//      * 📐 Gann Fan (8x1..1x8) from any chosen Low/High pivot (Up / Down / Both)
//      * ⬜ 2-Point Gann Price-Time Square Box (Low↔High) with 1/8..7/8 levels, diagonals, circle & future time harmonics
//      * 🔯 1-Click Master Gann Square (Sq144 / Sq90 / Sq52) from any chosen point
//  - Automatic Empirical Ideal Price-Time Square Setup rendered & inspectable on the chart
//  - Zero-animation static redraw-on-interaction architecture (60fps crisp HiDPI Canvas)

import { h, toast } from './ui.js';

const STORAGE_PREFIX = 'alta_gann_pro_drawings_v1:';
const DRAWING_PALETTE = ['#38bdf8', '#a78bfa', '#34d399', '#fb7185', '#f97316', '#22d3ee'];
const FAN_SPECS = [
  { name: '8×1', mult: 8,    dash: [2, 3], width: 0.9, alpha: 0.45 },
  { name: '4×1', mult: 4,    dash: [3, 3], width: 1.0, alpha: 0.6 },
  { name: '3×1', mult: 3,    dash: [3, 3], width: 1.0, alpha: 0.55 },
  { name: '2×1', mult: 2,    dash: [],     width: 1.3, alpha: 0.85 },
  { name: '1×1', mult: 1,    dash: [],     width: 2.1, alpha: 1.0 },
  { name: '1×2', mult: 0.5,  dash: [],     width: 1.3, alpha: 0.85 },
  { name: '1×3', mult: 1 / 3, dash: [3, 3], width: 1.0, alpha: 0.55 },
  { name: '1×4', mult: 0.25, dash: [3, 3], width: 1.0, alpha: 0.6 },
  { name: '1×8', mult: 0.125, dash: [2, 3], width: 0.9, alpha: 0.45 },
];
const BOX_RATIOS = [
  { r: 0,     lbl: '0%',   major: true },
  { r: 0.125, lbl: '1/8',  major: false },
  { r: 0.25,  lbl: '25%',  major: true },
  { r: 1 / 3, lbl: '33%',  major: true },
  { r: 0.375, lbl: '3/8',  major: false },
  { r: 0.5,   lbl: '50%',  major: true },
  { r: 0.625, lbl: '5/8',  major: false },
  { r: 2 / 3, lbl: '67%',  major: true },
  { r: 0.75,  lbl: '75%',  major: true },
  { r: 0.875, lbl: '7/8',  major: false },
  { r: 1.0,   lbl: '100%', major: true },
];

function fmtPx(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (Math.abs(n) >= 10) return n.toFixed(2);
  return n.toFixed(4);
}

function fmtDate(ts) {
  if (!Number.isFinite(ts)) return '—';
  try { return new Date(ts).toISOString().slice(0, 10); } catch { return '—'; }
}

function loadSavedDrawings(key) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function saveDrawings(key, list) {
  try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify((list || []).slice(0, 40))); } catch { /* ignore */ }
}

function avgBarMs(candles) {
  if (!candles || candles.length < 2) return 86_400_000;
  const n = candles.length;
  const span = Math.min(n - 1, 60);
  const dt = (candles[n - 1].t - candles[n - 1 - span].t) / span;
  return dt > 0 ? dt : 86_400_000;
}

/**
 * Creates a self-managed, high-DPI interactive 2D Gann Canvas widget.
 * Mounted inside a `data-live-static="1"` host so background store ticks never reset zoom/pan/drawings.
 */
export function createInteractiveGannProChart({
  candles,
  symbol,
  tf,
  snap,
  idealSetup,
  layers,
  squareSize = 144,
  onDrawingsChange = null,
}) {
  const storageKey = `${symbol}|${tf}`;
  const state = {
    candles: candles || [],
    symbol,
    tf,
    snap,
    idealSetup, // active ideal setup object (best or chosen alternative)
    layers: { showIdealSetup: true, ...layers },
    squareSize,
    barMs: avgBarMs(candles),
    // 2D Viewport (X = float bar index, Y = price)
    xStart: 0,
    xEnd: 100,
    yMin: 0,
    yMax: 100,
    yAuto: true,
    lock1x1: false,
    // Interactive tools
    tool: 'pan', // 'pan' | 'fan' | 'square2' | 'square1' | 'hline' | 'erase'
    magnet: true,
    pendingPoint: null, // for 2-click square2
    drawings: loadSavedDrawings(storageKey),
    selectedId: null,
    hoveredDrawingId: null,
    deletePillRect: null, // { id, x, y, w, h } on-canvas clickable delete button for selected drawing
    undoStack: [], // [{ drawings, showIdealSetup, selectedId, label }]
    redoStack: [],
    // Pointer interaction
    hover: null, // { x, y, idx, price, snapType }
    drag: null,  // { mode: 'pan'|'yaxis'|'xaxis'|'minimap', startX, startY, moved, xStart0, xEnd0, yMin0, yMax0 }
  };

  // Layout geometry (updated on resize/render)
  const PAD = { l: 12, r: 78, t: 26, b: 30 };
  let cssW = 940;
  let cssH = 480;
  const miniH = 44;

  // Root DOM container (marked data-live-static so dom_patch preserves zoom/pan/drawings!)
  const root = h('div', { class: 'gp-interactive-wrap', 'data-live-static': '1' });

  // --- Controls Toolbar (Tool Mode + 2D Zoom + History Range Presets) ---
  const toolBar = h('div', { class: 'gp-toolbar' });
  const rangeBar = h('div', { class: 'gp-rangebar' });
  const statusHud = h('div', { class: 'gp-hud mono tiny' });
  const canvasBox = h('div', { class: 'gp-canvas-box' });
  const mainCanvas = document.createElement('canvas');
  mainCanvas.className = 'gp-main-canvas';
  const miniCanvas = document.createElement('canvas');
  miniCanvas.className = 'gp-mini-canvas';
  const drawingsBar = h('div', { class: 'gp-drawings-bar' });

  canvasBox.appendChild(mainCanvas);
  root.appendChild(toolBar);
  root.appendChild(rangeBar);
  root.appendChild(statusHud);
  root.appendChild(canvasBox);
  root.appendChild(miniCanvas);
  root.appendChild(drawingsBar);

  function plotRect() {
    return {
      x: PAD.l,
      y: PAD.t,
      w: Math.max(120, cssW - PAD.l - PAD.r),
      h: Math.max(160, cssH - PAD.t - PAD.b),
    };
  }

  function defaultScale1x1() {
    if (state.idealSetup?.scale1x1 > 0) return state.idealSetup.scale1x1;
    const c = state.candles;
    if (c.length < 20) return 1;
    let sum = 0;
    const len = Math.min(c.length, 60);
    for (let i = c.length - len; i < c.length; i++) sum += (c[i].h - c[i].l);
    return Math.max(1e-6, (sum / len) * 0.65);
  }

  function tsAtIndex(idxFloat) {
    const c = state.candles;
    const n = c.length;
    if (!n) return Date.now();
    const clamped = Math.round(idxFloat);
    if (clamped >= 0 && clamped < n) return c[clamped].t;
    if (clamped < 0) return c[0].t + clamped * state.barMs;
    return c[n - 1].t + (clamped - (n - 1)) * state.barMs;
  }

  function autoFitY() {
    const c = state.candles;
    const n = c.length;
    if (!n) return;
    const i0 = Math.max(0, Math.floor(state.xStart));
    const i1 = Math.min(n - 1, Math.ceil(state.xEnd));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = i0; i <= i1; i++) {
      if (c[i].l < lo) lo = c[i].l;
      if (c[i].h > hi) hi = c[i].h;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = c[n - 1].l * 0.9;
      hi = c[n - 1].h * 1.1;
    }
    // Include spectral forecast points if visible
    if (state.layers.showForecast && state.snap?.fp?.points?.length && state.xEnd >= n - 2) {
      for (const p of state.snap.fp.points) {
        if (p.idx >= state.xStart && p.idx <= state.xEnd) {
          if (p.price < lo) lo = p.price;
          if (p.price > hi) hi = p.price;
        }
      }
    }
    // Include ideal setup anchor prices if anchors are within view
    if (state.layers.showIdealSetup && state.idealSetup) {
      const s = state.idealSetup;
      if (s.p2.idx >= state.xStart && s.p1.idx <= state.xEnd) {
        lo = Math.min(lo, s.lowPrice);
        hi = Math.max(hi, s.highPrice);
      }
    }
    const pad = Math.max(lo * 0.015, (hi - lo) * 0.09);
    state.yMin = Math.max(1e-6, lo - pad);
    state.yMax = hi + pad;
  }

  function enforce1x1Scale() {
    if (!state.lock1x1) return;
    const pr = plotRect();
    const scale = defaultScale1x1();
    const xSpan = Math.max(10, state.xEnd - state.xStart);
    const pxPerBar = pr.w / xSpan;
    // True 45° geometric square: 1 bar horizontally == scale price units vertically
    const desiredYRange = (pr.h / Math.max(0.5, pxPerBar)) * scale;
    const midY = (state.yMin + state.yMax) / 2;
    state.yMin = Math.max(1e-6, midY - desiredYRange / 2);
    state.yMax = midY + desiredYRange / 2;
    state.yAuto = false;
  }

  function setRangeBars(barsBack, futurePad = 36) {
    const n = state.candles.length;
    if (!n) return;
    const span = barsBack === 'MAX' ? n : Math.min(n, Math.max(25, barsBack));
    state.xStart = Math.max(0, n - span);
    state.xEnd = n - 1 + Math.min(160, Math.max(24, Math.round(span * 0.16), futurePad));
    state.yAuto = true;
    autoFitY();
    if (state.lock1x1) enforce1x1Scale();
    renderAll();
  }

  function centerOnIdealSetup() {
    const n = state.candles.length;
    const s = state.idealSetup;
    if (!s || !n) { setRangeBars(260, 40); return; }
    const padLeft = Math.max(20, Math.round(s.deltaBars * 0.2));
    const nextProj = s.futureTimeDates?.[0]?.idx || (n - 1 + 45);
    state.xStart = Math.max(0, s.p1.idx - padLeft);
    state.xEnd = Math.min(n + 160, Math.max(n - 1 + 42, nextProj + 14));
    state.yAuto = true;
    autoFitY();
    if (state.lock1x1) enforce1x1Scale();
    renderAll();
  }

  // Coordinate conversions
  function xOf(idx) {
    const pr = plotRect();
    return pr.x + ((idx - state.xStart) / Math.max(1e-6, state.xEnd - state.xStart)) * pr.w;
  }
  function yOf(price) {
    const pr = plotRect();
    return pr.y + ((state.yMax - price) / Math.max(1e-9, state.yMax - state.yMin)) * pr.h;
  }
  function idxAtX(px) {
    const pr = plotRect();
    return state.xStart + ((px - pr.x) / Math.max(1, pr.w)) * (state.xEnd - state.xStart);
  }
  function priceAtY(py) {
    const pr = plotRect();
    return state.yMax - ((py - pr.y) / Math.max(1, pr.h)) * (state.yMax - state.yMin);
  }

  function snapPoint(rawIdx, rawPrice) {
    const c = state.candles;
    const n = c.length;
    const idx = Math.max(0, Math.min(n + 160, Math.round(rawIdx)));
    if (!state.magnet || idx < 0 || idx >= n) {
      return { idx, t: tsAtIndex(idx), price: +Math.max(1e-6, rawPrice).toFixed(4), snapType: 'free' };
    }
    // Magnetic snap to closest bar High or Low within ±2 bars if close to a local extremum
    let bestIdx = idx;
    const bar = c[idx];
    const dHi = Math.abs(rawPrice - bar.h);
    const dLo = Math.abs(rawPrice - bar.l);
    const snapType = dHi <= dLo ? 'high' : 'low';
    let bestPrice = snapType === 'high' ? bar.h : bar.l;
    const r = 2;
    for (let j = Math.max(0, idx - r); j <= Math.min(n - 1, idx + r); j++) {
      if (snapType === 'high' && c[j].h > bestPrice) { bestPrice = c[j].h; bestIdx = j; }
      if (snapType === 'low' && c[j].l < bestPrice) { bestPrice = c[j].l; bestIdx = j; }
    }
    return { idx: bestIdx, t: c[bestIdx].t, price: +bestPrice.toFixed(4), snapType };
  }

  // Zoom helpers (X and Y independently!)
  function zoomX(factor, anchorPx = null) {
    const pr = plotRect();
    const n = state.candles.length;
    const curSpan = state.xEnd - state.xStart;
    const nextSpan = Math.max(18, Math.min(n + 240, curSpan * factor));
    const ratio = anchorPx != null ? Math.max(0, Math.min(1, (anchorPx - pr.x) / pr.w)) : 0.7;
    const anchorIdx = state.xStart + curSpan * ratio;
    state.xStart = anchorIdx - nextSpan * ratio;
    state.xEnd = state.xStart + nextSpan;
    // Clamp gently so chart never scrolls into total void
    if (state.xEnd < 10) { state.xEnd = 10; state.xStart = state.xEnd - nextSpan; }
    if (state.xStart > n + 80) { state.xStart = n + 80; state.xEnd = state.xStart + nextSpan; }
    if (state.lock1x1) enforce1x1Scale();
    else if (state.yAuto) autoFitY();
    renderAll();
  }

  function zoomY(factor, anchorPy = null) {
    const pr = plotRect();
    const curSpan = state.yMax - state.yMin;
    const nextSpan = Math.max(curSpan * 0.05, Math.min(curSpan * 20, curSpan * factor));
    const ratio = anchorPy != null ? Math.max(0, Math.min(1, (anchorPy - pr.y) / pr.h)) : 0.5;
    const anchorPrice = state.yMax - curSpan * ratio;
    state.yAuto = false;
    state.lock1x1 = false;
    state.yMax = anchorPrice + nextSpan * ratio;
    state.yMin = Math.max(1e-6, state.yMax - nextSpan);
    renderToolbar();
    renderAll();
  }

  function cloneDrawings(list) {
    return JSON.parse(JSON.stringify(list || []));
  }

  function drawingKindLabel(d) {
    if (!d) return 'אלמנט';
    if (d.kind === 'fan') return 'מניפת זוויות גאן';
    if (d.kind === 'square1') return `ריבוע מאסטר Sq${d.sqSize || 144}`;
    if (d.kind === 'hline') return 'קו מחיר אופקי';
    return 'ריבוע גאן';
  }

  function captureActionSnapshot(label = '') {
    return {
      drawings: cloneDrawings(state.drawings),
      showIdealSetup: !!state.layers.showIdealSetup,
      selectedId: state.selectedId || null,
      label,
    };
  }

  function pushActionHistory(label = '') {
    state.undoStack.push(captureActionSnapshot(label));
    if (state.undoStack.length > 40) state.undoStack.shift();
    state.redoStack = [];
  }

  function notifyLiveStateChanged() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('alta:page-state-changed'));
    }
  }

  function persistDrawings() {
    if (state.selectedId && !state.drawings.some((d) => d.id === state.selectedId && d.visible !== false)) {
      if (!state.drawings.some((d) => d.id === state.selectedId)) state.selectedId = null;
    }
    saveDrawings(storageKey, state.drawings);
    renderToolbar();
    renderDrawingsBar();
    onDrawingsChange?.(state.drawings);
    notifyLiveStateChanged();
  }

  function undo() {
    if (!state.undoStack.length) return false;
    const prev = state.undoStack.pop();
    state.redoStack.push(captureActionSnapshot(prev.label));
    state.drawings = cloneDrawings(prev.drawings);
    state.layers.showIdealSetup = prev.showIdealSetup;
    state.selectedId = prev.selectedId && state.drawings.some((d) => d.id === prev.selectedId) ? prev.selectedId : null;
    state.pendingPoint = null;
    persistDrawings();
    renderAll();
    toast(`↩ בוטלה פעולה: ${prev.label || 'פעולה אחרונה'}`, 'info');
    return true;
  }

  function redo() {
    if (!state.redoStack.length) return false;
    const next = state.redoStack.pop();
    state.undoStack.push(captureActionSnapshot(next.label));
    state.drawings = cloneDrawings(next.drawings);
    state.layers.showIdealSetup = next.showIdealSetup;
    state.selectedId = next.selectedId && state.drawings.some((d) => d.id === next.selectedId) ? next.selectedId : null;
    state.pendingPoint = null;
    persistDrawings();
    renderAll();
    toast(`↪ שוחזרה פעולה: ${next.label || 'פעולה קדימה'}`, 'info');
    return true;
  }

  function deleteDrawingById(id, { silent = false } = {}) {
    const idx = state.drawings.findIndex((d) => d.id === id);
    if (idx < 0) return false;
    const target = state.drawings[idx];
    const lbl = drawingKindLabel(target);
    pushActionHistory(`מחיקת ${lbl}`);
    state.drawings.splice(idx, 1);
    if (state.selectedId === id) state.selectedId = null;
    if (state.hoveredDrawingId === id) state.hoveredDrawingId = null;
    persistDrawings();
    renderAll();
    if (!silent) toast(`🗑️ ${lbl} נמחק מהגרף (ניתן להחזיר ב-"↩ אחורה")`, 'info');
    return true;
  }

  function clearAllDrawings() {
    if (!state.drawings.length) return false;
    pushActionHistory(`ניקוי ${state.drawings.length} ציורים`);
    state.drawings = [];
    state.selectedId = null;
    state.hoveredDrawingId = null;
    state.pendingPoint = null;
    persistDrawings();
    renderAll();
    toast('🗑️ כל הציורים הידניים נוקו (ניתן לשחזר ב-"↩ אחורה")', 'info');
    return true;
  }

  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function hitTestDrawing(px, py) {
    const pr = plotRect();
    if (px < pr.x - 10 || px > pr.x + pr.w + 10 || py < pr.y - 10 || py > pr.y + pr.h + 10) return null;
    const maxEndIdx = Math.max(state.xEnd + 20, state.candles.length + 120);
    // Test from topmost (last drawn) to bottommost
    let interiorSquareMatch = null;
    for (let i = state.drawings.length - 1; i >= 0; i--) {
      const d = state.drawings[i];
      if (d.visible === false) continue;
      if (d.kind === 'hline') {
        const ly = yOf(d.price);
        if (Math.abs(py - ly) <= 8) return d;
        continue;
      }
      if (d.kind === 'fan' && d.p1) {
        const ax = xOf(d.p1.idx);
        const ay = yOf(d.p1.price);
        if (Math.hypot(px - ax, py - ay) <= 12) return d;
        const dirs = d.direction === 'both' ? [1, -1] : [d.direction === 'down' ? -1 : 1];
        const scale = d.scale1x1 || defaultScale1x1();
        const dt = maxEndIdx - d.p1.idx;
        if (dt > 0) {
          const ex = xOf(maxEndIdx);
          for (const dir of dirs) {
            for (const spec of FAN_SPECS) {
              const ey = yOf(d.p1.price + dir * scale * spec.mult * dt);
              if (distToSegment(px, py, ax, ay, ex, ey) <= 8) return d;
            }
          }
        }
        continue;
      }
      if ((d.kind === 'square2' || d.kind === 'square1') && d.p1 && d.p2) {
        const x1 = xOf(d.p1.idx);
        const x2 = xOf(d.p2.idx);
        const loP = Math.min(d.p1.price, d.p2.price);
        const hiP = Math.max(d.p1.price, d.p2.price);
        const yTop = yOf(hiP);
        const yBot = yOf(loP);
        const boxL = Math.min(x1, x2);
        const boxR = Math.max(x1, x2);
        const yMid = yOf((loP + hiP) / 2);
        // Anchors & anchor badges
        if (Math.hypot(px - x1, py - yOf(d.p1.price)) <= 13) return d;
        if (Math.hypot(px - x2, py - yOf(d.p2.price)) <= 13) return d;
        // 4 outer edges + 2 main diagonals + 50% level
        if (
          distToSegment(px, py, boxL, yTop, boxR, yTop) <= 9 ||
          distToSegment(px, py, boxL, yBot, boxR, yBot) <= 9 ||
          distToSegment(px, py, boxL, yTop, boxL, yBot) <= 9 ||
          distToSegment(px, py, boxR, yTop, boxR, yBot) <= 9 ||
          distToSegment(px, py, boxL, yBot, boxR, yTop) <= 8 ||
          distToSegment(px, py, boxL, yTop, boxR, yBot) <= 8 ||
          distToSegment(px, py, boxL, yMid, boxR, yMid) <= 7
        ) {
          return d;
        }
        // Fallback: clicking inside the square box itself selects it if no closer edge/ray matched
        if (!interiorSquareMatch && px >= boxL && px <= boxR && py >= yTop && py <= yBot) {
          interiorSquareMatch = d;
        }
      }
    }
    return interiorSquareMatch;
  }

  // ---------- Canvas Drawing Primitives ----------

  function drawGannFanOverlay(ctx, pr, { anchorIdx, anchorPrice, direction, scale1x1, color, labelPrefix, isIdeal = false }) {
    const dirs = direction === 'both' ? [1, -1] : [direction === 'down' ? -1 : 1];
    const ax = xOf(anchorIdx);
    const ay = yOf(anchorPrice);
    const maxEndIdx = Math.max(state.xEnd + 20, state.candles.length + 120);

    ctx.save();
    for (const d of dirs) {
      for (const spec of FAN_SPECS) {
        if (isIdeal && (spec.name === '8×1' || spec.name === '1×8' || spec.name === '3×1' || spec.name === '1×3')) continue;
        const dt = maxEndIdx - anchorIdx;
        if (dt <= 0) continue;
        const endPrice = anchorPrice + d * scale1x1 * spec.mult * dt;
        const ex = xOf(maxEndIdx);
        const ey = yOf(endPrice);

        ctx.beginPath();
        ctx.setLineDash(spec.dash);
        ctx.strokeStyle = color;
        ctx.globalAlpha = spec.alpha * (isIdeal ? 0.92 : 0.85);
        ctx.lineWidth = spec.width;
        ctx.moveTo(ax, ay);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        // Label 1×1, 2×1, 1×2 rays at right visible edge or clamped top/bottom
        if (spec.name === '1×1' || spec.name === '2×1' || spec.name === '1×2') {
          const rightIdx = Math.min(maxEndIdx, state.xEnd - 2);
          if (rightIdx > anchorIdx + 3) {
            const pAtRight = anchorPrice + d * scale1x1 * spec.mult * (rightIdx - anchorIdx);
            const ly = yOf(pAtRight);
            if (ly > pr.y + 12 && ly < pr.y + pr.h - 10) {
              ctx.setLineDash([]);
              ctx.globalAlpha = 0.95;
              ctx.fillStyle = color;
              ctx.font = 'bold 10px monospace';
              ctx.fillText(`${spec.name}${d > 0 ? '↑' : '↓'}`, xOf(rightIdx) - 34, ly - 3);
            }
          }
        }
      }
    }

    // Anchor dot + label
    if (ax >= pr.x - 10 && ax <= pr.x + pr.w + 10 && ay >= pr.y - 10 && ay <= pr.y + pr.h + 10) {
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#080e1a';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (labelPrefix) {
        ctx.fillStyle = color;
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`${labelPrefix} ${fmtPx(anchorPrice)}`, ax + 7, ay - 6);
      }
    }
    ctx.restore();
  }

  function drawGannSquareOverlay(ctx, pr, sq, { isIdeal = false, isPreview = false } = {}) {
    const { p1, p2, color = '#f59e0b', showFan = true } = sq;
    const x1 = xOf(p1.idx);
    const x2 = xOf(p2.idx);
    const loP = Math.min(p1.price, p2.price);
    const hiP = Math.max(p1.price, p2.price);
    const dP = Math.max(1e-6, hiP - loP);
    const dB = Math.max(1, Math.abs(p2.idx - p1.idx));
    const yTop = yOf(hiP);
    const yBot = yOf(loP);
    const boxLeft = Math.min(x1, x2);
    const boxRight = Math.max(x1, x2);
    const boxW = Math.max(2, boxRight - boxLeft);
    const boxH = Math.max(2, yBot - yTop);
    const scale1x1 = dP / dB;

    ctx.save();
    // 1. Translucent Box Fill + Outer Border
    ctx.fillStyle = isIdeal ? 'rgba(245, 158, 11, 0.065)' : 'rgba(56, 189, 248, 0.06)';
    ctx.fillRect(boxLeft, yTop, boxW, boxH);
    ctx.strokeStyle = color;
    ctx.lineWidth = isIdeal ? 1.8 : 1.5;
    ctx.setLineDash(isPreview ? [5, 4] : []);
    ctx.strokeRect(boxLeft, yTop, boxW, boxH);

    // 2. Inscribed Gann Geometric Ellipse / Circle inside the Price-Time Box
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.globalAlpha = isIdeal ? 0.36 : 0.28;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.ellipse(boxLeft + boxW / 2, yTop + boxH / 2, boxW / 2, boxH / 2, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 3. Internal Box Diagonals (1x1 corner-to-corner + 2x1 / 1x2)
    ctx.globalAlpha = isIdeal ? 0.72 : 0.58;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(boxLeft, yBot); ctx.lineTo(boxRight, yTop);
    ctx.moveTo(boxLeft, yTop); ctx.lineTo(boxRight, yBot);
    ctx.stroke();

    // Secondary 2x1 & 1x2 internal box diagonals
    ctx.globalAlpha = isIdeal ? 0.38 : 0.3;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(boxLeft, yBot); ctx.lineTo(boxLeft + boxW / 2, yTop);
    ctx.moveTo(boxLeft, yBot); ctx.lineTo(boxRight, yTop + boxH / 2);
    ctx.moveTo(boxLeft, yTop); ctx.lineTo(boxLeft + boxW / 2, yBot);
    ctx.moveTo(boxLeft, yTop); ctx.lineTo(boxRight, yTop + boxH / 2);
    ctx.stroke();

    // 4. Horizontal Price Divisions (0%, 25%, 33%, 50%, 67%, 75%, 100%) + Extension to right edge
    const extRight = Math.max(boxRight, Math.min(pr.x + pr.w, xOf(p2.idx + dB * 2.5)));
    for (const br of BOX_RATIOS) {
      if (!br.major && boxH < 120) continue;
      const py = yOf(loP + dP * br.r);
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.globalAlpha = br.r === 0.5 ? 0.85 : br.major ? 0.48 : 0.22;
      ctx.lineWidth = br.r === 0.5 ? 1.5 : 0.9;
      ctx.setLineDash(br.r === 0.5 ? [6, 3] : [2, 3]);
      ctx.moveTo(boxLeft, py);
      ctx.lineTo(br.major ? extRight : boxRight, py);
      ctx.stroke();

      if (br.major && py > pr.y + 10 && py < pr.y + pr.h - 6) {
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = color;
        ctx.font = br.r === 0.5 ? 'bold 10px monospace' : '9.5px monospace';
        const lx = Math.max(pr.x + 4, Math.min(pr.x + pr.w - 86, boxLeft + 5));
        ctx.fillText(`${br.lbl} ${fmtPx(loP + dP * br.r)}`, lx, py - 3);
      }
    }

    // 5. Internal Vertical Time Divisions (1/4, 1/3, 1/2, 2/3, 3/4)
    for (const tr of [0.25, 1 / 3, 0.5, 2 / 3, 0.75]) {
      const vx = boxLeft + boxW * tr;
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.globalAlpha = tr === 0.5 ? 0.55 : 0.24;
      ctx.lineWidth = tr === 0.5 ? 1.2 : 0.8;
      ctx.setLineDash([2, 3]);
      ctx.moveTo(vx, yTop);
      ctx.lineTo(vx, yBot);
      ctx.stroke();
    }

    // 6. Forward Time-Square Projections (1.0x, 1.5x, 2.0x, 3.0x ΔT) with dates & hit checks!
    const anchorEnd = Math.max(p1.idx, p2.idx);
    const projRatios = [
      { r: 0.5, lbl: '0.5×ΔT' },
      { r: 1.0, lbl: '1.0×ΔT' },
      { r: 1.5, lbl: '1.5×ΔT' },
      { r: 2.0, lbl: '2.0×ΔT' },
      { r: 3.0, lbl: '3.0×ΔT' },
    ];
    for (const prj of projRatios) {
      const targetIdx = Math.round(anchorEnd + dB * prj.r);
      const vx = xOf(targetIdx);
      if (vx < pr.x || vx > pr.x + pr.w) continue;
      const hitRec = isIdeal && sq.testedTimeLines
        ? sq.testedTimeLines.find((tl) => Math.abs(tl.idx - targetIdx) <= 2)
        : null;
      const isFut = targetIdx >= state.candles.length - 2;
      ctx.beginPath();
      ctx.strokeStyle = hitRec?.hit ? '#34d399' : (isFut ? '#fde047' : color);
      ctx.globalAlpha = isFut ? 0.72 : (hitRec?.hit ? 0.65 : 0.35);
      ctx.lineWidth = isFut ? 1.4 : 1.0;
      ctx.setLineDash([4, 3]);
      ctx.moveTo(vx, pr.y);
      ctx.lineTo(vx, pr.y + pr.h);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = hitRec?.hit ? '#6ee7b7' : (isFut ? '#fde047' : color);
      ctx.font = 'bold 9.5px monospace';
      const dStr = fmtDate(tsAtIndex(targetIdx)).slice(5);
      ctx.fillText(`${prj.lbl} ${dStr}${hitRec?.hit ? ' ✓' : ''}`, vx + 3, pr.y + (isFut ? 14 : 26));
    }

    // 7. Forward Gann Fan Rays from Anchor P1 (in trend direction)
    if (showFan && !isPreview) {
      const dirStr = p2.price >= p1.price ? 'up' : 'down';
      drawGannFanOverlay(ctx, pr, {
        anchorIdx: p1.idx,
        anchorPrice: p1.price,
        direction: dirStr,
        scale1x1,
        color,
        labelPrefix: '',
        isIdeal,
      });
    }

    // 8. Anchor Badges (P1 & P2 Low/High markers)
    for (const [pt, tagLbl] of [[p1, p1.price <= p2.price ? 'שפל עוגן' : 'שיא עוגן'], [p2, p2.price >= p1.price ? 'שיא עוגן' : 'שפל עוגן']]) {
      const px = xOf(pt.idx);
      const py = yOf(pt.price);
      if (px < pr.x - 8 || px > pr.x + pr.w + 8) continue;
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(px, py, isIdeal ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#080e1a';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const badge = `${isIdeal ? '★ ' : ''}${tagLbl} ${fmtPx(pt.price)} (${fmtDate(pt.t).slice(2)})`;
      ctx.font = 'bold 10px monospace';
      const tw = ctx.measureText(badge).width + 10;
      const bx = Math.max(pr.x + 2, Math.min(pr.x + pr.w - tw - 2, px - tw / 2));
      const by = pt.price >= (loP + hiP) / 2 ? Math.max(pr.y + 4, py - 24) : Math.min(pr.y + pr.h - 20, py + 8);
      ctx.fillStyle = 'rgba(8, 14, 26, 0.9)';
      ctx.fillRect(bx, by, tw, 16);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, tw, 16);
      ctx.fillStyle = color;
      ctx.fillText(badge, bx + 5, by + 11.5);
    }
    ctx.restore();
  }

  // ---------- Main HiDPI Render Pass ----------

  function renderMainCanvas() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvasBox.getBoundingClientRect();
    cssW = Math.max(420, Math.round(rect.width || 940));
    cssH = 480;
    if (mainCanvas.width !== Math.round(cssW * dpr) || mainCanvas.height !== Math.round(cssH * dpr)) {
      mainCanvas.width = Math.round(cssW * dpr);
      mainCanvas.height = Math.round(cssH * dpr);
      mainCanvas.style.width = cssW + 'px';
      mainCanvas.style.height = cssH + 'px';
    }
    const ctx = mainCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';

    const pr = plotRect();
    const c = state.candles;
    const n = c.length;

    // Background
    ctx.fillStyle = '#080e1a';
    ctx.fillRect(0, 0, cssW, cssH);

    // Future Zone Background
    const xNow = xOf(n - 1);
    if (xNow < pr.x + pr.w) {
      const fx = Math.max(pr.x, xNow);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.045)';
      ctx.fillRect(fx, pr.y, pr.x + pr.w - fx, pr.h);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(fx, pr.y); ctx.lineTo(fx, pr.y + pr.h); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#7dd3fc';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('אזור חיזוי וריבוע עתידי →', Math.min(pr.x + pr.w - 132, fx + 6), pr.y + 14);
    }

    // Horizontal Price Grid + Right Y-Axis Ruler
    const yTicks = 7;
    const yRange = Math.max(1e-9, state.yMax - state.yMin);
    ctx.strokeStyle = '#142033';
    ctx.lineWidth = 1;
    for (let i = 0; i <= yTicks; i++) {
      const val = state.yMin + (yRange * i) / yTicks;
      const py = yOf(val);
      ctx.beginPath(); ctx.moveTo(pr.x, py); ctx.lineTo(pr.x + pr.w, py); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px monospace';
      ctx.fillText(fmtPx(val), pr.x + pr.w + 6, py + 3.5);
    }

    // Vertical Time Grid + Bottom X-Axis Date Ruler
    const xSpan = Math.max(1, state.xEnd - state.xStart);
    const xTicks = 7;
    for (let i = 0; i <= xTicks; i++) {
      const idx = Math.round(state.xStart + (xSpan * i) / xTicks);
      const px = xOf(idx);
      if (px < pr.x || px > pr.x + pr.w) continue;
      ctx.strokeStyle = '#111c2d';
      ctx.beginPath(); ctx.moveTo(px, pr.y); ctx.lineTo(px, pr.y + pr.h); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px monospace';
      ctx.fillText(fmtDate(tsAtIndex(idx)), Math.max(4, px - 30), cssH - 10);
    }

    // Plot Area Clipping
    ctx.save();
    ctx.beginPath();
    ctx.rect(pr.x, pr.y, pr.w, pr.h);
    ctx.clip();

    const conf = state.snap?.conf;
    const swings = state.snap?.swings;
    const ob = state.snap?.ob;
    const fp = state.snap?.fp;

    // Layer 1: Time Confluence Windows
    if (state.layers.showTimeWindows && conf?.timeWindows?.length) {
      for (const tw of conf.timeWindows.slice(0, 8)) {
        const idxEst = (n - 1) + ((tw.t - c[n - 1].t) / Math.max(60_000, state.barMs));
        const vx = xOf(idxEst);
        if (vx < pr.x - 8 || vx > pr.x + pr.w + 8) continue;
        ctx.fillStyle = tw.activeNow ? 'rgba(250, 204, 21, 0.16)' : 'rgba(167, 139, 250, 0.09)';
        ctx.fillRect(vx - 4, pr.y, 8, pr.h);
        ctx.strokeStyle = tw.activeNow ? '#facc15' : '#a78bfa';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(vx, pr.y); ctx.lineTo(vx, pr.y + pr.h); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Layer 2: Multi-Method Price Confluence Zones
    if (state.layers.showPriceZones && conf?.priceZones?.length) {
      for (const z of conf.priceZones.slice(0, 6)) {
        const yMid = yOf(z.price);
        if (yMid < pr.y - 20 || yMid > pr.y + pr.h + 20) continue;
        const yTop = yOf(z.high);
        const yBot = yOf(z.low);
        const isSupp = z.distPct <= 0;
        ctx.fillStyle = isSupp ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)';
        ctx.fillRect(pr.x, Math.min(yTop, yBot), pr.w, Math.max(4, Math.abs(yBot - yTop)));
        ctx.strokeStyle = isSupp ? 'rgba(52, 211, 153, 0.55)' : 'rgba(248, 113, 113, 0.55)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(pr.x, yMid); ctx.lineTo(pr.x + pr.w, yMid); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Layer 3: Optuma Gann Planetary Price Lines (GPL)
    if (state.layers.showGpl && conf?.planetaryLines?.lines?.length) {
      for (const line of conf.planetaryLines.lines.slice(0, 10)) {
        ctx.strokeStyle = line.color;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        let started = false;
        for (const pt of line.points) {
          if (pt.idx < state.xStart - 10 || pt.idx > state.xEnd + 10) { started = false; continue; }
          if (pt.wrapBreak) started = false;
          const px = xOf(pt.idx);
          const py = yOf(pt.price);
          if (!started) { ctx.moveTo(px, py); started = true; }
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Layer 4: Automatic Ideal Gann Price-Time Square Setup (THE CROWN JEWEL!)
    if (state.layers.showIdealSetup && state.idealSetup) {
      drawGannSquareOverlay(ctx, pr, {
        p1: state.idealSetup.p1,
        p2: state.idealSetup.p2,
        testedTimeLines: state.idealSetup.testedTimeLines,
        color: '#f59e0b',
        showFan: true,
      }, { isIdeal: true });
    }

    // Layer 5: User-Drawn Multi-Anchor Gann Squares, Gann Fans & Horizontal Lines
    state.deletePillRect = null;
    for (const d of state.drawings) {
      if (d.visible === false) continue;
      const isSelected = state.selectedId === d.id;
      const isEraseHover = state.tool === 'erase' && state.hoveredDrawingId === d.id;
      const drawColor = isEraseHover ? '#ef4444' : (d.color || '#38bdf8');
      if (d.kind === 'hline') {
        const ly = yOf(d.price);
        if (ly >= pr.y - 4 && ly <= pr.y + pr.h + 4) {
          ctx.save();
          ctx.strokeStyle = drawColor;
          ctx.lineWidth = isSelected || isEraseHover ? 2.4 : 1.5;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(pr.x, ly);
          ctx.lineTo(pr.x + pr.w, ly);
          ctx.stroke();
          ctx.setLineDash([]);
          const hBadge = `― ${fmtPx(d.price)}`;
          ctx.font = 'bold 10px monospace';
          const tw = ctx.measureText(hBadge).width + 10;
          ctx.fillStyle = 'rgba(8, 14, 26, 0.92)';
          ctx.fillRect(pr.x + 8, ly - 17, tw, 15);
          ctx.strokeStyle = drawColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(pr.x + 8, ly - 17, tw, 15);
          ctx.fillStyle = drawColor;
          ctx.fillText(hBadge, pr.x + 13, ly - 6);
          ctx.restore();
        }
      } else if (d.kind === 'fan') {
        drawGannFanOverlay(ctx, pr, {
          anchorIdx: d.p1.idx,
          anchorPrice: d.p1.price,
          direction: d.direction || 'up',
          scale1x1: d.scale1x1 || defaultScale1x1(),
          color: drawColor,
          labelPrefix: '📐',
        });
      } else if (d.kind === 'square2' || d.kind === 'square1') {
        drawGannSquareOverlay(ctx, pr, { ...d, color: drawColor }, { isIdeal: false });
      }

      // Highlight selected (or eraser-hovered) element + render on-canvas clickable "× מחק" pill!
      if (isSelected || isEraseHover) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = isEraseHover ? '#ef4444' : '#38bdf8';
        ctx.lineWidth = 2.2;
        let pillAnchorX = pr.x + 70;
        let pillAnchorY = pr.y + 20;

        if ((d.kind === 'square2' || d.kind === 'square1') && d.p1 && d.p2) {
          const x1 = xOf(d.p1.idx);
          const x2 = xOf(d.p2.idx);
          const yTop = yOf(Math.max(d.p1.price, d.p2.price));
          const yBot = yOf(Math.min(d.p1.price, d.p2.price));
          const bL = Math.min(x1, x2);
          const bR = Math.max(x1, x2);
          ctx.strokeRect(bL - 2, yTop - 2, Math.max(4, bR - bL + 4), Math.max(4, yBot - yTop + 4));
          for (const pt of [d.p1, d.p2]) {
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(xOf(pt.idx), yOf(pt.price), 7.5, 0, Math.PI * 2);
            ctx.stroke();
          }
          pillAnchorX = bR;
          pillAnchorY = yTop;
        } else if (d.kind === 'fan' && d.p1) {
          const ax = xOf(d.p1.idx);
          const ay = yOf(d.p1.price);
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(ax, ay, 8.5, 0, Math.PI * 2);
          ctx.stroke();
          pillAnchorX = ax + 56;
          pillAnchorY = ay - 8;
        } else if (d.kind === 'hline') {
          pillAnchorX = pr.x + 128;
          pillAnchorY = yOf(d.price);
        }

        if (isSelected) {
          const pillTxt = '× מחק אלמנט';
          ctx.font = 'bold 11px sans-serif';
          const pw = Math.ceil(ctx.measureText(pillTxt).width) + 16;
          const ph = 21;
          const px = Math.max(pr.x + 6, Math.min(pr.x + pr.w - pw - 6, pillAnchorX - pw));
          const py = Math.max(pr.y + 4, Math.min(pr.y + pr.h - ph - 4, pillAnchorY - ph - 4));
          ctx.setLineDash([]);
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(px, py, pw, ph);
          ctx.strokeStyle = '#fecaca';
          ctx.lineWidth = 1;
          ctx.strokeRect(px, py, pw, ph);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(pillTxt, px + 8, py + 14.5);
          state.deletePillRect = { id: d.id, x: px, y: py, w: pw, h: ph };
        }
        ctx.restore();
      }
    }

    // Active 2-click Square Preview while drawing
    if (state.tool === 'square2' && state.pendingPoint && state.hover) {
      const pt2 = snapPoint(state.hover.idx, state.hover.price);
      drawGannSquareOverlay(ctx, pr, {
        p1: state.pendingPoint,
        p2: pt2,
        color: '#38bdf8',
        showFan: false,
      }, { isPreview: true });
    }

    // Layer 6: Candlesticks (only visible range — blazing fast even on 12,000 bars!)
    const i0 = Math.max(0, Math.floor(state.xStart) - 1);
    const i1 = Math.min(n - 1, Math.ceil(state.xEnd) + 1);
    const pxPerBar = pr.w / xSpan;
    const bw = Math.max(1, Math.min(16, pxPerBar * 0.66));

    for (let i = i0; i <= i1; i++) {
      const bar = c[i];
      const cx = xOf(i);
      const up = bar.c >= bar.o;
      const col = up ? '#22c55e' : '#ef4444';
      const yH = yOf(bar.h);
      const yL = yOf(bar.l);
      const yO = yOf(bar.o);
      const yC = yOf(bar.c);
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(0.8, Math.min(1.5, bw * 0.25));
      ctx.beginPath(); ctx.moveTo(cx, yH); ctx.lineTo(cx, yL); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillRect(cx - bw / 2, Math.min(yO, yC), bw, Math.max(1.2, Math.abs(yC - yO)));
    }

    // Layer 7: Authentic Gann Swing Polyline
    if (state.layers.showSwings && swings?.points?.length >= 2) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      for (const pt of swings.points) {
        if (pt.idx < i0 - 40 || pt.idx > i1 + 40) continue;
        const px = xOf(pt.idx);
        const py = yOf(pt.price);
        if (!started) { ctx.moveTo(px, py); started = true; }
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      if (pxPerBar >= 2.2) {
        for (const pt of swings.points) {
          if (pt.idx < i0 || pt.idx > i1) continue;
          ctx.beginPath();
          ctx.arc(xOf(pt.idx), yOf(pt.price), 2.8, 0, Math.PI * 2);
          ctx.fillStyle = pt.type === 'high' ? '#fb7185' : '#34d399';
          ctx.fill();
        }
      }
    }

    // Layer 8: Overbalance Rings
    if (state.layers.showOverbalance && ob?.events?.length) {
      for (const ev of ob.events) {
        if (ev.idx < i0 || ev.idx > i1) continue;
        const bar = c[ev.idx];
        if (!bar) continue;
        ctx.beginPath();
        ctx.arc(xOf(ev.idx), yOf(ev.dir > 0 ? bar.h : bar.l), ev.dualOverbalance ? 6 : 4, 0, Math.PI * 2);
        ctx.strokeStyle = ev.dir > 0 ? '#34d399' : '#f59e0b';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }

    // Layer 9: Composite Spectral Forecast Path
    if (state.layers.showForecast && fp?.points?.length >= 2) {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.1;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      fp.points.forEach((pt, idx) => {
        const px = xOf(pt.idx);
        const py = yOf(pt.price);
        if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Layer 10: Crosshair & Magnet Snap Indicator
    if (state.hover) {
      const hx = state.hover.x;
      const hy = state.hover.y;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hx, pr.y); ctx.lineTo(hx, pr.y + pr.h);
      ctx.moveTo(pr.x, hy); ctx.lineTo(pr.x + pr.w, hy);
      ctx.stroke();
      ctx.setLineDash([]);

      if (state.tool !== 'pan' && state.tool !== 'erase') {
        const sp = snapPoint(state.hover.idx, state.hover.price);
        ctx.beginPath();
        ctx.arc(xOf(sp.idx), yOf(sp.price), 5, 0, Math.PI * 2);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    ctx.restore(); // end clip

    // Current Price Pill on Right Y-Axis
    if (n > 0) {
      const lastP = c[n - 1].c;
      const py = yOf(lastP);
      if (py >= pr.y && py <= pr.y + pr.h) {
        ctx.fillStyle = '#0ea5e9';
        ctx.fillRect(pr.x + pr.w + 1, py - 9, PAD.r - 3, 18);
        ctx.fillStyle = '#04101f';
        ctx.font = 'bold 10.5px monospace';
        ctx.fillText(fmtPx(lastP), pr.x + pr.w + 5, py + 3.5);
      }
    }

    // Crosshair Axis Pills
    if (state.hover) {
      const hy = state.hover.y;
      if (hy >= pr.y && hy <= pr.y + pr.h) {
        ctx.fillStyle = '#334155';
        ctx.fillRect(pr.x + pr.w + 1, hy - 9, PAD.r - 3, 18);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '10px monospace';
        ctx.fillText(fmtPx(state.hover.price), pr.x + pr.w + 5, hy + 3.5);
      }
      const hx = state.hover.x;
      if (hx >= pr.x && hx <= pr.x + pr.w) {
        const ds = fmtDate(tsAtIndex(state.hover.idx));
        ctx.fillStyle = '#334155';
        ctx.fillRect(Math.max(4, hx - 36), cssH - 22, 72, 18);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '10px monospace';
        ctx.fillText(ds, Math.max(8, hx - 31), cssH - 9);
      }
    }

    // Border dividers for rulers
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pr.x + pr.w, pr.y); ctx.lineTo(pr.x + pr.w, pr.y + pr.h);
    ctx.moveTo(pr.x, pr.y + pr.h); ctx.lineTo(pr.x + pr.w, pr.y + pr.h);
    ctx.stroke();

    updateStatusHud();
  }

  // ---------- Historical Overview Minimap Scrubber ----------

  function renderMiniCanvas() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (miniCanvas.width !== Math.round(cssW * dpr) || miniCanvas.height !== Math.round(miniH * dpr)) {
      miniCanvas.width = Math.round(cssW * dpr);
      miniCanvas.height = Math.round(miniH * dpr);
      miniCanvas.style.width = cssW + 'px';
      miniCanvas.style.height = miniH + 'px';
    }
    const ctx = miniCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#060b14';
    ctx.fillRect(0, 0, cssW, miniH);

    const c = state.candles;
    const n = c.length;
    if (n < 2) return;
    const totalX = n + 60;
    const padX = 8;
    const w = cssW - padX * 2;
    let lo = Infinity; let hi = -Infinity;
    const step = Math.max(1, Math.floor(n / 260));
    for (let i = 0; i < n; i += step) {
      if (c[i].c < lo) lo = c[i].c;
      if (c[i].c > hi) hi = c[i].c;
    }
    const spanY = Math.max(1e-9, hi - lo);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < n; i += step) {
      const mx = padX + (i / totalX) * w;
      const my = 6 + ((hi - c[i].c) / spanY) * (miniH - 14);
      if (i === 0) ctx.moveTo(mx, my); else ctx.lineTo(mx, my);
    }
    ctx.stroke();

    // Highlight Ideal Setup span on minimap
    if (state.idealSetup) {
      const sx1 = padX + (state.idealSetup.p1.idx / totalX) * w;
      const sx2 = padX + (state.idealSetup.p2.idx / totalX) * w;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.fillRect(sx1, 2, Math.max(3, sx2 - sx1), miniH - 4);
    }

    // Active Viewport Window
    const vx1 = padX + (Math.max(0, state.xStart) / totalX) * w;
    const vx2 = padX + (Math.min(totalX, state.xEnd) / totalX) * w;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.fillRect(vx1, 2, Math.max(12, vx2 - vx1), miniH - 4);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx1, 2, Math.max(12, vx2 - vx1), miniH - 4);

    // Date bounds labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '9.5px monospace';
    ctx.fillText(`History: ${fmtDate(c[0].t)} -> ${fmtDate(c[n - 1].t)} (${n} bars) | Drag minimap to jump to any era`, 10, miniH - 5);
  }

  function updateStatusHud() {
    const c = state.candles;
    const n = c.length;
    if (!n) return;
    const idx = state.hover ? Math.round(state.hover.idx) : n - 1;
    const bar = idx >= 0 && idx < n ? c[idx] : null;
    const px = state.hover ? state.hover.price : c[n - 1].c;
    const sq9Deg = (((Math.sqrt(Math.max(1e-6, px)) * 180) % 360) + 360) % 360;
    const visBars = Math.round(state.xEnd - state.xStart);

    const toolHint = state.tool === 'fan'
      ? '📐 לחץ על נקודה בגרף לפתיחת מניפת זוויות גאן'
      : state.tool === 'square2'
        ? (state.pendingPoint ? `⬜ נבחרה נקודה 1 (${fmtDate(state.pendingPoint.t)} @ ${fmtPx(state.pendingPoint.price)}) — לחץ על נקודה 2 להשלמת הריבוע (Esc לביטול)` : '⬜ לחץ על נקודה 1 (שפל/שיא) לפתיחת ריבוע מחיר-זמן')
        : state.tool === 'square1'
          ? `🔯 לחץ על נקודה בגרף לפתיחת ריבוע מאסטר Sq${state.squareSize}`
          : state.tool === 'hline'
            ? '― לחץ על הגרף להוספת קו מחיר אופקי'
            : state.tool === 'erase'
              ? '🧹 מצב מחיקה: לחץ על כל ריבוע, מניפה או קו בגרף כדי למחוק אותו מיד'
              : (state.selectedId
                  ? '✓ אלמנט נבחר — לחץ "🗑️ מחק נבחר" או מקש Delete למחיקה · "↩ אחורה" לביטול'
                  : '✋ גרור להזזה · לחץ על ריבוע/מניפה לבחירה ומחיקה · גלגלת לזום');

    statusHud.textContent = bar
      ? `${fmtDate(bar.t)} | O:${fmtPx(bar.o)} H:${fmtPx(bar.h)} L:${fmtPx(bar.l)} C:${fmtPx(bar.c)} | Sq9:${sq9Deg.toFixed(0)}° | תצוגה:${visBars} נרות${state.lock1x1 ? ' | 🔒 1×1' : ''}${!state.yAuto ? ' | Y חופשי' : ''}  ·  ${toolHint}`
      : `${fmtDate(tsAtIndex(idx))} (עתיד) | מחיר:${fmtPx(px)} | Sq9:${sq9Deg.toFixed(0)}°  ·  ${toolHint}`;
  }

  function renderToolbar() {
    toolBar.innerHTML = '';
    const tools = [
      ['pan', '✋ הזזה / בחירה'],
      ['fan', '📐 מניפת זוויות'],
      ['square2', '⬜ ריבוע (2 נקודות)'],
      ['square1', `🔯 ריבוע Sq${state.squareSize}`],
      ['hline', '― קו אופקי'],
      ['erase', '🧹 מחק אלמנט'],
    ];
    for (const [id, lbl] of tools) {
      const isErase = id === 'erase';
      toolBar.appendChild(h('button', {
        type: 'button',
        'data-gp-tool': id,
        class: `btn btn-xs ${state.tool === id ? 'btn-primary' : ''}`,
        style: isErase && state.tool === 'erase'
          ? { background: '#dc2626', borderColor: '#f87171', color: '#fff' }
          : undefined,
        onclick: () => {
          state.tool = id;
          state.pendingPoint = null;
          state.hoveredDrawingId = null;
          mainCanvas.style.cursor = id === 'pan' ? 'grab' : id === 'erase' ? 'pointer' : 'crosshair';
          renderToolbar();
          renderMainCanvas();
          notifyLiveStateChanged();
        },
      }, lbl));
    }

    // Undo / Redo (Backward / Forward) Action History Buttons + Delete Selected
    const lastUndo = state.undoStack[state.undoStack.length - 1];
    const lastRedo = state.redoStack[state.redoStack.length - 1];
    toolBar.appendChild(h('button', {
      type: 'button',
      'data-gp-act': 'undo',
      class: 'btn btn-xs',
      disabled: !state.undoStack.length,
      title: lastUndo ? `אחורה: בטל "${lastUndo.label || 'פעולה אחרונה'}" (Ctrl+Z)` : 'אין פעולות לביטול אחורה (Ctrl+Z)',
      onclick: () => undo(),
    }, state.undoStack.length ? `↩ אחורה (${state.undoStack.length})` : '↩ אחורה'));

    toolBar.appendChild(h('button', {
      type: 'button',
      'data-gp-act': 'redo',
      class: 'btn btn-xs',
      disabled: !state.redoStack.length,
      title: lastRedo ? `קדימה: שחזר "${lastRedo.label || 'פעולה שבוטלה'}" (Ctrl+Y)` : 'אין פעולות לשחזור קדימה (Ctrl+Y)',
      onclick: () => redo(),
    }, state.redoStack.length ? `↪ קדימה (${state.redoStack.length})` : '↪ קדימה'));

    if (state.selectedId && state.drawings.some((d) => d.id === state.selectedId)) {
      toolBar.appendChild(h('button', {
        type: 'button',
        'data-gp-act': 'delete-selected',
        class: 'btn btn-xs',
        style: { background: 'rgba(220, 38, 38, 0.22)', borderColor: '#ef4444', color: '#fca5a5', fontWeight: '700' },
        title: 'מחק את האלמנט הנבחר מהגרף (Delete / Backspace)',
        onclick: () => deleteDrawingById(state.selectedId),
      }, '🗑️ מחק נבחר'));
    }

    toolBar.appendChild(h('button', {
      type: 'button',
      class: `btn btn-xs ${state.magnet ? 'btn-primary' : 'btn-ghost'}`,
      title: 'הצמדה אוטומטית לשיא/שפל הנר הקרוב',
      onclick: () => { state.magnet = !state.magnet; renderToolbar(); },
    }, `🧲 הצמדה ${state.magnet ? 'פעילה' : 'כבויה'}`));

    toolBar.appendChild(h('button', {
      type: 'button',
      class: `btn btn-xs ${state.layers.showIdealSetup ? 'btn-primary' : 'btn-ghost'}`,
      onclick: () => {
        pushActionHistory(state.layers.showIdealSetup ? 'הסתרת סטאפ אידיאלי' : 'הצגת סטאפ אידיאלי');
        state.layers.showIdealSetup = !state.layers.showIdealSetup;
        renderToolbar();
        renderAll();
      },
    }, `🎯 סטאפ אידיאלי ${state.layers.showIdealSetup ? 'מוצג' : 'מוסתר'}`));

    toolBar.appendChild(h('button', {
      type: 'button',
      class: `btn btn-xs ${state.lock1x1 ? 'btn-primary' : 'btn-ghost'}`,
      title: 'נעילת יחס גיאומטרי 1×1 אמיתי (45°)',
      onclick: () => {
        state.lock1x1 = !state.lock1x1;
        if (state.lock1x1) enforce1x1Scale();
        renderToolbar();
        renderAll();
      },
    }, `🔒 יחס 1×1`));

    // Explicit 2D Zoom Buttons (X & Y separately) + Reset
    const zoomGroup = h('div', { class: 'row wrap', style: { gap: '4px', marginRight: 'auto' } },
      h('button', { type: 'button', class: 'btn btn-xs', title: 'הרחב ציר זמן (Zoom In X)', onclick: () => zoomX(0.72) }, '↔ +'),
      h('button', { type: 'button', class: 'btn btn-xs', title: 'כווץ ציר זמן (Zoom Out X)', onclick: () => zoomX(1.38) }, '↔ −'),
      h('button', { type: 'button', class: 'btn btn-xs', title: 'הרחב ציר מחיר (Zoom In Y)', onclick: () => zoomY(0.75) }, '↕ +'),
      h('button', { type: 'button', class: 'btn btn-xs', title: 'כווץ ציר מחיר (Zoom Out Y)', onclick: () => zoomY(1.35) }, '↕ −'),
      h('button', { type: 'button', class: 'btn btn-xs', title: 'מרכז על הסטאפ האידיאלי', onclick: () => centerOnIdealSetup() }, '🎯 מרכז סטאפ'),
      h('button', {
        type: 'button',
        class: 'btn btn-xs btn-ghost',
        title: 'התאמה אוטומטית של ציר המחיר',
        onclick: () => { state.yAuto = true; state.lock1x1 = false; autoFitY(); renderToolbar(); renderAll(); },
      }, '⊡ התאם Y'),
    );
    toolBar.appendChild(zoomGroup);

    // Historical Range Presets Bar
    rangeBar.innerHTML = '';
    const tfFactor = state.tf === '1w' ? 1 / 5 : state.tf === '4h' ? 6 : state.tf === '1h' ? 24 : 1;
    const presets = [
      ['3M', Math.round(65 * tfFactor)],
      ['6M', Math.round(130 * tfFactor)],
      ['1Y', Math.round(252 * tfFactor)],
      ['2Y', Math.round(504 * tfFactor)],
      ['5Y', Math.round(1260 * tfFactor)],
      ['הכל (MAX)', 'MAX'],
    ];
    rangeBar.appendChild(h('span', { class: 'tiny muted', text: `טווח היסטורי (${state.candles.length} נרות זמינים):` }));
    for (const [lbl, bars] of presets) {
      rangeBar.appendChild(h('button', {
        type: 'button',
        class: 'btn btn-xs btn-ghost',
        onclick: () => setRangeBars(bars),
      }, lbl));
    }
    rangeBar.appendChild(h('span', {
      class: 'tiny muted',
      style: { marginRight: 'auto' },
      text: `טווח מוצג: ${fmtDate(tsAtIndex(Math.max(0, state.xStart)))} ←→ ${fmtDate(tsAtIndex(state.xEnd))}`,
    }));
  }

  function renderDrawingsBar() {
    drawingsBar.innerHTML = '';
    const items = [];

    if (state.idealSetup) {
      const s = state.idealSetup;
      items.push(h('span', {
        class: 'gp-draw-chip ideal',
        onclick: () => centerOnIdealSetup(),
      },
        `★ סטאפ אידיאלי: ${s.p1.date} (${fmtPx(s.p1.price)}) → ${s.p2.date} (${fmtPx(s.p2.price)}) · ציון ${s.resonanceScore}/100`,
      ));
    }

    state.drawings.forEach((d) => {
      const isSelected = state.selectedId === d.id;
      const lbl = d.kind === 'fan'
        ? `📐 מניפה ${d.direction === 'down' ? '▼' : d.direction === 'both' ? '⇅' : '▲'} · ${fmtDate(d.p1.t)} @ ${fmtPx(d.p1.price)}`
        : d.kind === 'square1'
          ? `🔯 ריבוע Sq${d.sqSize || 144} · ${fmtDate(d.p1.t)} @ ${fmtPx(d.p1.price)}`
          : d.kind === 'hline'
            ? `― קו אופקי · ${fmtPx(d.price)}`
            : `⬜ ריבוע · ${fmtDate(d.p1.t)} (${fmtPx(d.p1.price)}) → ${fmtDate(d.p2.t)} (${fmtPx(d.p2.price)})`;

      items.push(h('span', {
        class: 'gp-draw-chip',
        style: {
          borderColor: isSelected ? '#f8fafc' : (d.color || '#38bdf8'),
          boxShadow: isSelected ? '0 0 0 1px rgba(56,189,248,0.65)' : 'none',
          opacity: d.visible === false ? 0.45 : 1,
        },
      },
        h('span', {
          style: { cursor: 'pointer' },
          title: 'לחץ לבחירה והדגשה על הגרף',
          onclick: () => {
            state.selectedId = state.selectedId === d.id ? null : d.id;
            renderToolbar();
            renderDrawingsBar();
            renderAll();
          },
          text: lbl,
        }),
        h('button', {
          type: 'button',
          class: 'gp-chip-act',
          title: d.visible === false ? 'הצג אלמנט על הגרף' : 'הסתר אלמנט זמנית',
          onclick: () => {
            pushActionHistory(d.visible === false ? 'הצגת אלמנט' : 'הסתרת אלמנט');
            d.visible = d.visible === false;
            persistDrawings();
            renderAll();
          },
        }, d.visible === false ? '👁‍🗨' : '👁'),
        d.kind === 'fan'
          ? h('button', {
              type: 'button',
              class: 'gp-chip-act',
              title: 'הפוך כיוון מניפה (מעלה / מטה / דו-כיווני)',
              onclick: () => {
                pushActionHistory('שינוי כיוון מניפה');
                d.direction = d.direction === 'up' ? 'down' : d.direction === 'down' ? 'both' : 'up';
                persistDrawings();
                renderAll();
              },
            }, '⇅')
          : null,
        h('button', {
          type: 'button',
          class: 'gp-chip-act',
          style: { color: '#fca5a5' },
          title: 'מחק אלמנט מהגרף',
          onclick: () => deleteDrawingById(d.id),
        }, '×'),
      ));
    });

    if (state.drawings.length) {
      items.push(h('button', {
        type: 'button',
        'data-gp-act': 'clear-all',
        class: 'btn btn-xs btn-ghost',
        style: { color: '#fca5a5' },
        onclick: () => clearAllDrawings(),
      }, '🗑️ נקה ציורים ידניים'));
    } else {
      items.push(h('span', { class: 'tiny muted', text: 'בחר כלי (📐 מניפה / ⬜ ריבוע / 🔯 Sq / ― קו) להוספה · לחץ על כל אלמנט בגרף או על "🧹 מחק אלמנט" למחיקה · "↩ אחורה / ↪ קדימה" לביטול ושחזור.' }));
    }

    for (const el of items) drawingsBar.appendChild(el);
  }

  function renderAll() {
    renderMainCanvas();
    renderMiniCanvas();
    // Refresh visible range text in rangeBar last span
    const spanEl = rangeBar.lastElementChild;
    if (spanEl && spanEl.tagName === 'SPAN') {
      spanEl.textContent = `טווח מוצג: ${fmtDate(tsAtIndex(Math.max(0, state.xStart)))} ←→ ${fmtDate(tsAtIndex(state.xEnd))}`;
    }
  }

  // ---------- Pointer & Wheel Event Wiring (2D Interactive!) ----------

  function relCoords(canvas, ev) {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  mainCanvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const { x, y } = relCoords(mainCanvas, ev);
    const pr = plotRect();
    const factor = ev.deltaY > 0 ? 1.18 : 0.84;
    if (ev.shiftKey || ev.ctrlKey || x > pr.x + pr.w) {
      zoomY(factor, y);
    } else {
      zoomX(factor, x);
    }
  }, { passive: false });

  mainCanvas.addEventListener('pointerdown', (ev) => {
    const { x, y } = relCoords(mainCanvas, ev);
    const pr = plotRect();

    // 1. Direct click on the floating on-canvas "× מחק אלמנט" pill!
    const pill = state.deletePillRect;
    if (pill && x >= pill.x && x <= pill.x + pill.w && y >= pill.y && y <= pill.y + pill.h) {
      ev.preventDefault();
      deleteDrawingById(pill.id);
      return;
    }

    mainCanvas.setPointerCapture?.(ev.pointerId);

    // Dragging Right Y-Axis Ruler -> vertical price scale zoom!
    if (x > pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      state.drag = { mode: 'yaxis', startX: x, startY: y, moved: false, yMin0: state.yMin, yMax0: state.yMax };
      return;
    }
    // Dragging Bottom X-Axis Ruler -> horizontal time scale zoom!
    if (y > pr.y + pr.h && x >= pr.x && x <= pr.x + pr.w) {
      state.drag = { mode: 'xaxis', startX: x, startY: y, moved: false, xStart0: state.xStart, xEnd0: state.xEnd };
      return;
    }

    // Eraser Tool: 1-click delete on any hit drawing!
    if (state.tool === 'erase' && x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      const hit = hitTestDrawing(x, y);
      if (hit) {
        deleteDrawingById(hit.id);
      }
      return;
    }

    // Pan mode (or middle button / Alt+drag)
    if (state.tool === 'pan' || ev.button === 1 || ev.altKey) {
      state.drag = {
        mode: 'pan',
        startX: x,
        startY: y,
        moved: false,
        xStart0: state.xStart,
        xEnd0: state.xEnd,
        yMin0: state.yMin,
        yMax0: state.yMax,
      };
      mainCanvas.style.cursor = 'grabbing';
      return;
    }

    // Drawing Clicks inside plot area!
    if (x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      const pt = snapPoint(idxAtX(x), priceAtY(y));
      const color = DRAWING_PALETTE[state.drawings.length % DRAWING_PALETTE.length];

      if (state.tool === 'fan') {
        const dir = pt.snapType === 'high' ? 'down' : 'up';
        const id = `fan_${Date.now()}`;
        pushActionHistory('הוספת מניפת זוויות גאן');
        state.drawings.push({
          id,
          kind: 'fan',
          p1: pt,
          direction: dir,
          scale1x1: defaultScale1x1(),
          color,
          visible: true,
        });
        state.selectedId = id;
        persistDrawings();
        renderAll();
      } else if (state.tool === 'hline') {
        const id = `hl_${Date.now()}`;
        pushActionHistory('הוספת קו מחיר אופקי');
        state.drawings.push({
          id,
          kind: 'hline',
          price: pt.price,
          color,
          visible: true,
        });
        state.selectedId = id;
        persistDrawings();
        renderAll();
      } else if (state.tool === 'square1') {
        const sz = Number(state.squareSize) || 144;
        const unit = defaultScale1x1();
        const dirSign = pt.snapType === 'high' ? -1 : 1;
        const p2Idx = pt.idx + sz;
        const p2Price = Math.max(1e-6, pt.price + dirSign * unit * sz);
        const id = `sq1_${Date.now()}`;
        pushActionHistory(`הוספת ריבוע מאסטר Sq${sz}`);
        state.drawings.push({
          id,
          kind: 'square1',
          sqSize: sz,
          p1: pt,
          p2: { idx: p2Idx, t: tsAtIndex(p2Idx), price: +p2Price.toFixed(4), snapType: dirSign > 0 ? 'high' : 'low' },
          color,
          showFan: true,
          visible: true,
        });
        state.selectedId = id;
        persistDrawings();
        renderAll();
      } else if (state.tool === 'square2') {
        if (!state.pendingPoint) {
          state.pendingPoint = pt;
          renderAll();
        } else {
          const pA = state.pendingPoint;
          const pB = pt;
          if (Math.abs(pB.idx - pA.idx) >= 2 && Math.abs(pB.price - pA.price) > 0) {
            const ordered = pA.idx <= pB.idx ? [pA, pB] : [pB, pA];
            const id = `sq2_${Date.now()}`;
            pushActionHistory('הוספת ריבוע גאן (2 נקודות)');
            state.drawings.push({
              id,
              kind: 'square2',
              p1: ordered[0],
              p2: ordered[1],
              color,
              showFan: true,
              visible: true,
            });
            state.selectedId = id;
            persistDrawings();
          }
          state.pendingPoint = null;
          renderAll();
        }
      }
    }
  });

  mainCanvas.addEventListener('pointermove', (ev) => {
    const { x, y } = relCoords(mainCanvas, ev);
    const pr = plotRect();

    if (state.drag) {
      const dx = x - state.drag.startX;
      const dy = y - state.drag.startY;
      if (Math.hypot(dx, dy) > 5) state.drag.moved = true;
      if (state.drag.mode === 'pan') {
        const xSpan0 = state.drag.xEnd0 - state.drag.xStart0;
        const shiftBars = -(dx / Math.max(1, pr.w)) * xSpan0;
        state.xStart = state.drag.xStart0 + shiftBars;
        state.xEnd = state.drag.xEnd0 + shiftBars;

        // Free vertical pan when dragged vertically >= 6px
        if (Math.abs(dy) >= 6 && !state.lock1x1) {
          state.yAuto = false;
          const ySpan0 = state.drag.yMax0 - state.drag.yMin0;
          const shiftPrice = (dy / Math.max(1, pr.h)) * ySpan0;
          state.yMin = Math.max(1e-6, state.drag.yMin0 + shiftPrice);
          state.yMax = state.drag.yMax0 + shiftPrice;
        } else if (state.lock1x1) {
          enforce1x1Scale();
        } else if (state.yAuto) {
          autoFitY();
        }
        renderAll();
        return;
      }
      if (state.drag.mode === 'yaxis') {
        state.yAuto = false;
        state.lock1x1 = false;
        const scaleF = Math.exp(dy * 0.008);
        const mid = (state.drag.yMin0 + state.drag.yMax0) / 2;
        const half = ((state.drag.yMax0 - state.drag.yMin0) / 2) * Math.max(0.15, Math.min(8, scaleF));
        state.yMin = Math.max(1e-6, mid - half);
        state.yMax = mid + half;
        renderAll();
        return;
      }
      if (state.drag.mode === 'xaxis') {
        const scaleF = Math.exp(-dx * 0.006);
        const span0 = state.drag.xEnd0 - state.drag.xStart0;
        const nextSpan = Math.max(18, Math.min(state.candles.length + 240, span0 * scaleF));
        state.xStart = state.drag.xEnd0 - nextSpan;
        state.xEnd = state.drag.xEnd0;
        if (state.lock1x1) enforce1x1Scale();
        else if (state.yAuto) autoFitY();
        renderAll();
        return;
      }
    }

    // Cursor hints over delete pill, hovered drawing, rulers, or plot
    const pill = state.deletePillRect;
    const overPill = pill && x >= pill.x && x <= pill.x + pill.w && y >= pill.y && y <= pill.y + pill.h;
    const hitHover = (state.tool === 'erase' || state.tool === 'pan') ? hitTestDrawing(x, y) : null;
    state.hoveredDrawingId = hitHover?.id || null;

    if (overPill) mainCanvas.style.cursor = 'pointer';
    else if (x > pr.x + pr.w) mainCanvas.style.cursor = 'ns-resize';
    else if (y > pr.y + pr.h) mainCanvas.style.cursor = 'ew-resize';
    else if (state.tool === 'erase') mainCanvas.style.cursor = hitHover ? 'pointer' : 'not-allowed';
    else if (state.tool === 'pan') mainCanvas.style.cursor = hitHover ? 'pointer' : 'grab';
    else mainCanvas.style.cursor = 'crosshair';

    if (x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      state.hover = { x, y, idx: idxAtX(x), price: priceAtY(y) };
    } else {
      state.hover = null;
    }
    renderMainCanvas();
  });

  const endDrag = (ev) => {
    if (!state.drag) return;
    const wasTapInPan = state.drag.mode === 'pan' && !state.drag.moved && ev && ev.type === 'pointerup';
    state.drag = null;
    if (wasTapInPan) {
      const { x, y } = relCoords(mainCanvas, ev);
      const hit = hitTestDrawing(x, y);
      const nextSel = hit ? hit.id : null;
      if (state.selectedId !== nextSel) {
        state.selectedId = nextSel;
        renderDrawingsBar();
      }
    }
    mainCanvas.style.cursor = state.tool === 'pan' ? 'grab' : state.tool === 'erase' ? 'pointer' : 'crosshair';
    renderToolbar();
    renderMainCanvas();
  };
  mainCanvas.addEventListener('pointerup', endDrag);
  mainCanvas.addEventListener('pointercancel', endDrag);
  mainCanvas.addEventListener('pointerleave', () => {
    if (!state.drag) { state.hover = null; state.hoveredDrawingId = null; renderMainCanvas(); }
  });
  mainCanvas.addEventListener('contextmenu', (ev) => {
    const { x, y } = relCoords(mainCanvas, ev);
    const hit = hitTestDrawing(x, y);
    if (hit) {
      ev.preventDefault();
      state.selectedId = hit.id;
      renderToolbar();
      renderDrawingsBar();
      renderMainCanvas();
    }
  });

  // Keyboard shortcuts for Undo (Ctrl+Z), Redo (Ctrl+Y / Ctrl+Shift+Z), Delete/Backspace, and Escape
  if (typeof window !== 'undefined') {
    const onKeyDown = (ev) => {
      if (!root.isConnected) return;
      const tagEl = document.activeElement?.tagName;
      if (tagEl === 'INPUT' || tagEl === 'TEXTAREA' || tagEl === 'SELECT' || document.activeElement?.isContentEditable) return;
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) redo();
        else undo();
      } else if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        redo();
      } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && state.selectedId) {
        ev.preventDefault();
        deleteDrawingById(state.selectedId);
      } else if (ev.key === 'Escape') {
        if (state.pendingPoint) {
          state.pendingPoint = null;
          renderAll();
        } else if (state.selectedId) {
          state.selectedId = null;
          renderToolbar();
          renderDrawingsBar();
          renderAll();
        } else if (state.tool !== 'pan') {
          state.tool = 'pan';
          renderToolbar();
          renderAll();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
  }
  mainCanvas.addEventListener('dblclick', () => {
    state.yAuto = true;
    state.lock1x1 = false;
    autoFitY();
    renderToolbar();
    renderAll();
  });

  // Minimap Scrubber Drag — instant jump anywhere across entire multi-year history!
  let miniDragging = false;
  const scrubToMiniX = (mx) => {
    const n = state.candles.length;
    if (n < 2) return;
    const totalX = n + 60;
    const padX = 8;
    const w = Math.max(40, cssW - padX * 2);
    const ratio = Math.max(0, Math.min(1, (mx - padX) / w));
    const centerIdx = ratio * totalX;
    const half = (state.xEnd - state.xStart) / 2;
    state.xStart = Math.max(-10, centerIdx - half);
    state.xEnd = state.xStart + half * 2;
    if (state.lock1x1) enforce1x1Scale();
    else if (state.yAuto) autoFitY();
    renderAll();
  };
  miniCanvas.addEventListener('pointerdown', (ev) => {
    miniDragging = true;
    miniCanvas.setPointerCapture?.(ev.pointerId);
    scrubToMiniX(relCoords(miniCanvas, ev).x);
  });
  miniCanvas.addEventListener('pointermove', (ev) => {
    if (!miniDragging) return;
    scrubToMiniX(relCoords(miniCanvas, ev).x);
  });
  miniCanvas.addEventListener('pointerup', () => { miniDragging = false; });
  miniCanvas.addEventListener('pointercancel', () => { miniDragging = false; });

  // Resize observer so layout changes stay razor sharp
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => renderAll());
    ro.observe(canvasBox);
  }

  // Initial framing: center cleanly around the Ideal Setup (showing full historical context + upcoming square dates!)
  renderToolbar();
  renderDrawingsBar();
  requestAnimationFrame(() => {
    if (state.idealSetup) centerOnIdealSetup();
    else setRangeBars(240, 36);
  });

  // Public controller API so gann_pro_view can update layers / ideal setup / copy ideal to drawing without recreating DOM!
  const api = {
    el: root,
    key: storageKey,
    setLayers(nextLayers) {
      state.layers = { ...state.layers, ...nextLayers };
      renderToolbar();
      renderAll();
    },
    setSquareSize(sz) {
      state.squareSize = sz;
      renderToolbar();
    },
    setIdealSetup(nextIdeal, { center = true } = {}) {
      state.idealSetup = nextIdeal;
      state.layers.showIdealSetup = true;
      renderToolbar();
      renderDrawingsBar();
      if (center && nextIdeal) centerOnIdealSetup();
      else renderAll();
    },
    cloneIdealToDrawing() {
      const s = state.idealSetup;
      if (!s) return;
      const id = `ideal_copy_${Date.now()}`;
      pushActionHistory('העתקת סטאפ אידיאלי כציור');
      state.drawings.push({
        id,
        kind: 'square2',
        p1: { ...s.p1 },
        p2: { ...s.p2 },
        color: '#38bdf8',
        showFan: true,
        visible: true,
      });
      state.selectedId = id;
      persistDrawings();
      renderAll();
    },
    undo,
    redo,
    deleteDrawingById,
    clearAllDrawings,
    updateData({ candles: nextC, snap: nextSnap, idealSetup: nextIdeal }) {
      if (Array.isArray(nextC) && nextC.length) {
        state.candles = nextC;
        state.barMs = avgBarMs(nextC);
      }
      if (nextSnap) state.snap = nextSnap;
      if (nextIdeal !== undefined) state.idealSetup = nextIdeal;
      renderAll();
    },
    getViewState() {
      const n = state.candles.length;
      const i0 = Math.max(0, Math.min(n - 1, Math.floor(state.xStart)));
      const i1 = Math.max(0, Math.min(n - 1, Math.ceil(state.xEnd)));
      const visibleDrawings = (state.drawings || []).filter((d) => d.visible !== false);
      const kindCounts = { fan: 0, square2: 0, square1: 0, hline: 0 };
      for (const d of visibleDrawings) {
        if (d.kind in kindCounts) kindCounts[d.kind] += 1;
      }
      return {
        symbol: state.symbol,
        tf: state.tf,
        totalBars: n,
        visibleBars: Math.max(1, Math.round(state.xEnd - state.xStart)),
        fromDate: n ? fmtDate(state.candles[i0]?.t) : '—',
        toDate: n ? fmtDate(tsAtIndex(state.xEnd)) : '—',
        yMin: state.yMin,
        yMax: state.yMax,
        yAuto: !!state.yAuto,
        lock1x1: !!state.lock1x1,
        tool: state.tool || 'pan',
        squareSize: state.squareSize,
        layers: { ...(state.layers || {}) },
        drawingsCount: visibleDrawings.length,
        selectedDrawingId: state.selectedId || null,
        undoCount: state.undoStack.length,
        redoCount: state.redoStack.length,
        drawingKinds: kindCounts,
        drawings: visibleDrawings.slice(0, 6).map((d) => ({
          kind: d.kind,
          p1Price: d.p1?.price ?? d.price ?? null,
          p1Date: d.p1?.t ? fmtDate(d.p1.t) : null,
          p2Price: d.p2?.price ?? null,
          p2Date: d.p2?.t ? fmtDate(d.p2.t) : null,
          squareSize: d.squareSize || null,
        })),
      };
    },
    centerOnIdealSetup,
    setRangeBars,
  };

  root.__gpChartApi = api;
  return api;
}
