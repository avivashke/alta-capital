// Headless profit-proof sweep: proves every desk in a state file with the SAME
// measurement path the app uses (src/measure.js), then writes the evidence back.
//
// Usage:
//   node scripts/research/proof_sweep.mjs                     # data/state.json
//   node scripts/research/proof_sweep.mjs --state data/db.json
//   node scripts/research/proof_sweep.mjs --only desk_1d --dry

import fs from 'node:fs';
import path from 'node:path';
import {
  measureDesk,
  commitDeskMeasurement,
  deskProofRow,
  proofSummary,
  paramsHash,
  hasParams,
} from '../../src/measure.js';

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
const settings = state.settings || {};

const desks = (state.desks || []).filter((d) => !args.only || d.id === args.only);
const rows = [];
const skipped = [];

for (const desk of desks) {
  if (!hasParams(desk)) {
    skipped.push({ id: desk.id, reason: 'no-params (the app opens/optimizes it first)' });
    continue;
  }
  const res = await measureDesk(desk, { settings, force: true });
  if (!res.ok) {
    skipped.push({ id: desk.id, reason: res.reason });
    continue;
  }
  commitDeskMeasurement(desk, res.measurement);
  rows.push(deskProofRow(desk));
}

const summary = proofSummary(state.desks || [], settings);

const line = (r) => [
  String(r.id).padEnd(44),
  `${r.symbol} ${r.tf}`.padEnd(11),
  `${String(r.bars).padStart(5)} bars`,
  `${String(r.years).padStart(4)}y`,
  String(r.provider || '—').padEnd(14),
  `trades ${String(r.trades).padStart(3)}`,
  `PF ${r.profitFactor ?? '—'}`.padEnd(9),
  `folds ${r.positiveFolds}/${r.foldsRun}`.padEnd(12),
  r.mcProb == null ? 'MC —' : `MC ${Math.round(r.mcProb * 100)}%`,
  r.pass ? 'PASS' : `VETO (${(r.reasons || [])[0] || '-'})`,
].join(' · ');

console.log(`\n=== Proof sweep · ${file} ===\n`);
for (const r of rows) {
  if (r.current) console.log(`${line(r)} · ${r.pass ? 'current' : ''}`.trim());
}
for (const s of skipped) console.log(`${String(s.id).padEnd(44)} · skipped: ${s.reason}`);

console.log('\n--- portfolio proof ---');
console.log(`proven ${summary.proven}/${summary.total} · vetoed ${summary.vetoed} · unmeasured ${summary.unmeasured}`);
console.log(`capital behind a proven edge ${summary.provenCapital} of ${summary.capital} (${Math.round(summary.provenWeight * 100)}%)`);
console.log(`weighted CAGR of proven bots ${summary.portfolioCagr == null ? '—' : summary.portfolioCagr + '%/year'}`);
console.log(`trades behind the proof ${summary.provenTrades}`);

// 1:1 check: every stored number must belong to the desk's current parameters and
// come from the deep proof it claims to carry.
const drift = (state.desks || []).filter((d) => d.metrics && (
  !d.metricsStamp?.paramsHash
  || d.metricsStamp.paramsHash !== paramsHash(d.strategyId, d.params)
  || d.metrics.trades !== d.deepProof?.full?.trades
  || d.dataWindow?.to !== d.metricsStamp?.to
));
console.log(`drift: ${drift.length === 0 ? 'none — every stored row matches its own deepProof and parameters' : drift.map((d) => d.id).join(', ')}`);

// Determinism: one desk is proven twice; the trade count must be identical, which
// is what makes "the same measurement reproduces the stored numbers" a fact.
const sample = rows.find((r) => r.pass) || rows[0];
if (sample) {
  const desk = state.desks.find((d) => d.id === sample.id);
  const again = await measureDesk(desk, { settings, force: true });
  const stable = again.ok && again.measurement.metrics.trades === desk.metrics.trades
    && again.measurement.deepProof.pass === desk.deepProof.pass;
  console.log(`determinism: ${sample.id} re-proved → ${again.ok ? again.measurement.metrics.trades : 'error'} trades · ${stable ? 'identical' : 'DRIFT'}`);
  if (!stable) process.exitCode = 1;
}

if (args.dry) {
  console.log('\n(dry run — nothing written)');
} else {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(path.dirname(file), 'backups', `${path.basename(file, '.json')}.pre-proofsweep-${stamp}.json`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(file, backup);
  state.proofSweep = {
    ...(state.proofSweep || {}),
    at: Date.now(),
    proved: summary.proven,
    total: summary.total,
    remaining: skipped.filter((s) => s.reason === 'no-params').length,
    source: 'proof_sweep.mjs',
  };
  fs.writeFileSync(file, JSON.stringify(wrapsState ? { ...root, state } : state, null, 2));
  console.log(`\nwrote ${file}\nbackup ${backup}`);
}
