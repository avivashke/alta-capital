# Candidate Hypotheses — Indicator-Combination Programme, Batch 1 (27 Dec 2026)

> **ALL ITEMS ARE CANDIDATES — NOT PROOF.** They enter Alta's standard gate flow only (pre-register → backtest with real friction → placebo + BH FDR → on pass only, forward paper ledger, promotionAllowed=false). Paper only. Nothing here authorizes live trading.

Context: owner directive (Aviv, 27 Dec 2026) — a standard indicator layer for Alta plus a research module that tests recommended indicator-combination setups. Batch 1 was pre-registered BEFORE running: `reports/indicator-combos-preregistration-2026-12-27.md`. Results: `reports/indicator-combos-proof-2026-12-27.json` / `.md`. All 10 series FAILED the gate; the honest per-setup findings below are what the notebook should retain.

## IC1 — Trend pullback (EMA50>EMA200 regime, RSI cross up through 45)
**Claim:** In an established uptrend, buying the RSI pullback reset (cross up through 45) with a 2×ATR stop earns positive expectancy after friction on daily crypto bars.
**Result:** FAILED both symbols. BTC 85 trades, net −$6,511, placebo p 0.878; ETH 68 trades, net +$753 total but OOS −$3,579, p 0.715. The entries carry no timing edge over shifted entries.
**Falsifier (met):** net ≤ 0 after friction / OOS ≤ 0 / placebo indistinguishable.

## IC2 — MACD cross with ADX>25 regime filter (4h)
**Claim:** Filtering MACD line/signal crosses to trending regimes (ADX>25) removes the chop losses that kill plain MACD systems.
**Result:** FAILED both symbols, decisively: BTC 93 trades net −$4,983 (p 1.0); ETH 80 trades net −$2,867 (p 1.0). The ADX filter did not rescue the MACD cross at 4h on these books.

## IC3 — Bollinger lower-band re-entry with RSI confirmation (4h) — TIMING EDGE, FRICTION LOSS
**Claim:** Entering only when price re-enters the lower Bollinger band with RSI turning up (instead of touching the band) times mean-reversion entries better than chance.
**Result:** FAILED the gate on both symbols — but this is the batch's one real signal: placebo p = 0.002 and BH q = 0.010 on BOTH BTC (114 trades) and ETH (111 trades), i.e. the real entries beat shifted entries clearly; yet total net after friction is still negative (BTC −$1,686 with OOS +$632; ETH −$2,605). Timing edge exists; the edge is smaller than friction + adverse excursion at 4h with the frozen exits.
**Candidate follow-up (NOT authorized by this batch):** a separately pre-registered variant may test whether a wider target (upper band instead of mid) or a 1d timeframe lets the same entry timing clear friction. Do not re-tune this spec in place.

## IC4 — Stochastic oversold cross inside an EMA200 uptrend (1d)
**Claim:** %K/%D crosses from below 20, restricted to EMA200 uptrends, catch pullback ends with positive expectancy.
**Result:** FAILED both symbols: too few trades (BTC 16, ETH 12 — below the n≥30 floor) and negative nets (−$3,851 / −$8,713). The frozen form is too rare and too weak on daily crypto.

## IC5 — Donchian breakout with ADX>25 and a 3×ATR trailing stop (1d)
**Claim:** Adding a trend-strength filter and a trailing stop improves the classic Donchian breakout (Alta's C2) enough to clear friction.
**Result:** FAILED both symbols: BTC 54 trades net −$7,128 (p 1.0); ETH 53 trades net −$2,437 (p 1.0). Neither the ADX filter nor the trailing stop rescued the breakout on this universe.

## Standing conclusion for the notebook
Classic indicator combinations, in their textbook forms, do not clear Alta's friction + placebo + FDR gate on BTC/ETH 4h–1d. The single thread worth a future pre-registered look is IC3's entry-timing edge (Bollinger re-entry + RSI confirmation), which beat the placebo on both symbols while still losing money after friction.
