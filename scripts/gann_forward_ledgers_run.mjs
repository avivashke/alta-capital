// Cron-ready paper-only wrapper for BOTH Gann forward ledgers (dry run only).
//
// Runs, under one single-instance lock:
//   1. scripts/gann_time_cycle_forward_ledger.mjs  (gann_time_cycle + volTarget, 5 symbols, 1d)
//   2. scripts/gann_forward_ledger.mjs             (cycle_49_type, BTCUSDT, 4h)
//
// Paper-dry only. No live trading, no promotion, no queueing, no server restart.
// Append-only structured log: reports/gann-forward-ledgers-run-log.jsonl
// Single-instance lock:       reports/.gann-forward-ledgers.lock (removed on exit)
//
// Usage: node --no-warnings scripts/gann_forward_ledgers_run.mjs [--mode=paper-dry]
// Optional override: FORWARD_NOW=<ms> (tests only)
// Exit: 0 ok / refused data (logged), 2 bad mode or lock held, 3 spec mismatch, 4 runner error.
import { runAllLedgers } from '../src/gann_ledger_runner.js';

const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.slice('--mode='.length) : 'paper-dry';

const out = runAllLedgers({ cwd: process.cwd(), env: process.env, now: Number(process.env.FORWARD_NOW) || Date.now(), mode });

if (out.code === 'mode_not_allowed') {
  console.error(JSON.stringify({ ok: false, code: 'mode_not_allowed', mode, allowedModes: out.allowedModes }));
  process.exit(2);
}
if (out.code === 'lock_held') {
  console.error(JSON.stringify({ ok: false, code: 'lock_held', runId: out.runId, holder: out.holder }));
  process.exit(2);
}

const summary = {
  ok: out.ok,
  code: out.code,
  runId: out.runId,
  mode: out.mode,
  startedAt: out.startedAt,
  finishedAt: out.finishedAt,
  anyRefused: out.anyRefused,
  anyStateChanged: out.anyStateChanged,
  ledgers: out.results.map((r) => ({
    id: r.id,
    invoked: r.invoked,
    ok: r.ok,
    refused: r.refused,
    refusal: r.refusal,
    exitCode: r.exitCode,
    specHash: r.specHash,
    specCheck: r.specCheck?.code,
    stateChanged: r.stateChanged,
    reportsRewritten: r.reportsRewritten,
    reportBytesRestored: r.reportBytesRestored,
    duplicates: r.duplicates,
    tradesLost: r.tradesLost,
    before: r.before ? { status: r.before.status, scored: r.before.scored, closedTrades: r.before.closedTrades, fresh: r.before.fresh, continuityOk: r.before.continuityOk } : null,
    after: r.after ? { status: r.after.status, scored: r.after.scored, closedTrades: r.after.closedTrades, fresh: r.after.fresh, continuityOk: r.after.continuityOk } : null,
  })),
};
console.log(JSON.stringify(summary, null, 2));

if (out.code === 'refuse_spec_mismatch') process.exit(3);
if (out.code === 'runner_error') process.exit(4);
process.exit(0);
