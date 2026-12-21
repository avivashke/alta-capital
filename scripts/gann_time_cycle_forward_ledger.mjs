// Forward paper-test ledger runner: gann_time_cycle (90486dd defaults) + volTarget, 1d, 5 symbols.
//
// Read-only on data/alta.db. Writes:
//   reports/gann-time-cycle-forward-ledger-prereg-2026-12-21.json (first run only)
//   reports/gann-time-cycle-forward-ledger.json
//   reports/gann-time-cycle-forward-ledger.md
//
// The pre-registration file is never overwritten. If the live spec hash no longer
// matches the registered hash, the ledger refuses to score (refuse_spec_mismatch).
// No promotion, no queueing, no bot, no desk.
//
// Run: node --no-warnings scripts/gann_time_cycle_forward_ledger.mjs
// Optional override: FORWARD_NOW=<ms> (tests only)
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  GTC_FORWARD_SPEC, GTC_LEDGER_VERSION, GTC_CANDIDATE_ID,
  specHashOf, verifyRegisteredSpec, engineCfg, simulateSymbol, scoreGtcLedger, assessUniverseData,
} from '../src/gann_time_cycle_ledger.js';
import { resolveCostModel } from '../src/fee_schedule.js';

const PREREG_FILE = 'reports/gann-time-cycle-forward-ledger-prereg-2026-12-21.json';
const OUT_JSON = 'reports/gann-time-cycle-forward-ledger.json';
const OUT_MD = 'reports/gann-time-cycle-forward-ledger.md';
const BASE_JSON = 'reports/main50k-attribution-2026-12-21.json';
const STRENGTHEN_JSON = 'reports/strategy-tournament-strengthen-2026-12-21.json';
const TOURNAMENT_JSON = 'reports/strategy-tournament-2026-12-21.json';

const now = Number(process.env.FORWARD_NOW) || Date.now();
const spec = GTC_FORWARD_SPEC;
const specHash = specHashOf(spec);

// Register once. Never overwrite an existing pre-registration.
if (!fs.existsSync(PREREG_FILE)) {
  let candidateEvidence = null;
  try {
    const st = JSON.parse(fs.readFileSync(STRENGTHEN_JSON, 'utf8'));
    const tour = JSON.parse(fs.readFileSync(TOURNAMENT_JSON, 'utf8'));
    const gtc = Object.values(st.strengthen || {}).find((r) => r?.strategyId === 'gann_time_cycle');
    const base = gtc?.base || {};
    const vt = (gtc?.variants || []).find((v) => v.name === 'volTarget')?.result || {};
    const t = tour.byStrategy?.gann_time_cycle || {};
    candidateEvidence = {
      source: [STRENGTHEN_JSON, TOURNAMENT_JSON],
      strategyId: 'gann_time_cycle',
      params: GTC_FORWARD_SPEC.params,
      cfg: { volTarget: true },
      oosBaseline: base,
      oosWithVolTarget: vt,
      pooledMinBhQ: t.minQ ?? null,
      maxDeflatedSharpe: t.maxDsr ?? null,
      note: 'Tournament candidate config only. 0/100 tests pass BH FDR; not proven. Forward-test-only.',
    };
  } catch { /* evidence is optional */ }
  const prereg = {
    programme: 'Gann research programme - forward paper-test ledger',
    ledgerVersion: GTC_LEDGER_VERSION,
    candidateId: GTC_CANDIDATE_ID,
    registeredAt: new Date(now).toISOString(),
    specHash,
    spec,
    candidateEvidence,
    noPromotion: 'This ledger creates no bot, desk or queue item and promotes nothing.',
  };
  fs.writeFileSync(PREREG_FILE, JSON.stringify(prereg, null, 2));
}

const registered = JSON.parse(fs.readFileSync(PREREG_FILE, 'utf8'));
const specCheck = verifyRegisteredSpec({ registered, liveSpec: spec });

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const seriesBySymbol = {};
const updatedAtBySymbol = {};
const rawBars = {};
for (const sym of spec.universe) {
  const rows = db.prepare(`SELECT t, o, h, l, c, v, updated_at FROM candles_cache
    WHERE symbol = ? AND tf = ? ORDER BY t ASC`).all(sym, spec.tf);
  seriesBySymbol[sym] = rows.map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }));
  updatedAtBySymbol[sym] = rows.length ? Number(rows[rows.length - 1].updated_at) : null;
  const rawRow = db.prepare(`SELECT MAX(ts) mx, MAX(ingested_at) ing FROM raw_bars WHERE symbol = ? AND tf = ?`).get(sym, spec.tf);
  rawBars[sym] = rawRow?.mx ? new Date(Number(rawRow.mx)).toISOString() : null;
}
db.close();

const { freshness, continuity } = assessUniverseData({ seriesBySymbol, spec, now, updatedAtBySymbol });

let trades = [];
if (specCheck.ok && freshness.fresh && continuity.ok) {
  for (const sym of spec.universe) {
    trades.push(...simulateSymbol({ symbol: sym, candles: seriesBySymbol[sym], spec, now }));
  }
  trades.sort((a, b) => a.entryMs - b.entryMs || a.symbol.localeCompare(b.symbol));
}
const verdict = scoreGtcLedger({ trades, now, spec, freshness, continuity, specCheck });

let baselineBook = null;
if (fs.existsSync(BASE_JSON)) {
  try {
    const a = JSON.parse(fs.readFileSync(BASE_JSON, 'utf8'));
    baselineBook = {
      source: BASE_JSON,
      measuredAt: a.generatedAt,
      stateUpdatedAt: a.stateUpdatedAt,
      book: 'main_50k',
      initialUsd: a.bookTotals.initial,
      equityStoredUsd: a.bookTotals.equityStored,
      equityRawMarksUsd: a.bookTotals.equityRawMarks,
      reconciliationGapUsd: a.reconciliation.diffBook,
      closedTrades: a.closedStats.closedTotal,
      wins: a.closedStats.winsTotal,
      note: 'The forward ledger is standalone: it does not change or draw from main_50k.',
    };
  } catch { /* optional */ }
}

const costModel = resolveCostModel(engineCfg(spec, spec.universe[0]));
const ledger = {
  programme: 'Gann research programme - forward paper-test ledger',
  ledgerVersion: GTC_LEDGER_VERSION,
  candidateId: GTC_CANDIDATE_ID,
  generatedAt: new Date(now).toISOString(),
  preregistrationFile: PREREG_FILE,
  specHash,
  specCheck,
  spec,
  resolvedCosts: {
    venue: costModel.id,
    takerFeePct: +(costModel.takerFee * 100).toFixed(4),
    spreadBps: costModel.spreadBps,
    entrySlippageBps: spec.costs.entrySlippageBps,
    stopSlippageBps: spec.costs.stopSlippageBps,
    fundingRatePerDayPct: spec.costs.fundingRatePerDayPct,
    fundingChargedBothSides: true,
  },
  verdict,
  data: {
    source: spec.data.source,
    universe: spec.universe,
    freshness,
    continuity,
    rawBarsLastBar: rawBars,
    rawBarsNote: 'Ledger reads candles_cache, not raw_bars. raw_bars is stale until raw ingestion is scheduled in server/cron.',
  },
  baselineBook,
  noPromotion: 'No desk, no bot, no promotion, no queueing. Paper only.',
  trades: verdict.trades || [],
};
fs.writeFileSync(OUT_JSON, JSON.stringify(ledger, null, 2));

const m = verdict.metrics || {};
const lines = [
  '# Gann forward paper-test ledger — gann_time_cycle + volTarget (5 symbols, 1d)',
  '',
  'Paper only. Forward-test-only candidate. No desk, no bot, no promotion, no queueing.',
  `Generated: ${ledger.generatedAt}. Spec hash: ${specHash.slice(0, 16)}…`,
  `Pre-registration: \`${PREREG_FILE}\` (written once; never overwritten).`,
  `Spec check: ${specCheck.ok ? 'MATCH' : `MISMATCH (${specCheck.code})`}.`,
  '',
  '## Verdict',
  '',
  `- Status: **${verdict.status}**${verdict.reason ? ` — ${verdict.reason}` : ''}.`,
  `- Scored: ${verdict.scored ? 'yes' : 'no (refused)'}. Closed forward trades: ${m.closedTrades ?? trades.length}.`,
  m.closedTrades ? `- Net P&L after costs: **$${m.totalNetPnlUsd}** · win rate ${m.winRatePct}% · mean/trade $${m.meanNetPnlUsd} · one-sided t ${m.oneSidedTStat}.` : '- No closed forward trades yet.',
  '',
  '## Pre-registered rules (fixed)',
  '',
  `- Strategy: \`${spec.strategyId}\` with defaults from 90486dd: cycle ${spec.params.cycle}, mom ${spec.params.mom}, emaFast ${spec.params.emaFast}, emaSlow ${spec.params.emaSlow}, atrStop ${spec.params.atrStop}, rr ${spec.params.rr}; plus volTarget sizing.`,
  `- Universe: ${spec.universe.join(', ')} on ${spec.tf}; one position per symbol at a time.`,
  `- Entry: signal on the close of a closed bar (same shared signal path as the tournament: strategy positions + confirmBars 2, ER gate, trend gate 200 EMA, slope gate, regime gate); fill at the **next bar open** (no lookahead).`,
  `- Exit: ATR stop (atrStop × ATR14) and fixed ${spec.params.rr}R target, stop checked before target, gap-through stops fill at the open; breakeven at ${spec.execution.beAtR}R, Chandelier trail from ${spec.execution.trailFromR}R (trailAtr ${spec.execution.trailAtr}, trailR ${spec.execution.trailR}); flip/signal exits fill at the next bar open; no time stop.`,
  `- Sizing (volTarget): risk ${spec.sizing.riskPerTrade * 100}% of $${spec.sizing.capitalPerSymbolUsd} per-symbol cash × clamp(${spec.sizing.medianWindowBars}-bar median ATR% / current ATR%, ${spec.sizing.volScaleMin}, ${spec.sizing.volScaleMax}); stop distance = atrStop × ATR14; units capped by cash; lot rounding; no compounding beyond the per-symbol cash.`,
  `- Costs: realistic crypto venue — taker fee ${spec.costs.takerFeePct}% per side, half-spread ${spec.costs.halfSpreadBpsPerSide}bp per side, engine impact, entry slippage ${spec.costs.entrySlippageBps}bp, stop slippage ${spec.costs.stopSlippageBps}bp, funding ${spec.costs.fundingRatePerDayPct}%/day charged on both long and short.`,
  `- Start: entries only when the entry bar opens at/after **${new Date(spec.startTs).toISOString()}** (no backfill). Window end: ${new Date(spec.windowEndTs).toISOString()}.`,
  `- Data: \`candles_cache\` 1d for all 5 symbols, closed bars only; refused if any symbol is stale (cache update older than ${spec.data.staleAfterMs / 3600000}h or latest closed bar missing) or has more than ${spec.data.maxMissingBarsPerSymbol} missing bar in the forward window.`,
  '',
  '## Success and failure criteria (pre-registered)',
  '',
  `- PASS: closed trades >= ${spec.success.minClosedTrades}, total net P&L > $${spec.success.totalNetPnlGt}, mean net P&L > $${spec.success.meanNetPnlGt} per trade, one-sided t-stat >= ${spec.success.oneSidedTStatMin}.`,
  `- FAIL: closed trades >= ${spec.success.minClosedTrades} and total net P&L <= $${spec.failure.totalNetPnlLe}; OR hard stop: net P&L <= $${spec.failure.hardStopNetPnlLe} (${spec.failure.hardStopNetPnlPct}% of $${spec.failure.hardStopCapitalUsd}) after >= ${spec.failure.hardStopMinClosed} closed trades.`,
  '- INCONCLUSIVE: window ends with fewer than 30 closed trades → not proven.',
  '- REFUSED: stale data (refuse_stale), more than the allowed missing bars (refuse_gap), or live spec changed vs the registered hash (refuse_spec_mismatch) → no scoring.',
  '',
  '## Data freshness (at run)',
  '',
  ...spec.universe.map((sym) => {
    const f = freshness.perSymbol[sym];
    return `- ${sym}: ${f.barsClosed} closed bars, latest closed ${f.latestClosedBarAt}, cache updated ${f.cacheUpdatedAt}; fresh = **${f.fresh}** (${f.freshReason}); continuity ${f.continuityOk ? 'ok' : `FAIL (${f.continuityReason})`}.`;
  }),
  `- raw_bars (not used by ledger): not fresh — see \`rawBarsLastBar\` in the JSON report; ingestion is not scheduled in server/cron yet.`,
  '',
  '## Baseline paper-book truth (main_50k)',
  '',
  baselineBook
    ? `State updated ${baselineBook.stateUpdatedAt}: equity $${Number(baselineBook.equityStoredUsd).toFixed(2)} stored / $${Number(baselineBook.equityRawMarksUsd).toFixed(2)} raw marks vs $${Number(baselineBook.initialUsd).toFixed(2)}; reconciliation gap $${Number(baselineBook.reconciliationGapUsd).toFixed(2)}.`
    : '- baseline not available.',
  '',
  '## Forward trades',
  '',
  ledger.trades.length
    ? `Recorded ${ledger.trades.length} closed forward trade(s). First: ${ledger.trades[0].entryAt} ${ledger.trades[0].symbol} ${ledger.trades[0].dir > 0 ? 'long' : 'short'} @ ${ledger.trades[0].entry}, net $${ledger.trades[0].netPnlUsd}.`
    : 'None yet. The window starts at the first 1d bar that opens at or after the pre-registered start time.',
  '',
];
fs.writeFileSync(OUT_MD, lines.join('\n'));

console.log(JSON.stringify({
  generatedAt: ledger.generatedAt,
  status: verdict.status,
  reason: verdict.reason,
  scored: verdict.scored,
  specCheck,
  closedTrades: m.closedTrades ?? 0,
  freshness: freshness.fresh,
  freshnessReason: freshness.reason,
  continuity: continuity.ok,
  continuityReason: continuity.reason,
  latestClosedBars: Object.fromEntries(spec.universe.map((s) => [s, freshness.perSymbol[s].latestClosedBarAt])),
  specHash,
}, null, 1));
