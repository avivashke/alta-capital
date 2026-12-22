// Coherent Multi-Claim Gann Proof Engine Runner (src/gann/proof/engine.js).
// Wraps walk-forward + per-fold controls + joint Benjamini-Hochberg FDR + net-cost gate.
import {
  PROOF_ENGINE_VERSION,
  PROOF_DEFAULTS,
  makeRng,
  stableStringify,
  empiricalPFromRates,
  preRegister,
  splitWalkForward,
  walkForward,
  foldConsistency,
  perFoldConsistency,
  benjaminiHochberg,
  runProof,
} from '../../gann_proof_engine.js';

export {
  PROOF_ENGINE_VERSION,
  PROOF_DEFAULTS,
  makeRng,
  stableStringify,
  empiricalPFromRates,
  preRegister,
  splitWalkForward,
  walkForward,
  foldConsistency,
  perFoldConsistency,
  benjaminiHochberg,
  runProof,
};

/**
 * Evaluates a batch of Gann rule claims across datasets and applies joint BH FDR
 * across ALL tested claims, plus optional per-fold control gate and net-cost gate.
 */
export function runGannProofBatch(tasks = [], {
  alpha = PROOF_DEFAULTS.alpha,
  requirePerFoldControlGate = true,
  minPerFoldShare = PROOF_DEFAULTS.minPositiveFoldShare,
  requirePositiveNetIfTradeable = true,
} = {}) {
  const rawResults = tasks.map((task) => {
    const res = runProof(task.candles, task.opts || {});
    return {
      symbol: task.symbol || null,
      tf: task.tf || null,
      ...res,
    };
  });

  const fdr = benjaminiHochberg(rawResults.map((r) => r.pValue), alpha);

  const results = rawResults.map((r, i) => {
    const extraFailures = [...r.failures];
    if (!fdr[i].reject) extraFailures.push(`BH FDR q-value ${fdr[i].q.toFixed(4)} > ${alpha}`);
    if (requirePerFoldControlGate && r.perFoldPositiveShare < minPerFoldShare) {
      extraFailures.push(`per-fold control share ${r.perFoldPositiveShare.toFixed(2)} < ${minPerFoldShare}`);
    }
    if (requirePositiveNetIfTradeable && r.costs?.tradeable && !(r.costs.avgNetPct > 0)) {
      extraFailures.push(`net expectancy after costs ${r.costs.avgNetPct}% <= 0%`);
    }
    return {
      ...r,
      qValue: fdr[i].q,
      fdrReject: fdr[i].reject,
      strictPass: extraFailures.length === 0,
      strictFailures: extraFailures,
    };
  });

  return {
    engineVersion: PROOF_ENGINE_VERSION,
    totalClaims: results.length,
    enginePassCount: results.filter((r) => r.pass).length,
    fdrPassCount: results.filter((r) => r.strictPass).length,
    results,
  };
}
