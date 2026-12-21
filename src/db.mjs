import { DatabaseSync } from 'node:sqlite';
import { nn } from './util.mjs';
import { redact } from './redact.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS keys(
  key_id TEXT PRIMARY KEY, provider TEXT NOT NULL, env_var TEXT,
  disabled INTEGER DEFAULT 0, disabled_reason TEXT, cooldown_until INTEGER DEFAULT 0,
  updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS slots(
  slot_id TEXT PRIMARY KEY, provider TEXT, key_id TEXT, model TEXT,
  minute_start INTEGER DEFAULT 0, minute_count INTEGER DEFAULT 0, minute_tokens INTEGER DEFAULT 0,
  day TEXT, day_count INTEGER DEFAULT 0, day_tokens INTEGER DEFAULT 0,
  total_count INTEGER DEFAULT 0, total_tokens INTEGER DEFAULT 0,
  cooldown_until INTEGER DEFAULT 0, fail_streak INTEGER DEFAULT 0, unavailable_until INTEGER DEFAULT 0,
  last_status INTEGER, last_error TEXT, last_used_at INTEGER, last_ok_at INTEGER,
  remote_remaining INTEGER, remote_reset_at INTEGER
);
CREATE TABLE IF NOT EXISTS calls(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, task_id TEXT, project_id TEXT, purpose TEXT,
  provider TEXT, model TEXT, key_id TEXT, upstream TEXT, ok INTEGER, http_status INTEGER,
  latency_ms INTEGER, prompt_tokens INTEGER, completion_tokens INTEGER, total_tokens INTEGER,
  tokens_estimated INTEGER, prompt_chars INTEGER, error TEXT
);
CREATE INDEX IF NOT EXISTS idx_calls_ts ON calls(ts);
CREATE TABLE IF NOT EXISTS tasks(
  id TEXT PRIMARY KEY, kind TEXT, title TEXT, payload TEXT, project_id TEXT, status TEXT,
  priority INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, max_attempts INTEGER DEFAULT 3,
  next_run_at INTEGER DEFAULT 0, worker_id TEXT, provider TEXT, model TEXT, result TEXT, error TEXT,
  created_at INTEGER, started_at INTEGER, finished_at INTEGER, updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, next_run_at);
CREATE TABLE IF NOT EXISTS task_logs(
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, ts INTEGER, level TEXT, message TEXT
);
CREATE INDEX IF NOT EXISTS idx_task_logs ON task_logs(task_id);
CREATE TABLE IF NOT EXISTS projects(
  id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, repo_path TEXT UNIQUE COLLATE NOCASE,
  summary TEXT DEFAULT '', test_command TEXT, build_command TEXT, created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS project_files(
  project_id TEXT, path TEXT, note TEXT, updated_at INTEGER, PRIMARY KEY(project_id, path)
);
CREATE TABLE IF NOT EXISTS decisions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, ts INTEGER, text TEXT, source TEXT
);
CREATE TABLE IF NOT EXISTS history(
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, ts INTEGER, task_id TEXT, kind TEXT,
  content TEXT, provider TEXT, model TEXT
);
CREATE TABLE IF NOT EXISTS reviews(
  task_id TEXT PRIMARY KEY, project_id TEXT, repo_path TEXT, worktree TEXT, branch TEXT,
  base_branch TEXT, base_commit TEXT, head_commit TEXT, tests_passed INTEGER, iterations INTEGER,
  diff_path TEXT, summary_path TEXT, summary TEXT, state TEXT, approved_by TEXT, approved_at INTEGER,
  allow_failing_tests INTEGER DEFAULT 0, decision_note TEXT, merged_at INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, actor TEXT, action TEXT, target TEXT,
  allowed INTEGER, detail TEXT
);
CREATE TABLE IF NOT EXISTS handoffs(
  id TEXT PRIMARY KEY, project_id TEXT, task_id TEXT, version INTEGER, worker_id TEXT,
  bundle_json TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS locks(
  lock_key TEXT PRIMARY KEY, scope TEXT, project_id TEXT, task_id TEXT, files_json TEXT,
  owner_worker_id TEXT, fencing_token INTEGER DEFAULT 1, acquired_at INTEGER,
  heartbeat_at INTEGER, expires_at INTEGER, released_at INTEGER
);
`;

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode=WAL;');
  db.exec(SCHEMA);
  return db;
}

/** Run fn inside BEGIN IMMEDIATE (safe across processes sharing the DB file). */
export function tx(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw e;
  }
}

export const run = (db, sql, ...params) => db.prepare(sql).run(...params.map(nn));
export const get = (db, sql, ...params) => db.prepare(sql).get(...params.map(nn));
export const all = (db, sql, ...params) => db.prepare(sql).all(...params.map(nn));

export function audit(db, { actor = 'system', action, target = '', allowed = true, detail = '' }, now = Date.now()) {
  if (!db) return;
  run(db, 'INSERT INTO audit(ts, actor, action, target, allowed, detail) VALUES (?,?,?,?,?,?)',
    now, actor, action, redact(String(target)).slice(0, 1000), allowed ? 1 : 0, redact(String(detail)).slice(0, 2000));
}
