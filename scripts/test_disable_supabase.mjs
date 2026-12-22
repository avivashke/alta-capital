// Tests for the DISABLE_SUPABASE guard in src/db.js and the firm.yml workflow.
// Run: node --no-warnings scripts/test_disable_supabase.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getDbConfig } from '../src/db.js';

let pass = 0; let fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('PASS:', name); }
  catch (e) { fail++; console.error('FAIL:', name, '-', e.message); }
}

const SAVED = {};
for (const k of ['DISABLE_SUPABASE', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'CLOUD_API_URL', 'BASE_SERVER_URL']) {
  SAVED[k] = process.env[k];
}
function setEnv(vars) {
  for (const k of ['DISABLE_SUPABASE', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k];
  }
}
const emptyState = { settings: {} };
const fakeUrl = 'https://example.supabase.co';
const fakeKey = 'eyJtest-only-not-a-real-key';

t('DISABLE_SUPABASE=true blocks Supabase even when env keys are set', () => {
  setEnv({ DISABLE_SUPABASE: 'true', SUPABASE_URL: fakeUrl, SUPABASE_ANON_KEY: fakeKey, SUPABASE_SERVICE_ROLE_KEY: fakeKey });
  const cfg = getDbConfig(emptyState);
  assert.equal(cfg.supabaseDisabled, true);
  assert.equal(cfg.supabaseUrl, '');
  assert.equal(cfg.supabaseKey, '');
  assert.notEqual(cfg.mode, 'supabase');
});

t('DISABLE_SUPABASE unset defaults to blocked (safe default)', () => {
  setEnv({ SUPABASE_URL: fakeUrl, SUPABASE_ANON_KEY: fakeKey });
  const cfg = getDbConfig(emptyState);
  assert.equal(cfg.supabaseDisabled, true);
  assert.equal(cfg.supabaseUrl, '');
  assert.equal(cfg.supabaseKey, '');
  assert.notEqual(cfg.mode, 'supabase');
});

t('DISABLE_SUPABASE=false turns Supabase back on and reads env keys', () => {
  setEnv({ DISABLE_SUPABASE: 'false', SUPABASE_URL: fakeUrl, SUPABASE_ANON_KEY: fakeKey });
  const cfg = getDbConfig(emptyState);
  assert.equal(cfg.supabaseDisabled, false);
  assert.equal(cfg.supabaseUrl, fakeUrl);
  assert.equal(cfg.supabaseKey, fakeKey);
  assert.equal(cfg.mode, 'supabase');
});

t('State settings cannot re-enable Supabase while the guard is on', () => {
  setEnv({ DISABLE_SUPABASE: 'true', SUPABASE_URL: fakeUrl, SUPABASE_SERVICE_ROLE_KEY: fakeKey });
  const cfg = getDbConfig({ settings: { db: { supabaseUrl: fakeUrl, supabaseKey: fakeKey } } });
  assert.equal(cfg.supabaseUrl, '');
  assert.equal(cfg.supabaseKey, '');
});

t('Guard does not block other providers (worker/cloud API stays available)', () => {
  setEnv({ DISABLE_SUPABASE: 'true' });
  const cfg = getDbConfig({ settings: { db: { workerDbUrl: 'https://worker.example/db', cloudApiUrl: 'https://cloud.example' } } });
  assert.equal(cfg.supabaseUrl, '');
  assert.equal(cfg.workerDbUrl, 'https://worker.example/db');
  assert.match(cfg.cloudApiUrl, /^https:\/\/cloud\.example/);
});

t('firm.yml injects no Supabase env and sets DISABLE_SUPABASE true', () => {
  const yml = readFileSync(new URL('../.github/workflows/firm.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(yml, /SUPABASE_URL:/, 'no SUPABASE_URL env line');
  assert.doesNotMatch(yml, /SUPABASE_ANON_KEY:/, 'no SUPABASE_ANON_KEY env line');
  assert.doesNotMatch(yml, /SUPABASE_SERVICE_ROLE_KEY:/, 'no SUPABASE_SERVICE_ROLE_KEY env line');
  assert.match(yml, /DISABLE_SUPABASE:\s*['"]?true['"]?/, 'runner sets DISABLE_SUPABASE true');
});

for (const [k, v] of Object.entries(SAVED)) {
  if (v == null) delete process.env[k]; else process.env[k] = v;
}

console.log(`\nDISABLE_SUPABASE checks: ${pass} passed, ${fail} failed.`);
if (fail) process.exit(1);
