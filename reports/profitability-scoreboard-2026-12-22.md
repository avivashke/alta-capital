# Alta Capital: profitability scoreboard and plan, 22 Dec 2026

Paper only. Source: `data/alta.db` (read-only), `scripts/desk_pl_friction.mjs`, `reports/desk-pl-friction.json`.
Net = book equity minus initial balance. Equity includes realised fees, slippage, and open positions marked at market. Tax is 0 for all books.

## 1. Verified findings

- **main_50k** (the only live desk that trades the main book): equity $49,521.04 vs $50,000 start, net **-$478.96 (-0.96%)**. 106 closed, 30 wins (28%). Fees $357.39, slippage $506.36, 8 open. Friction ($863.75) is larger than the net loss. Before friction the book is about +$384.79 (net + friction). So the trades make money before costs and friction turns the result negative. Friction is the bleed, not the signal alone.
- **Friction is real, not tiny.** Fees plus slippage on main_50k = $863.75, about 1.7% of the book. Per-trade friction averages about $8 on a $50k book.
- **Nostro ETH clones**: two identical desks (`desk_nostro_live_nostro_clone_desk_eth_4h` and `..._gann_pro_eth_4h`) show equity $9,786.63 each, net **-$213.37 each**, and share one open position. Their combined -$426.74 is double counting of one position. Do not add them together.
- **Worst closed-trade books**: `nostro_clone` chain (12 closed, 2 wins, net -$782.81), `desk_yt_bot_financial_freedom_fx` (3 closed, 1 win, -$469.96), `mirror_890590855323813400` (33 closed, 10 wins, -$223.59).
- **Best books**: `desk_desk_1d` (+$245.22, 1 closed, 1 win, sample too small), `mirror_CEB867A1A00B6682` (+$93.89, 21 closed), `mirror_89CB0185A6F9BB72` (+$121.17, 16 closed, 13 wins).
- **Sum of 27 books with activity**: -$3,313.31 net. This is paper P&L and is not proof of edge.
- **Demotion rule**: `scripts/desk_pl_friction.mjs` checks only the 2 live Nostro ETH desks and reports neither meets the demotion rule. It does not scan the 27 books above, so no desk-wide demotion check has been run yet.
- **Cost-to-risk (`src/cost_to_risk.js`)**: wired into `hubOnDeskOpen` and it **logs only**. It does not block, resize or reject any order. The bad-order check therefore **fails**: a high-cost order still opens.
- **Forward ledgers**: both stand at 0/30 closed trades. No strategy has passed BH FDR.
- **Raw ingest**: 8 symbols, 32 datasets fresh to 2026-12-22T14:30Z (committed `4985098`).

## 2. Plan (priority order)

1. **Stop the bleed (evidence first).** Pause or demote only books with a pre-registered rule: at least 30 closed trades and net negative after friction for the full window. Extend the friction script to all books first, then apply the rule. No desk is paused now.
2. **Remove the double count.** Keep one Nostro ETH 4h desk and retire the other clone. This changes live state, so it needs a pre-registered gate entry first.
3. **Make cost-to-risk real.** Today it only logs. Next step is a pre-registered forward test that rejects orders whose estimated cost exceeds 25% of 1R (`costToRiskFlag` threshold). Test on paper for 30 closed trades before any promotion.
4. **Drive one forward ledger.** Focus on `gann-forward-ledger-btcusdt-4h-cycle-49-type` (open, scored). Use only rules written before the first trade. Target 30 closed trades.
5. **Edge claims only with walk-forward, out-of-sample, BH FDR and costs.** No claim of profit until all four pass.

## 3. First implemented step

- Regenerated the per-desk friction scoreboard (`reports/desk-pl-friction.json`) from the live DB.
- Did not change any live paper behaviour. Blocking orders, pausing desks and de-duplicating the Nostro ETH clone each need a pre-registered gate entry first. They are not done.

## 4. Not verified

- I did not check that the 8 open positions in main_50k are valid after the cost check. The cost check logs only.
- I did not run a walk-forward or FDR test in this step.
- Sample sizes are small (most books have 0 to 20 closed trades). Net figures are noisy and do not show edge.

## 5. Scoreboard rule

Report per-desk net after friction, in the same format as `reports/desk-pl-friction.json`. Profit is not provable, and no strategy has passed FDR.
