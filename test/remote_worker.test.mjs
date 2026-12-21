import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hashPasswordPbkdf2 } from '../cloudflare/auth.mjs';
import { handleRequest } from '../cloudflare/worker.mjs';
import { createPool } from '../src/index.mjs';
import { nn } from '../src/util.mjs';
import { createWorkerAgent } from '../src/worker_agent.mjs';

/** Minimal D1-compatible wrapper over node:sqlite for testing cloudflare/worker.mjs directly. */
function makeD1Shim() {
  const sqlite = new DatabaseSync(':memory:');
  const schema = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
  sqlite.exec(schema);

  const makeStmt = (sql, params = []) => ({
    bind: (...args) => makeStmt(sql, args.map(nn)),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => {
      const r = sqlite.prepare(sql).run(...params);
      return { meta: { changes: r.changes } };
    },
  });

  return {
    sqlite,
    prepare: (sql) => makeStmt(sql),
  };
}

test('remote worker auth, heartbeat, atomic claim, repo allowlist, and approval gate', async () => {
  const d1 = makeD1Shim();
  const pwHash = await hashPasswordPbkdf2('test-pass-only', 10_000);
  const workerToken = 'wrk_fake_test_token_123456';
  const cfEnv = {
    DB: d1,
    AI_POOL_ADMIN_PASSWORD_HASH: pwHash,
    AI_POOL_WORKER_TOKEN: workerToken,
    AI_POOL_TITLE: 'AI Pool Remote Test',
  };

  const remoteFetch = (url, init = {}) => handleRequest(new Request(url, init), cfEnv);

  // 1. Unauthenticated access must be blocked (401) and login screen shown on GET /
  assert.equal((await remoteFetch('https://pool.test/api/overview')).status, 401);
  assert.equal((await remoteFetch('https://pool.test/api/tasks', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await remoteFetch('https://pool.test/api/worker/heartbeat', { method: 'POST', body: '{}' })).status, 401);
  const loginHtml = await (await remoteFetch('https://pool.test/')).text();
  assert.match(loginHtml, /Admin Password/);

  // 2. Wrong password -> 401; valid PBKDF2 password -> session cookie
  const badLogin = await remoteFetch('https://pool.test/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'wrong' }),
  });
  assert.equal(badLogin.status, 401);

  const okLogin = await remoteFetch('https://pool.test/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-pass-only' }),
  });
  assert.equal(okLogin.status, 200);
  const loginJson = await okLogin.json();
  const cookie = okLogin.headers.get('set-cookie').split(';')[0];
  const csrf = loginJson.csrfToken;
  const authHdrs = { cookie, 'x-csrf-token': csrf };
  assert.match(cookie, /^ai_pool_session=/);

  // 3. Setup local ASUS pool + scratch git repo + fake LLM fetch
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-rem-'));
  const repo = path.join(tmp, 'demo-repo');
  fs.mkdirSync(repo);
  const runGit = (args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString('utf8').trim();
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo', type: 'module', scripts: { test: 'node --test test.mjs' } }));
  fs.writeFileSync(path.join(repo, 'a.mjs'), 'export const one = () => 1;\n');
  fs.writeFileSync(path.join(repo, 'test.mjs'), "import test from 'node:test'; import assert from 'node:assert/strict'; import { one } from './a.mjs'; test('one', () => assert.equal(one(), 1));\n");
  runGit(['init', '-b', 'main']);
  runGit(['config', 'user.email', 't@ai-pool.local']);
  runGit(['config', 'user.name', 'Test']);
  runGit(['add', '-A']);
  runGit(['commit', '-m', 'init']);

  const llmFetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          plan: 'Add two()',
          edits: [
            { path: 'a.mjs', content: 'export const one = () => 1;\nexport const two = () => 2;\n' },
            { path: 'test.mjs', content: "import test from 'node:test'; import assert from 'node:assert/strict'; import { one, two } from './a.mjs'; test('one', () => assert.equal(one(), 1)); test('two', () => assert.equal(two(), 2));\n" },
          ],
          summary: 'Added two()',
        }),
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  const pool = createPool({ dbFile: path.join(tmp, 'pool.db'), env: { OLLAMA_BASE_URL: 'http://ollama.test' }, fetchImpl: llmFetch });
  pool.context.ensureProject({ name: 'demo-repo', repoPath: repo, summary: 'Demo', testCommand: 'npm test' });

  const agent = createWorkerAgent({
    pool,
    remoteUrl: 'https://pool.test',
    workerToken,
    workerId: 'asus-test',
    allowedRepos: [repo],
    fetchImpl: remoteFetch,
  });

  try {
    // Heartbeat registers ASUS worker online + syncs project
    await agent.sendHeartbeat();
    const ov1 = await (await remoteFetch('https://pool.test/api/overview', { headers: { cookie } })).json();
    assert.equal(ov1.workers[0].worker_id, 'asus-test');
    assert.equal(ov1.projects[0].name, 'demo-repo');

    // Repo allowlist blocks unapproved repo path
    await remoteFetch('https://pool.test/api/tasks', {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'dev', repoPath: path.join(tmp, 'evil-repo'), prompt: 'hack' }),
    });
    const blockedTick = await agent.tick();
    assert.equal(blockedTick.claimed, true);
    assert.equal(blockedTick.outcome.ok, false);
    assert.match(blockedTick.outcome.error, /not allowlisted/i);

    // Queue a valid dev task -> claim is atomic -> executes in worktree -> ready_for_review
    const qRes = await (await remoteFetch('https://pool.test/api/tasks', {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'dev', projectName: 'demo-repo', repoPath: repo, prompt: 'Add two()' }),
    })).json();
    const devTaskId = qRes.task.id;

    const devTick = await agent.tick();
    assert.equal(devTick.claimed, true);
    assert.equal(devTick.outcome.ok, true);
    assert.equal(devTick.outcome.reviewState, 'ready_for_review');

    // Second claim returns null
    const emptyClaim = await (await remoteFetch('https://pool.test/api/worker/claim', {
      method: 'POST', headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ workerId: 'asus-test' }),
    })).json();
    assert.equal(emptyClaim.task, null);

    // Unapproved merge MUST return 409 APPROVAL_REQUIRED
    const blockedMerge = await remoteFetch(`https://pool.test/api/reviews/${devTaskId}/merge`, {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(blockedMerge.status, 409);

    // Approve in remote UI -> queue merge -> ASUS worker merges cleanly
    const appRes = await remoteFetch(`https://pool.test/api/reviews/${devTaskId}/approve`, {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' },
      body: JSON.stringify({ approvedBy: 'Aviv', note: 'Ship it' }),
    });
    assert.equal(appRes.status, 200);

    const mRes = await remoteFetch(`https://pool.test/api/reviews/${devTaskId}/merge`, {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(mRes.status, 200);

    const mergeTick = await agent.tick();
    assert.equal(mergeTick.claimed, true);
    assert.equal(mergeTick.outcome.ok, true);
    assert.match(fs.readFileSync(path.join(repo, 'a.mjs'), 'utf8'), /two = \(\) => 2/);

    // Per-worker registration + token auth + revocation
    const regRes = await remoteFetch('https://pool.test/api/workers/register', {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'workstation-2', capabilities: { os: 'win32' } }),
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    assert.match(regJson.token, /^wrk_/);

    const hb2 = await remoteFetch('https://pool.test/api/worker/heartbeat', {
      method: 'POST',
      headers: { authorization: `Bearer ${regJson.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ host: 'WS2', providers: ['ollama'] }),
    });
    assert.equal(hb2.status, 200);

    const revRes = await remoteFetch(`https://pool.test/api/workers/${regJson.workerId}/revoke`, {
      method: 'POST', headers: authHdrs,
    });
    assert.equal(revRes.status, 200);

    const hb2Revoked = await remoteFetch('https://pool.test/api/worker/heartbeat', {
      method: 'POST',
      headers: { authorization: `Bearer ${regJson.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ host: 'WS2' }),
    });
    assert.equal(hb2Revoked.status, 401);

    // Browser WebLLM completion endpoint (authenticated session)
    const wTask = await (await remoteFetch('https://pool.test/api/tasks', {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'chat', prompt: 'Summarize', providerPref: 'webllm' }),
    })).json();
    const bDone = await remoteFetch(`https://pool.test/api/tasks/${wTask.task.id}/browser-complete`, {
      method: 'POST', headers: { ...authHdrs, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', resultSummary: 'Summary ok', handoff: { nextStep: 'Done' } }),
    });
    assert.equal(bDone.status, 200);
  } finally {
    pool.close();
    d1.sqlite.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
