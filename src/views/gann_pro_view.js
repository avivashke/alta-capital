// Gann Pro Workstation View (Optuma Enterprise / GannTrader + Timing Solution + Wave59 Rival & Upgrade)
// Static institutional analytical UI (zero animations, crisp SVG overlays, live Intel Arc AI synthesis,
// dedicated autonomous Gann Pro Bot & isolated $10,000 portfolio book).

import { store } from '../store.js';
import { h, num, pct, money, tag, toast } from '../ui.js';
import { getCandles } from '../market.js';
import {
  confluence,
  forecastPath,
  gannSwings,
  overbalance,
  scanUniverse,
  validateWalkForward,
} from '../gann_pro.js';
import {
  GANN_PRO_BOOK_ID,
  bootstrapBooks,
  getBook,
  hubSummary,
} from '../portfolio_hub.js';
import { chatDetailed, ollamaPoolSummary } from '../llm.js';
import { tick } from '../firm.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(name, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) el.setAttribute(k, String(v));
  }
  if (text != null) el.textContent = String(text);
  return el;
}

function fmtPx(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (Math.abs(n) >= 10) return n.toFixed(2);
  return n.toFixed(4);
}

const proUi = {
  swingMode: 'bars', // 'bars' | 'pct' | 'atr'
  swingBars: 3,      // 1 | 2 | 3
  helio: false,
  squareSize: 144,   // 144 | 90 | 52
  showSwings: true,
  showPriceZones: true,
  showGpl: true,
  showTimeWindows: true,
  showForecast: true,
  showOverbalance: true,
  scannerBusy: false,
  scannerRows: null,
  scannerTf: null,
  aiBusy: false,
  aiText: null,
  aiMeta: null,
  aiSymbol: null,
  botBusy: false,
  cacheKey: null,
  cacheData: null,
};

function computeProSnapshot(candles, symbol, tf) {
  const key = `${symbol}|${tf}|${candles?.length || 0}|${candles?.[candles.length - 1]?.t || 0}|${proUi.swingMode}|${proUi.swingBars}|${proUi.helio}`;
  if (proUi.cacheKey === key && proUi.cacheData) return proUi.cacheData;
  const conf = confluence(candles, { tf, swingBars: proUi.swingBars, helio: proUi.helio });
  if (!conf?.ok) return null;
  const customSwings = proUi.swingMode === 'bars'
    ? conf.swings3
    : gannSwings(candles, { mode: proUi.swingMode, bars: proUi.swingBars, pct: 3.0, atrMult: 2.0 });
  const customOb = proUi.swingMode === 'bars' ? conf.overbalance : overbalance(customSwings);
  const fp = forecastPath(candles, conf);
  const wf = validateWalkForward(candles, { tf, swingBars: proUi.swingBars });
  const data = { conf, swings: customSwings, ob: customOb, fp, wf };
  proUi.cacheKey = key;
  proUi.cacheData = data;
  return data;
}

// ---------- Institutional Master SVG Chart (Candles + Swings + Confluence Zones + GPL + Time Windows + Forecast) ----------

function renderGannProMasterSvg(candles, snap) {
  const { conf, swings, ob, fp } = snap;
  const show = Math.min(candles.length, 160);
  const slice = candles.slice(-show);
  const offset = candles.length - show;
  const futureBars = 32;

  const highs = slice.map((c) => c.h);
  const lows = slice.map((c) => c.l);
  const fpPrices = (fp.points || []).map((p) => p.price);
  const zonePrices = (conf.priceZones || []).slice(0, 6).map((z) => z.price);

  const rawMax = Math.max(...highs, ...(proUi.showForecast ? fpPrices : []), ...zonePrices);
  const rawMin = Math.min(...lows, ...(proUi.showForecast ? fpPrices : []), ...zonePrices);
  const pad = (rawMax - rawMin || 1) * 0.06;
  const maxV = rawMax + pad;
  const minV = rawMin - pad;
  const range = maxV - minV || 1;

  const W = 960;
  const H = 390;
  const padL = 66;
  const padR = 178;
  const padT = 24;
  const padB = 30;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const futW = padR - 10;

  const xAtIdx = (globalIdx) => {
    const rel = globalIdx - offset;
    if (rel <= show - 1) return padL + (rel / Math.max(1, show - 1)) * chartW;
    return padL + chartW + ((rel - (show - 1)) / futureBars) * futW;
  };
  const yAt = (v) => padT + ((maxV - v) / range) * chartH;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}` });
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';
  svg.style.background = '#080e1a';
  svg.style.borderRadius = '10px';
  svg.style.border = '1px solid rgba(56, 189, 248, 0.22)';

  const clipId = 'gpClip_' + Math.random().toString(36).slice(2, 7);
  const defs = svgEl('defs');
  const cp = svgEl('clipPath', { id: clipId });
  cp.appendChild(svgEl('rect', { x: padL, y: padT, width: W - padL - 8, height: chartH }));
  defs.appendChild(cp);
  svg.appendChild(defs);

  // Future Projection Zone
  svg.appendChild(svgEl('rect', {
    x: padL + chartW, y: padT, width: futW, height: chartH,
    fill: 'rgba(56, 189, 248, 0.05)', stroke: 'rgba(56, 189, 248, 0.25)', 'stroke-dasharray': '3,3',
  }));
  svg.appendChild(svgEl('text', {
    x: padL + chartW + 8, y: padT + 14, fill: '#7dd3fc', 'font-size': '10', 'font-weight': '700',
  }, 'חיזוי עתידי · גאן Pro'));

  // Horizontal Price Grid
  for (let i = 0; i <= 5; i++) {
    const val = minV + (range * i) / 5;
    const y = yAt(val);
    svg.appendChild(svgEl('line', { x1: padL, x2: W - 8, y1: y, y2: y, stroke: '#152236', 'stroke-width': 1 }));
    svg.appendChild(svgEl('text', { x: 4, y: y + 3.5, fill: '#94a3b8', 'font-size': '10', 'font-family': 'monospace' }, fmtPx(val)));
  }

  const plotG = svgEl('g', { 'clip-path': `url(#${clipId})` });
  svg.appendChild(plotG);

  // Layer 1: Time Confluence Windows (vertical translucent bands)
  if (proUi.showTimeWindows) {
    const barMs = show >= 2 ? (slice[show - 1].t - slice[0].t) / (show - 1) : 86_400_000;
    for (const tw of (conf.timeWindows || []).slice(0, 7)) {
      const idxEst = (candles.length - 1) + ((tw.t - candles[candles.length - 1].t) / Math.max(60_000, barMs));
      const x = xAtIdx(idxEst);
      if (x < padL || x > W - 10) continue;
      plotG.appendChild(svgEl('rect', {
        x: x - 4, y: padT, width: 8, height: chartH,
        fill: tw.activeNow ? 'rgba(250, 204, 21, 0.22)' : 'rgba(167, 139, 250, 0.13)',
      }));
      plotG.appendChild(svgEl('line', {
        x1: x, x2: x, y1: padT, y2: padT + chartH,
        stroke: tw.activeNow ? '#facc15' : '#a78bfa', 'stroke-width': 1, 'stroke-dasharray': '3,3',
      }));
      plotG.appendChild(svgEl('text', {
        x: x + 3, y: padT + chartH - 6, fill: tw.activeNow ? '#fde047' : '#c4b5fd', 'font-size': '8.5', 'font-family': 'monospace',
      }, tw.date.slice(5)));
    }
  }

  // Layer 2: Multi-Method Price Confluence Zones
  if (proUi.showPriceZones) {
    for (const z of (conf.priceZones || []).slice(0, 6)) {
      const yMid = yAt(z.price);
      const yTop = yAt(z.high);
      const yBot = yAt(z.low);
      const bandH = Math.max(4, Math.abs(yBot - yTop));
      const isSupp = z.distPct <= 0;
      const strokeCol = isSupp ? 'rgba(52, 211, 153, 0.7)' : 'rgba(248, 113, 113, 0.7)';
      const fillCol = isSupp ? 'rgba(16, 185, 129, 0.10)' : 'rgba(239, 68, 68, 0.10)';
      plotG.appendChild(svgEl('rect', { x: padL, y: Math.min(yTop, yBot) - 1, width: W - padL - 8, height: bandH, fill: fillCol }));
      plotG.appendChild(svgEl('line', { x1: padL, x2: W - 8, y1: yMid, y2: yMid, stroke: strokeCol, 'stroke-width': 1, 'stroke-dasharray': '5,3' }));
      plotG.appendChild(svgEl('text', {
        x: padL + 6, y: yMid - 3, fill: isSupp ? '#6ee7b7' : '#fca5a5', 'font-size': '9.5', 'font-family': 'monospace',
      }, `${isSupp ? 'תמיכה' : 'התנגדות'} ${fmtPx(z.price)} · ציון ${z.score} (${z.familyCount} שיטות)`));
    }
  }

  // Layer 3: Optuma Gann Planetary Price Lines (GPL)
  if (proUi.showGpl) {
    for (const line of (conf.planetaryLines?.lines || []).slice(0, 10)) {
      let seg = [];
      const flushSeg = () => {
        if (seg.length >= 2) {
          plotG.appendChild(svgEl('polyline', {
            points: seg.join(' '),
            fill: 'none',
            stroke: line.color,
            'stroke-width': 1.15,
            opacity: '0.58',
          }));
        }
        seg = [];
      };
      for (const pt of line.points) {
        if (pt.wrapBreak) flushSeg();
        const x = xAtIdx(pt.idx);
        const y = yAt(pt.price);
        if (x >= padL - 4 && x <= W - 6 && y >= padT - 40 && y <= padT + chartH + 40) {
          seg.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        }
      }
      flushSeg();
    }
  }

  // Layer 4: Candlesticks
  const bw = Math.max(1.8, (chartW / Math.max(1, show)) * 0.62);
  for (let i = 0; i < show; i++) {
    const c = slice[i];
    const x = xAtIdx(offset + i);
    const up = c.c >= c.o;
    const col = up ? '#22c55e' : '#ef4444';
    plotG.appendChild(svgEl('line', { x1: x, x2: x, y1: yAt(c.h), y2: yAt(c.l), stroke: col, 'stroke-width': 1 }));
    const yO = yAt(c.o);
    const yC = yAt(c.c);
    plotG.appendChild(svgEl('rect', {
      x: x - bw / 2,
      y: Math.min(yO, yC),
      width: bw,
      height: Math.max(1.2, Math.abs(yC - yO)),
      fill: col,
      opacity: '0.88',
    }));
  }

  // Layer 5: Authentic Gann N-Bar Swing Polyline
  if (proUi.showSwings && swings?.points?.length >= 2) {
    const visPts = swings.points.filter((p) => p.idx >= offset - 8);
    if (visPts.length >= 2) {
      const polyPts = visPts.map((p) => `${xAtIdx(p.idx).toFixed(1)},${yAt(p.price).toFixed(1)}`).join(' ');
      plotG.appendChild(svgEl('polyline', {
        points: polyPts, fill: 'none', stroke: '#38bdf8', 'stroke-width': 1.85,
      }));
      for (const p of visPts) {
        if (p.idx < offset) continue;
        plotG.appendChild(svgEl('circle', {
          cx: xAtIdx(p.idx), cy: yAt(p.price), r: 3.2,
          fill: p.type === 'high' ? '#fb7185' : '#34d399', stroke: '#080e1a', 'stroke-width': 1,
        }));
      }
    }
  }

  // Layer 6: Overbalance Markers
  if (proUi.showOverbalance && ob?.events?.length) {
    for (const ev of ob.events) {
      if (ev.idx < offset) continue;
      const cx = xAtIdx(ev.idx);
      const bar = candles[ev.idx];
      if (!bar) continue;
      const cy = yAt(ev.dir > 0 ? bar.h : bar.l);
      plotG.appendChild(svgEl('circle', {
        cx, cy, r: ev.dualOverbalance ? 6 : 4.2,
        fill: 'none', stroke: ev.dir > 0 ? '#34d399' : '#f59e0b', 'stroke-width': 2,
      }));
    }
  }

  // Layer 7: Composite Spectral + Gann Forecast Path
  if (proUi.showForecast && fp?.points?.length >= 2) {
    const fPts = fp.points.map((p) => `${xAtIdx(p.idx).toFixed(1)},${yAt(p.price).toFixed(1)}`).join(' ');
    plotG.appendChild(svgEl('polyline', {
      points: fPts, fill: 'none', stroke: '#22d3ee', 'stroke-width': 2.2, 'stroke-dasharray': '5,3',
    }));
    const endP = fp.points[fp.points.length - 1];
    plotG.appendChild(svgEl('circle', {
      cx: xAtIdx(endP.idx), cy: yAt(endP.price), r: 4, fill: '#22d3ee',
    }));
    plotG.appendChild(svgEl('text', {
      x: Math.min(W - 62, xAtIdx(endP.idx) + 5), y: yAt(endP.price) + 3, fill: '#67e8f9', 'font-size': '10', 'font-family': 'monospace',
    }, fmtPx(endP.price)));
  }

  // Bottom Date Axis (start, mid, now, +30 bars)
  const dateTicks = [0, Math.floor(show / 2), show - 1];
  for (const di of dateTicks) {
    const x = xAtIdx(offset + di);
    const dt = new Date(slice[di].t).toISOString().slice(0, 10);
    svg.appendChild(svgEl('text', { x: x - 26, y: H - 10, fill: '#94a3b8', 'font-size': '9.5', 'font-family': 'monospace' }, dt));
  }

  return svg;
}

// ---------- Bradley Siderograph / Astro Mass Pressure Mini-Chart ----------

function renderSiderographSvg(sid, nowTs) {
  const series = sid?.series || [];
  if (series.length < 4) return h('div', { class: 'tiny muted', text: 'אין נתוני סידרוגרף' });
  const vals = series.map((s) => s.potential);
  const maxV = Math.max(...vals);
  const minV = Math.min(...vals);
  const span = maxV - minV || 1;
  const W = 440;
  const H = 120;
  const pad = 16;

  const xAt = (i) => pad + (i / (series.length - 1)) * (W - pad * 2);
  const yAt = (v) => pad + ((maxV - v) / span) * (H - pad * 2 - 12);

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}` });
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';
  svg.style.background = 'rgba(8, 14, 26, 0.85)';
  svg.style.borderRadius = '8px';

  // Zero line if in range
  if (minV < 0 && maxV > 0) {
    const y0 = yAt(0);
    svg.appendChild(svgEl('line', { x1: pad, x2: W - pad, y1: y0, y2: y0, stroke: '#1e293b', 'stroke-dasharray': '3,3' }));
  }

  // Today marker
  const todayIdx = series.findIndex((s) => s.t >= nowTs);
  if (todayIdx >= 0) {
    const tx = xAt(todayIdx);
    svg.appendChild(svgEl('line', { x1: tx, x2: tx, y1: 6, y2: H - 16, stroke: '#facc15', 'stroke-width': 1.2, 'stroke-dasharray': '2,2' }));
    svg.appendChild(svgEl('text', { x: tx + 3, y: 14, fill: '#facc15', 'font-size': '9' }, 'היום'));
  }

  const pts = series.map((s, i) => `${xAt(i).toFixed(1)},${yAt(s.potential).toFixed(1)}`).join(' ');
  svg.appendChild(svgEl('polyline', { points: pts, fill: 'none', stroke: '#a78bfa', 'stroke-width': 2 }));

  for (const tr of (sid.turns || []).slice(0, 6)) {
    const idx = series.findIndex((s) => s.date === tr.date);
    if (idx < 0) continue;
    const cx = xAt(idx);
    const cy = yAt(tr.potential);
    svg.appendChild(svgEl('circle', { cx, cy, r: 3.5, fill: tr.type === 'peak' ? '#fb7185' : '#34d399' }));
    svg.appendChild(svgEl('text', { x: Math.max(4, cx - 16), y: H - 4, fill: '#cbd5e1', 'font-size': '8.5', 'font-family': 'monospace' }, tr.date.slice(5)));
  }

  return svg;
}

// ---------- Intel Arc AI Master Gann Synthesis ----------

async function runGannProAiSynthesis(symbol, tf, snap, ui) {
  if (proUi.aiBusy) return;
  proUi.aiBusy = true;
  proUi.aiSymbol = symbol;
  ui.rerender();
  try {
    const { conf, swings, ob, wf } = snap;
    const digest = {
      symbol,
      tf,
      price: conf.currentPrice,
      scoreNow: conf.scoreNow,
      signal: conf.signal,
      bias: conf.bias,
      swingMode: `${swings.mode}:${swings.bars}`,
      swingTrend: swings.currentTrend > 0 ? 'UP' : 'DOWN',
      overbalance: ob.summary,
      nearestSupport: conf.nearestSupport ? `${conf.nearestSupport.price} (${conf.nearestSupport.distPct}%, score ${conf.nearestSupport.score})` : null,
      nearestResist: conf.nearestResist ? `${conf.nearestResist.price} (+${conf.nearestResist.distPct}%, score ${conf.nearestResist.score})` : null,
      nextTimeWindows: (conf.timeWindows || []).slice(0, 3).map((w) => `${w.date} (${w.daysAhead}d, score ${w.score}: ${w.reasons.slice(0, 2).join(', ')})`),
      provenPlanets: (conf.planetaryLines?.planetScores || []).filter((p) => p.proven).map((p) => `${p.name} ${p.holdRatePct}%`),
      topCycles: (conf.spectrum?.cycles || []).slice(0, 3).map((c) => `${c.period}b (${c.significancePct}%)`),
      walkForwardProof: wf.label,
    };
    const res = await chatDetailed({
      system: 'אתה אנליסט גאן מוסדי בכיר (מומחה W.D. Gann, Optuma ו-Timing Solution). נתח את נתוני האמת שסופקו ב-JSON והפק תדריך עבודה קצר, מדויק, בעברית מקצועית (עד 6 נקודות תכל׳ס): מגמת סווינג + Overbalance, רמות מחיר מפתח, חלונות זמן קרובים, אימות Walk-Forward, ותוכנית כניסה/סטופ/יעד מותנית אישור. אל תמציא שום מספר שלא מופיע בנתונים.',
      messages: [{ role: 'user', content: `נתוני Gann Pro בזמן אמת:\n${JSON.stringify(digest)}` }],
      maxTokens: 650,
      preferLocal: true,
      preferWeb: false,
    });
    proUi.aiText = res.text;
    proUi.aiMeta = `${res.label || res.provider} · ${res.model}`;
    toast(`סינתזת Gann Pro הופקה ע״י ${proUi.aiMeta}`, 'ok');
  } catch (err) {
    proUi.aiText = `שגיאה בהפקת סינתזת AI: ${err.message}`;
    proUi.aiMeta = 'שגיאה';
    toast(`שגיאת AI: ${err.message}`, 'bad');
  } finally {
    proUi.aiBusy = false;
    ui.rerender();
  }
}

// ---------- Cross-Asset Universe Scanner ----------

const SCAN_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'SPY', 'QQQ', 'NVDA', 'AAPL', 'GLD', 'MSFT', 'TSLA'];

async function runProUniverseScan(tf, ui) {
  if (proUi.scannerBusy) return;
  proUi.scannerBusy = true;
  ui.rerender();
  try {
    const map = {};
    await Promise.all(SCAN_SYMBOLS.map(async (sym) => {
      try {
        const res = await getCandles(sym, tf, tf === '4h' ? 500 : 400);
        const arr = Array.isArray(res) ? res : (res?.candles || []);
        if (arr.length >= 60) map[sym] = arr;
      } catch { /* skip unreachable asset */ }
    }));
    proUi.scannerRows = scanUniverse(map, { tf, swingBars: proUi.swingBars });
    proUi.scannerTf = tf;
    toast(`סריקת Gann Pro הושלמה על ${proUi.scannerRows.length} נכסים`, 'ok');
  } catch (err) {
    toast(`שגיאה בסריקה: ${err.message}`, 'bad');
  } finally {
    proUi.scannerBusy = false;
    ui.rerender();
  }
}

// ---------- Main Exported Workstation Renderer ----------

export function renderGannProWorkstation({ candles, symbol, tf, ui, onSelectSymbol }) {
  const state = store.state;
  if (!state.portfolioHub?.books?.[GANN_PRO_BOOK_ID]) {
    bootstrapBooks(state);
    store.save();
  }

  if (!Array.isArray(candles) || candles.length < 30) {
    return h('div', { class: 'card', style: { marginTop: '12px' } },
      h('div', { class: 'small muted', text: 'טוען נרות היסטוריים לחישוב מנוע Gann Pro…' }),
    );
  }

  const snap = computeProSnapshot(candles, symbol, tf);
  if (!snap) {
    return h('div', { class: 'card', style: { marginTop: '12px' } },
      h('div', { class: 'small muted', text: 'לא ניתן לחשב Gann Pro על מדגם הנרות הנוכחי.' }),
    );
  }

  const { conf, swings, ob, fp, wf } = snap;
  const arc = ollamaPoolSummary(state);
  const gannBook = getBook(state, GANN_PRO_BOOK_ID);
  const hub = hubSummary(state);
  const gannBookRow = hub.books.find((b) => b.id === GANN_PRO_BOOK_ID) || null;
  const gannDesks = (state.desks || []).filter((d) => d.strategyId === 'gann_pro_confluence' || String(d.id || '').startsWith('gann_pro_'));
  const activeSq = proUi.squareSize === 90 ? conf.squares.sq90 : proUi.squareSize === 52 ? conf.squares.sq52 : conf.squares.sq144;

  const sigBadgeCls = conf.signal === 'LONG' ? 'live' : conf.signal === 'SHORT' ? 'paused' : 'opt';
  const sigText = conf.signal === 'LONG' ? '▲ LONG (התכנסות)' : conf.signal === 'SHORT' ? '▼ SHORT (התכנסות)' : '◆ WAIT (המתן לאישור)';

  return h('div', { style: { marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '14px' } },

    // 1. Executive Header KPI Strip
    h('div', { class: 'card', style: { borderColor: 'rgba(56, 189, 248, 0.42)', padding: '12px 14px' } },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '10px' } },
        h('div', {},
          h('div', { class: 'eyebrow', text: 'ALTA CAPITAL · GANN PRO WORKSTATION (OPTUMA PREMIUM+ · TIMING SOLUTION · WAVE59)' }),
          h('h2', { style: { margin: '2px 0' }, text: `🔯 תחנת עבודה מוסדית Gann Pro · ${symbol} (${tf})` }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          tag(sigText, sigBadgeCls),
          tag(wf.proven ? '✅ Walk-Forward מוכח' : '⚠️ לא מוכח סטטיסטית', wf.proven ? 'live' : 'dry'),
          arc.count > 0 ? tag(`⚡ Intel Arc Ollama (${arc.primary})`, 'live') : tag('AI ענן פעיל', 'opt'),
          h('button', {
            class: 'btn btn-sm btn-primary',
            disabled: proUi.aiBusy,
            onclick: () => runGannProAiSynthesis(symbol, tf, snap, ui),
          }, proUi.aiBusy ? '⏳ מפיק תדריך AI…' : '🧠 סינתזת מאסטר גאן (AI)'),
        ),
      ),
      h('div', { class: 'grid cols-4', style: { gap: '10px' } },
        h('div', { class: 'metric' },
          h('span', { text: 'ציון התכנסות Gann Pro' }),
          h('b', { class: 'mono ' + (conf.scoreNow >= 65 ? 'green' : ''), text: `${conf.scoreNow} / 100 · ${conf.bias === 'bullish' ? 'שורי ▲' : conf.bias === 'bearish' ? 'דובי ▼' : 'נייטרלי'}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: `סווינג גאן (${proUi.swingMode === 'bars' ? `${proUi.swingBars}-Bar` : proUi.swingMode.toUpperCase()})` }),
          h('b', { class: 'mono', text: `${swings.currentTrend > 0 ? 'מגמת עלייה ▲' : 'מגמת ירידה ▼'} · ${ob.dualOverbalance ? '⚠️ Overbalance כפול' : ob.priceOverbalance ? '⚡ OB מחיר' : ob.timeOverbalance ? '⏳ OB זמן' : 'איזון תקין'}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'רמות התכנסות קרובות' }),
          h('b', { class: 'mono', text: `תמיכה ${conf.nearestSupport ? fmtPx(conf.nearestSupport.price) : '—'} · התנגדות ${conf.nearestResist ? fmtPx(conf.nearestResist.price) : '—'}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'חלון זמן קרוב · אימות WF' }),
          h('b', { class: 'mono', text: `${conf.nextTimeWindow ? `${conf.nextTimeWindow.date} (${conf.nextTimeWindow.daysAhead}d)` : '—'} · רמות ${wf.priceHoldRatePct ?? '—'}%` }),
        ),
      ),
      // AI Synthesis output box (if generated)
      proUi.aiText && proUi.aiSymbol === symbol
        ? h('div', { style: { marginTop: '10px', padding: '10px 12px', borderRadius: '8px', background: 'rgba(14, 24, 42, 0.9)', border: '1px solid rgba(56, 189, 248, 0.35)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { class: 'small', style: { color: '#7dd3fc' }, text: `🧠 תדריך מאסטר גאן (AI · ${proUi.aiMeta})` }),
              h('button', { class: 'btn btn-xs btn-ghost', onclick: () => { proUi.aiText = null; ui.rerender(); } }, 'סגור'),
            ),
            h('div', { class: 'small', style: { whiteSpace: 'pre-wrap', lineHeight: '1.6', color: '#e2e8f0' }, text: proUi.aiText }),
          )
        : null,
    ),

    // 2. Optuma Layer Toolbar + Institutional Master Chart
    h('div', { class: 'card' },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '10px' } },
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          h('span', { class: 'tiny muted', text: 'סווינג:' }),
          ...[
            ['bars', 1, '1-Bar'],
            ['bars', 2, '2-Bar'],
            ['bars', 3, '3-Bar (גאן)'],
            ['pct', 3, '3%'],
            ['atr', 2, 'ATR×2'],
          ].map(([m, b, lbl]) => h('button', {
            class: `btn btn-xs ${proUi.swingMode === m && (m !== 'bars' || proUi.swingBars === b) ? 'btn-primary' : ''}`,
            onclick: () => { proUi.swingMode = m; proUi.swingBars = b; proUi.cacheKey = null; ui.rerender(); },
          }, lbl)),
          h('span', { class: 'tiny muted', style: { marginRight: '6px' }, text: 'אפימריס:' }),
          h('button', {
            class: `btn btn-xs ${!proUi.helio ? 'btn-primary' : ''}`,
            onclick: () => { proUi.helio = false; proUi.cacheKey = null; ui.rerender(); },
          }, 'גיאוצנטרי'),
          h('button', {
            class: `btn btn-xs ${proUi.helio ? 'btn-primary' : ''}`,
            onclick: () => { proUi.helio = true; proUi.cacheKey = null; ui.rerender(); },
          }, 'הליוצנטרי'),
        ),
        h('div', { class: 'row wrap', style: { gap: '5px' } },
          ...[
            ['showSwings', 'סווינג'],
            ['showPriceZones', 'אזורי מחיר'],
            ['showGpl', 'קווים פלנטריים (GPL)'],
            ['showTimeWindows', 'חלונות זמן'],
            ['showForecast', 'חיזוי ספקטרלי'],
            ['showOverbalance', 'Overbalance'],
          ].map(([k, lbl]) => h('button', {
            class: `btn btn-xs ${proUi[k] ? 'btn-primary' : 'btn-ghost'}`,
            onclick: () => { proUi[k] = !proUi[k]; ui.rerender(); },
          }, `${proUi[k] ? '☑' : '☐'} ${lbl}`)),
        ),
      ),
      renderGannProMasterSvg(candles, snap),
      h('div', { class: 'row between wrap', style: { marginTop: '8px', gap: '8px' } },
        h('span', { class: 'tiny muted', text: fp.summary }),
        h('span', { class: 'tiny mono muted', text: `Price Unit: ${conf.priceUnit} · ${wf.label}` }),
      ),
    ),

    // 3. Price Confluence Clusters + Time Confluence & Bradley Siderograph
    h('div', { class: 'grid cols-2', style: { gap: '14px' } },
      // Left: Price Clusters + Overbalance & Price-Time Squaring
      h('div', { class: 'card' },
        h('h3', { style: { marginBottom: '8px' }, text: '🎯 אזורי התכנסות מחיר (Sq9 + שמיניות + מניפות + Sq144 + GPL)' }),
        h('div', { style: { overflowX: 'auto' } },
          h('table', { class: 'tbl' },
            h('thead', {}, h('tr', {},
              h('th', { text: 'מחיר' }), h('th', { text: 'תפקיד' }), h('th', { text: 'מרחק' }), h('th', { text: 'ציון' }), h('th', { text: 'שיטות מסכימות' }),
            )),
            h('tbody', {}, ...(conf.priceZones || []).slice(0, 8).map((z) => h('tr', {},
              h('td', { class: 'mono', style: { fontWeight: '700' }, text: fmtPx(z.price) }),
              h('td', {}, tag(z.role, z.distPct <= 0 ? 'live' : 'paused')),
              h('td', { class: 'mono ' + (z.distPct <= 0 ? 'green' : 'red'), text: `${z.distPct > 0 ? '+' : ''}${z.distPct}%` }),
              h('td', { class: 'mono', text: `${z.score}` }),
              h('td', { class: 'tiny muted', text: `${z.familyCount} משפחות · ${z.sources.slice(0, 2).join(' + ')}` }),
            ))),
          ),
        ),
        h('div', { style: { marginTop: '12px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.08)' } },
          h('strong', { class: 'small', text: '⚖️ Overbalance וריבוע מחיר-זמן (Price-Time Squaring)' }),
          h('div', { class: 'small', style: { marginTop: '4px', color: ob.dualOverbalance ? '#fbbf24' : '#cbd5e1' }, text: ob.summary }),
          h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: `חציון גל עולה: ${fmtPx(swings.medianUpPrice)} (${swings.medianUpBars} נרות) · חציון גל יורד: ${fmtPx(swings.medianDownPrice)} (${swings.medianDownBars} נרות)` }),
          conf.priceTimeSquare?.squares?.length
            ? h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '8px' } },
                ...conf.priceTimeSquare.squares.slice(0, 5).map((sq) =>
                  tag(`${sq.date} (${sq.deltaBars >= 0 ? `+${sq.deltaBars}` : sq.deltaBars}b) · ${sq.rule}`, sq.isActive ? 'live' : 'dry')
                ),
              )
            : null,
        ),
      ),

      // Right: Time Windows + Bradley Siderograph
      h('div', { class: 'card' },
        h('h3', { style: { marginBottom: '8px' }, text: '⏳ חלונות זמן והיפוך (מחזורים + עונתיות + Squaring + ספקטרום + סידרוגרף)' }),
        h('div', { style: { overflowX: 'auto' } },
          h('table', { class: 'tbl' },
            h('thead', {}, h('tr', {},
              h('th', { text: 'תאריך' }), h('th', { text: 'עוד ימים' }), h('th', { text: 'ציון' }), h('th', { text: 'גורמים מתכנסים' }),
            )),
            h('tbody', {}, ...(conf.timeWindows || []).slice(0, 7).map((w) => h('tr', {},
              h('td', { class: 'mono', style: { fontWeight: w.activeNow ? '700' : '400', color: w.activeNow ? '#facc15' : undefined }, text: w.date }),
              h('td', { class: 'mono', text: w.activeNow ? 'פעיל עכשיו' : `${w.daysAhead > 0 ? '+' : ''}${w.daysAhead}d` }),
              h('td', { class: 'mono', text: String(w.score) }),
              h('td', { class: 'tiny muted', text: w.reasons.slice(0, 2).join(' · ') }),
            ))),
          ),
        ),
        h('div', { style: { marginTop: '12px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.08)' } },
          h('div', { class: 'row between', style: { marginBottom: '6px' } },
            h('strong', { class: 'small', text: '🪐 Bradley Siderograph · מדד לחץ אסטרונומי (90 יום קדימה)' }),
            h('span', { class: 'tiny muted', text: `${conf.ephemeris.moonPhase} (${conf.ephemeris.moonPhaseAngle}°)` }),
          ),
          renderSiderographSvg(conf.siderograph, conf.lastTs),
        ),
      ),
    ),

    // 4. High-Precision Ephemeris & GPL Optimizer + Bartels Spectral Cycles + Master Squares (Sq144/90/52)
    h('div', { class: 'grid cols-3', style: { gap: '14px' } },
      // Ephemeris + GPL Hold Rate Optimizer
      h('div', { class: 'card' },
        h('h3', { style: { marginBottom: '6px' }, text: `🌌 אפימריס (${proUi.helio ? 'הליוצנטרי' : 'גיאוצנטרי'}) + אופטימייזר GPL` }),
        h('div', { class: 'tiny muted', style: { marginBottom: '8px' }, text: conf.ephemeris.retrogrades.length ? `בנסיגה (℞): ${conf.ephemeris.retrogrades.join(', ')}` : 'אין כוכבים בנסיגה כרגע' }),
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', { text: 'כוכב' }), h('th', { text: 'מעלה' }), h('th', { text: 'תנועה' }), h('th', { text: 'החזקת GPL' }))),
          h('tbody', {}, ...(conf.ephemeris.planets || []).slice(0, 8).map((p) => {
            const sc = (conf.planetaryLines?.planetScores || []).find((x) => x.planet === p.id);
            return h('tr', {},
              h('td', { style: { color: p.color, fontWeight: '600' }, text: `${p.glyph} ${p.name}` }),
              h('td', { class: 'mono', text: `${p.lon.toFixed(1)}°` }),
              h('td', { class: 'mono tiny', text: `${p.retrograde ? '℞ ' : ''}${p.speedDegDay}°/d` }),
              h('td', { class: 'mono tiny' }, sc?.holdRatePct != null ? tag(`${sc.holdRatePct}% (${sc.touches})`, sc.proven ? 'live' : 'dry') : '—'),
            );
          })),
        ),
      ),

      // Bartels Spectral Cycle Decomposition (Timing Solution grade)
      h('div', { class: 'card' },
        h('h3', { style: { marginBottom: '6px' }, text: '📊 פירוק מחזורים ספקטרלי + מבחן Bartels' }),
        h('div', { class: 'tiny muted', style: { marginBottom: '8px' }, text: `מתאם OOS (Walk-Forward): ${conf.spectrum.oosCorrelation ?? '—'} · ${conf.spectrum.proven ? '✅ מובהק סטטיסטית' : '⚠️ לא מובהק על נכס זה'}` }),
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', { text: 'מחזור (נרות)' }), h('th', { text: 'מובהקות Bartels' }), h('th', { text: 'p-val' }), h('th', { text: 'חזרות' }))),
          h('tbody', {}, ...(conf.spectrum.cycles || []).map((c) => h('tr', {},
            h('td', { class: 'mono', style: { fontWeight: '700' }, text: `${c.period} bars` }),
            h('td', { class: 'mono' }, tag(`${c.significancePct}%`, c.significancePct >= 75 ? 'live' : 'dry')),
            h('td', { class: 'mono tiny', text: String(c.bartelsP) }),
            h('td', { class: 'mono tiny', text: `${c.numCycles}×` }),
          ))),
        ),
        conf.spectrum.nextTurns?.length
          ? h('div', { style: { marginTop: '8px' } },
              h('div', { class: 'tiny muted', style: { marginBottom: '4px' }, text: 'נקודות מפנה ספקטרליות קרובות:' }),
              h('div', { class: 'row wrap', style: { gap: '5px' } },
                ...conf.spectrum.nextTurns.slice(0, 4).map((t) =>
                  tag(`${t.date} · ${t.type === 'high' ? 'שיא' : 'שפל'} (+${t.offsetBars}b)`, t.type === 'high' ? 'paused' : 'live')
                ),
              ),
            )
          : null,
      ),

      // Master Squares (Square of 144 / 90 / 52)
      h('div', { class: 'card' },
        h('div', { class: 'row between', style: { marginBottom: '8px' } },
          h('h3', { text: `📐 Master Square · Sq ${proUi.squareSize}` }),
          h('div', { class: 'row', style: { gap: '4px' } },
            ...[144, 90, 52].map((sz) => h('button', {
              class: `btn btn-xs ${proUi.squareSize === sz ? 'btn-primary' : ''}`,
              onclick: () => { proUi.squareSize = sz; ui.rerender(); },
            }, `Sq${sz}`)),
          ),
        ),
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', { text: 'חלוקה' }), h('th', { text: 'יעד מחיר ↑' }), h('th', { text: 'זמן (נרות / תאריך)' }))),
          h('tbody', {}, ...(activeSq.priceLevels || []).filter((x) => x.major).map((lv) => {
            const td = (activeSq.timeDivisions || []).find((t) => Math.abs(t.ratio - lv.ratio) < 0.01);
            return h('tr', {},
              h('td', { class: 'tiny', text: lv.label.replace(/^Sq\d+\s*·\s*/, '') }),
              h('td', { class: 'mono', text: fmtPx(lv.upPrice) }),
              h('td', { class: 'mono tiny', text: td ? `${td.bars}b · ${td.date.slice(5)}` : 'בסיס' }),
            );
          })),
        ),
      ),
    ),

    // 5. Dedicated Autonomous Gann Pro Bot & Isolated Portfolio Book ($10,000)
    h('div', { class: 'card', style: { borderColor: 'rgba(16, 185, 129, 0.45)' } },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '10px' } },
        h('div', {},
          h('h2', { text: '🤖 בוט ותיק מסחר עצמאי · Gann Pro Bot ($10,000)' }),
          h('div', { class: 'card-sub', text: 'תיק מסחר נפרד ומבודד המנוהל 24/7 על בסיס אסטרטגיית gann_pro_confluence (7 שולחנות מוכחי Walk-Forward ללא הצצה לעתיד · סיכון 0.75% לעסקה).' }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          h('button', {
            class: 'btn btn-sm btn-primary',
            disabled: proUi.botBusy,
            onclick: async () => {
              proUi.botBusy = true;
              ui.rerender();
              try {
                bootstrapBooks(store.state);
                await tick({ reason: 'gann-pro-bot' });
                store.save();
                toast('מחזור בוט Gann Pro הופעל וסונכרן לתיק הייעודי', 'ok');
              } catch (err) {
                toast(`שגיאה בהפעלת הבוט: ${err.message}`, 'bad');
              } finally {
                proUi.botBusy = false;
                ui.rerender();
              }
            },
          }, proUi.botBusy ? '⏳ מריץ מחזור בוט…' : '▶ הרץ מחזור בוט גאן עכשיו'),
          h('button', { class: 'btn btn-sm', onclick: () => ui.go('portfolio') }, '💼 פתח תיק ב-Portfolio Hub'),
        ),
      ),
      h('div', { class: 'grid cols-4', style: { gap: '10px', marginBottom: '12px' } },
        h('div', { class: 'metric' },
          h('span', { text: 'הון תיק Gann Pro Bot' }),
          h('b', { class: 'mono green', text: money(gannBookRow?.equity ?? gannBook?.initialBalance ?? 10000) }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'רווח/הפסד מצטבר' }),
          h('b', { class: 'mono ' + ((gannBookRow?.pnl ?? 0) >= 0 ? 'green' : 'red'), text: `${money(gannBookRow?.pnl ?? 0)} (${pct(gannBookRow?.pnlPct ?? 0)})` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'פוזיציות פתוחות · עסקאות סגורות' }),
          h('b', { class: 'mono', text: `${gannBookRow?.open ?? 0} פתוחות · ${gannBookRow?.closed ?? 0} סגורות` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'שולחנות גאן Pro פעילים · Max DD' }),
          h('b', { class: 'mono', text: `${gannDesks.filter((d) => d.status === 'live').length}/${gannDesks.length} חיים · DD ${num(gannBookRow?.maxDdPct ?? 0, 1)}%` }),
        ),
      ),
      h('div', { style: { overflowX: 'auto' } },
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {},
            h('th', { text: 'שולחן בוט גאן' }), h('th', { text: 'סטטוס' }), h('th', { text: 'תשואת OOS' }), h('th', { text: 'תשואה מלאה' }), h('th', { text: 'Profit Factor' }), h('th', { text: 'Max DD' }), h('th', { text: 'פוזיציה חיה' }),
          )),
          h('tbody', {}, ...gannDesks.map((d) => h('tr', {},
            h('td', { style: { fontWeight: '600' }, text: `${d.label} (${d.symbol} · ${d.tf})` }),
            h('td', {}, tag(d.status === 'live' ? 'חי · אוטונומי' : d.status, d.status === 'live' ? 'live' : 'opt')),
            h('td', { class: 'mono green', text: `+${num(d.oosMetrics?.returnPct ?? 0, 2)}%` }),
            h('td', { class: 'mono', text: `+${num(d.metrics?.returnPct ?? 0, 2)}%` }),
            h('td', { class: 'mono', text: num(d.metrics?.profitFactor ?? 0, 2) }),
            h('td', { class: 'mono', text: `${num(d.metrics?.maxDrawdownPct ?? 0, 1)}%` }),
            h('td', { class: 'mono tiny', text: d.openTrade ? `${d.openTrade.dir > 0 ? 'LONG' : 'SHORT'} @ ${fmtPx(d.openTrade.entry)}` : 'ממתין לאות התכנסות' }),
          ))),
        ),
      ),
    ),

    // 6. Optuma Cross-Asset Gann Universe Scanner
    h('div', { class: 'card' },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '10px' } },
        h('div', {},
          h('h3', { text: '🌐 סורק יקום Gann Pro (Multi-Asset Scanner · בסגנון Optuma Enterprise)' }),
          h('div', { class: 'tiny muted', text: 'סורק את 10 נכסי הליבה בזמן אמת ומדרג לפי ציון התכנסות, סווינג, Overbalance, חלון זמן ואימות Walk-Forward.' }),
        ),
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: proUi.scannerBusy,
          onclick: () => runProUniverseScan(tf, ui),
        }, proUi.scannerBusy ? '⏳ סורק 10 נכסים…' : `🔍 סרוק את כל הנכסים (${tf})`),
      ),
      proUi.scannerRows?.length
        ? h('div', { style: { overflowX: 'auto' } },
            h('table', { class: 'tbl' },
              h('thead', {}, h('tr', {},
                h('th', { text: 'נכס' }), h('th', { text: 'מחיר' }), h('th', { text: 'ציון' }), h('th', { text: 'איתות' }), h('th', { text: 'סווינג' }), h('th', { text: 'Overbalance' }), h('th', { text: 'חלון זמן' }), h('th', { text: 'Walk-Forward' }),
              )),
              h('tbody', {}, ...proUi.scannerRows.map((r) => h('tr', {
                style: { cursor: 'pointer' },
                onclick: () => onSelectSymbol?.(r.symbol),
              },
                h('td', { class: 'mono', style: { fontWeight: '700', color: '#7dd3fc' }, text: r.symbol }),
                h('td', { class: 'mono', text: fmtPx(r.price) }),
                h('td', { class: 'mono', style: { fontWeight: '700' }, text: `${r.score}/100` }),
                h('td', {}, tag(r.signal, r.signal === 'LONG' ? 'live' : r.signal === 'SHORT' ? 'paused' : 'dry')),
                h('td', { class: 'tiny', text: r.swingTrend > 0 ? '▲ עולה' : '▼ יורד' }),
                h('td', { class: 'tiny', text: r.overbalance }),
                h('td', { class: 'mono tiny', text: r.nextTimeDate }),
                h('td', {}, tag(r.proofLabel, r.proven ? 'live' : 'dry')),
              ))),
            ),
          )
        : h('div', { class: 'tiny muted', text: 'לחץ "סרוק את כל הנכסים" לקבלת טבלת דירוג התכנסות גאן בזמן אמת.' }),
    ),

    // 7. Benchmark Matrix: Alta Capital Gann Pro vs Optuma Premium / Timing Solution / Wave59
    h('div', { class: 'card' },
      h('h3', { style: { marginBottom: '8px' }, text: '🏆 השוואה מקצועית: Alta Capital Gann Pro מול Optuma Premium, Timing Solution ו-Wave59' }),
      h('div', { style: { overflowX: 'auto' } },
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {},
            h('th', { text: 'יכולת / מודול' }), h('th', { text: 'Alta Gann Pro' }), h('th', { text: 'Optuma Enterprise' }), h('th', { text: 'Timing Solution' }), h('th', { text: 'Wave59' }),
          )),
          h('tbody', {},
            ...[
              ['Square of 9 / Sq4 / Sq144 / Sq90 / Sq52 / Hexagon / W24', '✅ מלא + אינטראקטיבי', '✅ בתשלום (GannTrader)', '⚠️ חלקי', '✅'],
              ['סווינג גאן (1/2/3-Bar + Pct + ATR) + Overbalance מחיר/זמן', '✅ אוטומטי בזמן אמת', '✅', '⚠️ ידני', '✅'],
              ['אפימריס מדויק (גיאו/הליו + נסיגות + ירח) + Planetary Lines', '✅ + אופטימייזר החזקה', '✅ (תוסף Astro)', '✅ + אופטימייזר', '✅'],
              ['Bradley Siderograph + עונתיות שמש + Price-Time Squaring', '✅ מובנה + מיני-גרף', '✅ (תוסף Astro)', '✅', '✅'],
              ['פירוק ספקטרלי + מבחן מובהקות Bartels + תחזית גל', '✅ + מתאם OOS', '⚠️ פורייה בסיסי', '✅ (מומחיות ליבה)', '⚠️ DSP'],
              ['אימות Walk-Forward סטטיסטי שקוף (מוכח / לא מוכח)', '✅ מובנה לכל נכס', '❌ אין מובנה', '✅', '❌'],
              ['בוט מסחר אוטונומי 24/7 + תיק מבודד ($10,000) על בסיס גאן', '✅ מובנה וחי', '❌ תרשימים בלבד', '❌ תרשימים בלבד', '⚠️ סקריפטים'],
              ['סינתזת AI מקומית ללא עלות (Intel Arc GPU · Ollama 24/7)', '✅ 100% GPU מקומי', '❌ אין', '❌ אין', '⚠️ רשתות ישנות'],
            ].map(([feat, a1, a2, a3, a4]) => h('tr', {},
              h('td', { style: { fontWeight: '600' }, text: feat }),
              h('td', { class: 'green', style: { fontWeight: '600' }, text: a1 }),
              h('td', { class: 'tiny muted', text: a2 }),
              h('td', { class: 'tiny muted', text: a3 }),
              h('td', { class: 'tiny muted', text: a4 }),
            )),
          ),
        ),
      ),
    ),
  );
}
