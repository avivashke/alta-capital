// Safe Whitelisted Strategy Expression Language (ATSA DSL) & Fast Next-Open Vectorized Backtester
// Native JavaScript ESM port of roan-maverick/ai-trading-strategy-agents (dsl/expr.py + indicators.py + engine.py).
//
// Security & Zero Look-Ahead Guarantees:
//   - Recursive-descent parser & strict AST whitelist (ZERO eval / new Function — LLM output is never executed as code).
//   - Every indicator is strictly causal (computed from bar <= t only).
//   - Signals fire at bar t close and fill at bar t+1 open (next-open execution) with intrabar SL/TP checks,
//     per-side fees (feeBps) and slippage (slippageBps).
//   - Indicator series are memoized per dataset so 500+ strategies backtest in milliseconds.

const MAX_EXPR_LEN = 600;
const MAX_CALLS = 40;
const MAX_PERIOD = 1000;

// ============================================================================
// 1. CAUSAL VECTORIZED INDICATORS (Float64Array for speed)
// ============================================================================

export function sma(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < len; i++) {
    const v = x[i];
    if (Number.isFinite(v)) { sum += v; valid++; }
    if (i >= p) {
      const old = x[i - p];
      if (Number.isFinite(old)) { sum -= old; valid--; }
    }
    if (i >= p - 1 && valid === p) out[i] = sum / p;
  }
  return out;
}

export function ema(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  const alpha = 2 / (p + 1);
  let prev = NaN;
  for (let i = 0; i < len; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) continue;
    prev = Number.isFinite(prev) ? alpha * v + (1 - alpha) * prev : v;
    if (i >= p - 1) out[i] = prev;
  }
  return out;
}

export function wilderSmooth(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  const alpha = 1 / p;
  let prev = NaN;
  for (let i = 0; i < len; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) continue;
    prev = Number.isFinite(prev) ? alpha * v + (1 - alpha) * prev : v;
    if (i >= p - 1) out[i] = prev;
  }
  return out;
}

export function rollingStd(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(2, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p - 1; i < len; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - p + 1; j <= i; j++) {
      if (!Number.isFinite(x[j])) { ok = false; break; }
      sum += x[j];
    }
    if (!ok) continue;
    const mean = sum / p;
    let sq = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const d = x[j] - mean;
      sq += d * d;
    }
    out[i] = Math.sqrt(sq / (p - 1));
  }
  return out;
}

export function zscore(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const m = sma(x, n);
  const sd = rollingStd(x, n);
  for (let i = 0; i < len; i++) {
    if (Number.isFinite(m[i]) && Number.isFinite(sd[i]) && sd[i] > 1e-12) {
      out[i] = (x[i] - m[i]) / sd[i];
    }
  }
  return out;
}

export function roc(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p; i < len; i++) {
    const prev = x[i - p];
    if (Number.isFinite(prev) && Math.abs(prev) > 1e-12 && Number.isFinite(x[i])) {
      out[i] = x[i] / prev - 1;
    }
  }
  return out;
}

export function wilderRsi(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(2, Math.min(MAX_PERIOD, Math.floor(n)));
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < len; i++) {
    const chg = x[i] - x[i - 1];
    const g = chg > 0 ? chg : 0;
    const l = chg < 0 ? -chg : 0;
    if (i <= p) {
      avgGain += g;
      avgLoss += l;
      if (i === p) {
        avgGain /= p;
        avgLoss /= p;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
      }
    } else {
      avgGain = (avgGain * (p - 1) + g) / p;
      avgLoss = (avgLoss * (p - 1) + l) / p;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

export function rollingMax(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p - 1; i < len; i++) {
    let mx = -Infinity;
    for (let j = i - p + 1; j <= i; j++) {
      if (x[j] > mx) mx = x[j];
    }
    if (mx > -Infinity) out[i] = mx;
  }
  return out;
}

export function rollingMin(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p - 1; i < len; i++) {
    let mn = Infinity;
    for (let j = i - p + 1; j <= i; j++) {
      if (x[j] < mn) mn = x[j];
    }
    if (mn < Infinity) out[i] = mn;
  }
  return out;
}

export function rollingPctRank(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(2, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p - 1; i < len; i++) {
    const cur = x[i];
    if (!Number.isFinite(cur)) continue;
    let le = 0;
    let cnt = 0;
    for (let j = i - p + 1; j <= i; j++) {
      if (Number.isFinite(x[j])) {
        cnt++;
        if (x[j] <= cur) le++;
      }
    }
    if (cnt === p) out[i] = le / p;
  }
  return out;
}

export function atr(high, low, close, n) {
  const len = close.length;
  const tr = new Float64Array(len);
  tr[0] = high[0] - low[0];
  for (let i = 1; i < len; i++) {
    const hl = high[i] - low[i];
    const hc = Math.abs(high[i] - close[i - 1]);
    const lc = Math.abs(low[i] - close[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
  }
  return wilderSmooth(tr, n);
}

export function adx(high, low, close, n) {
  const len = close.length;
  const p = Math.max(2, Math.min(MAX_PERIOD, Math.floor(n)));
  const tr = new Float64Array(len);
  const dmP = new Float64Array(len);
  const dmM = new Float64Array(len);
  for (let i = 1; i < len; i++) {
    const up = high[i] - high[i - 1];
    const dn = low[i - 1] - low[i];
    dmP[i] = up > dn && up > 0 ? up : 0;
    dmM[i] = dn > up && dn > 0 ? dn : 0;
    tr[i] = Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]));
  }
  const sTr = wilderSmooth(tr, p);
  const sP = wilderSmooth(dmP, p);
  const sM = wilderSmooth(dmM, p);
  const dx = new Float64Array(len).fill(NaN);
  for (let i = p; i < len; i++) {
    if (sTr[i] > 1e-12) {
      const diP = (100 * sP[i]) / sTr[i];
      const diM = (100 * sM[i]) / sTr[i];
      const sum = diP + diM;
      dx[i] = sum > 1e-12 ? (100 * Math.abs(diP - diM)) / sum : 0;
    }
  }
  return wilderSmooth(dx, p);
}

export function stochK(high, low, close, n) {
  const len = close.length;
  const out = new Float64Array(len).fill(NaN);
  const hi = rollingMax(high, n);
  const lo = rollingMin(low, n);
  for (let i = 0; i < len; i++) {
    const rng = hi[i] - lo[i];
    if (Number.isFinite(rng) && rng > 1e-12) {
      out[i] = ((close[i] - lo[i]) / rng) * 100;
    }
  }
  return out;
}

export function rollingLinreg(x, n, returnSlope = false) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(3, Math.min(MAX_PERIOD, Math.floor(n)));
  const meanT = (p - 1) / 2;
  let denomT = 0;
  for (let k = 0; k < p; k++) denomT += (k - meanT) ** 2;
  for (let i = p - 1; i < len; i++) {
    let sumY = 0;
    let sumTY = 0;
    let ok = true;
    for (let k = 0; k < p; k++) {
      const y = x[i - p + 1 + k];
      if (!Number.isFinite(y)) { ok = false; break; }
      sumY += y;
      sumTY += (k - meanT) * y;
    }
    if (!ok) continue;
    const meanY = sumY / p;
    const slope = sumTY / denomT;
    out[i] = returnSlope ? slope : (meanY + slope * (p - 1 - meanT));
  }
  return out;
}

export function fairValue(x, n) {
  return rollingLinreg(x, n, false);
}

export function fvGap(x, n) {
  const len = x.length;
  const fv = fairValue(x, n);
  const resid = new Float64Array(len).fill(NaN);
  for (let i = 0; i < len; i++) {
    if (Number.isFinite(fv[i]) && Number.isFinite(x[i])) resid[i] = x[i] - fv[i];
  }
  const sd = rollingStd(resid, n);
  const out = new Float64Array(len).fill(NaN);
  for (let i = 0; i < len; i++) {
    if (Number.isFinite(resid[i]) && Number.isFinite(sd[i]) && sd[i] > 1e-12) {
      out[i] = resid[i] / sd[i];
    }
  }
  return out;
}

export function rollingVwap(high, low, close, volume, n) {
  const len = close.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p - 1; i < len; i++) {
    let sumPV = 0;
    let sumV = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const tp = (high[j] + low[j] + close[j]) / 3;
      const v = Math.max(0, Number(volume[j]) || 0);
      sumPV += tp * v;
      sumV += v;
    }
    out[i] = sumV > 0 ? sumPV / sumV : close[i];
  }
  return out;
}

export function lag(x, n) {
  const len = x.length;
  const out = new Float64Array(len).fill(NaN);
  const p = Math.max(1, Math.min(MAX_PERIOD, Math.floor(n)));
  for (let i = p; i < len; i++) out[i] = x[i - p];
  return out;
}

// ============================================================================
// 2. DATASET WRAPPER WITH MEMOIZATION
// ============================================================================

export function prepareBarSeries(candles, symbol = 'UNKNOWN') {
  const clean = (candles || [])
    .filter((c) => c && Number(c.c) > 0 && Number(c.o) > 0)
    .sort((a, b) => Number(a.t) - Number(b.t));
  const n = clean.length;
  const ts = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);
  const ret = new Float64Array(n);
  const dow = new Float64Array(n);
  const hour = new Float64Array(n);
  const month = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = clean[i];
    ts[i] = Number(c.t) || 0;
    open[i] = Number(c.o);
    high[i] = Math.max(Number(c.h) || open[i], open[i], Number(c.c));
    low[i] = Math.min(Number(c.l) || open[i], open[i], Number(c.c));
    close[i] = Number(c.c);
    volume[i] = Math.max(0, Number(c.v) || 0);
    ret[i] = i > 0 ? close[i] / close[i - 1] - 1 : 0;
    const d = new Date(ts[i]);
    // ATSA convention: Mon=0..Sun=6
    dow[i] = (d.getUTCDay() + 6) % 7;
    hour[i] = d.getUTCHours();
    month[i] = d.getUTCMonth() + 1;
  }

  return {
    symbol,
    length: n,
    ts,
    open,
    high,
    low,
    close,
    volume,
    ret,
    dow,
    hour,
    month,
    cache: new Map(),
  };
}

// ============================================================================
// 3. SAFE RECURSIVE-DESCENT PARSER & WHITELISTED AST EVALUATOR (ZERO EVAL)
// ============================================================================

const ALLOWED_VARS = new Set(['open', 'high', 'low', 'close', 'volume', 'ret', 'dow', 'hour', 'month']);

const ALLOWED_FNS = {
  sma: 2,
  ema: 2,
  wilder: 2,
  rsi: 2,
  zscore: 2,
  roc: 2,
  pct_rank: 2,
  macd: 3,
  macd_signal: 4,
  stoch_k: 1,
  adx: 1,
  stdev: 2,
  atr: 1,
  highest: 2,
  lowest: 2,
  bb_upper: 3,
  bb_lower: 3,
  fair_value: 2,
  fv_gap: 2,
  linreg_slope: 2,
  vwap: 1,
  lag: 2,
  diff: 2,
  rising: 2,
  falling: 2,
  streak: 2,
  cross_above: 2,
  cross_below: 2,
  abs: 1,
  log: 1,
  max: 2,
  min: 2,
};

function tokenize(src) {
  const tokens = [];
  let i = 0;
  const len = src.length;
  while (i < len) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    // Two-char operators
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '==' || two === '!=') {
      tokens.push({ type: 'op', val: two });
      i += 2;
      continue;
    }
    if ('<>+-*/(),'.includes(ch)) {
      tokens.push({ type: ch === '(' || ch === ')' || ch === ',' ? ch : 'op', val: ch });
      i++;
      continue;
    }
    // Numbers
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < len && /[0-9.]/.test(src[j])) j++;
      const num = Number(src.slice(i, j));
      if (!Number.isFinite(num)) throw new Error(`Invalid number at ${i}`);
      tokens.push({ type: 'num', val: num });
      i = j;
      continue;
    }
    // Identifiers / keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < len && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j);
      const lower = word.toLowerCase();
      if (lower === 'and' || lower === 'or' || lower === 'not') {
        tokens.push({ type: 'kw', val: lower });
      } else {
        tokens.push({ type: 'id', val: lower });
      }
      i = j;
      continue;
    }
    throw new Error(`Disallowed character "${ch}" in DSL expression`);
  }
  return tokens;
}

export function parseDslExpression(expr) {
  if (typeof expr !== 'string') throw new Error('Expression must be a string');
  const trimmed = expr.trim();
  if (!trimmed || trimmed.length > MAX_EXPR_LEN) {
    throw new Error(`Expression length invalid (${trimmed.length})`);
  }
  const tokens = tokenize(trimmed);
  let pos = 0;
  let calls = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === 'kw' && peek().val === 'or') {
      consume();
      left = { type: 'bin', op: 'or', left, right: parseAnd() };
    }
    return left;
  }

  function parseAnd() {
    let left = parseNot();
    while (peek()?.type === 'kw' && peek().val === 'and') {
      consume();
      left = { type: 'bin', op: 'and', left, right: parseNot() };
    }
    return left;
  }

  function parseNot() {
    if (peek()?.type === 'kw' && peek().val === 'not') {
      consume();
      return { type: 'unary', op: 'not', arg: parseNot() };
    }
    return parseCompare();
  }

  function parseCompare() {
    let left = parseAdd();
    const cmpOps = new Set(['<', '<=', '>', '>=', '==', '!=']);
    while (peek()?.type === 'op' && cmpOps.has(peek().val)) {
      const op = consume().val;
      left = { type: 'bin', op, left, right: parseAdd() };
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek().val === '+' || peek().val === '-')) {
      const op = consume().val;
      left = { type: 'bin', op, left, right: parseMul() };
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek().val === '*' || peek().val === '/')) {
      const op = consume().val;
      left = { type: 'bin', op, left, right: parseUnary() };
    }
    return left;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().val === '-' || peek().val === '+')) {
      const op = consume().val;
      return { type: 'unary', op, arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tk = peek();
    if (!tk) throw new Error('Unexpected end of expression');
    if (tk.type === 'num') {
      consume();
      return { type: 'num', val: tk.val };
    }
    if (tk.type === '(') {
      consume();
      const inner = parseOr();
      if (peek()?.type !== ')') throw new Error('Missing closing parenthesis');
      consume();
      return inner;
    }
    if (tk.type === 'id') {
      const name = consume().val;
      if (peek()?.type === '(') {
        if (!(name in ALLOWED_FNS)) throw new Error(`Disallowed function: ${name}`);
        calls++;
        if (calls > MAX_CALLS) throw new Error('Too many function calls in expression');
        consume(); // '('
        const args = [];
        if (peek()?.type !== ')') {
          args.push(parseOr());
          while (peek()?.type === ',') {
            consume();
            args.push(parseOr());
          }
        }
        if (peek()?.type !== ')') throw new Error(`Missing ')' after ${name}(...)`);
        consume();
        if (args.length !== ALLOWED_FNS[name]) {
          throw new Error(`${name}() expects ${ALLOWED_FNS[name]} args, got ${args.length}`);
        }
        return { type: 'call', name, args };
      }
      if (!ALLOWED_VARS.has(name)) throw new Error(`Disallowed variable: ${name}`);
      return { type: 'var', name };
    }
    throw new Error(`Unexpected token: ${tk.val}`);
  }

  const ast = parseOr();
  if (pos < tokens.length) throw new Error(`Unexpected trailing token: ${tokens[pos].val}`);
  return ast;
}

export function validateDslExpression(expr) {
  try {
    parseDslExpression(expr);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function asSeries(val, n) {
  if (val instanceof Float64Array) return val;
  const arr = new Float64Array(n);
  arr.fill(Number(val));
  return arr;
}

function asScalar(val, label) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  throw new Error(`Expected numeric constant for ${label}`);
}

function memo(series, key, computeFn) {
  if (series.cache.has(key)) return series.cache.get(key);
  const val = computeFn();
  series.cache.set(key, val);
  return val;
}

function evalNode(node, series) {
  const n = series.length;
  if (node.type === 'num') return node.val;
  if (node.type === 'var') return series[node.name];
  if (node.type === 'unary') {
    const a = evalNode(node.arg, series);
    if (typeof a === 'number') {
      if (node.op === '-') return -a;
      if (node.op === '+') return +a;
      return a === 0 ? 1 : 0;
    }
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (node.op === '-') out[i] = -a[i];
      else if (node.op === '+') out[i] = a[i];
      else out[i] = a[i] > 0.5 ? 0 : 1;
    }
    return out;
  }
  if (node.type === 'bin') {
    const l = evalNode(node.left, series);
    const r = evalNode(node.right, series);
    const ls = asSeries(l, n);
    const rs = asSeries(r, n);
    const out = new Float64Array(n);
    switch (node.op) {
      case '+': for (let i = 0; i < n; i++) out[i] = ls[i] + rs[i]; break;
      case '-': for (let i = 0; i < n; i++) out[i] = ls[i] - rs[i]; break;
      case '*': for (let i = 0; i < n; i++) out[i] = ls[i] * rs[i]; break;
      case '/': for (let i = 0; i < n; i++) out[i] = Math.abs(rs[i]) > 1e-12 ? ls[i] / rs[i] : NaN; break;
      case '<': for (let i = 0; i < n; i++) out[i] = (Number.isFinite(ls[i]) && Number.isFinite(rs[i]) && ls[i] < rs[i]) ? 1 : 0; break;
      case '<=': for (let i = 0; i < n; i++) out[i] = (Number.isFinite(ls[i]) && Number.isFinite(rs[i]) && ls[i] <= rs[i]) ? 1 : 0; break;
      case '>': for (let i = 0; i < n; i++) out[i] = (Number.isFinite(ls[i]) && Number.isFinite(rs[i]) && ls[i] > rs[i]) ? 1 : 0; break;
      case '>=': for (let i = 0; i < n; i++) out[i] = (Number.isFinite(ls[i]) && Number.isFinite(rs[i]) && ls[i] >= rs[i]) ? 1 : 0; break;
      case '==': for (let i = 0; i < n; i++) out[i] = (Number.isFinite(ls[i]) && Number.isFinite(rs[i]) && Math.abs(ls[i] - rs[i]) < 1e-9) ? 1 : 0; break;
      case '!=': for (let i = 0; i < n; i++) out[i] = (Number.isFinite(ls[i]) && Number.isFinite(rs[i]) && Math.abs(ls[i] - rs[i]) >= 1e-9) ? 1 : 0; break;
      case 'and': for (let i = 0; i < n; i++) out[i] = (ls[i] > 0.5 && rs[i] > 0.5) ? 1 : 0; break;
      case 'or': for (let i = 0; i < n; i++) out[i] = (ls[i] > 0.5 || rs[i] > 0.5) ? 1 : 0; break;
    }
    return out;
  }
  if (node.type === 'call') {
    const fn = node.name;
    const args = node.args;
    const cacheTag = args.map((a) => (a.type === 'var' ? a.name : a.type === 'num' ? a.val : null));
    const canMemo = cacheTag.every((x) => x !== null);
    const mKey = canMemo ? `${fn}:${cacheTag.join(',')}` : null;

    const run = () => {
      switch (fn) {
        case 'sma': return sma(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'sma.n'));
        case 'ema': return ema(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'ema.n'));
        case 'wilder': return wilderSmooth(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'wilder.n'));
        case 'rsi': return wilderRsi(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'rsi.n'));
        case 'zscore': return zscore(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'zscore.n'));
        case 'roc': return roc(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'roc.n'));
        case 'pct_rank': return rollingPctRank(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'pct_rank.n'));
        case 'stdev': return rollingStd(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'stdev.n'));
        case 'highest': return rollingMax(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'highest.n'));
        case 'lowest': return rollingMin(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'lowest.n'));
        case 'fair_value': return fairValue(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'fair_value.n'));
        case 'fv_gap': return fvGap(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'fv_gap.n'));
        case 'linreg_slope': return rollingLinreg(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'linreg_slope.n'), true);
        case 'stoch_k': return stochK(series.high, series.low, series.close, asScalar(evalNode(args[0], series), 'stoch_k.n'));
        case 'adx': return adx(series.high, series.low, series.close, asScalar(evalNode(args[0], series), 'adx.n'));
        case 'atr': return atr(series.high, series.low, series.close, asScalar(evalNode(args[0], series), 'atr.n'));
        case 'vwap': return rollingVwap(series.high, series.low, series.close, series.volume, asScalar(evalNode(args[0], series), 'vwap.n'));
        case 'lag': return lag(asSeries(evalNode(args[0], series), n), asScalar(evalNode(args[1], series), 'lag.n'));
        case 'diff': {
          const x = asSeries(evalNode(args[0], series), n);
          const l = lag(x, asScalar(evalNode(args[1], series), 'diff.n'));
          const o = new Float64Array(n);
          for (let i = 0; i < n; i++) o[i] = x[i] - l[i];
          return o;
        }
        case 'rising': {
          const x = asSeries(evalNode(args[0], series), n);
          const l = lag(x, asScalar(evalNode(args[1], series), 'rising.n'));
          const o = new Float64Array(n);
          for (let i = 0; i < n; i++) o[i] = (Number.isFinite(x[i]) && Number.isFinite(l[i]) && x[i] > l[i]) ? 1 : 0;
          return o;
        }
        case 'falling': {
          const x = asSeries(evalNode(args[0], series), n);
          const l = lag(x, asScalar(evalNode(args[1], series), 'falling.n'));
          const o = new Float64Array(n);
          for (let i = 0; i < n; i++) o[i] = (Number.isFinite(x[i]) && Number.isFinite(l[i]) && x[i] < l[i]) ? 1 : 0;
          return o;
        }
        case 'streak': {
          const x = asSeries(evalNode(args[0], series), n);
          const p = Math.max(1, Math.min(50, Math.floor(asScalar(evalNode(args[1], series), 'streak.n'))));
          const o = new Float64Array(n);
          let runCnt = 0;
          for (let i = 0; i < n; i++) {
            runCnt = x[i] > 0.5 ? runCnt + 1 : 0;
            o[i] = runCnt >= p ? 1 : 0;
          }
          return o;
        }
        case 'cross_above': {
          const a = asSeries(evalNode(args[0], series), n);
          const b = asSeries(evalNode(args[1], series), n);
          const o = new Float64Array(n);
          for (let i = 1; i < n; i++) {
            o[i] = (Number.isFinite(a[i]) && Number.isFinite(b[i]) && a[i] > b[i] && a[i - 1] <= b[i - 1]) ? 1 : 0;
          }
          return o;
        }
        case 'cross_below': {
          const a = asSeries(evalNode(args[0], series), n);
          const b = asSeries(evalNode(args[1], series), n);
          const o = new Float64Array(n);
          for (let i = 1; i < n; i++) {
            o[i] = (Number.isFinite(a[i]) && Number.isFinite(b[i]) && a[i] < b[i] && a[i - 1] >= b[i - 1]) ? 1 : 0;
          }
          return o;
        }
        case 'bb_upper':
        case 'bb_lower': {
          const x = asSeries(evalNode(args[0], series), n);
          const p = asScalar(evalNode(args[1], series), `${fn}.n`);
          const k = asScalar(evalNode(args[2], series), `${fn}.k`);
          const m = sma(x, p);
          const sd = rollingStd(x, p);
          const sign = fn === 'bb_upper' ? 1 : -1;
          const o = new Float64Array(n).fill(NaN);
          for (let i = 0; i < n; i++) o[i] = m[i] + sign * k * sd[i];
          return o;
        }
        case 'macd': {
          const x = asSeries(evalNode(args[0], series), n);
          const ef = ema(x, asScalar(evalNode(args[1], series), 'macd.fast'));
          const es = ema(x, asScalar(evalNode(args[2], series), 'macd.slow'));
          const o = new Float64Array(n).fill(NaN);
          for (let i = 0; i < n; i++) o[i] = ef[i] - es[i];
          return o;
        }
        case 'macd_signal': {
          const x = asSeries(evalNode(args[0], series), n);
          const ef = ema(x, asScalar(evalNode(args[1], series), 'macd_signal.fast'));
          const es = ema(x, asScalar(evalNode(args[2], series), 'macd_signal.slow'));
          const line = new Float64Array(n).fill(NaN);
          for (let i = 0; i < n; i++) line[i] = ef[i] - es[i];
          return ema(line, asScalar(evalNode(args[3], series), 'macd_signal.sig'));
        }
        case 'abs': {
          const x = asSeries(evalNode(args[0], series), n);
          const o = new Float64Array(n);
          for (let i = 0; i < n; i++) o[i] = Math.abs(x[i]);
          return o;
        }
        case 'log': {
          const x = asSeries(evalNode(args[0], series), n);
          const o = new Float64Array(n).fill(NaN);
          for (let i = 0; i < n; i++) if (x[i] > 0) o[i] = Math.log(x[i]);
          return o;
        }
        case 'max': {
          const a = asSeries(evalNode(args[0], series), n);
          const b = asSeries(evalNode(args[1], series), n);
          const o = new Float64Array(n);
          for (let i = 0; i < n; i++) o[i] = Math.max(a[i], b[i]);
          return o;
        }
        case 'min': {
          const a = asSeries(evalNode(args[0], series), n);
          const b = asSeries(evalNode(args[1], series), n);
          const o = new Float64Array(n);
          for (let i = 0; i < n; i++) o[i] = Math.min(a[i], b[i]);
          return o;
        }
      }
      throw new Error(`Unhandled function: ${fn}`);
    };

    return mKey ? memo(series, mKey, run) : run();
  }
  throw new Error('Unknown AST node');
}

export function evalBoolDsl(expr, series) {
  if (!expr) return new Uint8Array(series.length);
  const ast = parseDslExpression(expr);
  const res = asSeries(evalNode(ast, series), series.length);
  const out = new Uint8Array(series.length);
  for (let i = 0; i < series.length; i++) out[i] = res[i] > 0.5 ? 1 : 0;
  return out;
}

// ============================================================================
// 4. FAST NEXT-OPEN VECTORIZED BACKTESTER (WITH INTRABAR STOPS & COSTS)
// ============================================================================

export function backtestDslStrategy(series, rules, { feeBps = 5, slippageBps = 5, allowShort = true } = {}) {
  const n = series.length;
  if (n < 60) throw new Error('Dataset too short (<60 bars)');

  const entL = rules.entry_long ? evalBoolDsl(rules.entry_long, series) : new Uint8Array(n);
  const exL = rules.exit_long ? evalBoolDsl(rules.exit_long, series) : new Uint8Array(n);
  const entS = allowShort && rules.entry_short ? evalBoolDsl(rules.entry_short, series) : new Uint8Array(n);
  const exS = allowShort && rules.exit_short ? evalBoolDsl(rules.exit_short, series) : new Uint8Array(n);

  const sl = Number(rules.stop_loss) > 0 ? Math.min(0.45, Number(rules.stop_loss)) : 0;
  const tp = Number(rules.take_profit) > 0 ? Math.min(1.5, Number(rules.take_profit)) : 0;
  const maxHold = Number(rules.max_hold_bars) > 0 ? Math.floor(Number(rules.max_hold_bars)) : 0;
  const oneSideCost = (Number(feeBps) + Number(slippageBps)) / 10000;

  const open = series.open;
  const high = series.high;
  const low = series.low;
  const close = series.close;

  const barReturns = new Float64Array(n);
  const positions = new Int8Array(n);
  const tradeReturns = [];

  let pos = 0; // -1, 0, +1
  let entryPx = 0;
  let barsHeld = 0;
  let tradeComp = 1;

  // Signal at bar i-1 close -> fill at bar i open (100% causal, zero look-ahead)
  for (let i = 1; i < n; i++) {
    const prev = i - 1;
    let rBar = 0;

    // 1. Check signal-based exit or entry at bar i OPEN (decided at bar i-1 close)
    const wantExitLong = pos === 1 && (exL[prev] || (maxHold > 0 && barsHeld >= maxHold) || entS[prev]);
    const wantExitShort = pos === -1 && (exS[prev] || (maxHold > 0 && barsHeld >= maxHold) || entL[prev]);

    if (wantExitLong || wantExitShort) {
      // Gap from prev close to bar i open
      const gapRet = pos * (open[i] / close[prev] - 1) - oneSideCost;
      rBar += gapRet;
      tradeComp *= (1 + gapRet);
      tradeReturns.push(tradeComp - 1);
      pos = 0;
      barsHeld = 0;
      tradeComp = 1;
    }

    if (pos === 0) {
      if (entL[prev]) {
        pos = 1;
        entryPx = open[i] * (1 + oneSideCost);
        barsHeld = 0;
        tradeComp = 1 - oneSideCost;
        rBar -= oneSideCost;
      } else if (entS[prev]) {
        pos = -1;
        entryPx = open[i] * (1 - oneSideCost);
        barsHeld = 0;
        tradeComp = 1 - oneSideCost;
        rBar -= oneSideCost;
      }
    } else {
      // Already holding across gap from prev close -> open[i]
      const gap = pos * (open[i] / close[prev] - 1);
      rBar += gap;
      tradeComp *= (1 + gap);
    }

    // 2. Intrabar stop-loss / take-profit checks & open -> close mark-to-market
    if (pos !== 0) {
      positions[i] = pos;
      let stoppedOut = false;
      if (pos === 1) {
        const stopPx = sl > 0 ? entryPx * (1 - sl) : -1;
        const tpPx = tp > 0 ? entryPx * (1 + tp) : Infinity;
        if (sl > 0 && low[i] <= stopPx) {
          const fillPx = Math.min(open[i], stopPx);
          const leg = (fillPx / open[i] - 1) - oneSideCost;
          rBar += leg;
          tradeComp *= (1 + leg);
          tradeReturns.push(tradeComp - 1);
          pos = 0; barsHeld = 0; tradeComp = 1; stoppedOut = true;
        } else if (tp > 0 && high[i] >= tpPx) {
          const fillPx = Math.max(open[i], tpPx);
          const leg = (fillPx / open[i] - 1) - oneSideCost;
          rBar += leg;
          tradeComp *= (1 + leg);
          tradeReturns.push(tradeComp - 1);
          pos = 0; barsHeld = 0; tradeComp = 1; stoppedOut = true;
        }
      } else if (pos === -1) {
        const stopPx = sl > 0 ? entryPx * (1 + sl) : Infinity;
        const tpPx = tp > 0 ? entryPx * (1 - tp) : -1;
        if (sl > 0 && high[i] >= stopPx) {
          const fillPx = Math.max(open[i], stopPx);
          const leg = -(fillPx / open[i] - 1) - oneSideCost;
          rBar += leg;
          tradeComp *= (1 + leg);
          tradeReturns.push(tradeComp - 1);
          pos = 0; barsHeld = 0; tradeComp = 1; stoppedOut = true;
        } else if (tp > 0 && low[i] <= tpPx) {
          const fillPx = Math.min(open[i], tpPx);
          const leg = -(fillPx / open[i] - 1) - oneSideCost;
          rBar += leg;
          tradeComp *= (1 + leg);
          tradeReturns.push(tradeComp - 1);
          pos = 0; barsHeld = 0; tradeComp = 1; stoppedOut = true;
        }
      }

      if (!stoppedOut) {
        const intra = pos * (close[i] / open[i] - 1);
        rBar += intra;
        tradeComp *= (1 + intra);
        barsHeld++;
      }
    }

    barReturns[i] = Math.max(-0.95, Math.min(2.0, rBar));
  }

  // Latest bar signal for next-open bot hand-off
  const last = n - 1;
  let signalNow = 'FLAT';
  if (entL[last]) signalNow = 'LONG';
  else if (entS[last]) signalNow = 'SHORT';
  else if (pos === 1 && !exL[last]) signalNow = 'LONG';
  else if (pos === -1 && !exS[last]) signalNow = 'SHORT';

  return {
    returns: barReturns,
    positions,
    tradeReturns: Float64Array.from(tradeReturns),
    signalNow,
  };
}
