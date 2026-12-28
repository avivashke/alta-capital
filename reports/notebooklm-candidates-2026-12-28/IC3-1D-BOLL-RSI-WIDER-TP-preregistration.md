# NotebookLM Candidate 4 — Daily Bollinger Lower-Band Re-Entry + RSI(14) Turn-Up with Upper-Band Target — pre-registration

Registered: 2026-12-28, written BEFORE any isolated backtest is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.

- **Ingested hypothesis ID:** `nlm_5d9bac2e_4` (`reports/a2-notebooklm-hypotheses-2026-12-27.json`)
- **Source basis:** `research/notebooklm/outbox/indicator-combos-candidate-hypotheses-2026-12-27.md` (IC3 open research thread). In Indicator-Combos Batch 1, IC3 on 4h BTC/ETH was the only setup to show a statistically significant entry-timing edge (`placebo p = 0.002`, `BH q = 0.010` on both symbols), yet failed net P&L after friction because the 4h mid-band exit was too tight relative to friction and adverse excursion. The outbox explicitly called for a separately pre-registered 1d wider-target test rather than re-tuning IC3 in place.
- **Non-duplication check:** Distinct from failed `IC3_BollingerRsiConfirm_{BTC,ETH}_4h` (different timeframe 1d vs 4h, wider upper-band exit vs mid-band exit, expanded 5-symbol family); distinct from failed `HM2_BollingerSnapback_{BTC,ETH}_1d` (which bought raw lower-band closes with no re-entry confirmation, no RSI turn-up, mid-band exit, under the 70% swing gate); distinct from FX `A2_AUDUSD_BOLL_1d`.

## Data and execution

- Source: `data/alta.db` `candles_cache`, read-only, `tf = '1d'`, closed bars only at run cut-off.
- Symbols (5-asset crypto family):
  - `BTCUSDT` (2017-08-17+, 6,785 bars)
  - `ETHUSDT` (2017-08-17+, 6,785 bars)
  - `BNBUSDT` (2017-11-06+, 4,807 bars)
  - `SOLUSDT` (2020-08-11+, 4,610 bars)
  - `LINKUSDT` (2018-10-05+, 5,908 bars)
- Friction (crypto standard): taker fee 5.5 bp per fill, half-spread 1 bp per fill, slippage 5 bp per fill, funding 0.01% per 8 h held. Notional $10,000 per trade; no compounding.
- Execution: indicators computed strictly on closed bars `<= i`; entry at open of bar `i + 1`. One open position per symbol at a time.
- Barriers active from entry bar; stop fills first if both hit in the same bar; gap fills at bar open.

## Frozen rules (single codified candidate, no parameter tuning)

- **Indicators (computed at close of bar `i`):**
  - Bollinger Bands `(20, 2.0)` on close: `BB_mid(i) = SMA(20)(i)`, `BB_upper(i) = BB_mid(i) + 2 × SD(20)(i)`, `BB_lower(i) = BB_mid(i) - 2 × SD(20)(i)`.
  - Wilder `RSI(14)(i)` on close.
  - Wilder `ATR(14)(i)`.
- **Entry signal (long only, on bar `i` close):**
  - `close(i - 1) < BB_lower(i - 1)` (prior bar closed outside lower band), AND
  - `close(i) > BB_lower(i)` (current bar re-enters strictly inside lower band), AND
  - `RSI(14)(i) > RSI(14)(i - 1)` (RSI turning up), AND
  - `RSI(14)(i - 1) < 40` (oversold momentum starting point).
  - Enter LONG at open of bar `i + 1`.
- **Explicit Stop-Loss construction (set at entry):**
  - Structural swing-low stop: `SL_raw = min(low(i), low(i - 1)) - 0.5 × ATR(14)(i)`.
  - Clamp risk distance `R = entry - SL` to `[1.0 × ATR(14)(i), 2.5 × ATR(14)(i)]`:
    `SL = entry - min(2.5 × ATR(14)(i), max(1.0 × ATR(14)(i), entry - SL_raw))`.
- **Explicit Take-Profit construction (set at entry):**
  - Fixed target at entry: `TP = min(BB_upper(i), entry + 3.0 × ATR(14)(i))`.
  - Reward-to-risk guard: skip trade if `TP - entry < 1.0 × R` (ensures positive skew / room above friction).
- **Time exit:** Close at open of bar `entryIdx + 15` if neither SL nor TP triggers.

## Family, placebo, gates

- **Family:** 5 tests (1 frozen rule × 5 crypto symbols). One Benjamini–Hochberg FDR correction at `α = 0.05`.
- **Placebo:** 500 seeded matched runs per symbol (same long side, same stop/target distance %, same bars held; random entry bar outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **short-term bottom line** (hit rate is NOT a criterion).
- **PASS only if ALL hold:** `trades >= 30` AND `net P&L > 0 after friction` AND `positive expectancy per trade` AND `placebo p <= 0.05` AND `BH q <= 0.05`.
- **Out-of-sample sanity check (reported alongside gate):** 60/40 chronological split must also be reported transparently (OOS net > 0 required for confidence before any owner approval of a ledger).
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), with `paperOnly=true`, `promotionAllowed=false`, `queueAllowed=false`. On FAIL: record and close without in-place tuning.
