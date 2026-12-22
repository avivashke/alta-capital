// Unified Alta Capital Gann Research & Proof Module (src/gann/index.js).
// Single coherent entry point per Section 4 of reports/gann-programme-plan-2026-12-21.md:
// - core/claims.js : provenance-validated Gann claim registry (S1..S7, ALTA)
// - core/causal.js : zero-lookahead point-in-time pivots & Square-of-9 projections
// - proof/engine.js: walk-forward + per-fold controls + joint BH FDR + net-cost gate
// - proof/events.js: causal macro/FOMC event study with matched placebo date controls
// - proof/ledger.js: append-only SQLite gann_forecast_ledger & causal OOS scorer
export * from './core/claims.js';
export * from './core/causal.js';
export * from './proof/engine.js';
export * from './proof/events.js';
export * from './proof/ledger.js';
export * from '../gann_proof_rules.js';
