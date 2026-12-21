// Read-only audit of registered pre-registration specs (paper only, zero DB access).
// Checks: spec params vs research baseParams, hash integrity, sample/hard-stop criteria presence.
// Usage: node scripts/audit_prereg_specs.mjs   (exit 1 if any ACTIVE spec mismatches)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { canonicalSpecHash } from '../src/forward_prereg.js';
import { FORWARD_SPEC } from '../src/gann_forward_ledger.js';
import { stableStringify } from '../src/gann_proof_engine.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const readJson = (root, rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

export function auditPreregSpecs({ root = process.cwd(), liveForwardSpec = FORWARD_SPEC } = {}) {
  const rows = [];
  const add = (spec, check, ok, detail, active = true) => rows.push({ spec, check, status: ok ? 'MATCH' : 'MISMATCH', detail, active });

  // 1) gann_time_cycle forward specs vs 90486dd baseParams (strategy-tournament-strengthen report)
  const strengthen = readJson(root, 'reports/strategy-tournament-strengthen-2026-12-21.json');
  const gtc = Object.values(strengthen.strengthen || {}).find((r) => r?.strategyId === 'gann_time_cycle');
  const base = gtc?.baseParams || {};
  const dry = readJson(root, 'reports/gann-time-cycle-forward-prereg-dryrun-2026-12-21.json').spec;
  const amend = readJson(root, 'reports/gann-time-cycle-forward-prereg-amendment-2026-12-21.json');

  const paramsOf = (s) => ({
    cycle: s.entryRules?.cycle, mom: s.entryRules?.mom, emaFast: s.entryRules?.emaFast, emaSlow: s.entryRules?.emaSlow,
    atrStop: s.exitRules?.atrStop, rr: s.exitRules?.rr,
  });
  const diff = (s) => Object.keys(base).filter((k) => paramsOf(s)[k] !== base[k]);
  const dd = diff(dry);
  add('gann_time_cycle 9ebb599 (superseded)', 'params == 90486dd baseParams', dd.length === 0, dd.length ? `differs: ${dd.join(',')}` : 'exact', false);
  const da = diff(amend.spec);
  add('gann_time_cycle amendment', 'params == 90486dd baseParams', da.length === 0 && Object.keys(base).length === 6, da.length ? `differs: ${da.join(',')}` : 'exact (6/6)');
  add('gann_time_cycle amendment', 'specHash integrity', canonicalSpecHash(amend.spec) === amend.spec.specHash, 'canonical sha256');
  add('gann_time_cycle amendment', 'supersedes registered 9ebb599 hash', amend.supersedesSpecHash === dry.specHash, 'explicit supersession, old spec untouched');
  const rp = amend.spec.riskParams || {};
  add('gann_time_cycle amendment', 'minClosedTrades + hard-stop criteria', rp.minClosedTrades >= 30 && rp.hardStopMinClosed > 0 && Number.isFinite(rp.hardStopNetPnlPct), `min=${rp.minClosedTrades} hardStopN=${rp.hardStopMinClosed} pct=${rp.hardStopNetPnlPct}`);
  add('gann_time_cycle 9ebb599 (superseded)', 'minClosedTrades + hard-stop criteria', rp && dry.riskParams?.minClosedTrades >= 30, 'absent in original', false);

  // 2) cycle_49_type forward spec: code export == registered file, success/failure criteria
  const fwdDoc = readJson(root, 'reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json');
  add('cycle_49_type forward', 'code FORWARD_SPEC hash == registered specHash', sha(JSON.stringify(liveForwardSpec)) === fwdDoc.specHash, 'sha256(JSON.stringify(spec))');
  add('cycle_49_type forward', 'registered file self-hash', sha(JSON.stringify(fwdDoc.spec)) === fwdDoc.specHash, 'sha256');
  const fs_ = fwdDoc.spec;
  add('cycle_49_type forward', 'minClosedTrades + hard-stop criteria', fs_.minClosedTrades >= 30 && fs_.failure?.hardStopMinClosed > 0 && Number.isFinite(fs_.failure?.hardStopNetPnlLe), `min=${fs_.minClosedTrades} hardStop=${fs_.failure?.hardStopNetPnlLe}@${fs_.failure?.hardStopMinClosed}`);
  const p4 = readJson(root, 'reports/gann-proof-4h-preregistration-2026-12-21.json');
  const c49 = p4.claims.find((c) => c.asset === 'BTCUSDT' && c.ruleId === 'cycle_49_type');
  const same = c49 && c49.spec.params.days === fs_.params.days && c49.spec.params.typeMatch === fs_.params.typeMatch
    && JSON.stringify(c49.spec.pivotOpts) === JSON.stringify(fs_.pivotOpts) && c49.spec.costBps === fs_.roundTripCostBps
    && c49.spec.tf === fs_.tf && c49.spec.asset === fs_.asset;
  add('cycle_49_type forward', 'params == 4h proof claim (days,typeMatch,pivotOpts,costBps,tf,asset)', !!same, 'claim 37c78be7…');

  // 3) proof preregistrations: claimHash integrity + fold-gate scored-file consistency
  const fg = readJson(root, 'reports/gann-fold-gate-preregistration-2026-12-21.json');
  for (const tf of ['1d', '4h', '1w']) {
    const j = readJson(root, `reports/gann-proof-${tf}-preregistration-2026-12-21.json`);
    const ok = j.claims.filter((c) => sha(stableStringify(c.spec)) === c.claimHash).length;
    add(`gann-proof-${tf} prereg`, 'claimHash integrity (stableStringify)', ok === j.claims.length, `${ok}/${j.claims.length}`);
    add(`gann-proof-${tf} prereg`, 'fold-gate scored tests == claims', fg.scoredFiles[tf].tests === j.claims.length, `${fg.scoredFiles[tf].tests} vs ${j.claims.length}`);
    const minOk = j.claims.every((c) => c.spec.minSamples >= 30);
    add(`gann-proof-${tf} prereg`, 'sample criterion minSamples>=30 (research claim: no trades, N/A for minClosedTrades)', minOk, 'all claims');
  }
  return { rows, activeMismatches: rows.filter((r) => r.active && r.status === 'MISMATCH') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { rows, activeMismatches } = auditPreregSpecs();
  console.table(rows.map((r) => ({ spec: r.spec, check: r.check, status: r.status, active: r.active, detail: r.detail })));
  console.log(`rows=${rows.length} activeMismatches=${activeMismatches.length}`);
  process.exit(activeMismatches.length ? 1 : 0);
}
