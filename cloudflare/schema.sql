CREATE TABLE IF NOT EXISTS workers (
  worker_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host TEXT,
  capabilities_json TEXT DEFAULT '{}',
  providers_json TEXT DEFAULT '[]',
  projects_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'online',
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS worker_tokens (
  worker_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  capabilities_json TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL,
  revoked INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  project_name TEXT,
  repo_path TEXT,
  provider_pref TEXT,
  model_pref TEXT,
  test_command TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  worker_id TEXT,
  provider_used TEXT,
  model_used TEXT,
  result_summary TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cf_tasks_status ON tasks(status, created_at);

CREATE TABLE IF NOT EXISTS task_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cf_task_logs ON task_logs(task_id, id);

CREATE TABLE IF NOT EXISTS reviews (
  task_id TEXT PRIMARY KEY,
  project_name TEXT,
  repo_path TEXT,
  branch TEXT,
  base_branch TEXT,
  tests_passed INTEGER DEFAULT 0,
  iterations INTEGER DEFAULT 0,
  diff_text TEXT,
  summary_md TEXT,
  state TEXT NOT NULL DEFAULT 'ready_for_review',
  approved_by TEXT,
  approved_at INTEGER,
  decision_note TEXT,
  merged_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  name TEXT PRIMARY KEY,
  repo_path TEXT NOT NULL,
  summary TEXT DEFAULT '',
  decisions_json TEXT DEFAULT '[]',
  history_json TEXT DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_label TEXT NOT NULL,
  csrf_token TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip_hash TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  workspace TEXT,
  payload_hash TEXT NOT NULL,
  summary TEXT,
  approved_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY,
  worker_id TEXT,
  workspace TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  approval_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  stdout TEXT DEFAULT '',
  stderr TEXT DEFAULT '',
  result_json TEXT,
  exit_code INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cf_actions_status ON actions(status, created_at);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  workspace TEXT,
  action TEXT NOT NULL,
  target TEXT,
  approval_id TEXT,
  allowed INTEGER NOT NULL,
  exit_code INTEGER,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS handoffs (
  id TEXT PRIMARY KEY,
  project_name TEXT,
  task_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  worker_id TEXT,
  bundle_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cf_handoffs_task ON handoffs(task_id, version);

CREATE TABLE IF NOT EXISTS locks (
  lock_key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  project_name TEXT,
  task_id TEXT,
  files_json TEXT DEFAULT '[]',
  owner_worker_id TEXT NOT NULL,
  fencing_token INTEGER NOT NULL DEFAULT 1,
  acquired_at INTEGER NOT NULL,
  heartbeat_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  released_at INTEGER
);
