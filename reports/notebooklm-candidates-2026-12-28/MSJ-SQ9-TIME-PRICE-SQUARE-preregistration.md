# NotebookLM Candidate 1 — MSJ_GannSQ9 Price-Time Square-Out Reversal — pre-registration

Registered: 2026-12-28, written BEFORE any isolated backtest is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.

- **Ingested hypothesis ID:** `nlm_5d9bac2e_1` (`reports/a2-notebooklm-hypotheses-2026-12-27.json`)
- **Source basis:** Existing "שוק ההון" notebook inventory (`704383405-Day-Trading-For-50-Years-Michael-S-Jenkins.pdf`, `Michael S Jenkins Explains Gann's Time and Price Squared`, `gann indicator script sq9.txt`) and repo formula reference (`research/notebooklm/outbox/gann-full-doctrine-source-pack-2026-12-27/square-of-9-formulas.md`, `src/gann.js` `computeMsjSq9Analysis`). Live NotebookLM query was blocked by Google sign-in redirect; rules are grounded strictly in the repo's frozen MSJ formulas.
- **Non-duplication check:** Not in `data/research/strategy-registry.json`, not in `data/forward-ledgers/`, not in `reports/a2-research-queue-status-2026-12-27.md`. Distinct from failed `gann_proof_rule_families` (which tested calendar-day cycles alone and unconfirmed single-pivot Sq9 price fades alone, never dual-axis `√P` trading-bar time square-out combined with cardinal Sq9 price confluence and reversal confirmation).

## Data and execution

- Source: `data/alta.db` `candles_cache`, read-only, `tf = '1d'`, closed bars only at run cut-off.
- Symbols (6-asset family):
  - US equities / ETFs: `SPY` (1993-01-29+), `QQQ` (1999-03-10+), `AAPL` (1980-12-12+), `GLD` (2004-11-18+).
  - Crypto: `BTCUSDT` (2017-08-17+), `ETHUSDT` (2017-08-17+).
- Friction:
  - Equity / ETF model (`SPY`, `QQQ`, `AAPL`, `GLD`): commission `max($1, min(shares × $0.005, value × 0.25%))`, spread 2 bp per fill, slippage 4 bp per fill. Notional $10,000, whole shares `floor(10000 / entry)`.
  - Crypto model (`BTCUSDT`, `ETHUSDT`): taker fee 5.5 bp per fill, half-spread 1 bp per fill, slippage 5 bp per fill, funding 0.01% per 8 h held. Notional $10,000, fractional units.
- Execution: signal evaluated strictly at close of bar `i` using causal pivots only (`knownIdx <= i`); entry at open of bar `i + 1`. One open position per symbol at a time; no compounding.
- Barriers active from entry bar; if both stop and target are touched within the same bar, stop fills first (conservative); gap past stop or target fills at the bar open.

## Frozen rules (single codified candidate, no parameter tuning)

1. **Causal anchor pivots:** Detect swing highs and swing lows using causal lookback = 10 bars and confirmation = 5 bars (`pivotIdx` is usable only for bars `i >= pivotIdx + 5`). Track the 6 most recent confirmed pivots (3 highs, 3 lows).
2. **MSJ price normalization (`computeMsjSq9Analysis`):**
   - Scale `S` is fixed deterministically per asset price magnitude at anchor `P0`: `S = 10^(floor(log10(P0)) - 2)` when `P0 >= 1000` (e.g. `BTCUSDT`, `ETHUSDT` normalized into `[100, 1000)`), and `S = 1` when `P0 < 1000` (`SPY`, `QQQ`, `AAPL`, `GLD`).
   - `normVal = P0 / S`; `sqrtVal = sqrt(normVal)`.
3. **Time square-out window (MSJ `√P` trading-bar rule):**
   - For each active confirmed anchor `P0` at `t0`, compute target trading-bar offsets `T_m = round(sqrtVal × 0.71 × m)` for `m ∈ {0.5, 1.0, 2.0}`.
   - Bar `i` is in an active **time square-out window** if `|(i - t0) - T_m| <= 2` bars for at least one active anchor and multiplier `m`.
4. **Cardinal Square-of-9 price level:**
   - For that same active anchor `P0`, compute cardinal Sq9 levels:
     - `P_up(deg) = (sqrtVal + deg / 180)^2 × S`
     - `P_dn(deg) = (sqrtVal - deg / 180)^2 × S` (when `sqrtVal - deg / 180 > 0`)
     - with `deg ∈ {90, 180, 270, 360}`.
5. **Dual-axis entry signal (on bar `i` close):**
   - **Long:** Bar `i` is in `P0`'s time square-out window AND `low(i) <= L + 0.25 × ATR(14)(i)` AND `low(i) >= L - 0.75 × ATR(14)(i)` for a cardinal level `L` from `P0` AND `close(i) > L` AND `close(i) > open(i)` (bullish reversal close holding support) → enter LONG at open of bar `i + 1`.
   - **Short:** Bar `i` is in `P0`'s time square-out window AND `high(i) >= L - 0.25 × ATR(14)(i)` AND `high(i) <= L + 0.75 × ATR(14)(i)` for a cardinal level `L` from `P0` AND `close(i) < L` AND `close(i) < open(i)` (bearish reversal close rejecting resistance) → enter SHORT at open of bar `i + 1`.
   - If multiple anchors fire on the same bar, take the anchor whose level `L` is nearest `close(i)`.
6. **Explicit Stop-Loss construction (set at entry):**
   - Long: `SL = min(low(i), L) - 0.5 × ATR(14)(i)`.
   - Short: `SL = max(high(i), L) + 0.5 × ATR(14)(i)`.
   - Risk distance `R = |entry - SL|`. Guard: skip trade if `R < 0.5 × ATR(14)(i)` or `R > 2.0 × ATR(14)(i)`.
7. **Explicit Take-Profit construction (set at entry):**
   - Next cardinal 90° Sq9 step in the trade direction from `L`: `L_next = (sqrt(L / S) ± 90 / 180)^2 × S`.
   - Clamp `TP` to at most `entry ± 2.5 × R` (`min(L_next, entry + 2.5R)` for long; `max(L_next, entry - 2.5R)` for short).
   - Minimum reward-to-risk guard: skip trade if `|TP - entry| < 1.5 × R`.
8. **Time exit:** If neither SL nor TP triggers, close at the open of bar `entryIdx + 15`.

## Family, placebo, gates

- **Family:** 6 tests (1 frozen rule × 6 symbols). One Benjamini–Hochberg FDR correction at `α = 0.05`.
- **Placebo:** 500 seeded matched runs per symbol (same side distribution, same stop/target distance %, same max-hold bars; random non-overlapping entry bar outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **Gann/swing**.
- **PASS only if ALL hold:** `trades >= 30` AND `hit rate >= 0.70` AND `net P&L > 0 after friction` AND `placebo p <= 0.05` AND `BH q <= 0.05`.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), with `paperOnly=true`, `promotionAllowed=false`, `queueAllowed=false`. On FAIL: record and close without in-place tuning.
