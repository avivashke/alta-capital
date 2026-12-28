# Multi-Asset Candidate 9 — EQ2_MSFT_DONCHIAN_1d — pre-registration

Registered: 2026-12-28, written BEFORE any backtest of this spec is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.
Batch: reports/multi-asset-candidates-2026-12-28/ (Aviv directive 2026-12-28 12:56 IST — strategies across all asset classes, not crypto only).

- **Source basis:** MSFT, like AAPL, has only ever been tested under the Ziv/Gann method (both FAIL). MSFT's multi-year trending character makes a Donchian trend spec the complementary single-stock test alongside EQ1's mean-reversion spec — one of each method kind for the class.
- **Non-duplication check:** Not in the registry as a trend spec: MSFT appears only in ZIV_MSFT_1d and ZIV_WK_RETEST_MSFT. New technique x instrument combination.

## Data and execution

- Source: Yahoo daily bars via the asset-TA data route (the same fetcher the existing forward ledgers use), closed bars only at run cut-off. Symbol: `MSFT`.
- Friction: the frozen asset-TA equity friction model (`computeAssetTrade`, venue `equity`): commission `max($1, shares x $0.005)` per fill, spread 2 bp per fill, slippage 4 bp per fill. Whole shares, `floor(10000 / entry)`.
- Execution: signal evaluated strictly at the close of bar `i`; entry at the open of bar `i + 1`. One open position at a time; no compounding. Notional $10,000.
- Barriers (SL/TP) are active from the entry bar; if stop and target are both touched within one bar, the stop fills first (conservative); a gap past a barrier fills at the bar open. These are the frozen semantics of `src/asset_ta_forward_ledgers_rules.js`, unchanged.
## Frozen rules (single codified candidate, no parameter tuning)

Technique **DON** (Donchian channel trend breakout), defined here in the asset-TA runner's entry/exit shape:

1. **Entry (both sides):** at close of bar `i`, `close > max(high, prior 20 bars)` → enter LONG at open of bar `i + 1`; `close < min(low, prior 20 bars)` → enter SHORT at open of bar `i + 1`. (Channel uses bars `i-20 .. i-1`, never the signal bar itself.)
2. **Stop-loss (set at entry):** long `SL = entry - 2.0 x ATR(14)`; short `SL = entry + 2.0 x ATR(14)`.
3. **Take-profit (set at entry):** long `TP = entry + 4.0 x ATR(14)`; short `TP = entry - 4.0 x ATR(14)`.
4. **Method exit:** if neither barrier triggers first, exit at the open of the bar after the first close beyond the opposite 10-bar channel (long: close < min(low, prior 10 bars); short: close > max(high, prior 10 bars)).
5. **Time stop:** close at the open of bar `entryIdx + 30` if still open.
6. **Params (frozen):** `donchianEntry=20, donchianExit=10, atrPeriod=14, slAtr=2.0, tpAtr=4.0, maxHoldBars=30`.

## Family, placebo, gates

- **Family:** this spec is one of 11 tests in the 2026-12-28 multi-asset batch. One Benjamini–Hochberg FDR correction at `α = 0.05` across the batch.
- **Placebo:** 500 seeded matched runs (same side distribution, same stop/target distance %, same max-hold bars; random non-overlapping entry bars outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **short-term** (registry gate policy, unchanged).
- **PASS only if ALL hold:** `trades >= 30` AND `net P&L > 0 after friction` AND `positive expectancy` AND `placebo p <= 0.05` AND `BH q <= 0.05`. Hit rate is NOT a criterion for this gate class.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), `paperOnly=true`, `promotionAllowed=false`. On FAIL: record and close without in-place tuning.

- **Intended demo-execution target if it passes and a forward ledger completes:** Alpaca paper (real MSFT) once the account exists; MT5 demo also lists US stocks tradeMode=4. Demo/paper only at every stage; a separate venue wiring decision follows the platform-decision pattern, and `promotionAllowed` stays false until that venue track's own 30-trade proof completes.
