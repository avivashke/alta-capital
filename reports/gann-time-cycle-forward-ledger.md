# Gann forward paper-test ledger — gann_time_cycle + volTarget (5 symbols, 1d)

Paper only. Forward-test-only candidate. No desk, no bot, no promotion, no queueing.
Generated: 2026-12-21T22:48:36.840Z. Spec hash: bc0ac7adfa5cbcd0…
Pre-registration: `reports/gann-time-cycle-forward-ledger-prereg-2026-12-21.json` (written once; never overwritten).
Spec check: MATCH.

## Verdict

- Status: **open** — forward window open; 0/30 closed trades recorded.
- Scored: yes. Closed forward trades: 0.
- No closed forward trades yet.

## Pre-registered rules (fixed)

- Strategy: `gann_time_cycle` with defaults from 90486dd: cycle 191, mom 18, emaFast 18, emaSlow 77, atrStop 2.4, rr 2.7; plus volTarget sizing.
- Universe: AVAXUSDT, BNBUSDT, BTCUSDT, ETHUSDT, SOLUSDT on 1d; one position per symbol at a time.
- Entry: signal on the close of a closed bar (same shared signal path as the tournament: strategy positions + confirmBars 2, ER gate, trend gate 200 EMA, slope gate, regime gate); fill at the **next bar open** (no lookahead).
- Exit: ATR stop (atrStop × ATR14) and fixed 2.7R target, stop checked before target, gap-through stops fill at the open; breakeven at 1.4R, Chandelier trail from 2R (trailAtr 1.6, trailR 0.9); flip/signal exits fill at the next bar open; no time stop.
- Sizing (volTarget): risk 1.5% of $25000 per-symbol cash × clamp(60-bar median ATR% / current ATR%, 0.45, 1.5); stop distance = atrStop × ATR14; units capped by cash; lot rounding; no compounding beyond the per-symbol cash.
- Costs: realistic crypto venue — taker fee 0.055% per side, half-spread 1bp per side, engine impact, entry slippage 4bp, stop slippage 10bp, funding 0.025%/day charged on both long and short.
- Start: entries only when the entry bar opens at/after **2026-12-22T00:00:00.000Z** (no backfill). Window end: 2027-12-31T00:00:00.000Z.
- Data: `candles_cache` 1d for all 5 symbols, closed bars only; refused if any symbol is stale (cache update older than 30h or latest closed bar missing) or has more than 1 missing bar in the forward window.

## Success and failure criteria (pre-registered)

- PASS: closed trades >= 30, total net P&L > $0, mean net P&L > $0 per trade, one-sided t-stat >= 1.7.
- FAIL: closed trades >= 30 and total net P&L <= $0; OR hard stop: net P&L <= $-12500 (-10% of $125000) after >= 10 closed trades.
- INCONCLUSIVE: window ends with fewer than 30 closed trades → not proven.
- REFUSED: stale data (refuse_stale), more than the allowed missing bars (refuse_gap), or live spec changed vs the registered hash (refuse_spec_mismatch) → no scoring.

## Data freshness (at run)

- AVAXUSDT: 2281 closed bars, latest closed 2026-12-20T00:00:00.000Z, cache updated 2026-12-21T21:34:08.601Z; fresh = **true** (ok); continuity ok.
- BNBUSDT: 3332 closed bars, latest closed 2026-12-20T00:00:00.000Z, cache updated 2026-12-21T22:46:55.501Z; fresh = **true** (ok); continuity ok.
- BTCUSDT: 3413 closed bars, latest closed 2026-12-20T00:00:00.000Z, cache updated 2026-12-21T22:19:42.118Z; fresh = **true** (ok); continuity ok.
- ETHUSDT: 3413 closed bars, latest closed 2026-12-20T00:00:00.000Z, cache updated 2026-12-21T22:46:39.278Z; fresh = **true** (ok); continuity ok.
- SOLUSDT: 2323 closed bars, latest closed 2026-12-20T00:00:00.000Z, cache updated 2026-12-21T22:30:52.242Z; fresh = **true** (ok); continuity ok.
- raw_bars (not used by ledger): not fresh — see `rawBarsLastBar` in the JSON report; ingestion is not scheduled in server/cron yet.

## Baseline paper-book truth (main_50k)

State updated 2026-12-21T13:20:27.733Z: equity $49596.85 stored / $48920.12 raw marks vs $50000.00; reconciliation gap $0.00.

## Forward trades

None yet. The window starts at the first 1d bar that opens at or after the pre-registered start time.
