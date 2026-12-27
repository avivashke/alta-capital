// Forward paper runner for HM1_Rsi2AltSwing_BNB_1d — the only MEDIUM-horizon
// spec that passed its frozen gate (swing gate, 2026-12-27: 77 trades, net
// +$10,434.11 after friction, hit 0.727, placebo p 0.002, BH q 0.004).
// Pre-registration: reports/horizon-programme-preregistration-2026-12-27.md
// Evidence:         reports/horizon-programme-proof-2026-12-27.json
// Ledger:           data/forward-ledgers/horizon-forward-HM1_Rsi2AltSwing_BNB_1d.json
// Opened by owner approval 2026-12-27 (Aviv). Paper only.
//
// Method: idempotent re-evaluation on closed daily bars from raw_bars, using
// the horizon programme's own frozen machinery — buildHorizonRule('HM1') for
// the signals and makeTrade (ta_strategy_backtest) for friction — so forward
// fills are computed identically to the proof that passed the gate. The walk
// replicates simulate() bar-for-bar, except that a position still open at the
// last closed bar is reported as the ledger's openPosition instead of being
// force-closed. Only positions entered at/after the ledger's startTs are
// recorded; earlier positions are still walked (they gate later entries).
//
// SL/TP (owner rule, commit 172bf69): every recorded position carries the
// strategy-built ATR stop from entry (entry − 2.0×ATR(14), frozen). HM1 is a
// swing method whose exit rule IS its target logic (close > EMA(5), or the
// 10-bar time exit), so take-profit is TP_ABSENT_BY_METHOD — flagged
// explicitly, never invented. A position with no valid stop is never opened.
//
// Refuses to run if the ledger has promotionAllowed or queueAllowed true.
// Run: /opt/node26/bin/node --no-warnings scripts/horizon_forward_ledger_run.mjs [--mode=paper-dry]
// Driven by alta-horizon-forward-hm1.timer (daily, after the UTC day close).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBarsGeneral, buildHorizonRule, SPECS } from './horizon_programme.mjs';
import { makeTrade } from './ta_strategy_backtest.mjs';
import { ema } from '../src/indicators.js';
import { writeFileAtomic } from '../src/gann_ledger_runner.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERIES = 'HM1_Rsi2AltSwing_BNB_1d';
// Tests may point the runner at a scratch ledger via HORIZON_FORWARD_LEDGER.
const LEDGER_PATH = process.env.HORIZON_FORWARD_LEDGER
  ? path.resolve(process.env.HORIZON_FORWARD_LEDGER)
  : path.join(ROOT, 'data', 'forward-ledgers', `horizon-forward-${SERIES}.json`);
const DAY = 24 * 3600e3;

const mode = (process.argv.find((a) => a.startsWith('--mode=')) || '--mode=paper-dry').slice('--mode='.length);
if (mode !== 'paper-dry') {
  console.error(JSON.stringify({ ok: false, code: 'mode_not_allowed', mode }));
  process.exit(2);
}

const round2 = (v) => +Number(v).toFixed(2);
const round6 = (v) => +Number(v).toFixed(6);
const iso = (ts) => new Date(ts).toISOString();

const spec = SPECS.find((s) => s.series === SERIES);
if (!spec) { console.error(JSON.stringify({ ok: false, code: 'spec_missing', series: SERIES })); process.exit(4); }

const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
if (ledger.promotionAllowed || ledger.queueAllowed) {
  console.error(JSON.stringify({ ok: false, code: 'promotion_or_queue_refusal', ledgerId: ledger.ledgerId }));
  process.exit(3);
}

const now = Date.now();
const startTs = Number.isFinite(Number(ledger.startTs)) ? Number(ledger.startTs) : Date.parse(`${ledger.openedOn}T00:00:00Z`);
const { bars, tfMs } = loadBarsGeneral(spec.symbols[0], spec.tf, now);
const lastBar = bars[bars.length - 1] || null;
const lastBarOpenAt = lastBar ? iso(lastBar.ts) : null;

function refuse(status, reason) {
  const next = { ...ledger, status, reason, fresh: false, lastBarOpenAt: lastBarOpenAt ?? ledger.lastBarOpenAt ?? null, lastRunAt: iso(now) };
  writeFileAtomic(LEDGER_PATH, JSON.stringify(next, null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, code: 'refused_data', status, reason, ledgerId: ledger.ledgerId, tradesClosed: (next.trades || []).length, openPosition: !!next.openPosition }));
  process.exit(0);
}

if (bars.length < spec.minBars) refuse('refuse_insufficient_data', `only ${bars.length} closed daily bars (need ${spec.minBars})`);
const staleMs = now - (lastBar.ts + DAY);
const maxStaleDays = Number(ledger.maxStaleDays) || 5;
if (staleMs > maxStaleDays * DAY) refuse('refuse_stale', `latest closed daily bar ${lastBarOpenAt} is ${(staleMs / DAY).toFixed(2)} days old (limit ${maxStaleDays})`);

// Bar-for-bar replica of simulate() (scripts/ta_strategy_backtest.mjs) over
// the frozen HM1 rule, extended to (a) stamp the strategy-built stop on every
// position, (b) leave a still-open position open instead of force-closing it,
// and (c) record only positions entered at/after startTs.
function walkForward() {
  const rule = buildHorizonRule(spec.spec, bars);
  const close = bars.map((b) => b.c);
  const e5 = ema(close, 5); // classification only: HM1 exit = close>EMA(5) (signal) or 10 bars held (time)
  const trades = [];
  let pos = null;
  const n = bars.length;
  const recordClose = (exitIdx, exitPrice, reason) => {
    const t = makeTrade(bars, tfMs, pos.entryIdx, exitIdx, pos.side, exitPrice);
    if (pos.record) {
      trades.push({
        ledgerId: ledger.ledgerId, specId: SERIES, symbol: spec.symbols[0], tf: spec.tf,
        side: t.side, dir: t.side,
        entryAt: iso(bars[t.entryIdx].ts), exitAt: iso(bars[t.exitIdx].ts),
        entryPx: round6(t.entry), exitPx: round6(t.exit),
        units: round6(t.entry ? (Number(ledger.notionalUsd) || 10000) / t.entry : 0), notionalUsd: Number(ledger.notionalUsd) || 10000,
        barsHeld: t.barsHeld, exitReason: reason,
        stopLoss: round6(pos.stop), takeProfit: null, tpAbsentByMethod: true,
        grossPnlUsd: round2(t.gross), frictionUsd: round2(t.cost), netPnlUsd: round2(t.net), net: round2(t.net),
        paperOnly: true, promotionAllowed: false, queueAllowed: false,
      });
    }
    pos = null;
  };
  for (let i = 0; i < n - 1; i++) {
    if (pos) {
      const stop = rule.stopAt ? rule.stopAt(i, pos) : null;
      if (stop != null && bars[i].l <= stop) {
        recordClose(i, Math.min(bars[i].o, stop), 'stop');
      } else if (rule.exitAt(i, pos)) {
        const signal = e5[i] != null && close[i] > e5[i];
        recordClose(i + 1, bars[i + 1].o, signal ? 'signal' : 'time');
      }
    }
    if (!pos) {
      const side = rule.entryAt(i);
      if (side) {
        const atrAtEntry = rule.atrAt ? rule.atrAt(i) : null;
        const cand = { entryIdx: i + 1, side, atr: atrAtEntry };
        cand.stop = rule.stopAt ? rule.stopAt(cand.entryIdx, cand) : null;
        // Owner SL/TP rule: no valid strategy-built stop on the correct side
        // of the entry fill -> the position is never opened.
        const entryPx = bars[cand.entryIdx].o;
        const stopOk = cand.stop != null && (side === 1 ? cand.stop < entryPx : cand.stop > entryPx);
        if (stopOk) pos = { ...cand, record: bars[cand.entryIdx].ts >= startTs };
      }
    }
  }
  let openPosition = null;
  if (pos && pos.record) {
    openPosition = {
      ledgerId: ledger.ledgerId, specId: SERIES, symbol: spec.symbols[0], side: pos.side, dir: pos.side,
      entryAt: iso(bars[pos.entryIdx].ts), entryPx: round6(bars[pos.entryIdx].o),
      units: round6((Number(ledger.notionalUsd) || 10000) / bars[pos.entryIdx].o),
      stopLoss: round6(pos.stop), takeProfit: null, tpAbsentByMethod: true,
      tpNote: 'TP_ABSENT_BY_METHOD — swing method: the strategy exit rule (close > EMA(5) or 10-bar time exit) is the target logic; the ATR stop is mandatory and strategy-built at entry.',
      markPrice: round6(lastBar.c), markAt: iso(lastBar.ts), barsHeld: n - 1 - pos.entryIdx,
      paperOnly: true, promotionAllowed: false, queueAllowed: false,
    };
  }
  return { trades, openPosition };
}

const { trades: walked, openPosition } = walkForward();

// Append-only merge by trade key (Box pattern): a repeat run adds nothing and
// a recompute can never drop or duplicate an already recorded trade.
const keyOf = (t) => `${t.entryAt}|${t.side}|${t.entryPx}`;
const have = new Set((ledger.trades || []).map(keyOf));
let appended = 0;
for (const t of walked) {
  const k = keyOf(t);
  if (have.has(k)) continue;
  ledger.trades.push(t);
  have.add(k);
  appended += 1;
}
ledger.trades.sort((a, b) => (a.entryAt < b.entryAt ? -1 : a.entryAt > b.entryAt ? 1 : 0));
ledger.openPosition = openPosition;
const net = ledger.trades.reduce((s, t) => s + (Number(t.net) || 0), 0);
ledger.status = ledger.trades.length > 0 || openPosition ? 'forward-paper-active' : 'forward-paper-open';
ledger.reason = 'ok';
ledger.fresh = true;
ledger.lastBarOpenAt = lastBarOpenAt;
ledger.lastRunAt = iso(now);
writeFileAtomic(LEDGER_PATH, JSON.stringify(ledger, null, 2) + '\n');
console.log(JSON.stringify({
  ok: true, code: 'ok', ledgerId: ledger.ledgerId, appended, totalTrades: ledger.trades.length,
  net: +net.toFixed(2), openPosition: openPosition ? { entryAt: openPosition.entryAt, entryPx: openPosition.entryPx, stopLoss: openPosition.stopLoss } : null,
  lastBarOpenAt,
}));
