// Alta Capital — SHADOW CHECKER (read-only daily verification).
//
// Purpose (Aviv, 2026-12-29): every day, independently re-run each LIVE demo
// bot's own frozen strategy rules over the freshest market data the bot itself
// uses, compute the trades the bot SHOULD have opened, and compare that with
// what the demo venue actually executed (the ledger's demoExecution section +
// still-open demo positions reconstructed from the fills files). If the replay
// says a trade should have opened but none did, the verdict is "missed-trade"
// — a plumbing / runner / venue fault to fix. The checker NEVER changes a
// strategy rule and NEVER places a catch-up trade.
//
// READ-ONLY guarantees:
//   - ledgers, venue-config, fills files and alta.db are only ever read
//     (alta.db is opened through the repo's own read-only loader);
//   - the only file this script writes is its own verdict file
//     (default: <ALTA_ROOT>/data/shadow-check/latest.json, override --out);
//   - it never imports the venue executor, the signal mirror, the MT5 bridge
//     writers or any secret; it sends no signals and places no orders.
//
// Strategy logic is NOT re-implemented here. Each adapter dynamically imports
// the repo's own frozen evaluation machinery — the exact code the live
// forward runners use:
//   HM1  scripts/horizon_programme.mjs  (buildHorizonRule, loadBarsGeneral)
//        + scripts/ta_strategy_backtest.mjs (simulate — the proof engine;
//          the repo's own test, scripts/test_horizon_forward_ledger.mjs,
//          proves the forward runner's recorded trades equal simulate()'s)
//   A2   src/asset_ta_forward_ledgers_rules.js (simulateAssetLedger,
//        fetchYahooDaily — the module header states "No side effects on
//        import"; simulateAssetLedger is the pure function the runner calls)
//   BOX  scripts/research/a2/box_strategy.mjs IF it exists (see the coupling
//        note in INSTALL.md). Today runBoxA exists only as a non-exported
//        function inside two top-level scripts and its ./harness.mjs is not
//        committed to the repo, so BOX replay reports data-gap until the
//        documented decoupling lands. While BOX's venue is "pending" the
//        verdict is data-gap regardless — there is no live feed to check
//        against, and a fake pass would be a lie.
//
// Run:  /opt/node26/bin/node --no-warnings scripts/shadow-check/shadow-check.mjs [--out <path>] [--now <ms>]
// Modes:
//   (default)            full check of all three bots, writes latest.json
//   --selftest-replay    install-time verification ON THE ASUS: replays HM1
//                        history (startTs=0) and asserts the expected-signal
//                        count reproduces the proof-scale trade count, then
//                        asserts the comparator catches a removed trade.
//                        Writes nothing except stdout.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DAY = 24 * 3600e3;
const HOUR = 3600e3;
// Daily bots: the forward runner runs once a day, the signal mirror every
// 15 min, the venue executor every 5 min, the fills collector on its timer.
// 48h is a generous bound for a demo fill to appear after the paper entry.
const GRACE_MS = 48 * HOUR;
// A forward runner that has not stamped its ledger in 36h is not "quiet",
// it is dead. BOX runs on trading days only, so it gets 84h (long weekend).
const STALE_MS = { daily: 36 * HOUR, box: 84 * HOUR };

const iso = (ts) => new Date(ts).toISOString();
const round6 = (v) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(6) : null);

function readJson(p, fallback = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

// ---------------------------------------------------------------------------
// Comparator (pure — no I/O, no repo code). Exported for the self-test.
//
// expected: [{ entryAt, side (1|-1), entryPx, exitAt|null, exitPx|null }]
// actualClosed / actualOpen: [{ openTs, closeTs|null, side (1|-1), openPrice,
//                               closePrice|null, positionId }]
// A demo-executed position matches an expected position when the side agrees
// and the demo open time falls inside [entryAt - 1h, exitAt + grace] (for a
// still-open expected position: [entryAt - 1h, now]). Matching is greedy in
// chronological order, each actual used at most once.
// ---------------------------------------------------------------------------
export function compareExecution(expected, actualClosed, actualOpen, { demoStartTs, graceMs = GRACE_MS, now = Date.now() } = {}) {
  const exp = (expected || [])
    .filter((e) => e && e.entryAt && (e.exitAt == null || Date.parse(e.exitAt) > demoStartTs))
    .slice()
    .sort((a, b) => Date.parse(a.entryAt) - Date.parse(b.entryAt));
  const actuals = [
    ...(actualClosed || []).map((a) => ({ ...a, closed: true })),
    ...(actualOpen || []).map((a) => ({ ...a, closed: false })),
  ]
    .filter((a) => a && a.openTs)
    .sort((a, b) => Date.parse(a.openTs) - Date.parse(b.openTs));
  const used = new Set();
  const mismatches = [];
  const pending = [];
  let matched = 0;

  for (const e of exp) {
    const eIn = Date.parse(e.entryAt);
    const eOut = e.exitAt ? Date.parse(e.exitAt) : null;
    const winStart = eIn - HOUR;
    const winEnd = eOut != null ? eOut + graceMs : now;
    const idx = actuals.findIndex((a, i) => !used.has(i) && a.side === e.side
      && Date.parse(a.openTs) >= winStart && Date.parse(a.openTs) <= winEnd);
    if (idx >= 0) {
      used.add(idx);
      matched += 1;
      const a = actuals[idx];
      if (eOut != null && !a.closed && now > eOut + graceMs) {
        mismatches.push({
          kind: 'close-not-executed',
          entryAt: e.entryAt, exitAt: e.exitAt, side: e.side,
          detail: `strategy exited at ${e.exitAt} but the demo position (opened ${a.openTs}) is still open ${Math.round((now - eOut) / HOUR)}h later`,
        });
      }
      continue;
    }
    if (eOut == null && now - eIn <= graceMs) {
      pending.push({ entryAt: e.entryAt, side: e.side, detail: 'expected position opened within the grace window; demo fill may still be in flight' });
      continue;
    }
    mismatches.push({
      kind: 'expected-not-executed',
      entryAt: e.entryAt, exitAt: e.exitAt, side: e.side,
      detail: eOut != null
        ? `strategy opened ${e.entryAt} and exited ${e.exitAt}, but no demo execution exists`
        : `strategy opened ${e.entryAt} and is still in the position, but no demo execution exists`,
    });
  }
  actuals.forEach((a, i) => {
    if (used.has(i)) return;
    if (Date.parse(a.openTs) < demoStartTs - HOUR) return; // predates the demo track
    mismatches.push({
      kind: 'executed-not-expected',
      entryAt: a.openTs, exitAt: a.closeTs || null, side: a.side,
      detail: `demo execution opened ${a.openTs} has no counterpart in the strategy replay`,
    });
  });

  return { verdict: mismatches.length ? 'missed-trade' : 'match', matched, mismatches, pending };
}

// ---------------------------------------------------------------------------
// Actual demo state: booked closed trades come from the ledger's
// demoExecution section (written only by mt-bridge/collect_fills.mjs from
// real fills). Still-open demo positions are reconstructed from the same two
// fills sources collect_fills reads — AltaFills.txt (MT5 EA deals) and
// mt-bridge/state/venue-fills.jsonl (API-venue deals) — grouped by position:
// entry===0 deals are IN, entry===1 deals are OUT (MT5 DEAL_ENTRY semantics,
// exactly as collect_fills.mjs groups them).
// ---------------------------------------------------------------------------
function readActualDemo(root, ledger, magic) {
  const closed = ((ledger && ledger.demoExecution && ledger.demoExecution.trades) || []).map((t) => ({
    openTs: t.openTsServer || null,
    closeTs: t.closeTsServer || null,
    side: t.side === 'short' ? -1 : 1,
    openPrice: typeof t.openPrice === 'number' ? t.openPrice : null,
    closePrice: typeof t.closePrice === 'number' ? t.closePrice : null,
    positionId: t.positionId != null ? String(t.positionId) : null,
  })).filter((t) => t.openTs);

  const commonDir = process.env.ALTA_MT5_COMMON_FILES
    || path.join(os.homedir(), '.mt5', 'drive_c', 'users', 'aviva', 'AppData', 'Roaming', 'MetaQuotes', 'Terminal', 'Common', 'Files');
  const dealFiles = [path.join(commonDir, 'AltaFills.txt'), path.join(root, 'mt-bridge', 'state', 'venue-fills.jsonl')];
  const byPosition = new Map();
  for (const f of dealFiles) {
    let lines = [];
    try { lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { continue; }
    for (const line of lines) {
      let d = null;
      try { d = JSON.parse(line); } catch { continue; }
      if (!d || d.magic !== magic || d.position == null) continue;
      if (!byPosition.has(String(d.position))) byPosition.set(String(d.position), []);
      byPosition.get(String(d.position)).push(d);
    }
  }
  const open = [];
  for (const [posId, ds] of byPosition) {
    const ins = ds.filter((d) => d.entry === 0);
    const outs = ds.filter((d) => d.entry === 1);
    if (!ins.length) continue;
    const vIn = ins.reduce((s, d) => s + (Number(d.volume) || 0), 0);
    const vOut = outs.reduce((s, d) => s + (Number(d.volume) || 0), 0);
    if (vIn - vOut <= 1e-9) continue; // fully closed — it belongs to demoExecution
    const wAvg = ins.reduce((s, d) => s + (Number(d.price) || 0) * (Number(d.volume) || 0), 0) / (vIn || 1);
    open.push({
      openTs: ins[0].tsServer || null,
      closeTs: null,
      side: ins[0].type === 0 ? 1 : -1,
      openPrice: +wAvg.toFixed(5),
      closePrice: null,
      positionId: posId,
    });
  }
  return { closed, open: open.filter((t) => t.openTs) };
}

// ---------------------------------------------------------------------------
// Runner-staleness: the forward runners stamp lastRunAt on every run
// (including data refusals). No stamp within the window = the runner/timer
// itself is dead, which outranks every other verdict: even the paper proof
// has stopped.
// ---------------------------------------------------------------------------
function runnerStale(ledger, now, staleMs) {
  if (!ledger) return { stale: false, reason: null };
  const last = ledger.lastRunAt ? Date.parse(ledger.lastRunAt) : NaN;
  if (!Number.isFinite(last)) return { stale: true, reason: 'ledger has no lastRunAt stamp — the forward runner has never completed a run' };
  if (now - last > staleMs) return { stale: true, reason: `forward runner last stamped ${ledger.lastRunAt} (${Math.round((now - last) / HOUR)}h ago, limit ${Math.round(staleMs / HOUR)}h)` };
  return { stale: false, reason: null };
}

// ---------------------------------------------------------------------------
// Adapters — one per bot. Each returns:
// { kind: 'ok'|'data-gap', reason, expected, checkedBars, dataThrough }
// ---------------------------------------------------------------------------
async function replayHM1(root, ledger, now) {
  const hp = await import(pathToFileURL(path.join(root, 'scripts', 'horizon_programme.mjs')).href);
  const bt = await import(pathToFileURL(path.join(root, 'scripts', 'ta_strategy_backtest.mjs')).href);
  const spec = hp.SPECS.find((s) => s.series === 'HM1_Rsi2AltSwing_BNB_1d');
  const { bars, tfMs } = hp.loadBarsGeneral(spec.symbols[0], spec.tf, now);
  const dataThrough = bars.length ? iso(bars[bars.length - 1].ts + tfMs) : null;
  if (!bars.length) return { kind: 'data-gap', reason: `no closed ${spec.tf} bars for ${spec.symbols[0]} in raw_bars`, expected: [], checkedBars: 0, dataThrough };
  if (bars.length < spec.minBars) {
    return { kind: 'data-gap', reason: `only ${bars.length} closed bars (frozen minimum ${spec.minBars})`, expected: [], checkedBars: bars.length, dataThrough };
  }
  const rule = hp.buildHorizonRule(spec.spec, bars);
  const sim = bt.simulate(bars, tfMs, rule);
  const startTs = Number.isFinite(Number(ledger.startTs)) ? Number(ledger.startTs) : Date.parse(`${ledger.openedOn}T00:00:00Z`);
  const openEntryAt = ledger.openPosition ? ledger.openPosition.entryAt : null;
  const expected = [];
  for (const t of sim) {
    const entryTs = bars[t.entryIdx].ts;
    if (entryTs < startTs) continue;
    const entryAt = iso(entryTs);
    // simulate() force-closes a still-open position at the last bar; the
    // forward runner instead reports it as the ledger's openPosition. If the
    // tail trade's entry is the ledger's open position, it is still open.
    const stillOpen = t.exitIdx === bars.length - 1 && openEntryAt === entryAt;
    expected.push({
      entryAt, side: t.side, entryPx: round6(bars[t.entryIdx].o),
      exitAt: stillOpen ? null : iso(bars[t.exitIdx].ts),
      exitPx: stillOpen ? null : round6(t.exit),
    });
  }
  return { kind: 'ok', reason: null, expected, checkedBars: bars.length, dataThrough };
}

async function replayA2(root, ledger, now) {
  const rules = await import(pathToFileURL(path.join(root, 'src', 'asset_ta_forward_ledgers_rules.js')).href);
  const spec = rules.ASSET_LEDGER_SPECS.find((s) => s.specId === 'A2_AUDUSD_BOLL_1d');
  let bars;
  try {
    bars = await rules.fetchYahooDaily(spec.yahooSymbol, { now });
  } catch (e) {
    return { kind: 'data-gap', reason: `freshest data source failed: ${e.message}`, expected: [], checkedBars: 0, dataThrough: ledger.lastBarOpenAt || null };
  }
  // The ledger object the runner simulates against is the ledger file itself;
  // simulateAssetLedger is pure (no writes) and applies the frozen startTs.
  const sim = rules.simulateAssetLedger(ledger, bars, now);
  const dataThrough = sim.lastBarOpenAt ? iso(Date.parse(sim.lastBarOpenAt) + DAY) : null;
  if (String(sim.status || '').startsWith('refuse_')) {
    return { kind: 'data-gap', reason: `strategy data refused: ${sim.reason}`, expected: [], checkedBars: bars.length, dataThrough };
  }
  const expected = (sim.trades || []).map((t) => ({
    entryAt: t.entryAt, side: t.side, entryPx: t.entryPx, exitAt: t.exitAt, exitPx: t.exitPx,
  }));
  if (sim.openPosition) {
    expected.push({
      entryAt: sim.openPosition.entryAt, side: sim.openPosition.side,
      entryPx: sim.openPosition.entryPx, exitAt: null, exitPx: null,
    });
  }
  expected.sort((a, b) => Date.parse(a.entryAt) - Date.parse(b.entryAt));
  return { kind: 'ok', reason: null, expected, checkedBars: bars.length, dataThrough };
}

async function replayBOX(root, ledger, now) {
  // Optional decoupled strategy module (see INSTALL.md). Absent today.
  const stratPath = path.join(root, 'scripts', 'research', 'a2', 'box_strategy.mjs');
  let replay = null;
  if (fs.existsSync(stratPath)) {
    try {
      const strat = await import(pathToFileURL(stratPath).href);
      if (typeof strat.replayBoxA === 'function') replay = await strat.replayBoxA(now);
    } catch { replay = null; }
  }
  if (!replay) {
    return {
      kind: 'data-gap',
      reason: 'BOX strategy replay is not importable yet: runBoxA is a non-exported function inside scripts/research/a2/box_forward_run.mjs and box_backtest.mjs, and their ./harness.mjs is not committed to the repo — decoupling step is specified in INSTALL.md',
      expected: [], checkedBars: 0, dataThrough: ledger.lastBarOpenAt || null,
    };
  }
  const expected = (replay.trades || []).map((t) => ({
    entryAt: t.entryAt, side: t.side, entryPx: t.entry, exitAt: t.exitAt, exitPx: t.exit,
  }));
  return { kind: 'ok', reason: null, expected, checkedBars: replay.barsChecked || 0, dataThrough: replay.dataThrough || null };
}

const BOTS = [
  { id: 'HM1_Rsi2AltSwing_BNB_1d', replay: replayHM1, staleMs: STALE_MS.daily },
  { id: 'BOX_A_QQQ_1h', replay: replayBOX, staleMs: STALE_MS.box },
  { id: 'A2_AUDUSD_BOLL_1d', replay: replayA2, staleMs: STALE_MS.daily },
];

async function checkBot(root, venueCfg, bot, now) {
  const scfg = venueCfg.strategies[bot.id];
  const base = { bot: bot.id, venue: scfg ? scfg.venue : null, expectedSignals: [], actualTrades: 0, actualOpen: 0, checkedBars: 0, dataThrough: null };
  if (!scfg || !scfg.ledgerPath) return { ...base, verdict: 'data-gap', reason: 'no venue-config entry / ledger path for this strategy' };
  const ledger = readJson(path.join(root, scfg.ledgerPath), null);
  if (!ledger) return { ...base, verdict: 'data-gap', reason: `forward ledger not found at ${scfg.ledgerPath}` };

  const stale = runnerStale(ledger, now, bot.staleMs);
  if (stale.stale) return { ...base, verdict: 'runner-stale', reason: stale.reason, dataThrough: ledger.lastBarOpenAt || null };

  let rep;
  try {
    rep = await bot.replay(root, ledger, now);
  } catch (e) {
    return { ...base, verdict: 'data-gap', reason: `replay failed: ${e.message}`, dataThrough: ledger.lastBarOpenAt || null };
  }
  base.expectedSignals = rep.expected || [];
  base.checkedBars = rep.checkedBars || 0;
  base.dataThrough = rep.dataThrough;

  // While the venue is not activated there is no live execution feed to
  // verify against. Report the gap honestly (with the replay attached when
  // it exists) instead of manufacturing a pass.
  if (!scfg.venue || scfg.venue === 'pending') {
    return { ...base, verdict: 'data-gap', reason: `venue is "${scfg.venue || 'unset'}" in mt-bridge/venue-config.json — demo execution not activated, nothing to compare against${rep.kind !== 'ok' ? `; replay: ${rep.reason}` : ''}` };
  }
  if (rep.kind !== 'ok') return { ...base, verdict: 'data-gap', reason: rep.reason };

  const demoStartTs = scfg.activatedAt ? Date.parse(scfg.activatedAt) : (Number(ledger.startTs) || 0);
  const actual = readActualDemo(root, ledger, scfg.magic);
  base.actualTrades = actual.closed.filter((t) => Date.parse(t.openTs) >= demoStartTs - HOUR).length;
  base.actualOpen = actual.open.filter((t) => Date.parse(t.openTs) >= demoStartTs - HOUR).length;
  const cmp = compareExecution(rep.expected, actual.closed, actual.open, { demoStartTs, now });
  return {
    ...base,
    verdict: cmp.verdict,
    reason: cmp.verdict === 'match'
      ? (cmp.pending.length ? `all executed as expected (${cmp.pending.length} expected position(s) still inside the execution grace window)` : 'every expected demo execution is present')
      : `${cmp.mismatches.length} discrepancy(ies) between the strategy replay and the demo venue`,
    matched: cmp.matched,
    mismatches: cmp.mismatches,
    pending: cmp.pending,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const nowArg = args.find((a) => a.startsWith('--now='));
  const now = nowArg ? Number(nowArg.slice('--now='.length)) : Date.now();
  const root = process.env.ALTA_ROOT
    || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const outArg = args.find((a) => a.startsWith('--out='));
  const outPath = outArg ? outArg.slice('--out='.length) : path.join(root, 'data', 'shadow-check', 'latest.json');

  if (args.includes('--selftest-replay')) return selftestReplay(root, now);

  const venueCfg = readJson(path.join(root, 'mt-bridge', 'venue-config.json'), null);
  if (!venueCfg) {
    console.error(JSON.stringify({ ok: false, code: 'venue_config_missing', root }));
    process.exit(4);
  }
  const bots = {};
  for (const bot of BOTS) bots[bot.id] = await checkBot(root, venueCfg, bot, now);
  const result = {
    generatedAt: iso(now),
    checker: 'alta-shadow-check/1.0.0',
    readOnly: true,
    bots,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmp = `${outPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(result, null, 2) + '\n');
  fs.renameSync(tmp, outPath);
  for (const [id, b] of Object.entries(bots)) {
    console.log(`${id}: verdict=${b.verdict} expected=${b.expectedSignals.length} actualClosed=${b.actualTrades} actualOpen=${b.actualOpen} bars=${b.checkedBars} through=${b.dataThrough || '—'}${b.reason ? ` — ${b.reason}` : ''}`);
  }
  console.log(JSON.stringify({ ok: true, out: outPath }));
  return 0;
}

// Install-time verification, run ON THE ASUS (where executing the repo's own
// frozen machinery is normal operations). Replays HM1 over its full history
// with a synthetic startTs=0 ledger view and asserts the expected-signal
// count is at proof scale (the gate proof recorded 77 trades; the repo's own
// forward-ledger test asserts >= 70 at its cutoff). Then feeds the comparator
// a fabricated actual set with one trade removed and asserts the removal is
// caught as exactly one expected-not-executed mismatch. Writes nothing.
async function selftestReplay(root, now) {
  let failures = 0;
  const check = (name, cond, detail = '') => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!cond) failures += 1;
  };
  const fakeLedger = { startTs: 0, openedOn: '1970-01-01', openPosition: null };
  const rep = await replayHM1(root, fakeLedger, now);
  check('HM1 replay runs on full history', rep.kind === 'ok', rep.reason || `${rep.checkedBars} bars`);
  if (rep.kind === 'ok') {
    check('HM1 expected signals at proof scale (>= 70)', rep.expected.length >= 70, `${rep.expected.length} expected signals (proof recorded 77 on its window)`);
    const demoStartTs = 0;
    const actualAll = rep.expected.map((e, i) => ({
      openTs: iso(Date.parse(e.entryAt) + 6 * HOUR),
      closeTs: e.exitAt ? iso(Date.parse(e.exitAt) + 6 * HOUR) : null,
      side: e.side, openPrice: e.entryPx, closePrice: e.exitPx, positionId: `selftest-${i}`,
    }));
    const stillOpen = rep.expected.filter((e) => e.exitAt == null);
    const closedActual = actualAll.filter((a) => a.closeTs != null);
    const openActual = actualAll.filter((a) => a.closeTs == null);
    void stillOpen;
    const okCmp = compareExecution(rep.expected, closedActual, openActual, { demoStartTs, now: now + 90 * DAY });
    check('comparator: complete actual set matches', okCmp.verdict === 'match' && okCmp.mismatches.length === 0, `matched ${okCmp.matched}`);
    if (closedActual.length > 2) {
      const removed = closedActual[1];
      const partial = closedActual.filter((a) => a !== removed);
      const missCmp = compareExecution(rep.expected, partial, openActual, { demoStartTs, now: now + 90 * DAY });
      const hits = missCmp.mismatches.filter((m) => m.kind === 'expected-not-executed');
      check('comparator: one removed demo trade is caught', missCmp.verdict === 'missed-trade' && hits.length === 1 && hits[0].entryAt === rep.expected.find((e) => iso(Date.parse(e.entryAt) + 6 * HOUR) === removed.openTs)?.entryAt,
        JSON.stringify(hits.map((h) => h.entryAt)));
    }
  }
  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
  return failures ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { if (typeof code === 'number') process.exit(code); })
    .catch((e) => { console.error(JSON.stringify({ ok: false, code: 'checker_error', error: e.message })); process.exit(4); });
}
