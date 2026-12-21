# Gann forward paper-test ledger — BTCUSDT 4h cycle_49_type

Paper only. Forward-test-only candidate. No desk, no bot, no promotion, no queueing.
Generated: 2026-12-21T22:49:35.909Z. Spec hash: be50fc8d8b401c11…
Pre-registration: `reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json`.

## Verdict

- Status: **open** — forward window open; 0/30 closed trades recorded.
- Scored: yes. Closed forward trades: 0.
- No closed forward trades yet.

## Pre-registered rules (fixed)

- Candidate: BTCUSDT 4h `cycle_49_type` (family time); engine pass but BH FDR q = 0.11254 > 0.05 → not proven.
- Hypothesis: High-to-high and low-to-low turning points recur 49 calendar days after a confirmed pivot, within +/-2 bars.
- Pivots: causal detectMajorPivots lookback 12, confirmBars 12; cycle multiple 1..40; tolerance ±2 bars; pivots must be confirmed on or before the signal bar.
- Signal bar: first 4h bar opening inside the ±2-bar window of a projected target (pivot time + k × 49 days).
- Entry: open of the bar after the signal bar. Direction: pivot high → short; pivot low → long. One position at a time.
- Exit: open of the bar 12 bars (48h) after entry. No stops, no targets, no discretion.
- Start: entries only from bar open >= **2026-12-21T16:00:00.000Z** (no backfill). Window end: 2027-12-31T12:00:00.000Z.
- Price basis: `candles_cache` BTCUSDT 4h, closed bars only; ledger refuses to score stale or gapped bars.
- Sizing: fixed $10000 notional per trade, no compounding, standalone shadow book (does not touch main_50k).
- Costs: 5 bps fee + 5 bps slippage per side = **20 bps round trip** ($20.00 per trade). Funding is ignored and stated as a limit.

## Success and failure criteria (pre-registered)

- PASS: closed trades >= 30, total net P&L > $0, mean net P&L > $0 per trade, one-sided t-stat >= 1.7.
- FAIL: closed trades >= 30 and total net P&L <= $0; OR hard stop: net P&L <= $-1500 after >= 10 closed trades.
- INCONCLUSIVE: window ends with fewer than 30 closed trades → not proven.
- REFUSED: stale bars (latest closed bar older than the last closed 4h bar, or cache not updated within 6h) or more than 1 missing bar in the forward window → no scoring.

## Data freshness (at run)

- candles_cache: 16026 closed bars, latest closed bar open **2026-12-21T16:00:00.000Z**, cache updated 2026-12-21T22:40:17.599Z; fresh = **true** (ok).
- Continuity in forward window: expected 2, missing 1, ok = true.
- raw_bars (not used by ledger): last bar 2026-12-20T16:00:00.000Z, last ingested 2026-12-20T19:57:28.244Z (~30.83h stale). Cause: raw ingestion is a manual CLI, not scheduled in server/cron.

## Baseline paper-book truth (main_50k)

Measured from state updated 2026-12-21T13:20:27.733Z (source `reports/main50k-attribution-2026-12-21.json`).

- Baseline $50000.00. Equity **$49596.85** at stored marks / **$48920.12** at latest raw marks (net -403.15 / -1079.88).
- Realised after tax **+$464.78**; unrealised net of entry fees **$-867.93** at stored marks ($-1544.67 at raw marks).
- Fees $351.43, tax $154.93, modelled slippage $497.44. Closed trades 106, wins 30.
- Reconciliation gap: **$0.00** (merged position basis). Basis drift on BTCUSDT: $20.79 (lot-label allocation only, equity unaffected).
- Retention: existing 26 events (14 closes kept); 92 earlier closes not recoverable. New caps: main 2000 / strategy 600 / mirror 500 events.

## Proof blockers to fix next

- `reconciliation_resolved`: main_50k identity reconciles to $0 at 2026-12-21T13:20:27.733Z on merged position basis. The earlier ~$20.78 gap was an attribution-script error (track-lot entries vs merged average-cost entry, BTCUSDT BTCUSDT basis drift $20.79); equity was always exact.
- `trade_retention_history_lost`: New caps keep full history forward: main 2000 / strategy 600 / mirror 500 trade events. The current book keeps 26 events (14 closes); 92 earlier closes were trimmed under the old 25-event cap and are not backfilled.
- `raw_bars_stale`: raw_bars BTCUSDT 4h last bar 2026-12-20T16:00:00.000Z, last ingested 2026-12-20T19:57:28.244Z. raw ingestion is manual, not scheduled. Ledger uses candles_cache and refuses stale bars.
- `candidate_not_fdr_proven`: BTCUSDT 4h cycle_49_type q = 0.11254 > 0.05. Forward-test-only; no promotion, no queueing.
- `promotion_guard_not_restarted`: The fail-closed Gann strategy gate and promoteDryRuns proof/FDR guard take effect only after the next server restart (Antigravity lane). Server was not restarted.

## Forward trades

None yet. The window starts at the first 4h bar that opens at or after the pre-registered start time.
