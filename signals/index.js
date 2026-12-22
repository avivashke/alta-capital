// Signals layer — one shared place that turns a strategy into a tradable signal.
// Contract: buildSignals(strategyId, candles, params, conf) -> Array<1|-1|0>.
export { SIGNAL_FILTERS, resolveFilters, buildSignals } from '../src/signals.js';
export { logSignal } from '../src/layers.js';

/** Uniform signal record for logs/DB (signals layer). */
export function signalRecord({ desk, dir, price, ts = Date.now(), context = null }) {
  return {
    deskId: desk?.id || null,
    symbol: desk?.symbol || null,
    tf: desk?.tf || null,
    strategyId: desk?.strategyId || null,
    dir: Number(dir) || 0,
    price: Number(price) || null,
    ts,
    context,
  };
}
