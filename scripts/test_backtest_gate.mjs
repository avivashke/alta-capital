// Stage 6 gate tests — the large-history backtest gate blocks promotion on failing OOS.
// Run: DB_MODE=local node scripts/test_backtest_gate.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const imp = (rel) => import(pathToFileURL(path.join(root, rel)).href);
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

const { BACKTEST_GATE, evaluateBacktestGate } = await imp('src/backtest_gate.js');
const { promotionGate } = await imp('src/promotion_gate.js');
const { EXECUTION_MODEL_STRICT } = await imp('src/execution_model.js');
const layers = await imp('src/layers.js');

// 1. Gate thresholds.
const good = { returnPct: 4.2, profitFactor: 1.6, trades: 20, maxDrawdownPct: 6 };
check('gate passes a positive OOS with enough trades and low DD', evaluateBacktestGate(good).pass === true);
check('gate blocks negative OOS', evaluateBacktestGate({ ...good, returnPct: -2.1 }).pass === false);
check('gate blocks zero OOS at 0 trades', evaluateBacktestGate({ returnPct: 0, profitFactor: 0, trades: 0, maxDrawdownPct: 0 }).pass === false);
check('gate blocks low profit factor', evaluateBacktestGate({ ...good, profitFactor: 1.1 }).pass === false);
check('gate blocks fewer than 12 trades', evaluateBacktestGate({ ...good, trades: 11 }).pass === false);
check('gate blocks drawdown above 20%', evaluateBacktestGate({ ...good, maxDrawdownPct: 25 }).pass === false);
check('gate thresholds are the shared constants', BACKTEST_GATE.minPf === 1.25 && BACKTEST_GATE.minTrades === 12 && BACKTEST_GATE.maxDdPct === 20);

// 2. Promotion gate must accept the new blocker.
const base = {
  metrics: { returnPct: 8 },
  benchmark: { ok: true, returnPct: 1 },
  executionModel: EXECUTION_MODEL_STRICT,
  proofOk: true, auditOk: true, gatesOk: true,
};
check('promotion gate allows promotion when all gates pass', promotionGate(base).ok === true);
const blocked = promotionGate({ ...base, backtestGateOk: false, backtestGateReason: 'large-history gate failed: OOS -2.10% · PF 0.80 · 15 trades' });
check('promotion gate blocks when large-history gate fails', blocked.ok === false && blocked.blockers.some((b) => b.includes('large-history gate failed')), JSON.stringify(blocked.blockers));

// 3. DB round trip: a recorded failing OOS row blocks; a pass allows; missing allows.
const tag = '__test_gate__';
const testedAt = Date.now();
const saved = await layers.recordBacktestGateRows([
  { symbol: 'TESTSYM', tf: '1d', strategyId: 'ema_trend', gate: false, reason: 'OOS return -2.10% <= 0%; profit factor 0.80 < 1.25', bars: 3400, split: 2380, oosReturnPct: -2.1, oosPf: 0.8, oosTrades: 15, oosMaxDdPct: 7.5 },
  { symbol: 'TESTSYM', tf: '1d', strategyId: 'vol_breakout', gate: true, bars: 3400, split: 2380, oosReturnPct: 4.2, oosPf: 1.6, oosTrades: 20, oosMaxDdPct: 6 },
  { symbol: 'TESTSYM', tf: '1d', strategyId: 'breakout', gate: true, bars: 3400, split: 2380, oosReturnPct: 3.0, oosPf: 1.4, oosTrades: 18, oosMaxDdPct: 5, doubleCostReturnPct: -0.5 },
], { tag, testedAt });
check('gate rows persist to backtest_gate table', saved === 3, `saved=${saved}`);
const failV = await layers.getBacktestGateVerdict({ symbol: 'TESTSYM', tf: '1d', strategyId: 'ema_trend', tag });
check('failing OOS row blocks promotion', failV.ok === false && failV.tested === true && failV.oosReturnPct === -2.1, JSON.stringify(failV));
const okV = await layers.getBacktestGateVerdict({ symbol: 'TESTSYM', tf: '1d', strategyId: 'vol_breakout', tag });
check('passing OOS row allows promotion', okV.ok === true && okV.tested === true && okV.oosTrades === 20, JSON.stringify(okV));
const fragileV = await layers.getBacktestGateVerdict({ symbol: 'TESTSYM', tf: '1d', strategyId: 'breakout', tag });
check('fragile edge failing at 2x costs is blocked', fragileV.ok === false && /2x costs/.test(fragileV.reason || ''), JSON.stringify(fragileV));
const missV = await layers.getBacktestGateVerdict({ symbol: 'NOSYM', tf: '1d', strategyId: 'ema_trend', tag });
check('untested configuration is not blocked', missV.ok === true && missV.tested === false);
const db = await layers.ensureLayerSchema();
db.prepare('DELETE FROM backtest_gate WHERE tag = ?').run(tag);

// 4. Wiring trace in the desk cycle.
const firmSrc = fs.readFileSync(path.join(root, 'src/firm.js'), 'utf8');
check('trace: firm cycle reads large-history gate verdict', /getBacktestGateVerdict\(\{ symbol: desk\.symbol, tf: desk\.tf, strategyId: candStrategyId \}\)/.test(firmSrc));
check('trace: firm cycle passes backtestGateOk into promotionGate', /backtestGateOk: historyGate\.ok/.test(firmSrc));
check('trace: live desks are not demoted by the new history gate', /if \(desk\.status !== 'live'\) \{\s*try \{\s*if \(typeof process/.test(firmSrc));
const gateSrc = fs.readFileSync(path.join(root, 'scripts/layers/gate_backtest.mjs'), 'utf8');
check('trace: gate script uses shared evaluateBacktestGate and persists pass+fail rows', /evaluateBacktestGate\(oos, GATE\)/.test(gateSrc) && /recordBacktestGateRows\(/.test(gateSrc));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
