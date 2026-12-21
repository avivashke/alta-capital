import { all, get, run, tx } from './db.mjs';
import { redact } from './redact.mjs';
import { newId, sleep } from './util.mjs';

export function submitTask(db, {
  kind = 'chat', title = '', payload = {}, projectId = null,
  priority = 0, maxAttempts = 3,
}, now = Date.now()) {
  const id = newId('task');
  run(
    db,
    `INSERT INTO tasks(id, kind, title, payload, project_id, status, priority, attempts, max_attempts, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, 0, ?, ?, ?, ?)`,
    id, kind, title || kind, JSON.stringify(payload), projectId, priority, maxAttempts, now, now, now,
  );
  logTask(db, id, 'info', `Queued (${kind}): ${title || id}`, now);
  return id;
}

export function logTask(db, taskId, level, message, now = Date.now()) {
  run(
    db,
    'INSERT INTO task_logs(task_id, ts, level, message) VALUES (?, ?, ?, ?)',
    taskId, now, level, redact(String(message)).slice(0, 4000),
  );
}

export function getTask(db, taskId) {
  const row = get(db, 'SELECT * FROM tasks WHERE id=?', taskId);
  if (!row) return null;
  return {
    ...row,
    payload: safeParse(row.payload),
    result: row.result ? safeParse(row.result) : null,
  };
}

export function listTasks(db, { status = null, limit = 50 } = {}) {
  const rows = status
    ? all(db, 'SELECT * FROM tasks WHERE status=? ORDER BY created_at DESC LIMIT ?', status, limit)
    : all(db, 'SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?', limit);
  return rows.map((r) => ({ ...r, payload: safeParse(r.payload), result: r.result ? safeParse(r.result) : null }));
}

export function getTaskLogs(db, taskId) {
  return all(db, 'SELECT ts, level, message FROM task_logs WHERE task_id=? ORDER BY id ASC', taskId);
}

export function claimNextTask(db, workerId, now = Date.now()) {
  return tx(db, () => {
    const row = get(
      db,
      `SELECT * FROM tasks
       WHERE status = 'queued' AND next_run_at <= ?
       ORDER BY priority DESC, created_at ASC
       LIMIT 1`,
      now,
    );
    if (!row) return null;
    run(
      db,
      `UPDATE tasks SET
        status = 'running',
        worker_id = ?,
        attempts = attempts + 1,
        started_at = COALESCE(started_at, ?),
        updated_at = ?
       WHERE id = ? AND status = 'queued'`,
      workerId, now, now, row.id,
    );
    return { ...row, attempts: row.attempts + 1, payload: safeParse(row.payload) };
  });
}

export function completeTask(db, taskId, result = {}, { provider = null, model = null } = {}, now = Date.now()) {
  run(
    db,
    `UPDATE tasks SET status='done', result=?, provider=COALESCE(?, provider), model=COALESCE(?, model),
      error=NULL, finished_at=?, updated_at=? WHERE id=?`,
    redact(JSON.stringify(result)), provider, model, now, now, taskId,
  );
  logTask(db, taskId, 'info', `Done${provider ? ` via ${provider}/${model}` : ''}`, now);
}

export function failTask(db, task, err, { baseBackoffMs = 500 } = {}, now = Date.now()) {
  const msg = redact(err?.message || String(err));
  const retryable = task.attempts < task.max_attempts;
  if (retryable) {
    const delay = baseBackoffMs * Math.pow(2, Math.max(0, task.attempts - 1));
    run(
      db,
      `UPDATE tasks SET status='queued', worker_id=NULL, next_run_at=?, error=?, updated_at=? WHERE id=?`,
      now + delay, msg.slice(0, 1000), now, task.id,
    );
    logTask(db, task.id, 'warn', `Attempt ${task.attempts}/${task.max_attempts} failed (${msg.slice(0, 200)}); retrying in ${delay}ms`, now);
  } else {
    run(
      db,
      `UPDATE tasks SET status='failed', error=?, finished_at=?, updated_at=? WHERE id=?`,
      msg.slice(0, 1000), now, now, task.id,
    );
    logTask(db, task.id, 'error', `Failed after ${task.attempts} attempt(s): ${msg.slice(0, 300)}`, now);
  }
}

/**
 * Runs `concurrency` worker loops against SQLite.
 * When `drain: true`, stops once no queued or running tasks remain.
 */
export async function runQueue({
  db, handlers, concurrency = 3, pollMs = 50, baseBackoffMs = 500, drain = true, signal = null,
}) {
  let active = 0;

  async function workerLoop(idx) {
    const workerId = `w-${idx + 1}`;
    while (!signal?.aborted) {
      const task = claimNextTask(db, workerId);
      if (!task) {
        if (drain) {
          const queued = get(db, `SELECT COUNT(*) c FROM tasks WHERE status = 'queued'`)?.c || 0;
          if (queued === 0 && active === 0) return;
        }
        await sleep(pollMs, signal);
        continue;
      }

      active++;
      const log = (level, msg) => logTask(db, task.id, level, msg);
      try {
        const handler = handlers[task.kind];
        if (!handler) throw new Error(`No handler for task kind "${task.kind}"`);
        log('info', `Worker ${workerId} started (attempt ${task.attempts}/${task.max_attempts})`);
        const out = await handler(task, { db, log, workerId, signal });
        completeTask(db, task.id, out ?? {}, { provider: out?.provider, model: out?.model });
      } catch (err) {
        failTask(db, task, err, { baseBackoffMs });
      } finally {
        active--;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, (_, i) => workerLoop(i)));
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return s; }
}
