# strategies/
Uniform bot contract. Every strategy in `src/strategies.js` must pass
`validateStrategyContract(id)` in `strategies/index.js`: label, blurb, warmup,
parameter `space`, and `positions(candles, params)` returning 1/-1/0 aligned with candles.
`runStrategyOnCandles(id, candles, params)` is the single entry point for bots.
Existing exported Freqtrade bot files stay here as artifacts.
