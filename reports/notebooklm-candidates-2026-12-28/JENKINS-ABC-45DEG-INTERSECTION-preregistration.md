# NotebookLM Candidate 2 — Jenkins Wave A-B-C 45° Diagonal & Harmonic Time-Price Intersection — pre-registration

Registered: 2026-12-28, written BEFORE any isolated backtest is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.

- **Ingested hypothesis ID:** `nlm_5d9bac2e_2` (`reports/a2-notebooklm-hypotheses-2026-12-27.json`)
- **Source basis:** Existing "שוק ההון" notebook inventory (`Michael S Jenkins Explains Gann's Time and Price Squared`, `Michael S Jenkins The Science of Numbers Forecasting the Stock Market`, `Gann Intraday Trading by Michael S Jenkins`) and repo implementation (`src/jenkins.js` `calculateJenkinsAnalysis`, `research/notebooklm/outbox/gann-full-doctrine-source-pack-2026-12-27/square-of-9-formulas.md`). Live NotebookLM query was blocked by Google sign-in redirect; rules are grounded strictly in the repo's frozen Jenkins A-B-C geometric engine.
- **Non-duplication check:** Not in `data/research/strategy-registry.json`, not in `data/forward-ledgers/`, not in `reports/a2-research-queue-status-2026-12-27.md`. Never tested in `gann_proof_rule_families` (which evaluated only calendar-day cycles and static Sq9/sqrt levels, with no wave-slope diagonal or intersection logic).

## Data and execution

- Source: `data/alta.db` `candles_cache`, read-only, `tf = '1d'`, closed bars only at run cut-off.
- Symbols (6-asset family):
  - US equities / ETFs: `SPY` (1993-01-29+), `QQQ` (1999-03-10+), `GLD` (2004-11-18+).
  - Commodities futures proxy: `GC=F` (2000-08-30+).
  - Crypto: `BTCUSDT` (2017-08-17+), `ETHUSDT` (2017-08-17+).
- Friction:
  - Equity / ETF model (`SPY`, `QQQ`, `GLD`): commission `max($1, min(shares × $0.005, value × 0.25%))`, spread 2 bp per fill, slippage 4 bp per fill. Notional $10,000, whole shares.
  - Futures proxy (`GC=F`): round-turn cost modeled conservatively at 2 bp spread + 4 bp slippage + $2.50 per side commission on $10,000 notional equivalent.
  - Crypto model (`BTCUSDT`, `ETHUSDT`): taker fee 5.5 bp per fill, half-spread 1 bp per fill, slippage 5 bp per fill, funding 0.01% per 8 h held. Notional $10,000.
- Execution: causal wave detection only (pivots A, B, C usable only after confirmation bar `knownIdx <= i`). Signal read at close of bar `i`; entry at open of bar `i + 1`. One open position per symbol; no compounding.
- Barriers active from entry bar; stop fills first if both hit in the same bar; gap fills at bar open.

## Frozen rules (single codified candidate, no parameter tuning)

1. **Causal Wave A-B-C detection:**
   - Identify alternating fractal swing pivots (lookback = 8 bars, confirmation = 4 bars).
   - A valid long wave `(A, B, C)` requires: `A` = confirmed swing low, `B` = next confirmed swing high (`t_B > t_A + 3`), `C` = next confirmed swing low (`t_C > t_B + 2`), impulse range `R_AB = P_B - P_A >= 3.0 × ATR(14)(t_B)`, and retracement `(P_B - P_C) / R_AB ∈ [0.382, 0.786]`.
   - A valid short wave `(A, B, C)` is the exact mirror (`A` = high, `B` = low, `C` = high, `R_AB = P_A - P_B >= 3.0 × ATR(14)(t_B)`, retracement `(P_C - P_B) / R_AB ∈ [0.382, 0.786]`).
   - Wave `(A, B, C)` becomes active strictly on bar `t_C + 4` (confirmation of `C`).
2. **Jenkins 45° base slope and harmonic projections (`calculateJenkinsAnalysis`):**
   - Base 45° slope: `s = R_AB / (t_B - t_A)`.
   - Horizontal harmonic levels from `C`:
     - `H_50 = P_C + dir × 0.50 × R_AB`
     - `H_100 = P_C + dir × 1.00 × R_AB` (wave equality)
     - `H_1618 = P_C + dir × 1.618 × R_AB`
     - where `dir = +1` (long wave) or `-1` (short wave).
   - Counter-trend 45° diagonal from `B`: `D_B(t) = P_B - dir × s × (t - t_B)`.
   - Vertical time-price intersection of `D_B(t)` with `H_50`: `t_int = round(t_B + |P_B - H_50| / s)`.
   - Time cap from `C`-diagonal meeting `H_1618`: `t_cap = round(t_C + |H_1618 - P_C| / s)`.
3. **Entry signal (on bar `i` close, `i >= t_C + 4`):**
   - Bar `i` falls within `[t_int - 2, t_int + 2]` (time-price intersection window).
   - Price remains uninvalidated beyond `C` (`low(i) > P_C` for long; `high(i) < P_C` for short).
   - Price closes across `D_B(i)` in the `A → B` direction: `close(i) > D_B(i)` for long (`close(i) < D_B(i)` for short).
   - Enter in direction `dir` at open of bar `i + 1`. At most one trade per `(A, B, C)` wave.
4. **Explicit Stop-Loss construction (set at entry):**
   - Long: `SL = P_C - 0.5 × ATR(14)(i)`.
   - Short: `SL = P_C + 0.5 × ATR(14)(i)`.
   - Risk distance `R = |entry - SL|`. Guard: skip trade if `R < 0.5 × ATR(14)(i)` or `R > 2.5 × ATR(14)(i)`.
5. **Explicit Take-Profit construction (set at entry):**
   - Primary structural target: `H_100` (100% wave equality `P_C + dir × R_AB`), capped at `entry + dir × 3.0 × R`.
   - Minimum reward-to-risk guard: skip trade if `|TP - entry| < 1.2 × R`.
6. **Time exit:** Close at the open of bar `min(t_cap, entryIdx + 20)` if neither SL nor TP has triggered.

## Family, placebo, gates

- **Family:** 6 tests (1 frozen rule × 6 symbols). One Benjamini–Hochberg FDR correction at `α = 0.05`.
- **Placebo:** 500 seeded matched runs per symbol (same side distribution, stop/target distance %, bars held; random entry bar outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **Gann/swing**.
- **PASS only if ALL hold:** `trades >= 30` AND `hit rate >= 0.70` AND `net P&L > 0 after friction` AND `placebo p <= 0.05` AND `BH q <= 0.05`.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), with `paperOnly=true`, `promotionAllowed=false`, `queueAllowed=false`. On FAIL: record and close without in-place tuning.
