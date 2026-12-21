import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { run } from '../src/db.mjs';
import { createPool } from '../src/index.mjs';
import { createUiServer } from '../src/ui_server.mjs';

test('ui server refuses non-loopback host bind', () => {
  const pool = createPool({ dbFile: ':memory:', env: {} });
  try {
    assert.throws(() => createUiServer({ pool, host: '0.0.0.0' }), /localhost-only/i);
  } finally {
    pool.close();
  }
});

test('ui status API, diff viewer, and HTTP approval gate block work over 127.0.0.1', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-ui-'));
  const secretVal = 'gsk_superSecretMustNeverAppearInApi12345';
  const pool = createPool({
    dbFile: path.join(tmp, 'pool.db'),
    env: { GROQ_API_KEY: secretVal },
  });

  const diffFile = path.join(tmp, 'task_ui_1.diff');
  const sumFile = path.join(tmp, 'task_ui_1.md');
  fs.writeFileSync(diffFile, '+export const x = 1;\n');
  fs.writeFileSync(sumFile, '# Summary\nAdded x\n');

  const proj = pool.context.ensureProject({ name: 'ui-proj', repoPath: path.join(tmp, 'repo'), summary: 'Test proj' });
  pool.context.addDecision(proj.id, 'Use 127.0.0.1 only', 'Aviv');
  const tid = pool.submitTask({ kind: 'chat', title: 'ui-test-task', payload: { prompt: 'hi' }, projectId: proj.id });
  const now = Date.now();
  run(
    pool.db,
    `INSERT INTO reviews(task_id, project_id, repo_path, worktree, branch, base_branch, base_commit, head_commit,
      tests_passed, iterations, diff_path, summary_path, summary, state, created_at)
     VALUES (?,?,?,?,?,?,?,?,1,1,?,?,?,'ready_for_review',?)`,
    'task_ui_1', proj.id, path.join(tmp, 'repo'), path.join(tmp, 'wt'), 'ai-pool/task_ui_1', 'main',
    'abc', 'def', diffFile, sumFile, 'Added x', now,
  );

  const ui = createUiServer({ pool, host: '127.0.0.1', port: 0 });
  const info = await ui.start();

  try {
    assert.equal(info.host, '127.0.0.1');

    // HTML dashboard
    const htmlRes = await fetch(`${info.url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /AI Pool/);

    // Overview + status API (never leaks secret values)
    const ovRes = await fetch(`${info.url}/api/overview`);
    assert.equal(ovRes.status, 200);
    const ovText = await ovRes.text();
    assert.equal(ovText.includes(secretVal), false);
    const ov = JSON.parse(ovText);
    assert.equal(ov.ok, true);
    assert.ok(ov.tasks.some((t) => t.id === tid));
    assert.ok(ov.projects.some((b) => b.project.name === 'ui-proj'));
    assert.ok(ov.reviews.some((r) => r.task_id === 'task_ui_1'));

    // Diff endpoint
    const diffRes = await fetch(`${info.url}/api/reviews/task_ui_1/diff`);
    assert.equal(diffRes.status, 200);
    const diffJson = await diffRes.json();
    assert.match(diffJson.diff, /export const x = 1/);

    // Merge MUST hard-block (409) before explicit approval
    const blockedRes = await fetch(`${info.url}/api/reviews/task_ui_1/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'Aviv' }),
    });
    assert.equal(blockedRes.status, 409);
    const blockedJson = await blockedRes.json();
    assert.equal(blockedJson.code, 'APPROVAL_REQUIRED');

    // Approve requires approvedBy
    const badApprove = await fetch(`${info.url}/api/reviews/task_ui_1/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvedBy: '' }),
    });
    assert.equal(badApprove.status, 400);

    // Explicit approval via UI API
    const okApprove = await fetch(`${info.url}/api/reviews/task_ui_1/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvedBy: 'Aviv', note: 'LGTM' }),
    });
    assert.equal(okApprove.status, 200);
    const appJson = await okApprove.json();
    assert.equal(appJson.review.state, 'approved');
    assert.equal(appJson.review.approved_by, 'Aviv');

    // Reject via UI API
    const rejRes = await fetch(`${info.url}/api/reviews/task_ui_1/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rejectedBy: 'Aviv', note: 'Hold' }),
    });
    assert.equal(rejRes.status, 200);
    const rejJson = await rejRes.json();
    assert.equal(rejJson.review.state, 'rejected');
  } finally {
    await ui.stop();
    pool.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
