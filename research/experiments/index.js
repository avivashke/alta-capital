// Experiments layer — every backtest / walk-forward / OOS run goes to
// experiments_history in data/alta.db, and later decisions read it back as priors.
// CLI runner: node scripts/research/experiments.mjs --tag=baseline
export { recordExperiment, queryBrainPriors } from '../../brain_db.mjs';

/** Uniform experiment record (what was tested, on what data, with what result). */
export function experimentRecord({ strategyId, symbol, tf, params, isMetrics, oosMetrics, verdict, tag, ts = Date.now() }) {
  return {
    strategyId, symbol, tf,
    params: params || {},
    inSample: isMetrics || null,
    oos: oosMetrics || null,
    verdict: verdict || null,
    tag: tag || null,
    createdAt: new Date(ts).toISOString(),
  };
}
