# Nostro Critique — 2026-12-22

**Scope:** paper/audit only. No live trading, no spending, no new credits. Read-only inspection of `src/nostro*.js`, `data/state.json`, `scripts/desk_pl_friction.mjs`, and the Nostro-related test files.

---

## 1. Tests: real pass/fail results

No test file has "nostro" in its name. Six test files mention Nostro in their content. The only test script in `package.json` is `test:hardening`. I ran all six with `node`:

| Test file | Result | Exit |
|---|---|---|
| `scripts/test_hardening.mjs` | 28 checks passed | 0 |
| `scripts/test_live_risk_guardrails.mjs` | 5 passed, 0 failed | 0 |
| `scripts/test_drawdown_stop_scope.mjs` | 6 passed, 0 failed | 0 |
| `scripts/test_desk_display.mjs` | 9 checks passed | 0 |
| `scripts/test_backtest_gate.mjs` | 38 passed, 0 failed | 0 |
| `scripts/test_paper_entry_book_parity.mjs` | 4 passed, 0 failed | 0 |

All 90 checks pass. No failures.

What the Nostro-specific checks actually assert:
- `test_hardening`: "no standalone nostro account exists by default", "a 15-trade, 0.21R daily bot cannot pass a challenge window", "a challenge book with enough trades is viable", "investment track needs daily legs, shadow days and fill agreement", and the round-trip fee / funding / lot / impact rules.
- `test_live_risk_guardrails`: kill switch blocks the two Nostro ETH desks; stale/missing/bad prices fail closed; risk log persists the `main_50k` baseline on allow and block paths.
- `test_drawdown_stop_scope`: the legacy $100k book at 97.6% DD does not trigger the drawdown stop for the Nostro ETH desks, while the real `main_50k` book does; static trace that `firm.js` wires the risk book into `evaluateTradeRisk`.
- `test_desk_display`: both Nostro ETH 4h desks show book values (equity 9786.63, net -213.37 each), not zeros.
- `test_backtest_gate`: the strict backtest gate blocks failed OOS, low PF, too few trades, high DD, untested configs, non-positive 2x-cost return; and traces that the Nostro replacement path checks the gate.
- `test_paper_entry_book_parity`: the Nostro ETH desk order is sized on `main_50k`; kill switch and bad price block before execution.

## 2. Are these tests meaningful or vacuous?

**Meaningful as guardrail tests; not proof of profit.**

They are real, behavioral tests: they build state objects, call the actual functions (`evaluateTradeRisk`, `hubOnDeskOpen`, `evaluateBacktestGate`, `syncDeskLiveFromBook`, `standingNostroLegs`-style helpers), and assert concrete outcomes and static code traces. They would catch a regression that lets a synthetic/blocked desk trade, ignores the kill switch, lets stale prices fill, or skips the backtest gate. That is useful safety coverage.

They are **not** validation that the Nostro strategies have an edge. No test runs a real walk-forward, checks the holdout is untouched, measures multiple-testing error, or asserts a net-of-friction positive expectancy. The "challenge book" tests use fixed synthetic inputs (e.g. 15-trade 0.21R daily bot), not the actual bot distributions. So: meaningful for integrity/risk controls, vacuous for profitability.

The prior partial finding stands: data-integrity guards are real. Synthetic candles/quotes are rejected on live paths; synthetic market state blocks Nostro readiness; compliance/payout checks verify the data provider. Tests confirm the guards are wired.

## 3. Accounting audit vs the Nostro files

Files read: `src/nostro.js`, `src/nostro_proof.js`, `src/nostro_limits.js`, `src/nostro_feasibility.js`, `src/nostro_book.js`, `src/fee_schedule.js`, `src/backtest.js`, `src/measure.js`.

### 3.1 Point-in-time / no lookahead — execution path is honest, validation chain is not

**Good:**
- `runNostroBot` uses the strict execution model: `realisticMode:true`, `nextBarOpen:true`, `gapStopFill:true`, `entrySlippageBps:4`, `stopSlippageBps:10`, per-venue fees and funding. Signals are formed on a bar close and filled at the next bar open. No same-bar fill.
- `evaluateCurveAgainstNostro` uses `prevEq` as the day-start equity, so a daily candle's own close does not set its start-of-day baseline. It requires real trade dates for trading-day counting, and the funded payout is computed inside one payout cycle, not over the rest of the curve.
- `src/nostro_book.js` explicitly refuses to call a book viable when expectancy, trade count, consistency share, or time-to-target fails, and refuses standalone Nostro legs unless `QUALIFIED_NOSTRO`.

**Problems:**
1. **The 30% "OOS" is not untouched.** In `runNostroBot`, `optimize({ candles, ... })` runs over the full `candles` array before `runBacktest`/`runStrictNostroPayoutProof` slice the last 30% as OOS. The parameters were chosen using that window. The same applies to `frozenHoldout`: it is computed from `splitFrozenHoldout(candles)` after optimization on the full series, not after `trainCandlesFor(candles)`. In `firm.js` desk cycles the search uses `trainCandlesFor`, but Nostro's `runNostroBot` does not. This is a real holdout violation: the reported holdout/out-of-sample figures are selection-biased.
2. **Challenge-window intrabar drawdown uses the known exit price.** In `simulateSingleStrictChallenge`, the worst intrabar price for an open trade is clamped by the trade's known `exit` when the trade is a loser (`Math.max(c.l, openTrade.exit ...)` for longs). On bars before the exit, a real low below the exit price would be ignored. This makes the intrabar daily-loss / total-DD check optimistic on losing trades.
3. **Single split, not walk-forward.** `runStrictNostroPayoutProof` uses 24 rolling *start dates* on one full-history trade list plus one 70/30 slice. That is a start-date robustness check, not a walk-forward with retraining per fold. The `oos.folds` field is 0 on disabled bots and absent on the rest.
4. **Monte Carlo is a shuffle, not a path proof.** `runNostroMonteCarloSim` reshuffles trade day-groups with a seeded RNG and treats each day-group as independent. That destroys serial correlation, regime clustering, and cross-bot correlation. When fewer than 12 real trades exist it silently falls back to a hardcoded reference sample and reports `usingRealTrades:false`. The resulting `cumulativeFundedProb` and `expectedValueUsd` are illustrative, not a statistical proof.

### 3.2 Friction consistency — the cost model is the same, but the two sides of the ledger disagree

- **Consistent model:** `runNostroBot` uses `fee_schedule.js` (crypto taker 0.055%, maker 0.02%, spread 2 bps, slippage 5 bps, funding 0.01%/8h; equity per-share commission, half-spread, taker slippage; MT5 spread/commission/swap) and the strict next-bar engine. `runStrictNostroPayoutProof` uses the firm's own spread/commission/slippage on top of that model. So the backtest charges fees, slippage, funding and impact — not just a headline fee.
- **The numbers are large.** Across the 12 Nostro bots' full-history backtests: total fees $53,340, total slippage $27,688, total funding $26,682 — against summed returns of 306.31% on $100k-notional accounts over multi-year windows. Friction is not a footnote; it is a large part of the gross edge.
- **Live paper does not agree with the backtest.** The two live Nostro ETH desks (`nostro_live_nostro_clone_gann_pro_eth_4h`, `nostro_live_nostro_clone_desk_eth_4h`) show net -$213.37 each, -2.134% each, fees $1.82 each; combined book net -$426.74, fees $3.64, tax $0. Each has 0 closed trades and 1 open position. They are the same ETHUSDT 4h breakout position counted twice.
- The backtest fills are modeled honestly (entry/stop slippage + funding). The live paper ledger currently has no closed trade to compare against, so the live-vs-backtest friction parity is unproven rather than proven.

### 3.3 Data-integrity guards

Real and tested: synthetic candles/quotes rejected on live paths, synthetic market state blocks Nostro readiness, compliance/payout checks verify the data provider. No change here.

## 4. Evidence-based verdict: could the Nostro bots profit after friction?

**Not proven. The evidence is not strong enough to say they would profit live after friction.**

### 4.1 Per-bot numbers (from `data/state.json`, strict backtest)

| Bot | Status | Strategy | Ret% | PF | Trades | MaxDD% | Holdout | Strict proof | EV/attempt | Rolling pass (best firm) |
|---|---|---|---|---:|---:|---:|---:|---|---:|---:|---|
| nostro_iron_vol_eth4h | funded | vol_breakout | 41.99 | 1.75 | 82 | 9.92 | +13.48 (ok) | PROVEN_EV_POSITIVE | +2347 | 66.7% |
| nostro_eth_st_4h | funded | supertrend_adx | 36.43 | 2.32 | 56 | 5.51 | +10.34 (ok) | PROVEN_EV_POSITIVE | +477 | 46.7% |
| nostro_clone_desk_eth_4h | funded | macd_swing | 22.51 | 1.29 | 105 | 12.41 | +8.90 (ok) | MARGINAL_NEEDS_TRIAL | +1265 | 53.3% |
| nostro_clone_desk_1d | funded | structure_pullback | 21.87 | 1.82 | 44 | 7.34 | +3.82 (ok) | PROVEN_EV_POSITIVE | +1662 | 11.4% |
| nostro_clone_yt_bot_gannastrotrader | funded | vol_breakout | 24.68 | 2.75 | 36 | 5.47 | +4.33 (ok) | PROVEN_EV_POSITIVE | +2002 | (not read) |
| nostro_nvda_macd_1d | funded | macd_swing | 53.57 | 3.27 | 42 | 10.38 | -1.92 (fail) | PROVEN_EV_POSITIVE | +7187 | 25.6% |
| nostro_gann_pro_btc4h | phase2 | gann_pro_confluence | 14.28 | 1.28 | 88 | 9.95 | +5.97 (ok) | NOT_PROVEN_HIGH_RISK | -540 | 13.3% |
| nostro_gann_pro_sol1d | phase2 | gann_pro_confluence | 15.48 | 2.61 | 27 | 5.56 | -1.50 (fail) | NOT_PROVEN_HIGH_RISK | -540 | 4.7% |
| nostro_clone_yt_bot_wd_gann_trader | phase2 | gann_swing_sq9 | 65.07 | 2.27 | 44 | 8.34 | +8.76 (ok) | NOT_PROVEN_HIGH_RISK | -372 | 25.0% |
| nostro_btc_st_4h | disabled | supertrend_adx | 2.58 | 1.07 | 105 | 7.52 | +4.29 (ok) | - | - | - |
| nostro_gann_pro_gld1d | disabled | gann_pro_confluence | 2.70 | 1.20 | 36 | 4.34 | +0.09 (ok) | - | - | - |
| nostro_spy_ema_1d | disabled | ema_trend | 5.15 | 1.42 | 47 | 4.32 | -0.34 (fail) | - | - | - |

Enabled bots: 9. Funded: 6. Phase2: 3. Disabled: 3.

### 4.2 Sample size

- Backtest samples are real but modest: 27–105 trades per bot over multi-year history on a single symbol/timeframe. Several bots have <40 trades (`nostro_clone_yt_bot_gannastrotrader` 36, `nostro_nvda_macd_1d` 42, `nostro_gann_pro_sol1d` 27), which is thin for a 4h/1d swing rule with regime dependence.
- Live sample: the Nostro trading room has 9 accounts, but only 3 accounts hold any trades; most are at 0 trades and equity 100,000. The only real fills are 3 small trades on `nostro_iron_vol_eth4h` (two duplicate accounts, same trade IDs/pattern) and 3 on `nostro_clone_yt_bot_gannastrotrader`. That is a live sample of roughly 6 fills, not 30 closed trades.
- The two live paper Nostro ETH desks have 0 closed trades and 1 shared open position each. Their only live P&L is unrealized: -$213.37 each.

### 4.3 Walk-forward / OOS and multiple testing

- **OOS is contaminated.** As noted in §3.1, the optimization runs before the 70/30 split and before the frozen holdout in `runNostroBot`. The "OOS positive" and "holdout ok" fields are therefore not clean out-of-sample evidence. Several bots' "funded" status relies on a frozen holdout that was computed after the parameter search saw the same bars.
- **No multiple-testing correction.** The fleet runs 12 templates (8 fixed + up to 4 desk clones), each with parameter search, risk-tier search, 6 firm profiles, and 24 rolling windows. No FDR, Benjamini-Hochberg, BSCV, or deflated-Sharpe step exists. A fixed threshold ("payout success ≥45%, EV>0, OOS>0") applied after that many trials does not control the false-discovery rate. 6 of 12 bots passing, including several that fail holdout or strict proof, is consistent with selection noise.
- **Monte Carlo is not independent evidence** (see §3.1, point 4).

### 4.4 What the live evidence says

- Live paper Nostro desks: net -$426.74 (2 × -$213.37), fees $3.64, no closed trades. Duplicated ETH position.
- The 8-symbol raw_bars ingest was fixed and verified this day (datasets 32, AVAX/DOGE/LINK/XRP 15m refreshed to 2026-12-22T14:00Z). So data freshness is now good; the problem is validation design, not stale data.
- **Verdict:** the backtested numbers are positive after the modeled friction, and the integrity/risk guards are real. But the validation chain that turns those numbers into a profit claim is broken in three places: the holdout/OOS is not untouched, the intrabar DD check uses known exits, and there is no multiple-testing control. Add to that a tiny live sample and a live paper book that is negative after friction with zero closed trades. Therefore the honest statement is: **"the bots show a positive backtested edge after modeled friction, but it is not proven and could disappear live; do not pay a challenge fee or treat this as profitable."**

### 4.5 What would make it credible

1. Move Nostro's search to `trainCandlesFor(candles)` (as the desk cycle does), so the holdout truly never enters the optimizer. Read the frozen holdout once after the search.
2. Replace the single 70/30 slice with a real walk-forward (folds with retraining per fold) and record those fold results.
3. Remove the exit-price clamp in `simulateSingleStrictChallenge`; worst intrabar price must be the candle low/high only.
4. Add a multiple-testing record: count variants tried (templates × params × risk tiers × firms) and require a deflated-Sharpe or FDR-style adjustment before "PROVEN_EV_POSITIVE".
5. For any live promotion change, use a pre-registered forward test like the existing `gann-forward-*` ledgers, and compare closed-live-trade friction with the modeled friction.
6. Fix the duplicate Nostro trading-room accounts (two accounts for the same `nostro_iron_vol_eth4h` and two for `nostro_eth_st_4h`) and the duplicated live ETH paper desk.

---

*Paper only. No live trading, no spending, no new credits.*
