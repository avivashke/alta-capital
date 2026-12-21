// Tests for the idempotent paper-dry wrapper for BOTH Gann forward ledgers.
// Pure logic + temp-dir integration. No DB writes, no live files touched.
// Run: node --no-warnings scripts/test_gann_forward_ledgers_runner.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  LEDGER_TARGETS, verifyPreregHash, acquireLock, releaseLock, extractReportState,
  runLedgerTarget, runAllLedgers, appendRunLog,
} from '../src/gann_ledger_runner.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}
const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gann-ledger-runner-'));

// --- 1. Real pre-registration files match the frozen live specs. ---
{
  for (const t of LEDGER_TARGETS) {
    const v = verifyPreregHash({ preregPath: path.resolve(process.cwd(), t.preregFile), liveSpec: t.liveSpec });
    assert(v.ok === true && v.code === 'ok' && v.liveHash === v.expectedHash, `${t.id}: real prereg hash matches live spec`);
  }
}

// --- 2. Pre-registration hash guard fails closed. ---
{
  const live = { rule: 'x', threshold: 1 };
  const good = { spec: live, specHash: sha(live) };
  const p = path.join(tmp, 'prereg.json');
  fs.writeFileSync(p, JSON.stringify(good));
  assert(verifyPreregHash({ preregPath: p, liveSpec: live }).ok === true, 'valid prereg passes hash check');

  const tampered = { spec: { rule: 'x', threshold: 0.5 }, specHash: sha(live) };
  fs.writeFileSync(p, JSON.stringify(tampered));
  const v1 = verifyPreregHash({ preregPath: p, liveSpec: live });
  assert(v1.ok === false && v1.code === 'registered_file_tampered', 'tampered prereg spec is refused');

  fs.writeFileSync(p, JSON.stringify(good));
  const changedLive = { rule: 'x', threshold: 0.5 };
  const v2 = verifyPreregHash({ preregPath: p, liveSpec: changedLive });
  assert(v2.ok === false && v2.code === 'live_spec_changed', 'changed live spec is refused');

  const v3 = verifyPreregHash({ preregPath: path.join(tmp, 'missing.json'), liveSpec: live });
  assert(v3.ok === false && v3.code === 'no_registration', 'missing prereg is refused');
}

// --- 3. Single-instance lock: exclusive, stale reclaim, owner-only release. ---
{
  const lock = path.join(tmp, 'run.lock');
  const a = acquireLock(lock, { pid: 11111, now: 1000, isAlive: () => true });
  assert(a.acquired === true, 'first lock acquisition succeeds');
  const b = acquireLock(lock, { pid: 22222, now: 1000, isAlive: () => true });
  assert(b.acquired === false && b.holder.pid === 11111, 'second acquisition while lock is held is refused');
  assert(releaseLock(lock, 22222) === false && fs.existsSync(lock), 'non-owner cannot release the lock');
  const c = acquireLock(lock, { pid: 33333, now: 1000, isAlive: (pid) => pid !== 11111 });
  assert(c.acquired === true && c.staleReclaimed === true, 'stale lock from a dead process is reclaimed');
  assert(releaseLock(lock, 33333) === true && !fs.existsSync(lock), 'owner releases the lock');
}

// --- 4. Only paper-dry mode is allowed. ---
{
  const out = runAllLedgers({ cwd: tmp, mode: 'live', lockFile: 'x.lock', logFile: 'x.log' });
  assert(out.ok === false && out.code === 'mode_not_allowed', 'non paper-dry mode is refused');
  assert(!fs.existsSync(path.join(tmp, 'x.lock')), 'refused mode takes no lock');
}

// --- 5. Temp-dir integration with a fake runner. ---
const FAKE_RUNNER = `
import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync('control.json', 'utf8'));
const trades = c.trades || [];
const report = {
  generatedAt: new Date().toISOString(),
  specHash: c.specHash,
  verdict: { status: c.status || 'open', scored: c.scored ?? true, reason: 'fake runner', metrics: { closedTrades: trades.length } },
  data: { freshness: { fresh: c.fresh ?? true }, continuity: { ok: c.continuityOk ?? true }, latestClosedBarOpenAt: c.latest || '2026-12-21T20:00:00.000Z' },
  trades,
};
fs.writeFileSync(c.outJson, JSON.stringify(report, null, 2));
fs.writeFileSync(c.outMd || 'reports/out.md', '# fake ledger');
`;
{
  const dir = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fake_runner.mjs'), FAKE_RUNNER);
  const liveSpec = { strategy: 'fake', minTrades: 30 };
  const prereg = { spec: liveSpec, specHash: sha(liveSpec) };
  fs.writeFileSync(path.join(dir, 'reports', 'prereg.json'), JSON.stringify(prereg));
  const trade = { symbol: 'BTCUSDT', dir: 1, entryAt: '2026-12-21T16:00:00.000Z', exitAt: '2026-12-23T16:00:00.000Z', netPnlUsd: 12.5 };
  const control = (o = {}) => fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify({
    specHash: prereg.specHash, outJson: 'reports/out.json', status: 'open', trades: [trade], ...o,
  }));
  control();
  const target = {
    id: 'fake', label: 'fake', script: 'fake_runner.mjs',
    preregFile: 'reports/prereg.json', outJson: 'reports/out.json', outMd: 'reports/out.md', liveSpec,
  };
  const opts = { cwd: dir, lockFile: 'reports/.run.lock', logFile: 'reports/run-log.jsonl', targets: [target] };

  // First run: writes reports, state changed.
  const r1 = runAllLedgers(opts);
  assert(r1.ok === true && r1.code === 'ok' && r1.anyStateChanged === true, 'first run writes ledger state');
  assert(r1.results[0].before === null && r1.results[0].after.closedTrades === 1, 'run log records counts before (none) and after (1)');
  assert(r1.results[0].specHash === prereg.specHash, 'run log records the spec hash');
  const jsonAfter1 = fs.readFileSync(path.join(dir, 'reports', 'out.json'), 'utf8');
  assert(!fs.existsSync(path.join(dir, 'reports', '.run.lock')), 'lock is released after the run');

  // Second run, same data: changes nothing, no duplicate trades.
  const r2 = runAllLedgers(opts);
  const jsonAfter2 = fs.readFileSync(path.join(dir, 'reports', 'out.json'), 'utf8');
  assert(r2.ok === true && r2.anyStateChanged === false, 'second run reports no state change');
  assert(r2.results[0].duplicates === 0 && r2.results[0].tradesLost === 0, 'second run has no duplicate or lost trades');
  assert(r2.results[0].reportsRewritten === false && r2.results[0].reportBytesRestored === true, 'second run restores previous report bytes');
  assert(jsonAfter1 === jsonAfter2, 'report JSON bytes are identical after the second run');
  assert(r2.before.fake.closedTrades === r2.after.fake.closedTrades && r2.before.fake.status === r2.after.fake.status, 'before/after counts and status match on repeat');
  const logLines = fs.readFileSync(path.join(dir, 'reports', 'run-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert(logLines.length === 2 && logLines.every((l) => l.mode === 'paper-dry'), 'run log is append-only JSON lines with mode paper-dry');
  assert(logLines[1].specHashes.fake === prereg.specHash && logLines[1].before.fake.closedTrades === 1 && logLines[1].after.fake.closedTrades === 1, 'second log line has spec hash and before/after counts');
  assert(logLines[0].runId !== logLines[1].runId, 'each run has its own run id');

  // Duplicate trades in output are flagged as an error.
  control({ trades: [trade, { ...trade }] });
  const rDupe = runAllLedgers(opts);
  assert(rDupe.results[0].duplicates === 1 && rDupe.code === 'runner_error' && rDupe.ok === false, 'duplicate trades are detected and fail the run');

  // Lost trade is flagged as an error.
  control({ trades: [] });
  const rLost = runAllLedgers(opts);
  assert(rLost.results[0].tradesLost >= 1 && rLost.code === 'runner_error', 'a trade that disappears is detected');

  // Stale refusal status is preserved and logged, not scored.
  control({ status: 'refuse_stale', scored: false, trades: [], fresh: false });
  const rStale = runAllLedgers(opts);
  assert(rStale.results[0].refused === true && rStale.results[0].refusal === 'refuse_stale' && rStale.results[0].after.status === 'refuse_stale', 'runner stale refusal is preserved');
  assert(rStale.anyRefused === true && rStale.code === 'refused_data', 'refused data is marked in the run summary');
  control({ status: 'refuse_gap', scored: false, trades: [], continuityOk: false });
  const rGap = runAllLedgers(opts);
  assert(rGap.results[0].refusal === 'refuse_gap' && rGap.code === 'refused_data', 'runner gap refusal is preserved');

  // Hash tamper: prereg edited or live spec changed -> runner is NOT invoked.
  control();
  fs.writeFileSync(path.join(dir, 'reports', 'prereg.json'), JSON.stringify({ spec: { ...liveSpec, minTrades: 1 }, specHash: prereg.specHash }));
  let spawnCalls = 0;
  const rTamper = runAllLedgers({ ...opts, spawnFn: (...a) => { spawnCalls += 1; return { status: 0, stdout: '', stderr: '' }; } });
  assert(spawnCalls === 0, 'tampered prereg does not invoke the runner');
  assert(rTamper.code === 'refuse_spec_mismatch' && rTamper.ok === false && rTamper.results[0].invoked === false, 'tampered prereg refuses to run');
  assert(rTamper.results[0].specCheck.code === 'registered_file_tampered', 'tampered prereg reason is registered_file_tampered');

  fs.writeFileSync(path.join(dir, 'reports', 'prereg.json'), JSON.stringify(prereg));
  const changedLive = { strategy: 'fake', minTrades: 1 };
  const rLive = runAllLedgers({ ...opts, targets: [{ ...target, liveSpec: changedLive }], spawnFn: () => { spawnCalls += 1; return { status: 0, stdout: '', stderr: '' }; } });
  assert(spawnCalls === 0 && rLive.results[0].specCheck.code === 'live_spec_changed', 'changed live spec refuses to run and does not invoke the runner');

  // Lock held by a live process: second run refuses and changes nothing.
  const lockPath = path.join(dir, 'reports', '.run.lock');
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  let spawnHeld = 0;
  const rHeld = runAllLedgers({ ...opts, spawnFn: () => { spawnHeld += 1; return { status: 0, stdout: '', stderr: '' }; } });
  assert(spawnHeld === 0 && rHeld.code === 'lock_held' && rHeld.ok === false, 'held lock refuses the run without invoking runners');
  assert(fs.existsSync(lockPath), 'held lock is left in place for its owner');
  const heldLines = fs.readFileSync(path.join(dir, 'reports', 'run-log.jsonl'), 'utf8').trim().split('\n');
  assert(JSON.parse(heldLines[heldLines.length - 1]).code === 'lock_held', 'lock refusal is appended to the run log');
  releaseLock(lockPath, process.pid);

  // Direct extractReportState sanity: duplicate keys counted, signature is stable.
  const s = extractReportState({ verdict: { status: 'open', scored: true, metrics: { closedTrades: 2 } }, trades: [trade, trade], data: {} });
  assert(s.duplicateTrades === 1 && s.closedTrades === 2, 'extractReportState counts duplicate trades');
}

// --- 6. Real targets keep the frozen spec hashes and paper-only flags. ---
{
  const h = LEDGER_TARGETS.map((t) => t.liveSpec);
  assert(h.every((s) => s.promotionAllowed === false && s.queueAllowed === false), 'both live specs still forbid promotion and queueing');
  assert(LEDGER_TARGETS.length === 2, 'wrapper covers exactly both forward ledgers');
  const log = path.join(tmp, 'one.log');
  appendRunLog(log, { a: 1 });
  appendRunLog(log, { a: 2 });
  assert(fs.readFileSync(log, 'utf8').trim().split('\n').length === 2, 'appendRunLog appends lines and never truncates');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nLedger runner checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
