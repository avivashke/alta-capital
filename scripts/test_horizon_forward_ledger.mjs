// Test: HM1 BNB forward paper ledger runner.
// 1) Walker equivalence: with startTs=0 the runner's recorded closed trades
//    must match simulate() (the proof engine) trade-for-trade on net, except
//    simulate()'s force-close of a still-open position, which the runner must
//    instead report as openPosition.
// 2) Idempotency: a second run appends nothing.
// 3) Protection: every recorded trade and the open position carry a
//    strategy-built stopLoss and the explicit TP_ABSENT_BY_METHOD flag;
//    promotion/queue flags are false everywhere.
// Run: /opt/node26/bin/node --no-warnings scripts/test_horizon_forward_ledger.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBarsGeneral, buildHorizonRule, SPECS } from './horizon_programme.mjs';
import { simulate } from './ta_strategy_backtest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE = '/opt/node26/bin/node';
const SERIES = 'HM1_Rsi2AltSwing_BNB_1d';
let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hm1-fwd-'));
const scratch = path.join(tmp, 'ledger.json');
const seed = {
  ledgerId: `horizon-forward-${SERIES}`, kind: 'horizon', specId: SERIES,
  label: 'HM1 BNBUSDT RSI(2) swing 1d (forward paper)', asset: 'BNBUSDT', symbol: 'BNBUSDT', tf: '1d',
  technique: 'HM1', venue: 'crypto', sides: 'long',
  params: { rsiPeriod: 2, rsiLongLt: 10, emaRegime: 200, emaExit: 5, atrPeriod: 14, slAtr: 2.0, maxHoldBars: 10 },
  initialNotionalUsd: 10000, notionalUsd: 10000,
  paperOnly: true, promotionAllowed: false, queueAllowed: false, noLiveOrders: true,
  openedOn: '1970-01-01', openedAt: '1970-01-01T00:00:00.000Z', startTs: 0, maxStaleDays: 5,
  status: 'forward-paper-open', reason: null, fresh: null,
  createdAt: new Date().toISOString(), lastRunAt: null, lastBarOpenAt: null,
  trades: [], openPosition: null,
};
fs.writeFileSync(scratch, JSON.stringify(seed, null, 2) + '\n');

const run = () => JSON.parse(execFileSync(NODE, ['--no-warnings', path.join(ROOT, 'scripts', 'horizon_forward_ledger_run.mjs'), '--mode=paper-dry'], {
  cwd: ROOT, env: { ...process.env, HORIZON_FORWARD_LEDGER: scratch }, encoding: 'utf8',
}).trim().split('\n').pop());

const out1 = run();
check('runner ok', out1.ok === true && out1.code === 'ok', JSON.stringify(out1));
const led = JSON.parse(fs.readFileSync(scratch, 'utf8'));

// Reference: the proof engine itself.
const spec = SPECS.find((s) => s.series === SERIES);
const { bars, tfMs } = loadBarsGeneral('BNBUSDT', '1d', Date.now());
const ref = simulate(bars, tfMs, buildHorizonRule('HM1', bars));
const refByEntry = new Map(ref.map((t) => [t.entryIdx, t]));

let openExtra = null;
if (led.openPosition) {
  const openEntryIdx = bars.findIndex((b) => new Date(b.ts).toISOString() === led.openPosition.entryAt);
  openExtra = refByEntry.get(openEntryIdx) || null;
  check('open position corresponds to simulate() force-closed tail trade', !!openExtra && openExtra.exitIdx === bars.length - 1,
    `entryIdx ${openEntryIdx}`);
}
const expectedClosed = ref.filter((t) => t !== openExtra);
check('closed trade count matches simulate()', led.trades.length === expectedClosed.length,
  `ledger ${led.trades.length} vs simulate ${expectedClosed.length}`);
let allMatch = led.trades.length === expectedClosed.length;
if (allMatch) {
  for (let k = 0; k < led.trades.length; k++) {
    const a = led.trades[k]; const b = expectedClosed[k];
    if (Math.abs(a.net - b.net) > 0.011 || a.entryAt !== new Date(bars[b.entryIdx].ts).toISOString()) { allMatch = false; break; }
  }
}
check('every recorded trade matches simulate() entry time and net', allMatch);
check('backtest sample reproduced (77 trades expected on proof window may differ by cutoff)', led.trades.length >= 70, `${led.trades.length} trades`);

const prot = (t) => typeof t.stopLoss === 'number' && t.stopLoss < t.entryPx && t.tpAbsentByMethod === true && t.takeProfit === null
  && t.promotionAllowed === false && t.queueAllowed === false;
check('all closed trades carry stop + TP_ABSENT_BY_METHOD + flags off', led.trades.every(prot));
if (led.openPosition) check('open position carries stop + TP_ABSENT_BY_METHOD + flags off', prot(led.openPosition));
check('ledger flags off', led.promotionAllowed === false && led.queueAllowed === false && led.paperOnly === true);

const before = fs.readFileSync(scratch, 'utf8');
const out2 = run();
const led2 = JSON.parse(fs.readFileSync(scratch, 'utf8'));
check('second run appends nothing', out2.appended === 0 && led2.trades.length === led.trades.length, JSON.stringify(out2));
void before;

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
