// Forward paper-only ledger scheduler for 5 asset-TA ledgers + 2 Gann forward ledgers.
//
// - Asset-TA ledgers (daily): E1 SPY, E1 QQQ, A2 AUDUSD (Yahoo Finance), R3 SPY, R3 QQQ.
// - Gann ledgers: run through the existing paper-dry Gann wrapper; triggered trades are
//   also mirrored into the ledger state under data/forward-ledgers/.
// - Every ledger state file carries promotionAllowed=false and queueAllowed=false. If ANY
//   ledger has promotionAllowed or queueAllowed true, the whole run is refused before any
//   network call or runner invocation.
// - State is append-only by trade key: a repeat run adds nothing, and a refused/stale/
//   crashed recompute can never drop or duplicate an already recorded trade.
// - Asset friction: commission, spread, slippage, FX carry and 25% Israeli CGT on positive
//   net P&L. Paper only. No live orders, no promotion, no queueing.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  acquireLock, releaseLock, appendRunLog, writeFileAtomic, runAllLedgers,
} from './gann_ledger_runner.js';
import {
  FORWARD_RUNNER_VERSION, ALLOWED_MODES, DEFAULT_STATE_DIR, ASSET_OPENED_FILE,
  ASSET_LEDGER_SPECS, GANN_LEDGERS, ALL_LEDGERS, tradeKey, ledgerFilePath,
  initialGannState, seedAssetLedger, detectPromotionGate, readJsonSafe,
  fetchYahooDaily, simulateAssetLedger, mergeLedgerTrades, updateAssetLedgerState,
} from './asset_ta_forward_ledgers_rules.js';

export * from './asset_ta_forward_ledgers_rules.js';

function readLedgerStates({ cwd, stateDir, now }) {
  const absDir = path.resolve(cwd, stateDir);
  const states = [];
  const unreadable = [];
  for (const spec of ALL_LEDGERS) {
    const file = ledgerFilePath(absDir, spec.ledgerId);
    if (fs.existsSync(file)) {
      const found = readJsonSafe(file);
      if (found && typeof found === 'object') {
        states.push(found);
        continue;
      }
      // Fail closed: an unreadable state file must never be silently replaced and lose trades.
      unreadable.push(spec.ledgerId);
      states.push(spec.kind === 'gann' ? initialGannState(spec, now) : seedAssetLedger(spec, cwd, now));
    } else {
      states.push(spec.kind === 'gann' ? initialGannState(spec, now) : seedAssetLedger(spec, cwd, now));
    }
  }
  return { absDir, states, unreadable };
}

/**
 * Run all 7 forward paper ledgers once under a single-instance lock.
 * Refuses before any fetch/spawn if any ledger has promotionAllowed or queueAllowed true.
 */
export async function runForwardLedgers({
  cwd = process.cwd(), env = process.env, now = Date.now(), mode = 'paper-dry',
  stateDir = DEFAULT_STATE_DIR, fetchFn = globalThis.fetch,
  gannRunner = (opts) => runAllLedgers(opts), spawnFn,
  lockFile = null, logFile = null, pid = process.pid,
  isAlive, maxAgeMs, runId = crypto.randomUUID(),
} = {}) {
  if (!ALLOWED_MODES.includes(mode)) {
    return { ok: false, code: 'mode_not_allowed', mode, allowedModes: [...ALLOWED_MODES] };
  }
  const absDir = path.resolve(cwd, stateDir);
  const absLock = lockFile ? path.resolve(cwd, lockFile) : path.join(absDir, '.lock');
  const absLog = logFile ? path.resolve(cwd, logFile) : path.join(absDir, 'run-log.jsonl');
  const startedAt = new Date(now).toISOString();
  const lock = acquireLock(absLock, { now, pid, isAlive, maxAgeMs });
  if (!lock.acquired) {
    const entry = { runnerVersion: FORWARD_RUNNER_VERSION, runId, mode, startedAt, finishedAt: new Date().toISOString(), pid, code: 'lock_held', ok: false, holder: lock.holder, results: [] };
    try { appendRunLog(absLog, entry); } catch { /* lock guarantee must not break on log failure */ }
    return { ok: false, code: 'lock_held', holder: lock.holder, runId };
  }
  try {
    const { states, unreadable } = readLedgerStates({ cwd, stateDir, now });
    if (unreadable.length) {
      const entry = { runnerVersion: FORWARD_RUNNER_VERSION, runId, mode, startedAt, finishedAt: new Date().toISOString(), pid, cwd, code: 'ledger_state_unreadable', ok: false, unreadable, results: [] };
      appendRunLog(absLog, entry);
      return { ok: false, code: 'ledger_state_unreadable', unreadable, runId };
    }
    // Safety gate: state files + any existing Gann report/asset opened file flags.
    const flagSources = [...states];
    for (const g of GANN_LEDGERS) {
      const r = readJsonSafe(path.resolve(cwd, g.reportJson));
      if (r) flagSources.push(r);
    }
    const openedDoc = readJsonSafe(path.resolve(cwd, ASSET_OPENED_FILE));
    if (openedDoc?.opened) flagSources.push(...openedDoc.opened);
    const gate = detectPromotionGate(flagSources);
    if (!gate.ok) {
      const entry = { runnerVersion: FORWARD_RUNNER_VERSION, runId, mode, startedAt, finishedAt: new Date().toISOString(), pid, cwd, code: gate.code, ok: false, offenders: gate.offenders, results: [] };
      appendRunLog(absLog, entry);
      return { ok: false, code: gate.code, offenders: gate.offenders, runId };
    }

    // Fetch fresh daily bars for the three Yahoo symbols once.
    const symbols = [...new Set(ASSET_LEDGER_SPECS.map((s) => s.yahooSymbol))];
    const barsBySymbol = {};
    const fetchErrors = {};
    await Promise.all(symbols.map(async (symbol) => {
      try {
        barsBySymbol[symbol] = await fetchYahooDaily(symbol, { fetchFn, now });
      } catch (err) {
        fetchErrors[symbol] = err?.message || 'fetch failed';
      }
    }));

    const results = [];
    const stateById = new Map(states.map((s) => [s.ledgerId, s]));
    const saveLedger = (state) => {
      fs.mkdirSync(absDir, { recursive: true });
      writeFileAtomic(ledgerFilePath(absDir, state.ledgerId), JSON.stringify(state, null, 2) + '\n');
    };

    for (const spec of ASSET_LEDGER_SPECS) {
      const state = stateById.get(spec.ledgerId);
      const bars = barsBySymbol[spec.yahooSymbol];
      const sim = !bars
        ? { status: 'refuse_fetch', fresh: false, reason: `yahoo fetch failed for ${spec.yahooSymbol}: ${fetchErrors[spec.yahooSymbol] || 'error'}`, lastBarOpenAt: state.lastBarOpenAt ?? null, trades: [], openPosition: null }
        : simulateAssetLedger(state, bars, now);
      const upd = updateAssetLedgerState(state, sim, now);
      stateById.set(spec.ledgerId, upd.state);
      saveLedger(upd.state);
      results.push({
        id: spec.ledgerId, kind: 'asset-ta', invoked: true, ok: true, status: upd.state.status,
        fresh: upd.state.fresh, reason: upd.state.reason, added: upd.added, matched: upd.matched,
        duplicates: upd.duplicates, preserved: upd.preserved, tradesLost: upd.tradesLost,
        closedTrades: upd.state.trades.length, openPosition: !!upd.state.openPosition,
        stateChanged: upd.stateChanged, lastBarOpenAt: upd.state.lastBarOpenAt,
      });
    }

    // Existing Gann paper-dry wrapper (crypto feeds from candles_cache, read-only DB).
    let gannOut = null;
    let gannError = null;
    try {
      gannOut = gannRunner({ cwd, env, now, mode, spawnFn });
      if (gannOut && typeof gannOut.then === 'function') gannOut = await gannOut;
    } catch (err) {
      gannError = err?.message || 'gann runner error';
    }
    for (const g of GANN_LEDGERS) {
      const state = stateById.get(g.ledgerId);
      const gannResult = gannOut?.results?.find((r) => r.id === g.ledgerId) || null;
      const report = readJsonSafe(path.resolve(cwd, g.reportJson));
      let simTrades = [];
      let status = state.status || 'forward-paper-open';
      let reason = gannError || null;
      let fresh = null;
      let lastBarOpenAt = state.lastBarOpenAt ?? null;
      if (report) {
        simTrades = Array.isArray(report.trades) ? report.trades : [];
        status = report.verdict?.status || status;
        reason = report.verdict?.reason || null;
        fresh = report.data?.freshness?.fresh ?? null;
        lastBarOpenAt = report.data?.latestClosedBarOpenAt || lastBarOpenAt;
      } else if (!gannError) {
        reason = 'report missing after Gann run';
      }
      const merged = mergeLedgerTrades(state.trades || [], simTrades);
      const tradesLost = (state.trades || []).filter((t) => !merged.trades.some((x) => tradeKey(x) === tradeKey(t))).length;
      const next = { ...state, trades: merged.trades, status, reason, fresh, lastBarOpenAt, lastReportAt: new Date(now).toISOString(), lastRunAt: new Date(now).toISOString() };
      stateById.set(g.ledgerId, next);
      saveLedger(next);
      const ok = !gannError && !!report && (gannResult ? gannResult.ok !== false : true);
      results.push({
        id: g.ledgerId, kind: 'gann', invoked: true, ok, status,
        fresh, reason, added: merged.added, matched: merged.matched, duplicates: merged.duplicates,
        preserved: merged.preserved, tradesLost, closedTrades: next.trades.length,
        stateChanged: merged.added > 0 || merged.preserved > 0, lastBarOpenAt,
      });
    }

    const anyRefused = results.some((r) => String(r.status || '').startsWith('refuse_'));
    const anyError = results.some((r) => r.ok === false) || !!gannError
      || results.some((r) => r.duplicates > 0 || r.tradesLost > 0);
    const anyStateChanged = results.some((r) => r.stateChanged);
    const code = anyError ? 'runner_error' : anyRefused ? 'refused_data' : 'ok';
    const finishedAt = new Date().toISOString();
    const entry = {
      runnerVersion: FORWARD_RUNNER_VERSION, runId, mode, startedAt, finishedAt, pid, cwd, code,
      ok: !anyError, anyRefused, anyStateChanged, stateChanged: anyStateChanged,
      ledgerCount: results.length,
      ledgers: results.map((r) => ({
        id: r.id, kind: r.kind, status: r.status, fresh: r.fresh, added: r.added, matched: r.matched,
        duplicates: r.duplicates, preserved: r.preserved, tradesLost: r.tradesLost,
        closedTrades: r.closedTrades, stateChanged: r.stateChanged,
      })),
      results,
    };
    appendRunLog(absLog, entry);
    return { ok: entry.ok, code, runId, mode, startedAt, finishedAt, anyRefused, anyStateChanged, results, ledgers: entry.ledgers };
  } finally {
    releaseLock(absLock, pid);
  }
}
