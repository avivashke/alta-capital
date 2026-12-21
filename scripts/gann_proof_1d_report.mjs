// Builds the markdown report for the first 1d historical Gann proof from its JSON.
// Run: node --no-warnings scripts/gann_proof_1d_report.mjs
import fs from 'node:fs';

const TAG = '2026-12-21';
const TF = ['1d', '4h', '1w'].includes(process.argv[2]) ? process.argv[2] : '1d';
const report = JSON.parse(fs.readFileSync(`reports/gann-proof-${TF}-${TAG}.json`, 'utf8'));
const lines = [];
const c = report.counts;
lines.push(`# Gann historical proof — ${TF} (${TAG})`);
lines.push('');
lines.push(`Status: completed. Engine ${report.engineVersion}. Runtime ${(report.runtimeMs / 1000).toFixed(1)}s. Read-only DB run. No bot, desk or promotion.`);
lines.push('');
lines.push('## Protocol (pre-registered before results)');
lines.push('');
lines.push(`- Pre-registration: \`${report.preregistrationFile}\` (SHA-256 claim hash per rule and asset).`);
lines.push(`- Data: \`data/alta.db\` \`candles_cache\`, tf=1d, assets: ${report.protocol.assets.join(', ')}.`);
lines.push(`- Pivots: lookback ${report.protocol.pivotOpts.lookback}, confirmation ${report.protocol.pivotOpts.confirmBars} bars.`);
lines.push(`- Walk-forward: ${report.protocol.folds} anchored folds, test tail from minTrainShare ${report.protocol.minTrainShare}.`);
lines.push(`- Controls: shifted target dates (outside rule tolerance) and random anchor pivots (same count), ${report.protocol.controls.trials} trials each, seed ${report.protocol.controls.seed}.`);
lines.push(`- Pass: ${report.protocol.pass}`);
lines.push(`- Costs: ${report.protocol.costsBpsRoundTrip} bps round trip on fade-trade returns of price rules. Information only, not part of the pass rule.`);
lines.push('');
lines.push('## Headline');
lines.push('');
lines.push(`- Claims: ${c.claims}. Tests run: ${c.testsRun}. Valid: ${c.validTests}. Errors: ${c.errors}.`);
lines.push(`- Engine pass (before FDR): ${c.enginePass}. Pass after BH FDR q <= 0.05: ${c.passedAfterFDR}. Failed / null: ${c.failedAfterFDR}.`);
lines.push('');
lines.push('## Per-rule summary (across assets)');
lines.push('');
lines.push('| Rule | Family | Pass / tests | Pooled hit | Avg lift vs shifted | Avg lift vs anchors | Min p | Min q | Avg net % (cost) |');
lines.push('|---|---|---|---|---|---|---|---|---|');
for (const r of report.ruleSummary) {
  lines.push(`| ${r.ruleId} | ${r.family} | ${r.passed}/${r.tests} | ${r.pooledHitRate} | ${r.avgLiftVsShifted} | ${r.avgLiftVsAnchors} | ${r.minP} | ${r.minQ} | ${r.avgNetPct ?? 'n/a'} |`);
}
lines.push('');
lines.push('## Tests that passed engine + BH FDR');
lines.push('');
if (report.passedTests.length === 0) {
  lines.push('None. Every test failed at least one pre-registered gate.');
} else {
  lines.push('| Asset | Rule | Samples | Hit rate | Lift vs shifted | Lift vs anchors | p | q | Positive fold share | Avg net % |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const t of report.passedTests) {
    lines.push(`| ${t.asset} | ${t.ruleId} | ${t.samples} | ${t.hitRate} | ${t.liftVsShifted} | ${t.liftVsAnchors} | ${t.pValue} | ${t.qValue} | ${t.positiveFoldShare} | ${t.costs?.avgNetPct ?? 'n/a'} |`);
  }
}
lines.push('');
lines.push('## All tests');
lines.push('');
lines.push('| Asset | Rule | Samples | Hit rate | Shifted mean | Anchor mean | Lift shift | Lift anchor | p | q | Pos. folds | Engine pass | Failure reasons (first) | Avg net % |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const t of report.tests) {
  if (t.error) {
    lines.push(`| ${t.asset} | ${t.ruleId} | error | | | | | | | | | | ${t.error} | |`);
    continue;
  }
  const why = (t.failures || []).slice(0, 2).join('; ').replace(/\|/g, '/');
  lines.push(`| ${t.asset} | ${t.ruleId} | ${t.samples} | ${t.hitRate} | ${t.shiftedMean} | ${t.randomAnchorsMean} | ${t.liftVsShifted} | ${t.liftVsAnchors} | ${t.pValue} | ${t.qValue} | ${t.positiveFoldShare} | ${t.enginePass} | ${why} | ${t.costs?.avgNetPct ?? 'n/a'} |`);
}
lines.push('');
lines.push('## Reading notes');
lines.push('');
lines.push('- A time-cycle hit means a confirmed high/low pivot of the same type exists within +/-2 bars of the projected date. The base rate on real data is low, so hit rates near 8% are not automatically bad; the test is the lift over shifted dates and random anchors.');
lines.push('- Cost is shown for information only. No rule passed, so no cost-adjusted edge is claimed.');
lines.push('- This run does not create bots or desks and does not promote anything. Any future bot needs OOS proof plus forward paper validation under the programme protocol.');
fs.writeFileSync(`reports/gann-proof-${TF}-${TAG}.md`, lines.join('\n') + '\n');
console.log(`Wrote reports/gann-proof-${TF}-${TAG}.md`);
