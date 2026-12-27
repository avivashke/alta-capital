# Horizon Programme — pre-registration, batch 1 (2026-12-27)

Frozen BEFORE any run, under the programme charter
(reports/horizon-programme-charter-2026-12-27.md). Paper only. No parameter
fitting: no parameter below was chosen by looking at these series' results —
each is the textbook form of its setup. All setups long-only. Every stop is
strategy-built at entry from ATR(14) of the series' own timeframe
(atrAt/stopAt in the simulator), satisfying the owner's SL/TP rule; the exit
rule is the setup's target logic.

Gates (verbatim from the registry gatePolicy — unchanged):
- short_term: net > 0 after friction + expectancy > 0 + placebo p <= 0.05 +
  BH q <= 0.05 + n >= 30. Hit reported, not gated.
- gann_swing: hit >= 0.70 + net > 0 after friction + placebo p <= 0.05 +
  BH q <= 0.05 + n >= 30. LONG exception per charter: pooled n < 30 →
  OBSERVATION (gate not run, no verdict, no forward slot).

Data sufficiency (frozen): a series is testable when raw_bars holds at least
`minBars` closed bars for its symbol/timeframe. BH is computed inside each
frozen family group below, over the series actually run in that group.

## SHORT family — gateClass short_term

### BH family SHORT-1 (6 series, all data-sufficient at freeze time)

#### HS1 — EmaFastCrossRsi · 1h · BTCUSDT, ETHUSDT · minBars 4500 (have 5162)
Regime: close > EMA(200). Entry: EMA(9) crosses above EMA(21) while
RSI(14) < 70. Exit: EMA(9) crosses below EMA(21). Stop: entry − 1.5×ATR(14).
Distinct from C1 (EMA20/50 cross + EMA200 filter, 4h/1d, no ATR stop): faster
pair, intraday timeframe, RSI overbought veto, ATR stop. No gated crypto 1h
spec exists anywhere in Alta.

#### HS2 — SqueezeBreakout · 1h · BTCUSDT, ETHUSDT · minBars 4500 (have 5162)
Squeeze: Bollinger(20,2) bandwidth (upper−lower)/mid is below the 20th
percentile of its own trailing 100 bars. Entry: first close above the upper
band while squeezed (previous bar not above the upper band). Exit: close <
Bollinger mid band. Stop: entry − 1.5×ATR(14).
Distinct from C6/IC3 (mean-REVERSION on band touch/re-entry): this is the
opposite trade — volatility-expansion breakout after compression. No squeeze
spec exists in any gated programme (the desk engine's squeeze_breakout is an
ungated live-paper strategy, not a gated spec).

#### HS3 — ConnorsRsi2 · 4h · BTCUSDT, ETHUSDT · minBars 4000 (have 5041)
Regime: close > EMA(200). Entry: RSI(2) < 10. Exit: close > EMA(5) or
RSI(2) > 70. Stop: entry − 2.0×ATR(14).
Distinct from E1/R3 (RSI(2) mean reversion on SPY/QQQ/AUDUSD *equities* at
1d, asset-TA engine): this is crypto at 4h under this programme's machinery.
Distinct from IC1 (RSI(14) pullback-continuation at the 45 cross): this is a
deep-oversold RSI(2) snap-back with a 5-bar mean exit.

### BH family SHORT-2 (2 series, awaiting data at freeze time)

#### HS4 — DonchianIgnition15m · 15m · BTCUSDT, ETHUSDT · minBars 17280 (have 5648)
Entry: close > Donchian(20) upper. Exit: close < Donchian(10) lower.
Stop: entry − 2.0×ATR(14).
15m raw_bars start 2026-10-29 (~59 days at freeze). The frozen threshold is
180 days of 15m bars; the runner keeps HS4 in `awaiting_data` until coverage
arrives (expected ~2027-04) and then runs SHORT-2 as its own BH family.
No 15m spec exists anywhere in Alta's gated programmes.

## MEDIUM family — gateClass gann_swing

### BH family MEDIUM-1 (4 series, all data-sufficient at freeze time)

Designed for the swing gate's hit-rate bar: short-hold mean-reversion with
nearby target exits (the exit rule IS the take-profit logic).

#### HM1 — Rsi2AltSwing · 1d · SOLUSDT, BNBUSDT · minBars 1500 (have 2330 / 3339)
Regime: close > EMA(200). Entry: RSI(2) < 10. Exit: close > EMA(5), or
10 bars held (time exit). Stop: entry − 2.0×ATR(14).
Fills the alt gap: no gated daily spec exists on SOL or BNB in any
programme. Judged under the swing gate, unlike the asset-TA RSI(2) specs
(equities, short_term class).

#### HM2 — BollingerSnapback · 1d · BTCUSDT, ETHUSDT · minBars 1500 (have 3420)
Entry: close < Bollinger(20,2) lower band. Exit: close >= Bollinger mid
band, or 10 bars held (time exit). Stop: entry − 1.5×ATR(14).
Distinct from IC3 (4h, entry on band RE-ENTRY with rising-RSI confirmation,
short_term gate, no time exit): daily timeframe, entry on the touch itself,
swing gate, time exit. Distinct from C6 (4h, ADX<20 regime, no ATR stop).

## LONG family — gateClass gann_swing, pooled verdicts

### BH family LONG-1 (2 pooled series, weekly bars)

Weekly bars are aggregated from 1d raw_bars: UTC weeks starting Monday
00:00 UTC; a week is used only when fully closed at the run cutoff and built
from >= 5 daily bars. Each spec is ONE pooled series: BTCUSDT and ETHUSDT
are simulated separately and their trades pooled into a single verdict
(precedent: the Ziv weekly retest's POOLED series). Per-symbol metrics are
reported in the evidence. If pooled trades < 30 the verdict is OBSERVATION
per the charter — the numbers below are expectations, not results: weekly
EMA crosses are rare (~1–3/year/symbol), so OBSERVATION is a likely and
acceptable outcome for HL1.

#### HL1 — WeeklyEmaTrend · 1w pooled BTCUSDT+ETHUSDT · minWeeklyBars 300 per symbol (have ~488)
Entry: EMA(10w) crosses above EMA(40w). Exit: EMA(10w) crosses below
EMA(40w). Stop: entry − 2.5×ATR(14w).

#### HL2 — WeeklyDonchianTrend · 1w pooled BTCUSDT+ETHUSDT · minWeeklyBars 300 per symbol (have ~488)
Entry: close > Donchian(26w) upper. Exit: close < Donchian(13w) lower.
Stop: entry − 2.0×ATR(14w).
Distinct from C2 (Donchian 20/10 at 1d/4h, short_term class) and IC5
(Donchian 20 + ADX filter at 1d): weekly position-trend horizon, longer
channels, no ADX filter, swing gate, pooled verdict.

## Family sizes for BH

SHORT-1: 6 · SHORT-2: 2 · MEDIUM-1: 4 · LONG-1: 2. Total new entities: 14
series (12 testable at freeze + 2 awaiting data; the 2 LONG series are
pooled, one entity each).

Evidence per run: reports/horizon-programme-proof-<date>.json (+ .md).
Runner: scripts/horizon_programme_run.mjs. Engine: scripts/horizon_programme.mjs.
