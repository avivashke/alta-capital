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
const syncFail = layers.getBacktestGateVerdictSync({ symbol: 'TESTSYM', tf: '1d', strategyId: 'ema_trend', tag });
check('sync verdict matches async verdict (fail row)', syncFail.ok === false && syncFail.tested === true);
const syncOk = layers.getBacktestGateVerdictSync({ symbol: 'TESTSYM', tf: '1d', strategyId: 'vol_breakout', tag });
check('sync verdict matches async verdict (pass row)', syncOk.ok === true && syncOk.tested === true);
const db = await layers.ensureLayerSchema();
db.prepare('DELETE FROM backtest_gate WHERE tag = ?').run(tag);
// Strict promotion/live verdict: must be tested, passing, and verified at 2x costs.
check('strict gate blocks untested configuration', layers.strictBacktestGateVerdict(missV).ok === false && /no large-history evidence/.test(layers.strictBacktestGateVerdict(missV).reason || ''));
check('strict gate blocks passing row without 2x-cost check', layers.strictBacktestGateVerdict(okV).ok === false && /2x-cost check missing/.test(layers.strictBacktestGateVerdict(okV).reason || ''));
check('strict gate allows tested passer with positive 2x-cost return', layers.strictBacktestGateVerdict({ ...okV, doubleCostReturnPct: 2.02 }).ok === true);
check('strict gate blocks tested passer with non-positive 2x-cost return', layers.strictBacktestGateVerdict({ ...okV, doubleCostReturnPct: -0.2 }).ok === false);

// 3b. risk_log persists a risk decision row (used by tickLive on every evaluation).
const riskTs = Date.now();
await layers.logRisk({ deskId: '__test_gate__', symbol: 'TESTSYM', decision: { allow: false, code: 'drawdown_stop', reason: 'test row', quantity: 0, drawdownPct: 20.5 }, ts: riskTs });
const riskRow = db.prepare('SELECT allowed, code, reason FROM risk_log WHERE desk_id = ? AND ts = ?').get('__test_gate__', riskTs);
check('risk_log stores blocked decision evidence', !!riskRow && riskRow.allowed === 0 && riskRow.code === 'drawdown_stop');
db.prepare('DELETE FROM risk_log WHERE desk_id = ? AND ts = ?').run('__test_gate__', riskTs);

// 4. Wiring trace in the desk cycle.
const firmSrc = fs.readFileSync(path.join(root, 'src/firm.js'), 'utf8');
check('trace: firm cycle reads large-history gate verdict for the desk strategy', /getBacktestGateVerdict\(\{ symbol: desk\.symbol, tf: desk\.tf, strategyId: desk\.strategyId \}\)/.test(firmSrc));
check('trace: firm cycle passes backtestGateOk into promotionGate', /backtestGateOk: historyGate\.ok/.test(firmSrc));
check('trace: Stage 6 gate runs for live desks too (no live-desk skip)', /let historyGate = \{ ok: true, tested: false \};\s*try \{\s*if \(typeof process/.test(firmSrc) && !/if \(desk\.status !== 'live'\) \{\s*try \{\s*if \(typeof process/.test(firmSrc));
check('trace: stored backtestGate names its strategy', /desk\.backtestGate = \{ \.\.\.historyGate, strategyId: desk\.strategyId, symbol: desk\.symbol, tf: desk\.tf, recordedAt: gateRecordedAt \}/.test(firmSrc));
check('trace: dry-run promotion checks the strict gate', /const dryGate = strictBacktestGateVerdict\(await getBacktestGateVerdict\(\{ symbol: desk\.symbol, tf: desk\.tf, strategyId: desk\.strategyId \}\)\)/.test(firmSrc) && /backtestGateOk: dryGate\.ok/.test(firmSrc));
check('trace: live cycle uses strict gate (tested + 2x-cost)', /historyGate = strictBacktestGateVerdict\(await getBacktestGateVerdict/.test(firmSrc));
check('trace: Nostro replacement checks the gate', /getBacktestGateVerdictSync\(\{ symbol: desk\.symbol, tf: desk\.tf, strategyId: candBot\.strategyId \}\)/.test(firmSrc));
check('trace: tickLive risk uses the main_50k baseline', /riskPortfolioForState\(store\.state, livePrices\)/.test(firmSrc) && /pf: riskBook\.pf/.test(firmSrc));
check('trace: tickLive logs every risk decision to risk_log', (firmSrc.match(/layerLog\('logRisk'/g) || []).length >= 2);
check('trace: hub closes are written to firm_trades', /recordHubCloses\(desk, hubCloses, reason\)/.test(firmSrc) && /hub_close:/.test(firmSrc));
const sweepSrc = fs.readFileSync(path.join(root, 'src/proof_sweep.js'), 'utf8');
check('trace: proven-desk sweep checks the strict gate before going live', /const gate = strictBacktestGateVerdict\(await getBacktestGateVerdict\(\{ symbol: desk\.symbol, tf: desk\.tf, strategyId: desk\.strategyId \}\)\)/.test(sweepSrc) && /if \(!gate\.ok\) blockers\.push/.test(sweepSrc));
const hubSrc = fs.readFileSync(path.join(root, 'src/portfolio_hub.js'), 'utf8');
check('trace: hub keeps full main_50k trade history (maxTrades >= 5000)', /maxTrades: 5000/.test(hubSrc));
const transferSrc = fs.readFileSync(path.join(root, 'src/nostro_transfer.js'), 'utf8');
check('trace: Nostro champion adoption does not swap live desks', /d\.status !== 'live'/.test(transferSrc));
const gateSrc = fs.readFileSync(path.join(root, 'scripts/layers/gate_backtest.mjs'), 'utf8');
check('trace: gate script uses shared evaluateBacktestGate and persists pass+fail rows', /evaluateBacktestGate\(oos, GATE\)/.test(gateSrc) && /recordBacktestGateRows\(/.test(gateSrc));

// 5. Sync merge keeps gate/demotion evidence and risk snapshot.
const { mergeFirmStates } = await imp('src/state_merge.js');
const demotedDesk = () => [{ id: 'd1', status: 'optimizing', lastRunAt: 1000, lastDemotion: { at: 2000, reason: 'gate' }, backtestGate: { ok: false, recordedAt: 2000 } }];
const liveDesk = () => [{ id: 'd1', status: 'live', lastRunAt: 1000 }];
const staleRisk = { baseline: 'main_50k', checkedAt: 3000, baselineDrawdownPct: 3.71 };
const m1 = mergeFirmStates({ updatedAt: '2026-12-21T06:50:00Z', stateRevision: 10, desks: liveDesk(), risk: null }, { updatedAt: '2026-12-21T06:55:00Z', stateRevision: 11, desks: demotedDesk(), risk: staleRisk });
const m2 = mergeFirmStates({ updatedAt: '2026-12-21T06:55:00Z', stateRevision: 11, desks: demotedDesk(), risk: staleRisk }, { updatedAt: '2026-12-21T06:50:00Z', stateRevision: 10, desks: liveDesk(), risk: null });
check('merge keeps demoted desk demoted (newer shell)', m1.desks[0].status === 'optimizing' && m1.desks[0].backtestGate?.recordedAt === 2000);
check('merge keeps demoted desk demoted (stale shell)', m2.desks[0].status === 'optimizing' && m2.desks[0].backtestGate?.recordedAt === 2000);
check('merge keeps main_50k risk evidence even when other side has none', m1.risk?.baseline === 'main_50k' && m2.risk?.baseline === 'main_50k' && m2.risk?.checkedAt === 3000);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
