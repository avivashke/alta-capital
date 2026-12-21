# main_50k proof blockers — fix record — 2026-12-21 12:50–13:00 UTC

Paper only. Read-only diagnosis first, then code fixes. No server restart, no live trading.
Truth: `data/alta.db`, `firm_state` row `main`, book `main_50k` (state updated 2026-12-21T12:50:32Z).
Evidence: `reports/main50k-attribution-2026-12-21.json`.

## 1. The $20.77 reconciliation gap: cause

The gap was in the attribution script, not in the book.

- The script valued open lots from `book.track` lot entry prices. The book (`pf.positions`)
  values merged positions at weighted average cost.
- BTCUSDT merged position: quantity 0.23964176, average entry **45,938.296615**.
  Weighted track-lot entry: **46,025.046250**. Difference: **$86.75 per BTC × 0.23964 BTC
  = $20.79**.
- Cause of the difference: the `orphan_reconcile` close at 2026-12-21T07:14:09Z closed
  0.09408976 BTC @ 45,603.42 from the merged `BTCUSDT` position at average cost. The
  remaining desk track lots kept their original fill entries. Cash and equity are not
  affected. Only per-lot allocation shifts by $20.79.
- Position-level identity at 12:50Z:
  - 50,000.00 + 619.71 realised − 154.93 tax + (−884.05) unrealised − 19.14 open entry
    fees = **49,561.59** = stored equity. **Diff $0.00.**
  - Cash check: 31,304.47 cash + 19,141.17 open cost + 19.14 open fees = 50,464.78 =
    50,000 + 619.71 − 154.93. **Diff $0.00.**

### Fix

`scripts/main50k_attribution.mjs`:
- identity now uses merged `pf.positions` (average cost), the same basis as cash and equity;
- track-lot unrealised is adjusted by a per-symbol `basisDrift` allocation, shown explicitly
  in the report (BTCUSDT −$20.79);
- added `cashCheck` and `retention` blocks.

Before: identityBook 49,582.36 vs equity 49,561.59, **diff $20.78** (raw: diff $20.79).
After: identityBook 49,561.59 vs equity 49,561.59, **diff $0.00** (raw: diff $0.00).
No state write was needed. The book itself was already exact.

## 2. Trade retention: before / after

- Found: `HUB_DEFAULTS.maxTrades` was already 5000 in `src/portfolio_hub.js`, but
  `PaperPortfolio` still truncated trades to **500 events** in `buy`/`sell`/`deposit`/
  `toJSON`, and the current book carries **26 events (14 closes)** because the old
  25-event hub cap trimmed history before it was raised.
- Fix:
  - `src/paper_portfolio.js`: added `tradeLimit` (default 500), used for all trade-event
    slices; saved/loaded in JSON. Old data without `tradeLimit` keeps the default.
  - `src/portfolio_hub.js`: `hubTradeLimitFor(kind, hubCfg)` caps per book kind:
    **main 2000 events (~1000 closes), strategy 600 (~300 closes), mirror 500**, further
    bounded by `hubCfg.maxTrades`. `load()`/`save()` apply the cap and persist
    `tradeLimit`. Estimated worst case: main ≤ 660 KB JSON, strategy ≤ 200 KB.
  - Migration-safe: existing 26 events load unchanged; no trades rewritten or invented.
- Existing book after code change (read-only check): 26 events, 14 closes.
  **92 earlier closes are not recoverable** (trimmed under the old cap; not in state or
  backups). They stay aggregate-only and are flagged.
- Forward: main_50k will keep up to 2000 events (~1000 closes) instead of 500 events, so
  per-trade records stay long enough to judge desks (threshold 30 closes).

## 3. Forward ledger rerun

`node --no-warnings scripts/gann_forward_ledger.mjs` at 13:00Z:
- Status **open** — 0/30 closed trades; window starts 2026-12-21T16:00:00Z.
- `candles_cache` fresh: latest closed 4h bar opens 2026-12-21T08:00Z, cache updated
  12:39Z; continuity 0 expected / 0 missing.
- `raw_bars` still stale: BTCUSDT 4h last bar 2026-12-20T16:00Z, last ingested
  2026-12-20T19:57Z. Ledger does not use `raw_bars`; stale bars make it refuse to score.
- Baseline block now records gap $0.00, BTCUSDT basis drift $20.79, retention caps and
  the 92 non-recoverable closes.

## 4. Tests

- `scripts/test_hub_retention.mjs`: **6 passed, 0 failed** (default 500, raised 2000,
  kind caps, bounded by maxTrades, JSON round-trip, old data preserved, trim order, size bound).
- `scripts/test_paper_book.mjs`: 8 passed.
- `scripts/test_backtest_gate.mjs`: 38 passed.
- `scripts/test_gann_forward_ledger.mjs`: 33 passed.
- `scripts/main50k_attribution.mjs`: fresh read, diffBook 0, diffRaw 0.
