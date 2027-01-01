# copy_traders/

Copy-trading research & verification pipeline. Design: `../reports/copy-trading-design-2027-01-01.md`.
First watchlist: `../reports/copy-trading-watchlist-2027-01-01.md`.

- `registry.json` — one entry per followed trader: source, verification level + evidence,
  isolated `bookId`, mirror mode, status, cost. Tier is derived by `lib.classifyTier()`
  (A verified / B platform-tracked / W watchlist-never-mirrored) and validated by tests.
- `lib.mjs` — pure logic: tier classification, registry validation, mirrored-trade
  normalization under the mechanism-level SL/TP rule (trader stop if observable,
  else the Alta rule stop per the 2027-01-01 policy amendment in the design doc §8
  -> MIRRORED_WITH_ALTA_STOP; REJECTED_NO_STOP only when no stop is computable),
  friction, and the pre-registered graduation gate
  (>=30 mirrored trades AND >=30 days, net>0 after friction, placebo p<=0.05, BH q<=0.05;
  graduation = MT5-demo / Alpaca-paper ONLY).
- `intake.mjs` — `validate` checks the registry; `ingest <traderId> <trades.json>` appends
  closed mirrored trades to `books/<bookId>.json`. Paper/demo only; writes nowhere else;
  refuses W-tier traders.
- `books/` — one isolated paper ledger per trader, same per-trade after-friction
  accounting style as Alta's forward ledgers.

- `invo_poll.mjs` — Invo branch (2027-01-01): polls the Hyperliquid public API for invo_hyperliquid tier-A traders; snapshots live positions into each book's shadowPositions with a stop attached (trader's own resting trigger stop, else the Alta rule stop from entry/leverage/liquidationPx), closes mirrored positions at the stop when the mid price crosses it (altaStopExits) or when the trader closes (traderCloseExits, METHOD_EXIT), and journals new opening fills through the same SL/TP gate. Report: ../reports/copy-trading-invo-2027-01-01.md.

Run tests: `node --test tests/copy_traders.test.mjs tests/invo_poll.test.mjs`
