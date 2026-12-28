# NotebookLM Candidate 5 — Stacked 3-Tranche Take-Profit Ladder + Breakeven-After-TP1 + Post-BE Cooldown Overlay — pre-registration

Registered: 2026-12-28, written BEFORE any isolated backtest is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.

- **Ingested hypothesis ID:** `nlm_5d9bac2e_5` (`reports/a2-notebooklm-hypotheses-2026-12-27.json`)
- **Source basis:** `research/notebooklm/outbox/candidate-hypotheses-2026-12-27.md` (H4 & H5), `research/notebooklm/outbox/2026-12-27-live-forex-trading-btcusd-stacked-entries-iuonCMJX6y0.md`, and `research/notebooklm/outbox/channels-inventory-2026-12-27.md` (subscribed channel `Live Forex Trading`, video `iuonCMJX6y0`). Because the video was a live stream with captions disabled and an undisclosed proprietary entry signal, **only the position-management overlay** (staggered TPs + breakeven-after-TP1 + post-BE cooldown) is codified and tested here on Alta's already-frozen baseline signals.
- **Non-duplication check:** Not in `data/research/strategy-registry.json`, not in `data/forward-ledgers/`, not in `reports/a2-research-queue-status-2026-12-27.md`. Distinct from `basket_exit_overlay` (which tested portfolio-level cross-symbol dollar stop/target/drawdown B1/B2/B3, not per-trade tranche TP ladders, breakeven stop moves, or post-BE re-entry cooldowns). Does NOT modify any existing forward ledger or strategy code.

## Data and execution

- Source: `data/alta.db` `candles_cache`, read-only, `tf = '1d'`, closed bars only at run cut-off.
- Frozen underlying entry-signal baselines (4-series family, read-only historical replay of the exact entry triggers already registered):
  1. `SPY` (`E1_SPY_RSI2_1d`: `close > SMA200` and `RSI(2) < 10`, initial SL distance `1.5 × ATR(14)`), 1993-01-29+.
  2. `QQQ` (`E1_QQQ_RSI2_1d`: `close > SMA200` and `RSI(2) < 10`, initial SL distance `1.5 × ATR(14)`), 1999-03-10+.
  3. `AUDUSD=X` (`A2_AUDUSD_BOLL_1d`: close `< BB_lower(20, 2)` with `ADX(14) < 20`, initial SL distance `1.5 × ATR(14)`), 2006-05-15+.
  4. `BNBUSDT` (`HM1_Rsi2AltSwing_BNB_1d`: `close > EMA200` and `RSI(2) < 10`, initial SL distance `2.0 × ATR(14)`), 2017-11-06+.
- Friction (applied independently to **each** of the 3 tranches so splitting into 3 orders pays real per-order commissions/spreads/slippage — no free tranche splitting):
  - Equity (`SPY`, `QQQ`): commission `max($1, min(shares × $0.005, trancheValue × 0.25%))` per tranche fill, spread 2 bp, slippage 4 bp.
  - FX (`AUDUSD=X`): spread 1.5 bp per fill, slippage 2 bp per fill, overnight swap/rollover per Alta FX table.
  - Crypto (`BNBUSDT`): taker fee 5.5 bp per fill, half-spread 1 bp, slippage 5 bp, funding 0.01% per 8 h held.
- Total fixed notional across the 3 tranches = `$10,000` (`$3,333.33` per tranche; whole shares per tranche for equities). No compounding. One active trade cluster per symbol at a time.
- Barriers active from entry bar; within any single bar, stop-loss is evaluated BEFORE take-profit (conservative worst-case ordering); gap past a barrier fills at bar open.

## Frozen rules (overlay vs single-tranche baseline, no parameter tuning)

1. **Entry (unchanged baseline trigger):**
   - At open of bar `i + 1` following a baseline entry signal on bar `i` (provided the symbol is not in post-BE cooldown), open 3 equal-notional tranches (`T1`, `T2`, `T3`) in the baseline direction.
2. **Explicit Stop-Loss construction (set at entry):**
   - All 3 tranches share the exact baseline initial structural stop: `SL_0 = entry - dir × R`, where `R` is the baseline's frozen ATR stop distance (`1.5 × ATR(14)(i)` for E1/A2; `2.0 × ATR(14)(i)` for HM1).
   - **Breakeven move (H4):** At the close of the bar in which `T1` fills at `TP1` (and only if `SL_0` was not hit on that same bar), update the stop-loss of remaining open tranches (`T2`, `T3`) starting on the next bar to `SL_BE = entry + dir × roundTripFrictionPrice` (breakeven net of round-trip friction).
3. **Explicit Take-Profit construction (set at entry — every tranche has an explicit TP, satisfying Alta's SL/TP guard):**
   - Tranche 1 (`T1`): `TP1 = entry + dir × 1.0 × R`.
   - Tranche 2 (`T2`): `TP2 = entry + dir × 2.0 × R`.
   - Tranche 3 (`T3`, capped runner): `TP3 = entry + dir × 3.5 × R`.
4. **Post-Breakeven Cooldown rule (H5):**
   - Whenever `T2` or `T3` exits at `SL_BE` (breakeven stop-out after `TP1` filled), activate a `5`-trading-bar same-direction cooldown on that symbol (`nextEligibleSignalIdx = exitIdx + 5`).
   - Also run a pre-registered ablation sub-table (reported for attribution, counted in the BH family if promoted; primary test is the combined H4+H5 overlay).
5. **Time exit:** Any tranche still open at open of bar `entryIdx + 10` closes at that bar's open.

## Family, placebo, gates

- **Family:** 4 tests (combined H4+H5 overlay × 4 baseline series). One Benjamini–Hochberg FDR correction at `α = 0.05`.
- **Placebo & paired baseline test:**
  1. 500 seeded matched placebo runs per series (same entry count, side, tranche SL/TP distances, bars held; random entry bar). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
  2. **Strict paired incremental falsifier (H4+H5):** compute `ΔNet = net_overlay − net_single_tranche_baseline` and `ΔMaxDD = maxDD_overlay − maxDD_baseline` on the identical entry-signal universe (accounting for the 3-tranche commission drag). The overlay FAILS if `ΔNet <= 0` even if absolute net > 0.
  3. **Profit-concentration audit (mandatory):** compute the share of total net P&L carried by the top 5 trades (especially `T3` runner fills). Explicitly flag if top-5 trades carry `> 100%` of total net P&L.
- **Gate class:** **short-term bottom line** (hit rate is NOT a criterion).
- **PASS only if ALL hold:** `trades >= 30` (measured as completed trade clusters, not 3× tranche count) AND `net P&L > 0 after friction` AND `positive expectancy per cluster` AND `ΔNet > 0 vs single-tranche baseline` AND `placebo p <= 0.05` AND `BH q <= 0.05`.
- **On PASS only:** open a forward PAPER ledger (30 closed trade clusters target), with `paperOnly=true`, `promotionAllowed=false`, `queueAllowed=false`. On FAIL: record and close without in-place tuning.
