# Alta Capital — Gann Research Programme: Plan and Status

Date: 2026-12-21 (Asia/Jerusalem)
Status: M1 proof-engine core done. Paper only. No live trading, no spending, no push.

## M1 step 1 result (2026-12-21)

- Source/claim labels: all 47 rules in `GANN_LAB_CONFIGS` (`src/gann_lab.js`) now carry
  `sourceId`, `sourceRef`, `claimLevel` (`primary` / `interpretation` / `alta_hypothesis`)
  and `claim`. Sources are exported in `GANN_CLAIM_SOURCES`.
- Pivot lookahead fixed: `detectMajorPivots` (`src/gann.js`) now returns `knownIdx`,
  `knownAt`, `confirmBars`. It never detects a pivot inside the confirmation gap.
  The lab evaluators start only after `knownIdx`.
- Proof engine added: `src/gann_proof_engine.js` (pre-registration hash, anchored
  walk-forward, shifted-date control outside the rule orb, random-anchor control,
  exact p-value, Benjamini-Hochberg FDR). Causal rules: `src/gann_proof_rules.js`.
- Tests: `scripts/test_gann_proof_engine.mjs` -> 46 passed, 0 failed.
- Failures seen and fixed during the run: (1) shifted control sampled shifts inside the
  ±2-bar tolerance, so shifted dates scored 100% and the planted cycle got p=0.34;
  fixed by shifting at least tolerance + 1 bars. (2) A zero control mean made lift 0 and
  failed a perfect result; fixed. (3) The first truncation test compared reshaped folds
  instead of the same fold on truncated candles; test fixed.
- Negative controls: random-walk time cycle 30d failed (hitRate 0.6649, lift vs shifted
  0.99, p 0.815). Random-walk Sq9 90° failed (hitRate 0.3409, lift vs anchors 0.80, p 1).
- Not done yet: real-market first run, event study, forward ledger, safety stop on the
  old auto-queue path.
Scope: build one coherent Gann module with a continuous proof engine. Optuma is the benchmark.

This document covers deliverables (1) plan/status, (2) source inventory, (3) existing assets and gaps,
(4) module architecture, (5) proof protocol, (6) proof results (empty so far), (7) proof-ledger
design, and (8) paper-bot gate criteria.

---

## 1. Current status

- Inventory of existing Alta Gann assets is complete. No new code is written yet.
- A first read of the existing proof code found three defects that block "proof":
  1. `detectMajorPivots()` in `src/gann.js` uses 12 bars on both sides. A pivot is only known
     12 bars later. Using it as an anchor at the pivot date is lookahead.
  2. `src/gann_lab.js` tests each rule on the asset's whole history. It has no walk-forward split,
     no untouched holdout, no multiple-testing correction, and no permutation / shifted-date control.
     Its "baseline" is a formula, not a random control.
  3. The lab, the DB tables (`gann_proofs` 11,587 rows; `gann_proof_history` 9,288; `gann_events`
     400; `gann_research` 103; `gann_bots` 211) and the UI mix what Gann said, later interpretations
     and Alta's own hypotheses without a source/claim label.
- The existing DB proof snapshot: 800 / 11,587 rows pass (6.9%). Time cycles pass 0 / 5,604.
  Jenkins time cycles pass 0 / 2,112. Jenkins square-root 365 / 825, angles 122 / 792,
  price 313 / 730. These numbers come from the old protocol, so they are not proof yet.
- The paused Gann queue item from the earlier session is not resumed. This programme is new and
  separate.

## 2. Source inventory

Use: legitimate public material, or material Aviv already owns. No paywall or DRM bypass.
No long copied passages. All claims get a citation and a rights label.

| # | Source | What it gives | Access / rights | Use |
|---|---|---|---|---|
| S1 | Michael Jenkins, MSJ GannSQ9, MasterCalculator, SquareRoots, plus demo videos `MasterTimeCalculator.wmv`, `SquareRootPrices.wmv` | Square of 9, master time cycles, square-root price increments. | Already in `data/jenkins/` (files Aviv holds). Public download page: michaeljenkinstradingresources.com "Stock Calculators and Cyclic Programs". | Clean-room: observe outputs of the owned programs only. Do not copy code or assets. |
| S2 | Michael Jenkins books: *The Geometry of Stock Market Profits*, *Chart Reading for Professional Traders*, *The Secret Science of the Stock Market*, *Square the Range Trading System*, *Secret Angle Method*, *Stock Trading Using Planetary Cycles – The Gann Method* Vol I–III | Testable rules and workflows (square the range, square-root time, angles, cycles). | Paid (stockcyclesforecast.com price list). Public descriptions and sample PDFs only. | List paid books for Aviv's decision. Do not buy. |
| S3 | Gannzilla (gannzilla.com) | Square of 9, Circle of 12/24/36, Square of 4, permanent square, tetragon..octagon, protractor, chronometer, cosmogram, planetary aspects. | Free software from official site. Docs at gannzilla.com/docs; web version at gannzilla.com/web. | Benchmark and clean-room behaviour comparison. Cite official site. |
| S4 | Gannzilla material already in Alta | Comments in `src/gann.js` cite "Gannzilla Calendars & Chronometer", Excel sheets (Sq9, Hexagon, Squares) and `sq9.txt`. | Already in project (internal). Original workbook source unclear. | Reuse. Flag the workbook's original owner for Aviv. |
| S5 | Optuma Gann tools (optuma.com/kb/gann-and-astro/gann-tools; optuma.com/solutions/gann) | Tool list: Gann Fan Angles, Dynamic Gann Fan, Gann Box, Gann Squares, Square of 9 (static/dynamic/dates/intervals/fan), Hexagon, Square of 4, Gann Day Count, Gann Mass Pressure, Measured/Single Degree Line, Price Units and harmonics. | Public KB. Paid add-on module. | Feature and workflow benchmark. No purchase. |
| S6 | Primary classical Gann: *Truth of the Stock Tape* (1923), *The Tunnel Thru the Air* (1927), *45 Years in Wall Street* (1949), *Master Commodities Course* (course notes) | Angles, Square of 9, time cycles, anniversaries, price/time squaring, eighths and thirds. | Archive.org has full text of 1923 and 1927 works (public-domain label) and course notes. *45 Years* is access-restricted; use metadata only unless rights are clear. | Quote short, cite. Label as "what Gann said". |
| S7 | Secondary/interpretive: Daniel Ferrera (Square of 9 Gann Fan, cited by Optuma KB), Gannclub, Trader's World "Square of 9 Gann Fan" | Later interpretations and variants. | Public web. | Label as "later interpretation". |
| S8 | YouTube: GannAstroTrader Square of 9 masterclass (`youtube.com/watch?v=bPdMDlfDpss`), WD Gann Trader, BACKTEST THE HYPE, GannAstroTrader channel; plus 95 items already stored in `gann_research` | Methods and workflows. | Public video titles/descriptions only. Captions only if a legitimate transcript or caption source is available and the platform terms allow it. | Cite channel, title, date, URL, transcript source. No long quotes. |
| S9 | Academic and sceptical literature on cycle/astro claims | Controls, multiple-testing, data-snooping. | Public abstracts / papers. | Method basis. |

Flag for Aviv: S2 (paid books) and the original workbook owner in S4. S6 *45 Years* has unclear reuse rights.

## 3. Existing Alta Gann assets and gaps vs Optuma / Gannzilla / Jenkins

Existing code (about 18,000 lines):
- `src/gann.js` — unified engine: Sq9 levels, hexagon, Jenkins suite, Gannzilla calendars/chronometer,
  fundamental events calendar, planetary longitudes, musical octaves.
- `src/gann_square9.js` — Sq9 levels, range eighths, time cycles, degree levels.
- `src/gann_pro.js` — Optuma-style tools: swings, overbalance, ephemeris, planetary lines, siderograph,
  seasonal windows, price/time square, Gann squares, spectral cycles (80/20 split), confluence,
  walk-forward check, causal features, setup finder.
- `src/gann_integral_proof.js` — multi-decade turning-point audit and multi-horizon forecast.
- `src/gann_lab.js` — 123-rule catalogue and proof lab with pass/fail gates.
- `src/gann_gate.js`, `src/gann_gate_service.js` — per-asset/per-timeframe gate snapshot in `state.gannGate`.
- `src/gann_brain.mjs`, `brain_db.mjs` — 24/7 proof/research/deploy loop with 5 DB tables.
- `src/jenkins.js` — Jenkins tools.
- UI: `src/views/gann.js`, `gann_pro_view.js`, `gann_brain_view.js`, `gann_lab_ui.js`,
  `gann_pro_chart.js`, `gann_news_feed.js`, `chart_workspace/gann_interactive.js`.
- Strategies: `gann_swing_sq9`, `gann_time_cycle`, `gann_pro_confluence`; about 50 Gann strategy files in `strategies/`.
- Gates in firm/portfolio: `src/firm.js`, `src/portfolio_hub.js` (`gann_pro_bot` book), `src/proof_sweep.js`.

Feature comparison (what exists vs benchmark):
- Tool coverage is already close to Optuma / Gannzilla: fans, box, squares, Sq9, hexagon, Sq4,
  circles, protractor, chronometer, planetary lines, siderograph, aspects. Good.
- Stronger than Optuma only in intent: Alta already has a proof lab, DB history, and desk gate.
- Weak vs benchmark and requirement:
  - No single coherent module. Rules are spread over 9+ files with 3 parallel "proof" paths and different rules.
  - No causal pivot definition (lookahead in `detectMajorPivots`).
  - No pre-registered rules, no walk-forward/holdout, no random/shifted-date controls, no multiple-testing correction.
  - No event study around earnings/macro/crises with controls. The events calendar only shows alignment.
  - No timestamped forward-prediction ledger. Backtest, forward paper and live results are not separated.
  - No cost/slippage/survivorship/corporate-action handling in the Gann proof.
  - No source/claim provenance labels in the DB or UI.
  - The 24/7 loop auto-queues bots from lab passers (`gann_brain.mjs`). With the weak protocol, that
    is a promotion risk. Paper only is respected, but the proof bar is too low.

## 4. Module architecture (target)

One module, `src/gann/` (pure core) with thin adapters:
- `core/claims.js` — claim registry. Each claim is one object: id, text, source (S#), level
  (`primary` | `interpretation` | `alta_hypothesis`), rule function, parameters, horizon, asset set.
- `core/causal.js` — point-in-time primitives: confirmed pivots (known only after `k` bars),
  rolling Sq9/angle/cycle level builders, time-zone handling.
- `core/rules/` — time cycles, price levels (Sq9/hexagon/fan/eighths), price-time squaring,
  anniversaries/seasonality, Jenkins square-root and square-the-range, planetary hypotheses
  (as testable date functions only).
- `proof/engine.js` — walk-forward evaluator, untouched holdout, controls, multiple-testing
  (Benjamini–Hochberg FDR), cost model, sensitivity grid. Outputs standard result objects.
- `proof/ledger.js` — append-only SQLite table `gann_forecast_ledger` (see section 7).
- `proof/events.js` — event study: Gann date/price windows around macro/earnings/crisis dates vs
  matched control dates.
- `integrate/` — reads only proven claims: `state.gannGate`, desk candidate generator, `firm.js`
  gate hook, `portfolio_hub.js` paper book, UI views.
Adapters: keep existing `gann.js`, `gann_pro.js`, `gann_lab.js` as calculation libraries, but route
all "proven" labels through the new proof engine. No second source of truth for "proven".

## 5. Pre-registered proof protocol (deliverable 5)

1. Pre-register every rule before running it: rule text, parameters, instruments, timeframes,
   sample period, primary metric, pass threshold, controls. Stored with a hash and timestamp.
2. No lookahead: a signal at bar `i` uses only bars `<= i`. Pivots need `k` confirmation bars.
3. Target definition: a turning point is a confirmed swing (high/low) with `k`-bar confirmation and
   a minimum move `m` × ATR. The same definition is fixed for all rules.
4. Splits:
   - Development window (e.g. 70% oldest data) for any fitting.
   - Walk-forward folds across the development window.
   - Untouched holdout (e.g. latest 30%) opened once, after pre-registration.
   - Multiple assets (crypto, indices, stocks, commodities), timeframes (1d primary; 4h, 1w),
     and market regimes (bull, bear, sideways).
5. Metrics: hit rate vs baseline, lift, precision at fixed recall, timing error (bars), Brier score
   for direction, after-cost expectancy where a trade rule applies.
6. Controls (mandatory, same count as the test):
   - Shifted dates (rule dates moved by random offsets).
   - Permuted anchors (random past pivots instead of real anchors).
   - Placebo cycles (neighbouring day counts ±1..±5 and unrelated counts).
   - Naive baselines: random turning dates, momentum, mean reversion.
   - Block bootstrap and White's Reality Check / Benjamini–Hochberg FDR for multiple tests.
7. Cost and data handling: taker fee + spread + slippage; split/dividend adjustment for stocks;
   delisted/short-history exclusions recorded; no survivorship bias from today's asset list.
8. Event study: for each event type, test if Gann windows mark event dates or turning points
   better than matched control dates (same weekday/month, random shifts).
9. Reporting: every test is reported, including failures and null results. No "proven" label if
   the holdout is not tested or if FDR fails.
10. Reuse rule: any existing result from the old lab must be re-run under this protocol before
    any label stays.

## 6. First historical results

None yet. This programme has not run its new engine. The old DB numbers in section 1 are
pre-protocol and are not proof. First run will cover:
- Time cycles: 30/45/60/90/120/144/180/225/270/360/365 days with and without orb.
- Price: Sq9 degrees 45/90/180/360 and 1x1, 1x2, 2x1 fan touches.
- Jenkins: square-root increments and square-the-range.
- Controls as in section 5. Assets: BTCUSDT, ETHUSDT, SPY, NVDA, GC=F (deep history);
  timeframes: 1d for the first pass, then 4h and 1w.
Reported per rule: samples, hit rate, lift, control distribution, FDR q-value, holdout result,
and pass/fail with a plain reason. Failures listed with the same weight as passes.

## 7. Continuous proof-ledger design (deliverable 7)

- New table `gann_forecast_ledger` (SQLite, append-only, one row per forecast):
  id, created_at (UTC), rule_id, claim_hash, source, instrument, timeframe, direction, target
  definition, forecast window start/end, price level(s), confidence, data_cutoff_ts, engine_version.
- A scoring job runs when the window closes. It writes: outcome (hit/miss/invalid), realised
  turning point, timing error, and score. Original row is never changed; the score is a new row
  in `gann_forecast_scores`.
- Three separate result tables, never merged:
  1. `gann_backtest_results` (historical),
  2. `gann_forward_results` (recorded before the outcome, paper),
  3. `gann_live_results` (none; live is off-limits for this programme).
- Forward forecasts are recorded before the outcome is known. No back-filling.
- A dashboard view shows counts, hit rate vs control, and the open forecasts.
- Backup before any schema change; follow the DB hygiene runbook.

## 8. Paper-bot gate (deliverable 8)

Proposal (to confirm with Aviv):
1. Proof gate (historical):
   - Pre-registered rule passes on the untouched holdout (lift >= 1.15 or equivalent effect at
     95% level, after multiple-testing correction).
   - Positive in at least two assets and two market regimes, or in a pooled panel with asset fixed effects.
   - Survives cost, sensitivity (± around parameters) and control tests.
   - Rule has at least 30 holdout samples.
2. Forward paper gate:
   - Rule records at least 30 forward predictions in the ledger before scoring.
   - Forward hit rate beats the control by at least the same margin, or forward score is within the
     holdout confidence interval.
   - At least 60 forward calendar days and one full regime transition if possible.
3. Bot promotion in Alta's existing system:
   - Paper only. Dry-run first, then paper-live desk. Never real money.
   - Must pass Alta's existing Stage 6 backtest gate (`strictBacktestGateVerdict`) and positive
     2x-cost evidence.
   - Demotion: if the rolling 30-prediction forward score falls below the control bound, or the gate
     fails, the desk goes back to `optimizing` and the rule back to research. Re-qualification needs
     a new pre-registered forward cycle.
4. The 24/7 Gann brain must stop auto-queuing bots from old-lab passers until the new proof engine
   labels them. This is a safety stop, paper only.

## 9. Milestones

- M0 (done): plan, status, source inventory, asset/gap review.
- M1 (next, 1–2 sessions): claim registry, causal pivot fix, proof engine core with controls, tests.
  No UI change.
- M2: first historical proof run (time cycles, price levels, Jenkins), report passes and failures.
- M3: event study (earnings/FOMC/CPI/crises vs controls).
- M4: forward ledger table, scoring job, dashboard data, pre-registration of live-forward rules.
- M5: wire proven claims into gate and paper desks; add safety stop on old auto-queue path.
- M6: paper-forward validation cycle, then bot gate review.

## 10. Risks

- Lookahead and anchor snooping can make any Gann rule look good. Mitigation: causal pivots,
  pre-registration, holdout opened once, controls.
- Multiple testing across 123+ configs, many assets and timeframes. Mitigation: FDR and
  pre-declared families.
- Data quality: survivorship, splits, short history, exchange gaps. Mitigation: adjusted data,
  explicit exclusions, deep-history sets.
- Existing automation promotes bots from weak proof. Mitigation: safety stop (paper only) before
  M2 results.
- Copyright and licence: paid Jenkins books, workbook provenance, YouTube captions. Mitigation:
  public/owned sources only, flags for Aviv.
- Compute and stability: heavy Gann runs blocked `/api/health` for about 40 s earlier. Mitigation:
  run proof jobs at low priority, chunked, outside cron cycles, and checkpoint to DB.
- Scope creep: this is one module, not a new trading system.

## 11. Next actions

1. Write claim registry with source labels for all existing `GANN_LAB_CONFIGS` and gann_pro tools.
2. Fix causal pivot detection (add `confirmBars`, return `knownAt`).
3. Build `proof/engine.js` with walk-forward, holdout, controls and FDR; unit tests with a synthetic
   series where the true answer is known (a planted cycle and a pure random walk).
4. Run the first historical proof on 1d deep-history assets and report all results, including failures.
5. Add the safety stop on the old auto-queue path (paper only, with test).
No DB schema change until a verified backup is taken.

## 12. M1 step 2 and M2 first real 1d proof (2026-12-21)

### Paper-only safety stop on the old auto-queue path

- `runGannBotStep` in `src/gann_brain.mjs` now returns at once with `safetyStop: true` and
  `paperOnly: true` before the queue, factory or spawn steps. Old-lab passers in `gann_proofs`
  cannot queue bots, enter the factory, or spawn desks. Only an explicit operator opt-in
  (`GANN_LEGACY_AUTOQUEUE=1` or `allowLegacyAutoQueue: true`) re-enables the old path.
- Regression test: `scripts/test_gann_safety_stop.mjs` — 13 passed, 0 failed.
- The running Base Server process had the old code in memory: at 09:23Z it queued MSFT 1d and
  AAPL 1d through the old path before the edit. The stop applies to the next server start.

### First historical proof on real 1d data

- Script: `scripts/run_gann_proof_1d.mjs` (read-only DB). Pre-registration written before the run:
  `reports/gann-proof-1d-preregistration-2026-12-21.json` (136 claims, SHA-256 each).
- Rules: 11 time cycles (30–360 days, type match, ±2 bars) + Sq9 45/90/180/360 + Jenkins
  square-root 45/90 (fade at level, 1 ATR hold within 6 bars, 20 bps round-trip cost shown for
  information only).
- Assets: ^GSPC, SPY, AAPL, GE, XOM, USDJPY=X, GC=F, BTCUSDT (1d, 3,413–12,001 bars each).
- Engine: 5 anchored folds, test tail 60%, 150 shifted-date and 150 random-anchor controls per
  test, seed 20261221. BH FDR at 0.05 across all 136 tests.
- Result: **0 of 136 tests passed the engine. 0 passed after FDR.** 136 valid, 0 errors.
- Lowest p-value: BTCUSDT `cycle_30_type`, p = 0.033 (q = 1.0), hit 14.62%, lift vs shifted
  1.087 (< 1.15), lift vs anchors 1.176; failed lift vs shifted and fold consistency.
- Time cycles: pooled hit rate 8.6–9.5%, average lift vs shifted 0.86–0.94 — below shifted dates.
- Price rules: pooled hit rate 33–35%, average lift vs anchors 0.85–1.06; average net return
  after 20 bps across 47 tradeable tests is −0.28% per touch.
- Sample failures: AAPL sq9_360 (27), XOM sq9_360 (20), USDJPY=X sq9_180 (11), USDJPY=X sq9_360 (0).
- Files: `reports/gann-proof-1d-2026-12-21.{json,md}`, log `reports/gann-proof-1d-2026-12-21.log`
  (gitignored). No bot, desk or promotion from this run.

### Paper state read (11:23Z state snapshot; 09:23Z local) and blocker

- `main_50k` book: equity $49,406.80 (11:06 baseline $49,392.51), drawdown 3.36%
  (baseline 3.39%), peak $51,124.99. risk_log 23, firm_trades 1,010, hub_close 0 — same counts.
- Live desks: 2 (ETHUSDT 4h breakout). 0 closed trades each, gross 0%, fees $3.88 and $3.34,
  net after friction −$3.88 and −$3.34. No desk meets the demotion rule (minTrades 6).
- Blocker: the Base Server process (pid 2656) stopped at about 09:35Z (11:35 local) after starting
  a new cycle. Scheduled task `AltaCapitalBaseServer` shows LastTaskResult 1 and `/api/health`
  returns no connection (000). It was not restarted here. The paper state above is the last
  DB snapshot at 09:23Z, not a live reading after 09:35Z.

## 13. M2 follow-up: 4h and 1w historical proof (2026-12-21, scheduled check 12:28)

### Protocol

- Same causal engine, controls (150 shifted-date + 150 random-anchor), BH FDR 0.05 across the
  whole timeframe family and 20 bps cost note as the 1d run. 17 rules per asset.
- 4h: BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, XRPUSDT, ADAUSDT (deep crypto history 2019-2026,
  13.9k-16.0k bars) and SPY 4h (short history from 2024-12-17, 3,498 bars). Pre-registration:
  `reports/gann-proof-4h-preregistration-2026-12-21.json` (119 claims). Runtime 502.8s.
- 1w: ^GSPC, SPY, AAPL, GE, XOM, ^N225, GC=F, BTCUSDT (500-2,972 bars). Pre-registration:
  `reports/gann-proof-1w-preregistration-2026-12-21.json` (136 claims). Runtime 133.8s.
- Engine speed-up: the time-cycle pivot window lookup now uses a time-sorted binary search.
  A brute-force equivalence check was added to the engine tests (48 passed, 0 failed; safety
  stop 13 passed, 0 failed). Results are unchanged in meaning; the rule logic is the same.

### Results

- 4h: **0 of 119 tests passed the engine. 0 passed after BH FDR.** 119 valid, 0 errors.
  Lowest p-value 0.00662 (largest 150-trial resolution), lowest q 0.11254.
  Best cases: BTCUSDT `cycle_49_type` (hit 16.06%, lift vs shifted 1.157, lift vs anchors
  1.212, p 0.00662, q 0.11254) failed only on fold consistency; SOLUSDT `cycle_49_type`
  (lift vs shifted 1.132) also failed lift vs shifted and fold consistency.
  Price rules: 36 tradeable tests, 14 with positive net average, average gross −0.149%,
  average net after 20 bps −0.349% per touch. Sample failures: 11 tests under 30 samples
  (XRPUSDT and ADAUSDT Sq9/Jenkins levels, SPY sq9_360); 6 tests resolved 0 predictions.
  Fold-consistency failure: 119 of 119.
- 1w: **0 of 136 tests passed the engine. 0 passed after BH FDR.** 136 valid, 0 errors.
  Lowest p-value 0.05298, lowest q 1.0.
  Best cases: BTCUSDT `cycle_180_type` (hit 13.90%, lift vs shifted 1.725, lift vs anchors
  1.587, p 0.05298) and `cycle_360_type` (hit 16.13%, lifts 2.317 / 1.820, p 0.05298),
  both failed worst-control p and fold consistency; XOM `cycle_270_type` failed lift vs
  shifted and p.
  Price rules: 48 tradeable tests, 23 with positive net average, average gross +1.035%,
  average net after 20 bps +0.835% per 6-week fade hold. Hit rate still failed both
  controls (worst control p = 1); this is not an edge and is not promoted.
  All 136 tests failed the worst-control p-value gate; 134 failed fold consistency.

### Protocol limits found (must be fixed before the next run)

- `positiveFoldShare` counts a fold as positive only when its hit rate is above 0.5. Time-cycle
  hit rates are about 9-16%, so this gate fails almost every time-cycle test by construction
  (119/119 on 4h, 136/136 on 1d, 134/136 on 1w). A fair definition is fold hit rate above the
  fold's own control mean (or above the base rate). Re-register this before using the gate
  for promotion. It does not change the 0-pass result: lift and p gates also failed.
- 1w cycle tolerance stays +/-2 bars as in 1d, which equals +/-14 days on weekly bars and is
  large for 30-60 day cycles. Controls shift by at least 3 bars, so the control comparison is
  consistent, but short-cycle 1w results have low resolution.
- 4h proof is mostly crypto (7 assets, 6 crypto). SPY 4h has only 2 years of data.

### Gate and demotion consequence

- 1d 0/136, 4h 0/119, 1w 0/136: no Gann rule passed historical proof on any tested timeframe.
  The family total is 0 passed out of 391 tests.
- No Gann bot is queued, tested, promoted or given a paper desk from these runs. The old
  auto-queue path stays behind the paper-only safety stop (commit 57f4797).
- No change to live desks or risk rules in this lane. No data in the DB was changed by the
  proof runs (read-only).
- Server status: `/api/health` returned 200 at the end of this check after the Antigravity
  restart; this lane did not restart it.

### Files

- `reports/gann-proof-4h-2026-12-21.{json,md}`, `reports/gann-proof-4h-preregistration-2026-12-21.json`
- `reports/gann-proof-1w-2026-12-21.{json,md}`, `reports/gann-proof-1w-preregistration-2026-12-21.json`
- Logs (gitignored): `reports/gann-proof-4h-2026-12-21.log`, `reports/gann-proof-1w-2026-12-21.log`.

## 14. Fold-consistency gate correction — pre-registration (2026-12-21, scheduled push 13:17)

Registered at 2026-12-21T11:20:00Z, before any code change and before the offline re-score.
File: `reports/gann-fold-gate-preregistration-2026-12-21.json`.

- Problem: `positiveFoldShare` called a fold positive only when its hit rate was above 0.5.
  Time-cycle hit rates are about 8-16%, so the gate fails by construction.
- Corrected rule (`fold-gate-1.1.0`): the fold baseline is the larger (stricter) of the two
  pooled control means from the same test: `max(shiftedMean, randomAnchorsMean)`. A tested
  fold (samples > 0) is positive when its hit rate is strictly above that baseline.
  `positiveFoldShare` = positive folds / tested folds. The gate stays `>= 0.6`.
- All other gates stay the same: samples >= 30, lift >= 1.15 vs BOTH controls, worst control
  p <= 0.05, BH FDR q <= 0.05 across all tests in the timeframe family. Pass needs engine
  pass AND BH FDR q <= 0.05.
- Known limit: the stored JSON files have per-fold observed hit rates but no per-fold
  control hit rates. The offline re-score uses the pooled control means as the baseline for
  every fold of a test. A future full run must store per-fold control means and compare each
  fold to its own control mean.
- Offline re-score keeps samples, lift, p and q from the stored results (same rules, controls
  and seed). Decision: if a test passes all gates with the corrected fold gate and its stored
  q <= 0.05, it is reported as a candidate and the 0-pass/demote conclusion changes for it;
  otherwise the 0-pass/demote conclusion stands.

### Implementation and tests

- Engine: `src/gann_proof_engine.js` now version `gann-proof-1.1.0` with exported
  `foldConsistency(folds, baseline)`. `runProof` sets the baseline to
  `max(shifted mean, random-anchor mean)` and lists the fold gate in the pre-registration
  spec. The runner (`scripts/run_gann_proof_1d.mjs`) records `foldBaseline` and the new
  gate text for future runs.
- Tests before: engine 48 passed / 0 failed; safety stop 13 passed / 0 failed.
- Tests after: engine **56 passed / 0 failed** (8 new fold-gate checks: low base-rate folds
  above baseline, share 1.0, equal-to-baseline is not positive, no-sample folds ignored,
  empty folds, share 0.6 boundary, `runProof` baseline = stricter control mean, planted
  cycle still passes); safety stop 13 passed / 0 failed.
- Offline re-score: `scripts/rescore_gann_fold_gate.mjs`, read-only on the three stored
  result JSONs (hashes checked against the pre-registration). Outputs
  `reports/gann-fold-gate-rescore-2026-12-21.{json,md}`. No DB change, no proof re-run.

### Re-score result (stored 391 tests)

| Timeframe | Tests | Old fold-gate fails (>0.5) | New fold-gate pass | Engine pass, corrected gate | Still fail lift | Still fail worst p | Fail lift or p | Pass after BH FDR |
|---|---|---|---|---|---|---|---|---|
| 1d | 136 | 136 | 13 | 0 | 136 | 135 | 136 | 0 |
| 4h | 119 | 119 | 49 | 1 | 118 | 108 | 118 | 0 |
| 1w | 136 | 134 | 51 | 0 | 131 | 136 | 136 | 0 |
| Total | 391 | 389 | 113 | 1 | 385 | 379 | 390 | 0 |

- The corrected fold gate is far fairer: 113 of 391 tests now pass it (vs 2 before).
- One test now passes the engine with the corrected fold gate: **BTCUSDT 4h
  `cycle_49_type`** (samples 18,629, hit 16.06%, control means shifted 13.88% /
  anchors 13.25%, baseline 13.88%, all 5 folds above baseline, lifts 1.157 / 1.212,
  p 0.00662). It still fails the family gate: BH FDR q = 0.11254 > 0.05. It is a
  candidate for a future deeper test (for example a pre-registered replication on other
  assets or a longer sample), not a pass.
- All 390 other tests still fail lift and/or worst p (385 fail lift, 379 fail worst p,
  390 fail at least one of the two). **0 of 391 pass engine + FDR.** The 0-pass and
  demotion conclusion stands: no Gann bot, desk or promotion on 1d, 4h or 1w.
- Limit: fold baseline uses the pooled control means, not per-fold control means (stored
  JSON does not contain them). Stated in the pre-registration; future runs store per-fold
  control means.

### Paused Gann queue item

- The paused queue item is not in the project DB (`research_queue` has 324 trashed and
  107 promoted rows, no paused row). It is an external queue entry and was not resumed,
  edited or deleted here.
- Recommendation: do not resume it. Supersede it with this programme record and delete
  it only with Aviv's explicit approval, because deleting a queue item Aviv created is
  not a local code change.

## 15. Desk promotion/queue audit and proof-engine gate guard (2026-12-21, scheduled push 13:58)

Goal: apply the corrected fold-gate conclusion to the desk demotion/promotion list, verify
no Gann rule/desk is promoted or queued, record the candidate as forward-test-only, and
fix any promotion path that bypasses FDR. Details: `reports/gann-desk-promotion-audit-2026-12-21.{md,json}`.

- Read-only DB audit (`data/alta.db`, no writes): `firm_state` has 23 Gann desks (15
  optimizing, 5 dry-run, 3 retired, **0 live**); all 5 dry-run Gann desks have
  `dryRunCycles: 0` and `promotion.ok: false`. `gann_bots` has 211 rows (60 queued, 26
  entity, 120 trashed, 5 retired, **0 live**); latest update 09:23:36Z, before the safety
  stop (`57f4797`, 10:22Z). `research_queue` Gann rows: 17 promoted, 67 trashed, 0
  pending/running. No new Gann queue, bot or promotion under the programme.
- Candidate recorded as **forward-test-only**: BTCUSDT 4h `cycle_49_type`, samples 18,629,
  hit 16.06%, shifted 13.88%, anchors 13.25%, baseline 13.88%, lifts 1.157 / 1.212,
  p 0.00662, fold share 5/5, **BH FDR q 0.11254 > 0.05 -> fail**. Not promoted, not
  queued.
- Bypass found and fixed in `src/gann_gate.js`: `strategyGate` allowed Gann strategies on
  old-lab (`runGannLab`) hits without the proof engine or BH FDR. The stored gate snapshot
  was open for 106/118 symbols on 1d and 103/118 on 4h. Now `GANN_PROOF_ENGINE_REQUIRED`
  is true and `strategyGate` needs `ok`, `proofEngineVerified`, `enginePass` and `fdrPass`
  for `gann_swing_sq9` / `gann_time_cycle`. Old snapshots fail closed. `buildGannGate` and
  `closedGate` stamp false verdict fields; `stampProofEngineVerdict` is exported for a
  future verified proof run. Non-Gann strategies are unchanged.
- Lane: `src/firm.js` not edited. `promoteDryRuns` still has no proof-engine/FDR check; all
  current old-lab Gann dry-run desks fail promotion and have 0 cycles. Add the check when
  that lane is free. Server was not restarted; the guard applies after the next restart.
- Tests: `scripts/test_gann_safety_stop.mjs` 13 -> 29 passed (new gate-guard checks);
  `scripts/test_gann_proof_engine.mjs` 56 passed.

## 16. Lane-free fix: promoteDryRuns Gann proof/FDR gate (14:24 check)

- Lane check: `src/firm.js` last commit 09:41 +0200 (`3069987`), no uncommitted edit to
  `src/firm.js` or `src/risk*`; lane taken without collision.
- Fix: `src/firm.js` `promoteDryRuns` now reads `strategyGate(desk.strategyId,
  gateForDesk(store.state, desk))`, passes `gannGateOk` / `gannGateReason` into
  `promotionGate` (`src/promotion_gate.js`), records them on `desk.promotion`, and requires
  `gannPromo.allowed` in the live-promotion condition. Non-Gann strategies are unchanged.
- Fresh ASUS DB read (12:26 UTC, `firm_state` main updated 2026-12-21T12:17:45Z, book
  `main_50k`): equity $49,410.12 stored -> net -$589.88 (-1.18%); latest raw marks
  $48,918.42 -> net -$1,081.58 (-2.16%). Realised after tax +$464.78; open net
  -$1,033.89 (book) / -$1,525.58 (raw). 106 closes, 30 wins (28.3%). Fees $351.43, tax
  $154.93, slippage modelled $497.44. Reconciliation gap $20.77 (not zero). Retained
  trades: 14 closes (4 wins); 92 earlier closes have no per-trade record. Best desk
  `okx_Disti` +$481.28; worst `nostro_live_nostro_clone_gann_pro_eth_4h` -$942.47
  (book) / -$1,084.29 (raw, open short). No Gann desk live. Verdict: profitable = not
  yet provable.
- Data freshness: latest `raw_bars` BTCUSDT/ETHUSDT bar 2026-12-20T19:45Z (~16.7h old at
  12:26Z). Server `/api/health` ok at 12:25Z, uptime 6835s, last cron 12:17:45Z,
  lastTickAgeMin 23.
- Tests: `test_gann_safety_stop.mjs` 34 checks (new section 6: promotionGate blocker +
  firm.js trace); `test_gann_proof_engine.mjs` 56; `test_live_risk_guardrails.mjs` 5.
- Next: pre-register and record the forward paper-test ledger for BTCUSDT 4h
  `cycle_49_type` (forward-test-only, q 0.11254 fails FDR, no promotion, no queue).

## 17. Forward paper-test ledger for BTCUSDT 4h cycle_49_type (pre-registered 12:30Z)

- Files: `src/gann_forward_ledger.js` (pure rules, freshness, signals, scoring),
  `scripts/gann_forward_ledger.mjs` (read-only runner),
  `scripts/test_gann_forward_ledger.mjs` (33 checks),
  `reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json`,
  `reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.{json,md}`.
- Fixed spec (sha256 hashed): BTCUSDT 4h `cycle_49_type`; causal pivots lookback 12 /
  confirmBars 12; target = pivot + k*49 days (k 1..40), tolerance ±2 bars; signal bar =
  first bar inside the target window with pivot confirmed on or before it; entry = next
  bar open (short on pivot high, long on pivot low); exit = open after 12 bars (48h);
  one position at a time; $10,000 fixed notional, standalone shadow book; cost 5 bps fee
  + 5 bps slippage per side = 20 bps round trip ($20/trade); funding ignored (limit).
- No backfill: entries only from the first 4h bar open >= 2026-12-21T16:00:00Z. Window
  end 2027-12-31T12:00:00Z.
- PASS: >= 30 closed trades, total net P&L > 0, mean net P&L > 0, one-sided t >= 1.70.
  FAIL: >= 30 closed trades and total net P&L <= 0; or hard stop net P&L <= -$1,500
  after >= 10 closed trades. INCONCLUSIVE: window ends with < 30 trades. REFUSED: stale
  bars (latest closed 4h bar older than the last closed 4h bar, or cache not updated
  within 6h) or > 1 missing bar in the forward window.
- Freshness at run (12:41Z): `candles_cache` BTCUSDT 4h latest closed bar opens
  2026-12-21T08:00Z, cache updated 12:16Z -> fresh; ledger status `open`, 0/30 trades.
- Stale-feed diagnosis (read-only): `raw_bars` ingestion stopped 2026-12-20T19:58:29Z
  (BTCUSDT 4h last bar 16:00Z, 15m 19:45Z). Cause: `scripts/layers/ingest_raw.mjs` is a
  manual CLI; no server or cron caller exists. `candles_cache` is fed by the normal
  market-data cycle and is fresh. The ledger reads `candles_cache` and refuses stale or
  gapped bars, so it cannot mark on old prices.
- Handoff (server/cron lane, not edited): schedule raw ingestion (call
  `scripts/layers/ingest_raw.mjs` or `writeRawBars` after each market-data fetch) so
  `raw_bars` stops lagging. Server was not restarted and `src/firm.js` was not edited.
- Baseline recorded in the ledger: state updated 2026-12-21T12:17:45Z, main_50k equity
  $49,410.12 stored / $48,918.42 raw vs $50,000; realised after tax +$464.78; unrealised
  net -$1,033.89 (book); reconciliation gap $20.77 and 25-event retention limit flagged as
  proof blockers to fix next.

## 18. main_50k proof blockers fixed (13:00Z)

- Reconciliation gap root cause: attribution script valued open lots from `book.track`
  lot entries; the book values merged `pf.positions` at average cost. BTCUSDT merged
  average entry 45,938.296615 vs weighted track entry 46,025.046250 = $86.75/BTC ×
  0.23964176 BTC = **$20.79**. Caused by the `orphan_reconcile` close at
  2026-12-21T07:14:09Z (0.09408976 BTC @ 45,603.42 at average cost). Equity and cash were
  always exact: position-level identity 50,000 + 619.71 − 154.93 − 884.05 − 19.14 =
  49,561.59 = stored equity, diff **$0.00**; cash check diff **$0.00**.
- Fix: `scripts/main50k_attribution.mjs` identity now uses merged positions; per-symbol
  basis drift is allocated to lots and shown explicitly. Fresh read at 12:50Z state:
  diffBook 0, diffRaw 0 (before: 20.78 / 20.79). No state write needed.
- Retention: hub `maxTrades` was already 5000, but `PaperPortfolio` truncated at 500
  events and the current book has 26 events (14 closes) after the old 25-event cap.
  Added `tradeLimit` to `PaperPortfolio` (default 500, persisted in JSON) and
  `hubTradeLimitFor()` in `portfolio_hub.js`: main 2000 events (~1000 closes), strategy
  600, mirror 500, bounded by `hubCfg.maxTrades`. Existing 26 events load unchanged;
  92 earlier closes are not recoverable and not backfilled.
- Forward ledger rerun at 13:00Z: status **open**, 0/30 trades, `candles_cache` fresh
  (latest closed 4h bar 2026-12-21T08:00Z); `raw_bars` still stale (last bar
  2026-12-20T16:00Z, last ingested 19:57Z). Ledger blockers updated.
- Tests: `scripts/test_hub_retention.mjs` 6 passed; `test_paper_book.mjs` 8;
  `test_backtest_gate.mjs` 38; `test_gann_forward_ledger.mjs` 33.
- Report: `reports/main50k-proof-blockers-2026-12-21.md`.
- Open blockers: `raw_bars` ingestion handoff (server/cron lane), promotion guard not yet
  active until next server restart (Antigravity lane), candidate not FDR-proven
  (q 0.11254), 92 earlier closes unrecoverable.

## 19. Backtest audit, honest tournament and strengthening (13:40Z)

### Research sources used

- Bailey, Borwein, Lopez de Prado & Zhu, *The Probability of Backtest Overfitting* (CSCV / PBO): https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf
- Bailey & Lopez de Prado, *How "Backtest Overfitting" in Finance Leads to False Discoveries* (deflated Sharpe), Significance 2021: https://academic.oup.com/jrssig/article/18/6/22/7038278
- Lopez de Prado, *Advances in Financial Machine Learning* ch. 7 (purged k-fold + embargo), summary: https://financialdatascience.co.uk/chapters/10_backtesting_production_ml.html and https://python.financial/concepts/purged-cross-validation/
- Vontobel Asset Management, *Backtesting Done Right* (2025): https://am.vontobel.com/en/insights/backtesting-done-right
- Moreira & Muir, *Volatility-Managed Portfolios*, Journal of Finance 2017: https://onlinelibrary.wiley.com/doi/full/10.1111/jofi.12513
- Mixed out-of-sample evidence on volatility targeting: Cederburg et al. (2020), https://www.sciencedirect.com/science/article/pii/S0304405X2030132X ; PM Research (2018), https://www.pm-research.com/content/iijpormgmt/45/1/14

Ideas applied: purged/embargo split (20-bar gap), BH FDR and deflated Sharpe across the
whole test family, 2x-cost stress, parameter-plateau perturbation with CSCV PBO,
time-block (regime) splits, realistic costs/funding, buy-and-hold and naive baselines.

### Audit of the backtest path

- Fixed: in strict `nextBarOpen` mode, signal-only exits (flip / flat / time stop)
filled at the same bar close, using the close that produced the signal. They now
fill at the next bar open. Test proves all 23 signal exits in a sample run fill at
next open and that trades closed before a cutoff are unchanged when future bars are
removed (no lookahead). Entry, stop-before-target, gap-through stops, fees, spread,
slippage, impact and funding were already correct and are covered by tests.
- Added `src/validation_stats.js`: `sharpeStats`, `benjaminiHochberg`,
`deflatedSharpe`, `probabilityOfBacktestOverfitting` (CSCV).
- Added `maxCostToRiskPct` entry gate (default 0 = off). At 10% of 1R it skipped
0 entries, so it is neutral and stays off.
- Split: common window 2020-10-01..2026-12-20, last 30% OOS after a 20-bar purge gap;
declared default params only (no fit on the OOS window).
- Remaining limits: crypto-only universe from today's 8 symbols (survivorship not
eliminated); defaults were chosen earlier by the project; funding is charged on both
long and short (conservative); OOS is a deep bear market (Feb 2025 - Dec 2026).

### Head-to-head tournament (5 symbols, 1d, $25k each, same costs)

OOS net pooled across 5 symbols, 100 tests (20 strategies x 5 symbols):

| Strategy | OOS net | OOS ret | OOS maxDD | OOS Sharpe | OOS PF | OOS win% | OOS trades | min BH q | max DSR |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| gann_time_cycle | +$7,297 | +5.84% | 5.85% | 0.87 | 2.25 | 55.2% | 58 | 0.4036 | 0.422 |
| gann_swing_sq9 | +$6,805 | +5.44% | 4.01% | 0.68 | 2.58 | 56.3% | 48 | 0.4036 | 0.242 |
| gann_pro_confluence | +$6,227 | +4.98% | 4.54% | 0.66 | 1.80 | 53.6% | 84 | 0.4036 | 0.257 |
| momentum | +$5,946 | +4.76% | 5.85% | 0.61 | 1.69 | 50.7% | 75 | 0.4036 | 0.213 |
| ema_trend | +$5,805 | +4.64% | 6.24% | 0.55 | 1.49 | 48.5% | 101 | 0.4036 | 0.429 |
| BASELINE buy-and-hold | -$85,737 | -68.59% | 96.27% | -0.54 | 0 | 0% | 5 | - | - |
| BASELINE naive SMA50 | -$863 | -0.69% | 4.61% | -0.28 | 0.83 | - | 60 | - | - |

18 of 20 strategies had positive pooled OOS net; 2x-cost stress stayed positive for
the top three (see tournament report). **0 of 100 tests pass BH FDR (q <= 0.05); max
deflated Sharpe 0.50.** No strategy is proven. Full table:
`reports/strategy-tournament-2026-12-21.md`.

### Strengthening (pre-declared rule, see report)

- `gann_time_cycle` + volatility-target sizing (ATR% median / current, 0.45-1.5x):
OOS net +$7,297 -> +$8,781 (+$1,484), Sharpe 0.87 -> 0.99, PF 2.25 -> 2.61,
maxDD 5.85% -> 6.53% (+0.68pp, within the 1.0pp rule), trades 58 -> 58. **KEPT as
candidate config only** (not written to defaults, no promotion).
- `gann_time_cycle` plateau: 13/13 variants OOS-positive (+$3,034..+$7,297) but CSCV
PBO 0.943 -> the level is stable, the best-pick ranking is not; do not tune.
- `gann_swing_sq9` + volTarget: +$585 net but maxDD +1.96pp -> **REVERTED**.
- Weakest link `ignition_continuation` (-$704 OOS, 68 trades): volTarget and cost gate
made it worse or neutral -> **REVERTED**.
- Cost-aware 10% gate skipped 0 entries -> neutral, stays off by default.

### Paper-profit verdict

No strategy or bot is proven profitable yet. Closest candidate is `gann_time_cycle`
(defaults, and +volTarget): OOS +$7,297 / +$8,781 across $125k deployed (58 trades,
~$126 / $151 per trade), but BH q = 0.4036 (need <= 0.05; with 100 tests that needs
smallest p <= ~0.0005, t ~ 3.3 vs best single-symbol t ~ 1.9) and max DSR 0.42.
At the same edge this needs about 3x more trades (roughly 36 vs 12 on BTCUSDT) or a
pre-registered smaller test family / forward ledger. Fresh main_50k at 13:20Z:
stored equity $49,596.85 (-0.81%), raw marks $48,920.12 (-2.16%), reconciliation $0.00;
forward Gann ledger still 0/30 (window starts 16:00Z).

### Files and tests

- `src/backtest.js` (next-bar-open signal exits; optional cost-aware gate),
`src/validation_stats.js`, `scripts/strategy_tournament.mjs`,
`scripts/tournament_strengthen.mjs`, `scripts/test_backtest_engine.mjs`,
`reports/strategy-tournament-2026-12-21.{json,md}`,
`reports/strategy-tournament-strengthen-2026-12-21.{json,md}`.
- Tests: `test_backtest_engine.mjs` 26 passed; `test_hardening.mjs` passed;
`test_backtest_gate.mjs` passed. No DB writes, no server/cron edit, no restart.

## 20. Forward ledger for gann_time_cycle + volTarget pre-registered (2026-12-21T22:48Z)

- Pre-registered the forward paper-test ledger for the tournament candidate
  `gann_time_cycle` (90486dd defaults: cycle 191, mom 18, emaFast 18, emaSlow 77,
  atrStop 2.4, rr 2.7) with `volTarget: true`, 1d, 5 symbols (BTCUSDT, ETHUSDT,
  SOLUSDT, BNBUSDT, AVAXUSDT), $25k per-symbol standalone shadow book. No desk,
  no bot, no promotion, no queueing. This extends the dry-run pre-registration
  guard work (97de9ae, 9ebb599, b1c23e0, d1d114a) with a full ledger that has
  explicit PASS / FAIL / hard-stop / INCONCLUSIVE / REFUSED thresholds.
- Registered spec: `reports/gann-time-cycle-forward-ledger-prereg-2026-12-21.json`,
  SHA-256 `bc0ac7adfa5cbcd0548add66cca8540aee9212d7940ee74b1684d86f43c14f91`
  (`gtc-forward-1.0.0`). Written once and never overwritten. Every run verifies the
  live spec hash against the registered hash; a mismatch refuses scoring
  (`refuse_spec_mismatch`).
- Fixed rules: causal signal on the close of a closed 1d bar through the same
  shared signal path as the tournament; fill at the next bar open (4bp entry
  slippage); ATR stop (2.4 × ATR14) and 2.7R target, stop before target,
  gap-through stops fill at the open; breakeven at 1.4R, Chandelier trail from
  2.0R; flip/signal exits at the next bar open; no time stop. Sizing: risk 1.5%
  of per-symbol cash × clamp(60-bar median ATR% / current ATR%, 0.45, 1.5).
  Costs: taker fee 0.055%/side, half-spread 1bp/side, engine impact, stop
  slippage 10bp, funding 0.025%/day charged on both long and short.
- Start: entries only when the entry bar opens at/after 2026-12-22T00:00Z (no
  backfill). Window end: 2027-12-31T00:00Z. Data: `candles_cache` 1d for all 5
  symbols, closed bars only; refused if any symbol is stale (cache update older
  than 30h or latest closed bar missing) or has more than 1 missing bar in the
  forward window.
- Criteria: PASS needs ≥30 closed trades, total net P&L > $0, mean net P&L > $0,
  one-sided t ≥ 1.70. FAIL if ≥30 trades and total net ≤ $0; or hard stop at
  net P&L ≤ −$12,500 (−10% of $125,000 deployed) after ≥10 closed trades.
  INCONCLUSIVE if the window ends with <30 closed trades. REFUSED on stale data,
  a data gap, or a spec hash mismatch.
- First ledger run (22:48Z): status **open**, **0/30** closed trades; all 5
  symbols fresh (latest closed 1d bar 2026-12-20T00:00Z, cache updated
  21:34–22:31Z); continuity ok (window not started yet); spec hash MATCH.
  `raw_bars` still stale (not used by this ledger). Cycle_49_type BTCUSDT 4h
  ledger rerun 22:34Z: status **open**, **0/30**, fresh, continuity ok
  (its window started 2026-12-21T16:00Z).
- Files: `src/gann_time_cycle_ledger.js`,
  `scripts/gann_time_cycle_forward_ledger.mjs`,
  `scripts/test_gann_time_cycle_ledger.mjs`,
  `reports/gann-time-cycle-forward-ledger-prereg-2026-12-21.json`,
  `reports/gann-time-cycle-forward-ledger.{json,md}`, refreshed
  `reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.{json,md}`.
- Tests: `test_gann_time_cycle_ledger.mjs` 47 passed / 0 failed (includes hash
  tamper refusal after trades start, no backfill, no lookahead, next-bar-open
  entry, stale/gap refusal, all verdict thresholds, volTarget bounds);
  `test_forward_prereg.mjs` 5/5; `test_gann_time_cycle_prereg.mjs` 4/4;
  `test_gann_time_cycle_amendment.mjs` 3/3; `test_audit_prereg_specs.mjs` 5/5;
  `test_gann_forward_ledger.mjs` 33/33.
- Done 2026-12-22: Aviv confirmed the −10% / 10-trade hard stop; server
  restarted with Option B (stashed uncommitted `server.mjs`); ETH review rule
  implemented; `high_winrate_grind` closed as not present (D2). No push, no
  queue resumed.

## 21. Programme status at 2026-12-22T00:10Z (background resumption)

Paper only. No purchase, no cron change, no server restart, no push, no queue resumed.

### Done (M0-M2, plus safety and ledger groundwork)

- M0 plan, source inventory, asset/gap review: this file, sections 1-11.
- M1 claim labels on all lab rules (`GANN_CLAIM_SOURCES`, `labelGannConfig` in `src/gann_lab.js`),
  causal pivots (`detectMajorPivots` returns `knownIdx` / `knownAt`), core proof engine
  `src/gann_proof_engine.js` (version `gann-proof-1.1.0`) with walk-forward, shifted-date
  control, random-anchor control, exact p-value, BH FDR, and the corrected fold gate.
- M2 first historical proof, 391 pre-registered tests on 1d / 4h / 1w: **0 of 391 passed
  engine + BH FDR**. Best case BTCUSDT 4h `cycle_49_type`: engine pass, q = 0.11254 > 0.05.
  Reports: `reports/gann-proof-{1d,4h,1w}-2026-12-21.{json,md}` and
  `reports/gann-fold-gate-rescore-2026-12-21.{json,md}`.
- Safety stop on the old auto-queue path (`src/gann_brain.mjs`, `GANN_LEGACY_AUTOQUEUE`).
- Proof/FDR gate on `strategyGate` (`src/gann_gate.js`) and on `promoteDryRuns`
  (`src/firm.js` + `src/promotion_gate.js`). Guards apply after the next server restart.
- Two pre-registered continuous forward ledgers with an idempotent dry wrapper:
  gtc 5x1d (`gtc-forward-1.0.0`, hash `bc0ac7ad...f91`) and BTCUSDT 4h `cycle_49_type`
  (hash `be50fc8d...7ec`). Both 0/30 closed trades. Append-only run log:
  `reports/gann-forward-ledgers-run-log.jsonl`. Wrapper commit `29bd53c`.

### Missing (next work)

1. Source inventory citations are thin: Optuma KB, Gannzilla docs and Jenkins pages are
   listed by URL but not yet snapshotted with access date and exact feature list. YouTube
   captions are not collected; 107 rows in `gann_research` are titles/descriptions only
   (99 YouTube, 8 web).
2. Gannzilla materials in the repo are code references only (`src/gann.js` cites
   "Gannzilla Calendars & Chronometer", Sq9/Hexagon/Squares sheets and `sq9.txt`).
   The original workbook files are not in the repo. Owner is unknown: flag for Aviv.
3. No single `src/gann/` module yet. Rules and proof paths are still spread over 9+ files.
4. No event study (earnings, FOMC, CPI, crises, policy) with matched controls. The repo
   has only FOMC dates for 2025-2026 hardcoded in `src/gann.js` and `src/gann_news_feed.js`.
   No deep-history earnings or macro release table exists in `data/alta.db`.
5. No SQLite `gann_forecast_ledger` / `gann_forecast_scores` tables. The forward ledger
   exists as JSON reports plus a JSON-lines run log only. No scoring job yet.
6. No untouched-holdout run on 4h/1w with per-fold control means stored (1d/4h/1w results
   are labelled as pre-registered runs, but fold baseline still uses pooled control means).

### Next actions (in order, bounded, paper-dry)

1. Source snapshot: fetch and cite the public Optuma Gann KB and Gannzilla docs pages
   (access date, feature list). List paid or unclear sources for Aviv. No download of
   software or paid material.
2. Event data inventory: check what event dates exist locally (news archive, FOMC list,
   any earnings dates). Pre-register the event-study rule and controls before any run.
3. Forecast-ledger tables: take a verified DB backup first, then add append-only
   `gann_forecast_ledger` and `gann_forecast_scores` with a dry-run writer and tests.
4. Module consolidation (`src/gann/` core) only after the source and event inventories,
   so the module does not get built on unverified claims.

### Open decisions for Aviv

- Paid Jenkins books (S2) and the `sq9.txt` / Excel workbook owner (S4).
- `45 Years in Wall Street` (S6) has unclear reuse rights.
- Forward-ledger hard-stop thresholds: CONFIRMED by Aviv on 2026-12-22 (−10% / −$12,500 at ≥ 10 closed trades; −$1,500 at ≥ 10 closed trades). No threshold change.
- Whether the `raw_bars` ingestion hook and the new promotion guards may go live after
  the next server restart.

## 22. Source snapshot (public pages, accessed 2026-12-22)

Public pages only. No login, paywall or licence bypass. Short feature names quoted; no long passages.

### Optuma (benchmark; paid add-on module)
- KB: https://www.optuma.com/kb/gann-and-astro/gann-tools — Gann tool group is an
  "add-on module" from the Store. Names: Division of 3rds, Division of 8ths, Dynamic Gann
  Fan Angles, Dynamic Gann Levels, Dynamic Hex Intervals, Dynamic Square of 9, Gann Box,
  Gann Day Count, Gann Fan Angles, Gann Mass Pressure, Gann Measured Degree Line, Gann
  Single Degree Line, Gann Square Markers, Gann Square Range, Gann Square Range Angle,
  Gann Square Range Marker, Gann Square Swing Markers, Gann Square Top/Bottom, Gann Squares,
  Gann's Pattern of Vibration, High/Low Degree Angles, Number Searcher, Overlay Tool,
  Pattern Matcher, Price Division, Pyrapoint, Seven Times The Base, Square of 9 Dates,
  Square of 9 Gann Fan, Square of 9 Intervals, Static Square of 9, Static Wheel of 24,
  Time Division of 3rds, Time Division of 8ths, Time Price Labels, Time Price Measure,
  Triple Octave Support and Resistance, Triple Octave Time Support and Resistance Lines,
  Zero Degree Angles, Zero Price Fan.
- Solutions page: http://optuma.com/solutions/gann — interactive Square of 9 (time/price
  targets), Hexagon and Square of 4 charts, Time Price Labels, Wheel of 24, Gann/Point/
  Percent Swing Charts, natural Gann Squares, "over 300 tools and indicators", history
  before 1900. Basic Gann analysis in all plans; full suite is an add-on.

### Gannzilla (freeware per official terms)
- Web app: https://gannzilla.com/web — 11 layouts: Circle of 12, Circle of 24,
  Circle of 36, Square of 4, Square of 9, Permanent square, Tetragon, Pentagon, Hexagon,
  Heptagon, Octagon. Value/Increment/Find, cross highlights, Protractor, Chronometer,
  geocentric/heliocentric switch, live planetary aspects. Some features marked "Not yet built".
- Docs: https://gannzilla.com/docs — Square of 9 and other layouts, chart presets, price
  increments, Locator/Triangle/Vector/Vortex figures, Protractor, Chronometer, Cosmogram,
  moon phase, planetary positions and aspects. Caveat: the docs page says it was written
  without an official guide from the creator; treat as a user guide on the official domain.
- Terms: https://gannzilla.com/terms-and-conditions/ — Gannzilla Pro and Pythia called
  "freeware", no registration or payment needed. Paid courses/publications are separate
  (https://gannzilla.com/premium/).

### Michael Jenkins (public pages)
- Owned software already in `data/jenkins/`: MSJ_GannSQ9.exe, MasterCalculator.exe,
  SquareRoots.exe, MasterTimeCalculator.wmv, SquareRootPrices.wmv. Download page:
  http://michaeljenkinstradingresources.com/Stock%20Calculators%20and%20Cyclic%20Programs.htm
  — describes "MSJ_GannSQ9", "Master Time Calculator", "Square Root Increment Program"
  as shared downloads with demo videos.
- Books: http://stockcyclesforecast.com/Books.html — The Geometry of Stock Market Profits
  ($50), Chart Reading for Professional Traders ($75), Stock Trading Using Planetary
  Cycles - The Gann Method Vol I ($425) and Vol II ($400), Gann Astro Vol III ($430),
  Basic Day Trading Techniques ($125). The Secret Science of the Stock Market and Square
  The Range Trading System are listed with no price on the fetched page: paid status
  unclear. Paid books are for Aviv's decision. No purchase.

### Flag for Aviv
- Gannzilla workbook / `sq9.txt` original owner is not in the repo (S4).
- Jenkins book prices and Volume II/III purchase restrictions: do not buy.
- Optuma full Gann suite is a paid add-on: benchmark only, no purchase.
