// Cron-ready paper-only runner for 5 asset-TA forward ledgers + 2 Gann forward ledgers.
//
// - Asset-TA (daily, Yahoo): E1 SPY, E1 QQQ, A2 AUDUSD, R3 SPY, R3 QQQ.
// - Gann (existing crypto feeds / candles_cache): gann_time_cycle + volTarget, cycle_49_type.
// - Appends triggered trades to the ledgers under data/forward-ledgers/ (append-only by key).
// - Refuses to run if ANY ledger has promotionAllowed or queueAllowed true.
// - Real friction: fees, spread, slippage, FX carry and 25% tax on positive net P&L.
// Paper only. No live orders, no promotion, no queueing, no server restart.
//
// Usage: node --no-warnings scripts/asset_ta_forward_ledgers_run.mjs [--mode=paper-dry]
// Optional override: FORWARD_NOW=<ms> (tests only)
// Exit: 0 ok/refused data (logged), 2 bad mode or lock held, 3 promotion/queue refusal, 4 runner error.
import { runForwardLedgers } from '../src/asset_ta_forward_ledgers.js';

const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.slice('--mode='.length) : 'paper-dry';

const out = await runForwardLedgers({
  cwd: process.cwd(), env: process.env,
  now: Number(process.env.FORWARD_NOW) || Date.now(), mode,
});

if (out.code === 'mode_not_allowed') {
  console.error(JSON.stringify({ ok: false, code: 'mode_not_allowed', mode, allowedModes: out.allowedModes }));
  process.exit(2);
}
if (out.code === 'lock_held') {
  console.error(JSON.stringify({ ok: false, code: 'lock_held', runId: out.runId, holder: out.holder }));
  process.exit(2);
}
if (out.code === 'promotion_or_queue_enabled') {
  console.error(JSON.stringify({ ok: false, code: out.code, offenders: out.offenders }));
  process.exit(3);
}
if (out.code === 'ledger_state_unreadable') {
  console.error(JSON.stringify({ ok: false, code: out.code, unreadable: out.unreadable }));
  process.exit(4);
}

const summary = {
  ok: out.ok, code: out.code, runId: out.runId, mode: out.mode,
  startedAt: out.startedAt, finishedAt: out.finishedAt,
  anyRefused: out.anyRefused, anyStateChanged: out.anyStateChanged,
  ledgerCount: out.results?.length || 0,
  ledgers: (out.results || []).map((r) => ({
    id: r.id, kind: r.kind, status: r.status, fresh: r.fresh, added: r.added,
    matched: r.matched, duplicates: r.duplicates, preserved: r.preserved,
    tradesLost: r.tradesLost, closedTrades: r.closedTrades, stateChanged: r.stateChanged,
  })),
};
console.log(JSON.stringify(summary, null, 2));

if (out.code === 'refuse_spec_mismatch') process.exit(3);
if (out.code === 'runner_error') process.exit(4);
process.exit(0);
