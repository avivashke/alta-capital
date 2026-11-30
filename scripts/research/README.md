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

## One-shot validation (independent data, judged once)

Two validation sets were fixed in `validate.mjs` before measuring and opened exactly once each.
Each set is 10 symbols that never appeared in the research set, on 4h (recent window + a window
ending 2024-07-01) and 1d full history. Same engine, same costs, same selection rule as production.

| set | symbols | tf / window | datasets | OOS trades | mean | median | DD | positive | agg PF |
|---|---|---|---|---|---|---|---|---|---|
| A | ADA TRX DOT LTC BCH ATOM NEAR FIL APT ARB | 4h recent | 10 | 198 | +3.25% | +1.13% | 4.9% | 60% | 1.30 |
| A | same | 4h older | 10 | 167 | -1.77% | -3.17% | 5.7% | 40% | 0.79 |
| A | same | 1d | 10 | 145 | +1.86% | +1.23% | 4.2% | 70% | 1.27 |
| B | XLM ETC ALGO VET HBAR ICP SAND MANA AXS GRT | 4h recent | 10 | 130 | -2.44% | -0.61% | 6.2% | 30% | 0.71 |
| B | same | 4h older | 10 | 144 | +2.52% | +2.51% | 4.8% | 60% | 1.35 |
| B | same | 1d | 10 | 164 | +3.21% | +2.31% | 3.6% | 90% | 1.71 |

Set A ran the config without the EMA200 slope gate; set B ran the shipped config (slope gate 0.3),
so the two sets differ in both symbols and config and cannot be compared to each other.

Reading: 1d is positive in both independent sets with the aggregate profit factor above 1.25.
4h flips sign between windows inside each set (+3.25 / -1.77 and -2.44 / +2.52), which is what
no edge looks like over ~640 out-of-sample trades. The slope gate improved the research set
(mean -0.83% → +0.75%, positive share 43% → 54%) but that gain did not replicate on the fresh
4h slices; it did not hurt 1d.

## What this does not prove

Walk-forward on 2–9 years of crypto data is evidence, not a guarantee. Costs are modelled
(4 bps taker + 10 bps spread + impact), the paper portfolio is simulated, and regimes change.
Live trading over weeks and months has not been measured at all, and 4h is not proven
profitable on independent data — only 1d is. Use `--samples`, `--spec` and the tag flag to run
the same study on fresh data before trusting any further promotion.
