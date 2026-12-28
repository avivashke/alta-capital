# Multi-Asset Candidate 3 — FX3_GBPUSD_BOLL_1d — pre-registration

Registered: 2026-12-28, written BEFORE any backtest of this spec is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.
Batch: reports/multi-asset-candidates-2026-12-28/ (Aviv directive 2026-12-28 12:56 IST — strategies across all asset classes, not crypto only).

- **Source basis:** Technique A2 (Bollinger lower-band snapback gated by ADX < 20) passed the unchanged gate on AUDUSD (66 trades, net +$1,517.07). GBPUSD is the second-most-liquid major and has never been tested in this system in any form.
- **Non-duplication check:** Not in the registry (no GBPUSD strategy exists). Distinct from A2_AUDUSD_BOLL_1d by instrument; params are copied frozen, not re-tuned.

## Data and execution

- Source: Yahoo daily bars via the asset-TA data route (the same fetcher the existing forward ledgers use), closed bars only at run cut-off. Symbol: `GBPUSD=X`.
- Friction: the frozen asset-TA FX friction model (`computeAssetTrade`, venue `fx`) — identical treatment to A2_AUDUSD_BOLL_1d, including the 0.002%-per-day carry charge on notional. No new friction assumptions.
- Execution: signal evaluated strictly at the close of bar `i`; entry at the open of bar `i + 1`. One open position at a time; no compounding. Notional $10,000.
- Barriers (SL/TP) are active from the entry bar; if stop and target are both touched within one bar, the stop fills first (conservative); a gap past a barrier fills at the bar open. These are the frozen semantics of `src/asset_ta_forward_ledgers_rules.js`, unchanged.
## Frozen rules (single codified candidate, no parameter tuning)

Technique **A2** exactly as frozen in `src/asset_ta_forward_ledgers_rules.js` (the spec that passed on AUDUSD), applied to a new instrument:

1. **Entry (long only):** at close of bar `i`, `close <= lower Bollinger band (20, 2.0)` AND `ADX(14) < 20` (a non-trending, stretched market) → enter LONG at open of bar `i + 1`.
2. **Stop-loss (set at entry):** `SL = entry - 1.5 x ATR(14)`.
3. **Take-profit (set at entry):** `TP = entry + 2 x ATR(14)`.
4. **Method exit:** if neither barrier triggers first, exit at the open of the bar after the first close at or above the Bollinger mid-band (SMA 20).
5. **Params (frozen):** `bollPeriod=20, bollMult=2, adxPeriod=14, adxMax=20, atrPeriod=14, slAtr=1.5, tpAtr=2`. No max-hold.

## Family, placebo, gates

- **Family:** this spec is one of 11 tests in the 2026-12-28 multi-asset batch. One Benjamini–Hochberg FDR correction at `α = 0.05` across the batch.
- **Placebo:** 500 seeded matched runs (same side distribution, same stop/target distance %, same max-hold bars; random non-overlapping entry bars outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **short-term** (registry gate policy, unchanged).
- **PASS only if ALL hold:** `trades >= 30` AND `net P&L > 0 after friction` AND `positive expectancy` AND `placebo p <= 0.05` AND `BH q <= 0.05`. Hit rate is NOT a criterion for this gate class.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), `paperOnly=true`, `promotionAllowed=false`. On FAIL: record and close without in-place tuning.

- **Intended demo-execution target if it passes and a forward ledger completes:** MT5 demo (GBPUSD tradeMode=4 on MetaQuotes-Demo). Demo/paper only at every stage; a separate venue wiring decision follows the platform-decision pattern, and `promotionAllowed` stays false until that venue track's own 30-trade proof completes.
