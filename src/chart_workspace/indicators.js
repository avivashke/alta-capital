// Chart Workspace indicator adapters.
//
// ALL indicator math lives in the shared library (src/indicators.js) — the
// single code path used by the strategies, the desks, the backtest/proof
// engine, the /api/indicators endpoint and both chart UIs. This module only
// converts the shared aligned arrays (null where undefined) into
// Lightweight-Charts { time, value } points. Do not re-implement math here.

import { sma, ema, vwap, bollinger, rsi, macd, stochastic, adx } from '../indicators.js';

function timeOf(c) {
  let t = c.t ?? c.time;
  if (typeof t === 'string') t = Math.floor(new Date(t).getTime() / 1000);
  else if (t > 1e11) t = Math.floor(t / 1000);
  return t;
}

function toPoints(candles, arr) {
  const out = [];
  for (let i = 0; i < candles.length; i++) {
    const v = arr[i];
    if (v == null || !Number.isFinite(v)) continue;
    out.push({ time: timeOf(candles[i]), value: Number(v.toFixed(2)) });
  }
  return out;
}

const closesOf = (candles) => candles.map((c) => Number(c.c ?? c.close));

export function calculateSMA(candles, period = 20) {
  return toPoints(candles, sma(closesOf(candles), period));
}

export function calculateEMA(candles, period = 20) {
  return toPoints(candles, ema(closesOf(candles), period));
}

export function calculateVWAP(candles) {
  return toPoints(candles, vwap(candles));
}

export function calculateBollinger(candles, period = 20, multiplier = 2) {
  const bb = bollinger(closesOf(candles), period, multiplier);
  return {
    upper: toPoints(candles, bb.upper),
    middle: toPoints(candles, bb.mid),
    lower: toPoints(candles, bb.lower),
  };
}

export function calculateRSI(candles, period = 14) {
  return toPoints(candles, rsi(closesOf(candles), period));
}

export function calculateMACD(candles, fast = 12, slow = 26, signal = 9) {
  const m = macd(closesOf(candles), fast, slow, signal);
  return {
    macdLine: toPoints(candles, m.line),
    signalLine: toPoints(candles, m.signal),
    histogram: toPoints(candles, m.hist).map((p) => ({
      ...p,
      color: p.value >= 0 ? 'rgba(16, 185, 129, 0.65)' : 'rgba(244, 63, 94, 0.65)',
    })),
  };
}

export function calculateStochastic(candles, period = 14, smoothK = 3, smoothD = 3) {
  const s = stochastic(candles, period, smoothK, smoothD);
  return { k: toPoints(candles, s.k), d: toPoints(candles, s.d) };
}

export function calculateADX(candles, period = 14) {
  return toPoints(candles, adx(candles, period));
}
