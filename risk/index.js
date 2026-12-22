// Risk layer — central risk engine and the fixed rules for consistent losers.
// Contract: every new paper entry calls evaluateTradeRisk() and only proceeds
// when it returns allow:true; enforceLiveRiskControls() applies applyConsistentLoserRule().
export {
  RISK_ENGINE,
  bookRiskState,
  evaluateTradeRisk,
  applyConsistentLoserRule,
} from '../src/risk_engine.js';
export { logRisk } from '../src/layers.js';
