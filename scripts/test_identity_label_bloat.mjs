// Tests for the desk label bloat fix (src/identity.js). No DB writes.
import assert from 'node:assert/strict';
import { labelForIdentity, migrateDeskIdentities } from '../src/identity.js';

let pass = 0;
let fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('  PASS', name); }
  catch (err) { fail++; console.log('  FAIL', name, '-', err.message); }
};

await t('labelForIdentity strips ALL repeated trailing identity suffixes', async () => {
  let label = '🔯 גאן · ג׳נקינס · שורש ±180° · ^RUT 4h';
  for (let i = 0; i < 500; i++) label = labelForIdentity(label, '^RUT', '4h');
  assert.ok(label.length < 80, `label length ${label.length}`);
  assert.equal(label, '🔯 גאן · ג׳נקינס · שורש ±180° · ^RUT 4h (^RUT 4h)');
  assert.equal((label.match(/\(\^RUT 4h\)/g) || []).length, 1);
});

await t('labelForIdentity collapses an existing bloated label', async () => {
  const bloated = '🔯 גאן · Sq9 · 360° · ^GSPC 4h' + ' (^GSPC 4h)'.repeat(10000);
  assert.ok(bloated.length > 100000);
  const fixed = labelForIdentity(bloated, '^GSPC', '4h');
  assert.equal(fixed, '🔯 גאן · Sq9 · 360° · ^GSPC 4h (^GSPC 4h)');
});

await t('migrateDeskIdentities is idempotent and keeps the label bounded', async () => {
  const state = {
    desks: [{
      id: 'gann_brain_gann_swing_sq9_^RUT_4h',
      symbol: '^RUT',
      tf: '4h',
      short: '^RUT',
      label: '🔯 גאן · ג׳נקינס · שורש ±180° · ^RUT 4h',
      status: 'research',
    }],
  };
  for (let i = 0; i < 200; i++) migrateDeskIdentities(state);
  const final = state.desks[0].label;
  assert.ok(final.length < 80, `label length ${final.length}`);
  assert.equal(final, '🔯 גאן · ג׳נקינס · שורש ±180° · ^RUT 4h (^RUT 4h)');
  assert.equal((final.match(/\(\^RUT 4h\)/g) || []).length, 1);
});

await t('labelForIdentity caps a very long non-suffix base', async () => {
  const long = 'x'.repeat(500) + ' (SPY 1d)';
  const out = labelForIdentity(long, 'SPY', '1d');
  assert.ok(out.length <= 160 + ' (SPY 1d)'.length + 1, `length ${out.length}`);
  assert.ok(out.endsWith('(SPY 1d)'));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
