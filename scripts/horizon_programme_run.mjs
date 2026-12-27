// Horizon Programme — continuous runner. Driven by alta-horizon-programme.timer
// (daily) or run manually: /opt/node26/bin/node --no-warnings scripts/horizon_programme_run.mjs [--status-only]
// Charter: reports/horizon-programme-charter-2026-12-27.md · Frozen specs:
// reports/horizon-programme-preregistration-2026-12-27.md · Paper only.
//
// Each run:
//   (a) tests any BH family that has become data-sufficient (one-shot verdicts;
//       LONG stays in observation until BOTH pooled series reach n >= 30),
//   (b) re-checks every forward ledger's accumulating evidence,
//   (c) writes a dated status report to reports/,
//   (d) on new verdicts: rebuilds the strategy registry and files candidate
//       hypotheses to the existing "שוק ההון" NotebookLM outbox.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SPECS, dataSufficient, selectDueFamilies, runFamilyGroup, coverageFor, loadBarsGeneral, buildHorizonRule } from './horizon_programme.mjs';
import { simulate } from './ta_strategy_backtest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_PATH = path.join(ROOT, 'data', 'research', 'horizon-programme-state.json');
const RUN_LOG = path.join(ROOT, 'data', 'research', 'horizon-programme-run-log.jsonl');
const OUTBOX = path.join(ROOT, 'research', 'notebooklm', 'outbox');
const NODE = '/opt/node26/bin/node';

const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };

function loadState() {
  const s = readJson(STATE_PATH, null);
  if (s && s.series) return s;
  return { version: 'horizon-programme-1.0.0', updatedAt: null, lastRunAt: null, series: {} };
}

function pooledTradeCount(spec, cutoffMs) {
  let n = 0;
  for (const sym of spec.symbols) {
    const { bars, tfMs } = loadBarsGeneral(sym, spec.tf, cutoffMs);
    n += simulate(bars, tfMs, buildHorizonRule(spec.spec, bars)).length;
  }
  return n;
}

function ledgerRecheck() {
  const out = [];
  const dirs = [path.join(ROOT, 'data', 'forward-ledgers'), path.join(ROOT, 'data', 'research', 'a2-forward-ledgers')];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const d = readJson(path.join(dir, f), null);
      if (!d) continue;
      const trades = d.trades || [];
      let net = 0; let netKnown = false;
      for (const t of trades) {
        const v = t.net ?? t.netPnl ?? t.pnl ?? t.realizedPnl;
        if (typeof v === 'number') { net += v; netKnown = true; }
      }
      out.push({
        id: d.specId || d.ledgerId || f.replace(/\.json$/, ''),
        label: d.label || d.specId || f,
        status: d.status || 'open',
        openedOn: d.openedOn || (d.createdAt ? String(d.createdAt).slice(0, 10) : null),
        tradesClosed: trades.length,
        targetTrades: d.forwardGate?.targetTrades ?? d.criteria?.targetTrades ?? 30,
        netPnl: netKnown ? +net.toFixed(2) : null,
        openPosition: d.openPosition ? 'yes' : 'no',
        lastRunAt: d.lastRunAt || null,
        ref: path.relative(ROOT, path.join(dir, f)),
      });
    }
  }
  const chal = readJson(path.join(ROOT, 'data', 'research', 'nostro-challenge-status.json'), null);
  let nostro = null;
  if (chal?.accounts) {
    const byStatus = {};
    for (const a of chal.accounts) byStatus[a.status || 'running'] = (byStatus[a.status || 'running'] || 0) + 1;
    nostro = { accounts: chal.accounts.length, byStatus, updatedAt: chal.updatedAt || chal.generatedAt || null };
  }
  return { ledgers: out, nostro };
}

function fileHypotheses(date, results, evidenceRel) {
  fs.mkdirSync(OUTBOX, { recursive: true });
  const L = [];
  L.push(`# Horizon Programme — candidate hypotheses (${date})`, '');
  L.push(`Source: Alta Horizon Programme batch run, evidence \`${evidenceRel}\`. Paper only.`, '');
  L.push('These are CANDIDATE hypotheses for the gated research pipeline, filed to the existing "שוק ההון" notebook outbox. A backtest PASS is a hypothesis, not proof — the forward paper ledger is the arbiter. A FAIL closes the hypothesis as stated; any revival requires a NEW pre-registration, never an in-place re-tune.', '');
  for (const r of results) {
    L.push(`## ${r.series} (${r.horizon}, ${r.tf}) — ${r.verdict}`);
    L.push(`- Setup: ${r.name}.`);
    L.push(`- Result: trades ${r.total.trades}, net $${r.total.netPnl} after friction, hit ${r.total.hitRate}, expectancy $${r.total.expectancy}, placebo p ${r.placebo.p}, BH q ${r.q}.`);
    if (r.verdict === 'PASS') {
      L.push('- Hypothesis: the setup has a real, monetisable edge on this universe/timeframe. Falsifier: its forward paper ledger is net-negative after 30 closed trades.');
    } else if (r.placebo.p <= 0.05 && r.q <= 0.05 && !(r.total.netPnl > 0)) {
      L.push(`- Hypothesis (closed as stated; one open thread): entry timing beat the placebo (p ${r.placebo.p}, q ${r.q}) yet the setup lost money after friction (${r.failReasons.join('; ')}). A different timeframe/target would be a NEW pre-registration, not a re-tune of this one.`);
    } else {
      L.push(`- Hypothesis closed: ${r.failReasons.join('; ')}.`);
    }
    L.push('');
  }
  const file = path.join(OUTBOX, `horizon-programme-hypotheses-${date}.md`);
  fs.writeFileSync(file, L.join('\n'));
  return path.relative(ROOT, file);
}

function run() {
  const statusOnly = process.argv.includes('--status-only');
  const cutoffMs = Date.now();
  const nowIso = new Date(cutoffMs).toISOString();
  const date = nowIso.slice(0, 10);
  const state = loadState();
  for (const s of SPECS) {
    if (!state.series[s.series]) state.series[s.series] = { status: 'untested' };
  }

  // Coverage snapshot for every series.
  const coverageBySeries = {};
  for (const s of SPECS) coverageBySeries[s.series] = coverageFor(s, cutoffMs);

  // Refresh bookkeeping for untested series.
  for (const s of SPECS) {
    const st = state.series[s.series];
    if (st.status === 'tested') continue;
    const suf = dataSufficient(s, coverageBySeries[s.series]);
    st.lastCheckedAt = nowIso;
    st.lastCoverage = coverageBySeries[s.series];
    st.shortfalls = suf.shortfalls;
    if (s.horizon === 'long') {
      st.status = 'observing';
      st.pooledTrades = pooledTradeCount(s, cutoffMs);
    } else {
      st.status = suf.sufficient ? 'ready' : 'awaiting_data';
    }
  }

  // Test due families (one-shot). LONG is intercepted: its gate runs once,
  // only when BOTH pooled series reach n >= 30 (charter).
  const newResults = [];
  const gatedFamilies = [];
  if (!statusOnly) {
    const due = selectDueFamilies(state, coverageBySeries);
    for (const group of due) {
      const isLong = group.series.every((s) => s.horizon === 'long');
      if (isLong) {
        const counts = group.series.map((s) => state.series[s.series].pooledTrades ?? 0);
        if (counts.some((n) => n < 30)) continue; // stays in observation
      }
      const results = runFamilyGroup(group, cutoffMs);
      gatedFamilies.push(group.family);
      for (const r of results) {
        newResults.push(r);
        const spec = SPECS.find((s) => s.series === r.series);
        state.series[r.series] = {
          status: 'tested', verdict: r.verdict, testedAt: nowIso,
          evidence: `reports/horizon-programme-proof-${date}.json`,
          barsAtTest: coverageBySeries[r.series],
          lastCoverage: coverageBySeries[r.series],
        };
        void spec;
      }
    }
  }

  // Evidence + registry + NotebookLM filing (only when new verdicts exist).
  let evidenceRel = null;
  let hypothesesRel = null;
  if (newResults.length) {
    evidenceRel = `reports/horizon-programme-proof-${date}.json`;
    const evidence = {
      programme: 'Horizon Programme — continuous multi-horizon strategy testing',
      date, charter: 'reports/horizon-programme-charter-2026-12-27.md',
      preregistration: 'reports/horizon-programme-preregistration-2026-12-27.md',
      engine: 'scripts/horizon_programme.mjs (simulate/makeTrade/summarize + splitWalkForward + matched shift-placebo; benjaminiHochberg per BH family)',
      familiesRun: gatedFamilies, fdrAlpha: 0.05, placeboRuns: 500, notionalUsd: 10000,
      cutoffUtc: nowIso, results: newResults,
    };
    fs.writeFileSync(path.join(ROOT, evidenceRel), JSON.stringify(evidence, null, 2));
    const L = [];
    L.push(`# Horizon Programme — proof results (${date})`, '');
    L.push(`Families run: ${gatedFamilies.join(', ')}. BH alpha 0.05 within each family, placebo 500 runs. Paper only.`, '');
    L.push('| Series | Horizon | TF | Trades | Net after friction | OOS net | Hit | PF | Placebo p | BH q | Verdict |');
    L.push('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|');
    for (const r of newResults) {
      L.push(`| ${r.series} | ${r.horizon} | ${r.tf} | ${r.total.trades} | ${r.total.netPnl} | ${r.oosNet} | ${r.total.hitRate} | ${r.total.profitFactor} | ${r.placebo.p} | ${r.q} | ${r.verdict} |`);
    }
    L.push('');
    for (const r of newResults) L.push(`- **${r.series}** — ${r.verdict}${r.failReasons.length ? `: ${r.failReasons.join('; ')}` : ' — eligible for a forward paper ledger under the existing rules'}.`);
    L.push('', `Evidence: \`${evidenceRel}\`.`, '');
    fs.writeFileSync(path.join(ROOT, `reports/horizon-programme-proof-${date}.md`), L.join('\n'));
    // Persist state BEFORE the registry rebuild: the builder reads the state
    // file for untested series (awaiting_data / observing entities).
    state.updatedAt = nowIso;
    state.lastRunAt = nowIso;
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
    try {
      execFileSync(NODE, ['--no-warnings', 'scripts/build_strategy_registry.mjs'], { cwd: ROOT, stdio: 'pipe' });
    } catch (e) {
      console.error(`registry rebuild failed: ${e.message}`);
    }
    hypothesesRel = fileHypotheses(date, newResults, evidenceRel);
  }

  // Forward-ledger re-check (every run).
  const check = ledgerRecheck();

  // Persist state + run log.
  state.updatedAt = nowIso;
  state.lastRunAt = nowIso;
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
  const logLine = {
    ts: nowIso, statusOnly, familiesRun: gatedFamilies,
    verdicts: newResults.map((r) => ({ series: r.series, verdict: r.verdict })),
    awaiting: SPECS.filter((s) => state.series[s.series].status === 'awaiting_data').map((s) => s.series),
    observing: SPECS.filter((s) => state.series[s.series].status === 'observing').map((s) => ({ series: s.series, pooledTrades: state.series[s.series].pooledTrades })),
    ledgersChecked: check.ledgers.length,
  };
  fs.appendFileSync(RUN_LOG, JSON.stringify(logLine) + '\n');

  // Dated status report (every run).
  const registry = readJson(path.join(ROOT, 'data', 'research', 'strategy-registry.json'), null);
  const L = [];
  L.push(`# Horizon Programme — status report (${date})`, '');
  L.push(`Run at ${nowIso}. Charter: \`reports/horizon-programme-charter-2026-12-27.md\`. Pre-registration: \`reports/horizon-programme-preregistration-2026-12-27.md\`. Paper only; promotionAllowed=false.`, '');
  L.push('## Programme series', '');
  L.push('| Series | Horizon | Gate class | TF | Status | Verdict / progress |');
  L.push('|---|---|---|---|---|---|');
  for (const s of SPECS) {
    const st = state.series[s.series];
    let prog = '—';
    if (st.status === 'tested') prog = st.verdict;
    else if (st.status === 'awaiting_data') prog = `awaiting data: ${(st.shortfalls || []).map((x) => `${x.symbol} ${x.have}/${x.need} bars`).join(', ')}`;
    else if (st.status === 'observing') prog = `observation: pooled trades ${st.pooledTrades ?? '—'}/30`;
    else if (st.status === 'ready') prog = 'data-sufficient, family due next run';
    L.push(`| ${s.series} | ${s.horizon} | ${s.gateClass} | ${s.tf} | ${st.status} | ${prog} |`);
  }
  L.push('');
  if (newResults.length) {
    L.push(`## New verdicts this run (families: ${gatedFamilies.join(', ')})`, '');
    for (const r of newResults) L.push(`- **${r.series}** — ${r.verdict}${r.failReasons.length ? `: ${r.failReasons.join('; ')}` : ''} (trades ${r.total.trades}, net $${r.total.netPnl}, hit ${r.total.hitRate}, p ${r.placebo.p}, q ${r.q}).`);
    L.push('', `Evidence: \`${evidenceRel}\`. NotebookLM hypotheses: \`${hypothesesRel}\`.`, '');
  } else {
    L.push('## New verdicts this run', '', statusOnly ? 'Status-only run — no proof attempted.' : 'None — no family became due this run (verdicts are one-shot; tested series are never re-run).', '');
  }
  L.push('## Forward-ledger re-check (accumulating evidence)', '');
  L.push('| Ledger | Status | Opened | Closed trades | Net P/L | Open position | Last run |');
  L.push('|---|---|---|---:|---:|---|---|');
  for (const l of check.ledgers) {
    L.push(`| ${l.id} | ${l.status} | ${l.openedOn || '—'} | ${l.tradesClosed}/${l.targetTrades ?? '—'} | ${l.netPnl ?? '—'} | ${l.openPosition} | ${l.lastRunAt || '—'} |`);
  }
  if (check.nostro) L.push('', `Nostro challenge snapshot: ${check.nostro.accounts} accounts, by status ${JSON.stringify(check.nostro.byStatus)} (updated ${check.nostro.updatedAt || 'unknown'}).`);
  L.push('');
  if (registry?.counts) L.push(`Registry: ${registry.counts.total} entities, by status ${JSON.stringify(registry.counts.byStatus)}.`, '');
  L.push('Honesty rule: backtests are historical screening; forward paper ledgers are the proof surface. Nothing here is live.', '');
  const statusRel = `reports/horizon-programme-status-${date}.md`;
  fs.writeFileSync(path.join(ROOT, statusRel), L.join('\n'));

  console.log(JSON.stringify({ ok: true, date, familiesRun: gatedFamilies, verdicts: logLine.verdicts, awaiting: logLine.awaiting, observing: logLine.observing, ledgersChecked: check.ledgers.length, statusReport: statusRel }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
