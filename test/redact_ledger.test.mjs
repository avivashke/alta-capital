import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb, get } from '../src/db.mjs';
import { ensureKey, ensureSlot, makeSlotId, recordFailure, recordSuccess, slotStatus, syncSlotWindows } from '../src/ledger.mjs';
import { containsSecret, redact, scrubEnv } from '../src/redact.mjs';
import { MINUTE } from '../src/util.mjs';

test('redact masks known token patterns and env secrets while leaving normal text untouched', () => {
  const fakeEnv = {
    GROQ_API_KEY: 'gsk_fakeTestValue0000000000000000',
    MY_CUSTOM_SECRET: 'custom-secret-value-123456',
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  };

  const samples = [
    'gsk_fakeTestValue0000000000000000',
    'sk-or-v1-abcdefghijklmnopqrstuvwxyz123456',
    'AIzaFakeGoogleApiKey123456789012345678901',
    'ghp_FakeGitHubToken1234567890123456789012345',
    'nvapi-FakeNvidiaKey123456789012345678901234567',
    'Authorization: Bearer fake-bearer-token-abcdef123456',
    `error using ${fakeEnv.MY_CUSTOM_SECRET}`,
  ];

  for (const s of samples) {
    const out = redact(s, fakeEnv);
    assert.equal(containsSecret(out, fakeEnv), false, `secret leaked in: ${out}`);
    assert.match(out, /\[REDACTED/);
  }

  const clean = 'diff --git a/math.mjs b/math.mjs\n+export const add = (a, b) => a + b;\nStatus 200 OK in 42ms';
  assert.equal(redact(clean, fakeEnv), clean);
  assert.equal(containsSecret(clean, fakeEnv), false);

  const scrubbed = scrubEnv({ ...fakeEnv, PATH: 'C:\\Windows', AI_POOL_DB: 'x.db' });
  assert.equal(scrubbed.GROQ_API_KEY, undefined);
  assert.equal(scrubbed.MY_CUSTOM_SECRET, undefined);
  assert.equal(scrubbed.AI_POOL_DB, undefined);
  assert.equal(scrubbed.OLLAMA_BASE_URL, 'http://127.0.0.1:11434');
  assert.equal(scrubbed.PATH, 'C:\\Windows');
});

test('ledger expires cooldowns automatically and resets RPM/RPD windows on rollover', () => {
  const db = openDb(':memory:');
  const def = { id: 'openrouter', limits: { rpm: 2, rpd: 2 }, limitScope: 'key', keyless: false };
  const keyId = 'openrouter:OPENROUTER_API_KEY';
  const sid1 = makeSlotId('openrouter', keyId, 'openrouter/free');
  const sid2 = makeSlotId('openrouter', keyId, 'openrouter/alt');
  const t0 = Date.UTC(2026, 11, 21, 23, 58, 0); // 23:58:00 UTC

  ensureKey(db, { keyId, provider: 'openrouter', envVar: 'OPENROUTER_API_KEY' }, t0);
  ensureSlot(db, { slotId: sid1, provider: 'openrouter', keyId, model: 'openrouter/free' }, t0);
  ensureSlot(db, { slotId: sid2, provider: 'openrouter', keyId, model: 'openrouter/alt' }, t0);

  // 429 cooldown expires when now >= cooldown_until
  recordFailure(db, {
    slotId: sid1, keyId, provider: 'openrouter', model: 'openrouter/free',
    status: 429, error: 'rate limit', retryAfterMs: 30_000, limitScope: 'key',
  }, t0);
  assert.equal(slotStatus(db, get(db, 'SELECT * FROM slots WHERE slot_id=?', sid1), def, t0 + 10_000).status, 'cooling');
  assert.equal(slotStatus(db, get(db, 'SELECT * FROM slots WHERE slot_id=?', sid1), def, t0 + 30_001).status, 'ready');

  // Key-scoped RPD=2 across two models: 2 successes exhaust both slots
  recordSuccess(db, { slotId: sid1, keyId, provider: 'openrouter', model: 'openrouter/free' }, t0 + 31_000);
  recordSuccess(db, { slotId: sid2, keyId, provider: 'openrouter', model: 'openrouter/alt' }, t0 + 32_000);
  assert.equal(slotStatus(db, get(db, 'SELECT * FROM slots WHERE slot_id=?', sid1), def, t0 + 33_000).status, 'exhausted');
  assert.equal(slotStatus(db, get(db, 'SELECT * FROM slots WHERE slot_id=?', sid2), def, t0 + 33_000).status, 'exhausted');

  // Rolling past UTC midnight resets day_count and makes slots ready again
  const nextDay = t0 + 3 * MINUTE; // 00:01 UTC next day
  syncSlotWindows(db, nextDay);
  assert.equal(slotStatus(db, get(db, 'SELECT * FROM slots WHERE slot_id=?', sid1), def, nextDay).status, 'ready');
  db.close();
});
