// Local tests for the tick-persistence progress fix (no live server, no DB writes).
// Proves: a worker progress message reaches onProgress, does not settle the run, and the
// newer-of merge makes the newer lastTickAt/cycles visible to health without any DB write.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { mergeCronProgress, attachCronWorker } from '../cron_worker.mjs';

let pass = 0;
let fail = 0;
const t = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log('  PASS', name);
  } catch (err) {
    fail++;
    console.log('  FAIL', name, '-', err.message);
  }
};

await t('mergeCronProgress: newer progress wins, older progress is ignored, null progress keeps DB', async () => {
  const dbFirm = { lastTickAt: 1000, cycles: 10, liveDesks: 0 };
  const merged = mergeCronProgress(dbFirm, { lastTickAt: 2000, cycles: 12 });
  assert.equal(merged.lastTickAt, 2000);
  assert.equal(merged.cycles, 12);
  assert.equal(merged.liveDesks, 0);
  const older = mergeCronProgress({ lastTickAt: 5000, cycles: 20 }, { lastTickAt: 2000, cycles: 12 });
  assert.equal(older.lastTickAt, 5000);
  assert.equal(older.cycles, 20);
  const none = mergeCronProgress(dbFirm, null);
  assert.equal(none.lastTickAt, 1000);
  assert.equal(none.cycles, 10);
});

await t('fake worker: progress message forwards live and final result settles once', async () => {
  const w = new EventEmitter();
  const seen = [];
  let settled = null;
  attachCronWorker(w, { onProgress: (p) => seen.push(p) }, (err, res) => { settled = { err, res }; });
  w.emit('message', { progress: { cycles: 11, lastTickAt: 1999 } });
  assert.equal(settled, null, 'progress must not settle the run');
  assert.equal(seen.length, 1);
  w.emit('message', { result: { ok: true, durationMs: 5 } });
  assert.equal(settled.err, null);
  assert.equal(settled.res.ok, true);
  assert.equal(seen[0].lastTickAt, 1999);
});

await t('real worker_thread: progress arrives before result and updates health view with no DB write', async () => {
  const dbPath = new URL('../data/alta.db', import.meta.url);
  const before = fs.statSync(dbPath).mtimeMs;
  const worker = new Worker(
    `const { parentPort } = require('node:worker_threads');
     parentPort.postMessage({ progress: { cycles: 41, lastTickAt: 7000 } });
     parentPort.postMessage({ progress: { cycles: 42, lastTickAt: 8000 } });
     parentPort.postMessage({ result: { ok: true } });`,
    { eval: true },
  );
  const seen = [];
  const result = await new Promise((resolve, reject) => {
    attachCronWorker(worker, { onProgress: (p) => seen.push(p) }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.equal(result.ok, true);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].lastTickAt, 8000);
  // DB row still has old values; newer-of merge shows the new tick immediately.
  const merged = mergeCronProgress({ lastTickAt: 6000, cycles: 40 }, seen[1]);
  assert.equal(merged.lastTickAt, 8000);
  assert.equal(merged.cycles, 42);
  const after = fs.statSync(dbPath).mtimeMs;
  assert.equal(after, before, 'test must not write data/alta.db');
});

await t('static trace: firm-cron posts progress after lastTickAt; server keeps cronProgress in memory only', async () => {
  const cronSrc = fs.readFileSync(new URL('../netlify/functions/firm-cron.mjs', import.meta.url), 'utf8');
  const workerSrc = fs.readFileSync(new URL('../cron_worker.mjs', import.meta.url), 'utf8');
  const serverSrc = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.ok(cronSrc.includes('onProgress = null'), 'firm-cron signature missing onProgress');
  assert.ok(/store\.state\.lastTickAt = Date\.now\(\);\s*\n\s*if \(typeof onProgress === 'function'\)/.test(cronSrc.replace(/\r\n/g, '\n')), 'firm-cron progress post missing after lastTickAt');
  assert.ok(workerSrc.includes("worker.on('message'") && workerSrc.includes('m.progress'), 'worker does not forward progress');
  assert.ok(workerSrc.includes('parentPort.postMessage({ progress: p })'), 'worker thread does not post progress');
  assert.ok(serverSrc.includes('let cronProgress = null;'), 'server missing cronProgress');
  assert.ok(serverSrc.includes('onProgress: (p) =>'), 'server does not pass onProgress to cron');
  assert.ok(serverSrc.includes('mergeCronProgress(healthDbCache.firm, cronProgress)'), 'health does not merge cronProgress');
  // Health merge is in memory only: no cronProgress persistence added.
  assert.ok(!/cronProgress[\s\S]{0,80}push_state/.test(serverSrc), 'cronProgress must not be persisted');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
