# Multi-Asset Candidate 6 — IX1_US500_RSI2_1d — pre-registration

Registered: 2026-12-28, written BEFORE any backtest of this spec is run.
`paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false` | No live orders.
Batch: reports/multi-asset-candidates-2026-12-28/ (Aviv directive 2026-12-28 12:56 IST — strategies across all asset classes, not crypto only).

- **Source basis:** No strategy in the registry targets a US index instrument directly — index exposure exists only through the SPY/QQQ ETFs. Technique E1 passed on SPY itself; this spec tests the identical frozen method on the underlying S&P 500 cash series, which is what a broker index CFD tracks. It is the natural first candidate for the broker MT5 demo route approved on 2026-12-28.
- **Non-duplication check:** Not in the registry (no ^GSPC / US500 strategy exists). Distinct from E1_SPY_RSI2_1d by instrument (cash index series vs the ETF) — the pair of results together measure the ETF-vs-index basis honestly instead of assuming it away.

## Data and execution

- Source: Yahoo daily bars via the asset-TA data route (the same fetcher the existing forward ledgers use), closed bars only at run cut-off. Symbol: `^GSPC`.
- Friction: the frozen asset-TA equity friction model (commission `max($1, shares x $0.005)`, spread 2 bp, slippage 4 bp per fill) applied to the index series as the signal instrument. BASIS CAVEAT, stated in advance: signals are computed on the cash index series; any future demo execution would be on the broker's index CFD (US500 / USTEC), whose quotes track but do not equal the cash series. A PASS therefore proves the method on the index series, and the demo track must report its own executed fills separately — the two are never merged.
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

- **Intended demo-execution target if it passes and a forward ledger completes:** Broker MT5 demo CFD (US500) once that account exists; until then paper only. Demo/paper only at every stage; a separate venue wiring decision follows the platform-decision pattern, and `promotionAllowed` stays false until that venue track's own 30-trade proof completes.
