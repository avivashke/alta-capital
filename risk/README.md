# risk/
Central risk engine (`src/risk_engine.js`, re-exported here).
Every paper entry calls `evaluateTradeRisk()`: kill switch, drawdown stop, daily loss,
gross/single-symbol exposure and open-position caps, risk-based sizing.
`applyConsistentLoserRule()` is the fixed rule for consistent losers: shrink risk
by half, pause at the floor. Decisions are logged to `risk_log` in `data/alta.db`.
