// Strategies layer — uniform contract for every bot.
// Every strategy in STRATEGIES must satisfy the same shape, and every signal
// it emits goes through signals/buildSignals (the one shared signal layer).
import { STRATEGIES, STRATEGY_IDS, strategyLabel, defaultsFor, describeParams } from '../src/strategies.js';
import { buildSignals } from '../signals/index.js';

export const STRATEGY_CONTRACT = Object.freeze({
  required: ['label', 'blurb', 'warmup', 'space', 'positions'],
  paramTypes: ['int', 'float', 'bool'],
  positionsOutput: 'Array<number> (1 long, -1 short, 0 flat), same length as candles',
  minWarmup: 0,
});

export { STRATEGIES, STRATEGY_IDS, strategyLabel, defaultsFor, describeParams };

/** Uniform descriptor for one strategy: identity, parameter schema, defaults, warmup. */
export function strategySpec(id) {
  const s = STRATEGIES[id];
  if (!s) return null;
  return {
    id,
    label: s.label,
    blurb: s.blurb,
    warmup: s.warmup,
    space: s.space,
    defaults: defaultsFor(id),
    hasPositions: typeof s.positions === 'function',
  };
}

/** List specs for all strategies (or given ids). */
export function listStrategySpecs(ids = STRATEGY_IDS) {
  return ids.map(strategySpec).filter(Boolean);
}

/** Validate the uniform contract for one strategy id. Returns { ok, errors }. */
export function validateStrategyContract(id) {
  const s = STRATEGIES[id];
  const errors = [];
  if (!s) return { ok: false, errors: [`unknown strategy: ${id}`] };
  for (const key of STRATEGY_CONTRACT.required) {
    if (s[key] === undefined || s[key] === null) errors.push(`missing ${key}`);
  }
  if (typeof s.positions !== 'function') errors.push('positions is not a function');
  if (typeof s.warmup === 'number' && s.warmup < STRATEGY_CONTRACT.minWarmup) errors.push('negative warmup');
  if (s.space && typeof s.space === 'object') {
    for (const [p, spec] of Object.entries(s.space)) {
      if (!STRATEGY_CONTRACT.paramTypes.includes(spec?.type)) errors.push(`param ${p}: bad type ${spec?.type}`);
      if ((spec?.type === 'int' || spec?.type === 'float') && !(Number(spec.min) <= Number(spec.max))) {
        errors.push(`param ${p}: min > max`);
      }
    }
  } else {
    errors.push('missing space');
  }
  // Smoke-run: positions() must return an array aligned with candles.
  if (errors.length === 0) {
    try {
      const candles = Array.from({ length: Math.max(30, Math.min(260, Number(s.warmup) || 30)) }, (_, i) => ({
        t: i * 3600_000, o: 100 + i * 0.05, h: 101 + i * 0.05, l: 99 + i * 0.05, c: 100 + Math.sin(i / 3) + i * 0.02, v: 10,
      }));
      const out = s.positions(candles, defaultsFor(id));
      if (!Array.isArray(out)) errors.push('positions did not return an array');
      else if (out.length !== candles.length) errors.push(`positions length ${out.length} != ${candles.length}`);
      else if (!out.every((v) => v === 0 || v === 1 || v === -1)) errors.push('positions values must be 0/1/-1');
    } catch (err) {
      errors.push(`positions threw: ${err.message}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Full bot run on candles: uniform entry point (contract + shared signals). */
export function runStrategyOnCandles(id, candles, params = {}, conf = {}) {
  const v = validateStrategyContract(id);
  if (!v.ok) return { ok: false, errors: v.errors, signals: [] };
  const signals = buildSignals(id, candles, params || defaultsFor(id), conf);
  return { ok: true, errors: [], signals, last: signals[signals.length - 1] ?? 0 };
}
