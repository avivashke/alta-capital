import path from 'node:path';
import { all, get, run } from './db.mjs';
import { redact } from './redact.mjs';
import { newId } from './util.mjs';

export function ensureProject(db, {
  name = null, repoPath, summary = '', testCommand = null, buildCommand = null,
}, now = Date.now()) {
  const normPath = path.resolve(repoPath);
  const projName = name || path.basename(normPath);
  const existing = get(db, 'SELECT * FROM projects WHERE repo_path=? OR name=?', normPath, projName);
  if (existing) {
    if (summary || testCommand != null || buildCommand != null) {
      run(
        db,
        `UPDATE projects SET
          summary = CASE WHEN ? != '' THEN ? ELSE summary END,
          test_command = COALESCE(?, test_command),
          build_command = COALESCE(?, build_command),
          updated_at = ?
         WHERE id = ?`,
        summary, summary, testCommand, buildCommand, now, existing.id,
      );
      return get(db, 'SELECT * FROM projects WHERE id=?', existing.id);
    }
    return existing;
  }
  const id = newId('proj');
  run(
    db,
    `INSERT INTO projects(id, name, repo_path, summary, test_command, build_command, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id, projName, normPath, redact(summary), testCommand, buildCommand, now, now,
  );
  return get(db, 'SELECT * FROM projects WHERE id=?', id);
}

export function getProject(db, idOrNameOrPath) {
  if (!idOrNameOrPath) return null;
  const resolved = path.resolve(String(idOrNameOrPath));
  return get(
    db,
    'SELECT * FROM projects WHERE id=? OR name=? OR repo_path=?',
    idOrNameOrPath, idOrNameOrPath, resolved,
  );
}

export function listProjects(db) {
  return all(db, 'SELECT * FROM projects ORDER BY updated_at DESC');
}

export function updateProjectSummary(db, projectId, summary, now = Date.now()) {
  run(db, 'UPDATE projects SET summary=?, updated_at=? WHERE id=?', redact(summary), now, projectId);
}

export function setKeyFile(db, projectId, filePath, note = '', now = Date.now()) {
  run(
    db,
    `INSERT INTO project_files(project_id, path, note, updated_at) VALUES (?,?,?,?)
     ON CONFLICT(project_id, path) DO UPDATE SET note=excluded.note, updated_at=excluded.updated_at`,
    projectId, filePath, redact(note), now,
  );
}

export function addDecision(db, projectId, text, source = 'agent', now = Date.now()) {
  run(
    db,
    'INSERT INTO decisions(project_id, ts, text, source) VALUES (?,?,?,?)',
    projectId, now, redact(text).slice(0, 2000), source,
  );
}

export function addHistory(db, projectId, { taskId = null, kind = 'task', content, provider = null, model = null }, now = Date.now()) {
  run(
    db,
    'INSERT INTO history(project_id, ts, task_id, kind, content, provider, model) VALUES (?,?,?,?,?,?,?)',
    projectId, now, taskId, kind, redact(String(content)).slice(0, 4000), provider, model,
  );
}

export function loadContextBundle(db, projectId, { maxDecisions = 10, maxHistory = 10 } = {}) {
  const project = get(db, 'SELECT * FROM projects WHERE id=?', projectId);
  if (!project) return null;
  const keyFiles = all(db, 'SELECT path, note, updated_at FROM project_files WHERE project_id=? ORDER BY path ASC', projectId);
  const decisions = all(db, 'SELECT ts, text, source FROM decisions WHERE project_id=? ORDER BY id DESC LIMIT ?', projectId, maxDecisions).reverse();
  const history = all(db, 'SELECT ts, task_id, kind, content, provider, model FROM history WHERE project_id=? ORDER BY id DESC LIMIT ?', projectId, maxHistory).reverse();
  return { project, keyFiles, decisions, history };
}

export function formatContextPrompt(bundle) {
  if (!bundle) return '';
  const { project, keyFiles, decisions, history } = bundle;
  const parts = [`Project: ${project.name} (${project.repo_path})`];
  if (project.summary) parts.push(`Summary: ${project.summary}`);
  if (project.test_command) parts.push(`Test command: ${project.test_command}`);
  if (keyFiles.length) {
    parts.push('Key files:\n' + keyFiles.map((f) => `- ${f.path}${f.note ? `: ${f.note}` : ''}`).join('\n'));
  }
  if (decisions.length) {
    parts.push('Prior decisions:\n' + decisions.map((d) => `- [${d.source}] ${d.text}`).join('\n'));
  }
  if (history.length) {
    parts.push('Recent task history:\n' + history.map((h) => `- (${h.kind}${h.provider ? ` via ${h.provider}` : ''}) ${h.content}`).join('\n'));
  }
  return parts.join('\n\n');
}
