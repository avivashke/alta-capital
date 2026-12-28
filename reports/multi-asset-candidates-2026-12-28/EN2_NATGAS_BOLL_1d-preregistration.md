# Multi-Asset Candidate 11 — EN2_NATGAS_BOLL_1d — pre-registration

Registered: 2026-12-28, written BEFORE any backtest of this spec is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.
Batch: reports/multi-asset-candidates-2026-12-28/ (Aviv directive 2026-12-28 12:56 IST — strategies across all asset classes, not crypto only).

- **Source basis:** Natural gas is the second energy benchmark and behaves opposite to crude: violent mean reversion around weather-driven spikes. Technique A2 (Bollinger snapback in a non-trending regime) passed on AUDUSD; this spec applies it to natgas with a wider frozen stop (2.5 x ATR instead of 1.5) declared in advance for natgas volatility — a spec choice made before any data is seen, not a tuning response.
- **Non-duplication check:** Not in the registry (no energy strategy of any kind exists). A2's params are NOT copied blindly: the slAtr change is declared here, in the pre-registration, with its reason, before any backtest.

## Data and execution

- Source: Yahoo daily bars via the asset-TA data route (the same fetcher the existing forward ledgers use), closed bars only at run cut-off. Symbol: `NG=F`.
- Friction: per-fill friction frozen for this spec: spread 6 bp + slippage 4 bp per fill on $10,000 notional (futures-style, no commission line). SERIES CAVEAT, stated in advance: Yahoo continuous front-month futures (CL=F / NG=F) contain roll gaps; those gaps are part of the tested series and of any result, and are NOT adjusted away.
- Execution: signal evaluated strictly at the close of bar `i`; entry at the open of bar `i + 1`. One open position at a time; no compounding. Notional $10,000.
- Barriers (SL/TP) are active from the entry bar; if stop and target are both touched within one bar, the stop fills first (conservative); a gap past a barrier fills at the bar open. These are the frozen semantics of `src/asset_ta_forward_ledgers_rules.js`, unchanged.
## Frozen rules (single codified candidate, no parameter tuning)

Technique **A2** exactly as frozen in `src/asset_ta_forward_ledgers_rules.js` (the spec that passed on AUDUSD), applied to a new instrument with the wider stop declared in the source-basis note:

1. **Entry (long only):** at close of bar `i`, `close <= lower Bollinger band (20, 2.0)` AND `ADX(14) < 20` (a non-trending, stretched market) → enter LONG at open of bar `i + 1`.
2. **Stop-loss (set at entry):** `SL = entry - 2.5 x ATR(14)`.
3. **Take-profit (set at entry):** `TP = entry + 3 x ATR(14)`.
4. **Method exit:** if neither barrier triggers first, exit at the open of the bar after the first close at or above the Bollinger mid-band (SMA 20).
5. **Params (frozen):** `bollPeriod=20, bollMult=2, adxPeriod=14, adxMax=20, atrPeriod=14, slAtr=2.5, tpAtr=3`. No max-hold.

## Family, placebo, gates

- **Family:** this spec is one of 11 tests in the 2026-12-28 multi-asset batch. One Benjamini–Hochberg FDR correction at `α = 0.05` across the batch.
- **Placebo:** 500 seeded matched runs (same side distribution, same stop/target distance %, same max-hold bars; random non-overlapping entry bars outside ±5 bars of real signals). One-sided `p = (1 + count(placebo net >= real net)) / 501`.
- **Gate class:** **short-term** (registry gate policy, unchanged).
- **PASS only if ALL hold:** `trades >= 30` AND `net P&L > 0 after friction` AND `positive expectancy` AND `placebo p <= 0.05` AND `BH q <= 0.05`. Hit rate is NOT a criterion for this gate class.
- **On PASS only:** open a forward PAPER ledger (30 closed trades target), `paperOnly=true`, `promotionAllowed=false`. On FAIL: record and close without in-place tuning.

- **Intended demo-execution target if it passes and a forward ledger completes:** Paper only until a venue carrying natural gas exists. Demo/paper only at every stage; a separate venue wiring decision follows the platform-decision pattern, and `promotionAllowed` stays false until that venue track's own 30-trade proof completes.
