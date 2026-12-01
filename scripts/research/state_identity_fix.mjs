// Repairs desk identity (id / name / symbol / timeframe) in a state file.
//
// Usage:
//   node scripts/research/state_identity_fix.mjs                       # data/state.json
//   node scripts/research/state_identity_fix.mjs --state data/db.json  # cloud mirror
//   node scripts/research/state_identity_fix.mjs --dry                 # report only
//
// Writes a timestamped backup next to the file before touching it, keeps every
// desk's history (tagged with the asset it was measured on), and never deletes a
// desk: mismatched desks are restored to the asset/timeframe their identity
// promises, legacy ids are renamed to the timeframe they actually trade, and all
// references (positions, trades, Nostro bots, clone ids) are remapped.

import fs from 'node:fs';
import path from 'node:path';
import { migrateDeskIdentities, auditDeskIdentities } from '../../src/identity.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
    return acc;
  }, [])
);

const file = String(args.state || 'data/state.json');
const root = JSON.parse(fs.readFileSync(file, 'utf8'));
const state = root.state || root;
const wrapsState = !!root.state;

console.log(`\n=== Desk identity migration · ${file} ===\n`);
const before = auditDeskIdentities(state);
console.log(`problems before: ${before.length}`);
for (const p of before.slice(0, 40)) console.log(`  ${p.id}: ${p.issue} — expected ${p.expected}, got ${p.actual}`);

const report = migrateDeskIdentities(state);

console.log(`\nchanges: ${report.length}`);
for (const r of report) console.log(`  ${r.type}: ${r.from} → ${r.to}${r.id ? ` (${r.id})` : ''}`);

const after = auditDeskIdentities(state);
console.log(`\nproblems after: ${after.length}`);
for (const p of after.slice(0, 20)) console.log(`  ${p.id}: ${p.issue} — expected ${p.expected}, got ${p.actual}`);

console.log('\nresulting desks:');
for (const d of state.desks || []) {
  console.log(`  ${String(d.id).padEnd(46)} ${String(d.symbol).padEnd(8)} ${d.tf.padEnd(3)} ${String(d.status).padEnd(10)} hist=${(d.history || []).length} params=${d.params ? Object.keys(d.params).length : 0} metrics=${d.metrics?.trades ?? '-'}  ${d.label}`);
}

if (!args.dry) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(path.dirname(file), 'backups', `${path.basename(file, '.json')}.pre-identity-${stamp}.json`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(file, backup);
  fs.writeFileSync(file, JSON.stringify(wrapsState ? { ...root, state } : state, null, 2));
  console.log(`\nwrote ${file}\nbackup ${backup}`);
} else {
  console.log('\n(dry run — nothing written)');
}
