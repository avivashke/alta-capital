// Runs the heavy firm cycle (backtests / walk-forward) in a worker thread so the Base Server's
// event loop stays free: the UI, /api/health and the AI endpoints keep answering while it computes.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { setSqliteLockBuffer } from './src/sqlite_lock.js';

// One shared SQLite mutation lock for the main thread and the cron worker thread.
const SQLITE_LOCK = new SharedArrayBuffer(4);
if (isMainThread) setSqliteLockBuffer(SQLITE_LOCK);

// Newer-of merge: in-memory worker progress (cycles, lastTickAt) only moves the health view
// forward; the DB value wins whenever it is already ahead. Pure, no DB access.
export function mergeCronProgress(firm, progress) {
  if (!firm || !progress) return firm;
  const dTick = Number(firm.lastTickAt) || 0;
  const pTick = Number(progress.lastTickAt) || 0;
  const dCycles = Number(firm.cycles) || 0;
  const pCycles = Number(progress.cycles) || 0;
  return {
    ...firm,
    lastTickAt: Math.max(dTick, pTick) || null,
    cycles: Math.max(dCycles, pCycles),
  };
}

// Wire worker messages: progress messages forward live to opts.onProgress and do NOT settle the
// run; the final { result } / { error } message (or worker failure) settles it once.
export function attachCronWorker(worker, opts, settle) {
  const onProgress = typeof opts?.onProgress === 'function' ? opts.onProgress : null;
  worker.on('message', (m) => {
    if (m && m.progress) {
      if (onProgress) {
        try { onProgress(m.progress); } catch { /* progress must not break the run */ }
      }
      return;
    }
    if (m && m.error) settle(new Error(m.error));
    else settle(null, m && m.result);
  });
  worker.once('error', (e) => settle(e));
  worker.once('exit', (code) => { if (code !== 0) settle(new Error(`cron worker exited with code ${code}`)); });
}

export function runFirmCronInWorker(opts = {}) {
  return new Promise((resolve, reject) => {
    // onProgress is a function and cannot be cloned into workerData; keep it main-thread only.
    const { onProgress, ...cronOpts } = opts || {};
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { cron: cronOpts, sqliteLock: SQLITE_LOCK }, env: process.env });
    let settled = false;
    const settle = (err, result) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(result);
    };
    attachCronWorker(worker, { onProgress }, settle);
  });
}

if (!isMainThread && workerData?.cron) {
  if (workerData.sqliteLock) setSqliteLockBuffer(workerData.sqliteLock);
  (async () => {
    try {
      const { runFirmCronJob } = await import('./netlify/functions/firm-cron.mjs');
      const result = await runFirmCronJob({
        ...workerData.cron,
        onProgress: (p) => parentPort.postMessage({ progress: p }),
      });
      parentPort.postMessage({ result });
    } catch (err) {
      parentPort.postMessage({ error: err?.message || String(err) });
    }
  })();
}
