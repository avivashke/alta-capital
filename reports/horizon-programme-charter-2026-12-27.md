# Horizon Programme — charter (2026-12-27)

Owner directive (Aviv, 27 Dec 2026 15:48 IST): Alta runs 24/7 and its data
pool keeps growing — the system should test strategies CONTINUOUSLY, organised
by horizon: some strategies suit the short range, some the medium, some the
long. Each family's accumulating data is examined on an ongoing basis, not in
one-off batches. This charter freezes the programme's design BEFORE its first
run. Paper only. promotionAllowed=false everywhere.

## The three families and their standing gates (UNCHANGED)

The gates below are copied verbatim from `data/research/strategy-registry.json`
(`gatePolicy`). This programme does not modify them.

- **SHORT** (intraday / 4h; gateClass `short_term`): "bottom line: net > 0
  after friction + positive expectancy + placebo p <= 0.05 + BH q <= 0.05 +
  n >= 30 (hit rate is not a criterion)". Hit rate is reported, never gated.
- **MEDIUM** (daily swing; gateClass `gann_swing`): "hit >= 0.70 + net > 0
  after friction + placebo p <= 0.05 + BH q <= 0.05 + n >= 30".
- **LONG** (weekly / position trend; gateClass `gann_swing` — the same proof
  discipline as MEDIUM, per the Ziv weekly-retest precedent): same five
  conditions, with the n-threshold applied honestly: if a long-horizon spec
  cannot reach n >= 30 pooled trades on available history, its verdict is
  **OBSERVATION** (kept in backtest observation, re-checked as history grows)
  — never a forced PASS or FAIL, and never a forward slot.

Benjamini–Hochberg FDR is applied inside each family's frozen batch (the
family composition of every batch is declared in its pre-registration before
it runs). Placebo = the matched shift-placebo of the TA proof engine
(500 runs, same side and hold length, entry shifted 3–6 bars inside the same
fold). Machinery is reused unchanged: `simulate / makeTrade / summarize`
(scripts/ta_strategy_backtest.mjs), `splitWalkForward`
(src/gann_proof_engine.js), `benjaminiHochberg` (src/validation_stats.js).
Universe for this programme: crypto `raw_bars` only (closed bars only),
crypto cost model (src/fee_schedule.js), $10,000 notional per trade — the
identical setup to the indicator-combos batch (26b977f). Equity programmes
(asset-TA rounds, A2 studies) keep their own engines and are not duplicated
here. Every spec carries a strategy-built ATR stop at entry (owner SL/TP
rule); the exit rule is the setup's own target logic.

## Existing coverage per horizon (census of the registry, 2026-12-27, 109 entities)

- **SHORT:** us_open 1h ×9 (failed), Rumers box 1h ×6 (BOX_A_QQQ_1h passed →
  forward), Rumers 1h ×3, asset-TA 60m ×3, indicator-combos 4h ×4 (failed),
  Nostro 4h bots ×4 (forward challenge), Gann cycle-49 4h (forward ledger).
  **Gaps:** no gated crypto 1h specs at all; no crypto 15m specs (data too
  young — see sufficiency below).
- **MEDIUM:** asset-TA 1d ×27 (judged under short_term), C1–C6 1d, indicator
  combos 1d ×6 (failed), Ziv 1d ×7, Gann 1d ledgers, Nostro 1d ×4, desk
  engine (ungated, live paper). **Gaps:** no classic daily TA swing specs on
  crypto under the SWING gate (the only swing-gated daily entities are the
  Gann and Ziv methods); no gated daily specs on crypto alts (SOL, BNB, …) —
  every gated batch so far is BTC/ETH only.
- **LONG:** Ziv weekly retest on equities (failed), Gann proof families incl.
  1w (failed), Buffett value books ×2 (paper books, not gated specs).
  **Gaps:** no crypto weekly trend/position specs under proof discipline.

The programme's first frozen batch (reports/horizon-programme-preregistration-
2026-12-27.md) fills exactly these gaps and nothing else.

## Continuous mechanics

- **Runner:** `scripts/horizon_programme_run.mjs`, driven by the systemd
  timer `alta-horizon-programme.timer` (daily, Persistent=true), consistent
  with Alta's existing timers (cf. alta-box-forward).
- **Data sufficiency:** every series declares a frozen minimum history
  (bars/days). The runner tests a series only when `raw_bars` coverage meets
  it; until then the series is `awaiting_data` with the shortfall recorded.
  A BH family runs as a unit, only when ALL its series are sufficient.
- **One-shot verdicts:** a spec is backtested exactly once — in the first run
  where its family is data-sufficient. The verdict is final. The runner never
  re-runs a tested spec on more data and never re-tunes a failed spec in
  place; a revised idea enters only as a NEW pre-registration (new spec id).
  LONG observation series are the single exception to "tested once": their
  gate is not run at all until pooled n can reach 30; the runner only
  re-counts their trades as history grows, and runs the frozen gate once when
  the pre-declared sufficiency condition (pooled backtest n >= 30) is met.
- **Per run, the runner:** (a) tests any newly-sufficient families and writes
  dated evidence (`reports/horizon-programme-proof-<date>.json/.md`);
  (b) re-checks every forward ledger's accumulating evidence
  (data/forward-ledgers/*.json + the Nostro challenge snapshot) and writes a
  dated programme status report (`reports/horizon-programme-status-<date>.md`);
  (c) on new verdicts, rebuilds the strategy registry and files candidate
  hypotheses to the EXISTING "שוק ההון" NotebookLM outbox
  (research/notebooklm/outbox/) — no new notebook is ever created.
- **Registry:** every programme entity lands in the strategy registry with
  family `horizon_programme`, its horizon, and its verdict. Gate-failed =
  blocked, no forward slot. PASS = *eligible* for a forward paper ledger
  under the existing rules (a ledger is wired as a separate step, exactly as
  with the indicator-combos batch); eligibility alone opens nothing.
- **State:** `data/research/horizon-programme-state.json` (per-series status
  and verdict), `data/research/horizon-programme-run-log.jsonl` (one line
  per run).

## What this programme never does

No live trading, no parameter fitting, no in-place re-tuning, no re-rolling
of failed specs on fresh data, no auto-promotion (promotionAllowed=false),
no new NotebookLM notebook, no changes to any existing gate.
