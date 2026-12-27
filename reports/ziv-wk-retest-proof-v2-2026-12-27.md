# ZIV_WK_RETEST — proof run v2 (2026-12-27)

Pre-registration: `reports/ziv-wk-retest-preregistration-v2-2026-12-27.md (amends v1)`. Paper only. promotionAllowed=false.

| Test | n | Hit | Net $ | OOS net $ | Expectancy $ | PF | MaxDD $ | Placebo p | BH q | Bottom-line | gann_swing gate |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ZIV_WK_RETEST_SPY | 9 | 0.444 | 4004.08 | 4385.87 | 444.9 | 2.568 | 1115.67 | 1 | 1 | FAIL | FAIL |
| ZIV_WK_RETEST_QQQ | 3 | 0.333 | -917.11 | -559.91 | -305.7 | 0.114 | 917.11 | 0.94212 | 1 | FAIL | FAIL |
| ZIV_WK_RETEST_NVDA | 2 | 0 | -1531.61 | -184.91 | -765.81 | 0 | 1531.61 | 0.56088 | 1 | FAIL | FAIL |
| ZIV_WK_RETEST_AAPL | 9 | 0.333 | 44196.06 | 4946.73 | 4910.67 | 7.095 | 3667.22 | 0.998 | 1 | FAIL | FAIL |
| ZIV_WK_RETEST_MSFT | 4 | 0.75 | 54202.08 | 21436.57 | 13550.52 | 82.842 | 662.28 | 1 | 1 | FAIL | FAIL |
| ZIV_WK_RETEST_POOLED | 27 | 0.407 | 99953.5 | 30024.35 | 3701.98 | 8.669 | 5277.11 | 1 | 1 | FAIL | FAIL |

Registry status follows the registered family class gate (gann_swing). The bottom-line
column is reported because Ziv's own stated expectancy model is ~40% hit rate at >=1:2 R:R;
the tension is recorded, not resolved by picking the friendlier gate.

## Addendum — interpretation (2026-12-27, after the run)

Verdict: FAIL under both gate formulations, for every test including the pooled one.
The failure is threefold and each leg is independent:

1. Sample size: the system as Ziv defines it trades rarely — 27 pooled trades over
   up to 46 years of data (per symbol 2–9). n < 30 everywhere. This is a property of
   the method (weekly timeframe, patience-first), not of the test window.
2. Placebo: the shift-placebo (entries shifted 3–6 weeks, same hold length) matches or
   beats the real system everywhere (pooled placebo mean +$139,580 vs real +$99,954,
   p = 1). With multi-year holds in secularly rising names, the placebo says the
   returns are explained by "being long these names for long stretches", not by the
   setup timing. The profit concentration confirms it: AAPL + MSFT long holds supply
   about 98% of the pooled net, in a universe chosen from today's winners
   (survivorship-prone by construction, as pre-registered).
3. Hit rate 0.407 pooled vs the 0.70 required by the registered gann_swing class.
   Note the tension recorded in the pre-registration: 0.407 is almost exactly Ziv's
   own stated expectancy model (~40% at >= 1:2). The method is internally consistent;
   it simply does not clear Alta's gate, and its economics are unproven against the
   placebo. SPY alone (the least survivorship-prone test): 9 trades, hit 0.444,
   net +$4,004, placebo mean +$9,677 > real — same conclusion.

Consequence per gate policy: no forward ledger, no MT5 demo export. The spec is
closed as registered; reviving it requires a new pre-registration (e.g. a broader
point-in-time universe to fix both n and survivorship, or the Darvas-box setup,
which is the other fully-defined setup in the KB) — not a parameter change.
