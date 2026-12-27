// Horizon Programme — unit tests for the pure machinery: weekly aggregation,
// verbatim gates, data sufficiency, one-shot family selection, rule smoke test,
// and registry-catalogue sync. No DB writes; the loader is exercised read-only.
// Run: /opt/node26/bin/node --no-warnings scripts/test_horizon_programme.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { SPECS, aggregateWeekly, evaluateGate, dataSufficient, selectDueFamilies, buildHorizonRule } from './horizon_programme.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

// --- aggregateWeekly: 21 daily bars from a Monday -> 3 closed weekly bars ---
ok('aggregateWeekly builds closed Monday-start weeks with correct OHLC', () => {
  const DAY = 24 * 3600e3;
  const monday = Date.UTC(2026, 0, 5); // 2026-01-05 is a Monday
  assert.equal(new Date(monday).getUTCDay(), 1);
  const daily = [];
  for (let i = 0; i < 21; i++) daily.push({ ts: monday + i * DAY, o: 100 + i, h: 110 + i, l: 90 + i, c: 105 + i });
  const cutoff = monday + 21 * DAY; // third week just closed
  const weeks = aggregateWeekly(daily, cutoff);
  assert.equal(weeks.length, 3);
  assert.equal(weeks[0].ts, monday);
  assert.equal(weeks[0].o, 100);
  assert.equal(weeks[0].c, 105 + 6);
  assert.equal(weeks[0].h, 110 + 6);
  assert.equal(weeks[0].l, 90);
  // Mid-third-week cutoff: only 2 closed weeks.
  assert.equal(aggregateWeekly(daily, monday + 17 * DAY).length, 2);
  // A week with < 5 daily bars is dropped.
  const sparse = daily.slice(0, 10); // week1 full (7), week2 has 3 bars
  assert.equal(aggregateWeekly(sparse, monday + 21 * DAY).length, 1);
});

// --- evaluateGate: short_term (hit rate is NOT a criterion) ---
ok('short_term gate passes on bottom line even with a low hit rate', () => {
  const g = evaluateGate('short_term', { trades: 40, netPnl: 120.5, expectancy: 3.01, hitRate: 0.31, p: 0.01, q: 0.02 });
  assert.equal(g.pass, true);
});
ok('short_term gate fails on each frozen condition', () => {
  assert.equal(evaluateGate('short_term', { trades: 40, netPnl: -1, expectancy: -0.02, hitRate: 0.9, p: 0.001, q: 0.001 }).pass, false);
  assert.equal(evaluateGate('short_term', { trades: 29, netPnl: 100, expectancy: 3, hitRate: 0.9, p: 0.001, q: 0.001 }).pass, false);
  assert.equal(evaluateGate('short_term', { trades: 40, netPnl: 100, expectancy: 3, hitRate: 0.9, p: 0.06, q: 0.001 }).pass, false);
  assert.equal(evaluateGate('short_term', { trades: 40, netPnl: 100, expectancy: 3, hitRate: 0.9, p: 0.001, q: 0.2 }).pass, false);
});

// --- evaluateGate: gann_swing (hit >= 0.70 is a hard condition) ---
ok('gann_swing gate enforces hit >= 0.70', () => {
  assert.equal(evaluateGate('gann_swing', { trades: 40, netPnl: 100, expectancy: 2.5, hitRate: 0.70, p: 0.01, q: 0.02 }).pass, true);
  assert.equal(evaluateGate('gann_swing', { trades: 40, netPnl: 100, expectancy: 2.5, hitRate: 0.699, p: 0.01, q: 0.02 }).pass, false);
  assert.equal(evaluateGate('gann_swing', { trades: 40, netPnl: 100, expectancy: 2.5, hitRate: null, p: 0.01, q: 0.02 }).pass, false);
  assert.equal(evaluateGate('gann_swing', { trades: 40, netPnl: -5, expectancy: -0.1, hitRate: 0.9, p: 0.01, q: 0.02 }).pass, false);
});

// --- dataSufficient ---
ok('dataSufficient reports shortfalls per symbol', () => {
  const spec = SPECS.find((s) => s.series === 'HS4_DonchianIgnition15m_BTC_15m');
  const no = dataSufficient(spec, { BTCUSDT: 5648 });
  assert.equal(no.sufficient, false);
  assert.deepEqual(no.shortfalls, [{ symbol: 'BTCUSDT', have: 5648, need: 17280 }]);
  assert.equal(dataSufficient(spec, { BTCUSDT: 17280 }).sufficient, true);
  const pooled = SPECS.find((s) => s.series === 'HL1_WeeklyEmaTrend_POOLED_1w');
  assert.equal(dataSufficient(pooled, { BTCUSDT: 488, ETHUSDT: 200 }).sufficient, false);
  assert.equal(dataSufficient(pooled, { BTCUSDT: 488, ETHUSDT: 488 }).sufficient, true);
});

// --- selectDueFamilies: one-shot, family-as-a-unit ---
ok('selectDueFamilies runs full untested sufficient families only, once', () => {
  const cov = {};
  for (const s of SPECS) {
    cov[s.series] = {};
    for (const sym of s.symbols) cov[s.series][sym] = s.tf === '15m' ? 5648 : 99999;
  }
  const due1 = selectDueFamilies({ series: {} }, cov).map((g) => g.family).sort();
  assert.deepEqual(due1, ['LONG-1', 'MEDIUM-1', 'SHORT-1']); // SHORT-2 blocked by 15m data
  const state = { series: {} };
  for (const s of SPECS.filter((x) => x.bhFamily === 'SHORT-1')) state.series[s.series] = { status: 'tested' };
  const due2 = selectDueFamilies(state, cov).map((g) => g.family).sort();
  assert.deepEqual(due2, ['LONG-1', 'MEDIUM-1']); // SHORT-1 never re-runs
});

// --- buildHorizonRule smoke: every frozen spec builds a full rule ---
ok('every frozen spec builds a rule with entry/exit/stop/atr', () => {
  const bars = [];
  let p = 100;
  for (let i = 0; i < 400; i++) { p *= 1 + 0.002 * Math.sin(i / 9) + 0.001; bars.push({ ts: i, o: p, h: p * 1.01, l: p * 0.99, c: p }); }
  for (const key of ['HS1', 'HS2', 'HS3', 'HS4', 'HM1', 'HM2', 'HL1', 'HL2']) {
    const rule = buildHorizonRule(key, bars);
    for (const fn of ['entryAt', 'exitAt', 'atrAt', 'stopAt']) assert.equal(typeof rule[fn], 'function', `${key}.${fn}`);
  }
});

// --- registry builder catalogue stays in sync with SPECS ---
ok('registry builder catalogue contains every programme series id', () => {
  const builder = fs.readFileSync(path.join(ROOT, 'scripts', 'build_strategy_registry.mjs'), 'utf8');
  for (const s of SPECS) assert.ok(builder.includes(s.series), `builder missing ${s.series}`);
});

console.log(`\n${passed} tests passed`);
