# Pre-registration — Rumers "Box Theory" backtest (60-minute adaptation) — 2026-12-27

Written BEFORE the backtest run. Paper only. No live orders. promotionAllowed=false, queueAllowed=false.

Spec source (frozen before this run): `research/notebooklm/outbox/box-method-gate-spec-2026-12-27.md`
(Doug — The Rumers, "The One Indicator I Can't Live Without", hMfu2V9zeHU; full transcript extracted 27 Dec 2026.)

## Why an adaptation is required (declared before seeing any result)

Doug trades the box on 5-minute bars. This installation's `candles_cache` holds **no 5m or 15m
bars at all** — the finest timeframe is 1h. The test therefore runs the **60-minute adaptation**,
the same honest adaptation the Sneaky Pivot study used (reports/a2-rumers-sneaky-pivot-2026-12-27.md).
Any result is a result about the 60-minute adaptation, NOT about Doug's 5-minute method.

## Frozen test design

- **Family A (blind version)** — 3 tests, one BH correction inside the family:
  BOX_A_SPY_1h, BOX_A_QQQ_1h (equity), BOX_A_BTCUSDT_1h (crypto).
- **Family B (Trading Notes confirmation version)** — 3 tests, separate family, own BH:
  BOX_B_SPY_1h, BOX_B_QQQ_1h, BOX_B_BTCUSDT_1h. Never merged with A.
- **Gate class:** short_term — bottom line: net > 0 after friction, positive expectancy,
  placebo p <= 0.05, BH q <= 0.05, n >= 30. Hit rate is NOT a criterion.
- **Placebo:** 500 seeded matched runs (harness `placeboNets`), eligible indices = first bar of
  each eligible session.
- **Friction:** harness models (equity: commission max($1, min(shares×$0.005, value×0.25%)),
  half-spread 2bp, slippage 4bp; crypto: taker 5.5bp, half-spread 1bp, slippage 5bp, funding
  0.01%/8h). Notional $10,000 per trade.
- **Data:** `data/alta.db` `candles_cache` 1h bars, read-only, closed bars only.

## Box construction (per session)

- Sessions: equities = America/New_York calendar days present in the cache (RTH bars only,
  ~7/day — the spec's pre/post inclusion cannot be honored with this cache; declared deviation).
  BTCUSDT = UTC days.
- BoxHigh/BoxLow = prior session's high/low. Mid = midpoint.
- ATR = ATR(14) over daily bars of the same symbol (equities aggregated from the 1h sessions;
  BTC from the 1d cache), using only days strictly before the session.
- Filter: skip the session if prior-day range < 0.5 × ATR.
- Expansion (spec's first-20-minutes rule, adapted): if the session's FIRST 1h bar prints a new
  high/low beyond the box, that side extends once to the bar's extreme, before entries are
  evaluated on that bar.

## Variant A execution (limit-touch on 1h bars)

- Zones: top zone = within 0.15×ATR below BoxHigh; bottom zone = within 0.15×ATR above BoxLow.
  No entries from the middle third.
- Long when a bar's low touches the bottom-zone top edge (BoxLow + 0.15×ATR): fill at that edge,
  or at the bar open if the bar opened below it. Short mirrored at the top zone.
- If one bar's range covers BOTH zones: no new entry on that bar (ambiguous sequencing).
- Max 2 entries per side per session; one open position at a time; re-entry only on a later bar
  after a close.
- Stop (structural, set at entry): long = current BoxLow − 0.05×ATR; short = current
  BoxHigh + 0.05×ATR (follows an expanded boundary). Stop is checked from the entry bar onward;
  gap-through fills at the bar open (harness convention).
- Take-profit (primary variant, frozen): full exit at Mid. Touch fill per harness convention.
- Time exit: flat at the session's last bar close.

## Variant B execution (confirmation version)

- A setup bar trades into a zone (top zone for shorts). The NEXT bar is the signal bar:
  shorts — prior setup bar green (c>o) is NOT required on 1h (declared simplification);
  signal bar must close at or below its open, with upper wick (h − max(o,c)) >= 2 × body
  (|c−o|, floored at 0.01×price/1000). Enter short when a later bar in the same session trades
  below the signal bar's low; fill at that low or the bar open if lower.
  Longs mirrored (lower wick, break of the signal high).
- Stop: beyond the signal bar's extreme by 0.05×ATR. Target: the opposite box boundary.
- Max 1 entry per side per session. The spec's stop-to-breakeven refinement is NOT implemented
  in this adaptation (declared; it can only disadvantage B).
- Time exit: flat at session close.

## Forward rule

On PASS only (per test): a forward **paper** ledger opens under the standard machinery
(promotionAllowed=false, queueAllowed=false) and must accumulate 30 closed trades before any
further discussion. On FAIL: recorded and closed, like Rounds 1–3 and the A2 studies.
Nothing in this study touches live accounts, the Nostro challenge simulation, or the A1 scheduler.
