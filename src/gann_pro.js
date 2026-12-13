// Gann Pro Engine — Institutional Optuma-Grade+ W.D. Gann Analytics, Astronomical Ephemeris,
// Spectral Cycle Decomposition (Bartels Test), Multi-Factor Confluence & Walk-Forward Validation.
//
// Pure math module (zero DOM, zero network, zero look-ahead) — runs identically in
// Browser, Node Base Server, and Cloudflare Workers.

import { autoScaleForPrice, gannSq9Price } from './gann.js';
import { rangeEighths } from './gann_square9.js';

const DAY_MS = 86_400_000;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const norm360 = (deg) => {
  const v = deg % 360;
  return v < 0 ? v + 360 : v;
};

const angleDiff = (a, b) => {
  let d = Math.abs(norm360(a) - norm360(b));
  if (d > 180) d = 360 - d;
  return d;
};

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function avgBarMs(candles) {
  if (!candles || candles.length < 2) return DAY_MS;
  const n = Math.min(60, candles.length - 1);
  let sum = 0;
  for (let i = candles.length - n; i < candles.length; i++) {
    sum += Math.max(60_000, (candles[i].t || 0) - (candles[i - 1].t || 0));
  }
  return sum / n;
}

function calcAtr(candles, period = 14) {
  const out = new Array(candles.length).fill(0);
  if (!candles.length) return out;
  let acc = 0;
  for (let i = 0; i < candles.length; i++) {
    const tr = i === 0
      ? candles[0].h - candles[0].l
      : Math.max(
          candles[i].h - candles[i].l,
          Math.abs(candles[i].h - candles[i - 1].c),
          Math.abs(candles[i].l - candles[i - 1].c),
        );
    acc = i < period ? acc + tr / period : (acc * (period - 1) + tr) / period;
    out[i] = i >= period - 1 ? acc : tr;
  }
  return out;
}

// ============================================================================
// 1. AUTHENTIC GANN SWING CHART ENGINE (1 / 2 / 3-Bar + Pct + ATR modes)
//    Follows W.D. Gann / Krausz / Optuma rules: inside bars ignored,
//    N consecutive higher highs (or lower lows) flip the mechanical swing.
// ============================================================================

export function gannSwings(candles, { mode = 'bars', bars = 3, pct = 3.0, atrMult = 2.0 } = {}) {
  if (!Array.isArray(candles) || candles.length < 5) {
    return {
      mode, bars, swings: [], currentTrend: 0,
      lastSwingHigh: null, lastSwingLow: null, activeLeg: null,
      medianUpPrice: 0, medianDownPrice: 0, medianUpBars: 0, medianDownBars: 0,
      maxPriorCorrPrice: 0, maxPriorCorrBars: 0,
    };
  }

  const n = candles.length;
  const reqBars = Math.max(1, Math.min(5, Math.round(bars || 3)));
  const atrArr = mode === 'atr' ? calcAtr(candles, 14) : null;

  const points = [];
  let dir = candles[1].c >= candles[0].c ? 1 : -1;
  let extIdx = 0;
  let extPrice = dir === 1 ? candles[0].h : candles[0].l;
  points.push({
    idx: 0,
    t: candles[0].t,
    price: dir === 1 ? candles[0].l : candles[0].h,
    type: dir === 1 ? 'low' : 'high',
  });

  let consecUp = 0;
  let consecDn = 0;
  let prevH = candles[0].h;
  let prevL = candles[0].l;

  for (let i = 1; i < n; i++) {
    const c = candles[i];
    if (mode === 'bars') {
      const isInside = c.h <= prevH && c.l >= prevL;
      if (isInside) continue; // Authentic Gann rule: inside bars never alter swing count

      const higherHigh = c.h > prevH;
      const lowerLow = c.l < prevL;
      const isOutside = higherHigh && lowerLow;

      if (isOutside) {
        // Outside bar: extend active direction first, then count reversal if close flips
        if (dir === 1) {
          if (c.h > extPrice) { extPrice = c.h; extIdx = i; }
          consecDn = c.c < c.o ? consecDn + 1 : 0;
          consecUp = 0;
        } else {
          if (c.l < extPrice) { extPrice = c.l; extIdx = i; }
          consecUp = c.c > c.o ? consecUp + 1 : 0;
          consecDn = 0;
        }
      } else if (higherHigh) {
        consecUp += 1;
        consecDn = 0;
      } else if (lowerLow) {
        consecDn += 1;
        consecUp = 0;
      }

      prevH = c.h;
      prevL = c.l;

      if (dir === 1) {
        if (c.h >= extPrice) {
          extPrice = c.h;
          extIdx = i;
        }
        if (consecDn >= reqBars && c.l < extPrice) {
          points.push({ idx: extIdx, t: candles[extIdx].t, price: extPrice, type: 'high' });
          dir = -1;
          extIdx = i;
          extPrice = c.l;
          consecDn = 0;
        }
      } else {
        if (c.l <= extPrice) {
          extPrice = c.l;
          extIdx = i;
        }
        if (consecUp >= reqBars && c.h > extPrice) {
          points.push({ idx: extIdx, t: candles[extIdx].t, price: extPrice, type: 'low' });
          dir = 1;
          extIdx = i;
          extPrice = c.h;
          consecUp = 0;
        }
      }
    } else {
      // Percentage or ATR reversal swing mode (Optuma Pct / ATR Swing)
      const threshold = mode === 'atr'
        ? Math.max(1e-9, (atrArr[i] || 0) * (Number(atrMult) || 2.0))
        : extPrice * ((Number(pct) || 3.0) / 100);
      if (dir === 1) {
        if (c.h >= extPrice) { extPrice = c.h; extIdx = i; }
        else if (extPrice - c.l >= threshold) {
          points.push({ idx: extIdx, t: candles[extIdx].t, price: extPrice, type: 'high' });
          dir = -1;
          extIdx = i;
          extPrice = c.l;
        }
      } else {
        if (c.l <= extPrice) { extPrice = c.l; extIdx = i; }
        else if (c.h - extPrice >= threshold) {
          points.push({ idx: extIdx, t: candles[extIdx].t, price: extPrice, type: 'low' });
          dir = 1;
          extIdx = i;
          extPrice = c.h;
        }
      }
    }
  }

  // Append active forming swing extreme
  if (points[points.length - 1]?.idx !== extIdx) {
    points.push({
      idx: extIdx,
      t: candles[extIdx].t,
      price: extPrice,
      type: dir === 1 ? 'high' : 'low',
      forming: true,
    });
  }

  const barMs = avgBarMs(candles);
  const legs = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const legDir = b.price >= a.price ? 1 : -1;
    const priceDiff = Math.abs(b.price - a.price);
    const pctDiff = a.price > 0 ? +((priceDiff / a.price) * 100).toFixed(2) : 0;
    const durationBars = Math.max(1, b.idx - a.idx);
    const durationDays = +(((b.t - a.t) || (durationBars * barMs)) / DAY_MS).toFixed(1);
    legs.push({
      dir: legDir,
      startIdx: a.idx,
      endIdx: b.idx,
      startTs: a.t,
      endTs: b.t,
      startPrice: a.price,
      endPrice: b.price,
      priceDiff: +priceDiff.toFixed(6),
      pctDiff,
      durationBars,
      durationDays,
      velocity: +(priceDiff / durationBars).toFixed(6),
      forming: !!b.forming,
    });
  }

  const confirmedLegs = legs.filter((l) => !l.forming);
  const upLegs = confirmedLegs.filter((l) => l.dir === 1);
  const dnLegs = confirmedLegs.filter((l) => l.dir === -1);

  const lastHigh = [...points].reverse().find((p) => p.type === 'high') || null;
  const lastLow = [...points].reverse().find((p) => p.type === 'low') || null;
  const activeLeg = legs[legs.length - 1] || null;

  // Determine prior counter-trend corrections relative to main trend (last 6 confirmed legs)
  const mainTrend = dir;
  const priorCorrections = confirmedLegs
    .slice(-10)
    .filter((l) => l.dir !== mainTrend);
  const maxPriorCorrPrice = priorCorrections.reduce((m, l) => Math.max(m, l.priceDiff), 0);
  const maxPriorCorrBars = priorCorrections.reduce((m, l) => Math.max(m, l.durationBars), 0);

  return {
    mode,
    bars: reqBars,
    points,
    swings: legs,
    currentTrend: dir,
    lastSwingHigh: lastHigh,
    lastSwingLow: lastLow,
    activeLeg,
    medianUpPrice: +median(upLegs.map((l) => l.priceDiff)).toFixed(6),
    medianDownPrice: +median(dnLegs.map((l) => l.priceDiff)).toFixed(6),
    medianUpBars: +median(upLegs.map((l) => l.durationBars)).toFixed(1),
    medianDownBars: +median(dnLegs.map((l) => l.durationBars)).toFixed(1),
    maxPriorCorrPrice: +maxPriorCorrPrice.toFixed(6),
    maxPriorCorrBars,
  };
}

// ============================================================================
// 2. OVERBALANCE OF TIME & PRICE DETECTOR (W.D. Gann Trend-Change Rule)
// ============================================================================

export function overbalance(swingsResult) {
  const legs = swingsResult?.swings || [];
  if (legs.length < 4) {
    return {
      priceOverbalance: false,
      timeOverbalance: false,
      dualOverbalance: false,
      direction: 0,
      events: [],
      summary: 'אין מספיק גלי סווינג לאבחון Overbalance',
    };
  }

  const events = [];
  for (let i = 3; i < legs.length; i++) {
    const leg = legs[i];
    // Compare this leg against the previous 3–5 legs of the SAME direction
    const prevSame = legs.slice(Math.max(0, i - 8), i).filter((l) => l.dir === leg.dir);
    if (prevSame.length < 2) continue;
    const prevMaxPrice = prevSame.reduce((m, l) => Math.max(m, l.priceDiff), 0);
    const prevMaxBars = prevSame.reduce((m, l) => Math.max(m, l.durationBars), 0);
    const prevMedPrice = median(prevSame.map((l) => l.priceDiff));
    const prevMedBars = median(prevSame.map((l) => l.durationBars));

    const pOver = prevMaxPrice > 0 && leg.priceDiff > prevMaxPrice * 1.02;
    const tOver = prevMaxBars > 0 && leg.durationBars > prevMaxBars;
    if (pOver || tOver) {
      events.push({
        idx: leg.endIdx,
        t: leg.endTs,
        dir: leg.dir, // 1 = bullish thrust overbalanced prior rallies, -1 = bearish drop overbalanced prior pullbacks
        priceOverbalance: pOver,
        timeOverbalance: tOver,
        dualOverbalance: pOver && tOver,
        legPrice: leg.priceDiff,
        priorMaxPrice: +prevMaxPrice.toFixed(6),
        priceRatio: prevMedPrice > 0 ? +(leg.priceDiff / prevMedPrice).toFixed(2) : 1,
        legBars: leg.durationBars,
        priorMaxBars: prevMaxBars,
        timeRatio: prevMedBars > 0 ? +(leg.durationBars / prevMedBars).toFixed(2) : 1,
        forming: !!leg.forming,
      });
    }
  }

  const latest = events[events.length - 1] || null;
  const active = latest && latest.idx >= legs[legs.length - 1].startIdx;
  const priceOverbalance = !!(active && latest.priceOverbalance);
  const timeOverbalance = !!(active && latest.timeOverbalance);
  const dualOverbalance = !!(active && latest.dualOverbalance);

  let summary = 'איזון מגמה נשמר — אין שבירת Overbalance פעילה';
  if (dualOverbalance) {
    summary = latest.dir < 0
      ? `⚠️ Overbalance כפול (מחיר + זמן) בירידה (${latest.legBars} נרות vs מקס׳ קודם ${latest.priorMaxBars}) — אות שינוי מגמה דובי!`
      : `🚀 Overbalance כפול (מחיר + זמן) בעלייה (${latest.legBars} נרות vs מקס׳ קודם ${latest.priorMaxBars}) — אות היפוך שורי!`;
  } else if (priceOverbalance) {
    summary = `⚡ Overbalance מחיר (${latest.dir > 0 ? 'עלייה' : 'ירידה'} ×${latest.priceRatio} מהחציון)`;
  } else if (timeOverbalance) {
    summary = `⏳ Overbalance זמן (${latest.legBars} נרות > שיא קודם ${latest.priorMaxBars})`;
  }

  return {
    priceOverbalance,
    timeOverbalance,
    dualOverbalance,
    direction: active ? latest.dir : 0,
    latestEvent: latest,
    events: events.slice(-12),
    summary,
  };
}

// ============================================================================
// 3. HIGH-PRECISION ASTRONOMICAL EPHEMERIS (Keplerian Elliptic + Helio/Geo)
//    Sun, Moon, Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune, Pluto
//    + Retrograde Detection, Lunar Phases, Declination & Major Aspects
// ============================================================================

const ORBITAL_ELEMENTS = [
  // Mean orbital elements at J2000.0 (degrees, AU): N=asc node, i=incl, w=arg perihelion, a=semi-major, e=ecc, M0, dM/day
  { id: 'mercury', glyph: '☿', name: 'מרקורי', color: '#38bdf8', N: 48.3313, dN: 3.24587e-5, inc: 7.0047, w: 29.1241, dw: 1.01444e-5, a: 0.387098, e: 0.205635, M0: 168.6562, dM: 4.0923344368 },
  { id: 'venus',   glyph: '♀', name: 'נוגה',   color: '#f472b6', N: 76.6799, dN: 2.46590e-5, inc: 3.3946, w: 54.8910, dw: 1.38374e-5, a: 0.723330, e: 0.006773, M0: 48.0052,  dM: 1.6021302244 },
  { id: 'mars',    glyph: '♂', name: 'מאדים',  color: '#ef4444', N: 49.5574, dN: 2.11081e-5, inc: 1.8497, w: 286.5016, dw: 2.92961e-5, a: 1.523688, e: 0.093405, M0: 18.6021,  dM: 0.5240207766 },
  { id: 'jupiter', glyph: '♃', name: 'צדק',    color: '#a78bfa', N: 100.4542, dN: 2.76854e-5, inc: 1.3030, w: 273.8777, dw: 1.64505e-5, a: 5.20256,  e: 0.048498, M0: 19.8950,  dM: 0.0830853001 },
  { id: 'saturn',  glyph: '♄', name: 'שבתאי',  color: '#94a3b8', N: 113.6634, dN: 2.38980e-5, inc: 2.4886, w: 339.3939, dw: 2.97661e-5, a: 9.55475,  e: 0.055546, M0: 316.9670, dM: 0.0334442282 },
  { id: 'uranus',  glyph: '♅', name: 'אורנוס', color: '#22d3ee', N: 74.0005, dN: 1.3978e-5,  inc: 0.7733, w: 96.6612,  dw: 3.0565e-5,  a: 19.18171, e: 0.047318, M0: 142.5905, dM: 0.011725806 },
  { id: 'neptune', glyph: '♆', name: 'נפטון',  color: '#60a5fa', N: 131.7806, dN: 3.0173e-5, inc: 1.7700, w: 272.8461, dw: -6.027e-6,  a: 30.05826, e: 0.008606, M0: 260.2471, dM: 0.005995147 },
  { id: 'pluto',   glyph: '♇', name: 'פלוטו',  color: '#c084fc', N: 110.3035, dN: 0,          inc: 17.1417, w: 113.7633, dw: 0,         a: 39.48168, e: 0.248808, M0: 14.8620,  dM: 0.003964 },
];

function solveKepler(Mdeg, e) {
  const M = norm360(Mdeg) * DEG2RAD;
  let E = M + e * Math.sin(M) * (1 + e * Math.cos(M));
  for (let k = 0; k < 4; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-7) break;
  }
  return E;
}

function sunPosition(d) {
  // d = days since J2000.0 (2000-01-01 00:00 UTC = JD 2451543.5 -> offset +1.5 from noon)
  const w = 282.9404 + 4.70935e-5 * d;
  const e = 0.016709 - 1.151e-9 * d;
  const M = norm360(356.0470 + 0.9856002585 * d);
  const E = solveKepler(M, e);
  const xv = Math.cos(E) - e;
  const yv = Math.sqrt(1 - e * e) * Math.sin(E);
  const v = Math.atan2(yv, xv) * RAD2DEG;
  const r = Math.sqrt(xv * xv + yv * yv);
  const lon = norm360(v + w);
  const xs = r * Math.cos(lon * DEG2RAD);
  const ys = r * Math.sin(lon * DEG2RAD);
  return { lon, r, xs, ys };
}

function moonPosition(d, sunLon) {
  // Accurate to ~0.3° (major inequalities: evection, variation, annual equation)
  const N = norm360(125.1228 - 0.0529538083 * d);
  const w = norm360(318.0634 + 0.1643573223 * d);
  const M = norm360(115.3654 + 13.0649929509 * d);
  const Ms = norm360(356.0470 + 0.9856002585 * d);
  const e = 0.054900;
  const E = solveKepler(M, e);
  const xv = Math.cos(E) - e;
  const yv = Math.sqrt(1 - e * e) * Math.sin(E);
  const v = Math.atan2(yv, xv) * RAD2DEG;
  const L0 = norm360(N + w + v);
  const D = norm360(L0 - sunLon);
  // Principal perturbations
  const evection = -1.274 * Math.sin((M - 2 * D) * DEG2RAD);
  const variation = +0.658 * Math.sin(2 * D * DEG2RAD);
  const annual = -0.186 * Math.sin(Ms * DEG2RAD);
  const lon = norm360(L0 + evection + variation + annual);
  const phaseAngle = norm360(lon - sunLon);
  return { lon, phaseAngle };
}

function planetCoords(el, d, sun) {
  const N = (el.N + el.dN * d) * DEG2RAD;
  const inc = el.inc * DEG2RAD;
  const w = (el.w + el.dw * d) * DEG2RAD;
  const M = norm360(el.M0 + el.dM * d);
  const E = solveKepler(M, el.e);
  const xv = el.a * (Math.cos(E) - el.e);
  const yv = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  const v = Math.atan2(yv, xv);
  const r = Math.sqrt(xv * xv + yv * yv);

  const cosN = Math.cos(N); const sinN = Math.sin(N);
  const cosVW = Math.cos(v + w); const sinVW = Math.sin(v + w);
  const cosI = Math.cos(inc); const sinI = Math.sin(inc);

  const xh = r * (cosN * cosVW - sinN * sinVW * cosI);
  const yh = r * (sinN * cosVW + cosN * sinVW * cosI);
  const zh = r * (sinVW * sinI);

  const helioLon = norm360(Math.atan2(yh, xh) * RAD2DEG);
  const xg = xh + sun.xs;
  const yg = yh + sun.ys;
  const geoLon = norm360(Math.atan2(yg, xg) * RAD2DEG);
  const lat = Math.atan2(zh, Math.sqrt(xg * xg + yg * yg)) * RAD2DEG;
  return { geoLon, helioLon, lat };
}

function rawPlanetLongitudes(ts, heliocentric = false) {
  const j2000 = Date.UTC(2000, 0, 1, 0, 0, 0) - 1.5 * DAY_MS; // 1999-12-31 00:00 UTC (Schlyter epoch)
  const d = (ts - j2000) / DAY_MS;
  const sun = sunPosition(d);
  const moon = moonPosition(d, sun.lon);
  const obl = (23.4393 - 3.563e-7 * d) * DEG2RAD;

  const declOf = (lonDeg, latDeg = 0) => {
    const l = lonDeg * DEG2RAD;
    const b = latDeg * DEG2RAD;
    const sinDec = Math.sin(b) * Math.cos(obl) + Math.cos(b) * Math.sin(obl) * Math.sin(l);
    return +(Math.asin(Math.max(-1, Math.min(1, sinDec))) * RAD2DEG).toFixed(2);
  };

  const list = [
    {
      id: 'sun', glyph: '☉', name: 'שמש', color: '#facc15',
      lon: +(heliocentric ? norm360(sun.lon + 180) : sun.lon).toFixed(2),
      geoLon: +sun.lon.toFixed(2),
      helioLon: +norm360(sun.lon + 180).toFixed(2),
      decl: declOf(sun.lon),
    },
    {
      id: 'moon', glyph: '☽', name: 'ירח', color: '#e2e8f0',
      lon: +moon.lon.toFixed(2),
      geoLon: +moon.lon.toFixed(2),
      helioLon: +moon.lon.toFixed(2),
      decl: declOf(moon.lon),
      phaseAngle: +moon.phaseAngle.toFixed(1),
    },
  ];

  for (const el of ORBITAL_ELEMENTS) {
    const c = planetCoords(el, d, sun);
    const lon = heliocentric ? c.helioLon : c.geoLon;
    list.push({
      id: el.id,
      glyph: el.glyph,
      name: el.name,
      color: el.color,
      lon: +lon.toFixed(2),
      geoLon: +c.geoLon.toFixed(2),
      helioLon: +c.helioLon.toFixed(2),
      decl: declOf(c.geoLon, c.lat),
    });
  }
  return { list, moonPhaseAngle: moon.phaseAngle };
}

export function computeHighPrecisionEphemeris(ts = Date.now(), { heliocentric = false } = {}) {
  const now = rawPlanetLongitudes(ts, heliocentric);
  const next = rawPlanetLongitudes(ts + DAY_MS, heliocentric);

  const planets = now.list.map((p, idx) => {
    let speed = next.list[idx].lon - p.lon;
    if (speed > 180) speed -= 360;
    if (speed < -180) speed += 360;
    return {
      ...p,
      speedDegDay: +speed.toFixed(3),
      retrograde: speed < 0,
      outOfBounds: Math.abs(p.decl) > 23.44,
    };
  });

  const aspectDefs = [
    { angle: 0, label: 'צמידות (0°)', hard: true, weight: 1.0, orb: 5 },
    { angle: 60, label: 'סקסטייל (60°)', hard: false, weight: 0.6, orb: 4 },
    { angle: 90, label: 'ריבוע (90°)', hard: true, weight: 1.0, orb: 5 },
    { angle: 120, label: 'משולש (120°)', hard: false, weight: 0.85, orb: 5 },
    { angle: 180, label: 'מולות (180°)', hard: true, weight: 1.0, orb: 5 },
  ];

  const aspects = [];
  for (let i = 0; i < planets.length; i++) {
    for (let j = i + 1; j < planets.length; j++) {
      // Skip fast Moon aspects unless tight orb <= 2.5°
      const isMoon = planets[i].id === 'moon' || planets[j].id === 'moon';
      const sep = angleDiff(planets[i].lon, planets[j].lon);
      for (const ad of aspectDefs) {
        const maxOrb = isMoon ? 2.5 : ad.orb;
        const orb = Math.abs(sep - ad.angle);
        if (orb <= maxOrb) {
          aspects.push({
            p1: planets[i].id,
            p2: planets[j].id,
            glyphs: `${planets[i].glyph}${planets[j].glyph}`,
            names: `${planets[i].name} – ${planets[j].name}`,
            aspect: ad.label,
            angle: ad.angle,
            hard: ad.hard,
            orb: +orb.toFixed(2),
          });
        }
      }
    }
  }
  aspects.sort((a, b) => a.orb - b.orb);

  const pa = now.moonPhaseAngle;
  const moonPhase = pa < 15 || pa > 345 ? 'מולד ירח (New Moon)'
    : Math.abs(pa - 90) < 15 ? 'רבע ראשון'
    : Math.abs(pa - 180) < 15 ? 'ירח מלא (Full Moon)'
    : Math.abs(pa - 270) < 15 ? 'רבע אחרון'
    : pa < 180 ? 'מתמלא (Waxing)' : 'מתמעט (Waning)';

  return {
    ts,
    heliocentric,
    planets,
    aspects: aspects.slice(0, 18),
    moonPhase,
    moonPhaseAngle: +pa.toFixed(1),
    retrogrades: planets.filter((p) => p.retrograde).map((p) => `${p.glyph} ${p.name}`),
  };
}

// ============================================================================
// 4. OPTUMA GANN PLANETARY PRICE LINES (GPL) + HISTORICAL HOLD OPTIMIZER
// ============================================================================

export function planetaryLines(
  candles,
  {
    planets = ['sun', 'venus', 'mars', 'jupiter', 'saturn'],
    harmonics = [0, 180],
    priceUnit = null,
    helio = false,
    futureBars = 30,
  } = {},
) {
  if (!Array.isArray(candles) || candles.length < 10) {
    return { priceUnit: 1, helio, lines: [], planetScores: [], currentLevels: [] };
  }

  const last = candles[candles.length - 1];
  const minP = candles.reduce((m, c) => Math.min(m, c.l), Infinity);
  const maxP = candles.reduce((m, c) => Math.max(m, c.h), -Infinity);
  // Calibrate Optuma Price Unit so 360° ≈ sensible harmonic stride around asset price
  const autoUnit = () => {
    const base = autoScaleForPrice(last.c);
    // Keep 360 * unit roughly 10%–45% of price so planetary lines stay meaningful on chart
    let u = base;
    while (360 * u > last.c * 0.55 && u > 1e-6) u /= 2;
    while (360 * u < last.c * 0.08) u *= 2;
    return +u.toPrecision(4);
  };
  const unit = Number(priceUnit) > 0 ? Number(priceUnit) : autoUnit();
  const stride = 360 * unit;
  const barMs = avgBarMs(candles);

  // Sample timestamps (keep chart plotting snappy: every bar if <=160, else stride 2)
  const slice = candles.slice(-160);
  const sampleTs = [];
  for (let i = 0; i < slice.length; i++) sampleTs.push({ idx: candles.length - slice.length + i, t: slice[i].t, c: slice[i] });
  for (let f = 1; f <= futureBars; f++) {
    sampleTs.push({ idx: candles.length - 1 + f, t: last.t + f * barMs, c: null });
  }

  const ephemSeries = sampleTs.map((s) => rawPlanetLongitudes(s.t, helio).list);
  const planetMeta = Object.fromEntries(ephemSeries[0].map((p) => [p.id, p]));

  const lines = [];
  const planetScores = [];
  const currentLevels = [];

  for (const pid of planets) {
    const meta = planetMeta[pid];
    if (!meta) continue;
    const pIdx = ephemSeries[0].findIndex((p) => p.id === pid);
    if (pIdx < 0) continue;

    let touches = 0;
    let holds = 0;
    const curLon = ephemSeries[slice.length - 1][pIdx].lon;

    // Pick harmonic octaves k covering [minP * 0.92, maxP * 1.08]
    const kMin = Math.max(0, Math.floor((minP * 0.92) / stride));
    const kMax = Math.ceil((maxP * 1.08) / stride);

    for (const hDeg of harmonics) {
      for (let k = kMin; k <= kMax; k++) {
        const pts = [];
        let prevVal = null;
        for (let sIdx = 0; sIdx < sampleTs.length; sIdx++) {
          const lon = norm360(ephemSeries[sIdx][pIdx].lon + hDeg);
          const price = (lon + 360 * k) * unit;
          // Break wrap-around jump cleanly
          const wrapBreak = prevVal != null && Math.abs(price - prevVal) > stride * 0.5;
          pts.push({ idx: sampleTs[sIdx].idx, t: sampleTs[sIdx].t, price: +price.toFixed(4), wrapBreak });
          prevVal = price;

          // Score historical touches (bar range touches line ±0.4%, next 3 bars hold)
          const bar = sampleTs[sIdx].c;
          if (bar && sIdx + 3 < slice.length) {
            const tol = price * 0.0045;
            const touched = bar.l - tol <= price && bar.h + tol >= price;
            if (touched) {
              touches += 1;
              const wasAbove = bar.o >= price;
              const futClose = slice[sIdx + 3].c;
              const held = wasAbove ? futClose >= price * 0.996 : futClose <= price * 1.004;
              if (held) holds += 1;
            }
          }
        }
        const curPrice = +(norm360(curLon + hDeg) + 360 * k) * unit;
        if (curPrice >= minP * 0.88 && curPrice <= maxP * 1.12) {
          lines.push({
            id: `${pid}_${hDeg}_${k}`,
            planet: pid,
            glyph: meta.glyph,
            name: meta.name,
            color: meta.color,
            harmonic: hDeg,
            octave: k,
            currentPrice: +curPrice.toFixed(4),
            points: pts,
          });
          currentLevels.push({
            planet: pid,
            label: `${meta.glyph} ${meta.name}${hDeg ? ` +${hDeg}°` : ''}`,
            price: +curPrice.toFixed(4),
            distPct: +(((curPrice - last.c) / last.c) * 100).toFixed(2),
            color: meta.color,
          });
        }
      }
    }

    const holdRatePct = touches > 0 ? +((holds / touches) * 100).toFixed(1) : null;
    planetScores.push({
      planet: pid,
      glyph: meta.glyph,
      name: meta.name,
      color: meta.color,
      currentLon: curLon,
      touches,
      holds,
      holdRatePct,
      proven: touches >= 6 && (holdRatePct || 0) >= 56,
    });
  }

  planetScores.sort((a, b) => (b.holdRatePct || 0) - (a.holdRatePct || 0));
  currentLevels.sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct));

  return {
    priceUnit: unit,
    stride: +stride.toFixed(4),
    helio,
    lines: lines.slice(0, 24),
    planetScores,
    currentLevels: currentLevels.slice(0, 16),
  };
}

// ============================================================================
// 5. BRADLEY SIDEROGRAPH / ASTRO MASS PRESSURE INDEX
// ============================================================================

export function siderograph(fromTs = Date.now(), days = 120, { stepDays = 2 } = {}) {
  const step = Math.max(1, Math.round(stepDays));
  const series = [];

  // Bradley planet pair weights (outer pairs weighted higher for macro turns)
  const slowSet = new Set(['jupiter', 'saturn', 'uranus', 'neptune', 'pluto']);
  const aspects = [
    { angle: 0, sign: 0.4, orb: 12 },    // Conjunction (neutral/slightly positive)
    { angle: 60, sign: +1.0, orb: 10 },  // Sextile (bullish pressure)
    { angle: 90, sign: -1.2, orb: 12 },  // Square (bearish/tension)
    { angle: 120, sign: +1.3, orb: 12 }, // Trine (harmonious)
    { angle: 180, sign: -1.3, orb: 12 }, // Opposition (tension/turn)
  ];

  for (let d = 0; d <= days; d += step) {
    const t = fromTs + d * DAY_MS;
    const { list } = rawPlanetLongitudes(t, false);
    // Exclude Moon (too fast for macro Bradley curve)
    const p = list.filter((x) => x.id !== 'moon');
    let longTerm = 0;
    let midTerm = 0;
    let declTerm = 0;

    for (let i = 0; i < p.length; i++) {
      if (p[i].id === 'venus' || p[i].id === 'mars') {
        declTerm += (p[i].id === 'venus' ? 1 : -1) * (p[i].decl / 23.44);
      }
      for (let j = i + 1; j < p.length; j++) {
        const sep = angleDiff(p[i].lon, p[j].lon);
        const isLong = slowSet.has(p[i].id) && slowSet.has(p[j].id);
        for (const asp of aspects) {
          const orb = Math.abs(sep - asp.angle);
          if (orb < asp.orb) {
            const strength = 1 - orb / asp.orb;
            const val = asp.sign * strength * (isLong ? 3.5 : 1.0);
            if (isLong) longTerm += val; else midTerm += val;
          }
        }
      }
    }
    const potential = +(longTerm + midTerm + declTerm * 2.2).toFixed(2);
    series.push({ t, date: new Date(t).toISOString().slice(0, 10), potential, longTerm: +longTerm.toFixed(2), midTerm: +midTerm.toFixed(2) });
  }

  // Extract Bradley Siderograph Turning Points (local peaks & troughs — polarity agnostic per Bradley!)
  const turns = [];
  for (let i = 2; i < series.length - 2; i++) {
    const v = series[i].potential;
    const isPeak = v > series[i - 1].potential && v >= series[i - 2].potential && v > series[i + 1].potential && v >= series[i + 2].potential;
    const isTrough = v < series[i - 1].potential && v <= series[i - 2].potential && v < series[i + 1].potential && v <= series[i + 2].potential;
    if (isPeak || isTrough) {
      const prominence = Math.abs(v - (series[i - 2].potential + series[i + 2].potential) / 2);
      if (prominence >= 0.45) {
        turns.push({
          t: series[i].t,
          date: series[i].date,
          type: isPeak ? 'peak' : 'trough',
          potential: v,
          prominence: +prominence.toFixed(2),
          label: isPeak ? 'שיא לחץ סידרוגרף' : 'שפל לחץ סידרוגרף',
        });
      }
    }
  }

  return { series, turns };
}

// ============================================================================
// 6. SEASONAL / CARDINAL SOLAR DATES & LUNAR PHASES (Exact Sun Longitude)
// ============================================================================

const SEASONAL_MARKS = [
  { deg: 0,   label: 'שוויון האביב (0° Aries)',    cardinal: true },
  { deg: 45,  label: 'Cross-Quarter מאי (45°)',    cardinal: false },
  { deg: 90,  label: 'היפוך הקיץ (90° Cancer)',    cardinal: true },
  { deg: 135, label: 'Cross-Quarter אוגוסט (135°)', cardinal: false },
  { deg: 180, label: 'שוויון הסתיו (180° Libra)',   cardinal: true },
  { deg: 225, label: 'Cross-Quarter נובמבר (225°)', cardinal: false },
  { deg: 270, label: 'היפוך החורף (270° Cap)',      cardinal: true },
  { deg: 315, label: 'Cross-Quarter פברואר (315°)', cardinal: false },
];

export function seasonalWindows(fromTs, toTs) {
  const out = [];
  const start = Math.min(fromTs, toTs);
  const end = Math.max(fromTs, toTs);
  const j2000 = Date.UTC(2000, 0, 1, 0, 0, 0) - 1.5 * DAY_MS;

  let prevSun = sunPosition((start - j2000) / DAY_MS).lon;
  let prevPhase = moonPosition((start - j2000) / DAY_MS, prevSun).phaseAngle;

  for (let t = start + DAY_MS; t <= end; t += DAY_MS) {
    const d = (t - j2000) / DAY_MS;
    const sunLon = sunPosition(d).lon;
    const phase = moonPosition(d, sunLon).phaseAngle;

    for (const mark of SEASONAL_MARKS) {
      // Detect exact crossing of mark.deg between prevSun and sunLon
      const crossed = mark.deg === 0
        ? (prevSun > 350 && sunLon < 10)
        : (prevSun < mark.deg && sunLon >= mark.deg);
      if (crossed) {
        out.push({
          t,
          date: new Date(t).toISOString().slice(0, 10),
          kind: 'seasonal',
          degree: mark.deg,
          cardinal: mark.cardinal,
          label: mark.label,
          weight: mark.cardinal ? 3 : 2,
        });
      }
    }

    // New Moon (phase crosses 0°) & Full Moon (phase crosses 180°)
    if (prevPhase > 340 && phase < 25) {
      out.push({ t, date: new Date(t).toISOString().slice(0, 10), kind: 'lunar', degree: 0, cardinal: false, label: '🌑 מולד ירח (New Moon)', weight: 1 });
    } else if (prevPhase < 180 && phase >= 180) {
      out.push({ t, date: new Date(t).toISOString().slice(0, 10), kind: 'lunar', degree: 180, cardinal: false, label: '🌕 ירח מלא (Full Moon)', weight: 1 });
    }

    prevSun = sunLon;
    prevPhase = phase;
  }

  return out;
}

// ============================================================================
// 7. PRICE-TIME SQUARING DETECTOR (Squaring Range, High, Low & Sq9 Roots)
// ============================================================================

export function priceTimeSquare(candles, swingsResult, { priceUnit = null } = {}) {
  if (!Array.isArray(candles) || candles.length < 10) return { priceUnit: 1, squares: [], activeToday: false };

  const last = candles[candles.length - 1];
  const barMs = avgBarMs(candles);
  const unit = Number(priceUnit) > 0 ? Number(priceUnit) : autoScaleForPrice(last.c);
  const points = (swingsResult?.points || []).slice(-6);
  const squares = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const barsElapsed = (candles.length - 1) - p.idx;

    // A) Squaring the High or Low via sqrt (Sq9 cycle in bars: round(sqrt(price)) and multiples)
    const sqrtBars = Math.max(7, Math.round(Math.sqrt(Math.max(1, p.price / unit))));
    const sqMultiples = [
      { mult: 0.5, label: 'חצי ריבוע (0.5×√P)' },
      { mult: 1.0, label: 'ריבוע מחיר מלא (1×√P)' },
      { mult: 1.5, label: 'ריבוע 1.5×√P' },
      { mult: 2.0, label: 'ריבוע כפול (2×√P)' },
    ];
    for (const sm of sqMultiples) {
      const targetBars = Math.round(sqrtBars * sm.mult);
      if (targetBars < 5 || targetBars > 400) continue;
      const deltaBars = targetBars - barsElapsed;
      if (deltaBars >= -10 && deltaBars <= 60) {
        const targetTs = last.t + deltaBars * barMs;
        squares.push({
          anchorIdx: p.idx,
          anchorType: p.type,
          anchorPrice: p.price,
          anchorDate: new Date(p.t).toISOString().slice(0, 10),
          rule: sm.label,
          targetBars,
          deltaBars,
          t: targetTs,
          date: new Date(targetTs).toISOString().slice(0, 10),
          isActive: Math.abs(deltaBars) <= 2,
        });
      }
    }

    // B) Squaring the Swing Range (elapsed bars == range / unit)
    if (i > 0) {
      const prev = points[i - 1];
      const range = Math.abs(p.price - prev.price);
      let rangeBars = Math.round(range / unit);
      while (rangeBars > 360) rangeBars = Math.round(rangeBars / 2);
      while (rangeBars > 0 && rangeBars < 12) rangeBars *= 2;
      if (rangeBars >= 12 && rangeBars <= 360) {
        const deltaBars = rangeBars - barsElapsed;
        if (deltaBars >= -10 && deltaBars <= 60) {
          const targetTs = last.t + deltaBars * barMs;
          squares.push({
            anchorIdx: p.idx,
            anchorType: p.type,
            anchorPrice: p.price,
            anchorDate: new Date(p.t).toISOString().slice(0, 10),
            rule: `ריבוע הטווח (${rangeBars} נרות)`,
            targetBars: rangeBars,
            deltaBars,
            t: targetTs,
            date: new Date(targetTs).toISOString().slice(0, 10),
            isActive: Math.abs(deltaBars) <= 2,
          });
        }
      }
    }
  }

  squares.sort((a, b) => Math.abs(a.deltaBars) - Math.abs(b.deltaBars));
  const dedup = [];
  const seen = new Set();
  for (const s of squares) {
    const k = `${s.date}|${s.rule}`;
    if (!seen.has(k)) { seen.add(k); dedup.push(s); }
  }

  return {
    priceUnit: unit,
    squares: dedup.slice(0, 14),
    activeToday: dedup.some((s) => s.isActive),
  };
}

// ============================================================================
// 8. MASTER GANN SQUARES: SQ 144, SQ 90 & SQ 52 (Optuma Master Square)
// ============================================================================

export function gannSquares(anchor, range, { size = 144, priceUnit = null, anchorTs = Date.now(), barMs = DAY_MS } = {}) {
  const safeAnchor = Math.max(1e-6, Number(anchor) || 100);
  const unit = Number(priceUnit) > 0 ? Number(priceUnit) : autoScaleForPrice(safeAnchor);
  const sz = [144, 90, 52].includes(Number(size)) ? Number(size) : 144;
  // Scale master square height to either provided swing range or size * priceUnit
  const sqRange = Number(range) > 0 ? Number(range) : sz * unit;

  const ratios = [
    { r: 0,      label: '0/8 (בסיס)',   major: true },
    { r: 0.125,  label: '1/8 (12.5%)',  major: false },
    { r: 0.25,   label: '2/8 (25%)',    major: true },
    { r: 1 / 3,  label: '1/3 (33.3%)',  major: true },
    { r: 0.375,  label: '3/8 (37.5%)',  major: false },
    { r: 0.5,    label: '4/8 (50% מאסטר)', major: true },
    { r: 0.625,  label: '5/8 (62.5%)',  major: false },
    { r: 2 / 3,  label: '2/3 (66.7%)',  major: true },
    { r: 0.75,   label: '6/8 (75%)',    major: true },
    { r: 0.875,  label: '7/8 (87.5%)',  major: false },
    { r: 1,      label: '8/8 (100% ריבוע)', major: true },
  ];

  const priceLevels = ratios.map((x) => ({
    ratio: x.r,
    label: `Sq${sz} · ${x.label}`,
    upPrice: +(safeAnchor + sqRange * x.r).toFixed(4),
    downPrice: +Math.max(1e-6, safeAnchor - sqRange * x.r).toFixed(4),
    major: x.major,
  }));

  const timeDivisions = ratios.filter((x) => x.r > 0).map((x) => {
    const bars = Math.max(1, Math.round(sz * x.r));
    const ts = anchorTs + bars * barMs;
    return {
      ratio: x.r,
      label: `Sq${sz} · ${bars} יח׳ (${x.label})`,
      bars,
      t: ts,
      date: new Date(ts).toISOString().slice(0, 10),
      major: x.major,
    };
  });

  return { size: sz, anchor: safeAnchor, range: +sqRange.toFixed(4), priceUnit: unit, priceLevels, timeDivisions };
}

// ============================================================================
// 9. TIMING SOLUTION-GRADE SPECTRAL CYCLES + BARTELS SIGNIFICANCE TEST
//    Extracts dominant repeating frequencies, tests Bartels p-value,
//    validates OOS correlation, and projects a composite future wave.
// ============================================================================

export function spectralCycles(candles, { minPeriod = 10, maxPeriod = 140, topK = 4, futureBars = 40 } = {}) {
  if (!Array.isArray(candles) || candles.length < 80) {
    return { cycles: [], projection: [], oosCorrelation: null, proven: false, nextTurns: [] };
  }

  // Detrended log-returns normalized by std (zero-mean stationary signal)
  const closes = candles.map((c) => Math.log(Math.max(1e-9, c.c)));
  const n = closes.length;
  // Remove linear trend so low-frequency drift does not mask true cycles
  const slope = (closes[n - 1] - closes[0]) / Math.max(1, n - 1);
  const detrended = closes.map((v, i) => v - (closes[0] + slope * i));
  const mean = detrended.reduce((a, b) => a + b, 0) / n;
  const sig = detrended.map((v) => v - mean);

  // Split 80% in-sample (fit spectrum) / 20% out-of-sample (verify projection honesty!)
  const splitIdx = Math.floor(n * 0.8);
  const train = sig.slice(0, splitIdx);
  const test = sig.slice(splitIdx);
  const maxP = Math.min(maxPeriod, Math.floor(train.length / 3));

  const rawSpectrum = [];
  for (let p = Math.max(6, minPeriod); p <= maxP; p++) {
    const omega = (2 * Math.PI) / p;
    // Split into full cycles to compute authentic Bartels significance test
    const numCycles = Math.floor(train.length / p);
    if (numCycles < 3) continue;
    const usedLen = numCycles * p;
    const start = train.length - usedLen;

    let sumCos = 0;
    let sumSin = 0;
    let sumCyclePower = 0;

    for (let c = 0; c < numCycles; c++) {
      let cCos = 0;
      let cSin = 0;
      for (let k = 0; k < p; k++) {
        const val = train[start + c * p + k];
        cCos += val * Math.cos(omega * k);
        cSin += val * Math.sin(omega * k);
      }
      cCos = (2 * cCos) / p;
      cSin = (2 * cSin) / p;
      sumCos += cCos;
      sumSin += cSin;
      sumCyclePower += cCos * cCos + cSin * cSin;
    }

    const avgCos = sumCos / numCycles;
    const avgSin = sumSin / numCycles;
    const amp = Math.sqrt(avgCos * avgCos + avgSin * avgSin);
    const phase = Math.atan2(avgSin, avgCos);
    const expectAmpSq = sumCyclePower / (numCycles * numCycles); // random-walk expected squared amp
    // Bartels probability: P(random) = exp(-(amp^2 / expectAmpSq))
    const bartelsRatio = expectAmpSq > 1e-12 ? (amp * amp) / expectAmpSq : 0;
    const bartelsP = Math.exp(-bartelsRatio);
    const significancePct = +((1 - bartelsP) * 100).toFixed(1);

    rawSpectrum.push({
      period: p,
      amp,
      phase,
      numCycles,
      bartelsP: +bartelsP.toFixed(4),
      significancePct,
      score: amp * (1 - bartelsP),
    });
  }

  // Pick local peaks in spectrum (avoid selecting neighboring bins p and p+1)
  const peaks = [];
  for (let i = 1; i < rawSpectrum.length - 1; i++) {
    const cur = rawSpectrum[i];
    if (cur.score >= rawSpectrum[i - 1].score && cur.score >= rawSpectrum[i + 1].score) {
      peaks.push(cur);
    }
  }
  peaks.sort((a, b) => b.score - a.score);
  const selected = [];
  for (const pk of peaks) {
    if (selected.some((s) => Math.abs(s.period - pk.period) < Math.max(4, pk.period * 0.15))) continue;
    selected.push(pk);
    if (selected.length >= topK) break;
  }

  // Synthesize composite wave on OOS test window & measure Pearson correlation (walk-forward honesty)
  const evalWave = (idx) => {
    let val = 0;
    for (const c of selected) {
      const omega = (2 * Math.PI) / c.period;
      // Align phase relative to start of train window used in fit
      const usedStart = train.length - c.numCycles * c.period;
      val += c.amp * Math.cos(omega * (idx - usedStart) - c.phase);
    }
    return val;
  };

  let oosCorrelation = null;
  if (selected.length && test.length >= 10) {
    const pred = test.map((_, j) => evalWave(splitIdx + j));
    const mA = test.reduce((a, b) => a + b, 0) / test.length;
    const mB = pred.reduce((a, b) => a + b, 0) / pred.length;
    let num = 0; let da = 0; let db = 0;
    for (let j = 0; j < test.length; j++) {
      const xa = test[j] - mA;
      const xb = pred[j] - mB;
      num += xa * xb; da += xa * xa; db += xb * xb;
    }
    oosCorrelation = (da > 0 && db > 0) ? +(num / Math.sqrt(da * db)).toFixed(3) : 0;
  }

  // Refit phase on FULL series for live forward projection (strictly past candles only!)
  const barMs = avgBarMs(candles);
  const lastTs = candles[n - 1].t;
  const fullSelected = selected.map((c) => {
    const omega = (2 * Math.PI) / c.period;
    const numCyc = Math.floor(n / c.period);
    const start = n - numCyc * c.period;
    let sc = 0; let ss = 0;
    for (let k = 0; k < numCyc * c.period; k++) {
      sc += sig[start + k] * Math.cos(omega * k);
      ss += sig[start + k] * Math.sin(omega * k);
    }
    const aC = (2 * sc) / (numCyc * c.period);
    const aS = (2 * ss) / (numCyc * c.period);
    return {
      ...c,
      fullStart: start,
      fullAmp: Math.sqrt(aC * aC + aS * aS),
      fullPhase: Math.atan2(aS, aC),
    };
  });

  const projection = [];
  for (let f = -15; f <= futureBars; f++) {
    const idx = n - 1 + f;
    let v = 0;
    for (const c of fullSelected) {
      const omega = (2 * Math.PI) / c.period;
      v += c.fullAmp * Math.cos(omega * (idx - c.fullStart) - c.fullPhase);
    }
    const t = lastTs + f * barMs;
    projection.push({ offset: f, idx, t, date: new Date(t).toISOString().slice(0, 10), value: +v.toFixed(5) });
  }

  // Extract forward turning points from projected composite wave
  const nextTurns = [];
  for (let i = 1; i < projection.length - 1; i++) {
    const pt = projection[i];
    if (pt.offset < 1) continue;
    const isPeak = pt.value > projection[i - 1].value && pt.value >= projection[i + 1].value;
    const isTrough = pt.value < projection[i - 1].value && pt.value <= projection[i + 1].value;
    if (isPeak || isTrough) {
      nextTurns.push({
        offsetBars: pt.offset,
        t: pt.t,
        date: pt.date,
        type: isPeak ? 'high' : 'low',
        label: isPeak ? 'שיא מחזור ספקטרלי' : 'שפל מחזור ספקטרלי',
      });
    }
  }

  const proven = fullSelected.some((c) => c.significancePct >= 75) && (oosCorrelation ?? 0) >= 0.15;

  return {
    cycles: fullSelected.map((c) => ({
      period: c.period,
      significancePct: c.significancePct,
      bartelsP: c.bartelsP,
      numCycles: c.numCycles,
      amp: +c.fullAmp.toFixed(5),
    })),
    projection,
    oosCorrelation,
    proven,
    nextTurns: nextTurns.slice(0, 6),
  };
}

// ============================================================================
// 10. UNIFIED CONFLUENCE ENGINE (Price Clusters × Time Windows)
// ============================================================================

export function confluence(candles, { tf = '1d', swingBars = 3, priceUnit = null, helio = false } = {}) {
  if (!Array.isArray(candles) || candles.length < 30) {
    return { ok: false, reason: 'לא מספיק נרות (נדרשים לפחות 30)' };
  }

  const last = candles[candles.length - 1];
  const barMs = avgBarMs(candles);
  const unit = Number(priceUnit) > 0 ? Number(priceUnit) : autoScaleForPrice(last.c);

  const sw3 = gannSwings(candles, { mode: 'bars', bars: swingBars });
  const sw1 = gannSwings(candles, { mode: 'bars', bars: 1 });
  const ob = overbalance(sw3);
  const ephem = computeHighPrecisionEphemeris(last.t, { heliocentric: helio });
  const gpl = planetaryLines(candles, { priceUnit: unit, helio, futureBars: 30 });
  const sid = siderograph(last.t - 20 * DAY_MS, 110, { stepDays: 2 });
  const seasonal = seasonalWindows(last.t - 10 * DAY_MS, last.t + 90 * DAY_MS);
  const sqTime = priceTimeSquare(candles, sw3, { priceUnit: unit });
  const spec = spectralCycles(candles, { minPeriod: 10, maxPeriod: 120, topK: 4, futureBars: 40 });

  // Reference swing range (last 120 bars or major swings)
  const recent = candles.slice(-Math.min(candles.length, 160));
  const swingHigh = recent.reduce((m, c) => Math.max(m, c.h), -Infinity);
  const swingLow = recent.reduce((m, c) => Math.min(m, c.l), Infinity);
  const anchorLow = sw3.lastSwingLow?.price || swingLow;
  const anchorHigh = sw3.lastSwingHigh?.price || swingHigh;
  const anchorTs = sw3.lastSwingLow?.t || recent[0].t;

  const sq144 = gannSquares(anchorLow, swingHigh - swingLow, { size: 144, priceUnit: unit, anchorTs, barMs });
  const sq90 = gannSquares(anchorLow, swingHigh - swingLow, { size: 90, priceUnit: unit, anchorTs, barMs });
  const sq52 = gannSquares(anchorLow, swingHigh - swingLow, { size: 52, priceUnit: unit, anchorTs, barMs });

  // Gather all raw price levels from every independent Gann discipline
  const rawLevels = [];
  const pushLevel = (price, source, family, weight = 1) => {
    if (!Number.isFinite(price) || price <= 0) return;
    const distPct = ((price - last.c) / last.c) * 100;
    if (Math.abs(distPct) > 25) return;
    rawLevels.push({ price: +price.toFixed(4), distPct: +distPct.toFixed(2), source, family, weight });
  };

  // (a) Square of 9 Cardinal & Ordinal from active Low & High pivots
  for (const deg of [45, 90, 135, 180, 225, 270, 315, 360]) {
    const isCard = deg % 90 === 0;
    pushLevel(gannSq9Price(anchorLow, deg, 1), `Sq9 +${deg}° משפל`, 'sq9', isCard ? 2.2 : 1.3);
    pushLevel(gannSq9Price(anchorHigh, deg, -1), `Sq9 -${deg}° משיא`, 'sq9', isCard ? 2.2 : 1.3);
  }

  // (b) Range Eighths (0/8..8/8 + 1/3, 2/3)
  const eighths = rangeEighths(swingHigh, swingLow);
  eighths.forEach((v, idx) => {
    const isMaster = idx === 4 || idx === 2 || idx === 6 || idx === 0 || idx === 8;
    pushLevel(v, `שמינית ${idx}/8 (${(idx * 12.5).toFixed(1)}%)`, 'eighths', idx === 4 ? 2.6 : (isMaster ? 1.8 : 1.2));
  });
  pushLevel(swingLow + (swingHigh - swingLow) / 3, 'שליש 1/3 (33.3%)', 'eighths', 1.7);
  pushLevel(swingLow + (2 * (swingHigh - swingLow)) / 3, 'שליש 2/3 (66.7%)', 'eighths', 1.7);

  // (c) Gann Fan 1x1 / 2x1 / 1x2 from last confirmed swing low & high
  const fanSpanBars = Math.max(1, (candles.length - 1) - (sw3.lastSwingLow?.idx ?? 0));
  const stepUnit = (swingHigh - swingLow) / Math.max(20, recent.length * 0.65);
  for (const [r, lbl, w] of [[1, 'מניפה 1x1', 2.2], [2, 'מניפה 2x1', 1.4], [0.5, 'מניפה 1x2', 1.4]]) {
    if (sw3.lastSwingLow) pushLevel(sw3.lastSwingLow.price + fanSpanBars * stepUnit * r, `${lbl} ↑ משפל`, 'fan', w);
    if (sw3.lastSwingHigh) {
      const barsFromHi = Math.max(1, (candles.length - 1) - sw3.lastSwingHigh.idx);
      pushLevel(sw3.lastSwingHigh.price - barsFromHi * stepUnit * r, `${lbl} ↓ משיא`, 'fan', w);
    }
  }

  // (d) Master Square of 144 key divisions
  for (const lv of sq144.priceLevels) {
    if (lv.major) pushLevel(lv.upPrice, lv.label, 'sq144', 1.5);
  }

  // (e) Optuma Gann Planetary Price Lines (boost proven planets!)
  const provenPlanets = new Set(gpl.planetScores.filter((p) => p.proven).map((p) => p.planet));
  for (const lv of gpl.currentLevels) {
    pushLevel(lv.price, `GPL ${lv.label}`, 'gpl', provenPlanets.has(lv.planet) ? 2.1 : 1.1);
  }

  // Cluster levels within ±0.65% tolerance into ranked Price Confluence Zones
  rawLevels.sort((a, b) => a.price - b.price);
  const priceZones = [];
  for (const lv of rawLevels) {
    const lastZ = priceZones[priceZones.length - 1];
    if (lastZ && Math.abs(lv.price - lastZ.center) / lastZ.center <= 0.0065) {
      lastZ.items.push(lv);
      lastZ.families.add(lv.family);
      lastZ.weightSum += lv.weight;
      lastZ.minPrice = Math.min(lastZ.minPrice, lv.price);
      lastZ.maxPrice = Math.max(lastZ.maxPrice, lv.price);
      lastZ.center = (lastZ.minPrice + lastZ.maxPrice) / 2;
    } else {
      priceZones.push({
        center: lv.price,
        minPrice: lv.price,
        maxPrice: lv.price,
        items: [lv],
        families: new Set([lv.family]),
        weightSum: lv.weight,
      });
    }
  }

  const rankedPriceZones = priceZones
    .map((z) => {
      const familyCount = z.families.size;
      const score = Math.min(100, Math.round(z.weightSum * 11 + familyCount * 14));
      const distPct = +(((z.center - last.c) / last.c) * 100).toFixed(2);
      return {
        price: +z.center.toFixed(4),
        low: +z.minPrice.toFixed(4),
        high: +z.maxPrice.toFixed(4),
        distPct,
        role: distPct >= 0 ? 'התנגדות' : 'תמיכה',
        score,
        familyCount,
        families: [...z.families],
        sources: z.items.map((x) => x.source).slice(0, 6),
      };
    })
    .filter((z) => z.familyCount >= 2 || z.score >= 38)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  // Gather Time Windows from all 5 time engines
  const rawTimes = [];
  const pushTime = (t, label, family, weight = 1) => {
    if (!Number.isFinite(t)) return;
    const daysAhead = (t - last.t) / DAY_MS;
    if (daysAhead < -3 || daysAhead > 90) return;
    rawTimes.push({ t, date: new Date(t).toISOString().slice(0, 10), daysAhead: +daysAhead.toFixed(1), label, family, weight });
  };

  // (1) Classical Pivot Time Cycles (30, 45, 60, 90, 120, 144, 180, 225, 365 days from major swings)
  const majorPts = sw3.points.slice(-6);
  for (const pt of majorPts) {
    for (const cyc of [30, 45, 60, 90, 120, 144, 180, 225, 365]) {
      for (let k = 1; k <= 3; k++) {
        const target = pt.t + cyc * k * DAY_MS;
        const ahead = (target - last.t) / DAY_MS;
        if (ahead >= -3 && ahead <= 90) {
          pushTime(target, `מחזור ${cyc * k}d מ${pt.type === 'low' ? 'שפל' : 'שיא'}`, 'cycle', [90, 144, 180, 365].includes(cyc) ? 2.2 : 1.4);
        }
      }
    }
  }
  // (2) Seasonal / Cardinal Solar & Lunar Dates
  for (const sw of seasonal) pushTime(sw.t, sw.label, sw.kind, sw.weight);
  // (3) Price-Time Squaring dates
  for (const sq of sqTime.squares) pushTime(sq.t, sq.rule, 'squaring', 2.4);
  // (4) Bradley Siderograph Turning Points
  for (const tr of sid.turns) pushTime(tr.t, tr.label, 'siderograph', 2.0);
  // (5) Bartels Spectral Cycle Turning Points
  for (const st of spec.nextTurns) pushTime(st.t, st.label, 'spectrum', spec.proven ? 2.5 : 1.3);

  // Cluster time windows within ±2.5 days
  rawTimes.sort((a, b) => a.t - b.t);
  const timeClusters = [];
  for (const tw of rawTimes) {
    const prev = timeClusters[timeClusters.length - 1];
    if (prev && Math.abs(tw.t - prev.centerTs) <= 2.5 * DAY_MS) {
      prev.items.push(tw);
      prev.families.add(tw.family);
      prev.weightSum += tw.weight;
      prev.endTs = Math.max(prev.endTs, tw.t);
    } else {
      timeClusters.push({
        centerTs: tw.t,
        startTs: tw.t,
        endTs: tw.t,
        items: [tw],
        families: new Set([tw.family]),
        weightSum: tw.weight,
      });
    }
  }

  const timeWindows = timeClusters
    .map((c) => {
      const score = Math.min(100, Math.round(c.weightSum * 11 + c.families.size * 15));
      const daysAhead = +((c.centerTs - last.t) / DAY_MS).toFixed(1);
      return {
        t: c.centerTs,
        date: new Date(c.centerTs).toISOString().slice(0, 10),
        daysAhead,
        activeNow: Math.abs(daysAhead) <= 3,
        score,
        familyCount: c.families.size,
        families: [...c.families],
        reasons: [...new Set(c.items.map((i) => i.label))].slice(0, 5),
      };
    })
    .sort((a, b) => a.daysAhead - b.daysAhead)
    .slice(0, 12);

  // Compute unified real-time Gann Pro Confluence Score (0-100) & Bias
  const nearestSupport = rankedPriceZones.filter((z) => z.distPct <= 0.6).sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct))[0] || null;
  const nearestResist = rankedPriceZones.filter((z) => z.distPct >= -0.6).sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct))[0] || null;
  const nearestAny = [...rankedPriceZones].sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct))[0] || null;
  const activeTimeWin = timeWindows.find((w) => w.activeNow) || null;
  const nextTimeWin = timeWindows.find((w) => w.daysAhead >= 0) || null;

  const atStrongPrice = nearestAny && Math.abs(nearestAny.distPct) <= 1.8;
  const pricePts = atStrongPrice ? Math.min(40, Math.round(nearestAny.score * 0.42)) : (nearestAny ? Math.round(Math.max(5, 25 - Math.abs(nearestAny.distPct) * 2)) : 0);
  const timePts = activeTimeWin ? Math.min(35, Math.round(activeTimeWin.score * 0.38)) : (nextTimeWin && nextTimeWin.daysAhead <= 6 ? 16 : 6);
  const swingPts = sw3.currentTrend !== 0 ? (ob.dualOverbalance ? 10 : 18) : 5;
  const specPts = spec.proven ? 10 : 3;
  const scoreNow = Math.min(100, pricePts + timePts + swingPts + specPts);

  let bias = sw3.currentTrend > 0 ? 'bullish' : (sw3.currentTrend < 0 ? 'bearish' : 'neutral');
  if (ob.dualOverbalance && ob.direction !== 0) bias = ob.direction > 0 ? 'bullish' : 'bearish';

  const signal = scoreNow >= 62 && bias === 'bullish' && nearestSupport && Math.abs(nearestSupport.distPct) <= 2.2
    ? 'LONG'
    : scoreNow >= 62 && bias === 'bearish' && nearestResist && Math.abs(nearestResist.distPct) <= 2.2
      ? 'SHORT'
      : 'WAIT';

  return {
    ok: true,
    tf,
    priceUnit: unit,
    currentPrice: last.c,
    lastTs: last.t,
    swingHigh,
    swingLow,
    swings3: sw3,
    swings1: sw1,
    overbalance: ob,
    ephemeris: ephem,
    planetaryLines: gpl,
    siderograph: sid,
    seasonal,
    priceTimeSquare: sqTime,
    squares: { sq144, sq90, sq52 },
    spectrum: spec,
    priceZones: rankedPriceZones,
    timeWindows,
    nearestSupport,
    nearestResist,
    activeTimeWindow: activeTimeWin,
    nextTimeWindow: nextTimeWin,
    scoreNow,
    bias,
    signal,
  };
}

// ============================================================================
// 11. COMPOSITE FORECAST PATH & WALK-FORWARD STATISTICAL VALIDATION
//     (Honest empirical verification — surpasses Optuma Premium!)
// ============================================================================

export function forecastPath(candles, conf = null) {
  const c = conf || confluence(candles);
  if (!c?.ok) return { points: [], summary: 'אין מספיק נתונים לחיזוי' };

  const last = candles[candles.length - 1];
  const atr = calcAtr(candles, 14)[candles.length - 1] || last.c * 0.02;
  const barMs = avgBarMs(candles);
  const upTarget = c.nearestResist?.price || +(last.c + atr * 2.5).toFixed(4);
  const dnTarget = c.nearestSupport?.price || +(last.c - atr * 2.5).toFixed(4);
  const specProj = c.spectrum?.projection || [];
  const futSpec = specProj.filter((p) => p.offset >= 0);

  // Normalize spectral oscillation to realistic ATR-bounded trajectory blended with Gann bias & S/R targets
  const maxAbs = futSpec.reduce((m, p) => Math.max(m, Math.abs(p.value)), 1e-6);
  const baseVal = futSpec[0]?.value || 0;
  const driftPerBar = (c.bias === 'bullish' ? 1 : c.bias === 'bearish' ? -1 : 0) * (atr * 0.08);

  const points = [];
  const horizon = Math.min(35, Math.max(15, futSpec.length - 1));
  for (let f = 0; f <= horizon; f++) {
    const sp = futSpec[f];
    const waveDelta = sp ? ((sp.value - baseVal) / maxAbs) * (atr * 1.45) : 0;
    const rawP = last.c + driftPerBar * f + waveDelta;
    const clampedP = Math.max(last.c * 0.72, Math.min(last.c * 1.32, rawP));
    points.push({
      offset: f,
      idx: candles.length - 1 + f,
      t: last.t + f * barMs,
      date: new Date(last.t + f * barMs).toISOString().slice(0, 10),
      price: +clampedP.toFixed(4),
    });
  }

  return {
    points,
    bias: c.bias,
    upTarget,
    dnTarget,
    nextTurnDate: c.nextTimeWindow?.date || null,
    summary: `תחזית משולבת (${c.bias === 'bullish' ? 'שורית' : c.bias === 'bearish' ? 'דובית' : 'נייטרלית'} · ציון התכנסות ${c.scoreNow}/100): תמיכה ${dnTarget}, התנגדות ${upTarget}${c.nextTimeWindow ? `, חלון זמן קרוב ${c.nextTimeWindow.date}` : ''}.`,
  };
}

export function validateWalkForward(candles, { tf = '1d', swingBars = 3 } = {}) {
  if (!Array.isArray(candles) || candles.length < 130) {
    return {
      proven: false,
      label: 'לא מוכח (מדגם קצר מ-130 נרות)',
      samples: 0,
      priceHoldRatePct: null,
      priceBaselinePct: 50,
      priceLift: null,
      timeHitRatePct: null,
      timeBaselinePct: null,
      timeLift: null,
      spectrumOosCorr: null,
    };
  }

  // 1) Causal Price-Level Hold Test (Sq9 90°/180° + Range 50% from prior confirmed 3-bar swing)
  const n = candles.length;
  const sw = gannSwings(candles, { mode: 'bars', bars: swingBars });
  const pivotSet = new Set(sw.points.filter((p) => !p.forming).map((p) => p.idx));
  const lookAhead = 5;

  let priceTouches = 0;
  let priceHolds = 0;
  let baseTouches = 0;
  let baseHolds = 0;

  let activeLo = candles[0].l;
  let activeHi = candles[0].h;
  let lastPivotIdx = 0;

  for (let i = 40; i < n - lookAhead - 1; i++) {
    // Only use pivots already confirmed at least swingBars earlier (strictly zero look-ahead)
    if (pivotSet.has(i - swingBars)) {
      const pt = sw.points.find((p) => p.idx === i - swingBars);
      if (pt) {
        if (pt.type === 'low') activeLo = pt.price; else activeHi = pt.price;
        lastPivotIdx = pt.idx;
      }
    }
    const mid = (activeHi + activeLo) / 2;
    const sqUp = gannSq9Price(activeLo, 90, 1);
    const sqDn = gannSq9Price(activeHi, 90, -1);
    const levels = [mid, sqUp, sqDn];
    const bar = candles[i];

    for (const lv of levels) {
      if (!Number.isFinite(lv) || lv <= 0) continue;
      const tol = lv * 0.006;
      if (bar.l - tol <= lv && bar.h + tol >= lv) {
        priceTouches += 1;
        const fromAbove = bar.o >= lv;
        const fut = candles[i + lookAhead].c;
        if (fromAbove ? fut >= lv * 0.995 : fut <= lv * 1.005) priceHolds += 1;
        break;
      }
    }

    // Random-shift baseline (same bar checked against non-Gann offset level +3.7% away)
    const randLv = mid * 1.037;
    if (bar.l <= randLv * 1.006 && bar.h >= randLv * 0.994) {
      baseTouches += 1;
      const fromAbove = bar.o >= randLv;
      const fut = candles[i + lookAhead].c;
      if (fromAbove ? fut >= randLv * 0.995 : fut <= randLv * 1.005) baseHolds += 1;
    }
  }

  // 2) Causal Time-Window Pivot Hit Test (30/45/90/144/180-day cycles + Seasonal dates)
  const barMs = avgBarMs(candles);
  const tolMs = Math.max(2 * barMs, 2.5 * DAY_MS);
  const confirmedPts = sw.points.filter((p) => !p.forming && p.idx >= 15 && p.idx < n - 8);
  let timeWindowsTested = 0;
  let timeHits = 0;

  for (let i = 0; i < confirmedPts.length - 1; i++) {
    const origin = confirmedPts[i];
    for (const cyc of [30, 45, 90, 144, 180]) {
      const targetTs = origin.t + cyc * DAY_MS;
      if (targetTs > candles[n - 5].t) continue;
      timeWindowsTested += 1;
      const hit = confirmedPts.some((p) => p.idx > origin.idx && Math.abs(p.t - targetTs) <= tolMs);
      if (hit) timeHits += 1;
    }
  }

  // Expected random baseline hit rate for a ±tolMs window given empirical pivot density
  const totalSpanMs = Math.max(DAY_MS, candles[n - 1].t - candles[0].t);
  const pivotRate = confirmedPts.length / totalSpanMs;
  const randomTimeHitProb = Math.min(0.85, 1 - Math.exp(-pivotRate * (2 * tolMs)));

  const priceHoldRate = priceTouches > 0 ? priceHolds / priceTouches : null;
  const priceBaseRate = baseTouches >= 8 ? baseHolds / baseTouches : 0.50;
  const priceLift = priceHoldRate != null && priceBaseRate > 0 ? +(priceHoldRate / priceBaseRate).toFixed(2) : null;

  const timeHitRate = timeWindowsTested > 0 ? timeHits / timeWindowsTested : null;
  const timeLift = timeHitRate != null && randomTimeHitProb > 0 ? +(timeHitRate / randomTimeHitProb).toFixed(2) : null;

  const spec = spectralCycles(candles, { minPeriod: 10, maxPeriod: 120, topK: 4, futureBars: 20 });

  const priceProven = priceTouches >= 15 && (priceHoldRate || 0) >= 0.54 && (priceLift || 0) >= 1.05;
  const timeProven = timeWindowsTested >= 15 && (timeHitRate || 0) > randomTimeHitProb && (timeLift || 0) >= 1.12;
  const proven = priceProven || timeProven || spec.proven;

  const parts = [];
  if (priceProven) parts.push(`רמות מחיר ${(priceHoldRate * 100).toFixed(0)}% (×${priceLift})`);
  if (timeProven) parts.push(`חלונות זמן ${(timeHitRate * 100).toFixed(0)}% (×${timeLift})`);
  if (spec.proven) parts.push(`ספקטרום OOS r=${spec.oosCorrelation}`);

  return {
    tf,
    proven,
    label: proven ? `✅ מוכח Walk-Forward (${parts.join(' · ')})` : '⚠️ לא מוכח סטטיסטית על נכס זה',
    samples: priceTouches + timeWindowsTested,
    priceTouches,
    priceHoldRatePct: priceHoldRate != null ? +(priceHoldRate * 100).toFixed(1) : null,
    priceBaselinePct: +(priceBaseRate * 100).toFixed(1),
    priceLift,
    timeWindowsTested,
    timeHitRatePct: timeHitRate != null ? +(timeHitRate * 100).toFixed(1) : null,
    timeBaselinePct: +(randomTimeHitProb * 100).toFixed(1),
    timeLift,
    spectrumOosCorr: spec.oosCorrelation,
    lastPivotIdx,
  };
}

// ============================================================================
// 12. CROSS-ASSET OPTUMA UNIVERSE SCANNER
// ============================================================================

export function scanUniverse(candlesBySymbol = {}, { tf = '1d', swingBars = 3 } = {}) {
  const rows = [];
  for (const [symbol, candles] of Object.entries(candlesBySymbol || {})) {
    if (!Array.isArray(candles) || candles.length < 40) continue;
    const c = confluence(candles, { tf, swingBars });
    if (!c.ok) continue;
    const wf = validateWalkForward(candles, { tf, swingBars });
    rows.push({
      symbol,
      price: c.currentPrice,
      score: c.scoreNow,
      signal: c.signal,
      bias: c.bias,
      swingTrend: c.swings3.currentTrend,
      overbalance: c.overbalance.dualOverbalance ? 'כפול (מחיר+זמן)' : c.overbalance.priceOverbalance ? 'מחיר' : c.overbalance.timeOverbalance ? 'זמן' : 'תקין',
      nearestSupport: c.nearestSupport ? `${c.nearestSupport.price} (${c.nearestSupport.distPct}%)` : '—',
      nearestResist: c.nearestResist ? `${c.nearestResist.price} (+${c.nearestResist.distPct}%)` : '—',
      nextTimeDate: c.nextTimeWindow ? `${c.nextTimeWindow.date} (${c.nextTimeWindow.daysAhead}d)` : '—',
      activeTimeNow: !!c.activeTimeWindow,
      proven: wf.proven,
      proofLabel: wf.proven ? 'מוכח' : 'לא מוכח',
      priceHoldPct: wf.priceHoldRatePct,
      timeLift: wf.timeLift,
    });
  }
  rows.sort((a, b) => (b.score + (b.proven ? 12 : 0)) - (a.score + (a.proven ? 12 : 0)));
  return rows;
}

// ============================================================================
// 13. CAUSAL BAR-BY-BAR SIGNAL GENERATOR (For Strategy `gann_pro_confluence`)
//     Zero look-ahead: computes bar i strictly from candles[0..i] & exact
//     astronomical/seasonal timestamp candles[i].t!
// ============================================================================

export function computeCausalGannProFeatures(candles, { swingBars = 3 } = {}) {
  const n = candles.length;
  const reqBars = Math.max(1, Math.min(5, Math.round(swingBars || 3)));
  const trend = new Int8Array(n);
  const swingLo = new Float64Array(n);
  const swingHi = new Float64Array(n);
  const overbalDir = new Int8Array(n);
  const timeWinActive = new Uint8Array(n);

  if (n < 10) return { trend, swingLo, swingHi, overbalDir, timeWinActive };

  let dir = candles[1].c >= candles[0].c ? 1 : -1;
  let extIdx = 0;
  let extPrice = dir === 1 ? candles[0].h : candles[0].l;
  let lastLo = candles[0].l;
  let lastHi = candles[0].h;
  let lastLoTs = candles[0].t;
  let lastHiTs = candles[0].t;
  let consecUp = 0;
  let consecDn = 0;
  let prevH = candles[0].h;
  let prevL = candles[0].l;
  const legPricesUp = [];
  const legPricesDn = [];
  const legBarsUp = [];
  const legBarsDn = [];
  let legStartIdx = 0;
  let legStartPrice = candles[0].c;

  const j2000 = Date.UTC(2000, 0, 1, 0, 0, 0) - 1.5 * DAY_MS;
  const cycleMarks = [30, 45, 60, 90, 120, 144, 180, 225, 365];

  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const isInside = c.h <= prevH && c.l >= prevL;
    if (!isInside) {
      const hh = c.h > prevH;
      const ll = c.l < prevL;
      if (hh && ll) {
        if (dir === 1) { if (c.h > extPrice) { extPrice = c.h; extIdx = i; } consecDn = c.c < c.o ? consecDn + 1 : 0; consecUp = 0; }
        else { if (c.l < extPrice) { extPrice = c.l; extIdx = i; } consecUp = c.c > c.o ? consecUp + 1 : 0; consecDn = 0; }
      } else if (hh) { consecUp += 1; consecDn = 0; }
      else if (ll) { consecDn += 1; consecUp = 0; }
      prevH = c.h;
      prevL = c.l;

      if (dir === 1) {
        if (c.h >= extPrice) { extPrice = c.h; extIdx = i; }
        if (consecDn >= reqBars && c.l < extPrice) {
          const pDiff = Math.abs(extPrice - legStartPrice);
          const bDiff = Math.max(1, extIdx - legStartIdx);
          legPricesUp.push(pDiff); legBarsUp.push(bDiff);
          if (legPricesUp.length > 6) { legPricesUp.shift(); legBarsUp.shift(); }
          lastHi = extPrice; lastHiTs = candles[extIdx].t;
          legStartIdx = extIdx; legStartPrice = extPrice;
          dir = -1; extIdx = i; extPrice = c.l; consecDn = 0;
        }
      } else {
        if (c.l <= extPrice) { extPrice = c.l; extIdx = i; }
        if (consecUp >= reqBars && c.h > extPrice) {
          const pDiff = Math.abs(extPrice - legStartPrice);
          const bDiff = Math.max(1, extIdx - legStartIdx);
          legPricesDn.push(pDiff); legBarsDn.push(bDiff);
          if (legPricesDn.length > 6) { legPricesDn.shift(); legBarsDn.shift(); }
          lastLo = extPrice; lastLoTs = candles[extIdx].t;
          legStartIdx = extIdx; legStartPrice = extPrice;
          dir = 1; extIdx = i; extPrice = c.h; consecUp = 0;
        }
      }
    }

    // Check active leg overbalance against prior same-direction legs (strictly causal)
    const curDiff = Math.abs((dir === 1 ? c.h : c.l) - legStartPrice);
    const curBars = Math.max(1, i - legStartIdx);
    const refP = dir === 1 ? legPricesUp : legPricesDn;
    const refB = dir === 1 ? legBarsUp : legBarsDn;
    let ob = 0;
    if (refP.length >= 2) {
      const maxP = Math.max(...refP);
      const maxB = Math.max(...refB);
      if (curDiff > maxP * 1.03 && curBars > maxB) ob = dir;
    }

    // Check causal time window: Seasonal/Cardinal Sun longitude (±3° of 0/45/90/135/180/225/270/315)
    // OR elapsed calendar days from last confirmed swing high/low near a Gann cycle (±3 days)
    const d = (c.t - j2000) / DAY_MS;
    const sLon = sunPosition(d).lon;
    const nearSeasonal = (sLon % 45) <= 3.2 || (45 - (sLon % 45)) <= 3.2;
    const daysLo = (c.t - lastLoTs) / DAY_MS;
    const daysHi = (c.t - lastHiTs) / DAY_MS;
    let nearCycle = false;
    for (const cyc of cycleMarks) {
      if (Math.abs(daysLo - cyc) <= 3 || Math.abs(daysHi - cyc) <= 3) { nearCycle = true; break; }
    }

    trend[i] = dir;
    swingLo[i] = lastLo;
    swingHi[i] = lastHi;
    overbalDir[i] = ob;
    timeWinActive[i] = (nearSeasonal || nearCycle) ? 1 : 0;
  }

  return { trend, swingLo, swingHi, overbalDir, timeWinActive };
}

// ============================================================================
// 14. IDEAL GANN PRICE-TIME SQUARE OPTIMIZER (Low↔High Squaring in Time)
//     Scans major & intermediate structural Low/High swing pairs for the asset,
//     scores each Price-Time Box + Natural 1×1 Gann Fan empirically against
//     subsequent real swing reversals (Time Accuracy + Price/Angle Hold Rate +
//     Gann Number Harmony + Active Market Relevance), and returns the #1 Ideal
//     Setup plus top ranked alternatives.
// ============================================================================

function extractMajorStructuralPivots(candles, lookbackStart) {
  const n = candles.length;
  const start = Math.max(0, lookbackStart);
  const pivots = [];

  // Multi-radius structural extrema detector (finds genuine cycle highs & lows)
  const radii = [12, 24, 42];
  const seen = new Map();

  for (const r of radii) {
    for (let i = Math.max(start + 2, r); i < n - 3; i++) {
      const lo = Math.max(start, i - r);
      const hi = Math.min(n - 1, i + r);
      let isHigh = true;
      let isLow = true;
      const curH = candles[i].h;
      const curL = candles[i].l;
      for (let j = lo; j <= hi; j++) {
        if (j === i) continue;
        if (candles[j].h > curH) isHigh = false;
        if (candles[j].l < curL) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) {
        const key = `H_${i}`;
        const prev = seen.get(key);
        if (!prev || r > prev.radius) {
          seen.set(key, { idx: i, t: candles[i].t, price: curH, type: 'high', radius: r });
        }
      }
      if (isLow) {
        const key = `L_${i}`;
        const prev = seen.get(key);
        if (!prev || r > prev.radius) {
          seen.set(key, { idx: i, t: candles[i].t, price: curL, type: 'low', radius: r });
        }
      }
    }
  }

  // Also include absolute highest high and lowest low in the scan window (critical Gann anchors!)
  let absHi = start;
  let absLo = start;
  for (let i = start; i < n; i++) {
    if (candles[i].h > candles[absHi].h) absHi = i;
    if (candles[i].l < candles[absLo].l) absLo = i;
  }
  if (!seen.has(`H_${absHi}`)) {
    seen.set(`H_${absHi}`, { idx: absHi, t: candles[absHi].t, price: candles[absHi].h, type: 'high', radius: 60 });
  }
  if (!seen.has(`L_${absLo}`)) {
    seen.set(`L_${absLo}`, { idx: absLo, t: candles[absLo].t, price: candles[absLo].l, type: 'low', radius: 60 });
  }

  // Deduplicate nearby same-type pivots (keep more prominent/extreme)
  const raw = Array.from(seen.values()).sort((a, b) => a.idx - b.idx);
  for (const p of raw) {
    const last = pivots[pivots.length - 1];
    if (last && last.type === p.type && Math.abs(p.idx - last.idx) <= 10) {
      if ((p.type === 'high' && p.price > last.price) || (p.type === 'low' && p.price < last.price)) {
        pivots[pivots.length - 1] = p;
      }
    } else {
      pivots.push(p);
    }
  }
  return pivots;
}

const GANN_HARMONIC_NUMS = [24, 30, 36, 45, 52, 60, 72, 90, 108, 120, 144, 180, 216, 225, 270, 315, 360];
const TIME_HARMONIC_RATIOS = [
  { r: 0.25,  label: '1/4 ΔT' },
  { r: 0.333, label: '1/3 ΔT' },
  { r: 0.5,   label: '1/2 ΔT (אמצע)' },
  { r: 0.667, label: '2/3 ΔT' },
  { r: 0.75,  label: '3/4 ΔT' },
  { r: 1.0,   label: '1.0×ΔT (ריבוע מלא)' },
  { r: 1.25,  label: '1.25×ΔT' },
  { r: 1.5,   label: '1.5×ΔT (ריבוע וחצי)' },
  { r: 2.0,   label: '2.0×ΔT (ריבוע כפול)' },
  { r: 2.5,   label: '2.5×ΔT' },
  { r: 3.0,   label: '3.0×ΔT (ריבוע משולש)' },
];
const BOX_PRICE_RATIOS = [
  { r: 0,     label: '0% (בסיס שפל)', major: true },
  { r: 0.125, label: '1/8 (12.5%)',   major: false },
  { r: 0.25,  label: '1/4 (25%)',     major: true },
  { r: 1 / 3, label: '1/3 (33.3%)',   major: true },
  { r: 0.375, label: '3/8 (37.5%)',   major: false },
  { r: 0.5,   label: '1/2 (50% מאסטר)', major: true },
  { r: 0.625, label: '5/8 (62.5%)',   major: false },
  { r: 2 / 3, label: '2/3 (66.7%)',   major: true },
  { r: 0.75,  label: '3/4 (75%)',     major: true },
  { r: 0.875, label: '7/8 (87.5%)',   major: false },
  { r: 1.0,   label: '100% (שיא ריבוע)', major: true },
  { r: 1.25,  label: '125% (הרחבה)', major: false },
  { r: 1.5,   label: '150% (הרחבה)', major: true },
  { r: 2.0,   label: '200% (כפול)',   major: false },
];

export function findIdealGannSetup(candles, swingsResult = null, { tf = '1d' } = {}) {
  if (!Array.isArray(candles) || candles.length < 60) {
    return { ok: false, best: null, alternatives: [] };
  }

  const n = candles.length;
  const barMs = avgBarMs(candles);
  const lastBar = candles[n - 1];
  const curPrice = lastBar.c;

  // Scan up to the last ~1100 bars (~4.3y on 1d, ~6m on 4h) so setups stay structurally relevant
  const scanWindow = tf === '1w' ? 400 : tf === '4h' ? 1400 : 1100;
  const scanStart = Math.max(0, n - scanWindow);

  // Use confirmed 3-bar Gann swings as ground-truth reversal points for scoring Time/Price resonance
  const sw = swingsResult?.points?.length ? swingsResult : gannSwings(candles, { mode: 'bars', bars: 3 });
  const turnIndices = (sw.points || []).filter((p) => !p.forming && p.idx >= scanStart).map((p) => p.idx);
  const majorPivots = extractMajorStructuralPivots(candles, scanStart);

  // Fallback if sparse
  const anchors = majorPivots.length >= 4
    ? majorPivots.slice(-18)
    : (sw.points || []).filter((p) => p.idx >= scanStart).slice(-14);

  if (anchors.length < 2) return { ok: false, best: null, alternatives: [] };

  const minBars = tf === '1w' ? 8 : 14;
  const maxBars = tf === '1w' ? 160 : 420;
  const minMovePct = 0.06; // at least 6% price swing
  const timeTolBars = tf === '1w' ? 2 : 3;

  const candidates = [];

  for (let i = 0; i < anchors.length - 1; i++) {
    const p1 = anchors[i];
    for (let j = i + 1; j < anchors.length; j++) {
      const p2 = anchors[j];
      if (p1.type === p2.type) continue;
      const deltaBars = p2.idx - p1.idx;
      if (deltaBars < minBars || deltaBars > maxBars) continue;

      const lowPrice = Math.min(p1.price, p2.price);
      const highPrice = Math.max(p1.price, p2.price);
      const deltaPrice = highPrice - lowPrice;
      if (!(lowPrice > 0) || (deltaPrice / lowPrice) < minMovePct) continue;

      const direction = p2.price > p1.price ? 'up' : 'down';
      const scale1x1 = deltaPrice / deltaBars; // exact natural $/bar of this Low↔High square

      // 1) Empirical Time-Squaring Accuracy: test projected harmonic verticals after p2 against real swings
      let timeTested = 0;
      let timeHits = 0;
      const futureTimeDates = [];
      const testedTimeLines = [];

      for (const hr of TIME_HARMONIC_RATIOS) {
        const projIdx = Math.round(p2.idx + hr.r * deltaBars);
        const projTs = projIdx < n
          ? candles[projIdx].t
          : lastBar.t + (projIdx - (n - 1)) * barMs;
        const projDate = new Date(projTs).toISOString().slice(0, 10);

        if (projIdx > p2.idx + 3 && projIdx <= n - 4) {
          timeTested += 1;
          const hit = turnIndices.some((ti) => Math.abs(ti - projIdx) <= timeTolBars);
          if (hit) timeHits += 1;
          testedTimeLines.push({ idx: projIdx, ratio: hr.r, label: hr.label, date: projDate, hit });
        } else if (projIdx >= n - 3 && projIdx <= n + 180) {
          futureTimeDates.push({
            idx: projIdx,
            barsAhead: projIdx - (n - 1),
            ratio: hr.r,
            label: hr.label,
            t: projTs,
            date: projDate,
            isActive: Math.abs(projIdx - (n - 1)) <= 3,
          });
        }
      }

      // 2) Empirical Price-Level & 1×1 / 2×1 / 1×2 Fan Angle Respect after p2
      const evalStart = Math.min(n - 1, p2.idx + 1);
      const evalEnd = Math.min(n - 4, p2.idx + Math.max(60, deltaBars * 3));
      const boxPrices = [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1.0, 1.25, 1.5].map((r) => lowPrice + deltaPrice * r);
      const fanRatios = [2, 1, 0.5]; // 2x1, 1x1, 1x2 from p1 (in direction) & counter from p2
      const fanDir1 = direction === 'up' ? 1 : -1;
      const fanDir2 = -fanDir1;

      let priceTouches = 0;
      let priceHolds = 0;
      const step = Math.max(1, Math.floor((evalEnd - evalStart) / 140));

      for (let b = evalStart; b < evalEnd; b += step) {
        const bar = candles[b];
        const fut = candles[Math.min(n - 1, b + 3)];
        // Gather active horizontal box levels + diagonal fan ray prices at bar b
        const activeLevels = [...boxPrices];
        const dt1 = b - p1.idx;
        const dt2 = b - p2.idx;
        for (const fr of fanRatios) {
          activeLevels.push(p1.price + fanDir1 * scale1x1 * fr * dt1);
          activeLevels.push(p2.price + fanDir2 * scale1x1 * fr * dt2);
        }

        let matched = false;
        for (const lv of activeLevels) {
          if (!(lv > 0)) continue;
          const tol = lv * 0.008;
          if (bar.l - tol <= lv && bar.h + tol >= lv) {
            priceTouches += 1;
            const fromAbove = bar.o >= lv;
            const held = fromAbove ? fut.c >= lv * 0.994 : fut.c <= lv * 1.006;
            if (held) priceHolds += 1;
            matched = true;
            break;
          }
        }
        if (matched && priceTouches >= 90) break;
      }

      const timeHitRatePct = timeTested > 0 ? +((timeHits / timeTested) * 100).toFixed(1) : null;
      const priceHitRatePct = priceTouches > 0 ? +((priceHolds / priceTouches) * 100).toFixed(1) : null;

      // 3) Gann Natural Number Harmony (deltaBars or calendar days close to classic Gann square numbers)
      const deltaDays = Math.max(1, Math.round((p2.t - p1.t) / DAY_MS));
      const nearestGann = GANN_HARMONIC_NUMS.reduce(
        (best, g) => (Math.abs(deltaBars - g) < Math.abs(deltaBars - best) ? g : best),
        GANN_HARMONIC_NUMS[0],
      );
      const nearestGannDays = GANN_HARMONIC_NUMS.reduce(
        (best, g) => (Math.abs(deltaDays - g) < Math.abs(deltaDays - best) ? g : best),
        GANN_HARMONIC_NUMS[0],
      );
      const relErrBars = Math.abs(deltaBars - nearestGann) / Math.max(1, nearestGann);
      const relErrDays = Math.abs(deltaDays - nearestGannDays) / Math.max(1, nearestGannDays);
      const bestGannErr = Math.min(relErrBars, relErrDays);
      const harmonyScore = Math.max(0, Math.round((1 - Math.min(1, bestGannErr * 4.5)) * 100));

      // 4) Structural Prominence & Active Market Relevance (does this square frame today's price & upcoming dates?)
      const recencyBars = (n - 1) - p2.idx;
      const priceInsideExtended = curPrice >= lowPrice * 0.65 && curPrice <= highPrice * 1.65;
      const priceInsideCore = curPrice >= lowPrice * 0.9 && curPrice <= highPrice * 1.25;
      const hasUpcomingDate = futureTimeDates.length > 0;
      const prominence = Math.min(1, ((p1.radius || 15) + (p2.radius || 15)) / 90);
      const moveMagnitudeScore = Math.min(1, (deltaPrice / lowPrice) / 0.45);
      const recencyScore = Math.max(0.15, 1 - recencyBars / Math.max(250, scanWindow * 0.85));

      // Composite Resonance Score (0-100): empirically prioritizes verified hits + structural clarity + active relevance
      const timeComponent = timeTested >= 3
        ? (timeHitRatePct / 100) * 32
        : (timeTested > 0 ? (timeHitRatePct / 100) * 18 + 8 : 14);
      const priceComponent = priceTouches >= 6
        ? Math.min(30, Math.max(0, ((priceHitRatePct - 35) / 50) * 30))
        : 14;
      const harmonyComponent = (harmonyScore / 100) * 14;
      const structureComponent = (prominence * 0.45 + moveMagnitudeScore * 0.35 + recencyScore * 0.2) * 16;
      const relevanceBonus = (priceInsideCore ? 6 : priceInsideExtended ? 3 : -10) + (hasUpcomingDate ? 4 : -4);

      const resonanceScore = Math.max(1, Math.min(99, Math.round(
        timeComponent + priceComponent + harmonyComponent + structureComponent + relevanceBonus
      )));

      const boxLevels = BOX_PRICE_RATIOS.map((br) => ({
        ratio: br.r,
        label: br.label,
        price: +(lowPrice + deltaPrice * br.r).toFixed(4),
        major: br.major,
      }));

      const fanSpecs = [
        { name: '4×1', mult: 4 },
        { name: '2×1', mult: 2 },
        { name: '1×1', mult: 1 },
        { name: '1×2', mult: 0.5 },
        { name: '1×4', mult: 0.25 },
      ];
      const dtNow = Math.max(1, (n - 1) - p1.idx);
      const fanNowLevels = fanSpecs.map((fs) => ({
        name: fs.name,
        mult: fs.mult,
        priceNow: +(p1.price + fanDir1 * scale1x1 * fs.mult * dtNow).toFixed(4),
      }));

      const p1Date = new Date(p1.t).toISOString().slice(0, 10);
      const p2Date = new Date(p2.t).toISOString().slice(0, 10);
      const nextDateObj = futureTimeDates[0] || null;
      const reasonHebrew = `ריבוע ${direction === 'up' ? 'שפל→שיא' : 'שיא→שפל'} (${p1Date} → ${p2Date}, ${deltaBars} נרות / ${deltaDays} ימים, קרוב למחזור גאן ${relErrDays < relErrBars ? nearestGannDays + ' ימים' : nearestGann + ' נרות'}). ` +
        `אימות היסטורי: ${timeTested > 0 ? `${timeHits}/${timeTested} פגיעות היפוך בזמן (${timeHitRatePct}%)` : 'גל חדש פעיל'} · ` +
        `${priceTouches > 0 ? `החזקת רמות/זוויות ${priceHitRatePct}% (${priceTouches} נגיעות)` : 'טווח פעיל'}` +
        `${nextDateObj ? ` · חלון ריבוע זמן קרוב: ${nextDateObj.date} (${nextDateObj.label})` : ''}.`;

      candidates.push({
        id: `ideal_${p1.idx}_${p2.idx}`,
        direction,
        p1: { idx: p1.idx, t: p1.t, date: p1Date, price: +p1.price.toFixed(4), type: p1.type },
        p2: { idx: p2.idx, t: p2.t, date: p2Date, price: +p2.price.toFixed(4), type: p2.type },
        lowPrice: +lowPrice.toFixed(4),
        highPrice: +highPrice.toFixed(4),
        deltaPrice: +deltaPrice.toFixed(4),
        deltaPct: +((deltaPrice / lowPrice) * 100).toFixed(1),
        deltaBars,
        deltaDays,
        scale1x1: +scale1x1.toFixed(6),
        nearestGannCycle: relErrDays < relErrBars ? `${nearestGannDays}d` : `${nearestGann}b`,
        harmonyScore,
        timeTested,
        timeHits,
        timeHitRatePct,
        priceTouches,
        priceHolds,
        priceHitRatePct,
        resonanceScore,
        testedTimeLines,
        futureTimeDates: futureTimeDates.slice(0, 6),
        boxLevels,
        fanNowLevels,
        reasonHebrew,
      });
    }
  }

  if (!candidates.length) return { ok: false, best: null, alternatives: [] };

  candidates.sort((a, b) => b.resonanceScore - a.resonanceScore);

  // Select diverse top setups (avoid near-identical anchor pairs)
  const picked = [];
  for (const c of candidates) {
    const dup = picked.some((p) => Math.abs(p.p1.idx - c.p1.idx) <= 8 && Math.abs(p.p2.idx - c.p2.idx) <= 8);
    if (dup) continue;
    picked.push(c);
    if (picked.length >= 4) break;
  }

  return {
    ok: true,
    best: picked[0],
    alternatives: picked.slice(1),
    allCount: candidates.length,
  };
}
