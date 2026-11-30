// Build and rank books on the training slice only.
// Legs are scored by their own training-slice Sharpe, the surviving legs are combined into one
// account, and the account is vol-targeted so a 10% drawdown limit is a real constraint.
import fs from 'node:fs';
import path from 'node:path';
import { getCandles } from '../../src/market.js';
import { defaultsFor } from '../../src/strategies.js';
import { precomputeLegs, firmCfgFor, bookWindow, auditBookChallenges } from '../../src/book_challenge.js';
import { PROP_FIRM_PROFILES } from '../../src/nostro.js';
import { BARS_PER_YEAR } from '../../src/config.js';

const CACHE = '/tmp/alta-nostro/books';
fs.mkdirSync(CACHE, { recursive: true });
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? 'true'];
}));

const BARS = Number(args.bars || 12000);
const TF = args.tf || '4h';
const SYMBOLS = (args.symbols || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT').split(',');
const STRATS = (args.strategies || 'ema_trend,supertrend_adx,gann_swing_sq9,breakout,structure_pullback,vol_breakout,macd_swing,momentum').split(',');
const HOLD = args.holdout === 'true';

async function load(symbol, tf) {
  const file = path.join(CACHE, `${symbol}-${tf}-${BARS}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const candles = await getCandles(symbol, tf, { limit: BARS, force: true });
  const clean = candles.filter((c) => c && typeof c.c === 'number' && Number.isFinite(c.c));
  fs.writeFileSync(file, JSON.stringify(clean));
  return clean;
}

const candlesBySymbol = {};
for (const s of SYMBOLS) candlesBySymbol[s] = await load(s, TF);
const lengths = SYMBOLS.map((s) => candlesBySymbol[s].length);
const shortest = Math.min(...lengths);
const split = Math.floor(shortest * 0.7);
const firm = PROP_FIRM_PROFILES.find((f) => f.id === (args.firm || 'ftmo'));
const baseCfg = { capital: 100000, feeRate: 0.0004, makerFee: 0.00025, takerFee: 0.0004, spread: 0.001, impactFactor: 1, exchangeFee: 0, barsPerYear: BARS_PER_YEAR[TF] };
const accountSize = 100000;

function volOf(curve) {
  if (curve.length < 10) return 0;
  const rets = [];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1].v;
    const b = curve[i].v;
    if (a > 0 && b > 0) rets.push(Math.log(b / a));
  }
  const mean = rets.reduce((s, r) => s + r, 0) / (rets.length || 1);
  const varr = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length || 1);
  return Math.sqrt(varr * BARS_PER_YEAR[TF]) * 100;
}

// 1) Every (symbol, strategy) leg, measured on its own with the account's budget of exposure.
const legsAll = [];
for (const symbol of SYMBOLS) {
  for (const strategyId of STRATS) {
    legsAll.push({ symbol, tf: TF, strategyId, params: defaultsFor(strategyId), weight: 1 / (SYMBOLS.length * STRATS.length), risk: 0.02, candles: candlesBySymbol[symbol] });
  }
}
const clock = candlesBySymbol[SYMBOLS.slice().sort((a, b) => candlesBySymbol[a].length - candlesBySymbol[b].length)[0]].map((c) => c.t);
const pre0 = precomputeLegs({ legs: legsAll, cfg: firmCfgFor(firm, baseCfg), accountSize, clock });
// Ranking is always done on the training slice. The holdout may only judge.
// The first bar where the book can exist: after every live leg's indicator warm-up.
let rankStart = 60;
for (const leg of pre0) {
  let i = 0;
  while (i < leg.factors.length && !Number.isFinite(leg.factors[i])) i += 1;
  if (i >= leg.factors.length) continue;
  if (i > rankStart) rankStart = i + 1;
}
const rankEnd = split;
// The volatility target is chosen on the training slice only. To avoid picking it on the same
// windows that rank the legs, the second stage uses the last 30% of the training slice.
const SEG = args.segment || 'train';
const trainStart = HOLD ? split : SEG === 'trainB' ? Math.floor(split * 0.7) : 60;
const trainEnd = HOLD ? shortest : split;

const rows = pre0.map((leg, i) => {
  const w = bookWindow({ legsPre: [leg], accountSize, startIdx: rankStart, endIdx: rankEnd });
  const c = w.curve;
  const ret = c.length ? ((c[c.length - 1].v / c[0].v - 1) * 100) : 0;
  const vol = volOf(c);
  const wins = w.trades.filter((t) => t.pnl > 0).length;
  const gross = w.trades.reduce((s, t) => s + Math.abs(t.pnl), 0);
  const pf = gross > 0 ? (w.trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0)) / Math.abs(w.trades.filter((t) => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0) || 0) : 0;
  return { ...legsAll[i], ret, vol, sharpe: vol > 0 ? ret / vol : 0, trades: w.trades.length, winRate: w.trades.length ? +((wins / w.trades.length) * 100).toFixed(1) : 0, pf: +pf.toFixed(2) };
});

rows.sort((a, b) => b.sharpe - a.sharpe);
console.log(`\n=== legs ranked on train, evaluated on ${HOLD ? 'HOLDOUT' : 'train'} (${TF}, ${SYMBOLS.length} symbols × ${STRATS.length} strategies) ===`);
for (const r of rows.slice(0, 40)) {
  console.log(`${r.symbol.padEnd(8)} ${r.strategyId.padEnd(19)} ret ${String(r.ret.toFixed(1)).padStart(7)}% vol ${String(r.vol.toFixed(1)).padStart(5)}% sharpe ${String(r.sharpe.toFixed(2)).padStart(5)} trades ${String(r.trades).padStart(4)} win ${String(r.winRate).padStart(5)}% pf ${r.pf}`);
}

// 2) Books of the best N legs, vol-targeted, judged by the challenge replay.
const windows = (args.horizons || 'unlimited').split(',').map((h) => (h === 'unlimited' ? 'unlimited' : Number(h)));
const vols = (args.vols || '5,6,8,10').split(',').map(Number);
const counts = (args.counts || '4,8,12,16').split(',').map(Number);
const unique = [];
const seen = new Set();
for (const r of rows) {
  const key = `${r.symbol}|${r.strategyId}`;
  if (!seen.has(key)) { seen.add(key); unique.push(r); }
}

console.log(`\n=== books (${HOLD ? 'HOLDOUT' : 'train'}), ${firm.id}, ${windows.join('/')} ===`);
for (const n of counts) {
  const pick = unique.slice(0, n);
  if (pick.length < n) continue;
  const weight = 1 / pick.length;
  const legs = pick.map((p) => ({ symbol: p.symbol, tf: TF, strategyId: p.strategyId, params: p.params, weight, risk: 0.02, candles: candlesBySymbol[p.symbol] }));
  const pre = precomputeLegs({ legs, cfg: firmCfgFor(firm, baseCfg), accountSize, clock });
  // Volatility is calibrated on the training slice, never on the slice being judged.
  const raw = bookWindow({ legsPre: pre, accountSize, startIdx: rankStart, endIdx: rankEnd });
  const rawVol = volOf(raw.curve);
  for (const targetVol of vols) {
    const volScale = rawVol > 0 ? targetVol / rawVol : 1;
    const res = auditBookChallenges({ legsPre: pre, cfg: baseCfg, firm, rules: { accountSize }, horizonsDays: windows, from: trainStart, to: trainEnd, volScale });
    console.log(`n=${String(n).padStart(2)} targetVol ${String(targetVol).padStart(2)}% rawVol ${rawVol.toFixed(1)}% scale ${volScale.toFixed(2)}x | pass ${String(res.passRate).padStart(5)}% breach ${String(res.breachRate).padStart(5)}% unres ${String(res.unresolved).padStart(3)} windows ${res.windows} medDD ${res.medianMaxDd}% | legs: ${pick.map((p) => `${p.symbol.replace('USDT', '')}:${p.strategyId}`).join(' ')}`);
  }
}
