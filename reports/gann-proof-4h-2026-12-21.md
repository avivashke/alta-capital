# Gann historical proof — 4h (2026-12-21)

Status: completed. Engine gann-proof-1.0.0. Runtime 502.8s. Read-only DB run. No bot, desk or promotion.

## Protocol (pre-registered before results)

- Pre-registration: `reports/gann-proof-4h-preregistration-2026-12-21.json` (SHA-256 claim hash per rule and asset).
- Data: `data/alta.db` `candles_cache`, tf=1d, assets: BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, XRPUSDT, ADAUSDT, SPY.
- Pivots: lookback 12, confirmation 12 bars.
- Walk-forward: 5 anchored folds, test tail from minTrainShare 0.4.
- Controls: shifted target dates (outside rule tolerance) and random anchor pivots (same count), 150 trials each, seed 20261221.
- Pass: samples >= 30, lift >= 1.15 vs BOTH controls, worst p <= 0.05, positive fold share >= 0.6, AND BH FDR q <= 0.05 across ALL tests
- Costs: 20 bps round trip on fade-trade returns of price rules. Information only, not part of the pass rule.

## Headline

- Claims: 119. Tests run: 119. Valid: 119. Errors: 0.
- Engine pass (before FDR): 0. Pass after BH FDR q <= 0.05: 0. Failed / null: 119.

## Per-rule summary (across assets)

| Rule | Family | Pass / tests | Pooled hit | Avg lift vs shifted | Avg lift vs anchors | Min p | Min q | Avg net % (cost) |
|---|---|---|---|---|---|---|---|---|
| cycle_30_type | time | 0/7 | 0.1441 | 1.025 | 1.007 | 0.08609 | 0.69538 | n/a |
| cycle_45_type | time | 0/7 | 0.1422 | 1.012 | 0.994 | 0.00662 | 0.11254 | n/a |
| cycle_49_type | time | 0/7 | 0.1552 | 1.133 | 1.068 | 0.00662 | 0.11254 | n/a |
| cycle_60_type | time | 0/7 | 0.1419 | 1.016 | 0.997 | 0.15894 | 0.938173 | n/a |
| cycle_90_type | time | 0/7 | 0.1455 | 1.038 | 1.022 | 0.01325 | 0.175194 | n/a |
| cycle_120_type | time | 0/7 | 0.1409 | 1.017 | 0.995 | 0.00662 | 0.11254 | n/a |
| cycle_144_type | time | 0/7 | 0.1437 | 1.055 | 1.017 | 0.01987 | 0.214957 | n/a |
| cycle_180_type | time | 0/7 | 0.1418 | 0.994 | 0.993 | 0.16556 | 0.938173 | n/a |
| cycle_225_type | time | 0/7 | 0.1402 | 0.986 | 0.975 | 0.09934 | 0.69538 | n/a |
| cycle_270_type | time | 0/7 | 0.1463 | 1.071 | 1.031 | 0.07285 | 0.69538 | n/a |
| cycle_360_type | time | 0/7 | 0.1366 | 0.976 | 0.963 | 0.64238 | 1 | n/a |
| sq9_45 | price | 0/7 | 0.297 | 1 | 1.003 | 1 | 1 | -0.2175 |
| sq9_90 | price | 0/7 | 0.3205 | 0.714 | 0.797 | 1 | 1 | 0.0414 |
| sq9_180 | price | 0/7 | 0.3 | 0.714 | 0.763 | 1 | 1 | -0.3381 |
| sq9_360 | price | 0/7 | 0.3569 | 0.571 | 0.612 | 1 | 1 | 0.0853 |
| jenkins_sqrt_45 | jenkinsSqrt | 0/7 | 0.3251 | 1 | 1.168 | 1 | 1 | -0.1462 |
| jenkins_sqrt_90 | jenkinsSqrt | 0/7 | 0.297 | 1 | 1.003 | 1 | 1 | -0.2175 |

## Tests that passed engine + BH FDR

None. Every test failed at least one pre-registered gate.

## All tests

| Asset | Rule | Samples | Hit rate | Shifted mean | Anchor mean | Lift shift | Lift anchor | p | q | Pos. folds | Engine pass | Failure reasons (first) | Avg net % |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BTCUSDT | cycle_30_type | 21486 | 0.1441 | 0.1403 | 0.1324 | 1.027 | 1.089 | 0.2649 | 1 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| BTCUSDT | cycle_45_type | 19399 | 0.1451 | 0.1398 | 0.1328 | 1.038 | 1.092 | 0.01987 | 0.214957 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| BTCUSDT | cycle_49_type | 18629 | 0.1606 | 0.1388 | 0.1325 | 1.157 | 1.212 | 0.00662 | 0.11254 | 0 | false | positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | cycle_60_type | 16275 | 0.1393 | 0.1397 | 0.1323 | 0.997 | 1.053 | 0.56954 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| BTCUSDT | cycle_90_type | 10871 | 0.1445 | 0.1396 | 0.1323 | 1.035 | 1.092 | 0.09934 | 0.69538 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| BTCUSDT | cycle_120_type | 8077 | 0.1363 | 0.1398 | 0.1325 | 0.975 | 1.029 | 0.91391 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| BTCUSDT | cycle_144_type | 6688 | 0.1392 | 0.1421 | 0.1327 | 0.98 | 1.049 | 0.80795 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| BTCUSDT | cycle_180_type | 5293 | 0.1411 | 0.1389 | 0.1329 | 1.016 | 1.062 | 0.16556 | 0.938173 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| BTCUSDT | cycle_225_type | 4184 | 0.1393 | 0.1395 | 0.133 | 0.999 | 1.048 | 0.49669 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| BTCUSDT | cycle_270_type | 3441 | 0.1404 | 0.1391 | 0.1325 | 1.009 | 1.059 | 0.44371 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| BTCUSDT | cycle_360_type | 2532 | 0.1327 | 0.1395 | 0.1333 | 0.951 | 0.996 | 0.91391 | 1 | 0 | false | lift vs shifted dates 0.95 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| BTCUSDT | sq9_45 | 234 | 0.3675 | 0.3675 | 0.3021 | 1 | 1.217 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.2895 |
| BTCUSDT | sq9_90 | 234 | 0.4103 | 0.4103 | 0.3056 | 1 | 1.342 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.1413 |
| BTCUSDT | sq9_180 | 246 | 0.3496 | 0.3496 | 0.3149 | 1 | 1.11 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.11 < 1.15 | -0.1854 |
| BTCUSDT | sq9_360 | 249 | 0.3574 | 0.3574 | 0.3054 | 1 | 1.17 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.1296 |
| BTCUSDT | jenkins_sqrt_45 | 240 | 0.3833 | 0.3833 | 0.3081 | 1 | 1.244 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.2314 |
| BTCUSDT | jenkins_sqrt_90 | 234 | 0.3675 | 0.3675 | 0.3021 | 1 | 1.217 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.2895 |
| ETHUSDT | cycle_30_type | 21231 | 0.1427 | 0.1415 | 0.1317 | 1.009 | 1.084 | 0.47682 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| ETHUSDT | cycle_45_type | 19155 | 0.1474 | 0.1405 | 0.1318 | 1.049 | 1.118 | 0.00662 | 0.11254 | 0 | false | lift vs shifted dates 1.05 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| ETHUSDT | cycle_49_type | 18396 | 0.1531 | 0.1394 | 0.1318 | 1.099 | 1.162 | 0.00662 | 0.11254 | 0 | false | lift vs shifted dates 1.10 < 1.15; positive fold share 0.00 < 0.6 | n/a |
| ETHUSDT | cycle_60_type | 16089 | 0.1408 | 0.1415 | 0.1318 | 0.995 | 1.068 | 0.62914 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| ETHUSDT | cycle_90_type | 10748 | 0.1517 | 0.1397 | 0.1316 | 1.086 | 1.153 | 0.01325 | 0.175194 | 0 | false | lift vs shifted dates 1.09 < 1.15; positive fold share 0.00 < 0.6 | n/a |
| ETHUSDT | cycle_120_type | 7990 | 0.1358 | 0.1417 | 0.132 | 0.958 | 1.029 | 0.82119 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| ETHUSDT | cycle_144_type | 6609 | 0.1459 | 0.1406 | 0.1327 | 1.037 | 1.099 | 0.01987 | 0.214957 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 1.10 < 1.15 | n/a |
| ETHUSDT | cycle_180_type | 5240 | 0.1439 | 0.142 | 0.1319 | 1.013 | 1.091 | 0.18543 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| ETHUSDT | cycle_225_type | 4135 | 0.1478 | 0.144 | 0.1317 | 1.026 | 1.122 | 0.09934 | 0.69538 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| ETHUSDT | cycle_270_type | 3401 | 0.1476 | 0.14 | 0.1313 | 1.054 | 1.124 | 0.09272 | 0.69538 | 0 | false | lift vs shifted dates 1.05 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| ETHUSDT | cycle_360_type | 2500 | 0.1308 | 0.1424 | 0.132 | 0.919 | 0.991 | 1 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 0.99 < 1.15 | n/a |
| ETHUSDT | sq9_45 | 251 | 0.3227 | 0.3227 | 0.298 | 1 | 1.083 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.08 < 1.15 | -0.2724 |
| ETHUSDT | sq9_90 | 261 | 0.3257 | 0.3257 | 0.2926 | 1 | 1.113 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.11 < 1.15 | 0.1037 |
| ETHUSDT | sq9_180 | 239 | 0.2301 | 0.2301 | 0.2852 | 1 | 0.807 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.81 < 1.15 | -0.7465 |
| ETHUSDT | sq9_360 | 198 | 0.3535 | 0.3535 | 0.3069 | 1 | 1.152 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.0108 |
| ETHUSDT | jenkins_sqrt_45 | 241 | 0.3527 | 0.3527 | 0.3032 | 1 | 1.163 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.0883 |
| ETHUSDT | jenkins_sqrt_90 | 251 | 0.3227 | 0.3227 | 0.298 | 1 | 1.083 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.08 < 1.15 | -0.2724 |
| SOLUSDT | cycle_30_type | 17277 | 0.1384 | 0.1352 | 0.1255 | 1.024 | 1.103 | 0.08609 | 0.69538 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.10 < 1.15 | n/a |
| SOLUSDT | cycle_45_type | 14789 | 0.1349 | 0.1366 | 0.1261 | 0.988 | 1.07 | 0.84106 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| SOLUSDT | cycle_49_type | 13979 | 0.1513 | 0.1336 | 0.126 | 1.132 | 1.201 | 0.00662 | 0.11254 | 0 | false | lift vs shifted dates 1.13 < 1.15; positive fold share 0.00 < 0.6 | n/a |
| SOLUSDT | cycle_60_type | 11661 | 0.1352 | 0.1383 | 0.1258 | 0.977 | 1.074 | 0.82119 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| SOLUSDT | cycle_90_type | 7708 | 0.1423 | 0.1397 | 0.1262 | 1.019 | 1.128 | 0.35099 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.13 < 1.15 | n/a |
| SOLUSDT | cycle_120_type | 5716 | 0.1312 | 0.1401 | 0.1255 | 0.937 | 1.046 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| SOLUSDT | cycle_144_type | 4724 | 0.1353 | 0.1361 | 0.126 | 0.994 | 1.074 | 0.72185 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| SOLUSDT | cycle_180_type | 3729 | 0.1378 | 0.1433 | 0.1262 | 0.962 | 1.092 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| SOLUSDT | cycle_225_type | 2951 | 0.1349 | 0.1385 | 0.1262 | 0.974 | 1.069 | 0.77483 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| SOLUSDT | cycle_270_type | 2420 | 0.1405 | 0.1399 | 0.1263 | 1.004 | 1.112 | 0.57616 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| SOLUSDT | cycle_360_type | 1749 | 0.1361 | 0.1447 | 0.1258 | 0.94 | 1.082 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| SOLUSDT | sq9_45 | 240 | 0.3208 | 0.3208 | 0.2932 | 1 | 1.094 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.09 < 1.15 | -0.4367 |
| SOLUSDT | sq9_90 | 212 | 0.3396 | 0.3396 | 0.3199 | 1 | 1.062 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.06 < 1.15 | 0.01 |
| SOLUSDT | sq9_180 | 127 | 0.3465 | 0.3465 | 0.3313 | 1 | 1.046 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | -0.289 |
| SOLUSDT | sq9_360 | 37 | 0.3514 | 0.3514 | 0.3766 | 1 | 0.933 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.93 < 1.15 | 0.0415 |
| SOLUSDT | jenkins_sqrt_45 | 247 | 0.3482 | 0.3482 | 0.2886 | 1 | 1.206 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.0339 |
| SOLUSDT | jenkins_sqrt_90 | 240 | 0.3208 | 0.3208 | 0.2933 | 1 | 1.094 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.09 < 1.15 | -0.4367 |
| BNBUSDT | cycle_30_type | 21579 | 0.1472 | 0.1456 | 0.1324 | 1.011 | 1.112 | 0.23841 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| BNBUSDT | cycle_45_type | 19334 | 0.1422 | 0.1435 | 0.132 | 0.991 | 1.078 | 0.61589 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| BNBUSDT | cycle_49_type | 18543 | 0.1491 | 0.1434 | 0.1323 | 1.04 | 1.127 | 0.00662 | 0.11254 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 1.13 < 1.15 | n/a |
| BNBUSDT | cycle_60_type | 16166 | 0.1464 | 0.1435 | 0.1324 | 1.02 | 1.106 | 0.15894 | 0.938173 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| BNBUSDT | cycle_90_type | 10774 | 0.1451 | 0.1458 | 0.1323 | 0.995 | 1.097 | 0.60927 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.10 < 1.15 | n/a |
| BNBUSDT | cycle_120_type | 8025 | 0.1477 | 0.1435 | 0.1326 | 1.029 | 1.114 | 0.00662 | 0.11254 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| BNBUSDT | cycle_144_type | 6619 | 0.1484 | 0.1438 | 0.1327 | 1.032 | 1.118 | 0.16556 | 0.938173 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| BNBUSDT | cycle_180_type | 5257 | 0.144 | 0.1461 | 0.1325 | 0.986 | 1.087 | 0.62914 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| BNBUSDT | cycle_225_type | 4137 | 0.1395 | 0.1418 | 0.133 | 0.984 | 1.049 | 0.65563 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| BNBUSDT | cycle_270_type | 3407 | 0.1509 | 0.1467 | 0.1322 | 1.028 | 1.141 | 0.07285 | 0.69538 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.14 < 1.15 | n/a |
| BNBUSDT | cycle_360_type | 2507 | 0.1428 | 0.1487 | 0.1335 | 0.96 | 1.07 | 1 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| BNBUSDT | sq9_45 | 231 | 0.316 | 0.316 | 0.3025 | 1 | 1.045 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.04 < 1.15 | 0.0701 |
| BNBUSDT | sq9_90 | 226 | 0.2743 | 0.2743 | 0.3098 | 1 | 0.886 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.89 < 1.15 | -0.0794 |
| BNBUSDT | sq9_180 | 176 | 0.3068 | 0.3068 | 0.3248 | 1 | 0.945 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.94 < 1.15 | -0.0435 |
| BNBUSDT | sq9_360 | 96 | 0.3646 | 0.3646 | 0.3537 | 1 | 1.031 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.03 < 1.15 | 0.1409 |
| BNBUSDT | jenkins_sqrt_45 | 231 | 0.3896 | 0.3896 | 0.3061 | 1 | 1.273 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.0068 |
| BNBUSDT | jenkins_sqrt_90 | 231 | 0.316 | 0.316 | 0.3025 | 1 | 1.045 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.04 < 1.15 | 0.0701 |
| XRPUSDT | cycle_30_type | 21731 | 0.1426 | 0.1445 | 0.134 | 0.987 | 1.064 | 0.84106 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| XRPUSDT | cycle_45_type | 19602 | 0.1408 | 0.1442 | 0.1342 | 0.976 | 1.049 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| XRPUSDT | cycle_49_type | 18832 | 0.1524 | 0.1408 | 0.1342 | 1.082 | 1.136 | 0.00662 | 0.11254 | 0 | false | lift vs shifted dates 1.08 < 1.15; lift vs random anchors 1.14 < 1.15 | n/a |
| XRPUSDT | cycle_60_type | 16462 | 0.1426 | 0.1439 | 0.134 | 0.991 | 1.064 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| XRPUSDT | cycle_90_type | 10983 | 0.1441 | 0.1433 | 0.1342 | 1.006 | 1.074 | 0.25166 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| XRPUSDT | cycle_120_type | 8181 | 0.143 | 0.1442 | 0.1338 | 0.992 | 1.069 | 0.59603 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| XRPUSDT | cycle_144_type | 6757 | 0.1425 | 0.1421 | 0.1341 | 1.003 | 1.063 | 0.40397 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| XRPUSDT | cycle_180_type | 5347 | 0.1457 | 0.1436 | 0.1342 | 1.015 | 1.086 | 0.25166 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| XRPUSDT | cycle_225_type | 4226 | 0.1346 | 0.1438 | 0.1343 | 0.936 | 1.003 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| XRPUSDT | cycle_270_type | 3480 | 0.1477 | 0.1444 | 0.1346 | 1.023 | 1.097 | 0.29801 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.10 < 1.15 | n/a |
| XRPUSDT | cycle_360_type | 2559 | 0.1407 | 0.1449 | 0.1336 | 0.971 | 1.053 | 0.78808 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| XRPUSDT | sq9_45 | 23 | 0.3478 | 0.3478 | 0.398 | 1 | 0.874 | 1 | 1 | 0 | false | too few samples: 23 < 30; lift vs shifted dates 1.00 < 1.15 | -1.496 |
| XRPUSDT | sq9_90 | 1 | 0 | 0 | 0.3621 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 1 < 30; lift vs shifted dates 0.00 < 1.15 | -6.6434 |
| XRPUSDT | sq9_180 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| XRPUSDT | sq9_360 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| XRPUSDT | jenkins_sqrt_45 | 114 | 0.3772 | 0.3772 | 0.3714 | 1 | 1.016 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.02 < 1.15 | -0.7589 |
| XRPUSDT | jenkins_sqrt_90 | 23 | 0.3478 | 0.3478 | 0.399 | 1 | 0.872 | 1 | 1 | 0 | false | too few samples: 23 < 30; lift vs shifted dates 1.00 < 1.15 | -1.496 |
| ADAUSDT | cycle_30_type | 21061 | 0.1373 | 0.1382 | 0.1321 | 0.994 | 1.039 | 0.62914 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| ADAUSDT | cycle_45_type | 19169 | 0.1357 | 0.1353 | 0.1319 | 1.003 | 1.029 | 0.49669 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| ADAUSDT | cycle_49_type | 18412 | 0.1464 | 0.1344 | 0.1317 | 1.089 | 1.112 | 0.01325 | 0.175194 | 0 | false | lift vs shifted dates 1.09 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| ADAUSDT | cycle_60_type | 16155 | 0.1377 | 0.1359 | 0.1321 | 1.013 | 1.043 | 0.24503 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| ADAUSDT | cycle_90_type | 10798 | 0.1392 | 0.1368 | 0.1321 | 1.017 | 1.054 | 0.24503 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| ADAUSDT | cycle_120_type | 8028 | 0.1408 | 0.136 | 0.1321 | 1.035 | 1.066 | 0.27152 | 1 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| ADAUSDT | cycle_144_type | 6638 | 0.1392 | 0.1353 | 0.1317 | 1.029 | 1.057 | 0.1457 | 0.938173 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| ADAUSDT | cycle_180_type | 5263 | 0.136 | 0.1362 | 0.1321 | 0.999 | 1.03 | 0.43709 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| ADAUSDT | cycle_225_type | 4166 | 0.1414 | 0.1343 | 0.1318 | 1.053 | 1.073 | 0.09934 | 0.69538 | 0 | false | lift vs shifted dates 1.05 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| ADAUSDT | cycle_270_type | 3421 | 0.145 | 0.1382 | 0.1316 | 1.049 | 1.102 | 0.29801 | 1 | 0 | false | lift vs shifted dates 1.05 < 1.15; lift vs random anchors 1.10 < 1.15 | n/a |
| ADAUSDT | cycle_360_type | 2516 | 0.1359 | 0.1372 | 0.1318 | 0.991 | 1.031 | 0.64238 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| ADAUSDT | sq9_45 | 8 | 0.375 | 0.375 | 0.4123 | 1 | 0.91 | 1 | 1 | 0 | false | too few samples: 8 < 30; lift vs shifted dates 1.00 < 1.15 | 0.5406 |
| ADAUSDT | sq9_90 | 0 | 0 | 0 | 0.9191 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| ADAUSDT | sq9_180 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| ADAUSDT | sq9_360 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| ADAUSDT | jenkins_sqrt_45 | 63 | 0.3651 | 0.3651 | 0.3136 | 1 | 1.164 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.149 |
| ADAUSDT | jenkins_sqrt_90 | 8 | 0.375 | 0.375 | 0.4123 | 1 | 0.91 | 1 | 1 | 0 | false | too few samples: 8 < 30; lift vs shifted dates 1.00 < 1.15 | 0.5406 |
| SPY | cycle_30_type | 5957 | 0.1831 | 0.1628 | 0.3293 | 1.125 | 0.556 | 1 | 1 | 0 | false | lift vs shifted dates 1.12 < 1.15; lift vs random anchors 0.56 < 1.15 | n/a |
| SPY | cycle_45_type | 3899 | 0.1706 | 0.1647 | 0.3275 | 1.036 | 0.521 | 1 | 1 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 0.52 < 1.15 | n/a |
| SPY | cycle_49_type | 3544 | 0.2444 | 0.1839 | 0.4634 | 1.329 | 0.527 | 1 | 1 | 0 | false | lift vs random anchors 0.53 < 1.15; worst control p-value 1.0000 > 0.05 | n/a |
| SPY | cycle_60_type | 2865 | 0.1853 | 0.1656 | 0.3246 | 1.119 | 0.571 | 1 | 1 | 0 | false | lift vs shifted dates 1.12 < 1.15; lift vs random anchors 0.57 < 1.15 | n/a |
| SPY | cycle_90_type | 1844 | 0.1741 | 0.157 | 0.3121 | 1.109 | 0.558 | 1 | 1 | 0 | false | lift vs shifted dates 1.11 < 1.15; lift vs random anchors 0.56 < 1.15 | n/a |
| SPY | cycle_120_type | 1328 | 0.1875 | 0.1573 | 0.3071 | 1.192 | 0.611 | 1 | 1 | 0 | false | lift vs random anchors 0.61 < 1.15; worst control p-value 1.0000 > 0.05 | n/a |
| SPY | cycle_144_type | 1075 | 0.2028 | 0.1545 | 0.3093 | 1.313 | 0.656 | 1 | 1 | 0 | false | lift vs random anchors 0.66 < 1.15; worst control p-value 1.0000 > 0.05 | n/a |
| SPY | cycle_180_type | 801 | 0.1498 | 0.1549 | 0.296 | 0.967 | 0.506 | 1 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 0.51 < 1.15 | n/a |
| SPY | cycle_225_type | 635 | 0.1559 | 0.1674 | 0.3385 | 0.931 | 0.461 | 1 | 1 | 0 | false | lift vs shifted dates 0.93 < 1.15; lift vs random anchors 0.46 < 1.15 | n/a |
| SPY | cycle_270_type | 517 | 0.1741 | 0.1309 | 0.3008 | 1.33 | 0.579 | 1 | 1 | 0 | false | lift vs random anchors 0.58 < 1.15; worst control p-value 1.0000 > 0.05 | n/a |
| SPY | cycle_360_type | 297 | 0.1414 | 0.1285 | 0.2721 | 1.1 | 0.52 | 1 | 1 | 0 | false | lift vs shifted dates 1.10 < 1.15; lift vs random anchors 0.52 < 1.15 | n/a |
| SPY | sq9_45 | 195 | 0.1179 | 0.1179 | 0.1472 | 1 | 0.801 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.80 < 1.15 | -0.0115 |
| SPY | sq9_90 | 130 | 0.2 | 0.2 | 0.1701 | 1 | 1.176 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.0495 |
| SPY | sq9_180 | 42 | 0.2381 | 0.2381 | 0.1661 | 1 | 1.433 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.2923 |
| SPY | sq9_360 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| SPY | jenkins_sqrt_45 | 239 | 0.1172 | 0.1172 | 0.1058 | 1 | 1.107 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.11 < 1.15 | -0.2254 |
| SPY | jenkins_sqrt_90 | 195 | 0.1179 | 0.1179 | 0.1472 | 1 | 0.801 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.80 < 1.15 | -0.0115 |

## Reading notes

- A time-cycle hit means a confirmed high/low pivot of the same type exists within +/-2 bars of the projected date. The base rate on real data is low, so hit rates near 8% are not automatically bad; the test is the lift over shifted dates and random anchors.
- Cost is shown for information only. No rule passed, so no cost-adjusted edge is claimed.
- This run does not create bots or desks and does not promote anything. Any future bot needs OOS proof plus forward paper validation under the programme protocol.
