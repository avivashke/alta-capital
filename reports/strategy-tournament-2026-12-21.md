# Head-to-head strategy tournament — 2026-12-21

Generated 2026-12-21T13:33:41.971Z. Paper research only. No bot, desk, promotion or queue change.

## Protocol

- Symbols: BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, AVAXUSDT (1d), common window 2020-10-01 to 2026-12-21.
- Split: last 30% out-of-sample, 20-bar purge gap between IS and OOS. IS = bars before the gap; OOS = 2025-02-08 to 2026-12-20 (681 bars).
- Execution: signal on bar close, entry and signal exits at next bar open, gap-through stops, stop checked before target.
- Costs: realisticMode: venue crypto fees (0.055% taker), half spread (1bp/side), slippage (4bps entry/10bps stop), square-root impact on real volume, funding 0.025%/day (~9.1%/yr).
- Selection: declared default params only; no parameter search on the evaluation window. No strategy gets credit for in-sample-only profit.
- Multiple testing: Benjamini-Hochberg FDR q <= 0.05 on one-sided OOS bar-return t-test; deflated Sharpe with N = family size and trial Sharpe sd = 0.031586. Family size 100. Any BH FDR pass: NO.

## Pooled table (5 symbols, $25k each = $125k notional per strategy)

| Rank | Strategy | IS net | IS ret | IS Sharpe | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | min BH q | max DSR | 2x-cost OOS ret |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | gann_time_cycle | +$4740 | +3.79% | 0.29 | +$7297 | +5.84% | 5.85% | 0.87 | 2.25 | 55.2% | 58 | 0.40356 | 0.42 | +5.08% |
| 2 | gann_swing_sq9 | +$17224 | +13.78% | 0.65 | +$6805 | +5.44% | 4.01% | 0.68 | 2.58 | 56.3% | 48 | 0.40356 | 0.24 | +4.65% |
| 3 | gann_pro_confluence | +$9553 | +7.64% | 0.52 | +$6227 | +4.98% | 4.54% | 0.66 | 1.80 | 53.6% | 84 | 0.40356 | 0.26 | +3.99% |
| 4 | momentum | +$19392 | +15.51% | 0.76 | +$5946 | +4.76% | 5.85% | 0.61 | 1.69 | 50.7% | 75 | 0.40356 | 0.21 | — |
| 5 | ema_trend | +$9645 | +7.72% | 0.46 | +$5805 | +4.64% | 6.24% | 0.55 | 1.49 | 50.5% | 101 | 0.40356 | 0.43 | — |
| 6 | structure_pullback | +$14389 | +11.51% | 0.57 | +$5689 | +4.55% | 7.57% | 0.50 | 1.58 | 52.9% | 85 | 0.40356 | 0.27 | — |
| 7 | quant_volatility_stack | +$20072 | +16.06% | 0.72 | +$5635 | +4.51% | 6.92% | 0.55 | 1.62 | 51.9% | 79 | 0.40356 | 0.25 | — |
| 8 | multi_ema_stack | +$9600 | +7.68% | 0.44 | +$5467 | +4.37% | 7.71% | 0.51 | 1.63 | 51.9% | 79 | 0.40356 | 0.21 | — |
| 9 | macd_swing | +$9276 | +7.42% | 0.48 | +$5454 | +4.36% | 4.54% | 0.68 | 1.94 | 53.8% | 65 | 0.40356 | 0.39 | — |
| 10 | regime_trend | +$7670 | +6.14% | 0.38 | +$5069 | +4.06% | 5.23% | 0.50 | 1.52 | 52.0% | 75 | 0.40356 | 0.48 | — |
| 11 | horizon_alignment | +$9122 | +7.30% | 0.51 | +$4805 | +3.84% | 5.43% | 0.68 | 2.33 | 62.2% | 37 | 0.40356 | 0.42 | — |
| 12 | vol_breakout | +$17926 | +14.34% | 0.71 | +$4462 | +3.57% | 5.06% | 0.46 | 1.65 | 55.1% | 78 | 0.40356 | 0.23 | — |
| 13 | breakout | +$20823 | +16.66% | 0.81 | +$4376 | +3.50% | 7.11% | 0.44 | 1.53 | 48.0% | 75 | 0.40356 | 0.31 | — |
| 14 | sr_level_bounce | -$10831 | -8.66% | -0.73 | +$1980 | +1.58% | 1.97% | 0.54 | 2.75 | 70.0% | 10 | 0.40356 | 0.50 | — |
| 15 | supertrend_adx | +$15734 | +12.59% | 0.67 | +$1250 | +1.00% | 6.51% | 0.13 | 1.17 | 48.5% | 68 | 0.45545 | 0.12 | — |
| 16 | rsi_reversion | -$3735 | -2.99% | -0.34 | +$958 | +0.77% | 0.59% | 0.38 | 99.00 | 100.0% | 2 | 0.40356 | 0.50 | — |
| 17 | mean_reversion_z | -$7170 | -5.74% | -0.51 | +$681 | +0.54% | 2.98% | 0.00 | 1.27 | 52.9% | 17 | 0.44003 | 0.16 | — |
| 18 | regime_reversion | -$1280 | -1.02% | -0.18 | +$284 | +0.23% | 2.34% | -0.13 | 1.24 | 44.4% | 9 | 0.40356 | 0.33 | — |
| 19 | ignition_continuation | +$8551 | +6.84% | 0.47 | -$704 | -0.56% | 8.32% | -0.16 | 0.92 | 44.1% | 68 | 0.44003 | 0.13 | — |
| 20 | squeeze_breakout | +$836 | +0.67% | 0.08 | -$712 | -0.57% | 2.59% | -0.27 | 0.27 | 28.6% | 7 | 0.46422 | 0.50 | — |
| — | BASELINE buy-and-hold | +$963633 | +770.91% | 0.76 | -$85737 | -68.59% | 96.27% | -0.54 | 0.00 | 0.0% | 5 | — | — | — |
| — | BASELINE naive SMA50 long/flat | +$23041 | +18.43% | 0.92 | -$863 | -0.69% | 4.61% | -0.28 | 0.83 | 46.9% | 32 | — | — | — |

Legend: IS/OOS net = after all costs in USD on $25k per symbol; ret = net / capital; min BH q = smallest q among the strategy's 5 symbol tests; max DSR = deflated Sharpe (N=100 trials); 2x-cost = OOS net return when all costs double (top 3 only).

## Per-symbol OOS detail (top 5 strategies by pooled OOS net)

| Strategy | Symbol | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | p | BH q | DSR | +blocks/4 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| gann_time_cycle | BTCUSDT | +$2569 | +10.28% | 1.98% | 1.40 | 4.85 | 83.3% | 12 | 2.79e-2 | 0.40356 | 0.422 | 3/4 |
| gann_time_cycle | ETHUSDT | +$597 | +2.39% | 5.85% | 0.39 | 1.33 | 33.3% | 12 | 2.97e-1 | 0.50717 | 0.057 | 3/4 |
| gann_time_cycle | SOLUSDT | +$674 | +2.70% | 2.14% | 0.60 | 1.78 | 44.4% | 9 | 2.07e-1 | 0.47156 | 0.093 | 1/4 |
| gann_time_cycle | BNBUSDT | +$2073 | +8.29% | 4.80% | 0.91 | 1.92 | 52.9% | 17 | 1.07e-1 | 0.40356 | 0.192 | 3/4 |
| gann_time_cycle | AVAXUSDT | +$1383 | +5.53% | 2.10% | 1.05 | 7.29 | 62.5% | 8 | 7.53e-2 | 0.40356 | 0.240 | 2/4 |
| gann_swing_sq9 | BTCUSDT | +$1948 | +7.79% | 2.97% | 0.97 | 3.07 | 55.6% | 9 | 9.36e-2 | 0.40356 | 0.201 | 4/4 |
| gann_swing_sq9 | ETHUSDT | +$2125 | +8.50% | 3.62% | 1.04 | 3.72 | 75.0% | 12 | 7.70e-2 | 0.40356 | 0.241 | 3/4 |
| gann_swing_sq9 | SOLUSDT | +$774 | +3.10% | 3.10% | 0.50 | 1.85 | 40.0% | 10 | 2.45e-1 | 0.49432 | 0.076 | 2/4 |
| gann_swing_sq9 | BNBUSDT | +$2104 | +8.41% | 4.01% | 1.04 | 2.87 | 61.5% | 13 | 7.87e-2 | 0.40356 | 0.242 | 2/4 |
| gann_swing_sq9 | AVAXUSDT | -$146 | -0.58% | 3.77% | -0.14 | 0.74 | 25.0% | 4 | 5.77e-1 | 0.68748 | 0.011 | 1/4 |
| gann_pro_confluence | BTCUSDT | +$1947 | +7.79% | 3.18% | 1.07 | 3.08 | 70.6% | 17 | 7.28e-2 | 0.40356 | 0.257 | 3/4 |
| gann_pro_confluence | ETHUSDT | +$1411 | +5.64% | 3.73% | 0.82 | 1.77 | 52.9% | 17 | 1.32e-1 | 0.44003 | 0.157 | 3/4 |
| gann_pro_confluence | SOLUSDT | +$121 | +0.48% | 4.41% | 0.09 | 1.06 | 40.0% | 15 | 4.50e-1 | 0.64694 | 0.022 | 1/4 |
| gann_pro_confluence | BNBUSDT | +$1643 | +6.57% | 4.54% | 0.71 | 1.70 | 44.4% | 18 | 1.66e-1 | 0.44003 | 0.127 | 3/4 |
| gann_pro_confluence | AVAXUSDT | +$1105 | +4.42% | 4.41% | 0.62 | 2.44 | 58.8% | 17 | 1.98e-1 | 0.47156 | 0.105 | 3/4 |
| momentum | BTCUSDT | +$1850 | +7.40% | 2.99% | 0.98 | 2.28 | 66.7% | 15 | 9.01e-2 | 0.40356 | 0.213 | 3/4 |
| momentum | ETHUSDT | +$607 | +2.43% | 5.85% | 0.36 | 1.26 | 37.5% | 16 | 3.13e-1 | 0.51292 | 0.055 | 3/4 |
| momentum | SOLUSDT | -$208 | -0.83% | 4.56% | -0.12 | 0.90 | 35.7% | 14 | 5.67e-1 | 0.68748 | 0.011 | 1/4 |
| momentum | BNBUSDT | +$2106 | +8.42% | 5.10% | 0.92 | 1.96 | 50.0% | 16 | 1.04e-1 | 0.40356 | 0.194 | 2/4 |
| momentum | AVAXUSDT | +$1590 | +6.36% | 3.75% | 0.90 | 3.40 | 64.3% | 14 | 1.09e-1 | 0.40356 | 0.186 | 3/4 |
| ema_trend | BTCUSDT | +$1543 | +6.17% | 3.18% | 0.77 | 1.86 | 61.1% | 18 | 1.48e-1 | 0.44003 | 0.144 | 3/4 |
| ema_trend | ETHUSDT | -$449 | -1.80% | 6.09% | -0.19 | 0.88 | 34.8% | 23 | 6.03e-1 | 0.70143 | 0.009 | 3/4 |
| ema_trend | SOLUSDT | +$50 | +0.20% | 4.38% | 0.05 | 1.02 | 38.9% | 18 | 4.74e-1 | 0.64694 | 0.028 | 1/4 |
| ema_trend | BNBUSDT | +$1689 | +6.76% | 6.24% | 0.72 | 1.61 | 50.0% | 20 | 1.62e-1 | 0.44003 | 0.130 | 2/4 |
| ema_trend | AVAXUSDT | +$2973 | +11.89% | 3.81% | 1.40 | 3.27 | 68.2% | 22 | 2.83e-2 | 0.40356 | 0.429 | 3/4 |

## Baselines per symbol (OOS)

| Symbol | Buy&hold net | Buy&hold ret | Buy&hold maxDD | Naive SMA50 net | Naive SMA50 ret | Naive SMA50 maxDD | Naive SMA50 Sharpe | Naive SMA50 trades |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BTCUSDT | -$17131 | -68.52% | 77.34% | +$149 | +0.60% | 3.61% | 0.15 | 7 |
| ETHUSDT | -$14448 | -57.79% | 81.06% | -$205 | -0.82% | 4.58% | -0.19 | 7 |
| SOLUSDT | -$21418 | -85.67% | 90.90% | -$997 | -3.99% | 4.61% | -1.20 | 4 |
| BNBUSDT | -$9643 | -38.57% | 74.19% | +$603 | +2.41% | 4.60% | 0.34 | 11 |
| AVAXUSDT | -$23096 | -92.39% | 96.27% | -$413 | -1.65% | 3.94% | -0.51 | 3 |

## Audit fixes applied in this step

- `src/backtest.js`: in strict next-bar-open mode, signal-only exits (flip / flat / time stop) now fill at the NEXT bar open, not the same bar close. Before this fix those exits had a one-bar free look at the close.
- `src/validation_stats.js`: added BH FDR, deflated Sharpe and CSCV PBO.
- Tests: `scripts/test_backtest_engine.mjs`.

## Proof limits

- Default params are declared, not fitted here. They were chosen earlier by the project, so this is not a fully pre-registered first look; the OOS window is untouched by this run.
- Funding is charged on both sides; crypto universe only; survivorship over the current symbol list is not eliminated.
