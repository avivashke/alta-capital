# Indicator-combination setups — proof results (2026-12-27)

Pre-registration: `reports/indicator-combos-preregistration-2026-12-27.md`. Family: 10 series, BH alpha 0.05, placebo 500 runs. Paper only.

| Series | Trades | Net after friction | OOS net | Hit | PF | Placebo p | BH q | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| IC1_TrendPullbackRSI_BTC_1d | 85 | -6511.13 | -1961.38 | 0.235 | 0.686 | 0.87824 | 1.0000 | FAIL |
| IC1_TrendPullbackRSI_ETH_1d | 68 | 752.63 | -3579.19 | 0.338 | 1.047 | 0.71457 | 1.0000 | FAIL |
| IC2_MacdAdxRegime_BTC_4h | 93 | -4982.86 | -2659.79 | 0.29 | 0.641 | 1 | 1.0000 | FAIL |
| IC2_MacdAdxRegime_ETH_4h | 80 | -2867.1 | -2740.41 | 0.325 | 0.825 | 1 | 1.0000 | FAIL |
| IC3_BollingerRsiConfirm_BTC_4h | 114 | -1686.09 | 632.35 | 0.482 | 0.882 | 0.002 | 0.0100 | FAIL |
| IC3_BollingerRsiConfirm_ETH_4h | 111 | -2605.36 | -1365.03 | 0.486 | 0.868 | 0.002 | 0.0100 | FAIL |
| IC4_StochTrendPullback_BTC_1d | 16 | -3850.82 | 150.79 | 0.375 | 0.515 | 0.21756 | 0.7252 | FAIL |
| IC4_StochTrendPullback_ETH_1d | 12 | -8713.49 | -3439.92 | 0.167 | 0.181 | 0.6986 | 1.0000 | FAIL |
| IC5_AdxDonchianBreakout_BTC_1d | 54 | -7127.54 | -3668.07 | 0.333 | 0.745 | 1 | 1.0000 | FAIL |
| IC5_AdxDonchianBreakout_ETH_1d | 53 | -2436.92 | -6624.16 | 0.396 | 0.904 | 1 | 1.0000 | FAIL |

- **IC1_TrendPullbackRSI_BTC_1d** — FAIL: placebo p 0.87824 > 0.05; BH q 1.0000 > 0.05; total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0.
- **IC1_TrendPullbackRSI_ETH_1d** — FAIL: placebo p 0.71457 > 0.05; BH q 1.0000 > 0.05; out-of-sample net (folds 2-5) <= 0.
- **IC2_MacdAdxRegime_BTC_4h** — FAIL: placebo p 1 > 0.05; BH q 1.0000 > 0.05; total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0.
- **IC2_MacdAdxRegime_ETH_4h** — FAIL: placebo p 1 > 0.05; BH q 1.0000 > 0.05; total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0.
- **IC3_BollingerRsiConfirm_BTC_4h** — FAIL: total net <= 0 after friction.
- **IC3_BollingerRsiConfirm_ETH_4h** — FAIL: total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0.
- **IC4_StochTrendPullback_BTC_1d** — FAIL: placebo p 0.21756 > 0.05; BH q 0.7252 > 0.05; total net <= 0 after friction; trades 16 < 30.
- **IC4_StochTrendPullback_ETH_1d** — FAIL: placebo p 0.6986 > 0.05; BH q 1.0000 > 0.05; total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0; trades 12 < 30.
- **IC5_AdxDonchianBreakout_BTC_1d** — FAIL: placebo p 1 > 0.05; BH q 1.0000 > 0.05; total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0.
- **IC5_AdxDonchianBreakout_ETH_1d** — FAIL: placebo p 1 > 0.05; BH q 1.0000 > 0.05; total net <= 0 after friction; out-of-sample net (folds 2-5) <= 0.

Evidence: `reports/indicator-combos-proof-2026-12-27.json`.
