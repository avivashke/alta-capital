# Tournament strengthening — 2026-12-21

Generated 2026-12-21T13:39:08.525Z. Paper research only. No bot, desk, promotion or queue change.

Pre-declared: KEEP only if pooled OOS net P&L and Sharpe both improve, worst DD rises <= 1.0pp, and trades >= 70% of baseline.

Targets: best OOS = gann_time_cycle; second = gann_swing_sq9; weakest link with >=30 OOS trades = ignition_continuation.

## Before / after (pooled OOS, 5 symbols, $125k per strategy)

| Target | Variant | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | Skipped costly | Positive blocks/8 | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| gann_time_cycle | baseline | +$7297 | +5.84% | 5.85% | 0.87 | 2.25 | 55.2% | 58 | 0 | 4/8 | — |
| gann_time_cycle | volTarget | +$8781 | +7.02% | 6.53% | 0.99 | 2.61 | 55.2% | 58 | 0 | 4/8 | KEEP |
| gann_time_cycle | costAware10 | +$7297 | +5.84% | 5.85% | 0.87 | 2.25 | 55.2% | 58 | 0 | 4/8 | REVERT |
| gann_time_cycle | volTarget+costAware10 | +$8781 | +7.02% | 6.53% | 0.99 | 2.61 | 55.2% | 58 | 0 | 4/8 | KEEP |
| gann_swing_sq9 | baseline | +$6805 | +5.44% | 4.01% | 0.68 | 2.58 | 56.3% | 48 | 0 | 6/8 | — |
| gann_swing_sq9 | volTarget | +$7390 | +5.91% | 5.97% | 0.69 | 2.6 | 56.3% | 48 | 0 | 5/8 | REVERT |
| gann_swing_sq9 | costAware10 | +$6805 | +5.44% | 4.01% | 0.68 | 2.58 | 56.3% | 48 | 0 | 6/8 | REVERT |
| gann_swing_sq9 | volTarget+costAware10 | +$7390 | +5.91% | 5.97% | 0.69 | 2.6 | 56.3% | 48 | 0 | 5/8 | REVERT |
| ignition_continuation | baseline | -$704 | -0.56% | 8.32% | -0.16 | 0.92 | 44.1% | 68 | 0 | 5/8 | — |
| ignition_continuation | volTarget | -$1761 | -1.41% | 10.29% | -0.31 | 0.8 | 44.1% | 68 | 0 | 4/8 | REVERT |
| ignition_continuation | costAware10 | -$704 | -0.56% | 8.32% | -0.16 | 0.92 | 44.1% | 68 | 0 | 5/8 | REVERT |
| ignition_continuation | volTarget+costAware10 | -$1761 | -1.41% | 10.29% | -0.31 | 0.8 | 44.1% | 68 | 0 | 4/8 | REVERT |

## Parameter plateau (declared defaults +/-10%, integer params +/-1 step)

| Strategy | Variants | OOS-positive variants | Share | Base net | Best variant net | Worst variant net | CSCV PBO |
|---|---:|---:|---:|---:|---:|---:|---:|
| gann_time_cycle | 13 | 13 | 1 | +$7297 | +$7297 | +$3034 | 0.943 (70 splits) |
| gann_swing_sq9 | 5 | 5 | 1 | +$6805 | +$7891 | +$5178 | 0.2 (70 splits) |

## What was kept

- gann_time_cycle: kept volTarget.
- gann_swing_sq9: no change kept (variants rejected).
- ignition_continuation: no change kept (variants rejected).

Notes: funding is charged on both sides; crypto-only universe; OOS is a deep bear market (Feb 2025 - Dec 2026), so long/short trend rules look better than buy-and-hold. A kept variant is only a candidate configuration for further validation, not a promotion.
