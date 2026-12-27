// Idempotent, single-instance paper-only wrapper for BOTH Gann forward ledgers:
//   1. gann_time_cycle + volTarget (5 symbols, 1d)
//   2. cycle_49_type (BTCUSDT, 4h)
//
// This module is paper-dry only. It never trades, never promotes, never queues,
// never restarts a server and never changes a frozen spec or pre-registration.
//
// It provides:
//   - a single-instance lock file (stale locks from dead processes are reclaimed);
//   - a pre-flight spec-hash check against each write-once pre-registration file
//     (fail-closed: a tampered file or a changed live spec refuses to run);
//   - safe repeat invocation: a run that produces the same state restores the
//     previous report bytes, so the second run changes nothing on disk except the
//     append-only run log; duplicate or lost trades are flagged;
//   - a structured JSON-lines run log with spec hash and state counts before/after;
//   - preservation of the runners' own stale/gap refusal statuses.
//
// Paper only. Local only. Dry run only.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { FORWARD_SPEC } from './gann_forward_ledger.js';
import { GTC_FORWARD_SPEC, specHashOf } from './gann_time_cycle_ledger.js';

export const LEDGER_RUNNER_VERSION = 'gann-ledgers-run-1.0.0';
export const ALLOWED_MODES = Object.freeze(['paper-dry']);
export const DEFAULT_LOCK_FILE = 'reports/.gann-forward-ledgers.lock';
export const DEFAULT_LOG_FILE = 'reports/gann-forward-ledgers-run-log.jsonl';
export const DEFAULT_LOCK_MAX_AGE_MS = 2 * 3600000;
export const DEFAULT_RECOVERY_DIR = 'reports/.gann-forward-ledgers-recovery';

/** Atomic file write: write to a unique temp file in the same folder, then rename. */
export function writeFileAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export const LEDGER_TARGETS = Object.freeze([
  Object.freeze({
    id: 'gann_time_cycle_voltarget_5x1d',
    label: 'gann_time_cycle + volTarget (5 symbols, 1d)',
    script: 'scripts/gann_time_cycle_forward_ledger.mjs',
    preregFile: 'reports/gann-time-cycle-forward-ledger-prereg-2026-12-21.json',
    outJson: 'reports/gann-time-cycle-forward-ledger.json',
    outMd: 'reports/gann-time-cycle-forward-ledger.md',
    liveSpec: GTC_FORWARD_SPEC,
  }),
  Object.freeze({
    id: 'cycle_49_type_btcusdt_4h',
    label: 'cycle_49_type (BTCUSDT, 4h)',
    script: 'scripts/gann_forward_ledger.mjs',
    preregFile: 'reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json',
    outJson: 'reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.json',
    outMd: 'reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.md',
    liveSpec: FORWARD_SPEC,
  }),
]);

function sha256HexOfSpec(spec) {
  return crypto.createHash('sha256').update(JSON.stringify(spec)).digest('hex');
}

function defaultIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

/**
 * Check the write-once pre-registration file against the live frozen spec.
 * Fails closed on a missing file, an edited registered spec, or a changed live spec.
 */
export function verifyPreregHash({ preregPath, liveSpec, readFile = fs.readFileSync, exists = fs.existsSync } = {}) {
  const liveHash = sha256HexOfSpec(liveSpec);
  if (!exists(preregPath)) {
    return { ok: false, code: 'no_registration', expectedHash: null, liveHash };
  }
  let registered;
  try {
    registered = JSON.parse(readFile(preregPath, 'utf8'));
  } catch {
    return { ok: false, code: 'registration_unreadable', expectedHash: null, liveHash };
  }
  if (!registered || !registered.spec || !registered.specHash) {
    return { ok: false, code: 'no_registration', expectedHash: null, liveHash };
  }
  const fileHash = sha256HexOfSpec(registered.spec);
  if (fileHash !== registered.specHash) {
    return { ok: false, code: 'registered_file_tampered', expectedHash: registered.specHash, liveHash, fileHash };
  }
  if (liveHash !== registered.specHash) {
    return { ok: false, code: 'live_spec_changed', expectedHash: registered.specHash, liveHash };
  }
  return { ok: true, code: 'ok', expectedHash: registered.specHash, liveHash };
}

/** Lock-file helpers. Lock file is created with O_EXCL so two runs cannot overlap. */
export function acquireLock(lockFile, {
  now = Date.now(), pid = process.pid, isAlive = defaultIsAlive,
  maxAgeMs = DEFAULT_LOCK_MAX_AGE_MS,
} = {}) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const payload = JSON.stringify({ pid, startedAt: new Date(now).toISOString(), version: LEDGER_RUNNER_VERSION }) + '\n';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(lockFile, payload, { flag: 'wx' });
      return { acquired: true, pid, staleReclaimed: attempt > 0, holder: null };
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      let holder = null;
      try {
        holder = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      } catch { /* treat unreadable lock as stale */ }
      const holderPid = Number(holder?.pid);
      const startedMs = Date.parse(holder?.startedAt || '');
      const ageMs = Number.isFinite(startedMs) ? now - startedMs : null;
      const stale = holder === null || !isAlive(holderPid) || (ageMs != null && ageMs > maxAgeMs);
      if (!stale) return { acquired: false, pid, staleReclaimed: false, holder };
      try { fs.unlinkSync(lockFile); } catch { /* another process may have removed it */ }
    }
  }
  return { acquired: false, pid, staleReclaimed: false, holder: null };
}

export function releaseLock(lockFile, pid = process.pid) {
  try {
    const holder = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (Number(holder?.pid) !== Number(pid)) return false;
    fs.unlinkSync(lockFile);
    return true;
  } catch {
    return false;
  }
}

function tradeKeyOf(t) {
  return [t?.symbol || '', t?.dir ?? '', t?.entryAt || '', t?.exitAt || ''].join('|');
}

/** Read the semantic state of one ledger report. */
export function extractReportState(report) {
  if (!report || typeof report !== 'object') return null;
  const trades = Array.isArray(report.trades) ? report.trades : [];
  const tradeKeys = trades.map(tradeKeyOf);
  const duplicateTrades = tradeKeys.length - new Set(tradeKeys).size;
  const v = report.verdict || {};
  const closedTrades = v.metrics?.closedTrades ?? v.closedTrades ?? trades.length;
  const perSymbol = report.data?.freshness?.perSymbol || null;
  const latestBySymbol = perSymbol
    ? Object.fromEntries(Object.keys(perSymbol).sort().map((s) => [s, perSymbol[s]?.latestClosedBarAt ?? null]))
    : null;
  const dataSig = {
    fresh: report.data?.freshness?.fresh ?? null,
    continuityOk: report.data?.continuity?.ok ?? null,
    latest: latestBySymbol ?? report.data?.latestClosedBarOpenAt ?? null,
  };
  const signature = JSON.stringify({
    status: v.status ?? null,
    scored: v.scored ?? null,
    closedTrades,
    specHash: report.specHash ?? null,
    tradeKeys: [...tradeKeys].sort(),
    dataSig,
  });
  return {
    exists: true,
    generatedAt: report.generatedAt ?? null,
    status: v.status ?? null,
    scored: v.scored ?? null,
    reason: v.reason ?? null,
    closedTrades,
    specHash: report.specHash ?? null,
    tradeKeys,
    duplicateTrades,
    trades: trades.length,
    fresh: dataSig.fresh,
    continuityOk: dataSig.continuityOk,
    signature,
  };
}

export function readReportState(reportPath) {
  if (!fs.existsSync(reportPath)) return null;
  try {
    return extractReportState(JSON.parse(fs.readFileSync(reportPath, 'utf8')));
  } catch {
    return null;
  }
}

function compactState(s) {
  if (!s) return null;
  return {
    exists: s.exists,
    generatedAt: s.generatedAt,
    status: s.status,
    scored: s.scored,
    reason: s.reason,
    closedTrades: s.closedTrades,
    trades: s.trades,
    duplicateTrades: s.duplicateTrades,
    specHash: s.specHash,
    fresh: s.fresh,
    continuityOk: s.continuityOk,
  };
}

function defaultSpawn(script, args, opts) {
  return spawnSync(script, args, opts);
}

function recoveryFileFor(cwd, target) {
  const safe = String(target.id || 'ledger').replace(/[^a-zA-Z0-9._-]/g, '_');
  return path.resolve(cwd, DEFAULT_RECOVERY_DIR, `${safe}.json`);
}

function readRecovery(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function restoreRecovery(file, outJson, outMd) {
  const rec = fs.existsSync(file) ? readRecovery(file) : null;
  if (!rec || !rec.jsonBase64) return false;
  writeFileAtomic(outJson, Buffer.from(rec.jsonBase64, 'base64'));
  if (rec.mdBase64 && outMd) writeFileAtomic(outMd, Buffer.from(rec.mdBase64, 'base64'));
  return true;
}

function saveRecovery(file, outJson, outMd, savedAt) {
  if (!fs.existsSync(outJson)) return;
  const jsonBytes = fs.readFileSync(outJson);
  const mdBytes = outMd && fs.existsSync(outMd) ? fs.readFileSync(outMd) : null;
  writeFileAtomic(file, JSON.stringify({
    savedAt: new Date(savedAt).toISOString(),
    jsonBase64: jsonBytes.toString('base64'),
    mdBase64: mdBytes ? mdBytes.toString('base64') : null,
  }));
}

/**
 * Run one ledger target: verify the registered spec hash, invoke the existing
 * read-only runner, compare before/after state, and restore the old report bytes
 * when the run changed nothing (idempotent repeat invocation).
 */
export function runLedgerTarget({
  target, cwd = process.cwd(), env = process.env, now = Date.now(),
  spawnFn = defaultSpawn, preregVerifier = verifyPreregHash,
} = {}) {
  const abs = (p) => path.resolve(cwd, p);
  const preregPath = abs(target.preregFile);
  const outJson = abs(target.outJson);
  const outMd = abs(target.outMd);

  const specCheck = preregVerifier({ preregPath, liveSpec: target.liveSpec });
  const recoveryFile = recoveryFileFor(cwd, target);
  const before = readReportState(outJson);
  const beforeBytes = {
    json: fs.existsSync(outJson) ? fs.readFileSync(outJson) : null,
    md: fs.existsSync(outMd) ? fs.readFileSync(outMd) : null,
  };
  // Keep the last-known-good report bytes so a crash mid-run can be restored.
  if (beforeBytes.json) saveRecovery(recoveryFile, outJson, outMd, now);

  const base = {
    id: target.id,
    label: target.label,
    script: target.script,
    specHash: specCheck.expectedHash ?? null,
    liveHash: specCheck.liveHash ?? null,
    specCheck,
    before: compactState(before),
  };

  if (!specCheck.ok) {
    return {
      ...base,
      invoked: false,
      ok: false,
      refused: true,
      refusal: 'refuse_spec_mismatch',
      exitCode: null,
      stateChanged: false,
      reportsRewritten: false,
      reportBytesRestored: false,
      duplicates: 0,
      tradesLost: 0,
      after: compactState(before),
    };
  }

  const res = spawnFn(process.execPath, ['--no-warnings', target.script], {
    cwd, env, encoding: 'utf8', timeout: 120000,
  });
  const exitCode = typeof res?.status === 'number' ? res.status : null;
  let after = readReportState(outJson);
  let recovered = false;

  if (!after) {
    // Crash safeguard: restore the last-known-good report so no recorded trade is lost.
    recovered = restoreRecovery(recoveryFile, outJson, outMd);
    after = readReportState(outJson);
    if (!after) {
      return {
        ...base,
        invoked: true,
        ok: false,
        refused: false,
        exitCode,
        error: 'report_missing_after_run',
        stderrTail: String(res?.stderr || '').slice(-400),
        stateChanged: false,
        reportsRewritten: false,
        reportBytesRestored: false,
        recovered: false,
        preservedTrades: 0,
        duplicates: 0,
        tradesLost: 0,
        after: null,
      };
    }
  }

  let afterKeys = new Set(after.tradeKeys);
  let tradesLost = before ? before.tradeKeys.filter((k) => !afterKeys.has(k)).length : 0;
  let duplicates = after.duplicateTrades;
  const refused = typeof after.status === 'string' && after.status.startsWith('refuse_');
  let preservedTrades = 0;

  // Recovery safeguard: a stale/gap refusal (or crashed exit) recomputes zero trades.
  // Keep the trades already recorded in the previous report instead of dropping them.
  if ((refused || exitCode !== 0) && tradesLost > 0 && beforeBytes.json) {
    try {
      const afterReport = JSON.parse(fs.readFileSync(outJson, 'utf8'));
      const beforeReport = JSON.parse(beforeBytes.json.toString('utf8'));
      const beforeTrades = Array.isArray(beforeReport.trades) ? beforeReport.trades : [];
      const afterTrades = Array.isArray(afterReport.trades) ? afterReport.trades : [];
      const have = new Set(afterTrades.map(tradeKeyOf));
      for (const t of beforeTrades) {
        const k = tradeKeyOf(t);
        if (!have.has(k)) { afterTrades.push(t); have.add(k); preservedTrades += 1; }
      }
      afterReport.trades = afterTrades;
      if (afterReport.verdict?.metrics) afterReport.verdict.metrics.closedTrades = afterTrades.length;
      writeFileAtomic(outJson, JSON.stringify(afterReport, null, 2));
      after = readReportState(outJson);
      afterKeys = new Set(after.tradeKeys);
      tradesLost = before ? before.tradeKeys.filter((k) => !afterKeys.has(k)).length : 0;
      duplicates = after.duplicateTrades;
    } catch { /* keep the original runner output when repair is not possible */ }
  }

  const stateChanged = !before || before.signature !== after.signature;
  const clean = exitCode === 0 && duplicates === 0 && tradesLost === 0;

  // Idempotent repeat: same state, no duplicate or lost trades, runner exited 0.
  // Restore the previous report bytes so the repeat changes nothing on disk.
  let reportBytesRestored = false;
  let reportsRewritten = true;
  if (clean && !stateChanged && beforeBytes.json && before) {
    writeFileAtomic(outJson, beforeBytes.json);
    if (beforeBytes.md) writeFileAtomic(outMd, beforeBytes.md);
    reportBytesRestored = true;
    reportsRewritten = false;
  } else if (clean || preservedTrades > 0) {
    // Refresh the last-known-good backup with the merged (loss-free) report.
    saveRecovery(recoveryFile, outJson, outMd, now);
  }

  return {
    ...base,
    invoked: true,
    ok: clean,
    refused,
    refusal: refused ? after.status : null,
    exitCode,
    stateChanged: clean && !stateChanged ? false : stateChanged,
    reportsRewritten,
    reportBytesRestored,
    recovered,
    preservedTrades,
    duplicates,
    tradesLost,
    stderrTail: exitCode === 0 ? '' : String(res?.stderr || '').slice(-400),
    after: compactState(after),
  };
}

/** Append one structured run record to the JSON-lines run log. */
export function appendRunLog(logFile, entry) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, JSON.stringify(entry) + '\n');
}

/**
 * Run both ledgers once, under one lock, with one structured log line.
 * Mode must be 'paper-dry'. No other mode is allowed.
 */
export function runAllLedgers({
  cwd = process.cwd(), env = process.env, now = Date.now(), mode = 'paper-dry',
  lockFile = DEFAULT_LOCK_FILE, logFile = DEFAULT_LOG_FILE,
  targets = LEDGER_TARGETS, spawnFn = defaultSpawn, pid = process.pid,
  isAlive = defaultIsAlive, maxAgeMs = DEFAULT_LOCK_MAX_AGE_MS,
  runId = crypto.randomUUID(),
} = {}) {
  if (!ALLOWED_MODES.includes(mode)) {
    return { ok: false, code: 'mode_not_allowed', mode, allowedModes: [...ALLOWED_MODES] };
  }
  const absLock = path.resolve(cwd, lockFile);
  const absLog = path.resolve(cwd, logFile);
  const startedAt = new Date(now).toISOString();
  const lock = acquireLock(absLock, { now, pid, isAlive, maxAgeMs });
  if (!lock.acquired) {
    const entry = {
      runnerVersion: LEDGER_RUNNER_VERSION,
      runId,
      mode,
      startedAt,
      finishedAt: new Date().toISOString(),
      pid,
      code: 'lock_held',
      holder: lock.holder,
      results: [],
    };
    try { appendRunLog(absLog, entry); } catch { /* log failure must not break the lock guarantee */ }
    return { ok: false, code: 'lock_held', holder: lock.holder, runId };
  }

  try {
    const results = [];
    for (const target of targets) {
      results.push(runLedgerTarget({ target, cwd, env, now, spawnFn }));
    }
    const anySpecRefused = results.some((r) => r.refusal === 'refuse_spec_mismatch');
    const anyRefused = results.some((r) => r.refused);
    const anyStateChanged = results.some((r) => r.stateChanged);
    const anyError = results.some((r) => !r.ok && (!r.refused || r.recovered || (r.exitCode != null && r.exitCode !== 0)));
    const code = anySpecRefused ? 'refuse_spec_mismatch'
      : anyError ? 'runner_error'
        : anyRefused ? 'refused_data'
          : 'ok';
    const entry = {
      runnerVersion: LEDGER_RUNNER_VERSION,
      runId,
      mode,
      startedAt,
      finishedAt: new Date().toISOString(),
      pid,
      cwd,
      code,
      ok: !anySpecRefused && !anyError,
      anyRefused,
      anyStateChanged,
      stateChanged: anyStateChanged,
      specHashes: Object.fromEntries(results.map((r) => [r.id, r.specHash])),
      before: Object.fromEntries(results.map((r) => [r.id, r.before])),
      after: Object.fromEntries(results.map((r) => [r.id, r.after])),
      results,
    };
    appendRunLog(absLog, entry);
    return {
      ok: entry.ok,
      code,
      runId,
      mode,
      startedAt,
      finishedAt: entry.finishedAt,
      anyRefused,
      anyStateChanged,
      results,
      before: entry.before,
      after: entry.after,
    };
  } finally {
    releaseLock(absLock, pid);
  }
}
