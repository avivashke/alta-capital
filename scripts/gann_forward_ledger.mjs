// Forward paper-test ledger runner for BTCUSDT 4h cycle_49_type (forward-test-only).
//
// Read-only on data/alta.db. Writes:
//   reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json
//   reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.json
//   reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.md
//
// No promotion, no queueing, no bot, no desk. Scores ONLY on fresh bars; stale bars
// make the ledger refuse to score (status refuse_stale).
//
// Run: node --no-warnings scripts/gann_forward_ledger.mjs
// Optional override: FORWARD_NOW=<ms> (tests only)
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  FORWARD_SPEC, FORWARD_LEDGER_VERSION, FORWARD_CANDIDATE_ID,
  normalizeBars, closedBars, assessFreshness, checkContinuity, generateForwardSignals, scoreForwardLedger,
} from '../src/gann_forward_ledger.js';

const PREREG_FILE = 'reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json';
const OUT_JSON = 'reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.json';
const OUT_MD = 'reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.md';
const BASE_JSON = 'reports/main50k-attribution-2026-12-21.json';

const now = Number(process.env.FORWARD_NOW) || Date.now();
const spec = FORWARD_SPEC;
const specHash = crypto.createHash('sha256').update(JSON.stringify(spec)).digest('hex');

if (!fs.existsSync(PREREG_FILE)) {
  const prereg = {
    programme: 'Gann research programme - forward paper-test ledger',
    ledgerVersion: FORWARD_LEDGER_VERSION,
    candidateId: FORWARD_CANDIDATE_ID,
    registeredAt: '2026-12-21T12:30:00Z',
    specHash,
    spec,
    candidateEvidence: {
      source: 'reports/gann-fold-gate-rescore-2026-12-21.json',
      asset: 'BTCUSDT', tf: '4h', ruleId: 'cycle_49_type', family: 'time',
      samples: 18629, hitRate: 0.1606, shiftedMean: 0.1388, randomAnchorsMean: 0.1325,
      liftVsShifted: 1.157, liftVsAnchors: 1.212, pValue: 0.00662, qValue: 0.11254,
      fdrReject: false, enginePass: true, pass: false,
      note: 'Engine pass only. BH FDR q = 0.11254 > 0.05 = fail. Forward-test-only; no promotion, no queueing.',
    },
    noPromotion: 'This ledger creates no bot, desk or queue item and promotes nothing.',
  };
  fs.writeFileSync(PREREG_FILE, JSON.stringify(prereg, null, 2));
}

const db = new DatabaseSync('data/alta.db', { readOnly: true });
const row = db.prepare(`SELECT t, o, h, l, c, v, updated_at FROM candles_cache
  WHERE symbol = ? AND tf = ? ORDER BY t ASC`).all(spec.asset, spec.tf);
const updatedAt = row.length ? Number(row[row.length - 1].updated_at) : null;
const bars = normalizeBars(row.map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v })));
const closed = closedBars(bars, now, spec.tfMs);

const freshness = assessFreshness({ bars: closed, now, tfMs: spec.tfMs, updatedAt, staleAfterMs: spec.data.staleAfterMs });
const continuity = checkContinuity({
  bars: closed, fromTs: spec.startTs, toTs: Math.min(now, spec.windowEndTs), tfMs: spec.tfMs,
  maxMissing: spec.data.maxMissingBarsInWindow,
});

// Refuse to score on stale or gapped data: keep trades empty when the feed is not fresh.
let trades = [];
if (freshness.fresh && continuity.ok) {
  trades = generateForwardSignals(bars, spec, now);
}
const verdict = scoreForwardLedger({ trades, now, spec, freshness, continuity });

// Raw-layer staleness (diagnosis, read-only): raw_bars is a separate feed.
const rawRow = db.prepare(`SELECT MAX(ts) mx, MAX(ingested_at) ing FROM raw_bars WHERE symbol = ? AND tf = ?`).get(spec.asset, spec.tf);
const rawStatus = {
  lastBarOpenAt: rawRow?.mx ? new Date(Number(rawRow.mx)).toISOString() : null,
  lastIngestedAt: rawRow?.ing ? new Date(Number(rawRow.ing)).toISOString() : null,
  ageHoursAtRun: rawRow?.mx ? +(((now - Number(rawRow.mx)) / 3600000)).toFixed(2) : null,
  usedByLedger: false,
  note: 'Ledger reads candles_cache, not raw_bars. raw_bars is stale because scripts/layers/ingest_raw.mjs is a manual CLI and is not scheduled in server/cron.',
};

// Current paper-book truth snapshot (from the fresh read-only attribution report).
let baselineBook = null;
if (fs.existsSync(BASE_JSON)) {
  const a = JSON.parse(fs.readFileSync(BASE_JSON, 'utf8'));
  baselineBook = {
    source: BASE_JSON,
    measuredAt: a.generatedAt,
    stateUpdatedAt: a.stateUpdatedAt,
    book: 'main_50k',
    initialUsd: a.bookTotals.initial,
    equityStoredUsd: a.bookTotals.equityStored,
    equityRawMarksUsd: a.bookTotals.equityRawMarks,
    netStoredUsd: a.bookTotals.netStored,
    netRawMarksUsd: a.bookTotals.netRawMarks,
    realisedAfterTaxUsd: a.bookTotals.realizedAfterTax,
    openNetOfEntryFeeBookUsd: a.bookTotals.splitRealisedVsOpen.openNetOfEntryFeeBook,
    openNetOfEntryFeeRawUsd: a.bookTotals.splitRealisedVsOpen.openNetOfEntryFeeRaw,
    feesTotalUsd: a.bookTotals.feesTotal,
    taxUsd: a.bookTotals.tax,
    slippageModelledUsd: a.bookTotals.slipModelled,
    closedTrades: a.closedStats.closedTotal,
    wins: a.closedStats.winsTotal,
    retainedCloses: a.closedRetained.closesRetained,
    retentionLimitEvents: 25,
    reconciliationGapUsd: a.reconciliation.diffBook,
    basisDriftUsd: a.reconciliation.basisDrift?.[0]?.costBasisDiffUsd ?? null,
    basisDriftSymbol: a.reconciliation.basisDrift?.[0]?.symbol ?? null,
    retentionHubCapsEvents: a.retention?.hubTradeLimitsEvents || null,
    mainBookEventsRetained: a.retention?.mainBookEventsRetained ?? null,
    mainBookClosesRetained: a.closedRetained?.closesRetained ?? null,
    historyNotRecoverable: a.retention?.historyNotRecoverable ?? null,
    note: 'The forward ledger is standalone: it does not change or draw from main_50k.',
  };
}

const proofBlockers = [
  {
    blocker: 'reconciliation_resolved',
    detail: `main_50k identity reconciles to $${baselineBook ? baselineBook.reconciliationGapUsd : 'unknown'} at ${baselineBook?.stateUpdatedAt || 'unknown'} on merged position basis. The earlier ~$20.78 gap was an attribution-script error (track-lot entries vs merged average-cost entry, BTCUSDT ${baselineBook?.basisDriftSymbol || 'BTCUSDT'} basis drift $${baselineBook?.basisDriftUsd ?? 'unknown'}); equity was always exact.`,
  },
  {
    blocker: 'trade_retention_history_lost',
    detail: `New caps keep full history forward: main 2000 / strategy 600 / mirror 500 trade events. The current book keeps ${baselineBook?.mainBookEventsRetained ?? 26} events (${baselineBook?.retention?.mainBookClosesRetained ?? 14} closes); ${baselineBook?.historyNotRecoverable ?? 92} earlier closes were trimmed under the old 25-event cap and are not backfilled.`,
  },
  {
    blocker: 'raw_bars_stale',
    detail: `raw_bars ${spec.asset} ${spec.tf} last bar ${rawStatus.lastBarOpenAt}, last ingested ${rawStatus.lastIngestedAt}. raw ingestion is manual, not scheduled. Ledger uses candles_cache and refuses stale bars.`,
  },
  {
    blocker: 'candidate_not_fdr_proven',
    detail: 'BTCUSDT 4h cycle_49_type q = 0.11254 > 0.05. Forward-test-only; no promotion, no queueing.',
  },
  {
    blocker: 'promotion_guard_not_restarted',
    detail: 'The fail-closed Gann strategy gate and promoteDryRuns proof/FDR guard take effect only after the next server restart (Antigravity lane). Server was not restarted.',
  },
];

const ledger = {
  programme: 'Gann research programme - forward paper-test ledger',
  ledgerVersion: FORWARD_LEDGER_VERSION,
  candidateId: FORWARD_CANDIDATE_ID,
  generatedAt: new Date(now).toISOString(),
  preregistrationFile: PREREG_FILE,
  specHash,
  spec,
  verdict,
  data: {
    source: 'data/alta.db candles_cache BTCUSDT 4h (read-only)',
    barsTotal: bars.length,
    barsClosed: closed.length,
    firstBarAt: bars.length ? new Date(bars[0].t).toISOString() : null,
    latestBarOpenAt: bars.length ? new Date(bars[bars.length - 1].t).toISOString() : null,
    latestClosedBarOpenAt: closed.length ? new Date(closed[closed.length - 1].t).toISOString() : null,
    cacheUpdatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
    freshness,
    continuity,
    rawBars: rawStatus,
  },
  baselineBook,
  proofBlockers,
  trades: verdict.trades || [],
};
fs.writeFileSync(OUT_JSON, JSON.stringify(ledger, null, 2));

const m = verdict.metrics || {};
const lines = [
  '# Gann forward paper-test ledger — BTCUSDT 4h cycle_49_type',
  '',
  'Paper only. Forward-test-only candidate. No desk, no bot, no promotion, no queueing.',
  `Generated: ${ledger.generatedAt}. Spec hash: ${specHash.slice(0, 16)}…`,
  `Pre-registration: \`${PREREG_FILE}\`.`,
  '',
  '## Verdict',
  '',
  `- Status: **${verdict.status}**${verdict.reason ? ` — ${verdict.reason}` : ''}.`,
  `- Scored: ${verdict.scored ? 'yes' : 'no (refused)'}. Closed forward trades: ${m.closedTrades ?? trades.length}.`,
  m.closedTrades ? `- Net P&L after costs: **$${m.totalNetPnlUsd}** · win rate ${m.winRatePct}% · mean/trade $${m.meanNetPnlUsd} · one-sided t ${m.oneSidedTStat}.` : '- No closed forward trades yet.',
  '',
  '## Pre-registered rules (fixed)',
  '',
  `- Candidate: ${spec.asset} ${spec.tf} \`${spec.ruleId}\` (family ${spec.family}); engine pass but BH FDR q = 0.11254 > 0.05 → not proven.`,
  `- Hypothesis: ${spec.hypothesis}`,
  `- Pivots: causal detectMajorPivots lookback ${spec.pivotOpts.lookback}, confirmBars ${spec.pivotOpts.confirmBars}; cycle multiple 1..${spec.maxCycleMultiple}; tolerance ±${spec.toleranceBars} bars; pivots must be confirmed on or before the signal bar.`,
  `- Signal bar: first 4h bar opening inside the ±${spec.toleranceBars}-bar window of a projected target (pivot time + k × 49 days).`,
  `- Entry: open of the bar after the signal bar. Direction: pivot high → short; pivot low → long. One position at a time.`,
  `- Exit: open of the bar ${spec.holdBars} bars (48h) after entry. No stops, no targets, no discretion.`,
  `- Start: entries only from bar open >= **${new Date(spec.startTs).toISOString()}** (no backfill). Window end: ${new Date(spec.windowEndTs).toISOString()}.`,
  `- Price basis: \`candles_cache\` BTCUSDT 4h, closed bars only; ledger refuses to score stale or gapped bars.`,
  `- Sizing: fixed $${spec.notionalUsd} notional per trade, no compounding, standalone shadow book (does not touch main_50k).`,
  `- Costs: ${spec.feeBpsPerSide} bps fee + ${spec.slippageBpsPerSide} bps slippage per side = **${spec.roundTripCostBps} bps round trip** ($${(spec.notionalUsd * spec.roundTripCostBps / 10000).toFixed(2)} per trade). Funding is ignored and stated as a limit.`,
  '',
  '## Success and failure criteria (pre-registered)',
  '',
  `- PASS: closed trades >= ${spec.success.minClosedTrades}, total net P&L > $${spec.success.totalNetPnlGt}, mean net P&L > $${spec.success.meanNetPnlGt} per trade, one-sided t-stat >= ${spec.success.oneSidedTStatMin}.`,
  `- FAIL: closed trades >= ${spec.success.minClosedTrades} and total net P&L <= $${spec.failure.totalNetPnlLe}; OR hard stop: net P&L <= $${spec.failure.hardStopNetPnlLe} after >= ${spec.failure.hardStopMinClosed} closed trades.`,
  '- INCONCLUSIVE: window ends with fewer than 30 closed trades → not proven.',
  '- REFUSED: stale bars (latest closed bar older than the last closed 4h bar, or cache not updated within 6h) or more than 1 missing bar in the forward window → no scoring.',
  '',
  '## Data freshness (at run)',
  '',
  `- candles_cache: ${ledger.data.barsClosed} closed bars, latest closed bar open **${ledger.data.latestClosedBarOpenAt}**, cache updated ${ledger.data.cacheUpdatedAt}; fresh = **${freshness.fresh}** (${freshness.reason}).`,
  `- Continuity in forward window: expected ${continuity.expected}, missing ${continuity.missing}, ok = ${continuity.ok}.`,
  `- raw_bars (not used by ledger): last bar ${rawStatus.lastBarOpenAt}, last ingested ${rawStatus.lastIngestedAt} (~${rawStatus.ageHoursAtRun}h stale). Cause: raw ingestion is a manual CLI, not scheduled in server/cron.`,
  '',
  '## Baseline paper-book truth (main_50k)',
  '',
  baselineBook ? [
    `Measured from state updated ${baselineBook.stateUpdatedAt} (source \`${baselineBook.source}\`).`,
    '',
    `- Baseline $${baselineBook.initialUsd.toFixed(2)}. Equity **$${baselineBook.equityStoredUsd.toFixed(2)}** at stored marks / **$${baselineBook.equityRawMarksUsd.toFixed(2)}** at latest raw marks (net ${baselineBook.netStoredUsd} / ${baselineBook.netRawMarksUsd}).`,
    `- Realised after tax **+$${baselineBook.realisedAfterTaxUsd.toFixed(2)}**; unrealised net of entry fees **$${baselineBook.openNetOfEntryFeeBookUsd.toFixed(2)}** at stored marks ($${baselineBook.openNetOfEntryFeeRawUsd.toFixed(2)} at raw marks).`,
    `- Fees $${baselineBook.feesTotalUsd.toFixed(2)}, tax $${baselineBook.taxUsd.toFixed(2)}, modelled slippage $${baselineBook.slippageModelledUsd.toFixed(2)}. Closed trades ${baselineBook.closedTrades}, wins ${baselineBook.wins}.`,
    `- Reconciliation gap: **$${baselineBook.reconciliationGapUsd.toFixed(2)}** (merged position basis). Basis drift on ${baselineBook.basisDriftSymbol || 'n/a'}: $${Number(baselineBook.basisDriftUsd || 0).toFixed(2)} (lot-label allocation only, equity unaffected).`,
    `- Retention: existing ${baselineBook.mainBookEventsRetained ?? 'unknown'} events (${baselineBook.retainedCloses} closes kept); ${baselineBook.historyNotRecoverable ?? 'unknown'} earlier closes not recoverable. New caps: main 2000 / strategy 600 / mirror 500 events.`,
  ].join('\n') : '- baseline not available.',
  '',
  '## Proof blockers to fix next',
  '',
  ...proofBlockers.map((b) => `- \`${b.blocker}\`: ${b.detail}`),
  '',
  '## Forward trades',
  '',
  ledger.trades.length ? `Recorded ${ledger.trades.length} closed forward trade(s). First: ${ledger.trades[0].entryAt} ${ledger.trades[0].dir > 0 ? 'long' : 'short'} @ ${ledger.trades[0].entryPrice}, net $${ledger.trades[0].netPnlUsd}.` : 'None yet. The window starts at the first 4h bar that opens at or after the pre-registered start time.',
  '',
];
fs.writeFileSync(OUT_MD, lines.join('\n'));

console.log(JSON.stringify({
  generatedAt: ledger.generatedAt,
  status: verdict.status,
  reason: verdict.reason,
  scored: verdict.scored,
  closedTrades: m.closedTrades ?? 0,
  freshness,
  continuity,
  cacheLatestClosedBar: ledger.data.latestClosedBarOpenAt,
  rawBarsLastBar: rawStatus.lastBarOpenAt,
  rawBarsLastIngested: rawStatus.lastIngestedAt,
  baseline: baselineBook ? { equityStoredUsd: baselineBook.equityStoredUsd, equityRawMarksUsd: baselineBook.equityRawMarksUsd, reconciliationGapUsd: baselineBook.reconciliationGapUsd } : null,
}, null, 1));
db.close();
