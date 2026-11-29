// Local "Quick Analysis Tools" overlays for the chart workspace.
// These are drawn as SVG on top of the Lightweight Charts canvas so the
// Fibonacci / Gann Fan / R:R / trendlines / SuperTrend / Order-Block toggles
// visibly change the chart that is actually displayed on #/charts.

import { supertrend } from '../indicators.js';
import { formatPrice } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';

export const QUICK_TOOL_DEFAULTS = {
  fibonacci: false,
  riskReward: false,
  trendlines: false,
  gannFan: false,
  vwap: false,
  supertrend: false,
  bollinger: false,
  orderBlocks: false,
};

// vwap + bollinger are native chart series (engine.setIndicator); the rest are SVG overlays.
const SVG_TOOLS = ['trendlines', 'orderBlocks', 'fibonacci', 'gannFan', 'supertrend', 'riskReward'];

function node(tag, attrs = {}, text = null) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) el.setAttribute(k, String(v));
  }
  if (text != null) el.textContent = text;
  return el;
}

function addLabel(g, x, y, text, color, { size = 10, weight = 700, anchor = 'start' } = {}) {
  g.appendChild(node('text', {
    x,
    y,
    fill: color,
    'font-size': size,
    'font-weight': weight,
    'text-anchor': anchor,
    'paint-order': 'stroke',
    stroke: '#030712',
    'stroke-width': 3,
    'stroke-linejoin': 'round',
  }, text));
}

function timeSec(candle) {
  const t = candle?.t ?? candle?.time;
  if (t == null) return null;
  if (typeof t === 'string') return Math.floor(new Date(t).getTime() / 1000);
  return t > 1e11 ? Math.floor(t / 1000) : Math.floor(t);
}

function fmt(v) {
  return `$${formatPrice(v)}`;
}

/**
 * Swing range + Fibonacci retracement levels of the most recent window.
 */
export function analyzeQuickRange(candles = [], lookback = 140) {
  const n = candles.length;
  if (!n) return null;
  const start = Math.max(0, n - lookback);
  let high = -Infinity;
  let low = Infinity;
  let highIdx = start;
  let lowIdx = start;
  for (let i = start; i < n; i += 1) {
    const c = candles[i];
    if (Number(c.h) > high) { high = Number(c.h); highIdx = i; }
    if (Number(c.l) < low) { low = Number(c.l); lowIdx = i; }
  }
  if (!Number.isFinite(high) || !Number.isFinite(low) || high <= 0) return null;
  const range = Math.max(high - low, Math.abs(high) * 1e-6, 1e-9);
  const isUptrend = lowIdx <= highIdx;
  const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.786, 1];
  const fib = ratios.map((ratio) => ({
    ratio,
    label: `${+(ratio * 100).toFixed(1)}%`,
    isGolden: ratio === 0.618 || ratio === 0.65,
    // Fibonacci retracement is always measured down from the swing high:
    // 0% = high, 100% = low, regardless of the dominant trend direction.
    price: high - range * ratio,
  }));
  return { start, end: n - 1, high, low, highIdx, lowIdx, range, isUptrend, fib };
}

/**
 * Nine classic W.D. Gann fan angles anchored on the dominant swing.
 */
export function buildGannFanRays(rangeInfo, endIdx) {
  if (!rangeInfo || !Number.isFinite(endIdx)) return [];
  const { isUptrend, high, low, highIdx, lowIdx, range } = rangeInfo;
  const anchorIdx = isUptrend ? lowIdx : highIdx;
  const anchorPrice = isUptrend ? low : high;
  const direction = isUptrend ? 1 : -1;
  // A swing that only spans a bar or two would make the 1x1 slope absurd; keep the
  // time unit at least a third of the analysed window so all nine angles stay usable.
  const span = Math.max(1, Math.abs(highIdx - lowIdx), Math.round((rangeInfo.end - rangeInfo.start) / 3));
  const unitPerBar = range / span;
  const bars = Math.max(1, endIdx - anchorIdx);
  const defs = [
    ['8x1', 8],
    ['4x1', 4],
    ['3x1', 3],
    ['2x1', 2],
    ['1x1', 1],
    ['1x2', 1 / 2],
    ['1x3', 1 / 3],
    ['1x4', 1 / 4],
    ['1x8', 1 / 8],
  ];
  return defs.map(([id, mult]) => ({
    id,
    isMain: id === '1x1',
    color: id === '1x1' ? '#2ecc71' : '#f2cc60',
    anchorIdx,
    anchorPrice,
    endPrice: anchorPrice + direction * mult * unitPerBar * bars,
  }));
}

/**
 * Last two swing highs / swing lows → trendline anchors.
 */
export function findQuickTrendlines(candles = [], { lookback = 140, span = 3 } = {}) {
  const n = candles.length;
  const start = Math.max(span, n - lookback);
  const highs = [];
  const lows = [];
  for (let i = start; i < n - span; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - span; j <= i + span; j += 1) {
      if (j === i) continue;
      if (Number(candles[j].h) > Number(candles[i].h)) isHigh = false;
      if (Number(candles[j].l) < Number(candles[i].l)) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ idx: i, price: Number(candles[i].h) });
    if (isLow) lows.push({ idx: i, price: Number(candles[i].l) });
  }
  const pick = (list) => (list.length >= 2 ? list.slice(-2) : list.slice(-1));
  return { highs: pick(highs), lows: pick(lows) };
}

/**
 * Compact order-block detector: the last strong displacement candles.
 */
export function detectQuickOrderBlocks(candles = [], { lookback = 140, max = 4 } = {}) {
  const n = candles.length;
  if (n < 10) return [];
  const start = Math.max(1, n - lookback);
  let bodySum = 0;
  for (let i = start; i < n; i += 1) bodySum += Math.abs(Number(candles[i].c) - Number(candles[i].o));
  const avgBody = bodySum / Math.max(1, n - start);
  const out = [];
  for (let i = n - 2; i >= start && out.length < max; i -= 1) {
    const c = candles[i];
    const o = Number(c.o);
    const cl = Number(c.c);
    const rng = Math.max(Number(c.h) - Number(c.l), 1e-9);
    const body = Math.abs(cl - o);
    if (body < Math.max(avgBody * 1.3, rng * 0.5)) continue;
    const bullish = cl > o;
    out.push({
      idx: i,
      type: bullish ? 'bullish' : 'bearish',
      top: Math.max(o, cl),
      bottom: Math.min(o, cl),
    });
  }
  if (!out.length) {
    // Fallback for smooth trends with no obvious displacement candle: mark the
    // two largest recent bodies so the tool always shows something meaningful.
    const ranked = [];
    for (let i = Math.max(1, n - 60); i < n - 1; i += 1) {
      ranked.push({ i, body: Math.abs(Number(candles[i].c) - Number(candles[i].o)) });
    }
    ranked.sort((a, b) => b.body - a.body);
    for (const { i } of ranked.slice(0, 2)) {
      const c = candles[i];
      const o = Number(c.o);
      const cl = Number(c.c);
      out.push({ idx: i, type: cl >= o ? 'bullish' : 'bearish', top: Math.max(o, cl), bottom: Math.min(o, cl) });
    }
  }
  return out;
}

function buildPriceMapper(series, candles, lookback) {
  const pts = [];
  for (const c of candles.slice(-lookback)) {
    const y = series.priceToCoordinate(Number(c.c));
    if (Number.isFinite(y)) pts.push({ p: Number(c.c), y });
  }
  if (!pts.length) return () => null;
  let min = pts[0];
  let max = pts[0];
  for (const pt of pts) {
    if (pt.p < min.p) min = pt;
    if (pt.p > max.p) max = pt;
  }
  if (max.p - min.p < 1e-9) return () => min.y;
  const slope = (max.y - min.y) / (max.p - min.p);
  // Linear extrapolation keeps fan/target lines visible even when a projected
  // price is outside the current visible price scale.
  return (price) => min.y + (Number(price) - min.p) * slope;
}

function buildTimeMapper(ts, candles) {
  const map = new Map();
  return (idx) => {
    if (map.has(idx)) return map.get(idx);
    const candle = candles[idx];
    if (!candle) return null;
    const time = timeSec(candle);
    if (time == null) return null;
    const x = ts.timeToCoordinate(time);
    const result = Number.isFinite(x) ? x : null;
    map.set(idx, result);
    return result;
  };
}

function decollide(items, minGap = 13) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  let prev = -Infinity;
  for (const item of sorted) {
    if (item.y - prev < minGap) item.y = prev + minGap;
    if (Number.isFinite(item.y)) prev = item.y;
  }
  return sorted;
}

export function renderQuickToolsOverlay(tvEngine, overlaySvg, candles, flags = {}) {
  if (!overlaySvg) return;
  overlaySvg.querySelector('#tv-quick-tools-layer')?.remove();
  if (!tvEngine?.chart || !tvEngine?.mainSeries || !candles?.length) return;
  if (!SVG_TOOLS.some((key) => flags[key])) return;

  const ts = tvEngine.chart.timeScale();
  const series = tvEngine.mainSeries;
  const rangeInfo = analyzeQuickRange(candles);
  if (!rangeInfo) return;

  const yOf = buildPriceMapper(series, candles, 180);
  const xOf = buildTimeMapper(ts, candles);
  const svgWidth = overlaySvg.clientWidth || overlaySvg.parentElement?.clientWidth || 800;
  const svgHeight = overlaySvg.clientHeight || overlaySvg.parentElement?.clientHeight || 500;
  const plotWidth = typeof ts.width === 'function' ? ts.width() : null;
  // The overlay spans the whole pane including the right-hand price column, so keep a
  // fixed margin there — otherwise every overlay label prints on top of the price scale.
  const priceColumnMargin = 78;
  const plotRight = Math.max(90, Math.min(svgWidth, plotWidth && plotWidth > 60 ? plotWidth : svgWidth) - priceColumnMargin);
  const leftEdge = Math.max(4, xOf(rangeInfo.start) ?? 8);

  const g = node('g', { id: 'tv-quick-tools-layer', 'pointer-events': 'none' });

  // 1) Trendlines (support / resistance extended to the right edge)
  if (flags.trendlines) {
    const { highs, lows } = findQuickTrendlines(candles);
    const drawTrend = (points, color, text) => {
      if (!points.length) return;
      const lastIdx = candles.length - 1;
      let startIdx = points[0].idx;
      let startPrice = points[0].price;
      let slope = 0;
      if (points.length >= 2) {
        const [a, b] = points;
        const bars = Math.max(1, b.idx - a.idx);
        slope = (b.price - a.price) / bars;
        startIdx = a.idx;
        startPrice = a.price;
      }
      const x1 = xOf(startIdx);
      const y1 = yOf(startPrice);
      const endPrice = startPrice + slope * Math.max(1, lastIdx - startIdx);
      const y2 = yOf(endPrice);
      if (!Number.isFinite(y1) || !Number.isFinite(y2) || !Number.isFinite(x1)) return;
      g.appendChild(node('line', {
        x1, y1, x2: plotRight, y2,
        stroke: color,
        'stroke-width': 1.7,
        'stroke-dasharray': '5,3',
        'stroke-opacity': 0.9,
      }));
      const labelY = Math.max(12, Math.min(svgHeight - 10, y2 - 4));
      addLabel(g, Math.max(leftEdge + 4, plotRight - 120), labelY, `${text} ${fmt(endPrice)}`, color, { size: 9.5 });
    };
    drawTrend(lows, '#34d399', 'תמיכה');
    drawTrend(highs, '#f87171', 'התנגדות');
  }

  // 2) Order blocks (SMC / FVG style zones)
  if (flags.orderBlocks) {
    for (const ob of detectQuickOrderBlocks(candles)) {
      const x = xOf(ob.idx);
      const yTop = yOf(ob.top);
      const yBottom = yOf(ob.bottom);
      if (!Number.isFinite(x) || !Number.isFinite(yTop) || !Number.isFinite(yBottom)) continue;
      const bullish = ob.type === 'bullish';
      const top = Math.min(yTop, yBottom);
      g.appendChild(node('rect', {
        x,
        y: top,
        width: Math.max(2, plotRight - x),
        height: Math.max(3, Math.abs(yBottom - yTop)),
        fill: bullish ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)',
        stroke: bullish ? 'rgba(34, 197, 94, 0.55)' : 'rgba(239, 68, 68, 0.55)',
        'stroke-width': 1,
        'stroke-dasharray': '2,3',
      }));
      addLabel(g, plotRight - 78, Math.max(10, top - 3), bullish ? 'Bullish OB' : 'Bearish OB', bullish ? '#4ade80' : '#f87171', { size: 8.5 });
    }
  }

  // 3) Fibonacci retracement + Golden Pocket
  if (flags.fibonacci) {
    const golden = rangeInfo.fib.filter((lvl) => lvl.isGolden);
    if (golden.length === 2) {
      const yA = yOf(golden[0].price);
      const yB = yOf(golden[1].price);
      if (Number.isFinite(yA) && Number.isFinite(yB)) {
        g.appendChild(node('rect', {
          x: leftEdge,
          y: Math.min(yA, yB),
          width: Math.max(4, plotRight - leftEdge),
          height: Math.max(2, Math.abs(yB - yA)),
          fill: 'rgba(250, 204, 21, 0.16)',
          stroke: 'rgba(250, 204, 21, 0.6)',
          'stroke-width': 1,
        }));
        addLabel(g, leftEdge + 6, Math.max(10, Math.min(yA, yB) - 4), '★ Golden Pocket 61.8%–65%', '#fde047', { size: 9.5 });
      }
    }
    const labels = [];
    for (const lvl of rangeInfo.fib) {
      const y = yOf(lvl.price);
      if (!Number.isFinite(y)) continue;
      const color = lvl.isGolden ? '#fde047' : lvl.ratio === 0 || lvl.ratio === 1 ? '#e2e8f0' : '#94a3b8';
      g.appendChild(node('line', {
        x1: leftEdge,
        x2: plotRight,
        y1: y,
        y2: y,
        stroke: color,
        'stroke-width': lvl.isGolden ? 1.5 : 1,
        'stroke-dasharray': lvl.ratio === 0 || lvl.ratio === 1 ? '0' : '4,3',
        'stroke-opacity': 0.85,
      }));
      labels.push({ y, text: `${lvl.label} · ${fmt(lvl.price)}`, color, ratio: lvl.ratio });
    }
    for (const item of decollide(labels, 12)) {
      if (!Number.isFinite(item.y)) continue;
      addLabel(g, leftEdge + 4, Math.max(10, Math.min(svgHeight - 8, item.y - 3)), item.text, item.color, { size: 9 });
    }
  }

  // 4) Full 9-angle Gann fan
  if (flags.gannFan) {
    const anchorIdx = rangeInfo.isUptrend ? rangeInfo.lowIdx : rangeInfo.highIdx;
    const ax = xOf(anchorIdx) ?? leftEdge;
    const ay = yOf(rangeInfo.isUptrend ? rangeInfo.low : rangeInfo.high);
    const rays = buildGannFanRays(rangeInfo, candles.length - 1);
    const fanLabels = [];
    for (const ray of rays) {
      // Steep angles of a short swing can project beyond zero; skip those instead
      // of drawing a line to an absurd price far outside the chart.
      if (!(ray.endPrice > 0) || ray.endPrice > ray.anchorPrice * 5 || ray.endPrice < ray.anchorPrice * 0.2) continue;
      const y2 = yOf(ray.endPrice);
      if (!Number.isFinite(y2) || !Number.isFinite(ay)) continue;
      g.appendChild(node('line', {
        x1: ax,
        y1: ay,
        x2: plotRight,
        y2,
        stroke: ray.color,
        'stroke-width': ray.isMain ? 2 : 1,
        'stroke-opacity': ray.isMain ? 0.95 : 0.55,
        'stroke-dasharray': ray.isMain ? '0' : '4,3',
      }));
      if (y2 >= 8 && y2 <= svgHeight - 8) fanLabels.push({ y: y2, text: ray.id, color: ray.isMain ? '#4ade80' : '#facc15', isMain: ray.isMain });
    }
    if (Number.isFinite(ax) && Number.isFinite(ay)) {
      g.appendChild(node('circle', { cx: ax, cy: ay, r: 4.5, fill: '#facc15', stroke: '#070d18', 'stroke-width': 1.4 }));
    }
    for (const item of decollide(fanLabels, 13)) {
      addLabel(g, plotRight - 4, Math.max(10, Math.min(svgHeight - 8, item.y - 3)), item.text, item.color, {
        size: item.isMain ? 10 : 9,
        anchor: 'end',
      });
    }
  }

  // 5) SuperTrend line
  if (flags.supertrend) {
    const st = supertrend(candles, 10, 3);
    for (let i = Math.max(1, rangeInfo.start); i < candles.length; i += 1) {
      const v1 = st.line?.[i - 1];
      const v2 = st.line?.[i];
      if (v1 == null || v2 == null) continue;
      const x1 = xOf(i - 1);
      const x2 = xOf(i);
      const y1 = yOf(v1);
      const y2 = yOf(v2);
      if (!Number.isFinite(x1) || !Number.isFinite(x2) || !Number.isFinite(y1) || !Number.isFinite(y2)) continue;
      g.appendChild(node('line', {
        x1, y1, x2, y2,
        stroke: st.dir?.[i] === 1 ? '#10b981' : '#f43f5e',
        'stroke-width': 2,
        'stroke-opacity': 0.9,
      }));
    }
  }

  // 6) Risk / Reward simulation box around the current price
  if (flags.riskReward) {
    const entry = Number(candles[candles.length - 1].c);
    if (Number.isFinite(entry) && entry > 0) {
      const takeProfit = entry * 1.045;
      const stopLoss = entry * 0.982;
      const yEntry = yOf(entry);
      const yTp = yOf(takeProfit);
      const ySl = yOf(stopLoss);
      const startIdx = Math.max(0, candles.length - 16);
      const boxLeft = xOf(startIdx) ?? Math.max(48, plotRight - 180);
      const boxWidth = Math.max(40, plotRight - boxLeft);
      if ([yEntry, yTp, ySl].every((v) => Number.isFinite(v))) {
        g.appendChild(node('rect', {
          x: boxLeft, y: yTp, width: boxWidth, height: Math.max(3, yEntry - yTp),
          fill: 'rgba(34, 197, 94, 0.2)', stroke: '#22c55e', 'stroke-width': 1.1,
        }));
        g.appendChild(node('rect', {
          x: boxLeft, y: yEntry, width: boxWidth, height: Math.max(3, ySl - yEntry),
          fill: 'rgba(239, 68, 68, 0.2)', stroke: '#ef4444', 'stroke-width': 1.1,
        }));
        g.appendChild(node('line', {
          x1: boxLeft, x2: boxLeft + boxWidth, y1: yEntry, y2: yEntry,
          stroke: '#f8fafc', 'stroke-width': 1.4,
        }));
        addLabel(g, boxLeft + 6, Math.max(10, Math.min(svgHeight - 8, yEntry - 5)), `🎯 R:R 1:2.5 · TP ${fmt(takeProfit)} · SL ${fmt(stopLoss)}`, '#f8fafc', { size: 9.5 });
      }
    }
  }

  overlaySvg.appendChild(g);
}
