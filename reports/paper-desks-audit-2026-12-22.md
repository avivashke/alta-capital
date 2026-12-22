# Paper desk audit — 2026-12-22 00:50Z (02:50 Asia/Jerusalem)

Read-only audit. No desk state, risk rule, trade, backup or config was changed.
Sources: `data/alta.db` `firm_state` row `main` (updated `2026-12-22T00:41:40.934Z`),
`backtest_gate`, `raw_bars`, `gann_proofs`; files in `reports/`.

## 0. Name check: `high_winrate_grind`

- Not found. 0 matches in `data/alta.db` (`firm_state` and all tables), `data/state.json`,
  and the repository (`grep -ril`, `code_search`).
- State has 1 main book (`main_50k`), 92 strategy books, 12 mirror books.
- State has only 2 live desks, both ETHUSDT 4h `breakout`.
- Blocker: I cannot audit `high_winrate_grind` until Aviv gives its file/DB/branch.

## 1. `main_50k` P/L and drawdown after friction

Source: `firm_state.state.portfolioHub.books.main_50k` (`pf`, `marks`, `stats`), state at
`2026-12-22T00:41:40.934Z`.

| Metric | Value |
|---|---:|
| Initial | $50,000.00 |
| Equity at stored marks (00:28Z) | $49,577.35 |
| Net after all friction and open marks | **−$422.65 (−0.85%)** |
| Equity at stale `raw_bars` marks (2026-12-20T19:45Z) | ~$48,884.33 (**−$1,115.67, −2.23%**) |
| Peak / current DD / max DD | $51,124.99 / 3.03% / 4.69% |
| Realized `sumPnl` / fees / slippage | +$619.71 / $357.39 / $506.36 |
| Closed trades / wins | 106 / 30 (28.3%) |
| Retained closes in state (last 29 events) | 14 closes, realized +$478.10, tax $60.60 |
| Open positions | 8 lots, total open P/L **−$862.33** at book marks |
| Largest open loss | ETHUSDT short −$944.91 (entry 1314.60, mark 1487.46) |

- The book is down only because of open marks. Realized P/L is positive (+$619.71 before
  fees/slip/tax, +$478.10 on retained closes).
- ETHUSDT is the biggest loss: −$944.91, more than the whole book net (−$422.65).
- `raw_bars` is stale (latest bar 2026-12-20T19:45Z). Stored marks are newer. The raw-mark
  number is an estimate and not a live mark.

## 2. Live paper desks (2)

Source: `firm_state.state.desks` (`status === 'live'`) and `portfolioHub.books`.

| Desk | Symbol/TF | Strategy | Live since | Closed | Book equity | Net | DD / max DD |
|---|---|---|---|---:|---:|---:|---:|
| `nostro_live_nostro_clone_gann_pro_eth_4h` | ETHUSDT 4h | breakout (44, 3, 1.8, filter) | 2026-12-13T23:58Z | 0 | $9,759.24 | −$240.76 (−2.41%) | 2.41% / 3.47% |
| `nostro_live_nostro_clone_desk_eth_4h` | ETHUSDT 4h | breakout (44, 3, 1.8, filter) | 2026-12-14T02:18Z | 0 | $9,759.24 | −$240.76 (−2.41%) | 2.41% / 3.47% |

- Both desks hold 1 open ETHUSDT short. They have 0 closed trades after ~8.0 days live.
- `desk.liveTrades` = 0 and `desk.livePnl` = 0 for both. These fields do not show the
  book loss of −$240.76 (−2.41%).
- Risk rule current input: `minTrades = 6`. With 0 closes, the loser rule cannot trigger.
- `risk` snapshot latest at 2026-12-21T06:56Z: baseline `main_50k`, DD 3.71%,
  `allow: true` for both ETH desks, symbol exposure 16.71%.
- Stage 6 gate row for ETHUSDT 4h `breakout`: pass, OOS +5.32%, PF 1.28, 31 trades,
  max DD 6.64%, 2x-cost +2.02% (`backtest_gate`, tested 2026-12-21T01:02:02Z).
  This gate has no BH FDR step.

## 3. Why no strategy passes BH FDR

- Tournament (`reports/strategy-tournament-2026-12-21.md`): 100 tests (20 strategies
  × 5 symbols, 1d). 0 of 100 pass BH FDR q ≤ 0.05. Smallest p = 0.0279
  (gann_time_cycle BTCUSDT), smallest q = 0.40356. Max deflated Sharpe = 0.50.
  With 100 tests the smallest p must be ≤ 0.0005 to pass. 18 of 20 pooled strategies
  have positive OOS net, but the edge is too small for the multiple-testing bar.
- Gann proof (`reports/gann-desk-promotion-audit-2026-12-21.md`): 391 pre-registered
  tests (1d 136, 4h 119, 1w 136). 0 of 391 pass engine + BH FDR. Best p = 0.00662
  (BTCUSDT 4h cycle_49_type), q = 0.11254. Needs p ≤ ~0.000128 as the smallest of 391.
- Old lab `gann_proofs`: 1d 456/5568, 4h 326/5382, 1h 26/1150 pass rows, but that
  is the old protocol (no FDR, no causal pivot) and is not proof.
- Reason in one line: many tests + small single-test effects → BH q stays far above 0.05.

## 4. Top 3 demotion / risk proposals (proposals only, not applied)

1. **Close or cap the ETHUSDT short on the two live 4h breakout desks.**
   Evidence: 0 closed trades in 8 days; open loss −$944.91 in `main_50k` (more than
   the whole book loss); each desk book −2.41%; ETH is one merged position shared by
   both desks. Proposal: close the paper short at the next real mark, or add a symbol
   risk cap and re-review. Not applied.
2. **Add a time-based review/demotion rule for desks with no closed trades.**
   Evidence: current rule needs `minTrades = 6`; both live desks have 0 closes
   after 8 days, so the rule never fires. Proposal: pause/review a live desk if it has
   fewer than 6 closes and live ≥ 14 days, or book DD ≥ 3%. Not applied.
3. **Sync `desk.liveTrades` / `desk.livePnl` from the desk hub book before risk reads them.**
   Evidence: both live desks show `liveTrades = 0`, `livePnl = 0` while the book is
   −2.41% (equity $9,759.24). The loser rule and lifecycle read these fields, so they
   see no loss. This is Decision 4 in `reports/aviv-decision-pack-2026-12-21.md`.
   Also fix `src/proof_sweep.js:158` (`candleBook is not defined`, declared at line 581):
   last proof sweep run had this measurement error on 2 desks (`proofSweep` snapshot
   00:38Z, proved 27/87). Not applied.

## 5. Waiting on Aviv

- Tell me where `high_winrate_grind` lives (DB/file/branch). It is absent now.
- Approve or reject proposals 1–3. No desk state changed here.
- Server restart for `raw_bars` ingestion hook and proof/promotion guards
  (Antigravity lane; not done here).
- Decision 1–4 items in `reports/aviv-decision-pack-2026-12-21.md` still open.
- Gann queue item stays paused; paid Jenkins books and workbook rights still open.
