// Tests for the cross-thread SQLite mutation guard. No real DB writes.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import {
  setSqliteLockBuffer, hasSqliteLock, withSqliteLock,
} from '../src/sqlite_lock.js';

let pass = 0;
let fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('  PASS', name); }
  catch (err) { fail++; console.log('  FAIL', name, '-', err.message); }
};

await t('no buffer = no-op lock and reentrant depth works', async () => {
  setSqliteLockBuffer(null);
  assert.equal(hasSqliteLock(), false);
  const out = withSqliteLock(() => withSqliteLock(() => 42));
  assert.equal(out, 42);
});

await t('main thread and worker thread never enter the critical section together', async () => {
  const sab = new SharedArrayBuffer(8);
  const state = new Int32Array(sab); // [0]=mutex, [1]=non-atomic counter
  setSqliteLockBuffer(sab);
  assert.equal(hasSqliteLock(), true);
  const lockUrl = new URL('../src/sqlite_lock.js', import.meta.url).href;
  const N = 20000;
  const worker = new Worker(`
    const { workerData } = require('node:worker_threads');
    (async () => {
      const { setSqliteLockBuffer, withSqliteLock } = await import(workerData.lockUrl);
      const sab = workerData.sab;
      setSqliteLockBuffer(sab);
      const st = new Int32Array(sab);
      for (let i = 0; i < workerData.N; i++) {
        withSqliteLock(() => {
          const v = Atomics.load(st, 1);
          // Small busy work widens the race window if the lock is broken.
          for (let k = 0; k < 5; k++) Math.sqrt(k + i);
          Atomics.store(st, 1, v + 1);
        });
      }
      require('node:worker_threads').parentPort.postMessage('done');
    })().catch((e) => { throw e; });
  `, { eval: true, workerData: { sab, N, lockUrl } });

  const done = new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (c) => { if (c !== 0) reject(new Error(`worker exit ${c}`)); });
  });

  for (let i = 0; i < N; i++) {
    withSqliteLock(() => {
      const v = Atomics.load(state, 1);
      for (let k = 0; k < 5; k++) Math.sqrt(k + i);
      Atomics.store(state, 1, v + 1);
    });
  }
  await done;
  const total = Atomics.load(state, 1);
  assert.equal(total, N * 2, `lost updates: counter ${total} != ${N * 2}`);
  setSqliteLockBuffer(null);
});

await t('db.mjs guards every SQLite access and uses the shared lock', async () => {
  const src = fs.readFileSync(new URL('../netlify/functions/db.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("from '../../src/sqlite_lock.js'"), 'db.mjs does not import sqlite_lock');
  assert.ok(src.includes('function guardSqlDb('), 'db.mjs missing guardSqlDb');
  assert.ok(src.includes('withSqliteLock(() => stmt.run('), 'statement run not guarded');
  assert.ok(src.includes('withSqliteLock(() => stmt.get('), 'statement get not guarded');
  assert.ok(src.includes('withSqliteLock(() => stmt.all('), 'statement all not guarded');
  assert.ok(src.includes('acquireSqliteLock()') && src.includes('releaseSqliteLock()'), 'transaction boundary not guarded');
  assert.ok(!/const d = sqlDb;\s*\n/.test(src), 'sqlUpsert still bypasses getSqlDb()');
});

await t('cron_worker passes one shared lock buffer to the worker thread', async () => {
  const src = fs.readFileSync(new URL('../cron_worker.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("from './src/sqlite_lock.js'"), 'cron_worker does not import sqlite_lock');
  assert.ok(src.includes('new SharedArrayBuffer(4)'), 'cron_worker missing shared lock buffer');
  assert.ok(src.includes('setSqliteLockBuffer(SQLITE_LOCK)'), 'main thread does not set lock buffer');
  assert.ok(src.includes('sqliteLock: SQLITE_LOCK'), 'workerData missing sqliteLock');
  assert.ok(src.includes('setSqliteLockBuffer(workerData.sqliteLock)'), 'worker does not adopt lock buffer');
});

await t('db.mjs text has no remaining bare sqlDb.statements calls', async () => {
  const src = fs.readFileSync(new URL('../netlify/functions/db.mjs', import.meta.url), 'utf8');
  assert.ok(!/\bsqlDb\.(prepare|exec)\(/.test(src), 'found bare sqlDb.prepare/exec');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
