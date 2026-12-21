import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleRequest } from '../cloudflare/worker.mjs';
import { resolveSafePath } from '../src/ide_executor.mjs';
import { createPool } from '../src/index.mjs';
import { containsSecret } from '../src/redact.mjs';
import { nn } from '../src/util.mjs';
import { createWorkerAgent } from '../src/worker_agent.mjs';

function makeD1Shim() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  const makeStmt = (sql, params = []) => ({
    bind: (...args) => makeStmt(sql, args.map(nn)),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...params).changes } }),
  });
  return { sqlite, prepare: (sql) => makeStmt(sql) };
}

test('resolveSafePath blocks path traversal, .env, .git, and secret files', () => {
  const ws = path.join(os.tmpdir(), 'ai-pool-ws-guard');
  assert.throws(() => resolveSafePath(ws, '../outside.txt'), /traversal/i);
  assert.throws(() => resolveSafePath(ws, '.env'), /protected/i);
  assert.throws(() => resolveSafePath(ws, '.env.local'), /protected/i);
  assert.throws(() => resolveSafePath(ws, '.git/config'), /protected/i);
  assert.throws(() => resolveSafePath(ws, 'certs/server.key'), /protected/i);
  assert.throws(() => resolveSafePath(ws, 'data/pool.db'), /protected/i);
  assert.equal(resolveSafePath(ws, '.env.example').rel, '.env.example');
  assert.equal(resolveSafePath(ws, 'src/index.mjs').rel, 'src/index.mjs');
});

test('portal actions enforce auth, CSRF, payload-hash approvals, file round-trip, safe cmd, and audit', async () => {
  const d1 = makeD1Shim();
  const workerToken = 'wrk_fake_ide_token_12345';
  const cfEnv = { DB: d1, AI_POOL_ADMIN_PASSWORD: 'ide-test-pw', AI_POOL_WORKER_TOKEN: workerToken };
  const remoteFetch = (url, init = {}) => handleRequest(new Request(url, init), cfEnv);

  // Unauthenticated -> 401
  assert.equal((await remoteFetch('https://pool.test/api/actions', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await remoteFetch('https://pool.test/api/approvals', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await remoteFetch('https://pool.test/api/audit')).status, 401);

  const loginRes = await remoteFetch('https://pool.test/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'ide-test-pw' }),
  });
  const { csrfToken } = await loginRes.json();
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const auth = { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' };

  // Missing CSRF -> 403
  assert.equal((await remoteFetch('https://pool.test/api/approvals', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'fs.write', workspace: 'x', payload: {} }),
  })).status, 403);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-ide-'));
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, 'hello.txt'), 'world\n');

  const pool = createPool({ dbFile: path.join(tmp, 'pool.db'), env: { GROQ_API_KEY: 'gsk_fakeSecretForIdeTest123456' } });
  const agent = createWorkerAgent({
    pool,
    remoteUrl: 'https://pool.test',
    workerToken,
    workerId: 'asus-ide-test',
    allowedRepos: [ws],
    fetchImpl: remoteFetch,
  });

  try {
    // Gated actions blocked (409) without approval
    for (const action of ['fs.write', 'fs.delete', 'git.push', 'cf.deploy', 'browser.act']) {
      const r = await remoteFetch('https://pool.test/api/actions', {
        method: 'POST', headers: auth,
        body: JSON.stringify({ action, workspace: ws, payload: {}, waitMs: 0 }),
      });
      assert.equal(r.status, 409, `${action} must require approval`);
    }

    // Payload-hash binding: approve write to hello.txt, attempt to swap path -> 409
    const apr = await (await remoteFetch('https://pool.test/api/approvals', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ action: 'fs.write', workspace: ws, payload: { path: 'hello.txt', content: 'updated\n' } }),
    })).json();
    assert.ok(apr.approvalId);

    const swapped = await remoteFetch('https://pool.test/api/actions', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ action: 'fs.write', workspace: ws, payload: { path: 'other.txt', content: 'updated\n' }, approvalId: apr.approvalId, waitMs: 0 }),
    });
    assert.equal(swapped.status, 409);

    // Execute with exact matching payload -> succeeds on worker tick -> single-use consumed
    const writeReq = await (await remoteFetch('https://pool.test/api/actions', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ action: 'fs.write', workspace: ws, payload: { path: 'hello.txt', content: 'updated\n' }, approvalId: apr.approvalId, waitMs: 0 }),
    })).json();
    assert.equal(writeReq.ok, true);
    await agent.tick();
    assert.equal(fs.readFileSync(path.join(ws, 'hello.txt'), 'utf8'), 'updated\n');

    // Reusing same approvalId -> 409
    const reused = await remoteFetch('https://pool.test/api/actions', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ action: 'fs.write', workspace: ws, payload: { path: 'hello.txt', content: 'updated\n' }, approvalId: apr.approvalId, waitMs: 0 }),
    });
    assert.equal(reused.status, 409);

    // Read-only safe command (node --version) runs without approval through worker path
    const cmdReq = await (await remoteFetch('https://pool.test/api/actions', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ action: 'term.exec', workspace: ws, payload: { command: 'node --version' }, waitMs: 0 }),
    })).json();
    await agent.tick();
    const cmdDone = await (await remoteFetch(`https://pool.test/api/actions/${cmdReq.action.id}`, { headers: { cookie } })).json();
    assert.equal(cmdDone.action.status, 'done');
    assert.match(cmdDone.action.stdout, /^v\d+\./);

    // Audit log recorded everything with zero secret values
    const auditRes = await (await remoteFetch('https://pool.test/api/audit', { headers: { cookie } })).json();
    assert.ok(auditRes.audit.some((a) => a.action === 'fs.write' && a.approval_id === apr.approvalId && a.allowed === 1));
    assert.ok(auditRes.audit.some((a) => a.action === 'term.exec' && a.allowed === 1));
    assert.equal(containsSecret(JSON.stringify(auditRes), { GROQ_API_KEY: 'gsk_fakeSecretForIdeTest123456' }), false);
  } finally {
    pool.close();
    d1.sqlite.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
