# Multi-asset candidate batch — 2026-12-28

Pre-registered under Aviv's directive of 2026-12-28 12:56 IST: strategies
across ALL asset classes, not crypto only, each class with its own families.
Full inventory and promotion record:
`reports/multi-asset-expansion-2026-12-28.md`.

Status of every spec in this folder: **queued_preregistered** — frozen in
writing BEFORE any backtest, `paperOnly=true`, `promotionAllowed=false`.
Machine-readable manifest: `queue.json`.

| # | Spec | Class | Technique | Sides |
|---|---|---|---|---|
| 1 | FX1_EURUSD_DONCHIAN_1d | FX majors | DON trend breakout | both |
| 2 | FX2_EURUSD_RSI2_1d | FX majors | E1 (frozen) | long |
| 3 | FX3_GBPUSD_BOLL_1d | FX majors | A2 (frozen) | long |
| 4 | MT1_XAGUSD_DONCHIAN_1d | Metals | DON trend breakout | both |
| 5 | MT2_XAUUSD_RSI2_1d | Metals | E1 (frozen) | long |
| 6 | IX1_US500_RSI2_1d | US indices | E1 (frozen) | long |
| 7 | IX2_USTEC_DONCHIAN_1d | US indices | DON trend breakout | both |
| 8 | EQ1_AAPL_RSI2_1d | US large-cap stocks | E1 (frozen) | long |
| 9 | EQ2_MSFT_DONCHIAN_1d | US large-cap stocks | DON trend breakout | both |
| 10 | EN1_WTI_DONCHIAN_1d | Energy | DON trend breakout | both |
| 11 | EN2_NATGAS_BOLL_1d | Energy | A2 (wide-stop variant, declared ex-ante) | long |

Gate (unchanged, short-term class): n ≥ 30, net > 0 after friction,
positive expectancy, placebo p ≤ 0.05, BH q ≤ 0.05 across this 11-spec
family. PASS → forward paper ledger opens. FAIL → closed, no re-tuning.
Every spec is a new technique×instrument combination; no failed strategy
was re-run or re-parameterised (the single declared exception is
EN2's wider stop, frozen in its pre-registration with its reason, before
any data was seen).
