# TA proof engine — daily trend family (2026-12-23)

Pre-registration: `reports/ta-strategy-preregistration-2026-12-23.md`, Addendum A (written before this run). Paper only. No live change.

Data: `raw_bars` 1d in `data/alta.db` (read-only). Cut-off (closed bars only): 2026-12-23T06:00:08.187Z. Freshness of the 1d series was FRESH (last bar 2026-12-23T00:00Z) at check time.

Engine: `src/gann_proof_engine.js` `splitWalkForward` (5 anchored folds, minTrainShare 0.4), matched placebo (side and hold kept, entry shifted 3–6 bars, 500 runs, seeded per series), BH FDR (`src/validation_stats.js`) over the 6 series, α = 0.05. Friction: crypto model in `src/fee_schedule.js` (taker 0.055%, slippage 5 bps, half spread 2 bps, funding 0.01%/8 h). Notional $10,000.

## Verdicts

| Series | Window (UTC) | Trades | Net P&L $ | OOS net (F2–F5) $ | Placebo mean $ | p | q | Verdict |
|---|---|---|---|---|---|---|---|---|
| S1_C2_donchian_1d_BTC | 2017-08-17 → 2026-12-22 | 48 | 63099.4 | 6718.51 | 109920.96 | 1 | 1.0000 | **FAIL** |
| S1_C2_donchian_1d_ETH | 2017-08-17 → 2026-12-22 | 50 | 56219.74 | 1578.29 | 122455.29 | 1 | 1.0000 | **FAIL** |
| S2_C1_ema_cross_1d_BTC | 2017-08-17 → 2026-12-22 | 16 | 40560.78 | 10866.32 | 49904.75 | 0.77445 | 1.0000 | **FAIL** |
| S2_C1_ema_cross_1d_ETH | 2017-08-17 → 2026-12-22 | 12 | 73416.15 | 9501.1 | 87440.37 | 0.95609 | 1.0000 | **FAIL** |
| S3_C5_macd_1d_BTC | 2017-08-17 → 2026-12-22 | 61 | 19491.53 | 2242.09 | 53508.45 | 1 | 1.0000 | **FAIL** |
| S3_C5_macd_1d_ETH | 2017-08-17 → 2026-12-22 | 63 | 22851.89 | 1510.78 | 63185.22 | 1 | 1.0000 | **FAIL** |

## Per-fold net P&L ($, trades)

| Series | F1 | F2 | F3 | F4 | F5 |
|---|---|---|---|---|---|
| S1_C2_donchian_1d_BTC | 1262.49 (5) | 15.6 (8) | 3742.97 (7) | 3964 (6) | -1004.06 (6) |
| S1_C2_donchian_1d_ETH | 2399.74 (3) | 43.98 (8) | 3042.21 (5) | 2208.07 (8) | -3715.97 (7) |
| S2_C1_ema_cross_1d_BTC | 883.47 (2) | -1280.16 (1) | 7848.6 (3) | 4023.6 (4) | 274.28 (1) |
| S2_C1_ema_cross_1d_ETH | 922.27 (3) | -1248.7 (2) | 5210.92 (2) | 5538.88 (2) | 0 (0) |
| S3_C5_macd_1d_BTC | 703.31 (4) | 417.33 (7) | 4145.65 (11) | -1711.13 (17) | -609.76 (2) |
| S3_C5_macd_1d_ETH | 2015.98 (8) | 438.32 (6) | 4134.76 (11) | -2596.42 (14) | -465.88 (3) |

## Fail reasons

- S1_C2_donchian_1d_BTC: q 1.0000 > 0.05
- S1_C2_donchian_1d_ETH: q 1.0000 > 0.05
- S2_C1_ema_cross_1d_BTC: q 1.0000 > 0.05; trades 16 < 30
- S2_C1_ema_cross_1d_ETH: q 1.0000 > 0.05; trades 12 < 30
- S3_C5_macd_1d_BTC: q 1.0000 > 0.05
- S3_C5_macd_1d_ETH: q 1.0000 > 0.05

## Reading the placebo

For every series the placebo mean is higher than the real net P&L, so the real entry timing does not beat nearby timing. The matched placebo is a stricter control than the random-bar placebo of the screening round. This result is what the pre-registered rules produce. The rules were not changed.

## Not done in this run

- Data refresh (Step 4): Binance banned this IP (code -1003) until 1798008718710 ms (about 06:58Z). Repeated retries extended the ban. The 15m/1h feed and the `data/raw` JSON mirror are still stale. The 1d series used here is fresh in SQLite.
- Forward ledgers: none opened, because no series passed.

Evidence: `reports/ta-proof-engine-2026-12-23.json`.
