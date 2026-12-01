// Headless full proof round — no browser tab, no click.
//
// It uses the exact engine the app uses (src/proof_sweep.js → src/measure.js):
// every bot is measured on its own asset/timeframe/parameters, every bot that does
// not prove gets a real search through the research library already in the system,
// winners are promoted to the paper book, and the same drift check the research
// panel shows is printed here.
//
// Usage:
//   node scripts/research/headless_round.mjs                 # full round, pushes to the DB
//   node scripts/research/headless_round.mjs --dry           # do not push
//   node scripts/research/headless_round.mjs --budget 900000 # search budget in ms

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installFileStorage } from '../../runner/localstorage.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
    return acc;
  }, [])
);

const dataDir = path.join(process.cwd(), 'data');
const budgetMs = Number(args.budget) || 10 * 60_000;

installFileStorage({
  cacheFile: path.join(os.tmpdir(), `alta-headless-round-${process.pid}.json`),
  seedFile: path.join(dataDir, 'state.json'),
  key: 'alta-capital-firm-v1',
});

const { store } = await import('../../src/store.js');
const firm = await import('../../src/firm.js');
const { mergeFirmStates } = await import('../../src/state_merge.js');
const ps = await import('../../src/proof_sweep.js');
const { deskProofRow, proofSummary } = await import('../../src/measure.js');
const { handleDbRequest, readDbFile } = await import('../../netlify/functions/db.mjs');

store.load();
const pulled = await handleDbRequest('GET', { action: 'pull' });
if (pulled?.state && Array.isArray(pulled.state.desks) && pulled.state.desks.length) {
  const merged = mergeFirmStates(store.state, pulled.state);
  store.state = {
    ...store.state,
    ...merged,
    settings: { ...store.state.settings, ...(pulled.state.settings || {}) },
  };
  store.markReloaded?.();
}
store.ensureTeam?.();
firm.ensureDeskFields();
firm.rehydratePaperPortfolio();

// Baseline BEFORE the round, from the same state the panel will read afterwards.
const baseline = proofSummary(store.state.desks || [], store.state.settings || {});
const before = new Map((store.state.desks || []).map((d) => [d.id, {
  label: d.label, status: d.status, pass: !!d.deepProof?.pass,
  strategyId: d.strategyId, params: d.params, trades: d.metrics?.trades ?? null,
}]));

console.log(`\n=== HEADLESS PROOF ROUND · ${pulled?.state ? 'DB state' : 'local seed'} ===`);
console.log(`bots ${baseline.total} · proven before ${baseline.proven} · vetoed before ${baseline.vetoed} · capital behind proof $${baseline.provenCapital.toLocaleString('en-US')} · weighted CAGR ${baseline.portfolioCagr}%/y\n`);

const startedAt = Date.now();
const round = await ps.runFullProofRound({
  budgetMs,
  force: !!args.force,
  onProgress: ({ note }) => console.log(`[${Math.round((Date.now() - startedAt) / 1000)}s] ${note}`),
});

const summary = proofSummary(store.state.desks || [], store.state.settings || {});
const drift = ps.proofDriftCheck(store.state);
const rows = (store.state.desks || []).map((d) => ({ desk: d, row: deskProofRow(d) }));

console.log('\n=== RESULT ===');
console.log(`proven ${summary.proven}/${summary.total} (before ${baseline.proven}) · vetoed ${summary.vetoed} · unmeasured ${summary.unmeasured}`);
console.log(`capital behind proof $${summary.provenCapital.toLocaleString('en-US')} (before $${baseline.provenCapital.toLocaleString('en-US')}) · weighted CAGR ${summary.portfolioCagr}%/y (before ${baseline.portfolioCagr}%/y)`);
console.log(`trades behind the proof ${summary.provenTrades} · average history ${summary.provenYears}y`);
console.log(`drift: ${drift.ok ? `none — ${drift.checked} bots checked` : JSON.stringify(drift.issues)}`);
console.log(`measurements: ${(store.state.desks || []).length - (round.reused || 0)} re-measured · ${round.reused || 0} reused from a current measurement (${args.force ? 'forced full re-measure' : 'only what changed'})`);
console.log(`promoted: ${JSON.stringify(round.promoted || [])}`);
const pendingLeft = (store.state.desks || []).filter((d) => d.pendingProof);
console.log(`proof queue after the round: ${pendingLeft.length} waiting${pendingLeft.length ? ' · ' + pendingLeft.map((d) => d.id + '→' + d.pendingProof.strategyId).join(', ') : ' (none — every proven bot keeps its own proven parameters)'}`);

console.log('\n=== LIVE BOOK (capital behind a proven edge) ===');
for (const d of (store.state.desks || []).filter((x) => x.status === 'live')) {
  const m = d.metrics || {};
  console.log(`  ${d.id.padEnd(46).slice(0, 46)} weight ${(Math.round((d.weight || 0) * 1000) / 10 + '%').padEnd(7)} · ${m.trades} trades · PF ${m.profitFactor} · DD ${m.maxDrawdownPct}% · OOS ${d.oosMetrics?.returnPct ?? '—'}%`);
}
console.log('\n=== PROVEN BUT NOT IN THE LIVE BOOK — numeric reason ===');
for (const d of (store.state.desks || [])) {
  if (d.status === 'archived' || d.status === 'live') continue;
  if (!d.deepProof?.pass) continue;
  const n = d.liveDecision?.numbers || {};
  console.log(`  ${d.id.padEnd(46).slice(0, 46)} ${String(d.status).padEnd(10)} OOS ${n.oosReturn ?? '—'}% · ret ${n.returnPct ?? '—'}% · PF ${n.profitFactor ?? '—'} · DD ${n.maxDrawdownPct ?? '—'}% · ${n.trades ?? '—'} trades · folds ${n.folds ?? '—'} · MC ${n.mc ?? '—'}%`);
  console.log(`     → ${d.liveDecision?.reason || 'no decision recorded'}`);
}
console.log(`opened: ${JSON.stringify(round.opened || [])} · duration ${Math.round((round.durationMs || 0) / 1000)}s`);

console.log('\n=== EVERY BOT ===');
for (const { desk, row } of rows) {
  console.log([
    row.id.padEnd(46).slice(0, 46),
    `${row.symbol} ${row.tf}`.padEnd(11),
    String(row.status).padEnd(10),
    `${row.bars} bars/${row.years}y`.padEnd(18),
    `${row.trades} trades`.padEnd(12),
    `PF ${row.profitFactor ?? '-'}`.padEnd(9),
    `folds ${row.positiveFolds}/${row.foldsRun}`.padEnd(12),
    row.mcProb == null ? 'MC -' : `MC ${Math.round(row.mcProb * 100)}%`.padEnd(7),
    row.pass ? 'PASS' : `VETO: ${(row.reasons || [])[0] || '-'}`,
  ].join(' · '));
}

console.log('\n=== BOTS THAT WERE FAILING ===');
for (const { desk, row } of rows) {
  const was = before.get(desk.id);
  if (!was || was.pass) continue;
  const line = `${row.label} (${row.symbol} ${row.tf}) — ${was.strategyId} → ${row.pass ? `${desk.strategyId} ✓` : `${desk.strategyId} ✗`}`;
  console.log(`\n${line}`);
  if (row.pass) {
    const p = desk.deepProof;
    console.log(`  ✓ proven: ${row.bars} bars ${new Date(row.from).toISOString().slice(0, 10)}→${new Date(row.to).toISOString().slice(0, 10)} (${row.years}y) · ${row.trades} trades · PF ${row.profitFactor} · DD ${row.maxDrawdownPct}% · ${p.positiveFolds}/${p.foldsRun} folds · MC ${Math.round((p.monteCarlo?.probProfit || 0) * 100)}% · status ${desk.status}`);
    console.log(`  params ${JSON.stringify(desk.params)}`);
    console.log(`  stamp ${JSON.stringify(desk.metricsStamp && { paramsHash: desk.metricsStamp.paramsHash.slice(0, 46), bars: desk.metricsStamp.bars, trades: desk.metricsStamp.trades, proofPass: desk.metricsStamp.proofPass })}`);
  } else {
    console.log(`  ✗ still out: ${(row.reasons || [])[0] || '-'}`);
    const tried = desk.proofVerdict?.tried || desk.proofAlternatives?.tried || [];
    for (const t of tried) {
      console.log(`    ${String(t.strategyId).padEnd(22)} ${t.error ? 'error: ' + t.error : `${t.trades} trades · PF ${t.profitFactor} · ${t.positiveFolds}/${t.foldsRun} folds · MC ${Math.round((t.monteCarlo || 0) * 100)}% · ${(t.reasons || [])[0] || ''}`}`);
    }
    if (desk.proofVerdict?.conclusion) console.log(`    conclusion: ${desk.proofVerdict.conclusion}`);
  }
}

const report = {
  at: new Date().toISOString(),
  durationMs: round.durationMs,
  before: { proven: baseline.proven, total: baseline.total, capital: baseline.provenCapital, cagr: baseline.portfolioCagr },
  after: {
    proven: summary.proven,
    total: summary.total,
    capital: summary.provenCapital,
    cagr: summary.portfolioCagr,
    trades: summary.provenTrades,
    drift: drift.issues.length,
    live: (store.state.desks || []).filter((d) => d.status === 'live').length,
    pendingProofs: (store.state.desks || []).filter((d) => d.pendingProof).length,
    heldOut: (store.state.desks || [])
      .filter((d) => d.status !== 'archived' && d.status !== 'live' && d.deepProof?.pass)
      .map((d) => ({ id: d.id, status: d.status, reason: d.liveDecision?.reason || null, numbers: d.liveDecision?.numbers || null })),
    liveBook: (store.state.desks || [])
      .filter((d) => d.status === 'live')
      .map((d) => ({ id: d.id, weight: d.weight, trades: d.metrics?.trades ?? null, profitFactor: d.metrics?.profitFactor ?? null, maxDrawdownPct: d.metrics?.maxDrawdownPct ?? null, oosReturn: d.oosMetrics?.returnPct ?? null })),
  },
  drift,
  promoted: round.promoted,
  searched: (round.searched || []).map((s) => ({ id: s.id, pass: s.pass, strategyId: s.strategyId, tried: (s.tried || []).map((t) => ({ strategyId: t.strategyId, pass: t.pass, trades: t.trades, folds: `${t.positiveFolds}/${t.foldsRun}`, mc: t.monteCarlo, reasons: t.reasons })) })),
  rows: rows.map(({ row }) => row),
};
fs.mkdirSync(path.join(dataDir, 'research'), { recursive: true });
fs.writeFileSync(path.join(dataDir, 'research', 'proof-round.json'), JSON.stringify(report, null, 2));
console.log('\nreport → data/research/proof-round.json');

if (args.dry) {
  console.log('(dry run — DB not updated)');
} else {
  store.state.updatedAt = new Date().toISOString();
  store.state.remote = {
    updatedAt: store.state.updatedAt,
    source: 'headless-proof-round',
    cycles: store.state.stats?.cycles || 0,
    desks: store.state.desks.length,
  };
  store.save(true);
  const push = await handleDbRequest('POST', { action: 'push_state', state: store.state });
  // The DB is what the research panel reads, so the numbers that matter are the
  // ones in the file AFTER the merge — not the ones held in this process.
  const dbAfter = readDbFile();
  const dbState = dbAfter?.state || dbAfter;
  const dbDrift = dbState?.desks ? ps.proofDriftCheck(dbState) : { ok: false, issues: ['no state in db'] };
  const dbSummary = dbState?.desks ? proofSummary(dbState.desks, dbState.settings || {}) : null;
  const weightSum = (dbState?.desks || []).reduce((a, d) => a + (d.weight || 0), 0);
  console.log(`\nDB push: ${JSON.stringify(push?.counts || push)}`);
  console.log(`DB state (what #/research reads): proven ${dbSummary?.proven}/${dbSummary?.total} · capital behind proof $${dbSummary?.provenCapital.toLocaleString('en-US')} · weighted CAGR ${dbSummary?.portfolioCagr}%/y · weights ${weightSum.toFixed(3)}`);
  console.log(`DB drift after write: ${dbDrift.ok ? `none — ${dbDrift.checked} bots` : JSON.stringify(dbDrift.issues)}`);
  console.log(`DB live bots: ${(dbState?.desks || []).filter((d) => d.status === 'live').map((d) => d.id).join(', ') || '—'}`);
  if (!dbDrift.ok || dbSummary?.proven !== summary.proven) {
    console.log('MISMATCH between the round result and the persisted state');
    process.exitCode = 3;
  }
}

process.exit(drift.ok ? 0 : 2);
