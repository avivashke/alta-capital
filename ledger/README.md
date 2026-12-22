# ledger/
Paper ledger. Source of truth is `firm_trades` in `data/alta.db`, read here through the
SQL view `ledger_entries` (desk, symbol, side, price, quantity, fee, pnl_pct, reason, ts).
`ledgerSummary()` gives opens/closes/pnl per desk; `listLedger()` filters by desk/reason.
