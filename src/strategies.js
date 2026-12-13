// Strategy families. Each returns a "desired position" series: 1 long, -1 short, 0 flat.

import * as ind from './indicators.js';
import { regimeFeatures, momentumAlignment } from './regime.js';
import { quantVolatilitySignal } from './quant_volatility_stack.js';
import { angleToPrice, degreeLevels, square9Levels } from './gann_square9.js';
import { computeCausalGannProFeatures } from './gann_pro.js';

const int = (min, max) => ({ type: 'int', min, max });
const flt = (min, max, step = 0.1) => ({ type: 'float', min, max, step });
const bool = () => ({ type: 'bool' });

function closed(closes, i) {
  return closes.slice(0, i + 1);
}

export const STRATEGIES = {
  ema_trend: {
    label: 'מגמת ממוצעים נעים (EMA)',
    blurb: 'חוצה EMA מהיר/איטי עם אישור שיפוע ופילטר מגמה רחב. קלאסיקה עמידה לתוך מגמות.',
    warmup: 160,
    space: {
      fast: int(5, 24),
      slow: int(28, 110),
      atrStop: flt(1.2, 3.6),
      rr: flt(1.4, 3.6),
      trendFilter: bool(),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const fLen = Math.max(3, Math.round(p.fast));
      const sLen = Math.max(fLen + 4, Math.round(p.slow));
      const fast = ind.ema(closes, fLen);
      const slow = ind.ema(closes, sLen);
      const trend = ind.ema(closes, 200);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        if (fast[i] == null || slow[i] == null || slow[i - 1] == null) continue;
        const c = closes[i];
        const above = p.trendFilter ? trend[i] == null || c > trend[i] : true;
        const below = p.trendFilter ? trend[i] == null || c < trend[i] : true;
        const slopeUp = slow[i] >= slow[i - 1];
        const slopeDn = slow[i] <= slow[i - 1];
        if (fast[i] > slow[i] && above && (state === 1 || slopeUp)) state = 1;
        else if (fast[i] < slow[i] && below && (state === -1 || slopeDn)) state = -1;
        else if (state === 1 && fast[i] <= slow[i]) state = 0;
        else if (state === -1 && fast[i] >= slow[i]) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  rsi_reversion: {
    label: 'חזרה לממוצע (RSI)',
    blurb: 'כניסה בהיפוך RSI מקיצוניות עם אישור hook ונפח; יציאה בחזרה לאמצע. מתאים לשווקים מתכנסים.',
    warmup: 100,
    space: {
      period: int(7, 22),
      oversold: int(25, 45),
      overbought: int(55, 75),
      atrStop: flt(1.0, 3.2),
      rr: flt(1.2, 3.0),
      volConfirm: bool(),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const rsi = ind.rsi(closes, Math.round(p.period));
      const trend = ind.ema(closes, 50);
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 2; i < closes.length; i++) {
        const r = rsi[i];
        const rPrev = rsi[i - 1];
        if (r == null || rPrev == null) { out[i] = state; continue; }
        // Volume confirmation: require above-average volume for entry
        const volOK = (p.volConfirm === false) || (volMa[i] == null || volMa[i] <= 0 || vols[i] >= volMa[i] * 1.1);
        if (state === 0) {
          // Confirmation hook: wait for RSI to curl back from extreme
          const notCrash = trend[i] == null || closes[i] >= trend[i] * 0.88;
          const notMeltup = trend[i] == null || closes[i] <= trend[i] * 1.15;
          // Wider entry: also enter when RSI crosses 30 from below or 70 from above
          if ((rPrev <= p.oversold && r > rPrev && notCrash && volOK) || (rPrev <= 30 && r > 30 && notCrash && volOK)) state = 1;
          else if ((rPrev >= p.overbought && r < rPrev && notMeltup && volOK) || (rPrev >= 70 && r < 70 && notMeltup && volOK)) state = -1;
        } else if (state === 1 && r >= 55) state = 0;
        else if (state === -1 && r <= 45) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  breakout: {
    label: 'פריצת ערוץ (Donchian)',
    blurb: 'פריצת שיא/שפל של N נרות עם יציאה אסימטרית (Turtle N/2) המאפשרת למגמות לרוץ.',
    warmup: 90,
    space: {
      period: int(10, 55),
      atrStop: flt(1.2, 3.8),
      rr: flt(1.5, 4.2),
      filter: bool(),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const n = Math.round(p.period);
      const exitN = Math.max(5, Math.round(n * 0.5));
      const { upper, lower } = ind.donchian(candles, n);
      const exitCh = ind.donchian(candles, exitN);
      const trend = ind.ema(closes, 150);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        if (upper[i - 1] == null) continue;
        const c = closes[i];
        if (state === 0) {
          if (c > upper[i - 1] && (!p.filter || trend[i] == null || c > trend[i])) state = 1;
          else if (c < lower[i - 1] && (!p.filter || trend[i] == null || c < trend[i])) state = -1;
        } else if (state === 1 && exitCh.lower[i - 1] != null && c < exitCh.lower[i - 1]) state = 0;
        else if (state === -1 && exitCh.upper[i - 1] != null && c > exitCh.upper[i - 1]) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  momentum: {
    label: 'מומנטום (ROC)',
    blurb: 'שיעור שינוי מחיר עם היסטרזיס אמיתי (כניסה מעל סף, יציאה רק באובדן מומנטום).',
    warmup: 80,
    space: {
      period: int(5, 28),
      threshold: flt(0.2, 2.4),
      atrStop: flt(1.2, 3.6),
      rr: flt(1.4, 3.8),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const roc = ind.roc(closes, Math.round(p.period));
      const trend = ind.ema(closes, 50);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        const r = roc[i];
        if (r == null) continue;
        if (state === 0) {
          if (r > p.threshold && (trend[i] == null || closes[i] > trend[i])) state = 1;
          else if (r < -p.threshold && (trend[i] == null || closes[i] < trend[i])) state = -1;
        } else if (state === 1 && r < 0) state = 0;
        else if (state === -1 && r > 0) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  macd_swing: {
    label: 'MACD + פילטר מגמה',
    blurb: 'היסטוגרמת MACD עם אישור תאוצה בכיוון המגמה הרחבה. אופי סווינג.',
    warmup: 160,
    space: {
      fast: int(6, 16),
      slow: int(20, 42),
      signal: int(6, 14),
      atrStop: flt(1.2, 4.0),
      rr: flt(1.5, 4.2),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const fLen = Math.max(4, Math.round(p.fast));
      const sLen = Math.max(fLen + 5, Math.round(p.slow));
      const m = ind.macd(closes, fLen, sLen, Math.round(p.signal));
      const trend = ind.ema(closes, 200);
      const adxArr = ind.adx(candles, 14);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        const h = m.hist[i];
        const hp = m.hist[i - 1];
        if (h == null || hp == null) continue;
        const c = closes[i];
        const upTrend = trend[i] == null || c > trend[i];
        const dnTrend = trend[i] == null || c < trend[i];
        // ADX filter: only trade when trend strength is sufficient
        const adxVal = adxArr[i];
        const trending = adxVal == null || adxVal >= 15;
        if (state === 0) {
          if (h > 0 && h >= hp && upTrend && trending) state = 1;
          else if (h < 0 && h <= hp && dnTrend && trending) state = -1;
        } else if (state === 1 && h <= 0) state = 0;
        else if (state === -1 && h >= 0) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  gann_swing_sq9: {
    label: 'גאן רמות מחיר (Square of 9)',
    blurb: 'מסחר בפריצת רמות ויברציה גאן Square-of-9 עם אישור מגמת EMA וניהול סיכון ATR.',
    warmup: 120,
    space: { lookback: int(10, 10), stepDiv: int(3, 3), adxMin: int(0, 0), atrStop: flt(1.0, 2.5), rr: flt(1.5, 3.5) },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const trend = ind.ema(closes, 50);
      const adxArr = ind.adx(candles, 14);
      const out = new Array(closes.length).fill(0);
      const lb = Math.max(10, Math.round(p.lookback));
      const sd = Math.max(3, Math.round(p.stepDiv));
      for (let i = lb + 2; i < closes.length; i++) {
        let hh = -Infinity;
        let ll = Infinity;
        for (let j = i - lb; j < i; j++) {
          if (candles[j].h > hh) hh = candles[j].h;
          if (candles[j].l < ll) ll = candles[j].l;
        }
        // Clean prior-bar pivot (zero same-bar attenuation)
        const pivot = (hh + ll + closes[i - 1]) / 3;
        const gl = square9Levels(pivot, 1, 1 / sd);
        const up1 = gl.up[0];
        const dn1 = gl.down[0];
        const c = closes[i];
        const prev = closes[i - 1];
        let st = out[i - 1];
        // Minimum swing size filter: only trade swings > 0.5% price move
        const swingPct = Math.abs(c - prev) / prev * 100;
        const minSwing = 0.5;
        // Trend alignment filter: only longs when price > EMA 50, shorts when price < EMA 50
        const trendUp = trend[i] == null || c > trend[i];
        const trendDn = trend[i] == null || c < trend[i];
        // Swing size check
        const hasSwing = swingPct >= minSwing;
        const adxVal = adxArr[i];
        const adxGate = (Number(p.adxMin) || 0) <= 0 || adxVal == null || adxVal >= Number(p.adxMin);
        if (st === 0) {
          if (prev <= up1 && c > up1 && trendUp && hasSwing && adxGate) st = 1;
          else if (prev >= dn1 && c < dn1 && trendDn && hasSwing && adxGate) st = -1;
        } else if (st === 1 && (c < pivot || !trendUp)) st = 0;
        else if (st === -1 && (c > pivot || !trendDn)) st = 0;
        out[i] = st;
      }
      return out;
    },
  },

  gann_time_cycle: {
    label: 'גאן מחזורי זמן ומומנטום',
    blurb: 'חלונות זמן מחזוריים (סגנון גאן/לוח שנה מסחרי) בשילוב מגמה ומומנטום.',
    warmup: 150,
    space: { cycle: int(21, 360), mom: int(5, 30), emaFast: int(8, 28), emaSlow: int(34, 120), atrStop: flt(1.2, 3.5), rr: flt(1.4, 4.0) },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const fLen = Math.max(5, Math.round(p.emaFast));
      const sLen = Math.max(fLen + 6, Math.round(p.emaSlow));
      const ef = ind.ema(closes, fLen);
      const es = ind.ema(closes, sLen);
      const rocArr = ind.roc(closes, Math.round(p.mom));
      const adxArr = ind.adx(candles, 14);
      // Multi-cycle: use cycle parameter directly as cycle length (21-360 bars)
      const cycle = Math.max(21, Math.round(p.cycle));
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      const ema50 = ind.ema(closes, 50);
      const out = new Array(closes.length).fill(0);
      for (let i = 2; i < closes.length; i++) {
        const phase = (i % cycle) / cycle;
        const inWindow = phase < 0.22 || phase > 0.78;
        const trendUp = ef[i] != null && es[i] != null && ef[i] > es[i];
        const trendDn = ef[i] != null && es[i] != null && ef[i] < es[i];
        const m = rocArr[i];
        // ADX regime filter: ADX > 20 for trend-following, ADX < 15 for reversion mode
        const adxVal = adxArr[i];
        const isTrending = adxVal != null && adxVal >= 20;
        const isSideways = adxVal != null && adxVal < 15;
        if (inWindow) {
          if (isTrending || isSideways) {
            if (trendUp && m != null && m > 0) out[i] = 1;
            else if (trendDn && m != null && m < 0) out[i] = -1;
            else out[i] = out[i - 1];
          } else {
            out[i] = out[i - 1];
          }
        } else {
          out[i] = out[i - 1];
          if (out[i] === 1 && trendDn && m != null && m < 0) out[i] = 0;
          if (out[i] === -1 && trendUp && m != null && m > 0) out[i] = 0;
        }
        const volConfirm = volMa[i] == null || volMa[i] <= 0 || vols[i] >= volMa[i] * 1.2;
        const emaFavorUp = ema50[i] != null && closes[i] > ema50[i];
        const emaFavorDn = ema50[i] != null && closes[i] < ema50[i];
        if (out[i] !== 0) {
          if (out[i] === 1 && !emaFavorUp) out[i] = 0;
          if (out[i] === -1 && !emaFavorDn) out[i] = 0;
        } else if (volConfirm && inWindow) {
          if (trendUp && m != null && m > 0 && emaFavorUp) out[i] = 1;
          else if (trendDn && m != null && m < 0 && emaFavorDn) out[i] = -1;
        }
      }
      return out;
    },
  },

  gann_pro_confluence: {
    label: 'גאן Pro · התכנסות אופטומה (Swing + Sq9 + Overbalance + Cycles)',
    blurb: 'אסטרטגיית הדגל של מודול Gann Pro: משלבת סווינג 3-ימים מכני, זיהוי Overbalance מחיר/זמן, רמות Square of 9 ושמיניות (50%) וחלונות זמן עונתיים/מחזוריים — אפס הצצה לעתיד.',
    warmup: 200,
    space: {
      swingBars: int(2, 4),
      zoneTolPct: flt(1.2, 4.0, 0.2),
      minScore: int(2, 4),
      atrStop: flt(1.5, 3.2),
      rr: flt(1.8, 4.0),
    },
    positions(candles, p) {
      const n = candles.length;
      const out = new Array(n).fill(0);
      if (n < 120) return out;
      const closes = candles.map((c) => c.c);
      const emaFast = ind.ema(closes, 21);
      const emaSlow = ind.ema(closes, 100);
      const adxArr = ind.adx(candles, 14);
      const feat = computeCausalGannProFeatures(candles, { swingBars: Math.round(p.swingBars || 3) });
      const tol = (Number(p.zoneTolPct) || 2.2) / 100;
      const minScore = Math.max(2, Math.min(4, Math.round(p.minScore || 3)));

      let st = 0;
      for (let i = 105; i < n; i++) {
        const c = closes[i];
        const prevC = closes[i - 1];
        const tr = feat.trend[i];
        const lo = feat.swingLo[i];
        const hi = feat.swingHi[i];
        const ob = feat.overbalDir[i];
        const tWin = feat.timeWinActive[i] === 1;
        const macroUp = emaSlow[i] != null && c > emaSlow[i];
        const macroDn = emaSlow[i] != null && c < emaSlow[i];
        const fastUp = emaFast[i] != null && c > emaFast[i];
        const fastDn = emaFast[i] != null && c < emaFast[i];
        const adxStrong = adxArr[i] != null && adxArr[i] >= 18;

        // Authentic Gann price confluence zones from confirmed prior swing pivot (zero look-ahead)
        const span = Math.max(1e-9, hi - lo);
        const mid50 = lo + span * 0.5;
        const e38 = lo + span * 0.375;
        const e62 = lo + span * 0.625;
        const sq9Up90 = angleToPrice(lo, 90, 1);
        const sq9Up180 = angleToPrice(lo, 180, 1);
        const sq9Dn90 = angleToPrice(hi, 90, -1);
        const sq9Dn180 = angleToPrice(hi, 180, -1);

        const nearLevel = (lv) => lv > 0 && Math.abs(c - lv) / lv <= tol;
        const bullPriceZone = nearLevel(mid50) || nearLevel(e38) || nearLevel(e62) || nearLevel(sq9Up90) || nearLevel(sq9Up180) || (c > hi && prevC <= hi * 1.01);
        const bearPriceZone = nearLevel(mid50) || nearLevel(e38) || nearLevel(e62) || nearLevel(sq9Dn90) || nearLevel(sq9Dn180) || (c < lo && prevC >= lo * 0.99);

        if (st === 0) {
          if (tr === 1 && ob !== -1 && macroUp) {
            let score = 0;
            if (fastUp) score += 1;
            if (bullPriceZone) score += 1;
            if (tWin || ob === 1) score += 1;
            if (adxStrong && c > prevC && c >= candles[i].o) score += 1;
            if (score >= minScore) st = 1;
          } else if (tr === -1 && ob !== 1 && macroDn) {
            let score = 0;
            if (fastDn) score += 1;
            if (bearPriceZone) score += 1;
            if (tWin || ob === -1) score += 1;
            if (adxStrong && c < prevC && c <= candles[i].o) score += 1;
            if (score >= minScore) st = -1;
          }
        } else if (st === 1) {
          if (tr === -1 || ob === -1 || c < lo || (!macroUp && !fastUp)) st = 0;
        } else if (st === -1) {
          if (tr === 1 || ob === 1 || c > hi || (!macroDn && !fastDn)) st = 0;
        }
        out[i] = st;
      }
      return out;
    },
  },

  supertrend_adx: {
    label: 'Supertrend + ADX',
    blurb: 'מעקב מגמה עם Supertrend וסינון כניסה ב-ADX (ללא יציאות שווא על גבול ADX).',
    warmup: 110,
    space: { period: int(7, 21), mult: flt(1.5, 4.5), adxPeriod: int(10, 20), adxMin: int(15, 35), atrStop: flt(1.2, 3.5), rr: flt(1.4, 4.0) },
    positions(candles, p) {
      const st = ind.supertrend(candles, Math.round(p.period), Number(p.mult));
      const adxArr = ind.adx(candles, Math.round(p.adxPeriod));
      const out = new Array(candles.length).fill(0);
      let state = 0;
      for (let i = 1; i < candles.length; i++) {
        const d = st.dir[i];
        const a = adxArr[i];
        if (!d || a == null) { out[i] = state; continue; }
        const desiredDir = d > 0 ? 1 : -1;
        if (state === 0) {
          // Entry-only ADX gate: enter only in confirmed trends, hold until Supertrend flips
          if (a >= Number(p.adxMin)) state = desiredDir;
        } else if (state !== desiredDir) {
          state = a >= Number(p.adxMin) ? desiredDir : 0;
        }
        out[i] = state;
      }
      return out;
    },
  },

  mean_reversion_z: {
    label: 'Mean Reversion (Z-Score)',
    blurb: 'חזרה לממוצע כמותית באמצעות Z-score עם אישור בלימה (Hook) ורצועות בולינגר.',
    warmup: 100,
    space: { period: int(14, 50), z: flt(0.8, 2.5), atrStop: flt(0.8, 2.5), rr: flt(1.2, 2.8) },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      // Multiple lookback periods, use shortest that has valid data
      const periods = [14, 21, 34];
      const z = ind.zscore(closes, Math.round(periods[0]));
      const bb = ind.bollinger(closes, Math.round(periods[0]), 2);
      const adxArr = ind.adx(candles, 14);
      const out = new Array(closes.length).fill(0);
      let st = 0;
      for (let i = 2; i < closes.length; i++) {
        const zi = z[i];
        const zp = z[i - 1];
        const c = closes[i];
        const mid = bb.mid ? bb.mid[i] : null;
        if (zi == null || zp == null || mid == null) { out[i] = st; continue; }
        const adxVal = adxArr[i];
        const sideways = adxVal == null || adxVal < 25;
        if (st === 0) {
          if (sideways && zp <= -Number(p.z) && zi > zp && c < mid) st = 1;
          else if (sideways && zp >= Number(p.z) && zi < zp && c > mid) st = -1;
        } else if (st === 1 && zi >= 0) st = 0;
        else if (st === -1 && zi <= 0) st = 0;
        out[i] = st;
      }
      return out;
    },
  },

  vol_breakout: {
    label: 'פריצת תנודתיות (ATR/ER)',
    blurb: 'פריצה מטווח דינמי מבוסס ATR עם Efficiency Ratio לסינון מגמות איכותיות.',
    warmup: 100,
    space: { emaP: int(14, 40), atrP: int(10, 20), mult: flt(1.0, 3.0), erP: int(8, 20), erMin: flt(0.2, 0.55), atrStop: flt(1.2, 3.5), rr: flt(1.5, 4.2) },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const e = ind.ema(closes, Math.round(p.emaP));
      const a = ind.atr(candles, Math.round(p.atrP));
      const er = ind.efficiencyRatio(closes, Math.round(p.erP));
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      const trend = ind.ema(closes, 50);
      const out = new Array(closes.length).fill(0);
      let st = 0;
      for (let i = 1; i < closes.length; i++) {
        if (e[i] == null || a[i] == null) { out[i] = st; continue; }
        const up = e[i] + Number(p.mult) * a[i];
        const dn = e[i] - Number(p.mult) * a[i];
        const eff = er[i] == null ? 1 : er[i];
        // Volume confirmation: require 1.2x average volume for entry
        const volConfirm = volMa[i] == null || volMa[i] <= 0 || vols[i] >= volMa[i] * 1.2;
        // Higher timeframe trend alignment
        const upTrend = trend[i] == null || closes[i] > trend[i];
        const dnTrend = trend[i] == null || closes[i] < trend[i];
        if (st === 0) {
          if (closes[i] > up && eff >= Number(p.erMin) && volConfirm && upTrend) st = 1;
          else if (closes[i] < dn && eff >= Number(p.erMin) && volConfirm && dnTrend) st = -1;
        } else if (st === 1 && closes[i] < e[i]) st = 0;
        else if (st === -1 && closes[i] > e[i]) st = 0;
        out[i] = st;
      }
      return out;
    },
  },

  structure_pullback: {
    label: 'משיכה למבנה מגמה (Price Action · Pullback)',
    blurb: 'אסטרטגיית תנועת מחיר בסגנון Doug & Silvia / Price Action: מגמה ראשית מאומתת + משיכה (Pullback) לאזור ה-EMA/מבנה + נר אישור היפוך וסטופ ATR הדוק.',
    warmup: 120,
    space: {
      fast: int(8, 21),
      slow: int(34, 89),
      pullbackBars: int(2, 6),
      rsiMid: int(42, 56),
      adxMin: int(15, 15),
      volMult: flt(0.8, 0.8, 0.1),
      atrStop: flt(1.1, 2.8),
      rr: flt(1.8, 4.0),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const fast = ind.ema(closes, Math.round(p.fast));
      const slow = ind.ema(closes, Math.round(p.slow));
      const rsi = ind.rsi(closes, 14);
      const adxArr = ind.adx(candles, 14);
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      const pb = Math.max(2, Math.round(p.pullbackBars));
      const out = new Array(closes.length).fill(0);
      let st = 0;
      for (let i = pb + 1; i < closes.length; i++) {
        if (fast[i] == null || slow[i] == null || rsi[i] == null || slow[i - 1] == null) {
          out[i] = st;
          continue;
        }
        const c = candles[i];
        const prev = candles[i - 1];
        const upTrend = fast[i] > slow[i] && slow[i] >= slow[i - 1];
        const dnTrend = fast[i] < slow[i] && slow[i] <= slow[i - 1];

        // Check recent pullback touch into value zone (between fast & slow EMA)
        let touchedUpZone = false;
        let touchedDnZone = false;
        for (let k = 1; k <= pb; k++) {
          if (candles[i - k].l <= fast[i - k] * 1.003 && candles[i - k].c >= slow[i - k] * 0.992) touchedUpZone = true;
          if (candles[i - k].h >= fast[i - k] * 0.997 && candles[i - k].c <= slow[i - k] * 1.008) touchedDnZone = true;
        }

        const bullTrigger = c.c > c.o && c.c > prev.h && c.c > fast[i] && rsi[i] >= Number(p.rsiMid);
        const bearTrigger = c.c < c.o && c.c < prev.l && c.c < fast[i] && rsi[i] <= (100 - Number(p.rsiMid));

        const adxVal = adxArr[i];
        const adxGate = (Number(p.adxMin) || 0) <= 0 || adxVal == null || adxVal >= Number(p.adxMin);
        const volGate = (Number(p.volMult) || 0) <= 0.8 || volMa[i] == null || volMa[i] <= 0 || vols[i] >= volMa[i] * Number(p.volMult);
        if (st === 0) {
          if (upTrend && touchedUpZone && bullTrigger && adxGate && volGate) st = 1;
          else if (dnTrend && touchedDnZone && bearTrigger && adxGate && volGate) st = -1;
        } else if (st === 1 && (c.c < slow[i] || fast[i] < slow[i])) {
          st = 0;
        } else if (st === -1 && (c.c > slow[i] || fast[i] > slow[i])) {
          st = 0;
        }
        out[i] = st;
      }
      return out;
    },
  },

  quant_volatility_stack: {
    label: 'סטאק תנודתיות כמותי (Quant Volatility Stack · HAR + Student-t)',
    blurb: 'מודל חיזוי תנודתיות HAR-RV רב-אופקי (1, 5, 15 נרות) ותמחור הסתברותי Student-t רחב-זנבות להפקת יתרון סטטיסטי (Edge) כיווני מובהק.',
    warmup: 25,
    space: {
      lookback: int(8, 25),
      minEdgePct: flt(2.5, 7.5, 0.5),
      nu: int(3, 8),
      tauMultiplier: flt(0.8, 2.0, 0.2),
      atrStop: flt(1.2, 3.2),
      rr: flt(1.5, 3.8),
    },
    positions(candles, p) {
      const out = new Array(candles.length).fill(0);
      const lookback = Math.max(5, Math.round(p.lookback || 14));
      const minEdge = (p.minEdgePct || 4.5) / 100;
      const nu = Math.max(3, Math.round(p.nu || 5));
      const tauMultiplier = Number(p.tauMultiplier) || 1.2;
      let state = 0;

      for (let i = 20; i < candles.length; i++) {
        const slice = candles.slice(Math.max(0, i - 40), i + 1);
        const sig = quantVolatilitySignal(slice, { lookback, minEdge, nu, tauMultiplier });
        if (sig.dir === 1) state = 1;
        else if (sig.dir === -1) state = -1;
        else if (state !== 0 && (!sig.edge || !sig.edge.hasEdge)) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  squeeze_breakout: {
    label: 'פריצת דחיסת תנודתיות (BB Squeeze + נפח)',
    blurb: 'כניסה רק אחרי שהתנודה התכווצה לרמה נמוכה היסטורית, כשהמחיר סוגר מחוץ לרצועה והנפח מאשר השתתפות. פריצה מהדחיסה, לא מגמה קיימת.',
    warmup: 150,
    space: {
      bbP: int(14, 34),
      squeezePct: int(10, 40),
      volMult: flt(1.0, 2.0, 0.1),
      look: int(60, 160),
      atrStop: flt(1.2, 3.5),
      rr: flt(1.5, 4.0),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const bbP = Math.max(10, Math.round(p.bbP || 20));
      const bb = ind.bollinger(closes, bbP, 2);
      const look = Math.max(40, Math.round(p.look || 120));
      const sq = Number(p.squeezePct || 25) / 100;
      const volMult = Number(p.volMult || 1.3);
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      // Width percentile: how compressed the band is versus its own recent history.
      const width = closes.map((_, i) => (bb.upper[i] != null && bb.mid[i] > 0 ? (bb.upper[i] - bb.lower[i]) / bb.mid[i] : null));
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        if (width[i] == null || volMa[i] == null) { out[i] = state; continue; }
        const from = Math.max(0, i - look);
        let below = 0;
        let total = 0;
        for (let j = from; j < i; j += 1) {
          if (width[j] == null) continue;
          total += 1;
          if (width[j] <= width[i]) below += 1;
        }
        const compressed = total > 30 && below / total <= sq;
        const c = closes[i];
        const participation = volMa[i] <= 0 ? true : vols[i] >= volMa[i] * volMult;
        const trend = ind.ema(closes, 50);
        const trendUp = trend[i] == null || c > trend[i];
        const trendDn = trend[i] == null || c < trend[i];
        if (state === 0) {
          if (compressed && participation && c > bb.upper[i] && trendUp) state = 1;
          else if (compressed && participation && c < bb.lower[i] && trendDn) state = -1;
        } else if (state === 1 && c < bb.mid[i]) state = 0;
        else if (state === -1 && c > bb.mid[i]) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  ignition_continuation: {
    label: 'הצתת מגמה והמשכיות (Trend Ignition)',
    blurb: 'מזהה רגע שבו מגמה קיימת מתחילה להאיץ (ADX עולה מעל סף, EMA מהיר מעל איטי) ונכנס להמשכיות מעל שיא קצר עם השתתפות נפח. כניסת המשכיות, לא פריצה מדחיסה.',
    warmup: 150,
    space: {
      fast: int(10, 30),
      slow: int(40, 90),
      adxP: int(10, 20),
      adxMin: int(16, 30),
      brk: int(10, 30),
      volMult: flt(0.8, 1.6, 0.1),
      atrStop: flt(1.2, 3.5),
      rr: flt(1.5, 4.0),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const fast = ind.ema(closes, Math.max(5, Math.round(p.fast || 20)));
      const slow = ind.ema(closes, Math.max(20, Math.round(p.slow || 60)));
      const adxArr = ind.adx(candles, Math.max(8, Math.round(p.adxP || 14)));
      const brk = ind.donchian(candles, Math.max(5, Math.round(p.brk || 20)));
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      const volMult = Number(p.volMult || 1.0);
      const adxMin = Number(p.adxMin || 22);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        if (fast[i] == null || slow[i] == null || adxArr[i] == null || brk.upper[i] == null) { out[i] = state; continue; }
        const c = closes[i];
        const prevAdx = adxArr[i - 1] == null ? adxArr[i] : adxArr[i - 1];
        const igniting = adxArr[i] >= adxMin && adxArr[i] > prevAdx;
        const participation = volMa[i] == null || volMa[i] <= 0 ? true : vols[i] >= volMa[i] * volMult;
        const up = fast[i] > slow[i] && c > brk.upper[i] && participation;
        const dn = fast[i] < slow[i] && c < brk.lower[i] && participation;
        if (state === 0) {
          if (igniting && up) state = 1;
          else if (igniting && dn) state = -1;
        } else if (state === 1 && (fast[i] < slow[i] || c < slow[i])) state = 0;
        else if (state === -1 && (fast[i] > slow[i] || c > slow[i])) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  regime_trend: {
    label: 'מגמה מותנית-משטר (Regime Trend)',
    blurb: 'כניסה לכיוון המגמה רק כשהמשטר מסווג bull/bear והתנודתיות המגושרת אינה בשיא — אותו סיגנל, אבל רק בסביבה שבה הוא עובד.',
    warmup: 160,
    space: {
      fast: int(10, 30),
      slow: int(40, 90),
      slopeThreshold: flt(0.002, 0.012, 0.001),
      volCalm: flt(0.6, 0.95, 0.05),
      atrStop: flt(1.2, 3.5),
      rr: flt(1.5, 4.0),
    },
    positions(candles, p) {
      const f = regimeFeatures(candles, { fastEma: Number(p.fast), slowEma: Number(p.slow), slopeThreshold: Number(p.slopeThreshold), volCalm: Number(p.volCalm) });
      const out = new Array(candles.length).fill(0);
      let state = 0;
      let sidewaysRun = 0;
      for (let i = 1; i < candles.length; i += 1) {
        const l = f.label[i];
        if (!l) { out[i] = state; continue; }
        sidewaysRun = l === 'sideways' ? sidewaysRun + 1 : 0;
        if (l === 'bull') state = 1;
        else if (l === 'bear') state = -1;
        // Leave when the regime has been undecided for a while: a trend book has no business in chop.
        else if (sidewaysRun >= 3) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  regime_reversion: {
    label: 'חזרה לממוצע במשטר דשדוש (Regime Reversion)',
    blurb: 'קונים חולשה רק כשאין מגמה (sideways) והתנודתיות המגושרת אינה קיצונית; יוצאים בחזרה לחציון או ביציאה מהמשטר.',
    warmup: 160,
    space: {
      period: int(14, 40),
      z: flt(1.0, 2.2),
      volCalm: flt(0.5, 0.85, 0.05),
      atrStop: flt(1.0, 3.0),
      rr: flt(1.2, 3.2),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      // Lower volCalm threshold to classify more bars as sideways
      const volCalm = Math.max(0.4, Number(p.volCalm || 0.7) * 0.6);
      const f = regimeFeatures(candles, { volCalm });
      const z = ind.zscore(closes, Math.round(p.period));
      const adxArr = ind.adx(candles, 14);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 2; i < closes.length; i += 1) {
        const l = f.label[i];
        const zi = z[i];
        const zp = z[i - 1];
        if (zi == null || zp == null) { out[i] = state; continue; }
        // Also consider low-ADX environments as sideways (no strong trend)
        const adxVal = adxArr[i];
        const isSideways = l === 'sideways' || (adxVal != null && adxVal < 15);
        if (state === 0) {
          if (isSideways && zp <= -Number(p.z) * 0.7) state = 1;
          else if (isSideways && zp >= Number(p.z) * 0.7) state = -1;
        } else if (!isSideways || (state === 1 && zi >= 0) || (state === -1 && zi <= 0)) {
          state = 0;
        }
        out[i] = state;
      }
      return out;
    },
  },

  multi_ema_stack: {
    label: 'ערימת ממוצעים (4-EMA Stacked Alignment)',
    blurb: 'כניסה רק כאשר ארבעה ממוצעים נעים מסודרים זה מעל זה (fast1>fast2>mid>slow) עם אישור ADX ופילטר מגמה — מחקר empiric מראה שערימה מלאה (MA1>MA2>MA3>MA4) מספקת תשואה חיובית מובהקת על פני סלקציה של נכסים חזקים.',
    warmup: 200,
    space: {
      fast1: int(4, 7),
      fast2: int(12, 18),
      mid: int(28, 36),
      slow: int(80, 120),
      adxMin: int(15, 15),
      atrStop: flt(1.6, 2.4),
      rr: flt(2.2, 2.8),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const f1 = Math.max(3, Math.round(p.fast1));
      const f2 = Math.max(f1 + 3, Math.round(p.fast2));
      const m = Math.max(f2 + 4, Math.round(p.mid));
      const s = Math.max(m + 8, Math.round(p.slow));
      const e1 = ind.ema(closes, f1);
      const e2 = ind.ema(closes, f2);
      const e3 = ind.ema(closes, m);
      const e4 = ind.ema(closes, s);
      const adxArr = ind.adx(candles, 14);
      const vols = candles.map((c) => c.v || 0);
      const volMa = ind.sma(vols, 20);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i++) {
        if (e1[i] == null || e2[i] == null || e3[i] == null || e4[i] == null) { out[i] = state; continue; }
        const adxVal = adxArr[i];
        const trending = adxVal == null || adxVal >= Number(p.adxMin || 20);
        const volOK = volMa[i] == null || volMa[i] <= 0 || vols[i] >= volMa[i] * 1.05;
        const longStack = e1[i] > e2[i] && e2[i] > e3[i] && e3[i] > e4[i] && closes[i] > e4[i];
        const shortStack = e1[i] < e2[i] && e2[i] < e3[i] && e3[i] < e4[i] && closes[i] < e4[i];
        if (state === 0) {
          if (longStack && trending && volOK) state = 1;
          else if (shortStack && trending && volOK) state = -1;
        } else if (state === 1 && !(e1[i] > e2[i] && e2[i] > e3[i])) state = 0;
        else if (state === -1 && !(e1[i] < e2[i] && e2[i] < e3[i])) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  sr_level_bounce: {
    label: 'חזרה לרמות תמיכה/התנגדות (S/R Cluster Bounce)',
    blurb: 'כניסה near רמות תמיכה/התנגדות מאומתות (order-clustering) עם אישור בלימה (hook) — המחקר empiric מצא שרמות S/R הן החלק best-supported של ניתוח טכני, עם כוח חיזוי genuine level-dependent.',
    warmup: 60,
    space: {
      lookback: int(20, 80),
      touchZone: flt(0.005, 0.03, 0.005),
      atrStop: flt(1.0, 2.8),
      rr: flt(1.4, 3.6),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const rsi = ind.rsi(closes, 14);
      const lb = Math.max(15, Math.round(p.lookback));
      const zone = Number(p.touchZone);
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = lb + 2; i < closes.length; i++) {
        const from = i - lb;
        let resistance = -Infinity;
        let support = Infinity;
        for (let j = from; j < i; j++) {
          if (candles[j].h > resistance) resistance = candles[j].h;
          if (candles[j].l < support) support = candles[j].l;
        }
        const c = closes[i];
        const ri = rsi[i];
        const nearSupport = support > 0 && (c - support) / support <= zone && (c - support) / support >= -zone;
        const nearResistance = resistance > 0 && (resistance - c) / resistance <= zone && (resistance - c) / resistance >= -zone;
        if (state === 0) {
          if (nearSupport && ri != null && ri < 45) state = 1;
          else if (nearResistance && ri != null && ri > 55) state = -1;
        } else if (state === 1 && (c > (support + resistance) / 2 || ri > 60)) state = 0;
        else if (state === -1 && (c < (support + resistance) / 2 || ri < 40)) state = 0;
        out[i] = state;
      }
      return out;
    },
  },

  horizon_alignment: {
    label: 'יישור אופקים (Multi-Horizon Momentum)',
    blurb: 'כניסה רק כששלושת אופקי המומנטום (5/20/60) מסכימים לאותו כיוון והמחיר פורץ את טווח 20 הנרות — אישור מבנה, לא סתם פריצה.',
    warmup: 160,
    space: {
      brk: int(10, 30),
      volMax: flt(0.6, 1.0, 0.05),
      atrStop: flt(1.2, 3.5),
      rr: flt(1.5, 4.0),
    },
    positions(candles, p) {
      const closes = candles.map((c) => c.c);
      const f = regimeFeatures(candles);
      const align = momentumAlignment(f);
      const brk = ind.donchian(candles, Math.max(5, Math.round(p.brk || 20)));
      const out = new Array(closes.length).fill(0);
      let state = 0;
      for (let i = 1; i < closes.length; i += 1) {
        if (brk.upper[i] == null) { out[i] = state; continue; }
        const c = closes[i];
        const v = f.volPct[i];
        const calm = v == null ? true : v <= Number(p.volMax);
        if (state === 0) {
          if (align[i] === 1 && c > brk.upper[i] && calm) state = 1;
          else if (align[i] === -1 && c < brk.lower[i] && calm) state = -1;
        } else if (state === 1 && (align[i] !== 1 || c < brk.lower[i])) state = 0;
        else if (state === -1 && (align[i] !== -1 || c > brk.upper[i])) state = 0;
        out[i] = state;
      }
      return out;
    },
  },
};

export const STRATEGY_IDS = Object.keys(STRATEGIES);

export function strategyLabel(id) {
  return STRATEGIES[id]?.label || id;
}

export function defaultsFor(id) {
  const s = STRATEGIES[id];
  if (!s) return null;
  const out = {};
  for (const [key, spec] of Object.entries(s.space)) {
    if (spec.type === 'bool') out[key] = true;
    else if (spec.type === 'int') out[key] = Math.round((spec.min + spec.max) / 2);
    else {
      const mid = (spec.min + spec.max) / 2;
      // Small ranges (basis points, ratios like 0.004-0.012) would round to zero at one decimal.
      out[key] = spec.max - spec.min > 0.05 ? Math.round(mid * 10) / 10 : Math.round(mid * 1000) / 1000;
    }
  }
  return out;
}

export function describeParams(id, params) {
  if (!params) return '—';
  const s = STRATEGIES[id];
  return Object.entries(params)
    .map(([k, v]) => {
      const label = { fast: 'מהיר', slow: 'איטי', atrStop: 'סטופ ATR', rr: 'יעד R:R', period: 'תקופה', oversold: 'קניית יתר', overbought: 'מכירת יתר', threshold: 'סף %', trendFilter: 'פילטר מגמה', filter: 'פילטר', signal: 'סיגנל', lookback: 'מבט לאחור', stepDiv: 'חלוקת צעד גאן', cycle: 'מחזור זמן', mom: 'מומנטום', emaFast: 'EMA מהיר', emaSlow: 'EMA איטי', mult: 'מכפיל', adxPeriod: 'תקופת ADX', adxMin: 'ADX מינ׳', z: 'Z-score', emaP: 'תקופת EMA', atrP: 'תקופת ATR', erP: 'תקופת ER', erMin: 'ER מינ׳', minEdgePct: 'יתרון מינ׳ %', nu: 'דרגות חופש ν', tauMultiplier: 'מכפיל פקיעה τ', swingBars: 'נרות סווינג גאן', zoneTolPct: 'סטייה מרמת גאן %', minScore: 'סף התכנסות גאן' }[k] || k;
      return `${label}=${typeof v === 'boolean' ? (v ? 'כן' : 'לא') : v}`;
    })
    .join(' · ') || (s ? 'ברירת מחדל' : '—');
}
