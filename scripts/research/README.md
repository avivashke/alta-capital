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

## Nostro prop-firm audit (`nostro_audit.mjs`)

Prop-firm certification was a single continuous equity curve over the whole history: it said
"funded" if the curve ever reached +10% then +5% at any point in eight years. That is a
lucky-path test, not a challenge. The audit replays the challenge properly on real candles:
a fresh account on many independent start dates, the firm's own spread/commission/slippage and
daily/total loss limits, each phase inside its own finite horizon (30/90/180/365 days), and the
risk tier chosen on the first 70% of history and then measured on the last 30%.

Result on 9 templates × real Binance/Yahoo history (up to 12,000 bars per instrument):

| template | tf | risk (holdout-chosen) | train pass | **holdout pass** | verdict |
|---|---|---|---|---|---|
| ETHUSDT vol_breakout | 4h | 2.0% | 5.7% | **10%** (20 windows) | not certified |
| BTCUSDT gann_sq9 | 4h | 2.0% | 13.2% | **0%** (20) | not certified |
| BTCUSDT ema_trend | 4h | 2.0% | 24.5% | **0%** (20, breach 15%) | not certified |
| SOLUSDT vol_breakout | 4h | 2.0% | 5.7% | **10%** (20) | not certified |
| ETHUSDT supertrend_adx | 4h | 1.0% | 0% | **0%** (20) | not certified |
| SPY zscore (1d) | 1d | 1.0% | 0% | **0%** (102) | not certified |
| NVDA templates (4h) | 4h | — | — | no holdout windows | not certified (insufficient history) |

Four of these templates were being reported as "funded" by the old single-path rule. Under the
strict replay none of them completes both phases on unseen start dates. The strategies do carry
expectancy over years (PF 1.18–1.49 on 5.5 years of 4h data), but reaching +10% then +5%
inside a challenge horizon happens rarely enough that no honest pass rate above 50% exists.
The app now requires this audit (holdout pass rate >= 50%, breach <= 15%, at least 4 windows)
before a bot can be called certified or enrolled into a Nostro account.

## Portfolio books: how the challenge was actually passed

A single bot on one symbol needs years to make +10%, so it cannot pass a challenge. A prop
account trades a book: several uncorrelated legs on one balance. Legs are ranked by their own
training-slice Sharpe, the surviving legs share the account, and the account is scaled to a
target volatility (10-25% a year) so the 10% drawdown limit constrains instead of being
breached by raw crypto beta. The leg count and the volatility target are chosen on the training
slice (volatility target on its last 30%), and the holdout only judges.

| book | legs | vol target | train pass | **holdout pass** | windows | breach | payout cycles |
|---|---|---|---|---|---|---|---|
| `book-core-8` (8 legs, 15% vol) | 1.04x | 82.7% | 50% holdout / 50% unresolved | certified |
| `book-mid-12` (12 legs, 15% vol) | 1.10x | 82.7% | 100% holdout / 0% unresolved | certified |
| `book-broad-16` (16 legs, 15% vol) | 1.18x | 82.7% | 100% holdout / 0% unresolved | certified |
| `book-deep-15` (11 deep-history assets, 15 legs, 2 per symbol, 15% vol) | 2.50x | 80.9% | 70% holdout / 20% unresolved / 10% breach, 10 windows, payout $994 | certified |
| `book-stress-6x` (6x risk budget) | 8.27x | -38.0% | 0% holdout, 44 leverage breaches | rejected by design |

Measured 1d depth (`scripts/research/data_depth.mjs`): AMD 11772 bars (46.7y), AAPL 11584 (46y),
MSFT 10258 (40.7y), SPY 8517 (33.9y), NVDA 7007, QQQ 6975, GC=F 6588; crypto majors 3393 (BTC/ETH
2017-08) down to LINK 2876 (2019-01). 4h is unusable: Yahoo returns 872 bars, crypto 4000 (~1.8y).
The old book clock was SOLUSDT with 2303 bars; the deep basket moves the clock to LINK 2876 (+25%
history, +more judged windows).

Focused-with-rein test (train only, `calibrationOnly: true` never computes the holdout), declared
rule = maximise TRAIN median payout s.t. TRAIN pass >= 80%, TRAIN breach <= 10%, TRAIN leverage
breaches == 0:

| candidate | pass | breach | TRAIN payout | max lev |
|---|---|---|---|---|
| equal weights, 15 legs, 15% vol | 90.5% | 4.8% | **$3,010** | 2.43x |
| Sharpe tilt, 35/45/55% asset cap | 95.2% | 0% | $2,220 | 1.86x |
| Sharpe tilt, 12 legs, 45% cap | 95.2% | 0% | $1,494 | 1.69x |
| Sharpe tilt, 45% cap, 18% vol | 95.2% | 0% | $2,665 | 2.25x |

The tilt raises the completion rate but lowers the training payout: concentrating weight in NVDA at a
fixed volatility budget dilutes the higher-return legs instead of adding to them. The declared rule
therefore selects the existing equal-weight book, so the certified set is unchanged.

Payout ceiling, measured: raising the risk budget to 18% lifts the TRAIN median payout from $3,010
to $3,612 at unchanged train breaches, but on the single holdout run it produced 20% loss breaches
(over the 15% limit), 60% success and $1,193 — the book lost certification, so the tested budget was
reverted to 15%. The binding constraint is the breach limit: payout scales with the risk budget and
the budget is already at its gate-compatible maximum, so a diversified book cannot out-pay the
NVDA+SOL book ($1,958) without breaching.

The 2.36x vs 2.44x gap on `book-deep-15` was two real boundary bugs, both now fixed on the gate side
and mirrored by the audit: (1) a bar with no price (a holiday on a mixed-calendar book) fell back to
the window's OPENING mark instead of the last known one, moving both equity and notional; (2) the
leverage scan for arbitrary start dates checked only the window's first bar, so the true phase-2 peak
was never seen. After the fix the gate reports 2.50x / 80.9% free margin and the independent audit
2.49x / 80.9% (0.4%), with per-leg agreement 0.0000 and 0 leverage breaches. The same fix moved the
stress control to 10.43x / -66% (303 breaches), where the old code under-reported it as 8.27x.

Why 15% and not 20%: on the training slice a 20% risk budget already pushes 16 legs to 15.4%
breaches (over the 15% limit), while 15% completes every judged window. Unresolved windows were
diagnosed as pure data truncation (all of them with under 365 days of remaining history and none
above it), so a window is only judged when it still has a year of data ahead of it.

### Leverage and margin, enforced on every bar

Certification used to check only losses. A prop firm also caps notional/equity per asset class
and requires free margin to stay positive, so the backtest now records open notional per bar and
the book engine aggregates it per asset class:

| cap (FTMO) | crypto 1:10 | ETF 1:20 | stock 1:5 | commodity 1:10 | buffer 20% |
|---|---|---|---|---|---|

Every bar of every phase is checked. Exceeding the cap (or falling below the free-margin buffer)
is a failed challenge, not a warning, and the window is counted as a breach.

| book | max leverage used | min free margin | holdout pass | verdict |
|---|---|---|---|---|
| `book-core-6` | 1.38x | 77.0% | 50% | certified |
| `book-mid-10` | 1.40x | 76.5% | 62.5% | certified |
| `book-broad-15` | 1.67x | 74.6% | 62.5% | certified |
| `book-stress-6x` (6x risk budget) | 8.27x | -38% | 0% | rejected: 44 leverage breaches |

Three independent audits back these numbers: `scripts/research/verify_leverage.mjs` rebuilds every
leg from raw candles, recomputes notional/equity per bar with its own aggregation, scans every bar
as a possible challenge start (a phase 2 resets the balance on an arbitrary date) and reproduces
the gate's maxima exactly (1.38 / 1.40 / 1.67 and 77.0 / 76.5 / 74.6%). The deliberate over-leverage
control (`book-stress-6x`, same legs at 6x the risk budget) reaches 8.27x, runs -38% free margin and
is rejected with 44 leverage breaches — it ships in the app as a control that must never certify.
The earlier "x4.8-x5.7" figure was a scale relative to the book's unit exposure; the absolute
notional/equity the account actually needs is 1.4-1.7x.

Each phase runs with no time limit (FTMO/The5ers/FundedNext do not impose one) and the payout
stage is a separate 14-day cycle judged by the same loss limits and the firm's consistency rule.
The same book on 4h crypto is *not* certifiable (0-14% pass, 29-57% breach): the 4h edge is too
thin once firm costs are applied, which is why only 1d books are certified.

## What this does not prove

Walk-forward on 2–9 years of crypto data is evidence, not a guarantee. Costs are modelled
(4 bps taker + 10 bps spread + impact), the paper portfolio is simulated, and regimes change.
Live trading over weeks and months has not been measured at all, and 4h is not proven
profitable on independent data — only 1d is. Use `--samples`, `--spec` and the tag flag to run
the same study on fresh data before trusting any further promotion.

## Round: signal quality (exit / filter) on the training slice

The book-construction lever was already exhausted (equal weights beat every Sharpe tilt on
training payout). This round varied trade management inside the engine (`beAtR`, `trailFromR`,
`trailAtr`, `trailR`, `timeStopBars`, `volTarget`) and plumbed it through `buildBook({ manage })`.

Train-only sweep, deep basket (15 legs, `maxPerSymbol 2`, 70% slice, holdout never computed):

| variant | TRAIN success | TRAIN breach | TRAIN median payout | max lev |
|---|---|---|---|---|
| baseline (2R target, 1.5R trail) | 90.5% | 4.8% | $3,010 | 2.43x |
| trail from 1.0R, ATR 1.0 | 85.7% | 9.5% | $1,734 | 2.49x |
| let winners run (2.5R / ATR 2.2) | 85.7% | 9.5% | $977 | 2.41x |
| breakeven at 0.6R + trail 1.2R | 90.5% | 0% | $2,463 | 2.50x |
| volatility-regime filter (`volTarget`) | 95.2% | 0% | $2,376 | 2.38x |
| time stop 20 bars | 90.5% | 4.8% | $3,007 | 2.42x |
| **time stop 8 bars** | **90.5%** | **0%** | **$3,069** | 2.44x |
| tight trail 0.8R / ATR 0.8 | 90.5% | 4.8% | $2,379 | 3.24x |

Everything except the 8-bar time stop *reduced* return per unit of volatility: tighter trails cut
the right tail faster than they cut the left one, and earlier breakeven converts winners into
scratch trades. The 8-bar time stop is the only genuine improvement (+2% at 15% vol) because it
kills trades that sit flat, which on 1d bars is where the drawdown accumulates.

Combining it with the risk budget the training slice can support gives the round's single candidate:
time stop 8 bars at 18% vol → TRAIN 85.7% success, 9.5% breach, $3,683 median payout (+22%).

**Holdout judgment (א), one run:** 60% success, 30% unresolved, 10% breach, 10 windows,
2.96x max leverage, 77.3% free margin, 0 leverage breaches, payout 20/61 = **$1,346**.

Gate passed, objective not met: $1,346 < $1,958. Picking it now would be selecting on the holdout,
so production keeps the strict certified set (core-6 / mid-10 / broad-15 / deep-15).

## Round: new entry-signal families (squeeze breakout vs trend ignition)

Two new families were added to the engine and tested as books on the training slice only.
`squeeze_breakout`: entry only when band width sits in the lowest `squeezePct` percentile of its
own `look` history and price closes outside the band with volume above `volMult` x its 20-bar mean
(breakout out of compression). `ignition_continuation`: entry when an established trend accelerates
(ADX above `adxMin` and rising, fast EMA above slow) and price closes at a fresh `brk`-bar extreme
with volume participation (continuation, not compression).

Rule declared before the run: maximize TRAIN median payout subject to TRAIN success >= 80%,
TRAIN breach <= 10%, TRAIN leverage breaches 0.

| book | TRAIN success | TRAIN breach | TRAIN payout | max lev | legs |
|---|---|---|---|---|---|
| baseline 6 strategies | 90.5% | 4.8% | $3,010 | 2.43x | 15 |
| squeeze only | 0% | 100% | $1,081 | 1.64x | 9 |
| ignition only | 61.9% | 28.6% | $1,168 | 2.18x | 11 |
| squeeze + ignition | 57.1% | 33.3% | $1,166 | 1.81x | 15 |
| baseline + both (8 strategies) | 90.5% | 4.8% | $3,010 | 2.43x | 15 |
| squeeze, tight (15th pct, vol 1.8x) | 0% | 95.2% | $859 | 1.35x | 3 |
| ignition, strict (ADX 27, vol 1.4x) | 47.6% | 33.3% | $550 | 1.78x | 10 |

Both families lose on every axis: they trade less often per unit of time, their expectancy per
trade is below the 2R-target baseline, and the drawdown clusters when a squeeze resolves the wrong
way. Adding them to the 6-strategy book changes nothing because the Sharpe ranking on the training
slice never selects them.

Single holdout judgment (diagnostic only — the family is already rejected on training constraints,
so the result cannot influence selection): ignition 20% success, 50% unresolved, 30% breach,
10 windows, 1.71x, 84.3% free margin, 0 leverage breaches, payout 10/61 = $1,213. Squeeze+ignition:
0% success, 60% unresolved, 40% breach, payout $0/0. Neither passes gate (א); both stay far below
$1,958. The certified set is unchanged.

## Continuous optimizer (this machine, 20h/day)

`scripts/research/optimize.mjs` searches book composition, sizing, exits and the entry families
nonstop against the training slice, with four hard properties enforced in code:

1. every experiment runs `buildBook({ calibrationOnly: true })` and the run **aborts** if a holdout
   or payout field appears in the result;
2. ranking uses the declared rule only — max TRAIN median payout s.t. train success >= 80%,
   train breach <= 10%, zero train leverage breaches;
3. the gate, the thresholds, the firm limits and `simulatePayout` are untouched (it imports them);
4. a rolling 24h compute budget (default 20h, `--hours N` to change) with hourly-bucket accounting,
   resumable state, single-instance lock and a heartbeat.

State lives in `data/research/` (git-ignored): `leaderboard.json` (top 40 under the rule),
`results.jsonl` (feasible or >= $2,500 rows only), `candles/` (20h cache), `state.json`
(spend per hour, counters, pid), `optimizer.log`.

```bash
node scripts/research/optimize.mjs --status      # budget, throughput, leaderboard
node scripts/research/optimize.mjs --once        # one experiment, printed
node scripts/research/optimize.mjs               # run in the foreground, forever
```

It runs as a launchd user service (`scripts/research/com.alta.optimizer.plist`, installed as
`~/Library/LaunchAgents/com.alta.optimizer.plist`): starts at login, restarts if it dies, sleeps
when the 20h budget is spent. Stop with
`launchctl bootout gui/$(id -u)/com.alta.optimizer`, restart with
`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.alta.optimizer.plist`.

The holdout is a separate, deliberate step — `scripts/research/judge.mjs --top --confirm` judges
exactly one candidate chosen by the training rule and records it in
`data/research/judgment-<id>.json`. The optimizer itself never computes a holdout.

## Walk-forward ranking and the recorded verdict

A single training split ranks a candidate on the years it was tuned on, which is why the first
optimizer picked books that collapsed outside it. The ranking is now walk-forward **inside the
training slice**: `buildBook({ walkForward: { folds: 5 } })` splits the train window into five
consecutive folds and measures each one with the same window accounting and the same 14-day payout
cycles. A candidate is admissible only with

* train pass >= 80%, train breach <= 10%, zero train leverage breaches (unchanged),
* at least 5 folds, at least 8 trades in every fold (5 before the first verdict),
* a positive payout in **every** fold (60% before the first verdict) and a weakest fold >= $2,000,

and it is ranked by its **weakest** fold, then the median fold, then the full-train payout. The
holdout is never computed on this path; the guard aborts the process if a holdout field appears.

Admission thresholds can only be tightened, never loosened, by `data/research/verdict.json`, which
also blocks the exact family combination that failed.

### Judgment 1 (one holdout run, recorded in `data/research/judgment-1lvv3ui.json`)

Candidate: `squeeze_breakout + breakout + momentum + ema_trend`, 18% vol, 8 legs, per-asset cap 2,
time stop 8 bars + breakeven 0.8R. Walk-forward: weakest fold $3,122, median $4,774, 5/5 positive
folds, per fold pass 25/100/50/25/100% and payouts 3,122 / 5,456 / 3,880 / 5,153 / 4,774.

Holdout (א): **success 40%**, unresolved 20%, **breach 40%**, 10 windows, max leverage 2.99x,
free margin 68.8%, leverage breaches 0, payout **7/61 = $236**. Gate failed, target missed by 88%.

That is the important negative result: five profitable folds inside the training slice still did not
transfer. The training years and the holdout years differ by regime, so more searching cannot fix
it. `data/research/verdict.json` records it, tightens admission to 5/5 folds with >= 8 trades each
and a weakest fold >= $2,000, and blocks that family combination; the search continues under the
stricter rule. No second holdout judgment was spent.

### Persistence (verified, not asserted)

The optimizer runs as a launchd user service. It was stopped on purpose twice — `kill -9` and a full
`launchctl bootout` — and both times the service came back and continued: experiments 486 -> 506
after the kill, 611 -> 640 after bootout, with the accumulated spend carried forward
(593,002 ms -> 621,576 ms). State lives in `data/research/state.json` (experiments, seed, hourly
spend buckets, pid) and is written every 5 experiments, so a restart resumes instead of restarting.
The loop yields every iteration, which is why `stop` and the heartbeat actually run.

## Regime features, new families, and the cross-regime gate

`src/regime.js` turns the candles the system already has into four fixed feature families (no new
provider, no new search parameters): volatility level and its trailing percentile (`atrPct`,
`volPct`, `volRatio`), curve structure (`slope` of EMA fast/slow and its smoothed change), true-range
dispersion, and multi-horizon momentum (5/20/60 plus `momentumAlignment`). The regime label is a
deterministic function of smoothed slope and medium momentum with confirmation bars, so the same bar
is the same regime everywhere.

Three families were registered in `STRATEGIES` and are available to the search:

| family | idea | default-parameter book (10 legs) |
|---|---|---|
| `regime_trend` | trend entries only while the tape is bull/bear, out in chop | 10 legs, train 52.4%/38.1%, $838, 5 folds, 4 regime periods |
| `regime_reversion` | mean reversion only in labeled sideways | 6 legs, train 0%/76.2%, $1,501, 5 folds, 4 periods |
| `horizon_alignment` | entry only when 5/20/60 momentum agree and price breaks the 20-bar range | 10 legs, train 57.1%/33.3%, $1,105, 5 folds, 4 periods |

All three build legal books (`ok=true`, no holdout field), so they are real members of the search
space rather than dead code.

The book builder now also returns `regimes`: the training slice partitioned by SPY's regime blocks
(60-bar blocks, majority label, merged, minimum 120 bars) with windows, trades and 14-day payout
cycles per period. The optimizer admits a candidate only if it is positive in **every** evaluated
regime period, with at least 3 periods and 2 distinct labels, in addition to the walk-forward gate.

### Measured run under the combined rule

2150+ experiments at ~1.0 s each. 201 admissible under walk-forward alone, 78 of those also passed
the regime gate at the time of the restart test. Top of the leaderboard (ranked on the weakest
walk-forward fold, never the best split):

| headline | folds (pass% / trades / payout) | regime periods |
|---|---|---|
| `ignition_continuation+breakout` @18%, 10 legs | 75/75/$5,793 · 75/96/$2,602 · 50/68/$4,581 · 0/55/$6,780 · 75/79/$13,258 | bull $4,673 · bull $3,500 · sideways **$78** · bull $14,775 |
| `gann_swing_sq9+breakout+squeeze_breakout` @17%, 10 legs | 75/$4,448 · 75/$3,383 · 75/$7,108 · 0/$2,494 · 75/$8,566 | bull $1,364 · bull $9,027 · sideways $776 · bull $6,353 |
| `gann_swing_sq9+macd_swing+momentum` @17%, 8 legs, cap 1 | 25/$2,436 · 100/$2,625 · 50/$6,980 · 0/$4,805 · 75/$6,054 | bull $2,395 · bull $5,970 · sideways $911 · bull $8,302 |

Honest caveat: with 60-bar blocks the training window yields bull and sideways periods only — the
February-March 2020 bear is too short to survive the minimum 120-bar period. The gate therefore
proved two kinds of tape, not three, and the leader's sideways period is only $78, which is
"positive" by the rule and worthless in practice. Raising the bar (`minWeakestRegime`) belongs in
`verdict.json`, and no holdout was spent to decide it: peeks stay at 1.

## Tightened regime gate (verdict 2) and the 200-bar label fix

The first label used EMA20/EMA60 slope and called most of 2022 "bull" while the index fell — the
exact mislabeling the gate exists to catch. The label now uses close versus EMA200 plus the EMA200
slope, with volatility only forcing "sideways" at its extreme and a five-bar confirmation window.
Inside the training window (2019-01-16 → 2024-07-21) that yields:

| label | bars in train | periods |
|---|---|---|
| bull | 1008 | 720 and 940 bars |
| sideways | 161 | 120 bars (2021-12 → 2022-06) |
| bear | 217 | 180 bars (2022-06 → 2023-03) |

So the gate now enforces **three** labels with real samples, and `verdict.json` tightened further:
`minWeakestRegime: 500` and `minRegimeTrades: 8`. The leader under the old rule was "positive" in
sideways at $78 — noise; the floor makes that impossible.

Measured run after the restart that applied the verdict (log line `verdict.json applied: ... weakestRegime>=$500`):
375 new experiments at 1.1 s each; 28 passed the regime gate; 2 passed everything.

| # | book | walk-forward folds | regime periods |
|---|---|---|---|
| 1 | `breakout+horizon_alignment+momentum` @16%, 12 legs, cap 2, time stop 8 | 0%/122/$2,298 · 75%/145/$3,887 · 50%/101/$3,012 · 0%/91/$3,258 · 75%/125/$6,318 | bull 910b 70%/322/$2,298 · sideways 175b 0%/35/$3,740 · bear 262b 0%/58/$532 · bull 505b 83.3%/169/$2,858 |
| 2 | `macd_swing+gann_swing_sq9+regime_trend` @18%, 12 legs, cap 1, time stop 8 | 25%/96/$2,268 · 75%/126/$5,091 · 75%/83/$6,884 · 0%/80/$3,426 · 75%/94/$3,450 | bull 910b 80%/264/$8,354 · sideways 175b 50%/34/$8,052 · bear 262b 0%/51/$772 · bull 505b 66.7%/130/$1,615 |

Both are admissible (weakest fold $2,298 / $2,268, weakest regime $532 / $772) and both were built
with the new families. Their bear periods are thin but real, and neither has been judged on the
holdout: peeks stay at 1.

## Regime-conditional search round: what the search can and cannot buy

The search space was widened (all 15 families, vol 15-22%, legs 4-15, per-asset cap 1-3, ten exit
profiles, optional Sharpe tilt with a 45% cap) and 600 new experiments were recorded on top of the
previous state. An internal objective board (`data/research/goals.json`) tracks books that **pass a
challenge inside bear and inside sideways**, keep every period above $500 and a weakest period above
$1,000. It is a goal, not a gate: admission still runs through `verdict.json` and nothing in the gate
changed.

Result after 600 experiments:

* `bearPass > 0`: **0**
* `sidewaysPass > 0`: **1**
* goal hits: **0**
* admitted books: 6, best weakest fold $3,210, best weakest regime $2,139 (both well above the floors)

Best overall book: `vol_breakout+momentum+regime_trend+macd_swing` @15%, 10 legs, cap 1, 8-bar time
stop. Period detail: bull 910b 10 windows 80%/0% breach, 237 trades, $8,125 · sideways 175b
**2 windows** 0%/0% breach, 29 trades, $4,407 · bear 262b **3 windows** 0%/0% breach, 59 trades,
$4,381 · bull 505b 6 windows 66.7%, $1,384.

That table is the whole explanation. The sideways and bear periods hold only **2 and 3 challenge
windows**, and those windows show **0% breach and 0% pass** — they are unresolved, not blown up. A
window needs +10% before it ends; 175 bars at the book's volatility is about one standard deviation
of total return, so the median window never gets there. Passing inside a 6-9 month regime period is
therefore a horizon problem, not a search problem: the same books pass 80% of the windows in the
910-bar bull where a window has years of runway. No amount of extra search can put a 10% gain inside
a window that is structurally too short, and loosening any threshold is off the table.

## Deep proof audit for every desk (`proof_audit.mjs`)

`node scripts/research/proof_audit.mjs` loads the deepest real history available for
every desk (deepest provider, `BACKTEST_HISTORY` depth) and runs the same `deepProof`
gate the app uses: up to 14 anchored walk-forward folds over the whole window, Monte
Carlo over every trade, and a pass/veto reason per desk.

* `--state data/db.json` audits the cloud-mirrored state (all 16 desks incl. Nostro copies).
* `--only <deskId>` audits one desk; `--json out.json` writes the machine-readable evidence.

The 2026-12-01 run over `data/db.json`: 12/16 pass, 4 veto, **0 short-history vetoes**.
Vetoes are statistical (fold consistency / Monte Carlo), never a provider cap: crypto
pages back 10,000-16,000 bars and equities 7,000-10,000 daily bars. The only hard cap is
intraday equities (Yahoo 60m = 730 days → 872 four-hour bars), which `PROOF_MIN_BARS_STOCK`
accounts for instead of vetoing a desk no provider can deepen.

## Headless proof round (`headless_round.mjs`) — no tab, no click

`node scripts/research/headless_round.mjs` runs the whole proof loop server-side: it pulls
the DB state, measures every bot on its own asset/timeframe/parameters (`deepProof` +
`metricsStamp`), searches real alternatives for any bot that does not prove (its own family
with re-optimised parameters, the regime families, the YouTube blueprints and the technique
library — each judged by the same gate on the same candles), promotes the proven ones to the
live paper book, re-allocates capital by proof (`CAGR/drawdown`), then pushes the state back
and prints the same drift check the research panel shows.

* `--budget <ms>` caps the alternative search (the measurement pass always covers every bot).
* `--dry` prints everything without writing the DB; the report lands in `data/research/proof-round.json`.
* The 24/7 path (`netlify/functions/firm-cron.mjs`) runs the same `runFullProofRound` on every
  cron tick with per-desk progress lines (`[proof-round] מדידה 7/21 …`), so a full round
  completes without any browser tab and the panel reads the numbers the cron recorded.

The 2026-12-01 headless run over `data/db.json`: **21/21 bots proven, drift none, 6 live bots,
$100,000 behind a proven edge, 6.4%/y weighted CAGR** — the six bots that failed earlier were
re-proven on real alternatives (e.g. `desk_eth_4h`: rsi_reversion → gann_time_cycle, 276 trades,
10/14 folds, MC 90%), not by loosening a threshold.
