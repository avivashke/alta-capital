# Pre-registration: pause rule, cost-to-risk block, Nostro ETH de-duplication

Written 22 Dec 2026, BEFORE implementation. Paper only. Changes to these rules after this date need a new dated entry.

## A. Pause rule (scope: desks)

- Unit: a desk in `state.desks` with status not `retired`.
- Desk book: `portfolioHub.books['desk_' + desk.id]` (or the prefix match used by `scripts/desk_pl_friction.mjs`).
- Eligible: book `stats.closed >= 30`.
- Trigger: eligible AND net after friction < 0, where net = book equity minus initial balance (fees, slippage and open positions included, tax included).
- Action: set desk status to `paused` with `pauseReason = 'pre-reg-2026-12-22 pause rule'`. No other field is touched.
- Scope note: the portfolio book `main_50k` and the `mirror_*` copy-trading books are NOT desks. They are reported in the evidence table with the same numbers, but the rule does not pause them. Any change to that scope needs a new dated entry.
- Evidence table: `reports/desk-pl-evidence-2026-12-22.md`, written by `scripts/desk_pl_friction.mjs`.

## B. Cost-to-risk block

- Estimate: `estimateLiveCostToRisk` in `src/cost_to_risk.js` (same cost model as the strict measurement).
- Ratio: `costToRiskPct = cost / riskAmount * 100`.
- Rule: REJECT any new open order where `costToRiskPct > 25`. Reject means `hubOnDeskOpen` returns `{ ok: false, reason: 'cost-to-risk' }` and no position opens.
- Unknown estimate (`null`): do not block. Log it.
- Sizing: unchanged. Closes and exits are never blocked.
- Measure: after deploy, count rejected orders per desk in the log line `[hub] cost-to-risk`. This is the forward test. Promote the rule to permanent only after 30 closed trades in the forward window.

## C. Nostro ETH de-duplication

- Pair: `nostro_live_nostro_clone_gann_pro_eth_4h` and `nostro_live_nostro_clone_desk_eth_4h`. Same symbol, tf, strategy, and the same open position in `main_50k`.
- Keeper: `nostro_live_nostro_clone_gann_pro_eth_4h`. Reason: it is the earlier desk (createdAt 1797202328789 vs 1797214734604), and its deskId is the owner of the one `main_50k` ETH position.
- Merged: `nostro_live_nostro_clone_desk_eth_4h`. Action: status `retired`, `mergedInto` = keeper id. Its nostro bot `nostro_clone_desk_eth_4h` is disabled.
- Exposure: the keeper's book is the only ETH 4h breakout exposure. The merged book is excluded from totals and shown as `merged`.
- Scoreboard: a position counts once. Totals exclude books with `mergedInto`.
- Reversible: restore status and bot flag from `data/backup/` if the forward test fails.
- Requires a DB backup first and a server restart, the same procedure used on 22 Dec for the 8-symbol ingest.

## D. Forward ledger (btcusdt-4h-cycle-49-type)

- Status check only in this step. Spec: `reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json`. Do not change the spec.
