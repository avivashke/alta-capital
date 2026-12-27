// Tests for the 7-ledger forward paper runner (5 asset-TA + 2 Gann).
// Pure logic + temp-dir integration. No live DB writes, no live files touched.
// Run: node --no-warnings scripts/test_asset_ta_forward_ledgers_runner.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ASSET_LEDGER_SPECS, GANN_LEDGERS, ALL_LEDGERS, DEFAULT_STATE_DIR, TAX_RATE,
  detectPromotionGate, parseYahooChart, fetchYahooDaily, simulateAssetLedger,
  computeAssetTrade, updateAssetLedgerState, mergeLedgerTrades, tradeKey,
  runForwardLedgers, buildInitialAssetState, initialGannState,
} from '../src/asset_ta_forward_ledgers.js';
import {
  extractReportState, runAllLedgers, verifyPreregHash, LEDGER_TARGETS,
} from '../src/gann_ledger_runner.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}
const DAY = 86400000;
const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-ta-forward-runner-'));

// ---------- 1. Ledger set and safety flags ----------
assert(ASSET_LEDGER_SPECS.length === 5 && GANN_LEDGERS.length === 2 && ALL_LEDGERS.length === 7 && ALL_LEDGERS.every((l) => l.promotionAllowed === false && l.queueAllowed === false), '7 ledgers (5 asset-TA + 2 Gann), all forbidding promotion and queueing');

// Pre-registered asset ledger ids exist in the frozen opened-ledgers file.
const openedFile = path.resolve(process.cwd(), 'reports/asset-ta-forward-ledgers-2026-12-24.json');
const opened = JSON.parse(fs.readFileSync(openedFile, 'utf8')).opened;
assert(ASSET_LEDGER_SPECS.every((s) => opened.some((o) => o.ledgerId === s.ledgerId && o.promotionAllowed === false && o.queueAllowed === false)), 'all 5 asset ledger ids match the opened-ledger spec file');

// ---------- 2. Promotion / queue refusal gate ----------
const baseState = (id) => ({ ledgerId: id, promotionAllowed: false, queueAllowed: false });
assert(detectPromotionGate([baseState('a'), baseState('b')]).ok === true, 'gate passes when all flags are false');
{
  const r = detectPromotionGate([baseState('a'), { ...baseState('b'), promotionAllowed: true }]);
  const r2 = detectPromotionGate([{ ...baseState('a'), queueAllowed: true }]);
  const r3 = detectPromotionGate([{ ...baseState('a'), spec: { promotionAllowed: true } }]);
  const r4 = detectPromotionGate([{ ...baseState('a'), verdict: { queueAllowed: true } }]);
  assert(r.ok === false && r.code === 'promotion_or_queue_enabled' && r.offenders[0].ledgerId === 'b' && r.offenders[0].field === 'promotionAllowed'
    && r2.ok === false && r2.offenders[0].field === 'queueAllowed'
    && r3.ok === false && r3.offenders[0].field === 'spec.promotionAllowed'
    && r4.ok === false && r4.offenders[0].field === 'verdict.queueAllowed', 'promotionAllowed/queueAllowed true (top-level or nested) is refused');
}

// ---------- 3. Yahoo fetch + parse ----------
function yahooJson(symbol, bars) {
  return {
    chart: {
      result: [{
        meta: { symbol },
        timestamp: bars.map((b) => Math.floor(b.t / 1000)),
        indicators: {
          quote: [{
            open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l),
            close: bars.map((b) => b.c), volume: bars.map((b) => b.v || 0),
          }],
          adjclose: [{ adjclose: bars.map((b) => b.adj ?? b.c) }],
        },
      }],
      error: null,
    },
  };
}
{
  const raw = yahooJson('SPY', [
    { t: Date.UTC(2026, 0, 2), o: 100, h: 102, l: 99, c: 101, v: 10, adj: 101 },
    { t: Date.UTC(2026, 0, 2), o: 100, h: 102, l: 99, c: 101, v: 10, adj: 101 },
    { t: Date.UTC(2026, 0, 4), o: 100, h: 102, l: 99, c: 101, v: 10, adj: 50.5 },
  ]);
  const bars = parseYahooChart(raw);
  assert(bars.length === 2 && bars[0].t < bars[1].t && bars[1].c === 50.5, 'Yahoo parse sorts, dedupes and applies adjusted close factor');
  assert(parseYahooChart({}).length === 0 && parseYahooChart(null).length === 0, 'Yahoo parse fails closed on missing chart payload');
}
{
  const seen = [];
  const manyBars = Array.from({ length: 35 }, (_, i) => ({ t: Date.UTC(2026, 0, 2) + i * DAY, o: 100, h: 102, l: 99, c: 101, v: 10 }));
  const fetchFn = async (url, opts) => {
    seen.push({ url, opts });
    return { ok: true, status: 200, json: async () => yahooJson('SPY', manyBars) };
  };
  const bars = await fetchYahooDaily('SPY', { fetchFn, now: Date.UTC(2026, 0, 5) + 40 * DAY });
  assert(bars.length === 35 && /query1\.finance\.yahoo\.com\/v8\/finance\/chart\/SPY\?interval=1d/.test(seen[0].url) && seen[0].opts.headers['User-Agent'].includes('Mozilla'), 'fetchYahooDaily calls the Yahoo chart API with a browser user agent');
  let threw = false;
  try { await fetchYahooDaily('SPY', { fetchFn: async () => ({ ok: false, status: 502, json: async () => ({}) }) }); } catch { threw = true; }
  let threwThin = false;
  try { await fetchYahooDaily('SPY', { fetchFn: async () => ({ ok: true, status: 200, json: async () => yahooJson('SPY', [{ t: 1, o: 1, h: 1, l: 1, c: 1 }]) }) }); } catch { threwThin = true; }
  assert(threw === true && threwThin === true, 'fetchYahooDaily fails closed on HTTP error and thin history');
}

// ---------- 4. Synthetic daily bars for asset simulations ----------
function baseBars({ n = 230, startT = Date.UTC(2026, 0, 1), startPx = 100, step = 0.05 } = {}) {
  const bars = [];
  let px = startPx;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = px + step;
    const h = Math.max(o, c) + Math.min(0.25, Math.abs(step) + 0.05);
    const l = Math.min(o, c) - Math.min(0.25, Math.abs(step) + 0.05);
    bars.push({ t: startT + i * DAY, o, h, l, c, v: 1000 });
    px = c;
  }
  return bars;
}
function e1BarsWithSignal(opts = {}) {
  const bars = baseBars();
  const e = 210;
  // Widen recent true ranges so the ATR14 barriers sit well away from the signal bar.
  for (let k = e - 15; k <= e + 1; k++) {
    bars[k].h = Math.max(bars[k].o, bars[k].c) + 1.5;
    bars[k].l = Math.min(bars[k].o, bars[k].c) - 1.5;
  }
  // Small down then a big down close -> RSI(2) < 10 only at bar e, price still above SMA200.
  bars[e - 2].c = bars[e - 2].o + 0.05;
  bars[e - 1].c = bars[e - 2].c - 0.02;
  bars[e - 1].o = bars[e - 2].c;
  bars[e].c = bars[e - 1].c - 0.8; bars[e].o = bars[e - 1].c;
  // Entry bar e+1: inside barriers.
  bars[e + 1].o = bars[e].c + 0.1; bars[e + 1].h = bars[e + 1].o + 1.5; bars[e + 1].l = bars[e + 1].o - 1.5; bars[e + 1].c = bars[e + 1].o + 0.05;
  // Exit signal bar e+2: close jumps above SMA5, still inside the TP.
  bars[e + 2].o = bars[e + 1].c; bars[e + 2].h = bars[e + 1].o + 2.2; bars[e + 2].l = bars[e + 1].c - 0.5; bars[e + 2].c = bars[e + 1].o + 2.0;
  // Exit fill bar e+3.
  bars[e + 3].o = bars[e + 2].c; bars[e + 3].h = bars[e + 3].o + 0.2; bars[e + 3].l = bars[e + 3].o - 0.2; bars[e + 3].c = bars[e + 3].o;
  if (opts.mutate) opts.mutate(bars, e);
  return { bars, e };
}
const spySpec = ASSET_LEDGER_SPECS.find((s) => s.ledgerId === 'asset-ta-forward-E1_SPY_RSI2_1d');
const e1Ledger = { ...buildInitialAssetState(spySpec, Date.UTC(2026, 0, 1)), openedOn: '2026-01-01', startTs: Date.UTC(2026, 0, 1) };
const nowAfter = (bars) => bars[bars.length - 1].t + 2 * DAY;

// ---------- 5. E1 simulation, barriers, friction, tax ----------
{
  const { bars } = e1BarsWithSignal();
  const sim = simulateAssetLedger(e1Ledger, bars, nowAfter(bars));
  assert(sim.fresh === true && sim.trades.length === 1, 'E1: oversold bounce above SMA200 triggers and closes one trade');
  const tr = sim.trades[0];
  assert(tr.side === 1 && tr.entryAt === new Date(bars[211].t).toISOString() && tr.exitAt === new Date(bars[213].t).toISOString() && tr.exitReason === 'signal'
    && Math.abs(tr.entryPx - bars[211].o) < 1e-6 && Math.abs(tr.exitPx - bars[213].o) < 1e-6, 'E1: entry/exit at next-bar open, exit next open after close>SMA5');
  assert(tr.taxUsd === +(Math.max(0, tr.netPnlUsd) * TAX_RATE).toFixed(2)
    && tr.feesUsd > 0 && tr.spreadUsd > 0 && tr.slippageUsd > 0
    && tr.netPnlUsd === +(tr.grossPnlUsd - tr.feesUsd - tr.spreadUsd - tr.slippageUsd).toFixed(2), 'E1: commission, spread and slippage deducted, 25% tax on positive net');
}
{
  const { bars, e } = e1BarsWithSignal({
    mutate: (b, i) => {
      // Entry bar is normal; the bar after entry opens far below the fixed stop.
      const gapOpen = b[i + 1].o * 0.85;
      b[i + 2] = { t: b[i + 2].t, o: gapOpen, h: gapOpen + 0.1, l: gapOpen - 0.5, c: gapOpen, v: 1000 };
      b[i + 3] = { t: b[i + 3].t, o: gapOpen, h: gapOpen + 0.1, l: gapOpen - 0.1, c: gapOpen, v: 1000 };
    },
  });
  const sim = simulateAssetLedger(e1Ledger, bars, nowAfter(bars));
  const tr = sim.trades[0];
  assert(tr && tr.exitReason === 'stop' && tr.exitPx === tr.entryPx * 0.85, 'E1: gapped stop fills at the worse open, not the stop level');
}
{
  const { bars, e } = e1BarsWithSignal({
    mutate: (b, i) => {
      b[i + 1].l = b[i + 1].o - 50;
      b[i + 1].h = b[i + 1].o + 50;
    },
  });
  const sim = simulateAssetLedger(e1Ledger, bars, nowAfter(bars));
  const tr = sim.trades[0];
  assert(tr && tr.exitReason === 'stop' && tr.exitAt === new Date(bars[211].t).toISOString(), 'E1: when SL and TP are both touched in one bar the stop fills first');
}
{
  const trade = computeAssetTrade(e1Ledger, {
    side: 1, entryAt: '2026-01-02T14:30:00.000Z', exitAt: '2026-01-05T14:30:00.000Z',
    entryPx: 100, exitPx: 101, barsHeld: 1, exitReason: 'signal',
  });
  const shares = Math.max(1, Math.floor(10000 / 100));
  const fees = Math.max(1, shares * 0.005) * 2;
  const spread = shares * 100 * 0.0002 + shares * 101 * 0.0002;
  const slip = shares * 100 * 0.0004 + shares * 101 * 0.0004;
  assert(Math.abs(trade.grossPnlUsd - shares * 1) < 0.01 && Math.abs(trade.feesUsd - fees) < 0.01 && Math.abs(trade.spreadUsd - spread) < 0.01 && Math.abs(trade.slippageUsd - slip) < 0.01, 'E1 equity friction matches the pre-registered formula');
}

// ---------- 6. A2 AUDUSD FX simulation and friction ----------
{
  const audSpec = ASSET_LEDGER_SPECS.find((s) => s.ledgerId === 'asset-ta-forward-A2_AUDUSD_BOLL_1d');
  const ledger = { ...buildInitialAssetState(audSpec, Date.UTC(2026, 0, 1)), openedOn: '2026-01-01', startTs: Date.UTC(2026, 0, 1) };
  const bars = [];
  const startT = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 230; i++) {
    const px = 0.75 + (i % 2 === 0 ? 0.0002 : -0.0002);
    bars.push({ t: startT + i * DAY, o: px, h: px + 0.0004, l: px - 0.0004, c: px, v: 1000 });
  }
  const e = 210;
  bars[e].o = 0.75; bars[e].h = 0.7502; bars[e].l = 0.745; bars[e].c = 0.7455;
  bars[e + 1].o = 0.7456; bars[e + 1].h = 0.7460; bars[e + 1].l = 0.7454; bars[e + 1].c = 0.7458;
  bars[e + 2].o = 0.7458; bars[e + 2].h = 0.7505; bars[e + 2].l = 0.7456; bars[e + 2].c = 0.7502;
  bars[e + 3].o = 0.7502; bars[e + 3].h = 0.7504; bars[e + 3].l = 0.7500; bars[e + 3].c = 0.7502;
  const sim = simulateAssetLedger(ledger, bars, nowAfter(bars));
  const tr = sim.trades[0];
  assert(sim.fresh === true && tr && tr.ledgerId === 'asset-ta-forward-A2_AUDUSD_BOLL_1d'
    && tr.carryUsd > 0 && tr.feesUsd > 0 && tr.spreadUsd > 0 && tr.slippageUsd > 0 && tr.taxUsd >= 0
    && tr.units === +(10000 / tr.entryPx).toFixed(6), 'A2 AUDUSD: triggers on lower band + ADX<20 with FX friction, carry, tax and units=$10,000/entry');
}

// ---------- 7. R3 simulation, time exit, short side, R3 friction ----------
{
  const r3Spec = ASSET_LEDGER_SPECS.find((s) => s.ledgerId === 'asset-ta-forward-R3_MR_SPY_1d');
  const ledger = { ...buildInitialAssetState(r3Spec, Date.UTC(2026, 0, 1)), openedOn: '2026-01-01', startTs: Date.UTC(2026, 0, 1) };
  const { bars, e } = e1BarsWithSignal({
    mutate: (b, i) => {
      // Keep bars entryIdx..entryIdx+4 flat and below SMA5 so time exit at entryIdx+5 open fires first.
      for (let k = 1; k <= 5; k++) {
        const p = b[i + 1].o;
        b[i + k] = { t: b[i + k].t, o: p, h: p + 0.1, l: p - 0.9, c: p - 0.5 - 0.01 * k, v: 1000 };
      }
    },
  });
  const sim = simulateAssetLedger(ledger, bars, nowAfter(bars));
  const tr = sim.trades[0];
  assert(tr && tr.exitReason === 'time' && tr.exitAt === new Date(bars[216].t).toISOString(), 'R3: max hold 5 bars exits at the open of entryIdx+5');
  const trade = computeAssetTrade(ledger, { side: 1, entryAt: '2026-01-02T14:30:00.000Z', exitAt: '2026-01-05T14:30:00.000Z', entryPx: 46.28125, exitPx: 46.59375, barsHeld: 2, exitReason: 'signal' });
  const shares = Math.max(1, Math.floor(10000 / 46.28125));
  const orderValue = shares * 46.28125;
  const commission = Math.max(1, Math.min(shares * 0.005, orderValue * 0.0025));
  assert(Math.abs(trade.feesUsd - commission * 2) < 0.02 && Math.abs(trade.spreadUsd - (shares * 46.28125 * 0.0002 + shares * 46.59375 * 0.0002)) < 0.02, 'R3 friction: capped commission and 2 bp spread per fill');

  // Short-side mirror: downtrend, two up closes -> RSI(2)>90 and close < EMA200.
  const sb = baseBars({ step: -0.05, startPx: 300 });
  const se = 210;
  sb[se - 1].c = sb[se - 2].c + 0.02; sb[se - 1].o = sb[se - 2].c; sb[se - 1].h = sb[se - 1].c + 0.02; sb[se - 1].l = sb[se - 1].o - 0.02;
  sb[se].c = sb[se - 1].c + 1.0; sb[se].o = sb[se - 1].c; sb[se].h = sb[se].c + 0.02; sb[se].l = sb[se].o - 0.02;
  sb[se + 1] = { t: sb[se].t + DAY, o: sb[se].c, h: sb[se].c + 0.05, l: sb[se].c - 0.05, c: sb[se].c - 0.01, v: 1000 };
  sb[se + 2] = { t: sb[se].t + 2 * DAY, o: sb[se + 1].c, h: sb[se + 1].c + 0.05, l: sb[se + 1].c - 0.6, c: sb[se + 1].c - 0.5, v: 1000 };
  sb[se + 3] = { t: sb[se].t + 3 * DAY, o: sb[se + 2].c, h: sb[se + 2].c + 0.05, l: sb[se + 2].c - 0.05, c: sb[se + 2].c, v: 1000 };
  const simShort = simulateAssetLedger(ledger, sb, nowAfter(sb));
  assert(simShort.trades.some((t) => t.side === -1), 'R3: short side triggers when RSI(2)>90 below EMA200');
}

// ---------- 8. Forward window start, freshness, idempotency, open position ----------
{
  const { bars } = e1BarsWithSignal();
  const lateLedger = { ...e1Ledger, openedOn: '2026-12-31', startTs: Date.UTC(2027, 0, 1) };
  const sim = simulateAssetLedger(lateLedger, bars, nowAfter(bars));
  assert(sim.trades.length === 0 && sim.fresh === true, 'no trade enters before the pre-registered forward start');
  const stale = simulateAssetLedger(e1Ledger, bars.slice(0, 215), nowAfter(bars));
  assert(stale.status === 'refuse_stale' && stale.fresh === false && stale.trades.length === 0, 'stale bars refuse to score');
}
{
  const { bars } = e1BarsWithSignal();
  const sim = simulateAssetLedger(e1Ledger, bars, nowAfter(bars));
  const first = updateAssetLedgerState({ ...e1Ledger, trades: [] }, sim, nowAfter(bars));
  const second = updateAssetLedgerState(first.state, sim, nowAfter(bars));
  const preserved = updateAssetLedgerState(first.state, { ...sim, trades: [], status: 'refuse_stale', fresh: false, reason: 'stale' }, nowAfter(bars));
  const dup = mergeLedgerTrades([], [sim.trades[0], { ...sim.trades[0] }]);
  assert(first.added === 1 && first.state.trades.length === 1
    && second.added === 0 && second.matched === 1 && second.state.trades.length === 1 && second.duplicates === 0
    && preserved.state.trades.length === 1 && preserved.preserved === 1 && preserved.tradesLost === 0
    && dup.duplicates === 1 && dup.trades.length === 1, 'append-only merge: first run appends, repeat adds no duplicate, refused recompute never drops, duplicate keys collapse');
}
{
  const spec = ASSET_LEDGER_SPECS.find((s) => s.ledgerId === 'asset-ta-forward-R3_MR_SPY_1d');
  const ledger = { ...buildInitialAssetState(spec, Date.UTC(2026, 0, 1)), openedOn: '2026-01-01', startTs: Date.UTC(2026, 0, 1) };
  const bars = baseBars();
  const e = 216;
  for (let k = e - 15; k <= e + 1; k++) {
    bars[k].h = Math.max(bars[k].o, bars[k].c) + 1.5;
    bars[k].l = Math.min(bars[k].o, bars[k].c) - 1.5;
  }
  bars[e - 2].c = bars[e - 2].o + 0.05;
  bars[e - 1].c = bars[e - 2].c - 0.02; bars[e - 1].o = bars[e - 2].c;
  bars[e].c = bars[e - 1].c - 0.8; bars[e].o = bars[e - 1].c;
  bars[e + 1] = { t: bars[e + 1].t, o: bars[e].c + 0.1, h: bars[e].c + 1.6, l: bars[e].c - 1.4, c: bars[e].c + 0.12, v: 1000 };
  // entry at last bar index -> trade still open.
  const trimmed = bars.slice(0, e + 2);
  const sim = simulateAssetLedger(ledger, trimmed, nowAfter(trimmed));
  assert(sim.trades.length === 0 && sim.openPosition && sim.openPosition.side === 1 && Number.isFinite(sim.openPosition.stopLoss) && Number.isFinite(sim.openPosition.takeProfit), 'triggered but not yet closed trade is kept as openPosition with SL/TP');
}

// ---------- 9. Gann recovery fix (stale refusal and crash restore) ----------
const FAKE_RUNNER = `
import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync('control.json', 'utf8'));
if (c.crash) { try { fs.rmSync(c.outJson, { force: true }); } catch {} process.exit(1); }
const trades = c.trades || [];
const report = {
  generatedAt: new Date().toISOString(), specHash: c.specHash,
  verdict: { status: c.status || 'open', scored: c.scored ?? true, reason: 'fake', metrics: { closedTrades: trades.length } },
  data: { freshness: { fresh: c.fresh ?? true }, continuity: { ok: c.continuityOk ?? true } },
  trades,
};
fs.writeFileSync(c.outJson, JSON.stringify(report, null, 2));
fs.writeFileSync(c.outMd || 'reports/out.md', '# fake');
`;
{
  const dir = path.join(tmp, 'gann-recovery');
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fake_runner.mjs'), FAKE_RUNNER);
  const liveSpec = { strategy: 'fake', minTrades: 30 };
  const prereg = { spec: liveSpec, specHash: sha(liveSpec) };
  fs.writeFileSync(path.join(dir, 'reports', 'prereg.json'), JSON.stringify(prereg));
  const trade = { symbol: 'BTCUSDT', dir: 1, entryAt: '2026-12-21T16:00:00.000Z', exitAt: '2026-12-23T16:00:00.000Z', netPnlUsd: 12.5 };
  const control = (o = {}) => fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify({ specHash: prereg.specHash, outJson: 'reports/out.json', status: 'open', trades: [trade], ...o }));
  const target = { id: 'fake', label: 'fake', script: 'fake_runner.mjs', preregFile: 'reports/prereg.json', outJson: 'reports/out.json', outMd: 'reports/out.md', liveSpec };
  const opts = { cwd: dir, lockFile: 'reports/.run.lock', logFile: 'reports/run-log.jsonl', targets: [target] };
  control();
  const r1 = runAllLedgers(opts);
  assert(r1.results[0].after.closedTrades === 1, 'Gann recovery: baseline run records one trade');
  // Stale refusal run returns zero trades: the previous trade must be preserved, not lost.
  control({ status: 'refuse_stale', scored: false, trades: [], fresh: false });
  const r2 = runAllLedgers(opts);
  const afterStale = extractReportState(JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'out.json'), 'utf8')));
  assert(r2.results[0].preservedTrades === 1 && r2.results[0].tradesLost === 0 && afterStale.trades === 1 && afterStale.status === 'refuse_stale', 'Gann recovery: stale refusal preserves the recorded trade');
  // Crash run deletes the report: restore last-known-good bytes, no trade lost.
  control({ crash: true });
  const r3 = runAllLedgers(opts);
  const restored = extractReportState(JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'out.json'), 'utf8')));
  assert(r3.results[0].recovered === true && restored.trades === 1 && r3.results[0].tradesLost === 0
    && r3.results[0].ok === false && r3.code === 'runner_error', 'Gann recovery: crashed run restores the last-known-good report and is still reported as an error');
  // Real prereg hashes still match live specs.
  assert(LEDGER_TARGETS.every((t) => verifyPreregHash({ preregPath: path.resolve(process.cwd(), t.preregFile), liveSpec: t.liveSpec }).ok), 'both real Gann prereg hashes still match their live specs');
}

// ---------- 10. Full 7-ledger integration in a temp dir ----------
function makeAssetBars(symbol, endT) {
  const bars = baseBars({ n: 230, startT: endT - 229 * DAY });
  if (symbol === 'AUDUSD=X') {
    for (let i = 0; i < bars.length; i++) {
      const px = 0.75 + (i % 2 === 0 ? 0.0002 : -0.0002);
      bars[i] = { t: endT - (229 - i) * DAY, o: px, h: px + 0.0004, l: px - 0.0004, c: px, v: 1000 };
    }
  }
  return bars;
}
{
  const dir = path.join(tmp, 'full');
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data', 'forward-ledgers'), { recursive: true });
  const e1Crafted = e1BarsWithSignal().bars;
  const endT = e1Crafted[e1Crafted.length - 1].t;
  const barsBySymbol = {
    SPY: e1Crafted,
    QQQ: e1Crafted,
    'AUDUSD=X': makeAssetBars('AUDUSD=X', endT),
  };
  // Pre-seed one asset ledger with an early forward start so a trade triggers in the test window.
  const seed = { ...buildInitialAssetState(spySpec, endT - 229 * DAY), openedOn: '2026-01-01', startTs: Date.UTC(2026, 0, 1) };
  fs.writeFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), JSON.stringify(seed, null, 2));
  const fetchFn = async (url) => {
    const m = url.match(/chart\/([^?]+)/);
    const sym = decodeURIComponent(m[1]);
    return { ok: true, status: 200, json: async () => yahooJson(sym, barsBySymbol[sym] || barsBySymbol.SPY) };
  };
  let gannCalls = 0;
  const gannTrade = { symbol: 'BTCUSDT', dir: 1, entryAt: '2026-12-21T16:00:00.000Z', exitAt: '2026-12-23T16:00:00.000Z', exitPrice: 46677.58, entryPrice: 45185.41, netPnlUsd: 310.23, costUsd: 20 };
  const gannRunner = () => {
    gannCalls += 1;
    for (const t of LEDGER_TARGETS) {
      const report = {
        generatedAt: new Date().toISOString(), specHash: 'x',
        verdict: { status: 'open', scored: true, promotionAllowed: false, queueAllowed: false, metrics: { closedTrades: t.id === 'cycle_49_type_btcusdt_4h' ? 1 : 0 } },
        data: { freshness: { fresh: true }, continuity: { ok: true } },
        trades: t.id === 'cycle_49_type_btcusdt_4h' ? [gannTrade] : [],
      };
      fs.writeFileSync(path.join(dir, t.outJson), JSON.stringify(report, null, 2));
    }
    return { ok: true, code: 'ok', results: LEDGER_TARGETS.map((t) => ({ id: t.id, ok: true, refused: false, tradesLost: 0, duplicates: 0 })) };
  };
  const opts = { cwd: dir, now: endT + 2 * DAY, fetchFn, gannRunner };
  const out1 = await runForwardLedgers(opts);
  const files = fs.readdirSync(path.join(dir, 'data', 'forward-ledgers')).filter((f) => f.endsWith('.json'));
  const gannState = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', 'cycle_49_type_btcusdt_4h.json'), 'utf8'));
  assert(out1.ok === true && out1.code === 'ok' && files.length === 7
    && out1.results.filter((r) => r.kind === 'asset-ta').length === 5 && out1.results.some((r) => r.kind === 'asset-ta' && r.added === 1)
    && out1.results.filter((r) => r.kind === 'gann').length === 2 && gannCalls === 1
    && gannState.trades.length === 1 && gannState.promotionAllowed === false && gannState.queueAllowed === false,
    'integration: first run writes 7 ledger files, appends asset + Gann trades, and runs 2 Gann ledgers once');
  const out2 = await runForwardLedgers(opts);
  const gannState2 = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', 'cycle_49_type_btcusdt_4h.json'), 'utf8'));
  const asset2 = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), 'utf8'));
  const logLines = fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', 'run-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert(out2.ok === true && out2.results.every((r) => r.added === 0) && gannState2.trades.length === 1 && asset2.trades.length === 1
    && logLines.length === 2 && logLines[1].ledgers.length === 7 && logLines[1].mode === 'paper-dry', 'integration: repeat run is idempotent and run log records all 7 ledgers');

  // Promotion/queue refusal: no fetch, no Gann call, no state write.
  fs.writeFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), JSON.stringify({ ...asset2, promotionAllowed: true }, null, 2));
  let fetchCalls = 0; let gannCalls2 = 0;
  const before = fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), 'utf8');
  const refused = await runForwardLedgers({
    cwd: dir, now: endT,
    fetchFn: async () => { fetchCalls += 1; return { ok: false, status: 500, json: async () => ({}) }; },
    gannRunner: () => { gannCalls2 += 1; return { ok: true, results: [] }; },
  });
  assert(refused.ok === false && refused.code === 'promotion_or_queue_enabled' && fetchCalls === 0 && gannCalls2 === 0
    && fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), 'utf8') === before, 'runner refuses to run on promotionAllowed true and leaves every ledger file unchanged');
  fs.writeFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), JSON.stringify({ ...asset2, queueAllowed: true }, null, 2));
  const refusedQueue = await runForwardLedgers({ cwd: dir, now: endT, fetchFn, gannRunner });
  assert(refusedQueue.code === 'promotion_or_queue_enabled' && refusedQueue.offenders[0].field === 'queueAllowed', 'runner refuses to run when any ledger has queueAllowed true');
  fs.writeFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), JSON.stringify({ ...asset2, spec: { promotionAllowed: true } }, null, 2));
  let fetchNested = 0;
  const refusedNested = await runForwardLedgers({ cwd: dir, now: endT, fetchFn: async () => { fetchNested += 1; return { ok: false, status: 500, json: async () => ({}) }; }, gannRunner });
  assert(refusedNested.code === 'promotion_or_queue_enabled' && refusedNested.offenders[0].field === 'spec.promotionAllowed' && fetchNested === 0, 'runner refuses on nested spec.promotionAllowed true before any fetch');

  // Fetch failure preserves existing trades and marks the ledger refused.
  fs.writeFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), JSON.stringify(asset2, null, 2));
  const fetchFail = await runForwardLedgers({
    cwd: dir, now: endT,
    fetchFn: async (url) => {
      if (url.includes('/SPY?')) return { ok: false, status: 503, json: async () => ({}) };
      const m = url.match(/chart\/([^?]+)/); const sym = decodeURIComponent(m[1]);
      return { ok: true, status: 200, json: async () => yahooJson(sym, barsBySymbol[sym] || barsBySymbol.QQQ) };
    },
    gannRunner,
  });
  const afterFail = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'forward-ledgers', `${spySpec.ledgerId}.json`), 'utf8'));
  assert(fetchFail.ok === true && fetchFail.results.find((r) => r.id === spySpec.ledgerId).status === 'refuse_fetch' && afterFail.trades.length === 1, 'fetch failure marks refuse_fetch and preserves recorded trades');

  // Lock held by a live process refuses without invoking fetch.
  fs.writeFileSync(path.join(dir, 'data', 'forward-ledgers', '.lock'), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  let fetchLocked = 0;
  const locked = await runForwardLedgers({ cwd: dir, now: endT, fetchFn: async () => { fetchLocked += 1; return { ok: false, status: 500, json: async () => ({}) }; }, gannRunner });
  assert(locked.ok === false && locked.code === 'lock_held' && fetchLocked === 0, 'single-instance lock refuses a concurrent run');
  fs.rmSync(path.join(dir, 'data', 'forward-ledgers', '.lock'), { force: true });

  // Mode must be paper-dry.
  const badMode = await runForwardLedgers({ cwd: dir, now: endT, mode: 'live', fetchFn, gannRunner });
  assert(badMode.ok === false && badMode.code === 'mode_not_allowed', 'non paper-dry mode is refused');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nAsset TA forward ledger runner checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
