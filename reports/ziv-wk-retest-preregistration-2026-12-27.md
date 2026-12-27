# Pre-registration — ZIV_WK_RETEST (Ziv Hakshorian weekly retest system)

Registered: 2026-12-27, BEFORE the backtest run. No parameter below was tuned; every
parameter is either Ziv's own stated number or a declared operationalisation of his
words (marked ◆). Source of the method: the full teaching corpus of the Cycles Trading
YouTube channel, synthesised in `~/workspace/research_notes/ziv-hakshorian/METHOD-KB.md`
(video IDs cited there). Paper only.

## Relation to prior work

The registry already holds family `ZIV_*_1d` ("cyclic pullback", daily, built from public
method summaries) — all seven FAILED the gate. This spec is a different system: it is
derived from Ziv's own academy/crash-course corpus and runs on the WEEKLY timeframe,
which he defines as the only decision timeframe ("the daily chart is noise" for stops).
It is not a re-run of the failed daily specs.

## 1. Data

- Source: Yahoo Finance daily bars (same `fetchYahooDaily` feed as the asset-TA ledgers),
  snapshotted at run time into `data/raw/ziv/<SYM>_1d.json`; the snapshot hash and bar
  counts are recorded in the evidence JSON.
- Symbols: SPY, QQQ (his index focus; the asset-TA universe). Long only.
- Bars are resampled to WEEKLY (ISO week, Monday-anchored, OHLC aggregate). The final
  partial week is dropped. Only closed weeks are used.

## 2. Fixed rules (no parameter search)

Common: signal read on the close of week i; fill at the open of week i+1. $10,000
notional per trade (Alta convention). One position at a time per symbol. Friction =
the equity venue model of `computeAssetTrade` (commission $0.005/share, min $1/order;
spread 2 bps/side; slippage 4 bps/side). Primary P&L = netPnlUsd (pre-tax, as in the
asset-TA gate audit); after-tax is reported alongside.

Graph definitions (◆ operationalisations of his chart language):
- ◆ Pivot high/low: fractal with 2 weeks each side (bar's high/low is the extreme of
  the 5-week window, first occurrence wins ties); a pivot is usable only from its
  confirmation week (i+2) onward — no lookahead.
- ◆ ATR: Wilder ATR(14) on weekly bars.

Setup (all conditions on closed weekly bars):
1. Trend: the last two confirmed pivot highs are rising AND the last two confirmed
   pivot lows are rising, AND the two pivot lows are ≥ 13 weeks apart (his "lows on a
   base of at least 3–4 months"). [KB §3]
2. Resistance L = the most recent confirmed pivot high. Breakout = a weekly close
   above L after a close at/below L, while the trend condition holds.
3. Validity: at least 4 consecutive weekly closes above L after the breakout
   (his "4–5 weekly candles"; the lower bound is used). [KB §4.1]
4. Retest entry: the first week after validity whose low ≤ L × 1.02 (price returns to
   the zone) AND whose close ≥ L (support holds). Signal at that week's close.
   ◆ The 2% zone width operationalises "returns to the level area"; his stated entry
   price is ≈1% above the level.
5. Stop (fixed at entry): stop = L − 1 × ATR(14) weekly at the signal week
   (his binding formula). [KB §5.1] Require L × 1.01 > stop, else skip.
6. Reward filter: if an older confirmed pivot high exists above L, require
   (that high − L×1.01) ≥ 2 × (L×1.01 − stop) (his minimum 1:2 to next resistance).
   If none exists ("open skies"), the setup passes this filter. [KB §4.5]
7. At most 2 entries off the same level L (his max-2-attempts rule). A new resistance
   level resets the counter.

Exit (first that fires):
- Stop: a week whose low ≤ stop → exit that week at min(open, stop).
- ◆ Structure: a weekly CLOSE below the most recent pivot low confirmed after entry
  → exit at the next week's open. (His trailing rule is "exit on break of the last
  weekly low"; the close-based trigger follows the one place he specifies a close
  [BxU463WI14M]; the 3%-vs-5% buffer conflict in his videos is NOT resolved by
  inventing a midpoint — the buffer is set to 0 and the conflict is recorded.)
- End of data: exit at the last close, flagged `eod`.

Explicitly NOT implemented (recorded as gaps, not silently dropped): the demand-zone
Fibonacci level (UNDEFINED in his teaching), the confluence score as a hard filter
(UNDEFINED threshold), partial profit-taking (no single rule stated), the Gann turn-date
layer (date formula not disclosed in the videos), Darvas boxes (a separate setup,
specified in the KB, not in this spec).

## 3. Test family and statistics

- Family = 2 tests: ZIV_WK_RETEST on SPY and on QQQ. Both placebo p-values go into ONE
  Benjamini–Hochberg correction (α = 0.05).
- Walk-forward: `splitWalkForward` (4 folds); OOS net = folds 2–4 (engine convention).
  No parameter is fitted, so every week after warm-up is out-of-sample by construction.
- Placebo: 500 runs per test, fixed seed (PROOF_DEFAULTS.seed ^ hashSeed(test:symbol)).
  Each placebo keeps the same number of trades, side and holding length in weeks; each
  entry is shifted by 3–6 weeks either way, kept inside the same fold when possible —
  the ta_proof_engine convention.
- Reported per test: trades n, hit rate, net P&L (total + OOS), expectancy, profit
  factor, max drawdown, placebo p, BH q, per-fold nets, full trade list.

## 4. Pass / fail (Alta gate policy, as registered for family ziv_cycles)

- gateClass `gann_swing`: hit ≥ 0.70 + net > 0 after friction + placebo p ≤ 0.05 +
  BH q ≤ 0.05 + n ≥ 30.
- The bottom-line criteria (net > 0 + positive expectancy + p + q + n, the
  `short_term` class form) are ALSO reported, because Ziv's own stated expectancy
  model is ~40% hit rate at ≥1:2 R:R — the classification tension is recorded in the
  report, not resolved by quietly picking the friendlier gate. Registry status
  follows the registered class gate.
- A pass is required before any forward ledger or MT5 demo export exists. A fail is
  final for this spec as registered; any change requires a NEW pre-registration.
