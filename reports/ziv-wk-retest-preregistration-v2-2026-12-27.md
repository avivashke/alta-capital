# Pre-registration v2 (amendment) — ZIV_WK_RETEST

Registered: 2026-12-27, after the v1 run and BEFORE any v2 backtest. This amendment
exists because v1 contained an implementation defect, documented here. v1's evidence
(`reports/ziv-wk-retest-proof-2026-12-27.json`) stays on record as an implementation
failure, NOT as a strategy verdict: it produced 4 trades on SPY and 1 on QQQ, so no
performance conclusion was or could be drawn from it (placebo p = 1 by construction).

## The v1 defect

v1 operationalised "swing pivot" as a 2-week fractal. Measured on the data, fractal-2
pivot lows on weekly bars have a median spacing of 7 weeks — they are minor wiggles,
not the structures Ziv defines: in his own words a swing low is "a decline of several
weeks followed by a renewed rise", and the trend base is lows "at least 3–4 months
apart" (KB §3, §6; videos gnqz24XJUoM, PEe_L73vGMI). v1's spacing rule (≥13 weeks
between the last two pivot lows) applied to minor fractals held in only 7% of weeks
and strangled the funnel (SPY: 11 breakouts, 6 armed setups, 4 trades in 34 years) —
inconsistent with the method's own stated setup frequency.

## What changes in v2 (and only this)

1. **Pivot definition:** quarter-scale fractal — a pivot high/low is the extreme of a
   ±5-week window (11 weeks ≈ one quarter), usable from its confirmation week (i+5).
   Measured sample-size properties only (no P&L was inspected): SPY 102 major lows,
   median spacing 15 weeks; QQQ 89, median 13 weeks — consistent with his 3–4-month
   base. The ≥13-week spacing rule is unchanged.
2. **Universe:** SPY, QQQ, NVDA, AAPL, MSFT (the equity universe of the prior
   ZIV_*_1d family; the names Ziv analyses). Yahoo daily snapshots as in v1.
   Caveat recorded in advance: these are today's large caps analysed by Ziv; testing
   them over their full history carries survivorship bias, which the report must state.
3. **Family statistics:** 6 tests — one per symbol + one POOLED test (all symbols'
   trades combined). All 6 placebo p-values enter ONE Benjamini–Hochberg correction.
   The strategy-level verdict is the POOLED test; per-symbol verdicts are reported and
   registered individually. An MT5 demo export is prepared only if the POOLED test
   passes the full gate.

Everything else is identical to v1: weekly resample, breakout + ≥4 closes validity,
retest zone (low ≤ L×1.02, close ≥ L), entry at next week's open, stop = L − 1×ATR(14)w,
1:2 reward filter to the next older pivot high, max 2 attempts per level, structural
exit on weekly close below the last post-entry pivot low, stop exit intrabar at
min(open, stop), $10,000 notional, equity friction via `computeAssetTrade`, 500-run
shift placebo (3–6 weeks), 4-fold walk-forward, same gate classes and reporting
(bottom-line AND gann_swing, registry status by the registered class).

Any further change after the v2 run requires a v3 pre-registration.
