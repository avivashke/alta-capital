# NotebookLM Candidate 3 — W.D. Gann Two-Point Square-of-9 + Range-Eighths Confluence Swing — pre-registration

Registered: 2026-12-28, written BEFORE any isolated backtest is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.

- **Ingested hypothesis ID:** `nlm_5d9bac2e_3` (`reports/a2-notebooklm-hypotheses-2026-12-27.json`)
- **Source basis:** Existing "שוק ההון" notebook inventory (`wdgannbook_copy.pdf`, `gann indicator script sq9.txt`, `Cosmic Secrets_Russall Smith.pdf`) and repo implementation (`src/gann_square9.js` `square9FromTwoPoints` + `rangeEighths`, `research/notebooklm/outbox/gann-full-doctrine-source-pack-2026-12-27/square-of-9-formulas.md`). Live NotebookLM query was blocked by Google sign-in redirect; rules are grounded strictly in the repo's frozen Gann formulas.
- **Non-duplication check:** Not in `data/research/strategy-registry.json`, not in `data/forward-ledgers/`, not in `reports/a2-research-queue-status-2026-12-27.md`. Distinct from `gann_proof_rule_families` (which tested single-anchor `sq9_45..360` with zero range-division clustering, zero trend filter, and no rejection close) and distinct from `gannalyst_course_rules` (existing candidate entry for Gannalyst course notes).

## Data and execution

- Source: `data/alta.db` `candles_cache`, read-only, `tf = '1d'`, closed bars only at run cut-off.
- Symbols (7-asset family):
  - US equities / ETFs: `SPY` (1993-01-29+), `QQQ` (1999-03-10+), `AAPL` (1980-12-12+), `MSFT` (1986-03-13+), `GLD` (2004-11-18+).
  - Crypto: `BTCUSDT` (2017-08-17+), `ETHUSDT` (2017-08-17+).
- Friction:
  - Equity / ETF model (`SPY`, `QQQ`, `AAPL`, `MSFT`, `GLD`): commission `max($1, min(shares × $0.005, value × 0.25%))`, spread 2 bp per fill, slippage 4 bp per fill. Notional $10,000, whole shares.
  - Crypto model (`BTCUSDT`, `ETHUSDT`): taker fee 5.5 bp per fill, half-spread 1 bp per fill, slippage 5 bp per fill, funding 0.01% per 8 h held. Notional $10,000.
- Execution: signal evaluated strictly at close of bar `i` using causal swings only; entry at open of bar `i + 1`. One open position per symbol; no compounding.
- Barriers active from entry bar; stop fills first if both hit in the same bar; gap fills at bar open.

## Frozen rules (single codified candidate, no parameter tuning)

1. **Causal major swing `(H, L)`:**
   - Identify confirmed major swing highs and swing lows with lookback = 15 bars, confirmation = 5 bars (`knownIdx = pivotIdx + 5`).
   - Take the most recent confirmed pair `(H, L)` whose range satisfies `H - L >= 4.0 × ATR(14)(i)`.
   - Last completed swing direction: UP if `t_H > t_L`, DOWN if `t_L > t_H`.
2. **Strong Range Eighths (`rangeEighths(H, L)`):**
   - Compute strong Gann divisions of `[L, H]`: `1/3` (33.3%), `3/8` (37.5%), `4/8` (50.0%), `5/8` (62.5%), `2/3` (66.7%).
3. **Two-Point Square-of-9 levels (`square9FromTwoPoints(H, L)`):**
   - Downward levels from `H`: `(sqrt(H) - deg / 180)^2` for `deg ∈ {45, 90, 135, 180, 225, 270, 315, 360}`.
   - Upward levels from `L`: `(sqrt(L) + deg / 180)^2` for `deg ∈ {45, 90, 135, 180, 225, 270, 315, 360}`.
4. **Confluence cluster definition:**
   - A **Confluence Cluster `Z`** exists whenever a strong Range Eighth `E` and any Two-Point Sq9 level `Q` lie within `|E - Q| <= 0.30 × ATR(14)(i)`. Set `Z = (E + Q) / 2` and record its parent eighth index.
5. **Regime & Entry signal (on bar `i` close):**
   - **Long:** Last completed swing is UP (`t_H > t_L`) AND `close(i) > EMA(200)(i)` AND bar `i` tests cluster `Z` from above (`low(i) <= Z + 0.20 × ATR(14)(i)` AND `low(i) >= Z - 0.75 × ATR(14)(i)`) AND prints a bullish rejection close (`close(i) > Z` AND `close(i) > open(i)`) → enter LONG at open of bar `i + 1`.
   - **Short:** Last completed swing is DOWN (`t_L > t_H`) AND `close(i) < EMA(200)(i)` AND bar `i` tests cluster `Z` from below (`high(i) >= Z - 0.20 × ATR(14)(i)` AND `high(i) <= Z + 0.75 × ATR(14)(i)`) AND prints a bearish rejection close (`close(i) < Z` AND `close(i) < open(i)`) → enter SHORT at open of bar `i + 1`.
   - At most one trade per `(H, L, Z)` cluster.
6. **Explicit Stop-Loss construction (set at entry):**
   - Long: `SL = min(low(i), Z) - 0.75 × ATR(14)(i)`.
   - Short: `SL = max(high(i), Z) + 0.75 × ATR(14)(i)`.
   - Risk distance `R = |entry - SL|`. Guard: skip trade if `R < 0.5 × ATR(14)(i)` or `R > 2.5 × ATR(14)(i)`.
7. **Explicit Take-Profit construction (set at entry):**
   - Long: target the next higher major Range Eighth (`6/8` if cluster is at `1/3`, `3/8`, or `4/8`; `7/8` if cluster is at `5/8` or `2/3`), clamped to `[entry + 1.5 × R, entry + 3.0 × R]`.
   - Short: target the next lower major Range Eighth (`2/8` if cluster is at `2/3`, `5/8`, or `4/8`; `1/8` if cluster is at `3/8` or `1/3`), clamped to `[entry - 3.0 × R, entry - 1.5 × R]`.
8. **Time exit:** Close at the open of bar `entryIdx + 15` if neither SL nor TP triggers.

## Family, placebo, gates

- **Family:** 7 tests (1 frozen rule × 7 symbols). One Benjamini–Hochberg FDR correction at `α = 0.05`.
- **Placebo:** 500 seeded matched runs per symbol (same side distribution, stop/target distance %, bars held; random entry bar outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **Gann/swing**.
- **PASS only if ALL hold:** `trades >= 30` AND `hit rate >= 0.70` AND `net P&L > 0 after friction` AND `placebo p <= 0.05` AND `BH q <= 0.05`.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), with `paperOnly=true`, `promotionAllowed=false`, `queueAllowed=false`. On FAIL: record and close without in-place tuning.
