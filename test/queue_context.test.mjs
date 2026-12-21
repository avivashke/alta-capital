import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { addDecision, addHistory, ensureProject, formatContextPrompt, loadContextBundle, setKeyFile } from '../src/context.mjs';
import { openDb } from '../src/db.mjs';
import { getTask, getTaskLogs, runQueue, submitTask } from '../src/queue.mjs';
import { createRouter } from '../src/router.mjs';
import { sleep } from '../src/util.mjs';

const PARALLEL_REG = {
  providers: {
    groq: {
      id: 'groq', label: 'Groq', shape: 'openai', baseUrl: 'https://groq.test/v1',
      envKeys: ['GROQ_API_KEY'], limits: { rpm: 30, rpd: 100 }, limitScope: 'model',
      concurrency: 1, timeoutMs: 5000, priority: 95,
    },
    cerebras: {
      id: 'cerebras', label: 'Cerebras', shape: 'openai', baseUrl: 'https://cerebras.test/v1',
      envKeys: ['CEREBRAS_API_KEY'], limits: { rpm: 30, rpd: 100 }, limitScope: 'model',
      concurrency: 1, timeoutMs: 5000, priority: 95,
    },
    gemini: {
      id: 'gemini', label: 'Gemini', shape: 'openai', baseUrl: 'https://gemini.test/v1',
      envKeys: ['GEMINI_API_KEY'], limits: { rpm: 30, rpd: 100 }, limitScope: 'model',
      concurrency: 1, timeoutMs: 5000, priority: 95,
    },
  },
  models: [
    { provider: 'groq', id: 'g1', context: 8192, tools: true, speed: 'fast', quality: 4, tags: ['code'] },
    { provider: 'cerebras', id: 'c1', context: 8192, tools: true, speed: 'fast', quality: 4, tags: ['code'] },
    { provider: 'gemini', id: 'gem1', context: 8192, tools: true, speed: 'fast', quality: 4, tags: ['code'] },
  ],
};

test('queue runs N parallel tasks across distinct providers and retries transient failures', async () => {
  const db = openDb(':memory:');
  const env = { GROQ_API_KEY: 'gsk_12345678901234567890', CEREBRAS_API_KEY: 'csk_12345678901234567890', GEMINI_API_KEY: 'AIzaTestKey123456789012345678901234' };
  let activeFetch = 0;
  let maxConcurrent = 0;

  const fetchImpl = async (url) => {
    activeFetch++;
    maxConcurrent = Math.max(maxConcurrent, activeFetch);
    await sleep(40);
    activeFetch--;
    const p = new URL(url).hostname.split('.')[0];
    return new Response(JSON.stringify({ choices: [{ message: { content: `from-${p}` } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const router = createRouter({ db, env, registry: PARALLEL_REG, fetchImpl });

  const t1 = submitTask(db, { kind: 'chat', title: 't1', payload: { prompt: 'a' } });
  const t2 = submitTask(db, { kind: 'chat', title: 't2', payload: { prompt: 'b' } });
  const t3 = submitTask(db, { kind: 'chat', title: 't3', payload: { prompt: 'c' } });

  let flakyTries = 0;
  const tFlaky = submitTask(db, { kind: 'flaky', title: 'flaky', maxAttempts: 2 });

  await runQueue({
    db,
    concurrency: 3,
    pollMs: 10,
    baseBackoffMs: 20,
    drain: true,
    handlers: {
      chat: async (task) => {
        const res = await router.chat({ messages: [{ role: 'user', content: task.payload.prompt }], taskId: task.id });
        return { text: res.content, provider: res.provider, model: res.model };
      },
      flaky: async () => {
        flakyTries++;
        if (flakyTries === 1) throw new Error('transient');
        return { recovered: true };
      },
    },
  });

  assert.ok(maxConcurrent >= 2, `expected parallel execution, saw maxConcurrent=${maxConcurrent}`);
  const providers = new Set([getTask(db, t1).provider, getTask(db, t2).provider, getTask(db, t3).provider]);
  assert.equal(providers.size, 3, 'expected 3 tasks to spread across 3 providers');
  assert.equal(getTask(db, tFlaky).status, 'done');
  assert.equal(getTask(db, tFlaky).attempts, 2);
  assert.ok(getTaskLogs(db, tFlaky).length >= 3);
  db.close();
});

test('router waits for busy concurrency=1 provider instead of failing parallel tasks', async () => {
  const db = openDb(':memory:');
  const singleReg = {
    providers: {
      ollama: {
        id: 'ollama', label: 'Ollama', shape: 'openai', keyless: true, local: true,
        baseUrl: 'http://ollama.test/v1', limits: {}, limitScope: 'model',
        concurrency: 1, timeoutMs: 5000, priority: 70,
      },
    },
    models: [
      { provider: 'ollama', id: 'm1', context: 8192, tools: true, speed: 'fast', quality: 2, tags: ['code'] },
    ],
  };

  let inFlight = 0;
  let maxInFlight = 0;
  const fetchImpl = async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await sleep(30);
    inFlight--;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const router = createRouter({ db, env: {}, registry: singleReg, fetchImpl });
  const ids = [1, 2, 3].map((i) => submitTask(db, { kind: 'chat', title: `s${i}`, payload: { prompt: `${i}` } }));

  await runQueue({
    db,
    concurrency: 3,
    pollMs: 10,
    drain: true,
    handlers: {
      chat: async (task) => {
        const res = await router.chat({ messages: [{ role: 'user', content: task.payload.prompt }], taskId: task.id });
        return { text: res.content, provider: res.provider, model: res.model };
      },
    },
  });

  assert.equal(maxInFlight, 1);
  for (const id of ids) assert.equal(getTask(db, id).status, 'done');
  db.close();
});

test('per-project context store persists across DB reopens', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-ctx-'));
  const dbFile = path.join(dir, 'pool.db');

  const db1 = openDb(dbFile);
  const proj = ensureProject(db1, {
    name: 'demo-app',
    repoPath: path.join(dir, 'repo'),
    summary: 'Internal CLI tool',
    testCommand: 'npm test',
  });
  setKeyFile(db1, proj.id, 'src/index.mjs', 'Entrypoint');
  addDecision(db1, proj.id, 'Use ESM + node:sqlite', 'Aviv');
  addHistory(db1, proj.id, { taskId: 'task_1', kind: 'dev', content: 'Added validation', provider: 'groq', model: 'qwen' });
  db1.close();

  const db2 = openDb(dbFile);
  const bundle = loadContextBundle(db2, proj.id);
  const formatted = formatContextPrompt(bundle);
  assert.match(formatted, /demo-app/);
  assert.match(formatted, /src\/index\.mjs/);
  assert.match(formatted, /Use ESM \+ node:sqlite/);
  assert.match(formatted, /Added validation/);
  db2.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
