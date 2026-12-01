// Builds the Gann proof gate for every asset in the catalogue, on every timeframe the bots
// trade (1d, 4h, 1h by default).
//
// Every asset ends up in every frame's bucket — assets that load fine get the full
// configuration verdicts, assets with too few bars or a failed provider get an explicit
// veto carrying the sample size, so the bots can never fall back to an ungated forecast and
// a 4h bot can never borrow a 1d "proof".
//
// Usage:
//   node scripts/research/gann_gate_build.mjs                    # catalogue × all frames, pushes to DB
//   node scripts/research/gann_gate_build.mjs --tf=1d,4h          # only these frames
//   node scripts/research/gann_gate_build.mjs --dry               # do not push
//   node scripts/research/gann_gate_build.mjs BTC NVDA SPY        # specific symbols
//   node scripts/research/gann_gate_build.mjs --force             # even if the snapshot is fresh

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { installFileStorage } from '../../runner/localstorage.mjs';

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const tfArg = argv.find((a) => a.startsWith('--tf='));
const symbols = argv.filter((a) => !a.startsWith('--')).map((s) => s.toUpperCase());

installFileStorage({
  cacheFile: path.join(os.tmpdir(), `alta-gann-gate-${process.pid}.json`),
  seedFile: path.join(process.cwd(), 'data', 'state.json'),
  key: 'alta-capital-firm-v1',
});

const { store } = await import('../../src/store.js');
const { mergeFirmStates } = await import('../../src/state_merge.js');
const { handleDbRequest } = await import('../../netlify/functions/db.mjs');
const { buildGannGates, catalogueSymbols, gateCoverage, gateTimeframes } = await import('../../src/gann_gate_service.js');

store.load();
const pulled = await handleDbRequest('GET', { action: 'pull' });
if (pulled?.state && Array.isArray(pulled.state.desks) && pulled.state.desks.length) {
  const merged = mergeFirmStates(store.state, pulled.state);
  store.state = { ...store.state, ...merged, settings: { ...store.state.settings, ...(pulled.state.settings || {}) } };
  store.markReloaded?.();
}

const list = symbols.length ? symbols : catalogueSymbols();
const tfs = tfArg
  ? tfArg.slice('--tf='.length).split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
  : gateTimeframes(store.state);
console.log(`[gann-gate] בונה שער הוכחה ל-${list.length} נכסים על ${tfs.join(' / ')}`);

const snapshot = await buildGannGates({
  symbols: list,
  tfs,
  onProgress: ({ tf, done, total, symbol, bars, passed, tested, gateOpen }) => {
    if (done % 5 === 0 || done === total) {
      console.log(
        `[gann-gate] ${tf} ${String(done).padStart(3)}/${total} ${symbol.padEnd(10)} ` +
        `נרות ${String(bars).padStart(6)} · ${passed}/${tested} מוכחות · ${gateOpen ? 'שער פתוח' : 'שער סגור'}`,
      );
    }
  },
});

for (const tf of snapshot.tfs) {
  const coverage = gateCoverage(store.state, tf);
  console.log(`[gann-gate] ${tf}: כיסוי ${coverage.built}/${coverage.catalogue} נכסים · פתוח ${coverage.open} · סגור ${coverage.closed}`);
  if (coverage.missing.length) console.log(`[gann-gate] ${tf} חסרים:`, coverage.missing.slice(0, 20).join(', '));
  const failed = coverage.failedSample;
  if (failed.length) {
    console.log(`[gann-gate] ${tf} נפסלו בשער המדגם/נתונים: ${failed.length}`);
    for (const f of failed.slice(0, 6)) console.log(`  · ${tf} ${f.symbol}: ${f.reason} (${f.bars} נרות)`);
  }
}

// Disk report for audits (also committed-friendly: no personal data).
await fs.mkdir(path.join(process.cwd(), 'data', 'research'), { recursive: true });
const reportPath = path.join(process.cwd(), 'data', 'research', 'gann-gate.json');
const slim = (g) => ({
  tf: g.tf,
  bars: g.bars,
  ok: g.ok,
  reason: g.reason || null,
  passed: g.passed,
  tested: g.tested,
  label: g.label,
  gateOpen: g.gateOpen,
  provenDegrees: g.provenDegrees,
  provenRatios: g.provenRatios,
  provenCycles: g.provenCycles || [],
  cycleProven: !!g.cycleProven,
  levels: g.levels || [],
  dates: g.dates || [],
  bias: g.bias || [],
  watch: g.watch || [],
  scores: g.scores || [],
  samples: g.samples || null,
  gates: g.gates || null,
  from: g.from || null,
  to: g.to || null,
  builtAt: g.builtAt || null,
});
const coverages = {};
const byTf = {};
for (const tf of snapshot.tfs) {
  coverages[tf] = gateCoverage(store.state, tf);
  byTf[tf] = Object.fromEntries(Object.entries(snapshot.byTf[tf]?.bySymbol || {}).map(([sym, g]) => [sym, slim(g)]));
}
await fs.writeFile(reportPath, JSON.stringify({
  builtAt: snapshot.builtAt,
  durationMs: snapshot.durationMs,
  gates: snapshot.gates,
  tfs: snapshot.tfs,
  coverages,
  byTf,
  // 1d mirror kept for readers of the earlier single-frame report.
  coverage: coverages['1d'] || null,
  bySymbol: byTf['1d'] || {},
}, null, 2));
console.log(`[gann-gate] נכתב ${reportPath}`);

if (!dry) {
  // The in-memory snapshot is already in store.state; persist it exactly like the cron does.
  try {
    store.state.updatedAt = new Date().toISOString();
    store.save(true);
    await handleDbRequest('POST', { action: 'push_state', state: store.state });
    console.log('[gann-gate] נשמר ל-DB (state.gannGate.byTf)');
  } catch (e) {
    console.warn('[gann-gate] שמירה ל-DB נכשלה:', e.message);
  }
}
process.exit(0);
