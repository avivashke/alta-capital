import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleRequest } from '../cloudflare/worker.mjs';
import { openDb } from '../src/db.mjs';
import { acquireLocalLock, buildHandoffBundle, latestLocalHandoff, releaseLocalLock, saveLocalHandoff, writeWorktreeHandoff } from '../src/handoff.mjs';
import { containsSecret } from '../src/redact.mjs';
import { nn } from '../src/util.mjs';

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

test('handoff round-trip between two workers and no secret values in bundles', async () => {
  const d1 = makeD1Shim();
  const workerToken = 'wrk_fake_handoff_token_12345';
  const cfEnv = { DB: d1, AI_POOL_ADMIN_PASSWORD: 'pw', AI_POOL_WORKER_TOKEN: workerToken };
  const remoteFetch = (url, init = {}) => handleRequest(new Request(url, {
    ...init,
    headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json', ...(init.headers || {}) },
  }), cfEnv);

  const prevKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'gsk_fakeSecretForHandoffTest123456';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-ho-'));

  try {
    // Worker A acquires lock, writes handoff v1 (including worktree HANDOFF files), releases lock
    const acqA = await (await remoteFetch('https://pool.test/api/worker/locks/acquire', {
      method: 'POST',
      body: JSON.stringify({ lockKey: 'task:t_ho_1', taskId: 't_ho_1', projectName: 'proj1', workerId: 'worker-a', files: ['src/a.mjs'] }),
    })).json();
    assert.equal(acqA.ok, true);
    assert.equal(acqA.lock.fencing_token, 1);

    const bundle = buildHandoffBundle({
      taskId: 't_ho_1',
      projectName: 'proj1',
      goal: 'Implement feature X',
      state: 'in_progress',
      decisions: ['Use ESM'],
      filesChanged: ['src/a.mjs'],
      diffText: `+const err = "leak ${process.env.GROQ_API_KEY}";`,
      nextStep: 'Run npm test and fix edge case',
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      workerId: 'worker-a',
    });
    assert.equal(containsSecret(JSON.stringify(bundle)), false);

    const files = writeWorktreeHandoff(tmp, bundle);
    assert.equal(containsSecret(fs.readFileSync(files.jsonPath, 'utf8')), false);
    assert.equal(containsSecret(fs.readFileSync(files.mdPath, 'utf8')), false);

    const localDb = openDb(':memory:');
    saveLocalHandoff(localDb, { taskId: 't_ho_1', workerId: 'worker-a', bundle });
    assert.equal(latestLocalHandoff(localDb, { taskId: 't_ho_1' }).bundle.nextStep, 'Run npm test and fix edge case');
    localDb.close();

    const upRes = await (await remoteFetch('https://pool.test/api/worker/handoffs', {
      method: 'POST',
      body: JSON.stringify({ taskId: 't_ho_1', projectName: 'proj1', workerId: 'worker-a', bundle }),
    })).json();
    assert.equal(upRes.version, 1);

    await remoteFetch('https://pool.test/api/worker/locks/release', {
      method: 'POST',
      body: JSON.stringify({ lockKey: 'task:t_ho_1', workerId: 'worker-a', fencingToken: 1 }),
    });

    // Worker B acquires lock and receives v1 handoff bundle automatically
    const acqB = await (await remoteFetch('https://pool.test/api/worker/locks/acquire', {
      method: 'POST',
      body: JSON.stringify({ lockKey: 'task:t_ho_1', taskId: 't_ho_1', projectName: 'proj1', workerId: 'worker-b', files: ['src/a.mjs'] }),
    })).json();
    assert.equal(acqB.ok, true);
    assert.equal(acqB.lock.fencing_token, 2);
    assert.equal(acqB.handoff.version, 1);
    assert.equal(acqB.handoff.bundle.nextStep, 'Run npm test and fix edge case');
  } finally {
    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;
    d1.sqlite.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('lock conflict blocked and expired-lock takeover loads handoff with higher fencing token', async () => {
  const d1 = makeD1Shim();
  const workerToken = 'wrk_fake_lock_token_12345';
  const cfEnv = { DB: d1, AI_POOL_ADMIN_PASSWORD: 'pw', AI_POOL_WORKER_TOKEN: workerToken };
  const remoteFetch = (url, init = {}) => handleRequest(new Request(url, {
    ...init,
    headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json', ...(init.headers || {}) },
  }), cfEnv);

  // Worker A acquires lock on src/shared.mjs
  const a1 = await (await remoteFetch('https://pool.test/api/worker/locks/acquire', {
    method: 'POST',
    body: JSON.stringify({ lockKey: 'task:t1', taskId: 't1', workerId: 'worker-a', files: ['src/shared.mjs'], leaseMs: 30_000 }),
  })).json();
  assert.equal(a1.ok, true);

  // Worker B is blocked (409 LOCK_CONFLICT) on same task AND on overlapping file lock
  const bConflict = await remoteFetch('https://pool.test/api/worker/locks/acquire', {
    method: 'POST',
    body: JSON.stringify({ lockKey: 'task:t1', taskId: 't1', workerId: 'worker-b' }),
  });
  assert.equal(bConflict.status, 409);

  const fileConflict = await remoteFetch('https://pool.test/api/worker/locks/acquire', {
    method: 'POST',
    body: JSON.stringify({ lockKey: 'task:t2', taskId: 't2', workerId: 'worker-b', files: ['src/shared.mjs'] }),
  });
  assert.equal(fileConflict.status, 409);

  // Save a handoff bundle, then simulate lock expiry in D1
  await remoteFetch('https://pool.test/api/worker/handoffs', {
    method: 'POST',
    body: JSON.stringify({ taskId: 't1', workerId: 'worker-a', bundle: { nextStep: 'Continue from checkpoint' } }),
  });
  d1.sqlite.prepare('UPDATE locks SET expires_at = ? WHERE lock_key = ?').run(Date.now() - 1000, 'task:t1');

  // Worker B takes over expired lock -> fencing_token increments and handoff is loaded
  const takeover = await (await remoteFetch('https://pool.test/api/worker/locks/acquire', {
    method: 'POST',
    body: JSON.stringify({ lockKey: 'task:t1', taskId: 't1', workerId: 'worker-b', files: ['src/shared.mjs'] }),
  })).json();
  assert.equal(takeover.ok, true);
  assert.equal(takeover.lock.owner_worker_id, 'worker-b');
  assert.equal(takeover.lock.fencing_token, 2);
  assert.equal(takeover.handoff.bundle.nextStep, 'Continue from checkpoint');

  // Stale worker A heartbeat with old fencing token #1 is rejected (409)
  const staleHb = await remoteFetch('https://pool.test/api/worker/locks/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ lockKey: 'task:t1', workerId: 'worker-a', fencingToken: 1 }),
  });
  assert.equal(staleHb.status, 409);

  // Also verify local lock helper
  const localDb = openDb(':memory:');
  const l1 = acquireLocalLock(localDb, { lockKey: 'k1', ownerWorkerId: 'w1', files: ['a.js'], leaseMs: 1000 }, 1000);
  assert.equal(l1.ok, true);
  assert.equal(acquireLocalLock(localDb, { lockKey: 'k1', ownerWorkerId: 'w2', files: ['a.js'] }, 1500).ok, false);
  assert.equal(releaseLocalLock(localDb, { lockKey: 'k1', ownerWorkerId: 'w1', fencingToken: l1.lock.fencing_token }, 1600), true);
  localDb.close();
  d1.sqlite.close();
});
