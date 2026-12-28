# Multi-Asset Candidate 8 — EQ1_AAPL_RSI2_1d — pre-registration

Registered: 2026-12-28, written BEFORE any backtest of this spec is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.
Batch: reports/multi-asset-candidates-2026-12-28/ (Aviv directive 2026-12-28 12:56 IST — strategies across all asset classes, not crypto only).

- **Source basis:** AAPL has been tested only under the Ziv/Gann method (ZIV_AAPL_1d and the weekly retest — both FAIL). Technique E1, the system's replicated passer on SPY/QQQ, has never been run on any single stock except NVDA (E1_NVDA failed, a high-beta outlier). AAPL is the most liquid large-cap and the fairest single-stock E1 test.
- **Non-duplication check:** Not in the registry as an E1/asset-TA spec: AAPL appears only in the two ZIV entries. New technique x instrument combination; E1 params copied frozen from the SPY/QQQ specs.

## Data and execution

- Source: Yahoo daily bars via the asset-TA data route (the same fetcher the existing forward ledgers use), closed bars only at run cut-off. Symbol: `AAPL`.
- Friction: the frozen asset-TA equity friction model (`computeAssetTrade`, venue `equity`): commission `max($1, shares x $0.005)` per fill, spread 2 bp per fill, slippage 4 bp per fill. Whole shares, `floor(10000 / entry)`.
- Execution: signal evaluated strictly at the close of bar `i`; entry at the open of bar `i + 1`. One open position at a time; no compounding. Notional $10,000.
- Barriers (SL/TP) are active from the entry bar; if stop and target are both touched within one bar, the stop fills first (conservative); a gap past a barrier fills at the bar open. These are the frozen semantics of `src/asset_ta_forward_ledgers_rules.js`, unchanged.
## Frozen rules (single codified candidate, no parameter tuning)

Technique **E1** exactly as frozen in `src/asset_ta_forward_ledgers_rules.js` (the spec that passed on SPY and QQQ), applied to a new instrument:

1. **Entry (long only):** at close of bar `i`, `RSI(2) < 10` AND `close > SMA(200)` → enter LONG at open of bar `i + 1`.
2. **Stop-loss (set at entry):** `SL = entry - 1.5 x ATR(14)`.
3. **Take-profit (set at entry):** `TP = entry + 2.0 x ATR(14)`.
4. **Method exit:** if neither barrier triggers first, exit at the open of the bar after the first close above `SMA(5)`.
5. **Params (frozen):** `rsiPeriod=2, rsiLongLt=10, smaRegime=200, smaExit=5, atrPeriod=14, slAtr=1.5, tpAtr=2`. No max-hold.

## Family, placebo, gates

- **Family:** this spec is one of 11 tests in the 2026-12-28 multi-asset batch. One Benjamini–Hochberg FDR correction at `α = 0.05` across the batch.
- **Placebo:** 500 seeded matched runs (same side distribution, same stop/target distance %, same max-hold bars; random non-overlapping entry bars outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **short-term** (registry gate policy, unchanged).
- **PASS only if ALL hold:** `trades >= 30` AND `net P&L > 0 after friction` AND `positive expectancy` AND `placebo p <= 0.05` AND `BH q <= 0.05`. Hit rate is NOT a criterion for this gate class.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), `paperOnly=true`, `promotionAllowed=false`. On FAIL: record and close without in-place tuning.

- **Intended demo-execution target if it passes and a forward ledger completes:** Alpaca paper (real AAPL) once the account exists; MT5 demo also lists US stocks tradeMode=4. Demo/paper only at every stage; a separate venue wiring decision follows the platform-decision pattern, and `promotionAllowed` stays false until that venue track's own 30-trade proof completes.
