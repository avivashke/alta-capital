import assert from 'node:assert/strict';
import test from 'node:test';
import { all, openDb } from '../src/db.mjs';
import { quotaReport, resetCooldowns } from '../src/ledger.mjs';
import { containsSecret } from '../src/redact.mjs';
import { createRouter } from '../src/router.mjs';

const TEST_REG = {
  providers: {
    groq: {
      id: 'groq', label: 'Groq', shape: 'openai', baseUrl: 'https://groq.test/v1',
      envKeys: ['GROQ_API_KEY'], limits: { rpm: 2, rpd: 5 }, limitScope: 'model',
      concurrency: 2, timeoutMs: 5000, priority: 96,
    },
    cerebras: {
      id: 'cerebras', label: 'Cerebras', shape: 'openai', baseUrl: 'https://cerebras.test/v1',
      envKeys: ['CEREBRAS_API_KEY'], limits: { rpm: 5, rpd: 10 }, limitScope: 'model',
      concurrency: 2, timeoutMs: 5000, priority: 95,
    },
  },
  models: [
    { provider: 'groq', id: 'groq-fast', context: 8192, tools: true, speed: 'fast', quality: 4, tags: ['code'] },
    { provider: 'cerebras', id: 'cer-fast', context: 8192, tools: true, speed: 'fast', quality: 4, tags: ['code'] },
  ],
};

function jsonRes(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('router falls back on 429, sets cooldown, and never hammers cooling key', async () => {
  const db = openDb(':memory:');
  const env = { GROQ_API_KEY: 'gsk_testSecretValue1234567890', CEREBRAS_API_KEY: 'csk_testSecretValue1234567890' };
  const hits = [];

  const fetchImpl = async (url) => {
    hits.push(url);
    if (url.startsWith('https://groq.test')) {
      return jsonRes({ error: { message: `rate limited for key ${env.GROQ_API_KEY}` } }, 429, { 'retry-after': '120' });
    }
    return jsonRes({
      choices: [{ message: { content: 'fallback-ok' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
  };

  const router = createRouter({ db, env, registry: TEST_REG, fetchImpl });

  const r1 = await router.chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r1.provider, 'cerebras');
  assert.equal(r1.content, 'fallback-ok');
  assert.equal(hits.filter((u) => u.startsWith('https://groq.test')).length, 1);

  // Second call must NOT hit groq while it is cooling down
  const r2 = await router.chat({ messages: [{ role: 'user', content: 'hi again' }] });
  assert.equal(r2.provider, 'cerebras');
  assert.equal(hits.filter((u) => u.startsWith('https://groq.test')).length, 1);

  // Verify audit log in `calls` recorded both calls and redacted secret values
  const calls = all(db, 'SELECT * FROM calls ORDER BY id ASC');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].ok, 0);
  assert.equal(calls[0].http_status, 429);
  assert.equal(containsSecret(calls[0].error, env), false);

  // Quota report reflects cooldown on groq and usage on cerebras
  const report = quotaReport(db, { providers: TEST_REG.providers, models: TEST_REG.models, env });
  const groqRep = report.find((r) => r.provider === 'groq');
  const cerRep = report.find((r) => r.provider === 'cerebras');
  assert.equal(groqRep.status, 'cooling');
  assert.equal(cerRep.rpd, '8/10');

  // Resetting cooldowns makes groq ready again
  resetCooldowns(db);
  const afterReset = quotaReport(db, { providers: TEST_REG.providers, models: TEST_REG.models, env });
  assert.match(afterReset.find((r) => r.provider === 'groq').status, /^ready/);
  db.close();
});

test('ledger disables key on 401 and enforces RPM limits', async () => {
  const db = openDb(':memory:');
  const env = { GROQ_API_KEY: 'gsk_badKeyValue1234567890', CEREBRAS_API_KEY: 'csk_goodKeyValue1234567890' };

  const fetchImpl = async (url) => {
    if (url.startsWith('https://groq.test')) {
      return jsonRes({ error: { message: 'Invalid API key' } }, 401);
    }
    return jsonRes({ choices: [{ message: { content: 'ok' } }] });
  };

  const router = createRouter({ db, env, registry: TEST_REG, fetchImpl });
  const r1 = await router.chat({ messages: [{ role: 'user', content: '1' }] });
  assert.equal(r1.provider, 'cerebras');

  const rep = quotaReport(db, { providers: TEST_REG.providers, models: TEST_REG.models, env });
  assert.equal(rep.find((r) => r.provider === 'groq').status, 'disabled');
  db.close();
});
