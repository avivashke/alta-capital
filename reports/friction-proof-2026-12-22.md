# Friction Fixes & Per-Book Cost-Drag Proof (22 Dec 2026)

Source: `data/alta.db` (`firm_state.updated_at = 2026-12-22T18:00:27.356Z`, read-only, zero fabricated trades).

## 1. Why `cost-to-risk` Did Not Fire Before Fix
- `data/server.log` had **0** `[hub] cost-to-risk` lines even when `BUY QQQ` (`okx_Disti`, `$1,977.96`) opened naturally at `2026-12-22T16:33:30Z` (39m after restart), because `COST_TO_RISK_BLOCK_PCT = 25` was only in `hubOnDeskOpen` while `syncMirrorBooks` called `openOnBook` directly.
- `src/cost_to_risk.js:51` also passed USD `notional` as base `units` into `commissionFor`, and `venueForSymbol` misclassified bare OKX crypto tickers as equities.

## 2. Replay of All 16 Stored Natural `main_50k` Opens Under Fixed Gate
- Blocked by `costToRiskPct > 25%` (`15 bps` mirror slip/side + `10 bps` taker fee/side + spread/funding vs `2%` implied 1R): **11 / 16**
- Blocked by `H1` negative-paper-mirror gate (`okx_Disti` `-$110.12`): **4 / 16**
- Estimated round-trip friction saved on this 16-open sample alone: **$119.06**

| Trade ID | Timestamp | Symbol | Source | Notional $ | Est Cost $ | 1R $ | Cost/1R % | Block (>25%) | H1 Neg Mirror |
|---|---|---|---|---:|---:|---:|---:|---|---|
| tr_1797449998865_mbf4dw | 2026-12-16T19:39:58.865Z | ORCL | okx_Fixed-Explorer-Auto | 2025.24 | 10.18 | 40.5 | 25.14% | BLOCK | ok |
| tr_1797449998865_s8r7si | 2026-12-16T19:39:58.865Z | TSLA | okx_Fixed-Explorer-Auto | 2025.04 | 10.18 | 40.5 | 25.14% | BLOCK | ok |
| tr_1797464448328_quxrls | 2026-12-16T23:40:48.328Z | MU | okx_Fixed-Explorer-Auto | 2017.02 | 10.15 | 40.34 | 25.16% | BLOCK | ok |
| tr_1797464448329_b3mexn | 2026-12-16T23:40:48.329Z | NVDA | okx_Fixed-Explorer-Auto | 2016.82 | 10.15 | 40.34 | 25.16% | BLOCK | ok |
| tr_1797464448330_8r5yg5 | 2026-12-16T23:40:48.330Z | SNDK | okx_Fixed-Explorer-Auto | 2016.62 | 10.15 | 40.33 | 25.16% | BLOCK | ok |
| tr_1797464448331_6f0kye | 2026-12-16T23:40:48.331Z | ORCL | okx_Fixed-Explorer-Auto | 2016.42 | 10.15 | 40.33 | 25.16% | BLOCK | ok |
| tr_1797521094483_r6ndqv | 2026-12-17T15:24:54.483Z | QQQ | okx_Disti | 2010.16 | 10.12 | 40.2 | 25.17% | BLOCK | ok |
| tr_1797590738553_nhxtgr | 2026-12-18T10:45:38.553Z | SNDK | okx_Disti | 1995.83 | 9.9 | 39.92 | 24.81% | allow | ok |
| tr_1797606756734_nmoatt | 2026-12-18T15:12:36.734Z | MU | okx_Disti | 1993.28 | 9.89 | 39.87 | 24.82% | allow | ok |
| tr_1797789832872_p5rnzn | 2026-12-20T18:03:52.872Z | SOL | okx_Exhausted-Gain-Agave | 327.41 | 2.08 | 6.55 | 31.8% | BLOCK | ok |
| tr_1797804682756_au5zae | 2026-12-20T22:11:22.756Z | ETH | okx_Exhausted-Gain-Agave | 308.01 | 1.96 | 6.16 | 31.8% | BLOCK | ok |
| tr_1797806144686_jqxyi6 | 2026-12-20T22:35:44.686Z | BTC | okx_Exhausted-Gain-Agave | 311.19 | 1.98 | 6.22 | 31.8% | BLOCK | ok |
| tr_1797897360695_krmeac | 2026-12-21T23:56:00.695Z | XAU | okx_Disti | 1986.45 | 9.87 | 39.73 | 24.83% | allow | BLOCK |
| tr_1797897360697_lm1v0r | 2026-12-21T23:56:00.697Z | ANTHROPIC | okx_Disti | 1986.26 | 9.87 | 39.73 | 24.83% | allow | BLOCK |
| tr_1797897360698_qito8i | 2026-12-21T23:56:00.698Z | NEAR | okx_Disti | 1986.06 | 12.39 | 39.72 | 31.2% | BLOCK | BLOCK |
| tr_1797956810134_basn79 | 2026-12-22T16:26:50.134Z | QQQ | okx_Disti | 1977.96 | 9.83 | 39.56 | 24.86% | allow | BLOCK |

## 3. Per-Book Cost Drag Scoreboard (Active Non-Merged Books)
| Book | Kind | Status | Closed | Open | Gross $ | Fees $ | Slip $ | Friction $ | Net $ | Flipped? | 30-Trade Pause |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| desk_nostro_live_nostro_clone_nostro_live_nostro_clone_nostro_live_nostro_clone_nostr | strategy | main | 12 | 0 | -745.61 | 24.8 | 12.4 | 37.2 | -782.81 | no | no |
| main_50k | main | main | 107 | 8 | 287.16 | 361.25 | 512.16 | 873.41 | -586.25 | YES | PAUSE |
| desk_yt_bot_financial_freedom_fx_gann_swing_sq9_B | strategy | dry-run | 3 | 0 | -447.22 | 15.16 | 7.58 | 22.74 | -469.96 | no | no |
| desk_desk_eth_4h | strategy | dry-run | 0 | 1 | -222.48 | 1.82 | 0.91 | 2.73 | -225.21 | no | no |
| desk_nostro_live_nostro_clone_gann_pro_eth_4h | strategy | live | 0 | 1 | -222.21 | 1.82 | 0.91 | 2.73 | -224.94 | no | no |
| mirror_890590855323813400 | mirror | mirror | 33 | 1 | -155.17 | 26.34 | 39.51 | 65.85 | -221.02 | no | PAUSE |
| gann_pro_bot | strategy | main | 0 | 2 | -211.67 | 2.5 | 1.25 | 3.75 | -215.42 | no | no |
| desk_desk_btc_4h | strategy | dry-run | 0 | 1 | -209.94 | 2.5 | 1.25 | 3.75 | -213.69 | no | no |
| desk_gann_pro_eth_4h | strategy | optimizing | 0 | 1 | -197.03 | 1.61 | 0.81 | 2.42 | -199.45 | no | no |
| desk_nostro_live_nostro_clone_nostro_live_nostro_clone_yt_bot_dr_trader_gann_swing_sq | strategy | dry-run | 1 | 0 | -124.16 | 2.12 | 1.06 | 3.18 | -127.34 | no | no |
| mirror_9F25A5FBE6CFF912 | mirror | mirror | 12 | 7 | -78.24 | 12.35 | 18.52 | 30.87 | -109.11 | no | no |
| desk_yt_bot_gannastrotrader_market_education_gann | strategy | dry-run | 0 | 1 | -85.11 | 1.76 | 0.88 | 2.64 | -87.75 | no | no |
| desk_yt_bot_wd_gann_trader_gann_swing_sq9_BTCUSDT | strategy | dry-run | 1 | 0 | -64.47 | 5.07 | 2.53 | 7.6 | -72.07 | no | no |
| desk_nostro_live_nostro_clone_yt_bot_gannastrotrader_market_education_gann | strategy | dry-run | 0 | 1 | -56.73 | 1.18 | 0.59 | 1.77 | -58.5 | no | no |
| desk_yt_bot_trading_vs_investing_gann_swing_sq9_B | strategy | dry-run | 0 | 1 | -51.84 | 2.5 | 1.25 | 3.75 | -55.59 | no | no |
| desk_yt_bot_wd_gann_trader_gann_time_cycle_BTCUSD | strategy | dry-run | 2 | 0 | -26.77 | 4.01 | 2.01 | 6.02 | -32.79 | no | no |
| desk_yt_bot_smart_index_edge_gann_swing_sq9_BTCUS | strategy | dry-run | 2 | 0 | -26.77 | 4.01 | 2.01 | 6.02 | -32.79 | no | no |
| mirror_8C756A028EDC2FE7 | mirror | mirror | 1 | 0 | -29.26 | 0.77 | 1.15 | 1.92 | -31.18 | no | no |
| mirror_37D18BE54F98F099 | mirror | mirror | 0 | 1 | -22.26 | 0.4 | 0.6 | 1 | -23.26 | no | no |
| desk_gann_pro_btc_1d | strategy | dry-run | 0 | 1 | -13.56 | 0.88 | 0.44 | 1.32 | -14.88 | no | no |
| desk_nostro_live_nostro_clone_desk_1d | strategy | dry-run | 0 | 1 | -12.66 | 0.82 | 0.41 | 1.23 | -13.89 | no | no |
| desk_yt_bot_financial_astro_trading_gann_time_cyc | strategy | dry-run | 1 | 0 | 5.93 | 3.52 | 1.76 | 5.28 | 0.65 | no | no |
| mirror_792427085649551867 | mirror | mirror | 8 | 5 | 92.72 | 8.48 | 12.73 | 21.21 | 71.51 | no | no |
| mirror_CEB867A1A00B6682 | mirror | mirror | 21 | 9 | 173.74 | 20.62 | 30.93 | 51.55 | 122.19 | no | no |
| mirror_89CB0185A6F9BB72 | mirror | mirror | 16 | 3 | 164.08 | 13.94 | 20.92 | 34.86 | 129.22 | no | no |
| desk_desk_1d | strategy | dry-run | 1 | 1 | 252.36 | 4.76 | 2.38 | 7.14 | 245.22 | no | no |
