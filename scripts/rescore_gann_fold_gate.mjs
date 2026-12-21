// Offline re-score of the stored 1d / 4h / 1w Gann proof results with the corrected
// fold-consistency gate (fold-gate-1.1.0, pre-registered 2026-12-21).
//
// Read-only on the stored report JSON files. Does NOT re-run any proof, does NOT touch
// the DB. Samples, lift, p-values and BH q-values are copied from the stored results because
// rules, controls and seeds do not change. Only the fold-consistency gate is recomputed:
//   baseline = max(shiftedMean, randomAnchorsMean)   (stricter pooled control mean)
//   positive fold = tested fold (foldHitRates[i] != null) with hitRate > baseline
//   positiveFoldShare = positive folds / tested folds; gate >= 0.6
//
// Run: node --no-warnings scripts/rescore_gann_fold_gate.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import { foldConsistency, PROOF_DEFAULTS } from '../src/gann_proof_engine.js';

const TAG = '2026-12-21';
const TFS = ['1d', '4h', '1w'];
const PREREG = `reports/gann-fold-gate-preregistration-${TAG}.json`;
const OUT_JSON = `reports/gann-fold-gate-rescore-${TAG}.json`;
const OUT_MD = `reports/gann-fold-gate-rescore-${TAG}.md`;

const sha256 = (path) => crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex');
const prereg = JSON.parse(fs.readFileSync(PREREG, 'utf8'));
const MIN_SAMPLES = PROOF_DEFAULTS.minSamples;
const MIN_LIFT = PROOF_DEFAULTS.minLift;
const ALPHA = PROOF_DEFAULTS.alpha;
const MIN_FOLD_SHARE = PROOF_DEFAULTS.minPositiveFoldShare;

function rescoreTest(t) {
  const folds = (t.foldHitRates || []).map((r) => (r == null ? { samples: 0, hitRate: 0 } : { samples: 1, hitRate: r }));
  const baseline = Math.max(t.shiftedMean ?? 0, t.randomAnchorsMean ?? 0);
  const foldGate = foldConsistency(folds, baseline);
  const newShare = +foldGate.positiveFoldShare.toFixed(3);
  const failures = [];
  if (t.samples < MIN_SAMPLES) failures.push(`too few samples: ${t.samples} < ${MIN_SAMPLES}`);
  if (t.samples === 0) failures.push('no predictions resolved in the test folds');
  if (t.liftVsShifted < MIN_LIFT) failures.push(`lift vs shifted dates ${t.liftVsShifted.toFixed(2)} < ${MIN_LIFT}`);
  if (t.liftVsAnchors < MIN_LIFT) failures.push(`lift vs random anchors ${t.liftVsAnchors.toFixed(2)} < ${MIN_LIFT}`);
  if (t.pValue > ALPHA) failures.push(`worst control p-value ${t.pValue.toFixed(4)} > ${ALPHA}`);
  if (newShare < MIN_FOLD_SHARE) failures.push(`positive fold share ${newShare.toFixed(2)} < ${MIN_FOLD_SHARE}`);
  const enginePassNew = failures.length === 0;
  const foldGatePass = newShare >= MIN_FOLD_SHARE;
  return {
    asset: t.asset, ruleId: t.ruleId, family: t.family,
    samples: t.samples, hitRate: t.hitRate,
    shiftedMean: t.shiftedMean, randomAnchorsMean: t.randomAnchorsMean, foldBaseline: +baseline.toFixed(4),
    liftVsShifted: t.liftVsShifted, liftVsAnchors: t.liftVsAnchors,
    pValue: t.pValue, qValue: t.qValue, fdrReject: t.fdrReject,
    foldHitRates: t.foldHitRates,
    foldAboveBaseline: foldGate.foldAboveBaseline,
    oldPositiveFoldShare: t.positiveFoldShare,
    newPositiveFoldShare: newShare,
    newPositiveFolds: foldGate.positiveFolds, testedFolds: foldGate.testedFolds,
    oldEnginePass: t.enginePass, foldGatePass,
    newEnginePass: enginePassNew,
    newPass: enginePassNew && t.fdrReject === true,
    failures: failures,
  };
}

const result = {
  programme: 'Gann research programme - offline fold-gate re-score',
  gateVersion: prereg.gateVersion,
  scoredAt: new Date().toISOString(),
  preregistrationFile: PREREG,
  rule: prereg.correctedRule,
  limits: prereg.knownLimits,
  timeframes: {},
};

const md = [];
md.push('# Gann fold-gate re-score — offline, stored 391 tests');
md.push('');
md.push(`Gate: ${prereg.gateVersion}. Pre-registered in \`${PREREG}\`. Rule: a tested fold is positive when its hit rate is strictly above max(shifted mean, random-anchor mean); the gate stays share >= 0.6. Only this gate changes; samples, lift, p and q are copied from the stored results.`);
md.push('');

for (const tf of TFS) {
  const file = `reports/gann-proof-${tf}-${TAG}.json`;
  const hash = sha256(file);
  const expected = prereg.scoredFiles[tf]?.sha256;
  if (expected && hash !== expected) throw new Error(`${file} hash changed: ${hash} != ${expected}`);
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = report.tests.filter((t) => !t.error).map(rescoreTest);
  const errors = report.tests.filter((t) => t.error).length;
  const oldPassAfterFDR = rows.filter((r) => r.oldEnginePass === true && r.fdrReject === true).length;
  const foldGatePass = rows.filter((r) => r.foldGatePass).length;
  const newEnginePass = rows.filter((r) => r.newEnginePass).length;
  const newPassAfterFDR = rows.filter((r) => r.newPass).length;
  const stillFailLift = rows.filter((r) => r.liftVsShifted < MIN_LIFT || r.liftVsAnchors < MIN_LIFT).length;
  const stillFailP = rows.filter((r) => r.pValue > ALPHA).length;
  const stillFailLiftOrP = rows.filter((r) => r.liftVsShifted < MIN_LIFT || r.liftVsAnchors < MIN_LIFT || r.pValue > ALPHA).length;
  const enginePassButNoFDR = rows.filter((r) => r.newEnginePass && !r.newPass).map((r) => `${r.asset} ${r.ruleId}`);

  const tfOut = {
    file, sha256: hash, validTests: rows.length, errors,
    oldCounts: {
      enginePassWithOldFoldGate: rows.filter((r) => r.oldEnginePass).length,
      passAfterFDR: oldPassAfterFDR,
      foldGateFailures: rows.filter((r) => r.oldPositiveFoldShare < MIN_FOLD_SHARE).length,
    },
    newCounts: {
      foldGatePass, stillFailFoldGate: rows.length - foldGatePass,
      enginePassWithCorrectedFoldGate: newEnginePass,
      stillFailLift: stillFailLift, stillFailP: stillFailP, stillFailLiftOrP,
      passAfterFDR: newPassAfterFDR,
      candidatesEnginePassButFDRFail: enginePassButNoFDR,
    },
    tests: rows,
  };
  result.timeframes[tf] = tfOut;

  console.log(`\n=== ${tf} (${rows.length} valid, ${errors} errors) ===`);
  console.log(`old: fold-gate failures ${tfOut.oldCounts.foldGateFailures}/${rows.length}, engine pass ${tfOut.oldCounts.enginePassWithOldFoldGate}, pass after FDR ${oldPassAfterFDR}`);
  console.log(`new: fold-gate pass ${foldGatePass}/${rows.length}, engine pass ${newEnginePass}, still fail lift ${stillFailLift}, still fail p ${stillFailP}, fail lift or p ${stillFailLiftOrP}, pass after FDR ${newPassAfterFDR}`);
  if (enginePassButNoFDR.length) console.log(`engine pass but FDR q > 0.05: ${enginePassButNoFDR.join('; ')}`);
  for (const r of rows.filter((x) => x.newEnginePass || x.newPass)) {
    console.log(`  CANDIDATE ${r.asset} ${r.ruleId}: n=${r.samples} hit=${r.hitRate} liftShift=${r.liftVsShifted} liftAnchor=${r.liftVsAnchors} p=${r.pValue} q=${r.qValue} newFoldShare=${r.newPositiveFoldShare} (baseline ${r.foldBaseline})`);
  }

  md.push(`## ${tf}`);
  md.push('');
  md.push(`File: \`${file}\` (sha256 \`${hash.slice(0, 16)}…\`, unchanged from pre-registration). Valid tests: ${rows.length}, errors: ${errors}.`);
  md.push('');
  md.push(`- Old gate (>0.5): fold-gate failures ${tfOut.oldCounts.foldGateFailures}/${rows.length}; engine pass ${tfOut.oldCounts.enginePassWithOldFoldGate}; pass after FDR ${oldPassAfterFDR}.`);
  md.push(`- Corrected gate: fold-gate pass ${foldGatePass}/${rows.length}; engine pass with corrected gate **${newEnginePass}**; still fail lift ${stillFailLift}; still fail worst p ${stillFailP}; fail lift or p ${stillFailLiftOrP}; pass after FDR **${newPassAfterFDR}**.`);
  md.push(`- Engine pass but BH FDR q > 0.05: ${enginePassButNoFDR.length ? enginePassButNoFDR.join('; ') : 'none'}.`);
  md.push('');
  const notable = rows.filter((r) => r.newEnginePass || r.foldGatePass && r.pValue <= 0.02)
    .sort((a, b) => a.pValue - b.pValue).slice(0, 12);
  if (notable.length) {
    md.push('| Asset | Rule | n | Hit | Fold share old → new | Baseline | Lift shift | Lift anchor | p | q | Engine pass new | FDR pass |');
    md.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of notable) {
      md.push(`| ${r.asset} | ${r.ruleId} | ${r.samples} | ${r.hitRate} | ${r.oldPositiveFoldShare} → ${r.newPositiveFoldShare} | ${r.foldBaseline} | ${r.liftVsShifted} | ${r.liftVsAnchors} | ${r.pValue} | ${r.qValue} | ${r.newEnginePass} | ${r.newPass} |`);
    }
    md.push('');
  }
}

const totalTests = TFS.reduce((n, tf) => n + result.timeframes[tf].validTests, 0);
const totalOldFoldFail = TFS.reduce((n, tf) => n + result.timeframes[tf].oldCounts.foldGateFailures, 0);
const totalNewFoldPass = TFS.reduce((n, tf) => n + result.timeframes[tf].newCounts.foldGatePass, 0);
const totalNewEnginePass = TFS.reduce((n, tf) => n + result.timeframes[tf].newCounts.enginePassWithCorrectedFoldGate, 0);
const totalNewPass = TFS.reduce((n, tf) => n + result.timeframes[tf].newCounts.passAfterFDR, 0);
result.totals = {
  tests: totalTests,
  oldFoldGateFailures: totalOldFoldFail,
  newFoldGatePass: totalNewFoldPass,
  newEnginePass: totalNewEnginePass,
  newPassAfterFDR: totalNewPass,
};
console.log(`\nTOTAL: ${totalTests} tests; old fold-gate failures ${totalOldFoldFail}; new fold-gate pass ${totalNewFoldPass}; engine pass with corrected gate ${totalNewEnginePass}; pass after FDR ${totalNewPass}`);

md.push('## Totals (1d + 4h + 1w)');
md.push('');
md.push(`- Tests: ${totalTests}. Old fold-gate failures: ${totalOldFoldFail}/${totalTests}. Corrected fold-gate pass: ${totalNewFoldPass}/${totalTests}. Engine pass with corrected gate: ${totalNewEnginePass}. Pass after BH FDR: ${totalNewPass}.`);
md.push(`- Conclusion: ${totalNewPass === 0 ? '0-pass and demotion conclusion stands. No Gann rule passed historical proof on 1d, 4h or 1w.' : `${totalNewPass} test(s) pass after FDR; report as candidate(s), not promoted bots.`}`);
md.push('- Limits: the stored results have no per-fold control hit rates, so every fold is compared to the pooled, stricter control mean of its test. A full re-run must store per-fold control means. No DB change, no bot, no desk, no promotion.');
md.push('');

fs.writeFileSync(OUT_JSON, JSON.stringify(result, null, 2));
fs.writeFileSync(OUT_MD, md.join('\n'));
console.log(`Wrote ${OUT_JSON} and ${OUT_MD}`);
