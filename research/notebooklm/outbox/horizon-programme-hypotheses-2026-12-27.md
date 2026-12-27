# Horizon Programme — candidate hypotheses (2026-12-27)

Source: Alta Horizon Programme batch run, evidence `reports/horizon-programme-proof-2026-12-27.json`. Paper only.

These are CANDIDATE hypotheses for the gated research pipeline, filed to the existing "שוק ההון" notebook outbox. A backtest PASS is a hypothesis, not proof — the forward paper ledger is the arbiter. A FAIL closes the hypothesis as stated; any revival requires a NEW pre-registration, never an in-place re-tune.

## HS1_EmaFastCrossRsi_BTC_1h (short, 1h) — FAIL
- Setup: EMA(9/21) cross + EMA200 regime + RSI<70 veto, 1.5xATR stop.
- Result: trades 43, net $-954.19 after friction, hit 0.163, expectancy $-22.19, placebo p 1, BH q 1.
- Hypothesis closed: total net <= 0 after friction; expectancy <= 0; placebo p 1 > 0.05; BH q 1 > 0.05.

## HS1_EmaFastCrossRsi_ETH_1h (short, 1h) — FAIL
- Setup: EMA(9/21) cross + EMA200 regime + RSI<70 veto, 1.5xATR stop.
- Result: trades 58, net $371.18 after friction, hit 0.19, expectancy $6.4, placebo p 1, BH q 1.
- Hypothesis closed: placebo p 1 > 0.05; BH q 1 > 0.05.

## HS2_SqueezeBreakout_BTC_1h (short, 1h) — FAIL
- Setup: Bollinger squeeze (bandwidth < trailing-100 20th pct) breakout above upper band, exit mid band, 1.5xATR stop.
- Result: trades 40, net $-297.82 after friction, hit 0.3, expectancy $-7.45, placebo p 1, BH q 1.
- Hypothesis closed: total net <= 0 after friction; expectancy <= 0; placebo p 1 > 0.05; BH q 1 > 0.05.

## HS2_SqueezeBreakout_ETH_1h (short, 1h) — FAIL
- Setup: Bollinger squeeze (bandwidth < trailing-100 20th pct) breakout above upper band, exit mid band, 1.5xATR stop.
- Result: trades 38, net $-794.68 after friction, hit 0.237, expectancy $-20.91, placebo p 1, BH q 1.
- Hypothesis closed: total net <= 0 after friction; expectancy <= 0; placebo p 1 > 0.05; BH q 1 > 0.05.

## HS3_ConnorsRsi2_BTC_4h (short, 4h) — FAIL
- Setup: Connors RSI(2)<10 above EMA200, exit close>EMA(5) or RSI(2)>70, 2xATR stop.
- Result: trades 95, net $-2722.45 after friction, hit 0.558, expectancy $-28.66, placebo p 0.00599, BH q 0.03594.
- Hypothesis (closed as stated; one open thread): entry timing beat the placebo (p 0.00599, q 0.03594) yet the setup lost money after friction (total net <= 0 after friction; expectancy <= 0). A different timeframe/target would be a NEW pre-registration, not a re-tune of this one.

## HS3_ConnorsRsi2_ETH_4h (short, 4h) — FAIL
- Setup: Connors RSI(2)<10 above EMA200, exit close>EMA(5) or RSI(2)>70, 2xATR stop.
- Result: trades 106, net $-4629.63 after friction, hit 0.594, expectancy $-43.68, placebo p 0.01198, BH q 0.03594.
- Hypothesis (closed as stated; one open thread): entry timing beat the placebo (p 0.01198, q 0.03594) yet the setup lost money after friction (total net <= 0 after friction; expectancy <= 0). A different timeframe/target would be a NEW pre-registration, not a re-tune of this one.

## HM1_Rsi2AltSwing_SOL_1d (medium, 1d) — FAIL
- Setup: RSI(2)<10 above EMA200, exit close>EMA(5) or 10 bars, 2xATR stop (swing gate).
- Result: trades 49, net $-3278.17 after friction, hit 0.571, expectancy $-66.9, placebo p 0.13373, BH q 0.13373.
- Hypothesis closed: hit 0.571 < 0.70; total net <= 0 after friction; placebo p 0.13373 > 0.05; BH q 0.13373 > 0.05.

## HM1_Rsi2AltSwing_BNB_1d (medium, 1d) — PASS
- Setup: RSI(2)<10 above EMA200, exit close>EMA(5) or 10 bars, 2xATR stop (swing gate).
- Result: trades 77, net $10434.11 after friction, hit 0.727, expectancy $135.51, placebo p 0.002, BH q 0.004.
- Hypothesis: the setup has a real, monetisable edge on this universe/timeframe. Falsifier: its forward paper ledger is net-negative after 30 closed trades.

## HM2_BollingerSnapback_BTC_1d (medium, 1d) — FAIL
- Setup: Close below Bollinger(20,2) lower band, exit mid band or 10 bars, 1.5xATR stop (swing gate).
- Result: trades 100, net $-12642.72 after friction, hit 0.36, expectancy $-126.43, placebo p 0.00399, BH q 0.00532.
- Hypothesis (closed as stated; one open thread): entry timing beat the placebo (p 0.00399, q 0.00532) yet the setup lost money after friction (hit 0.36 < 0.70; total net <= 0 after friction). A different timeframe/target would be a NEW pre-registration, not a re-tune of this one.

## HM2_BollingerSnapback_ETH_1d (medium, 1d) — FAIL
- Setup: Close below Bollinger(20,2) lower band, exit mid band or 10 bars, 1.5xATR stop (swing gate).
- Result: trades 109, net $-15005.51 after friction, hit 0.413, expectancy $-137.67, placebo p 0.002, BH q 0.004.
- Hypothesis (closed as stated; one open thread): entry timing beat the placebo (p 0.002, q 0.004) yet the setup lost money after friction (hit 0.413 < 0.70; total net <= 0 after friction). A different timeframe/target would be a NEW pre-registration, not a re-tune of this one.
