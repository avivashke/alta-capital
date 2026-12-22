# signals/
Shared signal layer. One contract for every bot:
`buildSignals(strategyId, candles, params, conf) -> Array<1|-1|0>`.
Filters live in `src/signals.js`; `logSignal()` writes bars to `signal_log` in `data/alta.db`.
