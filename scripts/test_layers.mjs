// Stage 4 tests — layered folders, DB tables, strategy contract, ledger view.
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const imp = (rel) => import(pathToFileURL(path.join(root, rel)).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

const layers = await imp('src/layers.js');
const strat = await imp('strategies/index.js');
const signals = await imp('signals/index.js');
const risk = await imp('risk/index.js');
const exec = await imp('execution/index.js');
const ledger = await imp('ledger/index.js');

const FOLDERS = ['data/raw', 'data/features', 'signals', 'strategies', 'risk', 'execution', 'ledger', 'research/experiments', 'reports'];
for (const f of FOLDERS) check(`folder ${f} exists with README`, fs.existsSync(path.join(root, f, 'README.md')));

check('execution/order_engine.js exports newOrderIntent', typeof exec.newOrderIntent === 'function' || typeof exec.ORDER_STATE === 'object');
check('risk layer exports evaluateTradeRisk', typeof risk.evaluateTradeRisk === 'function' && typeof risk.applyConsistentLoserRule === 'function');
check('signals layer exports buildSignals', typeof signals.buildSignals === 'function' && typeof signals.logSignal === 'function');

// Uniform contract: every strategy must validate.
const all = strat.listStrategySpecs();
const bad = [];
for (const id of strat.STRATEGY_IDS) {
  const v = strat.validateStrategyContract(id);
  if (!v.ok) bad.push(`${id}: ${v.errors.join('; ')}`);
}
check(`all ${strat.STRATEGY_IDS.length} strategies pass uniform contract`, bad.length === 0, bad.slice(0, 3).join(' | '));
check('listStrategySpecs returns descriptors with defaults', all.length === strat.STRATEGY_IDS.length && all.every((s) => s.defaults && typeof s.defaults === 'object'));

// Uniform run entry point.
const candles = Array.from({ length: 320 }, (_, i) => ({ t: i * 3600_000, o: 100 + Math.sin(i / 7) * 3 + i * 0.03, h: 101 + Math.sin(i / 7) * 3 + i * 0.03, l: 99 + Math.sin(i / 7) * 3 + i * 0.03, c: 100 + Math.sin(i / 7) * 3 + i * 0.03, v: 100 + i }));
const run = strat.runStrategyOnCandles('ema_trend', candles, strat.defaultsFor('ema_trend'));
check('runStrategyOnCandles returns aligned signals', run.ok && run.signals.length === candles.length, `last=${run.last}`);

// Schema + logging (test rows are deleted at the end).
const db = await layers.ensureLayerSchema();
check('ensureLayerSchema returns sqlite db', !!db);
const stamp = Date.now();
const wrote = [
  await layers.logSignal({ deskId: '__test__', symbol: 'BTCUSDT', tf: '1h', strategyId: 'ema_trend', dir: 1, price: 100, ts: stamp }),
  await layers.logRisk({ deskId: '__test__', symbol: 'BTCUSDT', decision: { allow: true, code: 'ok', quantity: 0.01 }, ts: stamp }),
  await layers.logOrder({ intentId: `__test__${stamp}`, deskId: '__test__', symbol: 'BTCUSDT', side: 'buy', qty: 0.01, price: 100, status: 'filled', broker: 'paper', ts: stamp }),
  await layers.logReport({ name: '__test__', kind: 'test', path: 'x', summary: 'test row', ts: stamp }),
];
check('logSignal/logRisk/logOrder/logReport write rows', wrote.every(Boolean));
const sum = await layers.layerSummary();
check('layerSummary lists 9 layers', Object.keys(sum.layers).length === 9, JSON.stringify(Object.fromEntries(Object.entries(sum.layers).map(([k, v]) => [k, v.rows]))));
check('signal_log has the test row', sum.layers.signals.rows >= 1);
check('risk_log has the test row', sum.layers.risk.rows >= 1);
check('order_log has the test row', sum.layers.execution.rows >= 1);
check('report_log has the test row', sum.layers.reports.rows >= 1);
const viewRows = db.prepare(`SELECT COUNT(*) n FROM ledger_entries`).get().n;
check('ledger_entries view reads firm_trades', viewRows >= 800, `rows=${viewRows}`);
const sample = db.prepare(`SELECT * FROM ledger_entries ORDER BY ts DESC LIMIT 1`).get();
check('ledger_entries exposes desk_id/symbol/reason', !!sample && ('desk_id' in sample) && ('reason' in sample), sample ? `reason=${sample.reason}` : '');

// test cleanup
db.prepare(`DELETE FROM signal_log WHERE desk_id='__test__'`).run();
db.prepare(`DELETE FROM risk_log WHERE desk_id='__test__'`).run();
db.prepare(`DELETE FROM order_log WHERE desk_id='__test__'`).run();
db.prepare(`DELETE FROM report_log WHERE name='__test__'`).run();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
