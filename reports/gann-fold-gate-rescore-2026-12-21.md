# Gann fold-gate re-score — offline, stored 391 tests

Gate: fold-gate-1.1.0. Pre-registered in `reports/gann-fold-gate-preregistration-2026-12-21.json`. Rule: a tested fold is positive when its hit rate is strictly above max(shifted mean, random-anchor mean); the gate stays share >= 0.6. Only this gate changes; samples, lift, p and q are copied from the stored results.

## 1d

File: `reports/gann-proof-1d-2026-12-21.json` (sha256 `70cbc3b54c4c2807…`, unchanged from pre-registration). Valid tests: 136, errors: 0.

- Old gate (>0.5): fold-gate failures 136/136; engine pass 0; pass after FDR 0.
- Corrected gate: fold-gate pass 13/136; engine pass with corrected gate **0**; still fail lift 136; still fail worst p 135; fail lift or p 136; pass after FDR **0**.
- Engine pass but BH FDR q > 0.05: none.

## 4h

File: `reports/gann-proof-4h-2026-12-21.json` (sha256 `344f7a08c87f0f07…`, unchanged from pre-registration). Valid tests: 119, errors: 0.

- Old gate (>0.5): fold-gate failures 119/119; engine pass 0; pass after FDR 0.
- Corrected gate: fold-gate pass 49/119; engine pass with corrected gate **1**; still fail lift 118; still fail worst p 108; fail lift or p 118; pass after FDR **0**.
- Engine pass but BH FDR q > 0.05: BTCUSDT cycle_49_type.

| Asset | Rule | n | Hit | Fold share old → new | Baseline | Lift shift | Lift anchor | p | q | Engine pass new | FDR pass |
|---|---|---|---|---|---|---|---|---|---|---|---|
| BTCUSDT | cycle_49_type | 18629 | 0.1606 | 0 → 1 | 0.1388 | 1.157 | 1.212 | 0.00662 | 0.11254 | true | false |
| ETHUSDT | cycle_45_type | 19155 | 0.1474 | 0 → 0.8 | 0.1405 | 1.049 | 1.118 | 0.00662 | 0.11254 | false | false |
| ETHUSDT | cycle_49_type | 18396 | 0.1531 | 0 → 0.8 | 0.1394 | 1.099 | 1.162 | 0.00662 | 0.11254 | false | false |
| SOLUSDT | cycle_49_type | 13979 | 0.1513 | 0 → 1 | 0.1336 | 1.132 | 1.201 | 0.00662 | 0.11254 | false | false |
| BNBUSDT | cycle_49_type | 18543 | 0.1491 | 0 → 0.8 | 0.1434 | 1.04 | 1.127 | 0.00662 | 0.11254 | false | false |
| BNBUSDT | cycle_120_type | 8025 | 0.1477 | 0 → 0.8 | 0.1435 | 1.029 | 1.114 | 0.00662 | 0.11254 | false | false |
| XRPUSDT | cycle_49_type | 18832 | 0.1524 | 0 → 1 | 0.1408 | 1.082 | 1.136 | 0.00662 | 0.11254 | false | false |
| ETHUSDT | cycle_90_type | 10748 | 0.1517 | 0 → 0.8 | 0.1397 | 1.086 | 1.153 | 0.01325 | 0.175194 | false | false |
| ADAUSDT | cycle_49_type | 18412 | 0.1464 | 0 → 0.8 | 0.1344 | 1.089 | 1.112 | 0.01325 | 0.175194 | false | false |
| BTCUSDT | cycle_45_type | 19399 | 0.1451 | 0 → 0.8 | 0.1398 | 1.038 | 1.092 | 0.01987 | 0.214957 | false | false |
| ETHUSDT | cycle_144_type | 6609 | 0.1459 | 0 → 0.8 | 0.1406 | 1.037 | 1.099 | 0.01987 | 0.214957 | false | false |

## 1w

File: `reports/gann-proof-1w-2026-12-21.json` (sha256 `dad19de7f3f97b72…`, unchanged from pre-registration). Valid tests: 136, errors: 0.

- Old gate (>0.5): fold-gate failures 134/136; engine pass 0; pass after FDR 0.
- Corrected gate: fold-gate pass 51/136; engine pass with corrected gate **0**; still fail lift 131; still fail worst p 136; fail lift or p 136; pass after FDR **0**.
- Engine pass but BH FDR q > 0.05: none.

## Totals (1d + 4h + 1w)

- Tests: 391. Old fold-gate failures: 389/391. Corrected fold-gate pass: 113/391. Engine pass with corrected gate: 1. Pass after BH FDR: 0.
- Conclusion: 0-pass and demotion conclusion stands. No Gann rule passed historical proof on 1d, 4h or 1w.
- Limits: the stored results have no per-fold control hit rates, so every fold is compared to the pooled, stricter control mean of its test. A full re-run must store per-fold control means. No DB change, no bot, no desk, no promotion.
