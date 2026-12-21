// Tests for scripts/audit_prereg_specs.mjs. Tampering happens only on temp copies (zero writes to repo files or data/alta.db).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { auditPreregSpecs } from './audit_prereg_specs.mjs';

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  PASS', name); } catch (err) { fail++; console.log('  FAIL', name, '-', err.message); }
};

const REPO = process.cwd();
const FILES = [
  'reports/strategy-tournament-strengthen-2026-12-21.json',
  'reports/gann-time-cycle-forward-prereg-dryrun-2026-12-21.json',
  'reports/gann-time-cycle-forward-prereg-amendment-2026-12-21.json',
  'reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json',
  'reports/gann-fold-gate-preregistration-2026-12-21.json',
  'reports/gann-proof-1d-preregistration-2026-12-21.json',
  'reports/gann-proof-4h-preregistration-2026-12-21.json',
  'reports/gann-proof-1w-preregistration-2026-12-21.json',
];
function tempRoot(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-prereg-audit-'));
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(REPO, f), path.join(dir, f));
  }
  if (mutate) mutate(dir);
  return dir;
}
const cleanup = (d) => fs.rmSync(d, { recursive: true, force: true });
const find = (rows, spec, check) => rows.find((r) => r.spec.includes(spec) && r.check.startsWith(check));

t('registered specs: zero ACTIVE mismatches; superseded 9ebb599 flagged MISMATCH (inactive)', () => {
  const { rows, activeMismatches } = auditPreregSpecs({ root: REPO });
  assert.equal(activeMismatches.length, 0, JSON.stringify(activeMismatches));
  const old = find(rows, '9ebb599', 'params');
  assert.equal(old.status, 'MISMATCH');
  assert.equal(old.active, false);
  assert.match(old.detail, /cycle.*mom.*emaFast.*emaSlow.*atrStop.*rr/);
  assert.equal(find(rows, 'amendment', 'params').status, 'MATCH');
  assert.ok(rows.length === 19, `rows=${rows.length}`);
});

t('detects a silently rewritten amendment param (rr 2.7 -> 3.0) as ACTIVE mismatch', () => {
  const d = tempRoot((dir) => {
    const p = path.join(dir, 'reports/gann-time-cycle-forward-prereg-amendment-2026-12-21.json');
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    j.spec.exitRules.rr = 3.0;
    fs.writeFileSync(p, JSON.stringify(j));
  });
  try {
    const { activeMismatches } = auditPreregSpecs({ root: d });
    assert.ok(activeMismatches.some((r) => r.check === 'params == 90486dd baseParams'));
    assert.ok(activeMismatches.some((r) => r.check === 'specHash integrity'));
  } finally { cleanup(d); }
});

t('detects tampered forward cycle_49_type spec (holdBars) vs code export and registered hash', () => {
  const d = tempRoot();
  try {
    const live = JSON.parse(JSON.stringify(JSON.parse(fs.readFileSync(path.join(REPO, FILES[3]), 'utf8')).spec));
    live.holdBars = 6;
    const { activeMismatches } = auditPreregSpecs({ root: d, liveForwardSpec: live });
    assert.ok(activeMismatches.some((r) => r.check.startsWith('code FORWARD_SPEC hash')));
  } finally { cleanup(d); }
});

t('detects missing hard-stop criterion in the forward spec', () => {
  const d = tempRoot((dir) => {
    const p = path.join(dir, FILES[3]);
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    delete j.spec.failure.hardStopNetPnlLe;
    fs.writeFileSync(p, JSON.stringify(j));
  });
  try {
    const { activeMismatches } = auditPreregSpecs({ root: d });
    assert.ok(activeMismatches.some((r) => r.check.startsWith('minClosedTrades + hard-stop') && r.spec.includes('cycle_49_type')));
  } finally { cleanup(d); }
});

t('detects a tampered proof claim spec (claimHash integrity)', () => {
  const d = tempRoot((dir) => {
    const p = path.join(dir, FILES[6]);
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    j.claims[0].spec.minLift = 1.0;
    fs.writeFileSync(p, JSON.stringify(j));
  });
  try {
    const { activeMismatches } = auditPreregSpecs({ root: d });
    assert.ok(activeMismatches.some((r) => r.spec.includes('gann-proof-4h') && r.check.startsWith('claimHash')));
  } finally { cleanup(d); }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
