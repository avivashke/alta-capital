# Aviv decision pack — 2026-12-21 (monitoring push ~04:59)

Paper only. No live orders, no reset, no re-base, no gate change, no demotion, no pause, no risk-limit change was made.
This pack lists four decisions that only Aviv can approve. Each has evidence, risk, and the exact diff + test that would follow approval.

Raw evidence files:
- `reports/equity-baseline-evidence.json` (legacy $100k archive book trace)
- `reports/risk-engine-evidence.json` (16 live desks, 0 allowed / 16 blocked on `drawdown_stop`)
- `reports/desk-pl-friction.json` (16 live desks net −$1,166.15, fees 43.79, tax 129.69; 11 negative; 0 meet demotion)
- `reports/desk-display-mismatch.json` (financial_freedom display mismatch)
- `reports/backtest-gate-stage6-gate.json` (Stage 6 gate: 320 tested, 59 pass, persisted rows)
- `reports/decision-pack-probe.json` (new: live desks vs gate rows + main_50k risk probe)

---

## Decision 1 — Risk baseline: legacy $100k archive book vs active `main_50k`

**Current code:** `src/firm.js:1411` (`const pf = ensurePaperPortfolio()`) feeds `evaluateTradeRisk` at `src/firm.js:1537`. That book is `state.paperPortfolio`, the legacy archive book (`src/portfolio_hub.js` header: "The old book is left untouched as an archive").

**Evidence:**

| Book | Initial | Equity | Peak | Drawdown | Cash | Open | Risk probe (16 live desks) |
|---|---|---|---|---|---|---|---|
| legacy `state.paperPortfolio` (archive) | 100,000 | 3,977.36 | 100,000 (nominal only; max observed snapshot 4,092.08) | 96.02% | 2,346.64 | 1 | **0 allowed, 16 blocked** (`drawdown_stop` ≥ 20%) |
| active `main_50k` (hub) | 50,000 | 49,028.30 stored; 48,793.98 at latest `raw_bars` marks | 50,425.10 (at latest marks; stored peak 51,124.99) | 3.23% (stored 4.11%) | 26,960.65 | 5 | **2 allowed, 14 blocked** (`symbol_exposure` BTC 32.1% ≥ 25%) |

Exact gate/probe result (`reports/decision-pack-probe.json`):
- `main_50k` baseline would allow the 2 ETHUSDT 4h `breakout` desks (Stage 6 gate pass: OOS +5.32%, PF 1.28, 31 trades, max DD 6.64%).
- The 14 BTCUSDT 1d desks stay blocked on `symbol_exposure` because `main_50k` already holds BTC 32.1% of equity (limit 25%, 5 open positions).
- `main_50k` peak is real (from stored equity history), unlike the legacy book's nominal 100,000.

**Option A (no change):** keep legacy archive as risk baseline.
- Risk: all 16 live desks stay blocked indefinitely; no new paper entries; Stage 5 lessons cannot be measured on new trades.
- Diff: none.

**Option B: point the risk check at active `main_50k`.**
- Risk: 2 ETH desks can open again; 14 BTC desks stay blocked by `symbol_exposure` until `main_50k`'s BTC exposure falls. Risk-limit numbers stay unchanged.
- Exact diff:
  1. `src/firm.js`: add helper `riskBookFor(state)` that loads `state.portfolioHub.books.main_50k` into a `PaperPortfolio` (same pattern as `src/portfolio_hub.js` `load()`), with marks refreshed from `livePrices`; pass that book to `evaluateTradeRisk` at line 1537 instead of the legacy `pf`.
  2. Note: new entries still write to the legacy `pf` (`pf.buy` at line ~1560) AND to the desk hub book (`hubOnDeskOpen`). If risk reads `main_50k` while fill/P&L writes to the legacy book, the size basis and the booked trades differ. A full clean fix also stops new paper entries in the legacy archive book and books them only in the desk book + `main_50k`. That second part changes trade recording, so it is listed separately.
- Test that would follow approval: add a case to `scripts/test_risk_engine.mjs` that builds a book with initial 50,000 and equity 48,794 and asserts `drawdownPct` ≈ 3.2%, `allow === true` when exposure is under limits, and `symbol_exposure` when BTC exposure is 32%; keep existing 12 checks green. Run `node scripts/risk_engine_evidence.mjs` and confirm counts change from 0/16 to at least 2 allowed.

**Option C: keep blocking, and also stop `tickLive` from silently doing nothing** (e.g. surface `drawdown_stop` in a single report line). No code change needed for the pack; listed only to separate "wait" from "fix".

---

## Decision 2 — Reset / re-base the legacy $100k archive book vs keep it as-is

**Evidence (`reports/equity-baseline-evidence.json`):**
- Initial 100,000; cash 2,346.64; realizedPnLAccumulated 9,457.29; fees 802.14; tax 887.28; 1 open short BTC 0.039169 @ 44,038.03 (mark 46,442.97).
- Accounting identity gap: cash vs initial + realized − tax = **−$104,498.45**. The data does not reconcile.
- Oldest kept trade: 2026-11-21T10:05:47Z, cash after = **$0.12**. 500 of 855 trades kept (355 dropped by cap). `firm_trades`: 1,010 rows, 13 closes, no realizedPnL field. `firm_versions`: 3,521 rows, 0 contain `paperPortfolio`. Backups only from 2026-12-20-03.
- Retained state still includes 96 `orphan_reconcile` closes −$14,004.87 (17 of them at placeholder prices = −$11,952.94) and duplicate orphan closes (AAPL −2,791.35 twice, NVDA +413.23 twice).
- Verdict: current equity (cash + open mark = 3,977.36) is valid as a snapshot; peak 100,000 is **not** a measured peak; pre-2026-11-21 history is not reconstructible.

**Option A (keep):** leave archive book untouched. Risk: `drawdown_stop` 96% stays forever under the current baseline; evidence stays audit-able.
**Option B: re-base the archive book** (only meaningful if Decision 1 = keep legacy baseline).
- Risk: hides the real −$104.5k data gap and the duplicate/placeholder orphan losses behind a new initial value; creates a false "clean" history. Not recommended unless Aviv wants the file retired as risk input.
- Exact diff/script (dry-run first, backup required): `scripts/rebase_legacy_book.mjs`:
  1. read `firm_state.state`, write backup `data/backups/rebase-legacy-<ts>.json`;
  2. copy `state.paperPortfolio` to `state.archives.legacy100k.<ts>`;
  3. set `paperPortfolio.initialBalance = equity` (3,977.36), clear `equityHistory`, keep cash and the open position;
  4. `store.save(true)`.
- Test: `scripts/test_risk_engine.mjs` case asserting `peak = max(initial, equity, equityHistory)` → DD 0% after re-base; plus a check that `state.archives.legacy100k.<ts>` exists.
**Option C: reset the legacy book to a fixed new capital** (e.g. 10,000 / 50,000). Risk: larger than option B — new capital number is arbitrary; needs Aviv's chosen amount. Would use the same backup/archive path and a new test asserting initial = chosen amount and cash = chosen amount minus open notional.

---

## Decision 3 — Demotion criteria, including Stage 6 gate scope for existing live BTC 1d desks

**Current wiring:**
- Stage 6 gate runs only when `desk.status !== 'live'` (`src/firm.js:1015`). Existing live desks are never demoted by this gate (Aviv's earlier instruction).
- Demotion today is loss-based: `enforceLiveRiskControls` (`src/firm.js:1644`) + `applyConsistentLoserRule` (`src/risk_engine.js`): pause at pnl ≤ −3% or (≥ 8 trades and win rate < 35%); shrink at < 45% win rate; stale measurement demotes.
- Current result (`reports/desk-pl-friction.json`, `reports/risk-engine-evidence.json`): 16 live desks, 0 meet demotion; 11 of 16 are negative after friction; total net −$1,166.15.

**Live desks vs Stage 6 gate (`reports/decision-pack-probe.json`):**

| Combo | Live desks | Gate | Reasons |
|---|---|---|---|
| BTCUSDT 1d `structure_pullback` | 10 | FAIL | OOS return 0%, PF 0, 0 trades |
| BTCUSDT 1d `gann_swing_sq9` | 1 | FAIL | OOS return 0%, PF 0, 0 trades |
| BTCUSDT 1d `vol_breakout` | 3 | FAIL | `no_train_fit` |
| ETHUSDT 4h `breakout` | 2 | PASS | OOS +5.32%, PF 1.28, 31 trades, DD 6.64% |

So 14 live desks fail the Stage 6 gate; 2 pass. Note: "0 trades" means the last persisted gate row for that combo had no executable OOS trades — not the same as a losing backtest, but still "no proof".

**Option A (no change):** keep gate blocking new promotions only. Risk: 14 unproven BTC 1d desks stay live; they are already blocked from new entries by risk (`drawdown_stop`), so exposure is limited to open trades.
**Option B: add gate-fail as a demotion criterion for existing live desks** (all 14).
- Risk: 14 desks set to `optimizing`; their open trades must be closed at real prices (not placeholders); desks must re-pass the gate before returning.
- Exact diff: in `src/firm.js` promotion block (~line 1013), compute `historyGate` for live desks too; change the demotion condition to `if (!canPromote || (historyGate.tested && !historyGate.ok)) { desk.status = 'optimizing'; ... close open trade through closePaperTrade(desk, realClosePrice(...), 'gate_demote'); }`. Missing gate evidence (`tested === false`) still allows, as today.
- Test: new `scripts/test_stage6_demotion.mjs` (3 cases: live + gate fail → demote; live + gate pass → keep; live + gate missing → keep) plus run `scripts/test_layers.mjs` (24 pass).
**Option C: targeted demotion only for "no proof" desks.**
- E.g. demote the 3 `vol_breakout` (`no_train_fit`) only, or all 14 that fail the gate. Aviv picks the scope.
- Exact diff: same as B, with an extra filter (e.g. `historyGate.reason === 'no_train_fit'`).
- Test: same test file with scope filter case.
**Option D: keep desks live but block new entries through the gate.** Not a state change to status; risk engine would need a new block code. Larger diff, not proposed here.

---

## Decision 4 — Cleanup of `desk.liveTrades` / `desk.livePnl` in state

**Current state:** display fix only (`src/desk_display.js`, commit `4f0c573`): screens show the desk hub book (equity − initial, after fees/tax and open marks) when a book exists; 4/4 test in `scripts/test_desk_display.mjs`. `desk.livePnl` and `desk.liveTrades` are untouched in state, and risk/lifecycle still read them.

**Evidence (`reports/desk-display-mismatch.json`, desk `yt_bot_financial_freedom_fx_gann_swing_sq9_B`):**
- Displayed `livePnl` +70.183% vs book −4.70% (−$469.96, 3 closes, 1 win, fees $15.16).
- `liveTrades` has 5 entries: 2 duplicate close pairs (trail +13.905 twice; target +25.075 twice) and 4/5 with stale entry 59,410.06 vs book entries 45,477.25 / 45,477.25 / 43,057.17.
- `livePnl` sums raw price % × sizeFactor, with no book notional scaling.

**Who reads these fields:** `src/risk_engine.js` `applyConsistentLoserRule`, `src/firm.js` `enforceLiveRiskControls` (desk verdict + expectancy halt), `src/bot_lifecycle.js` score, `src/autopilot_actions.js`, `src/advisor.js`, `src/gann_brain.mjs`, `src/bot_world.js`, `src/views/bots.js`.

**Option A (no change):** display already shows book; state keeps the raw numbers. Risk: risk/lifecycle may judge a desk from duplicate/stale closes.
**Option B: one-time cleanup of `liveTrades`/`livePnl` from the desk hub book.**
- Risk: changes inputs to loser rule and lifecycle. Check on current data: after replacing FREEDOM's `liveTrades` with the 3 real book closes (1 win), n = 3 < minTrades 6 → loser rule returns `keep`, so no immediate shrink/pause from that desk. Other desks with book closes would need the same check before applying.
- Exact diff: `scripts/cleanup_desk_live_trades.mjs` (dry-run default, `--apply` writes):
  1. backup `data/backups/live-trades-<ts>.json` (state + per-desk old `liveTrades`/`livePnl`);
  2. for each live desk with a hub book: rebuild `desk.liveTrades` from the book's closed trades (book `pf.trades` closes: at, dir, entry, exit, pct = realizedPnL / notional × 100, reason), set `desk.livePnl` = book equity − initial in % (or keep pct-sum of rebuilt trades — Aviv picks), recompute `livePeakPnl`;
  3. `store.save(true)`.
  Also fix writer in `src/firm.js` `closePaperTrade` (lines 1134-1140) to take pct from the hub book close result when available, so duplicates/stale entries are not re-created.
- Test: extend `scripts/test_desk_display.mjs` to cover rebuilt trades; add assertions to `scripts/test_risk_engine.mjs` for loser rule on cleaned FREEDOM (n=3 → keep) and on a synthetic 8-trade loser; run `node scripts/desk_pl_friction.mjs` and compare totals before/after.
**Option C: zero out `liveTrades`/`livePnl` on all live desks** (hard reset of those fields only).
- Risk: loses per-desk live history and changes lifecycle scores; least evidence-preserving. Not recommended; listed for completeness.

---

## Status and next step

- Commits so far (local only, not pushed): `2b29049` (mirror_codec), `4f0c573` (desk display fix).
- New in this pack: `scripts/decision_pack_probe.mjs` (read-only), `reports/decision-pack-probe.json`, this file.
- No gate, reset, demote, baseline, or risk-limit change was made.
- Awaiting Aviv on Decisions 1–4. After any approval, the listed diff + test is the exact change; nothing else moves.
