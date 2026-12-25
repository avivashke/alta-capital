// Crash-fix verification for the concurrent node:sqlite + firm_state bloat diagnosis.
// Read-only with respect to the live server: all SQLite writes go to temp DB files in the OS temp dir.
// Reads state once from data/alta.db (read-only) to measure firm_state serialisation. No server restart,
// no deploy, no writes to data/alta.db.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import {
  setSqliteLockBuffer, hasSqliteLock, acquireSqliteLock, releaseSqliteLock,
} from '../src/sqlite_lock.js';
import { guardSqlDb } from '../netlify/functions/db.mjs';
import { labelForIdentity, migrateDeskIdentities } from '../src/identity.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const LOCK_URL = new URL('../src/sqlite_lock.js', import.meta.url).href;
const DB_URL = new URL('../netlify/functions/db.mjs', import.meta.url).href;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-crash-verify-'));
const results = [];
const check = (id, name, pass, detail) => {
  results.push({ id, name, pass, detail });
  console.log(`  ${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`);
};
const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* widen race window */ } };

function openTempDb(file) {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 0;');
  raw.exec('CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY, n INTEGER NOT NULL); INSERT OR IGNORE INTO counter (id, n) VALUES (1, 0);');
  return raw;
}

const WORKER_SRC = `
const { workerData, parentPort } = require('node:worker_threads');
(async () => {
  const { guardSqlDb } = await import(workerData.dbUrl);
  const { setSqliteLockBuffer } = await import(workerData.lockUrl);
  const { DatabaseSync } = await import('node:sqlite');
  setSqliteLockBuffer(workerData.sab || null);
  const raw = new DatabaseSync(workerData.file);
  raw.exec('PRAGMA busy_timeout = 0;');
  const g = guardSqlDb(raw);
  parentPort.postMessage({ event: 'started' });
  if (workerData.mode === 'increments') {
    let errs = 0; const msgs = [];
    for (let i = 0; i < workerData.N; i++) {
      try {
        g.exec('BEGIN IMMEDIATE');
        g.prepare('UPDATE counter SET n = n + 1 WHERE id = 1').run();
        if (workerData.spinMs) { const end = performance.now() + workerData.spinMs; while (performance.now() < end) {} }
        g.exec('COMMIT');
      } catch (e) {
        errs++;
        if (msgs.length < 3) msgs.push(String(e.message));
        try { g.exec('ROLLBACK'); } catch { /* none open */ }
      }
    }
    parentPort.postMessage({ event: 'done', errs, msgs, n: raw.prepare('SELECT n FROM counter WHERE id = 1').get().n });
  } else if (workerData.mode === 'hold-tx') {
    const wait = new Int32Array(workerData.waitSab);
    g.exec('BEGIN IMMEDIATE');
    g.prepare('UPDATE counter SET n = n + 1 WHERE id = 1').run();
    parentPort.postMessage({ event: 'in-tx' });
    Atomics.wait(wait, 0, 0, workerData.holdMs);
    g.exec('COMMIT');
    parentPort.postMessage({ event: 'committed' });
  }
  raw.close();
})().catch((e) => { throw e; });
`;

function runWorker(workerData) {
  return new Worker(WORKER_SRC, { eval: true, workerData });
}
function waitEvent(w, name) {
  return new Promise((resolve, reject) => {
    const onMsg = (m) => { if (m.event === name) { w.off('message', onMsg); resolve(m); } };
    w.on('message', onMsg);
    w.once('error', reject);
    w.once('exit', (c) => { if (c !== 0) reject(new Error(`worker exit ${c}`)); });
  });
}

console.log('== Check 1: concurrent main-thread + worker-thread node:sqlite mutation ==');

// 1a. Control: same workload WITHOUT the shared lock. Shows the harness detects contention.
{
  const file = path.join(tmpDir, 'control.db');
  const raw = openTempDb(file);
  const g = guardSqlDb(raw);
  setSqliteLockBuffer(null);
  const N = 100;
  const w = runWorker({ mode: 'increments', file, N, sab: null, spinMs: 1, dbUrl: DB_URL, lockUrl: LOCK_URL });
  await waitEvent(w, 'started');
  let mErr = 0; const mMsgs = [];
  for (let i = 0; i < N; i++) {
    try {
      g.exec('BEGIN IMMEDIATE');
      g.prepare('UPDATE counter SET n = n + 1 WHERE id = 1').run();
      spin(1);
      g.exec('COMMIT');
    } catch (e) {
      mErr++;
      if (mMsgs.length < 3) mMsgs.push(String(e.message));
      try { g.exec('ROLLBACK'); } catch { /* none open */ }
    }
  }
  const m = await waitEvent(w, 'done');
  const n = raw.prepare('SELECT n FROM counter WHERE id = 1').get().n;
  raw.close();
  const totalErr = mErr + m.errs;
  console.log(`  control (unlocked): mainErr=${mErr} workerErr=${m.errs} counter=${n}/${N * 2} sample=${[...mMsgs, ...m.msgs][0] || '-'}`);
  check('1a-control', 'unlocked control reproduces contention (SQLITE_BUSY)',
    totalErr > 0, `${totalErr} errors without the lock, counter ${n}/${N * 2}, sample "${[...mMsgs, ...m.msgs][0] || '-'}"`);
}

// 1b. Same workload WITH the shared SharedArrayBuffer lock.
{
  const file = path.join(tmpDir, 'locked.db');
  const raw = openTempDb(file);
  const g = guardSqlDb(raw);
  const sab = new SharedArrayBuffer(4);
  setSqliteLockBuffer(sab);
  const N = 400;
  const w = runWorker({ mode: 'increments', file, N, sab, spinMs: 1, dbUrl: DB_URL, lockUrl: LOCK_URL });
  await waitEvent(w, 'started');
  let mErr = 0; const mMsgs = []; let maxTxMs = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const s = performance.now();
    try {
      g.exec('BEGIN IMMEDIATE');
      g.prepare('UPDATE counter SET n = n + 1 WHERE id = 1').run();
      spin(1);
      g.exec('COMMIT');
    } catch (e) {
      mErr++;
      if (mMsgs.length < 3) mMsgs.push(String(e.message));
      try { g.exec('ROLLBACK'); } catch { /* none open */ }
    }
    maxTxMs = Math.max(maxTxMs, performance.now() - s);
  }
  const totalMs = performance.now() - t0;
  const m = await waitEvent(w, 'done');
  const n = raw.prepare('SELECT n FROM counter WHERE id = 1').get().n;
  raw.close();
  const totalErr = mErr + m.errs;
  console.log(`  locked: mainErr=${mErr} workerErr=${m.errs} counter=${n}/${N * 2} total=${totalMs.toFixed(1)}ms maxMainTx=${maxTxMs.toFixed(1)}ms`);
  check('1b-locked-increments', 'no lost updates and no SQLITE_BUSY under the shared lock',
    totalErr === 0 && n === N * 2,
    `counter ${n}/${N * 2}, errors ${totalErr}, ${N} tx/thread in ${totalMs.toFixed(1)} ms, max main tx ${maxTxMs.toFixed(1)} ms`);
  setSqliteLockBuffer(null);
}

// 1c. BEGIN IMMEDIATE ... COMMIT holds the lock; a main-thread write waits for the commit.
{
  const file = path.join(tmpDir, 'hold.db');
  const raw = openTempDb(file);
  const g = guardSqlDb(raw);
  const sab = new SharedArrayBuffer(4);
  setSqliteLockBuffer(sab);
  const view = new Int32Array(sab);
  const waitSab = new SharedArrayBuffer(4);
  const w = runWorker({ mode: 'hold-tx', file, sab, holdMs: 400, waitSab, dbUrl: DB_URL, lockUrl: LOCK_URL });
  await waitEvent(w, 'started');
  const committed = waitEvent(w, 'committed');
  let lockDuringTx = -1; let mainWriteMs = -1; let waitErr = null;
  await new Promise((resolve, reject) => {
    const onMsg = (m) => {
      if (m.event !== 'in-tx') return;
      w.off('message', onMsg);
      spin(60);
      lockDuringTx = Atomics.load(view, 0);
      const s = performance.now();
      try {
        g.exec('BEGIN IMMEDIATE');
        g.prepare('UPDATE counter SET n = n + 1 WHERE id = 1').run();
        g.exec('COMMIT');
      } catch (e) { waitErr = e.message; }
      mainWriteMs = performance.now() - s;
      resolve();
    };
    w.on('message', onMsg);
    w.once('error', reject);
  });
  await committed;
  const n = raw.prepare('SELECT n FROM counter WHERE id = 1').get().n;
  raw.close();
  const lockWordAfter = Atomics.load(view, 0);
  setSqliteLockBuffer(null);
  console.log(`  hold-tx: lockWordDuringTx=${lockDuringTx} mainWriteWait=${mainWriteMs.toFixed(1)}ms counter=${n}/2 lockWordAfter=${lockWordAfter} err=${waitErr || '-'}`);
  check('1c-tx-holds-lock', 'lock is held for the whole BEGIN…COMMIT and main write waits for it',
    lockDuringTx === 1 && mainWriteMs >= 200 && n === 2 && lockWordAfter === 0 && !waitErr,
    `lock word=${lockDuringTx} during worker tx; main write waited ${mainWriteMs.toFixed(1)} ms; counter ${n}/2; lock released after COMMIT`);
}

// 1d. ROLLBACK releases the lock and leaves the data unchanged.
{
  const file = path.join(tmpDir, 'rollback.db');
  const raw = openTempDb(file);
  const g = guardSqlDb(raw);
  const sab = new SharedArrayBuffer(4);
  setSqliteLockBuffer(sab);
  const view = new Int32Array(sab);
  g.exec('BEGIN IMMEDIATE');
  g.prepare('UPDATE counter SET n = n + 1 WHERE id = 1').run();
  const lockDuringTx = Atomics.load(view, 0);
  g.exec('ROLLBACK');
  const lockAfter = Atomics.load(view, 0);
  const nAfter = raw.prepare('SELECT n FROM counter WHERE id = 1').get().n;
  let autocommitOk = false; let autocommitErr = null;
  try {
    g.prepare('UPDATE counter SET n = n + 10 WHERE id = 1').run();
    autocommitOk = Atomics.load(view, 0) === 0;
  } catch (e) { autocommitErr = e.message; }
  const nFinal = raw.prepare('SELECT n FROM counter WHERE id = 1').get().n;
  raw.close();
  setSqliteLockBuffer(null);
  console.log(`  rollback: lockDuringTx=${lockDuringTx} lockAfter=${lockAfter} nAfterRollback=${nAfter} nFinal=${nFinal} autocommitOk=${autocommitOk} err=${autocommitErr || '-'}`);
  check('1d-rollback-releases-lock', 'ROLLBACK releases the lock, undoes the write, and later statements work',
    lockDuringTx === 1 && lockAfter === 0 && nAfter === 0 && autocommitOk && nFinal === 10,
    `lock ${lockDuringTx}→${lockAfter}, counter ${nAfter} after rollback, ${nFinal} after autocommit update`);
}

// 1e. Lock module state check.
{
  setSqliteLockBuffer(null);
  const noBufOk = hasSqliteLock() === false;
  const sab = new SharedArrayBuffer(4);
  setSqliteLockBuffer(sab);
  const withBufOk = hasSqliteLock() === true;
  acquireSqliteLock(); acquireSqliteLock(); releaseSqliteLock();
  const stillHeld = Atomics.load(new Int32Array(sab), 0) === 1;
  releaseSqliteLock();
  const released = Atomics.load(new Int32Array(sab), 0) === 0;
  setSqliteLockBuffer(null);
  check('1e-reentrant-depth', 'lock is reentrant inside one thread and releases at depth 0',
    noBufOk && withBufOk && stillHeld && released,
    'depth 2 holds the lock, depth 1 keeps it, depth 0 releases it');
}

console.log('\n== Check 2: firm_state serialisation before vs after identity-label fix ==');

let state = null;
let stateSource = '';
try {
  const db = new DatabaseSync(path.join(ROOT, 'data', 'alta.db'), { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000;');
  const row = db.prepare('SELECT state, updated_at, length(state) AS len FROM firm_state WHERE id = ?').get('main');
  db.close();
  if (row?.state) { state = JSON.parse(row.state); stateSource = `data/alta.db firm_state.main updated_at=${row.updated_at} bytes=${row.len}`; }
} catch (e) {
  console.log('  read alta.db failed:', e.message);
}
if (!state) {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'db.json'), 'utf8'));
  state = j.state || j;
  stateSource = 'data/db.json state (fallback)';
}
console.log('  source:', stateSource);

const deskLabels = (st) => new Map((st.desks || []).map((d) => [d.id, String(d.label || '')]));
const liveLabels = deskLabels(state);
const liveWorst = [...liveLabels.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3);
console.log('  live state labels (top 3):', liveWorst.map(([id, l]) => `${id}=${l.length}`).join(', '));
const liveCollapsed = liveLabels.get('gann_brain_gann_swing_sq9_^RUT_4h')?.length < 100
  && liveLabels.get('gann_brain_gann_swing_sq9_^GSPC_4h')?.length < 100;
const suffixCount = (label, sym, tf) => (String(label || '').match(new RegExp(`\\(${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ${tf}\\)`, 'g')) || []).length;
const liveRutSuffixes = suffixCount(liveLabels.get('gann_brain_gann_swing_sq9_^RUT_4h'), '^RUT', '4h');
const liveGspcSuffixes = suffixCount(liveLabels.get('gann_brain_gann_swing_sq9_^GSPC_4h'), '^GSPC', '4h');
// What the fix does to the live state right now (in memory only, no write).
const liveCopy = JSON.parse(JSON.stringify(state));
let tLive = performance.now();
migrateDeskIdentities(liveCopy);
const msMigrateLive = performance.now() - tLive;
const liveFixedLabels = deskLabels(liveCopy);

// Rebuild the pre-fix baseline from the recorded bloated sizes at 2026-12-25T05:50Z:
// ^RUT label 147,551 chars and ^GSPC label 134,914 chars (repeated " (SYM TF)" suffixes).
const BLOATED_RECORDED = { 'gann_brain_gann_swing_sq9_^RUT_4h': [147551, '^RUT', '4h'], 'gann_brain_gann_swing_sq9_^GSPC_4h': [134914, '^GSPC', '4h'] };
const baseline = JSON.parse(JSON.stringify(state));
for (const d of baseline.desks || []) {
  const rec = BLOATED_RECORDED[d.id];
  if (!rec) continue;
  const [targetLen, sym, tf] = rec;
  let base = String(d.label || '').replace(/\s*\([^)]*\)\s*$/g, '').trim();
  let label = base;
  while (label.length < targetLen) label += ` (${sym} ${tf})`;
  d.label = label;
}
const baseLabels = deskLabels(baseline);

const jsonBefore = JSON.stringify(baseline);
const sizeBefore = Buffer.byteLength(jsonBefore);
let t = performance.now(); JSON.stringify(baseline); const msBefore = performance.now() - t;

// After: run the identity migration on a deep copy (what a server start does on load).
const copy = JSON.parse(jsonBefore);
const tMig0 = performance.now();
const report = migrateDeskIdentities(copy);
const msMigrate = performance.now() - tMig0;
const jsonAfter = JSON.stringify(copy);
const sizeAfter = Buffer.byteLength(jsonAfter);
t = performance.now(); JSON.stringify(copy); const msAfter = performance.now() - t;

const afterLabels = deskLabels(copy);
const fixedIds = Object.keys(BLOATED_RECORDED);
console.log(`  baseline (re-bloated to recorded sizes): ${sizeBefore} bytes (${(sizeBefore / 1048576).toFixed(2)} MB) stringify ${msBefore.toFixed(1)} ms`);
console.log(`  after identity fix: ${sizeAfter} bytes (${(sizeAfter / 1048576).toFixed(2)} MB) stringify ${msAfter.toFixed(1)} ms (migrate ${msMigrate.toFixed(1)} ms, report entries ${report.length})`);
for (const id of fixedIds) console.log(`    ${id}: ${baseLabels.get(id)?.length} → ${afterLabels.get(id)?.length} chars`);
const delta = sizeBefore - sizeAfter;
check('2a-label-collapse', 'bloated ^RUT / ^GSPC labels collapse to <100 chars',
  fixedIds.every((id) => baseLabels.get(id).length > 100000 && afterLabels.get(id).length < 100),
  fixedIds.map((id) => `${id.replace('gann_brain_gann_swing_sq9_', '')}: ${baseLabels.get(id).length}→${afterLabels.get(id).length}`).join('; ')
    + (liveCollapsed ? '; live state labels already collapsed' : '; live state labels still bloated'));
check('2b-state-size', 'state serialisation shrinks after the label fix',
  sizeAfter < sizeBefore && delta > 200000,
  `${(sizeBefore / 1048576).toFixed(2)} MB → ${(sizeAfter / 1048576).toFixed(2)} MB (−${(delta / 1024).toFixed(1)} KB, −${(100 * delta / sizeBefore).toFixed(2)}%); stringify ${msBefore.toFixed(1)} ms → ${msAfter.toFixed(1)} ms`);
check('2b-live-state', 'the fix collapses the live labels (the running server has not loaded it yet)',
  liveFixedLabels.get('gann_brain_gann_swing_sq9_^RUT_4h')?.length < 100
    && liveFixedLabels.get('gann_brain_gann_swing_sq9_^GSPC_4h')?.length < 100
    && suffixCount(liveFixedLabels.get('gann_brain_gann_swing_sq9_^RUT_4h'), '^RUT', '4h') === 1
    && suffixCount(liveFixedLabels.get('gann_brain_gann_swing_sq9_^GSPC_4h'), '^GSPC', '4h') === 1,
  `live ^RUT=${liveLabels.get('gann_brain_gann_swing_sq9_^RUT_4h')?.length} chars (${liveRutSuffixes} suffixes), ^GSPC=${liveLabels.get('gann_brain_gann_swing_sq9_^GSPC_4h')?.length} chars (${liveGspcSuffixes} suffixes); after fix: ${liveFixedLabels.get('gann_brain_gann_swing_sq9_^RUT_4h')?.length}/${liveFixedLabels.get('gann_brain_gann_swing_sq9_^GSPC_4h')?.length} chars, 1 suffix each; migrate live copy ${msMigrateLive.toFixed(1)} ms${liveCollapsed ? '; live already collapsed' : ''}`);

// Repeated migration must not re-bloat.
let maxLabel = 0;
for (let i = 0; i < 100; i++) {
  migrateDeskIdentities(copy);
  for (const d of copy.desks || []) maxLabel = Math.max(maxLabel, String(d.label || '').length);
}
const jsonRepeat = JSON.stringify(copy);
const sizeRepeat = Buffer.byteLength(jsonRepeat);
const repeatStable = sizeRepeat === sizeAfter && maxLabel < 200;
console.log(`  after 100 more migrations: ${sizeRepeat} bytes, max label ${maxLabel} chars`);
check('2c-idempotent', 'repeated migration does not re-bloat labels or state size',
  repeatStable, `100 extra migrations: ${sizeRepeat} bytes (same as first) and max label ${maxLabel} chars`);

// Pure label bloat check from a synthetic label of the same form.
let syn = '🔯 גאן · ג׳נקינס · שורש ±180° · ^RUT 4h';
for (let i = 0; i < 1000; i++) syn = labelForIdentity(syn, '^RUT', '4h');
check('2d-synthetic-repeat', '1000 repeated label rewrites stay bounded', syn.length < 100, `label length ${syn.length}`);

console.log('\n== Check 3: unlocked / unguarded SQLite paths ==');
const scanRoots = ['server.mjs', 'cron_worker.mjs', 'brain_db.mjs', 'src', 'netlify'];
const hits = [];
const walk = (p) => {
  let st; try { st = fs.statSync(p); } catch { return; }
  if (st.isDirectory()) {
    if (path.basename(p) === 'node_modules' || path.basename(p) === 'ai-pool') return;
    for (const f of fs.readdirSync(p)) walk(path.join(p, f));
  } else if (/\.m?js$/.test(p)) {
    const txt = fs.readFileSync(p, 'utf8');
    txt.split('\n').forEach((line, i) => {
      if (/new DatabaseSync\s*\(/.test(line)) {
        hits.push(`${path.relative(ROOT, p).split(path.sep).join('/')}:${i + 1}: ${line.trim()}`);
      }
    });
  }
};
for (const r of scanRoots) walk(path.join(ROOT, r));
const writable = hits.filter((h) => !/readOnly\s*:\s*true/.test(h));
console.log('  all direct DatabaseSync opens:');
for (const h of hits) console.log('   ', h);
console.log('  writable (not readOnly) direct opens:'); for (const h of writable) console.log('   ', h);

// Rule: every writable open in the server runtime path must be the guarded one in db.mjs or a
// documented case: separate-process scripts, or the inactive layers.js fallback (DB_MODE=local here).
const expectedWritable = [
  'netlify/functions/db.mjs:167', // raw connection inside getSqlDb(), wrapped by guardSqlDb before return
  'src/whatsapp_vip_signals.js:203', // used by scripts/whatsapp-browser-agent.mjs (separate process); no lock, no busy_timeout
  'src/gann/wa_ingest.js:44', // used by scripts/gann_wa_learn.mjs (separate process); busy_timeout 8000, no shared lock
  'src/layers.js:152', // fallback only when DB_MODE != local; DB_MODE=local uses guarded getBrainDb()
];
const unexpected = writable.filter((h) => !expectedWritable.some((e) => h.startsWith(e)));
check('3a-scan-complete', 'no unexpected writable SQLite path in server runtime',
  unexpected.length === 0,
  unexpected.length ? `unexpected: ${unexpected.join(' | ')}` : `all ${writable.length} writable opens classified`);
const dbSrc = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'db.mjs'), 'utf8');
check('3b-guard-coverage', 'db.mjs uses only the guarded connection and exports the guard',
  /export function guardSqlDb/.test(dbSrc) && !/\bsqlDb\.(prepare|exec)\(/.test(dbSrc)
  && /export function getSqlDb\(\)[\s\S]*return guardedSqlDb;/.test(dbSrc),
  'guardSqlDb exported for this test; every getSqlDb() caller inherits the guarded connection');

const worstWaitFrom1c = results.find((r) => r.id === '1c-tx-holds-lock')?.detail || '';
console.log('  main-thread block risk (from 1c):', worstWaitFrom1c);

fs.writeFileSync(path.join(ROOT, 'reports', 'crash-fix-verification-2026-12-25.json'), JSON.stringify({
  at: new Date().toISOString(),
  script: 'scripts/crash_fix_verification.mjs',
  stateSource,
  checks: results,
}, null, 2));

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
