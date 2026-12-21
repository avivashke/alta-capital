import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, tx } from './db.mjs';
import { redact } from './redact.mjs';
import { newId } from './util.mjs';

function redactDeep(val) {
  if (typeof val === 'string') return redact(val);
  if (Array.isArray(val)) return val.map(redactDeep);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = redactDeep(v);
    return out;
  }
  return val;
}

export function buildHandoffBundle({
  taskId,
  projectName = '',
  goal = '',
  state = 'in_progress',
  decisions = [],
  filesChanged = [],
  diffText = '',
  testsResult = null,
  openQuestions = [],
  nextStep = '',
  branch = '',
  worktree = '',
  commitRef = '',
  provider = '',
  model = '',
  quotaState = [],
  workerId = '',
  version = 1,
  timestamp = Date.now(),
} = {}) {
  return redactDeep({
    schema: 'ai-pool.handoff.v1',
    version,
    timestamp,
    workerId,
    taskId,
    projectName,
    goal,
    state,
    decisions,
    filesChanged,
    diffText: String(diffText || '').slice(0, 30_000),
    testsResult,
    openQuestions,
    nextStep,
    git: { branch, worktree, commitRef },
    routing: { provider, model, quotaState },
  });
}

export function writeWorktreeHandoff(worktree, bundle) {
  if (!worktree || !fs.existsSync(worktree)) return null;
  const safe = redactDeep(bundle);
  const jsonPath = path.join(worktree, 'HANDOFF.json');
  const mdPath = path.join(worktree, 'HANDOFF.md');
  fs.writeFileSync(jsonPath, JSON.stringify(safe, null, 2), 'utf8');
  const md = [
    `# AI Pool Handoff (v${safe.version})`,
    `- **Task**: ${safe.taskId} | **Project**: ${safe.projectName || '-'} | **State**: ${safe.state}`,
    `- **Worker**: ${safe.workerId || '-'} | **Provider/Model**: ${safe.routing?.provider || '-'}/${safe.routing?.model || '-'}`,
    `- **Git**: branch \`${safe.git?.branch || '-'}\` @ \`${safe.git?.commitRef || '-'}\``,
    `- **Goal**: ${safe.goal}`,
    `- **Next Step**: ${safe.nextStep || '(none)'}`,
    '',
    '## Decisions',
    ...(safe.decisions?.length ? safe.decisions.map((d) => `- ${typeof d === 'string' ? d : d.text || JSON.stringify(d)}`) : ['- (none)']),
    '',
    '## Files Changed',
    ...(safe.filesChanged?.length ? safe.filesChanged.map((f) => `- ${f}`) : ['- (none)']),
    '',
    '## Tests',
    safe.testsResult ? `- ${JSON.stringify(safe.testsResult)}` : '- (not run)',
    '',
    '## Open Questions / Blockers',
    ...(safe.openQuestions?.length ? safe.openQuestions.map((q) => `- ${q}`) : ['- (none)']),
  ].join('\n');
  fs.writeFileSync(mdPath, redact(md), 'utf8');
  return { jsonPath, mdPath };
}

export function saveLocalHandoff(db, { projectId = null, taskId, workerId = '', bundle }, now = Date.now()) {
  const prev = get(db, 'SELECT MAX(version) v FROM handoffs WHERE task_id=?', taskId)?.v || 0;
  const version = prev + 1;
  const safe = redactDeep({ ...bundle, version, timestamp: bundle.timestamp || now });
  const id = newId('ho');
  run(
    db,
    'INSERT INTO handoffs(id, project_id, task_id, version, worker_id, bundle_json, created_at) VALUES (?,?,?,?,?,?,?)',
    id, projectId, taskId, version, workerId, JSON.stringify(safe), now,
  );
  return { id, version, bundle: safe };
}

export function latestLocalHandoff(db, { taskId = null, projectId = null } = {}) {
  const row = taskId
    ? get(db, 'SELECT * FROM handoffs WHERE task_id=? ORDER BY version DESC LIMIT 1', taskId)
    : get(db, 'SELECT * FROM handoffs WHERE project_id=? ORDER BY created_at DESC LIMIT 1', projectId);
  if (!row) return null;
  return { ...row, bundle: JSON.parse(row.bundle_json) };
}

export function acquireLocalLock(db, {
  lockKey, scope = 'task', projectId = null, taskId = null, files = [],
  ownerWorkerId, leaseMs = 60_000, forceTakeover = false,
}, now = Date.now()) {
  return tx(db, () => {
    const cur = get(db, 'SELECT * FROM locks WHERE lock_key=?', lockKey);
    const active = cur && cur.released_at == null && cur.expires_at > now;
    if (active && cur.owner_worker_id !== ownerWorkerId && !forceTakeover) {
      return { ok: false, conflict: cur };
    }
    if (files.length) {
      const others = all(db, 'SELECT * FROM locks WHERE released_at IS NULL AND expires_at > ? AND lock_key != ?', now, lockKey);
      for (const o of others) {
        if (o.owner_worker_id === ownerWorkerId) continue;
        const oFiles = JSON.parse(o.files_json || '[]');
        if (oFiles.some((f) => files.includes(f))) {
          return { ok: false, conflict: o };
        }
      }
    }
    const token = (cur?.fencing_token || 0) + 1;
    const expiresAt = now + leaseMs;
    run(
      db,
      `INSERT INTO locks(lock_key, scope, project_id, task_id, files_json, owner_worker_id, fencing_token, acquired_at, heartbeat_at, expires_at, released_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,NULL)
       ON CONFLICT(lock_key) DO UPDATE SET
         owner_worker_id=excluded.owner_worker_id, fencing_token=excluded.fencing_token,
         files_json=excluded.files_json, acquired_at=excluded.acquired_at,
         heartbeat_at=excluded.heartbeat_at, expires_at=excluded.expires_at, released_at=NULL`,
      lockKey, scope, projectId, taskId, JSON.stringify(files), ownerWorkerId, token, now, now, expiresAt,
    );
    return { ok: true, lock: get(db, 'SELECT * FROM locks WHERE lock_key=?', lockKey) };
  });
}

export function releaseLocalLock(db, { lockKey, ownerWorkerId, fencingToken }, now = Date.now()) {
  const r = run(
    db,
    'UPDATE locks SET released_at=? WHERE lock_key=? AND owner_worker_id=? AND fencing_token=?',
    now, lockKey, ownerWorkerId, fencingToken,
  );
  return r.changes > 0;
}
