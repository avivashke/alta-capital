# Indicator-combination setups — pre-registration (2026-12-27)

Owner directive (Aviv, 27 Dec 2026 15:37 IST): add a standard indicator layer
to Alta Capital, show indicators on the chart, and build a research module
that tests recommended indicator-combination setups ("setups") through the
existing proof gate — a "super-trader brain" that manages research by
indicators and their combinations. This document freezes the first batch
BEFORE any backtest is run. Paper only. No parameter fitting: every fold is
out-of-sample by construction.

## What already exists (not re-tested here)

The 2026-12-23 TA programme (reports/ta-strategy-preregistration-2026-12-23.md)
already tested, as candidates C1–C6: EMA20/50 cross + EMA200 filter (C1),
Donchian breakout + fixed ATR stop (C2), RSI oversold entry/exit + EMA200 (C3),
Supertrend flips (C4), MACD histogram flip + EMA200 filter (C5), Bollinger
mean-reversion + ADX<20 regime (C6). The 20 desk-engine strategies are live
paper desks, not gated specs. The five setups below are deliberately distinct
from C1–C6 in entry logic, regime filter, or stop construction.

## Family: indicator_combos · gateClass: short_term (bottom-line gate)

Universe: raw_bars (closed bars only), crypto cost model from
src/fee_schedule.js, notional $10,000 per trade — identical to the TA proof
engine (scripts/ta_proof_engine.mjs), whose machinery this batch reuses
unchanged: walk-forward folds (src/gann_proof_engine.js splitWalkForward),
shift-placebo (500 runs, same side and hold length, entry shifted 3–6 bars,
kept inside the same fold when possible), Benjamini–Hochberg across the whole
family at alpha 0.05.

### Gate (per series, ALL must hold for PASS)

- total net P/L after friction > 0
- out-of-sample net (folds 2–5) > 0
- trades >= 30
- placebo p <= 0.05
- BH-adjusted q <= 0.05 (family = the 10 series below)

Hit rate is reported, never gated (short-term family policy). PASS makes a
series eligible for a forward paper ledger; FAIL is recorded with reasons and
gets no forward slot. Every stop below is strategy-built at entry from
ATR(14) (atrAt/stopAt in the simulator), satisfying the owner's SL/TP rule;
the exit rule is the setup's target logic.

## The batch (frozen)

All setups long-only, matching the C-family convention.

### IC1 — TrendPullbackRSI · 1d · BTCUSDT, ETHUSDT
Regime: close > EMA200 AND EMA50 > EMA200.
Entry: RSI(14) crosses up through 45 (prev < 45, now >= 45) while regime holds.
Exit: RSI(14) > 70, or close < EMA50.
Stop: entry − 2.0 × ATR(14) at entry.
Distinct from C3: pullback-continuation entry at 45 (not deep-oversold 30),
profit-target exit at 70, ATR stop (C3 had none).

### IC2 — MacdAdxRegime · 4h · BTCUSDT, ETHUSDT
Entry: MACD(12,26,9) line crosses above signal AND ADX(14) > 25.
Exit: MACD line crosses below signal, or ADX(14) < 20.
Stop: entry − 2.0 × ATR(14) at entry.
Distinct from C5: ADX regime filter instead of EMA200, line/signal cross
instead of histogram flip, 4h instead of 1d, ATR stop (C5 had none).

### IC3 — BollingerRsiConfirm · 4h · BTCUSDT, ETHUSDT
Entry: close crosses back inside the lower Bollinger(20,2) band
(prev close < lower, now close >= lower) AND RSI(14) is rising
(RSI > prev RSI) with RSI < 45 (momentum confirmation of the turn).
Exit: close >= Bollinger mid band, or RSI(14) > 65.
Stop: entry − 1.5 × ATR(14) at entry.
Distinct from C6: entry on band re-entry with RSI confirmation (C6 entered
on the band touch itself), no ADX<20 regime requirement, ATR stop (C6 had none).

### IC4 — StochTrendPullback · 1d · BTCUSDT, ETHUSDT
Regime: close > EMA200.
Entry: Stochastic(14,3,3) %K crosses above %D while %K < 20.
Exit: %K crosses below %D while %K > 80, or close < EMA200.
Stop: entry − 2.0 × ATR(14) at entry.
No stochastic spec exists anywhere in Alta's gated programmes.

### IC5 — AdxDonchianBreakout · 1d · BTCUSDT, ETHUSDT
Entry: close > Donchian(20) upper AND ADX(14) > 25.
Exit: close < Donchian(10) lower.
Stop: trailing — highest high since entry − 3.0 × ATR(14) at entry.
Distinct from C2: ADX trend-strength filter and a trailing stop
(C2 used a fixed 2×ATR stop and no regime filter).

Family size for BH: 10 series (5 setups × 2 symbols).
Evidence: reports/indicator-combos-proof-2026-12-27.json (+ .md summary).
Runner: scripts/indicator_combos_proof.mjs.
