import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb } from '../src/db.mjs';
import { quotaReport } from '../src/ledger.mjs';
import { configReport, discoverKeys, isDisabled, loadRegistry } from '../src/registry.mjs';
import { createRouter } from '../src/router.mjs';

test('AI_POOL_DISABLE_<PROVIDER> excludes provider from configReport, quotaReport, and router candidates', () => {
  const reg = loadRegistry();
  const env = {
    GROQ_API_KEY: 'gsk_fakeKey11111111111111111111',
    AI_POOL_DISABLE_GROQ: '1',
    AI_POOL_DISABLE_OLLAMA: 'true',
    ALTA_CLOUD_LLM_URL: 'https://example.invalid/api/llm',
    AI_POOL_DISABLE_ALTA_CLOUD: 'yes',
  };

  assert.equal(isDisabled(reg.providers.groq, env), true);
  assert.equal(isDisabled(reg.providers.ollama, env), true);
  assert.equal(isDisabled(reg.providers['alta-cloud'], env), true);

  const cfg = configReport(reg.providers, env);
  assert.equal(cfg.find((r) => r.provider === 'groq').configured, false);
  assert.equal(cfg.find((r) => r.provider === 'groq').disabled, true);
  assert.equal(cfg.find((r) => r.provider === 'ollama').configured, false);
  assert.equal(cfg.find((r) => r.provider === 'alta-cloud').configured, false);

  const db = openDb(':memory:');
  const router = createRouter({ db, env, registry: reg });
  const cands = router.candidates();
  assert.equal(cands.some((c) => c.def.id === 'groq'), false);
  assert.equal(cands.some((c) => c.def.id === 'ollama'), false);
  assert.equal(cands.some((c) => c.def.id === 'alta-cloud'), false);

  const rep = quotaReport(db, { providers: reg.providers, models: reg.models, env });
  assert.equal(rep.find((r) => r.provider === 'groq').status, 'disabled');
  assert.equal(rep.find((r) => r.provider === 'ollama').status, 'disabled');
  db.close();
});

test('numbered _2.._9 key suffixes create separate keys and independent router slots', () => {
  const reg = loadRegistry();
  const env = {
    GROQ_API_KEY: 'gsk_fakePrimaryKey000000000000001',
    GROQ_API_KEY_2: 'gsk_fakeSecondKey0000000000000002',
    GROQ_API_KEY_9: 'gsk_fakeNinthKey00000000000000009',
    GROQ_API_KEY_3: 'gsk_fakePrimaryKey000000000000001', // duplicate value ignored
    AI_POOL_DISABLE_OLLAMA: '1',
  };

  const keys = discoverKeys(reg.providers.groq, env);
  assert.deepEqual(
    keys.map((k) => k.keyId),
    ['groq:GROQ_API_KEY', 'groq:GROQ_API_KEY_2', 'groq:GROQ_API_KEY_9'],
  );

  const db = openDb(':memory:');
  const router = createRouter({ db, env, registry: reg });
  const cands = router.candidates({ provider: 'groq' });
  const groqModelsCount = reg.models.filter((m) => m.provider === 'groq').length;
  assert.equal(cands.length, 3 * groqModelsCount);
  assert.equal(new Set(cands.map((c) => c.slotId)).size, 3 * groqModelsCount);

  const rep = quotaReport(db, { providers: reg.providers, models: reg.models, env })
    .filter((r) => r.provider === 'groq');
  assert.deepEqual(rep.map((r) => r.key), ['GROQ_API_KEY', 'GROQ_API_KEY_2', 'GROQ_API_KEY_9']);
  db.close();
});
