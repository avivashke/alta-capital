# main_50k P/L attribution after full friction — 2026-12-21 (monitoring push ~05:44)

Paper only. Read-only report and read-only script. No gate, reset, re-base, demotion, pause, risk-limit or state change.
Truth: `data/alta.db` `firm_state` row `main` (state updated `2026-12-21T03:44:03Z`), book `main_50k`.
Evidence: `reports/main50k-attribution-2026-12-21.json`, script `scripts/main50k_attribution.mjs`.

## Headline

| Metric | Value |
|---|---|
| Initial | $50,000.00 |
| Equity at stored book marks | $49,027.54 → net **−$972.46 (−1.94%)** |
| Equity at latest `raw_bars` marks | $48,793.22 → net **−$1,206.78 (−2.41%)** |
| Realised after tax (105 closes) | **+$447.61** |
| Open marks net of entry fees (11 lots) | **−$1,420.07** (book marks) / −$1,654.39 (raw marks) |
| Peak / max drawdown | $51,124.99 / 4.69% (drawdown now 4.10%) |
| Fees paid (all, incl. open entries) | $347.14 (of which $23.46 on still-open entries) |
| Tax paid | $149.20 |
| Slippage modelled (baked into fills) | $495.29 |
| Closed trades / wins | 105 / 29 (27.6%) |
| Reconciliation identity | initial + realised − tax + open mark − open entry fees = equity, **diff $0.00** |

The book is down because of open positions, not closed trades: realised P/L after tax is positive
(+$447.61), while the 11 open lots are −$1,420.07 (net of their entry fees).

## Critical sample-size limitation (flag)

`src/portfolio_hub.js` `save()` caps `pf.trades` at `maxTrades: 25` events. So state (and every
backup file in `data/backups`, all also max 25) keeps only the **last 25 events**:
12 opens + 13 closes from 2026-12-16T19:39Z to 2026-12-20T22:35Z. None of the 25 main_50k trade
IDs exist in `firm_trades` (the ledger holds legacy firm rows only).

- 105 closes happened; only 13 (12.4%) have a per-trade record.
- 92 earlier closes (26 W / 66 L) are known only in aggregate: realised net of fees +$141.62,
  tax $94.32, after tax **+$47.29**. They cannot be split by desk/bot/strategy from current data.
- Closed-trade attribution below covers only the 13 retained closes. Every desk/strategy group
  has **≤ 8 closed trades**, far below the proven-bar threshold (12 trades). **No group is large
  enough to judge edge.** Open lots are 1–3 per desk, single snapshots at current marks.

## Retained closed trades (13 closes, 2026-12-16 → 2026-12-20)

| Desk (bot) | Leader | Closes | W/L | Realised after tax | Tax | Span (days) | Symbols |
|---|---|---:|---:|---:|---:|---:|---|
| `okx_Disti` | Disti (OKX copy sleeve) | 5 | 3/2 | **+$481.28** | $54.88 | 2.82 | QQQ, BTC, ETH, SNDK, MU |
| `okx_Fixed-Explorer-Auto` | Fixed-Explorer-Auto (OKX copy sleeve) | 8 | 0/8 | **−$80.96** | $0.00 | 0.05 | SNDK, NVDA, ORCL, TSLA, MU |

- All 13 retained closes come from the **OKX copy-trading mirror sleeve** inside `main_50k`.
  **0 closed trades** from any of the 16 live desk strategies are retained.
- Closed winners: +$575.98 (ETH +350.13, BTC +173.83, MU +52.02 — all `okx_Disti`).
  Closed losers: −$120.78 (QQQ −29.20, SNDK −10.62, and 8 × ~−$10.1 on the Fixed-Explorer batch).
- Win rate of retained closes: 3/13 = 23.1%; the 3 winners carry 100% of gross win, and one desk
  (`okx_Disti`) carries 100% of retained closed net after tax.

## Open lots (11 lots in 5 merged positions; marked 2026-12-20/21)

Net = unrealised at mark − entry fee share. Book mark = `main_50k.marks`; raw mark = latest `raw_bars` close.

| Desk | Strategy | Symbol | Dir | Entry | Book mark | Raw mark | Net at book mark | Net at raw mark |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `nostro_live_nostro_clone_gann_pro_eth_4h` | breakout (ETH 4h) | ETHUSDT | short | 1314.61 | 1541.58 | 1556.04 | **−$1,019.70** | −$1,084.29 |
| `desk_eth_4h` | supertrend_adx | ETHUSDT | short | 1314.44 | 1541.58 | 1556.04 | −$124.28 | −$132.14 |
| `nostro_live_nostro_clone_desk_eth_4h` | breakout (ETH 4h) | ETHUSDT | short | 1314.61 | 1541.58 | 1556.04 | −$103.95 | −$110.53 |
| `desk_btc_4h` | macd_swing | BTCUSDT | short | 42825.29 | 46442.97 | 46908.25 | −$102.21 | −$115.19 |
| `yt_bot_financial_astro_trading_gann_time_cyc` | vol_breakout | BTCUSDT | short | 45717.35 | 46442.97 | 46908.25 | −$72.59 | −$116.37 |
| `gann_pro_btc_1d` | structure_pullback | BTCUSDT | short | 45717.35 | 46442.97 | 46908.25 | −$70.59 | −$113.17 |
| `nostro_live_nostro_clone_desk_1d` | vol_breakout | BTCUSDT | short | 45717.35 | 46442.97 | 46908.25 | −$20.96 | −$33.59 |
| `desk_1d` | structure_pullback | BTCUSDT | short | 47376.30 | 46442.97 | 46908.25 | +$82.60 | +$39.29 |
| `okx_Exhausted-Gain-Agave` | OKX copy sleeve | BTC, ETH, SOL | short | 45947.58 / 1535.68 / 59.91 | — | — | +$11.61 | +$11.61 |
| `okx_89CB0185A6F9BB72` | OKX copy sleeve | SOL | short | 59.91 | 59.10 | 59.10 | +$4.10 | +$4.10 |

(Three ETHUSDT short lots are one ETH 4h breakout signal plus the supertrend desk; they sum to
−$1,247.93 at book marks and are all short into the ETH rise from ~1314 to ~1542/1556.)

## Combined attribution by desk (retained closes after tax + open marks net of entry fees)

| Desk | Kind | Retained closes W/L | Realised after tax | Open lots | Open net (book) | Total net (book) | Total net (raw) | Sample |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `nostro_live_nostro_clone_gann_pro_eth_4h` | desk | 0/0 | $0.00 | 1 | −$1,019.70 | **−$1,019.70** | −$1,084.29 | too small (0 closes) |
| `desk_eth_4h` | desk | 0/0 | $0.00 | 1 | −$124.28 | −$124.28 | −$132.15 | too small (0 closes) |
| `nostro_live_nostro_clone_desk_eth_4h` | desk | 0/0 | $0.00 | 1 | −$103.95 | −$103.95 | −$110.53 | too small (0 closes) |
| `desk_btc_4h` | desk | 0/0 | $0.00 | 1 | −$102.21 | −$102.21 | −$115.19 | too small (0 closes) |
| `okx_Fixed-Explorer-Auto` | OKX sleeve | 8 (0/8) | −$80.96 | 0 | $0.00 | −$80.96 | −$80.96 | too small (8 closes) |
| `yt_bot_financial_astro_trading_gann_time_cyc` | desk | 0/0 | $0.00 | 1 | −$72.59 | −$72.59 | −$116.37 | too small (0 closes) |
| `gann_pro_btc_1d` | desk | 0/0 | $0.00 | 1 | −$70.59 | −$70.59 | −$113.17 | too small (0 closes) |
| `nostro_live_nostro_clone_desk_1d` | desk | 0/0 | $0.00 | 1 | −$20.96 | −$20.96 | −$33.59 | too small (0 closes) |
| `okx_Exhausted-Gain-Agave` | OKX sleeve | 0/0 | $0.00 | 3 | +$11.61 | +$11.61 | +$11.61 | too small (0 closes) |
| `desk_1d` | desk | 0/0 | $0.00 | 1 | +$82.60 | +$82.60 | +$39.29 | too small (0 closes) |
| `okx_Disti` | OKX sleeve | 5 (3/2) | +$481.28 | 0 | $0.00 | **+$481.28** | +$481.28 | too small (5 closes) |
| **Attributed sum** | | **13** | **+$400.32** | **11** | **−$1,420.07** | **−$1,019.75** | **−$1,254.07** | |
| Earlier closes, not attributable | — | 92 (26/66) | +$47.29 | — | — | +$47.29 | +$47.29 | no per-trade record |
| **Book total** | | **105** | **+$447.61** | **11** | **−$1,420.07** | **−$972.46** | **−$1,206.78** | |

## By strategy

| Strategy group | Desks | Retained closes | Total net (book) | Total net (raw) | Sample |
|---|---|---:|---:|---:|---|
| ETHUSDT 4h `breakout` | 2 | 0 | −$1,123.65 | −$1,194.82 | too small |
| ETHUSDT 4h `supertrend_adx` | 1 | 0 | −$124.28 | −$132.15 | too small |
| BTCUSDT 4h `macd_swing` | 1 | 0 | −$102.21 | −$115.19 | too small |
| BTCUSDT 1d `vol_breakout` | 2 | 0 | −$93.55 | −$149.96 | too small |
| OKX sleeve `okx_Fixed-Explorer-Auto` | 1 | 8 | −$80.96 | −$80.96 | too small |
| OKX sleeve `okx_Exhausted-Gain-Agave` | 1 | 0 | +$11.61 | +$11.61 | too small |
| BTCUSDT 1d `structure_pullback` | 2 | 0 | +$12.01 | −$73.88 | too small |
| OKX sleeve `okx_Disti` | 1 | 5 | +$481.28 | +$481.28 | too small |

## Concentration

- Total absolute contribution across desks: $2,170.73.
- Top detractor: `nostro_live_nostro_clone_gann_pro_eth_4h` −$1,019.70 = **47.0%** of all absolute
  contribution and 71.8% of the total open loss. It is one open short ETH 4h lot.
- Top contributor: `okx_Disti` +$481.28 = **22.2%** of absolute contribution and 100% of retained
  closed net after tax (3 winning trades out of 5).
- ETHUSDT 4h breakout (2 desks) = −$1,123.65 = 51.8% of absolute contribution, all from open marks.
- 3 desks positive, 8 negative (attributed window).

## Readout

1. Full-friction `main_50k` result is **−$972.46 (−1.94%)** at stored marks, **−$1,206.78 (−2.41%)**
   at latest raw marks. Identity reconciles exactly ($0.00).
2. The loss is **open-position mark loss** (11 short lots, −$1,420.07 net of entry fees), dominated
   by ETHUSDT shorts from the 4h breakout/combo desks; realised P/L after tax is +$447.61.
3. Every retained closed trade is from the **OKX copy-trading sleeve** (13 of 13; +$400.32 after
   tax, of which `okx_Disti` +$481.28). No live desk strategy has a retained close.
4. **Sample sizes are too small everywhere** (max 8 closes per desk, max 3 open lots per desk) to
   call any desk or strategy proven or unproven from `main_50k` live results.
5. 87.6% of closes (92 of 105) cannot be attributed per desk because state keeps only the last
   25 trade events.

## Questions for Aviv (no action taken)

1. Should we persist full `main_50k` trade history (e.g. raise `maxTrades` or write each hub close
   to `firm_trades`) so future attribution covers 100% of closes? This changes storage only, not
   risk or promotion rules.
2. Is it acceptable that the **OKX copy sleeve** (`okx_Disti`, `okx_Fixed-Explorer-Auto`,
   `okx_Exhausted-Gain-Agave`) is the only source of retained closed P&L inside `main_50k` while
   the 16 live desks sit blocked by the current risk baseline? (Ties to Decision 1 in
   `reports/aviv-decision-pack-2026-12-21.md`.)
