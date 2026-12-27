# Horizon Programme — proof results (2026-12-27)

Families run: SHORT-1, MEDIUM-1. BH alpha 0.05 within each family, placebo 500 runs. Paper only.

| Series | Horizon | TF | Trades | Net after friction | OOS net | Hit | PF | Placebo p | BH q | Verdict |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| HS1_EmaFastCrossRsi_BTC_1h | short | 1h | 43 | -954.19 | -1312 | 0.163 | 0.687 | 1 | 1 | FAIL |
| HS1_EmaFastCrossRsi_ETH_1h | short | 1h | 58 | 371.18 | -338.52 | 0.19 | 1.083 | 1 | 1 | FAIL |
| HS2_SqueezeBreakout_BTC_1h | short | 1h | 40 | -297.82 | 10.28 | 0.3 | 0.837 | 1 | 1 | FAIL |
| HS2_SqueezeBreakout_ETH_1h | short | 1h | 38 | -794.68 | -619.36 | 0.237 | 0.653 | 1 | 1 | FAIL |
| HS3_ConnorsRsi2_BTC_4h | short | 4h | 95 | -2722.45 | -499.53 | 0.558 | 0.561 | 0.00599 | 0.03594 | FAIL |
| HS3_ConnorsRsi2_ETH_4h | short | 4h | 106 | -4629.63 | -1451.44 | 0.594 | 0.583 | 0.01198 | 0.03594 | FAIL |
| HM1_Rsi2AltSwing_SOL_1d | medium | 1d | 49 | -3278.17 | -3842.58 | 0.571 | 0.832 | 0.13373 | 0.13373 | FAIL |
| HM1_Rsi2AltSwing_BNB_1d | medium | 1d | 77 | 10434.11 | 3171.27 | 0.727 | 1.736 | 0.002 | 0.004 | PASS |
| HM2_BollingerSnapback_BTC_1d | medium | 1d | 100 | -12642.72 | -657.7 | 0.36 | 0.701 | 0.00399 | 0.00532 | FAIL |
| HM2_BollingerSnapback_ETH_1d | medium | 1d | 109 | -15005.51 | -6774.99 | 0.413 | 0.73 | 0.002 | 0.004 | FAIL |

- **HS1_EmaFastCrossRsi_BTC_1h** — FAIL: total net <= 0 after friction; expectancy <= 0; placebo p 1 > 0.05; BH q 1 > 0.05.
- **HS1_EmaFastCrossRsi_ETH_1h** — FAIL: placebo p 1 > 0.05; BH q 1 > 0.05.
- **HS2_SqueezeBreakout_BTC_1h** — FAIL: total net <= 0 after friction; expectancy <= 0; placebo p 1 > 0.05; BH q 1 > 0.05.
- **HS2_SqueezeBreakout_ETH_1h** — FAIL: total net <= 0 after friction; expectancy <= 0; placebo p 1 > 0.05; BH q 1 > 0.05.
- **HS3_ConnorsRsi2_BTC_4h** — FAIL: total net <= 0 after friction; expectancy <= 0.
- **HS3_ConnorsRsi2_ETH_4h** — FAIL: total net <= 0 after friction; expectancy <= 0.
- **HM1_Rsi2AltSwing_SOL_1d** — FAIL: hit 0.571 < 0.70; total net <= 0 after friction; placebo p 0.13373 > 0.05; BH q 0.13373 > 0.05.
- **HM1_Rsi2AltSwing_BNB_1d** — PASS — eligible for a forward paper ledger under the existing rules.
- **HM2_BollingerSnapback_BTC_1d** — FAIL: hit 0.36 < 0.70; total net <= 0 after friction.
- **HM2_BollingerSnapback_ETH_1d** — FAIL: hit 0.413 < 0.70; total net <= 0 after friction.

Evidence: `reports/horizon-programme-proof-2026-12-27.json`.
