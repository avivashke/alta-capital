// Cross-thread SQLite mutation guard for data/alta.db.
// The base server runs firm cycles in a worker thread while the main thread serves
// /api/health and /api/db. Both open their own node:sqlite DatabaseSync connection to the
// same file; concurrent mutations from two threads were linked to the auto-restarts
// (exit 3221226505). This module gives both threads one shared lock (a SharedArrayBuffer
// passed to the worker) so only one SQLite statement or transaction runs at a time.
// Without a buffer set, the lock is a no-op (useful for tests and read-only scripts).

let ctl = null;
let depth = 0;

export function setSqliteLockBuffer(buf) {
  if (!buf) { ctl = null; depth = 0; return; }
  if (buf instanceof SharedArrayBuffer) ctl = new Int32Array(buf);
  else if (ArrayBuffer.isView(buf)) ctl = new Int32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  else if (buf instanceof ArrayBuffer) ctl = new Int32Array(buf);
  else ctl = null;
  depth = 0;
}

export function hasSqliteLock() {
  return !!ctl;
}

export function acquireSqliteLock() {
  if (!ctl) { depth += 1; return; }
  if (depth > 0) { depth += 1; return; }
  while (Atomics.compareExchange(ctl, 0, 0, 1) !== 0) {
    Atomics.wait(ctl, 0, 1, 50);
  }
  depth = 1;
}

export function releaseSqliteLock() {
  if (depth > 0) depth -= 1;
  if (depth === 0 && ctl) {
    Atomics.store(ctl, 0, 0);
    Atomics.notify(ctl, 0, 1);
  }
}

export function withSqliteLock(fn) {
  acquireSqliteLock();
  try {
    return fn();
  } finally {
    releaseSqliteLock();
  }
}
