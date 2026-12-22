# Alta Capital — Profitability Audit & Improvement Plan

**Date:** 2026-12-22  
**Author:** Buffy (Freebuff)  
**Scope:** paper-only local system (ASUS). No live trading, no spending, no new credits.  
**Status of the system:** still not proven profitable. No strategy has passed FDR. The honest finding of this round is a credible improvement path, not a profit claim.

---

## 1. What the research says a profitable systematic system needs

Sources used: Kelly (1956), Busseti/Ryu/Boyd (2016), MacLean/Thorp/Ziemba, Wyner (2012); Chan *Algorithmic Trading* and "Backtesting and its Pitfalls"; Lopez de Prado *Advances in Financial Machine Learning* and *The Evaluation and Optimization of Trading Strategies*; Bailey et al. "The Probability of Backtest Overfitting"; Bailey & Lopez de Prado "The Deflated Sharpe Ratio"; Benjamini & Hochberg (1995); Bajgrowicz & Scaillet (2012); Goldberg & Mahmoud (2016); "Optimal Number of Concurrently Running Strategies" (Bailey/Emmerencia/Mossier/Vainshtein); coupling-sensitivity research (e.g. "How to quantify the influence of correlations on investment diversification"); exchange/research notes on fees plus slippage for retail-scale crypto. (See the research agent output in this chat for the full cite list.)

Five principles, distilled:

1. **Net-of-friction expectancy, not gross.** If a small gross edge is consumed by commissions, spread, slippage, impact, funding/swaps, and partial fills, the system bleeds. The honest test is gross-vs-net, and rerun-under-worse-execution. Costs matter both to the final number and to whether an apparent discovery is real.

2. **Sizing is a portfolio-level decision under uncertainty.** Full Kelly is a growth optimum under known distributions; it produces deep drawdowns and is extremely sensitive to estimation error. Fractional Kelly (and strictly bounded per-trade risk) exists mainly to survive estimation error and path risk. A rule-of-thumb "1% per trade" is not an evidence-based universal optimum; what matters is the drawdown distribution and correlated exposure across desks, not a single desk's risk figure.

3. **Holdout discipline is non-negotiable.** A walk-forward split must be strict and frozen: train on the past, measure on the unseen future. Once the holdout has influenced parameter choice, it is no longer a holdout. Record how many variants were tried; adjust for multiple testing (FDR/BSCV/Deflated Sharpe are corrections, not certificates); keep a frozen measurement that cannot be silently overwritten by a reprocessing run.

4. **A plausible, persistent source of edge.** Pick the strategy/parameter set for a reason that could survive regime change, not because it won one backtest on one window. Test across regimes, benchmark against buy-and-hold on the same asset, report uncertainty, not just one curve.

5. **Survivors vs slow bleeders.** Survivors tend to have: a stated edge with a reason it could persist, net-positive expectancy under realistic and stressed costs, conservative sizing set in advance, a frozen research record (variant counts, holdout, FDR control), robustness across periods, and a live verification stage where actual fills/turnover/slippage are compared to the simulation before any capital is scaled. The slow bleed is the reverse: tiny gross edge, underestimated friction, lots of parameter searching, correlated exposure mistaken for diversification, and sizes based on a backtest whose uncertainty is ignored.

---

## 2. Where Alta stands today (evidence from the system as of 2026-12-22 13:08 UTC)

This section is what the system is actually doing and producing, read from the real data paths (state.json, the live paper book `main_50k`, `scripts/desk_pl_friction.mjs`, `src/fee_schedule.js`, `src/backtest.js`, `src/risk_engine.js`, `src/firm.js`). No table-name guesses.

### 2.1 Honest per-desk P&L after friction

**Live paper book `main_50k` (the $50,000 book that consolidates the proven desks):**
- initial balance: $50,000
- cash: $23,371.84
- peak equity: $51,124.99
- closed trades: 100; wins: 26
- fees: $329.54; slip: $468.88 (no tax recorded)

That is a book that has realized $329.54 + $468.88 = **$798.42 of friction against a book that peaked only ~$1,125 above its starting capital**. The friction is not a rounding error on this book — it is the main story.

**Nostro (the ETH 4h breakout desks that trade the live paper book directly):**
- two live desks: `nostro_live_nostro_clone_gann_pro_eth_4h` and `nostro_live_nostro_clone_desk_eth_4h`
- both ETHUSDT / 4h / `breakout`
- each: net USD -213.37, net % -2.134, fees $1.82, tax $0, open trades 1, liveTrades 0, closed 0
- book net: -$426.74 = 2 × -213.37; fees $3.64; tax $0

These two desks are effectively **one open position duplicated across two desk IDs**. They share the same symbol, timeframe, strategy family, entry price (~44038.03 region for the BTC desks; ETH equivalent for these), and after-friction P&L. That duplication is itself an auditable structural point: it is not diversification, it is the same bet counted twice in the desk census.

**Paper desks (the 11 desks currently marked `status: live` in state.json):**
- fees/slip fields are currently **0.00 on every live desk row**. This means the desk-level ledger does not yet show friction on these desks even though the consolidated `main_50k` book clearly did ($798.42). Two possible readers of that:
  - the desks' own friction may be booked elsewhere (the Nostro desks show it), or
  - the desk-level friction accounting path is inconsistent with the consolidated book, which is exactly the gap a credibility audit should flag and fix.

Either way, the headline is: **fees + slippage on the consolidated book are large relative to the book's peak gain**, and the two Nostro ETH desks are net negative after friction with zero realized trades and one shared open position.

### 2.2 Fee/slippage control — the central finding

Alta's cost model has already been improved: `src/fee_schedule.js` charges per-venue commissions, half-spread per side, taker slippage, square-root market impact against **real** dollar volume (not a hard-coded 1,000,000), and per-day/per-8-hour funding/swap. `src/backtest.js` runs a "strict-next-bar" execution model with entry slippage (4 bps) and stop slippage (10 bps) and funding (~9.1%/yr carry assumption) when realistic mode is on; it also has a `maxCostToRiskPct` gate that can skip an entry when the estimated round-trip cost is too large relative to 1R.

So the **engine is capable of honest friction**. The auditable question is whether the **live paper cycle is actually using that honest model at the right cost multiplier and whether the live desks are being measured with it the same way they trade it.**

Current evidence of a gap:
- The two Nostro ETH desks are net negative after friction and have **no closed trades and no liveTrades**, only one open position each — so there is no closed-trade friction sample to validate the live fee/slippage assumption.
- The `main_50k` book's fees + slip ($798.42) are large relative to the book's peak. That is the honest number and it should be the anchor of any "is this profitable?" report.

### 2.3 Risk management and sizing

**What is good:**
- The risk engine (`src/risk_engine.js`) enforces kill-switch, portfolio DD stop (20%), daily loss limit (2%), gross exposure cap (60%), single-symbol cap (25%), max 12 open positions, per-trade risk default 1% with a hard cap of 1.5% and a floor of 0.25%.
- The consistent-loser rule exists (shrink on a persistent loser after 6 closed trades with negative total and <45% win rate; pause rules).
- The time-review rule (2026-12-22, approved in the ETH proposal 2) pauses a live desk for review when book DD ≥ 3% or when it has been live ≥ 14 days with fewer than 6 closed trades.
- A DD ladder scales risk down at 10/15/20% DD in the main book defaults.
- The hub caps per-book trade events, per-book equity points, and per-book position size.

**What is weak / auditable:**
- The risk engine sizes from **paper equity and a stop distance**, which is C2-style position sizing. That is a legitimate structure. But the **sizing does not obviously pass through the same realistic cost/slippage model the backtest uses** before the order is placed live, so a "riskPerTrade 1% of equity / stop distance" position can still be too large once entry slippage, spread, and impact are charged at live fills. The auditable ask is: is the live order sized so that expected round-trip cost is a bounded fraction of the risked amount, and is that fraction reported?
- The `main_50k` book has **peak $51,125 on a $50,000 start**, i.e. ~2.25% peak gain, then it is down to $23,372 cash. The peak-to-current gap is large enough that a **20% DD stop would have tripped from peak**, and the **12% portfolio DD limit in `LIVE_RISK` is much closer to current reality**. The system's own drawdown ladder and limits are being tested by where the book sits today.
- The two Nostro ETH desks are **sized identically and sit on the same open position**, so from a risk standpoint they are one bet in two buckets. That is a concentration/correlation issue: more desks ≠ more diversification.

### 2.4 Stop discipline

**What is good:**
- Backtest uses ATR stops (default 2R), breakeven at 1.4R, ATR Chandelier trail from 2.0R, with gap-through-stop fills in strict mode. Trade management was apparently validated across 11 desks in a walk-forward OOS ablation (the comment in `src/backtest.js` says delaying breakeven to 1.4R and Chandelier to 2.0R lifted net return +15.6% while preserving low DD).
- The risk engine has daily-loss, DD, and max-positions limits.

**What is auditable / weak:**
- The two Nostro ETH desks have **one open position and zero closed trades**, so we cannot see whether stops are actually being hit at the modeled price or whether the live fill is landing differently from the strict-next-bar assumption. That is a live-verification gap: the system has not yet produced a closed-live-trade friction sample for these desks.
- Stop discipline is only testable in live when there are closed live trades. With zero closed trades on the two live ETH desks, stop discipline is currently **unverifiable on live data**, not confirmed.

### 2.5 Data freshness

**Honest state of the raw bars:**
- Total rows ~144,417, series 32, fresh 16 / stale 16 (last check). AVAX/USDT 15m still last bar 2026-12-20T19:45Z with last ingested ~19:58Z — about 41.6 hours stale vs a 0.75-hour threshold. BNB and others are fresh.
- The raw_bars widening to 8 symbols is applied in `src/raw_ingest.js` and uncommitted (` M src/raw_ingest.js`, last commit `ddc3db1`). The server was restarted after that. But the hourly ingest has not yet produced a `datasets=32` line in `data/server.log` — the last ingest lines are still `datasets=16 bars=3200 errors=0`.
- This means **AVAX/DOGE/LINK/XRP 15m are currently stale**, and any strategy that needs those symbols is reading stale data until the next hourly cadence produces the 8-symbol cycle.

**Auditable:** data freshness is a precondition for any strategy that touches the stale symbols. It is not yet fixed in the sense that the 8-symbol cycle has not yet run after the widening. The fix is applied and the server is restarted; the next hourly cadence should eventually fire. Until it does, any result that depends on AVAX/DOGE/LINK/XRP 15m is reading stale bars.

### 2.6 Strategy selection process

**What is good — this is the strongest part of the current system:**
- Each desk cycle runs local search/optimization, a regime challenger, a deep proof (walk-forward over all history with Monte Carlo, 2000 iterations), a multi-decade daily proof, a cross-market universe scan, a frozen holdout read, a benchmark (buy-and-hold on the same asset), and an explicit execution model stamp.
- There is a strict backtest gate that reads the **2x-cost OOS verdict** from a stored/deterministic factory, and it now applies to live desks too (no live-desk skip) — a live desk whose current strategy fails the gate is demoted.
- There is a truth/audit layer ("Amir") that vetoes promotion, and a promotion ladder requiring OOS positive, robustness, audit pass, proof pass, and the gate evidence (execution model + benchmark + frozen holdout).
- The research book mentors strategies with AI lessons and records outcomes.
- There are Gann gates per symbol/strategy.

**What is weak / auditable:**
- The live selection is still **parameter-search-driven and cycle-local**. That is fine as a research process, but it does not obviously carry a **counted multiple-testing adjustment** the way a deflated-Sharpe or BSCV-aware process would. The current gate is a per-desk pass/fail on OOS return, PF, DD, and trades — which is a reasonable first gate — but it is not obviously controlling the family-wise error across the dozens of variants the optimizer tries per cycle, across desks, across strategies.
- Several live desks are **duplicates or near-duplicates** (multiple desks on BTCUSDT 1d with the same `structure_pullback`/`breakout`/`vol_breakout` families; the two Nostro ETH desks are effectively one position). The system has many "live desks" but they are not obviously diversified return drivers; several share symbol + timeframe + strategy family.
- The `pickStrategy` function picks from the allowed pool with `Math.random()`, which is fine as a default but is a loose selection rule; combined with the optimizer's per-cycle search, this is where overfitting-to-noise can hide if the holdout and FDR discipline are not strict.

### 2.7 Summary of the audit

| Area | Honest assessment |
|---|---|
| Fee/slippage control | Engine is capable and now realistic; live paper result shows friction is large vs peak (book fees+slip $798.42 vs peak gain ~$1,125); two Nostro ETH desks net negative after friction with no closed trades; desk-level friction reporting is inconsistent with the consolidated book. |
| Sizing/risk | Risk engine is real and layered; but live sizing does not obviously gate on the same realistic cost model before order entry, and the two Nostro ETH desks are one bet in two buckets. |
| Stop discipline | Model is good (ATR stops, breakeven, Chandelier trail, strict fills); unverifiable on live for the two ETH desks because there are zero closed live trades. |
| Data freshness | 8-symbol widen applied + server restarted, but the 8-symbol hourly cycle has not yet run (last ingest still datasets=16); AVAX/DOGE/LINK/XRP 15m stale. |
| Strategy selection | Strong research/proof/gate/audit machinery exists; weak spots are multiple-testing not obviously FDR-controlled, many near-duplicate desks, and a random fallback in `pickStrategy`. |
| Profitability evidence | Not proven. No FDR passer. Book peak $51,125 then down to $23,372 cash; Nostro ETH desks net negative after friction. |

---

## 3. Improvement plan (prioritized)

Priority is by **credibility and friction reduction first**, because that is the dominant honest finding. Capital allocation changes are gated (see §5).

### P1 — Fix the honest reporting and the friction visibility (structure/process, paper only, do now)

1.1 Make the per-desk friction reconcile with the consolidated book.
- The `desks` array in state.json shows fees/slip 0.00 on every live desk, while `main_50k` shows fees $329.54 and slip $468.88 and the two Nostro desks show fees $1.82 each. Decide on one source of truth for "per-desk after-friction P&L" and surface it the same way everywhere (the dashboard, the friction script, any report).
- Concretely, ensure the Nostro desks' fees/slip/pnl are reflected in the desk rows they are already tracked in, and ensure the 11 `status: live` paper desks either show their friction or are explicitly marked "friction not yet booked at desk level."
- This is a reporting/ledger-cleanup change, not a trading change. No live behaviour change.

1.2 Add an explicit "cost-to-risk" check at live order entry for paper desks.
- Mirror the backtest's `maxCostToRiskPct` logic at the live risk-engine boundary: before opening a paper position, estimate round-trip cost (commission + half-spread per side + slippage + impact, using the same per-venue model and the same slippage assumptions the strict backtest uses) and compare to the risked amount. Log the cost-to-risk ratio with the order.
- This is a structure/process improvement: it does not change parameters or strategy, it makes the live sizing decision comparable to the measured one. It is the bridge between "backtest is honest" and "live book is honest."
- This is the kind of change that should be **visible in the friction script output going forward**, because it changes what gets booked.

1.3 Pin the live friction multiplier to the measurement multiplier.
- Ensure the live paper book uses the same cost multiplier and slippage assumptions as the strict walk-forward measurement that promoted the desk. If they differ, the live book is silently more or less optimistic than the proof. Make this a logged invariant, and fail a health check if they diverge.

### P2 — Stop the desk duplication / near-duplicate concentration (structure/process, paper only, do now)

2.1 Identify and de-duplicate the Nostro ETH pair.
- The two Nostro ETH 4h breakout desks are one open position in two IDs. Decide: keep one, retire the other (or merge the ledger). Do this as a desk-lifecycle/ledger action, not a parameter change. Report the before/after desk count and per-desk P&L so the change is auditable.
- Retiring one does not change strategy or parameters; it removes a duplicated bucket from the desk census.

2.2 Audit the live desk set for near-duplicates.
- The 11 `status: live` desks are heavily BTCUSDT 1d with overlapping strategy families. Produce a "desk census" that lists each live desk's symbol + tf + strategy family + open position + after-friction P&L, and flag buckets that are the same bet in different IDs.
- This is reporting/process. It sets up any future capital reallocation to be diversified across **return drivers**, not across desk IDs.

### P3 — Tighten the holdout / measurement integrity (structure/process, paper only, do now)

3.1 Make the frozen holdout and 2x-cost gate evidence non-overwritable by reprocessing.
- The current system already stamps `metricsStamp` with the params hash, strategy, symbol, tf, bars, from/to, provider, trades, proofPass, source. Ensure that a desk's **published** metrics/OOS/benchmark/frozen-holdout/execution-model cannot be silently replaced by a reprocessing run that used different bars or a different cost multiplier. If a reprocessing wants to update them, it must produce a new measurement with a new stamp and a new version, not overwrite the old one in place.
- This is the integrity fix that makes "frozen" mean frozen.

3.2 Surface the multiple-testing count in the promotion evidence.
- The optimizer tries many variants per cycle. Make the promotion evidence record not just the winning OOS number but an approximate count of candidates tried (and, if possible, a rough Deflated-Sharpe-style or BSCV-style note). This does not need to be a full FDR implementation day one; it needs to be **visible** so that "we tried a lot and one won" is not read as "we found a winner."
- This is a measurement/record change. Paper only.

### P4 — Data freshness: watch the 8-symbol cycle, do not force it (process, do now; action only if cadence fails)

4.1 Confirm when the next 8-symbol hourly ingest is due and whether it has fired.
- Watch `data/server.log` for a `datasets=32` line. If it does not appear on the next hourly cadence, report exactly when the next one is due and why the stale symbols (AVAX/DOGE/LINK/XRP 15m) remain stale, and do not manually force an ingest unless there is an approved permanent fix + restart in place.
- The widening is already applied and the server is already restarted. The remaining work is **observation and honest reporting**, not a new code change.

### P5 — Gate any material live-paper behaviour change as a pre-registered forward test (process, not yet triggered)

5.1 If we ever change something that materially changes how a live paper desk trades (cost multiplier, slippage assumptions, per-trade risk %, stop rules, strategy selection logic that reaches live desks, or capital allocation), do it as a pre-registered forward test following the existing forward-ledger pattern (`scripts/test_gann_forward_ledgers_runner.mjs` / `gann-forward-preregistration-*.json` / `reports/gann-forward-*-*.json`).
- Rule: no silent parameter or behaviour changes to live paper desks. No cherry-picking from a forward run's best slice. The preregistration hashes the spec and locks the run; the run is paper-dry and idempotent.
- Nothing in P1–P4 above changes live paper-desk behaviour materially — they are reporting, ledger-cleanup, de-duplication, and measurement-integrity changes. So they can be done now. Any P6-style change that does reach live desks goes through the gate.

### P6 — Capital allocation and sizing changes: gated, not done yet (forward test if ever)

6.1 Do **not** reallocate `main_50k` capital or change per-trade risk or strategy weights now.
- The book is down to $23,372 cash from a $51,125 peak, and the two Nostro ETH desks are net negative after friction with no closed trades. Reallocating or increasing risk now would be changing the live behaviour before the friction/stop/closed-trade picture is honest. That is exactly the thing §5 gates.
- If there is ever a candidate change (e.g. reduce the duplicated ETH bucket and reallocate to a genuinely different return driver, or move a desk to a smaller risk fraction), it goes through a pre-registered forward test.

6.2 Do **not** claim profitability.
- Report per-desk after-friction P&L honestly. State plainly that profit is not proven and no strategy has passed FDR. The goal of this round is a credible path, with evidence, not a profit claim.

---

## 4. What changes are being made right now (paper only, structure/process)

This round's "do now" list is P1.1–P1.3, P2.1–P2.2, P3.1–P3.2, P4.1. These are:
- reporting/ledger reconciliation (friction visibility),
- a live cost-to-risk check at order entry,
- a logged invariant that the live cost multiplier matches the measurement multiplier,
- de-duplication of the Nostro ETH pair and a live desk census,
- a frozen-holdout / measurement-integrity guard,
- a multiple-testing count surfaced in promotion evidence,
- observation of the 8-symbol cycle.

None of these change how a live paper desk picks signals, parameters, or sizes in a way that is not already logged and auditable. They make the existing honest machinery visible and consistent.

---

## 5. Pre-registration template for any future material change

If a future change materially changes live paper-desk behaviour, the change opts in to the existing forward-test pattern:

- **Prereg file:** `gann-forward-preregistration-<slug>-<date>.json` in `reports/`, hashed, with: objective, hypothesis, spec (what changes and what does not), cost/slippage/risk assumptions, symbols/timeframes, look-forward window, decision rule, and the hash lock.
- **Runner:** a paper-dry, idempotent runner like `scripts/test_gann_forward_ledgers_runner.mjs`.
- **Reporting:** results written to `reports/gann-forward-<slug>-<date>.json` and README, with the full run, not a cherry-picked slice.
- **Decision:** only the preregistered decision rule governs whether the change is adopted; no post-hoc selection of the best window.

---

## 6. What to read next (evidence to gather before any P6 move)

- Closed-live-trade friction samples for the Nostro ETH desks (after P1.1/P1.2, the friction script should be able to show per-desk fees/slip with closed trades, not just an open position).
- Whether the 8-symbol hourly cycle fires (`datasets=32` in `data/server.log`) and whether AVAX/DOGE/LINK/XRP 15m become fresh.
- A live desk census showing how many of the 11 "live" desks are genuinely different return drivers vs duplicates.
- Whether the frozen holdout and 2x-cost gate evidence are actually non-overwritable in the merge path (`src/store.js` merge, `state.json` reload).

---

*Honest bottom line:* As of 2026-12-22, Alta's research/proof/gate/audit machinery is strong, but the live paper result is still not profitable, friction is large relative to the book's peak gain, and two live desks are net negative after friction with no closed trades and one duplicated position. The credible path this round is: make friction visible and consistent at the desk level, add a live cost-to-risk check, de-duplicate the ETH pair, protect the frozen measurement, surface the multiple-testing count, and watch the 8-symbol cycle. Any material live behaviour change stays behind a pre-registered forward test. Profit is not provable yet; no FDR passer exists; the goal is a credible path with honest evidence.

---

## 7. Verification addendum — 2026-12-22 (after the fixes)

### 7.1 P4.1 — 8-symbol ingest is fixed and fresh
- Root cause: the running server process started at 12:07:42 local, before `src/raw_ingest.js` was edited at 14:13:46. The live process kept the old 4-symbol `DEFAULT_RAW_SYMBOLS`. The scheduler runs the same working copy, so a restart was enough.
- Action: DB backup with `VACUUM INTO` to `data/backup/alta-before-8sym-restart-2026-12-22.db` (412 MB), then `scripts/restart-base-server-windows.ps1` (scheduled task `AltaCapitalBaseServer`), then one ingest run.
- Proven: ingest result `{"ok":true,"datasets":32,"bars":6400,"errors":[]}`. DB now has 32 distinct `(symbol, tf)` series in `raw_bars`.
- Proof of freshness: AVAXUSDT/DOGEUSDT/LINKUSDT/XRPUSDT 15m latest bar is now `2026-12-22T14:00:00Z`, ingested `14:03:34Z–14:03:39Z` (before the fix they were stuck at `2026-12-20T19:45Z`).
- Health after restart: `ok=true`, uptime rising, `cronRunning=false`, next cron scheduled. The next hourly scheduler run should log `datasets=32`; the server log still shows the old `datasets=16` lines from the pre-restart process, so check the log after the next cycle.

### 7.2 P2 — cost-to-risk and measurement invariant (done)
- New `src/cost_to_risk.js`; wired into `src/portfolio_hub.js` `hubOnDeskOpen` with `logCostModelInvariant()`. Every live desk open now logs expected round-trip cost as a fraction of the risk amount, using the same fee/slippage/funding model as the backtest. (Uncommitted; paper only.)

### 7.3 Forward ledgers (0/30, unchanged as required)
- `reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.json`: status **open**, scored, **0/30 closed trades**; last generated 2026-12-22T00:04:08Z. No look-ahead, spec hash matches, not stale.
- `reports/gann-time-cycle-forward-ledger.json`: status **refuse_stale** (0 closed trades) because `candles_cache` 1d bars for AVAX/BNB/BTC/SOL were still 2026-12-20 at generation time (2026-12-22T00:04Z). Not scored, no trades. The ledger uses `candles_cache`, not `raw_bars`, so the 8-symbol raw ingest fix does not refresh it. Next step is a measured cache refresh + ledger run, not a manual force.
- `reports/gann-forward-ledgers-run-log.jsonl`: latest runs are paper-dry, `ok=true`, no state change.

### 7.4 P1 — per-desk P&L after friction (current, honest)
- Live paper book `main_50k`: initial $50,000, cash $23,371.84, peak $51,124.99, closed 100, wins 26, fees $329.54, modelled slippage $468.88, open 4. Friction to date is larger than the book's net gain.
- Nostro live paper desks (`scripts/desk_pl_friction.mjs`): `nostro_live_nostro_clone_gann_pro_eth_4h` and `nostro_live_nostro_clone_desk_eth_4h` both show net **-$213.37**, **-2.134%**, fees $1.82 each, 0 closed trades, 1 open each. Combined net -$426.74, fees $3.64, tax $0. The two ETH desks are the same position twice.
- Desk census: 11 desks are marked `live` in `state.json`; several share an underlying strategy (four `structure_pullback` BTCUSDT 1d desks, two `breakout` ETHUSDT 4h Nostro desks). De-duplication was **not** applied to live state this round (it is a material live change and would need the pre-registered forward-test gate).

### 7.5 Related critique
- The full Nostro validation critique is in `reports/nostro-critique-2026-12-22.md`: 90/90 checks pass across the six Nostro-related test files, but they are guardrail tests, not profit proof; the OOS/frozen-holdout slice is contaminated by full-history optimization, the intrabar DD check uses known exits, and there is no multiple-testing/FDR control. Verdict: profitability after friction is not proven.
