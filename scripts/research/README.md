# Research harness

Everything the bots trade is measured here first, on real Binance OHLCV, with the
out-of-sample window untouched by parameter selection.

```bash
node scripts/research/fetch_data.mjs          # cache 32 datasets in /tmp/alta-research
node scripts/research/research.mjs --samples=24 --tag=baseline
node scripts/research/experiments.mjs --tag=baseline   # one change at a time
node scripts/research/select.mjs --tag=enhanced        # does selection pick winners?
```

Coverage: BTC/ETH/SOL/BNB/XRP/DOGE/LINK/AVAX on 15m, 1h, 4h, 1d (6,000–8,000 bars per
intraday dataset, 2,300–5,000 per swing dataset).

## Method

- `research.mjs` samples parameters, picks the best on the first 70% of the bars (in-sample),
  then measures that pick on the last 30% (out-of-sample). Selection never sees OOS.
- `experiments.mjs` keeps those parameters and changes one thing at a time
  (trade management, long-only, signal gates, cost model), so deltas are comparable.
- `select.mjs` grades every strategy on an internal holdout inside the in-sample period and
  then scores the pick on OOS — a check of the selection mechanism itself.

## Results (Nov 2026 round)

| stage | mean OOS | median OOS | mean DD | positive tests |
|---|---|---|---|---|
| baseline (as shipped before this round) | -4.55% | -4.18% | 13.3% | 33% |
| after the shared signal filters | -0.83% | -1.31% | 7.7% | 43% |

Per timeframe (after filters, mean OOS over all strategies):

| tf | mean OOS | positive tests |
|---|---|---|
| 15m | -6.75% | 9% |
| 1h | -3.96% | 24% |
| 4h | +2.42% | 59% |
| 1d | +5.12% | 82% |

Ablations that were tested and rejected: breakeven/trailing variants (-4.55% → -4.34%),
long-only (+drawdown relief, but it removes profitable shorts), ADX(25) and ER(0.4) stacked
together (worse than either alone). Kept: EMA200 trend gate, 2-bar signal confirmation,
Kaufman ER(20) ≥ 0.4, 6-bar minimum hold.

## What this does not prove

Walk-forward on 2–9 years of crypto data is evidence, not a guarantee. Costs are modelled
(4 bps taker + 10 bps spread + impact), the paper portfolio is simulated, and regimes change.
Use `--samples` and the tag flag to re-run the same study on fresh data before trusting any
promotion.
