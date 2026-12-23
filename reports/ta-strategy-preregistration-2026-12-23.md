# TA strategy research — pre-registration

Date registered: 2026-12-23 (written BEFORE any test of these rules)
Scope: six simple, well-known technical-analysis strategies. Paper only. No live change.

## 1. Data

- Source: `raw_bars` table in `data/alta.db` (SQLite). Read-only use.
- Symbols: BTCUSDT, ETHUSDT.
- Timeframes: 4h and 1d.
- History available at registration: 4h from 2024-09-08T12:00Z; 1d from 2017-08-17T00:00Z.
- Snapshot cut-off: the test run records a cut-off time in its JSON evidence. Only bars that are fully closed at that cut-off are used. The open (partial) bar is never used.
- Friction data: `src/fee_schedule.js` crypto model (taker fee 0.055% per fill, spread 2 bps, slippage 5 bps per fill, funding 0.01% per 8 h on open notional).

## 2. Fixed rules (no parameter search)

All parameters are the values below. No parameter is tuned. No extra variant is added after the results are seen.

Common execution rules (all six):
- A signal is read on the close of bar i. The fill is at the open of bar i+1, after the friction below.
- Position size: $10,000 notional per trade. One position at a time per symbol and timeframe. No compounding.
- Friction per fill = taker fee + slippage + half spread (from the model above). Funding is charged per bar held.
- Indicators come from `src/indicators.js`. A trade may open only when all indicators it uses are defined.

### C1 — EMA trend (EMA20/EMA50 cross, EMA200 filter)
- Entry (long): EMA20 crosses above EMA50 on bar i, AND close(i) > EMA200(i).
- Exit: EMA20 crosses below EMA50.
- Long only.
- Symbols × timeframes: BTC 4h, ETH 4h, BTC 1d, ETH 1d.

### C2 — Donchian breakout (Turtle-style, ATR stop)
- Entry (long): close(i) > highest high of the previous 20 bars (bars i-20 … i-1).
- Exit: close(i) < lowest low of the previous 10 bars (bars i-10 … i-1).
- Stop: entry price − 2 × ATR(14) at entry. Stop fill = min(open, stop) if the bar's low reaches the stop.
- Long only.
- Symbols × timeframes: BTC 1d, ETH 1d, BTC 4h, ETH 4h.

### C3 — RSI mean reversion in an uptrend
- Entry (long): RSI(14)(i) < 30, AND close(i) > EMA200(i).
- Exit: RSI(14)(i) > 55.
- Long only.
- Symbols × timeframes: BTC 4h, ETH 4h.

### C4 — Supertrend (10, 3.0), flips
- Entry: Supertrend direction flips to up → open long; flips to down → open short.
- Exit: the opposite flip closes the open position and opens the reverse position (stop-and-reverse). No flat periods after the first entry.
- Long and short (flips are two-sided by definition).
- Symbols × timeframes: BTC 4h, ETH 4h.

### C5 — MACD (12, 26, 9) histogram sign flip with EMA200 trend filter
- Entry (long): histogram crosses from ≤ 0 to > 0 on bar i, AND close(i) > EMA200(i).
- Exit: histogram crosses from ≥ 0 to < 0.
- Long only.
- Symbols × timeframes: BTC 1d, ETH 1d.

### C6 — Bollinger (20, 2.0) mean reversion in a range regime
- Regime: ADX(14)(i) < 20 is required for entry.
- Entry (long): close(i) ≤ lower band(i), AND ADX(14)(i) < 20.
- Exit: close(i) ≥ middle band(i).
- Long only.
- Symbols × timeframes: BTC 4h, ETH 4h.

## 3. Test family (multiple testing)

- The family = all 16 (candidate, symbol, timeframe) tests above: C1 ×4, C2 ×4, C3 ×2, C4 ×2, C5 ×2, C6 ×2.
- All 16 p-values go into ONE Benjamini–Hochberg correction. The q-value is taken over the whole family. No sub-family is corrected separately.
- FDR level α = 0.05.

## 4. Walk-forward and placebo

- Walk-forward: no parameter is fitted, so every bar after indicator warm-up is out-of-sample by construction. The usable history is split into 4 consecutive folds of equal bar count. Results are reported per fold and in total.
- Placebo (matched random-entry control): for each real test, draw 500 placebo runs (fixed seed = 20261223). Each placebo run keeps:
  - the same number of trades,
  - the same side,
  - the same holding length in bars for each trade,
  - the same entry size and friction,
  - and draws each entry bar uniformly from bars where the candidate's own filters hold (for C4, from all bars).
- Placebo p-value = (1 + number of placebo runs with total net P&L ≥ real total net P&L) / (1 + 500). One-sided.

## 5. Pass / fail rule (pre-registered)

A test is PASS only if ALL hold:
1. At least 30 closed trades in total across all folds.
2. Total net P&L after friction > 0.
3. BH q-value (over the 16-test family) ≤ 0.05.

Otherwise FAIL. Reported for information: trade count per fold, hit rate, max drawdown, profit factor, placebo comparison.

## 6. Promotion (forward paper ledger)

A PASS test is promoted to a forward paper ledger with the same rules, $10,000 notional shadow book, and friction. Promotion PASS criteria (forward): 30+ closed trades, net > 0, one-sided t ≥ 1.70 on per-trade net P&L.

No live trading. The live Nostro desk, main_50k and the cost-to-risk gate are not changed.
