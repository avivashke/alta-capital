# Gann desk promotion / queue audit — 2026-12-21

Scope: apply the corrected fold-gate conclusion (`5bc3bd9`, `fold-gate-1.1.0`) to the Gann
promotion and queue list. Read-only DB checks and code review. No full proof re-run, no
server restart, no live trading.

## 1. Conclusion applied

- Stored proof re-score: 391 tests (1d 136, 4h 119, 1w 136). Corrected fold gate passes 113.
- Engine pass with corrected fold gate: **1** — BTCUSDT 4h `cycle_49_type`.
- Pass after BH FDR q <= 0.05: **0 of 391**.
- Demotion conclusion: no Gann rule passed historical proof. No Gann desk or bot may be
  promoted from historical proof. Candidate is forward-test-only.

## 2. Candidate — forward-test-only (not a pass)

- Asset / timeframe: BTCUSDT 4h. Rule: `cycle_49_type` (family: time). Engine:
  `gann-proof-1.1.0`, gate `fold-gate-1.1.0`.
- Samples 18,629. Hit rate 16.06%. Shifted-date control mean 13.88%. Random-anchor control
  mean 13.25%. Fold baseline 13.88% (stricter control).
- Lift vs shifted 1.157 (>= 1.15). Lift vs anchors 1.212 (>= 1.15). Worst control p 0.00662
  (<= 0.05). Fold share 5/5 = 1.0 (>= 0.6).
- **BH FDR q = 0.11254 (> 0.05) -> fail.** Stored `newEnginePass: true`, `newPass: false`.
- Status: forward-test-only candidate. Needs a pre-registered replication and forward paper
  ledger before any promotion. Not promoted, not queued, no bot, no desk.

## 3. Stored state audit (read-only, `data/alta.db`)

- `firm_state` main (updated 2026-12-21T11:54:12Z): 87 desks, 23 Gann desks:
  15 optimizing, 5 dry-run, 3 retired, **0 live**. All 5 dry-run Gann desks have
  `dryRunCycles: 0` and `promotion.ok: false`. No Gann desk is live, and none is ready to
  promote.
- `gann_bots`: 211 rows — 60 queued, 26 entity, 120 trashed, 5 retired, **0 live**.
  Latest update 2026-12-21T09:23:36Z, before the safety stop (`57f4797`, 10:22Z). No row
  changed after the safety stop. Queued and entity rows are old-lab artefacts; no new
  queue or graduation happened under the programme.
- `research_queue`: Gann rows 84 — 17 promoted, 67 trashed, **0 pending/running**.
  Latest Gann row update 2026-12-21T09:02:20Z. Promoted rows are old-lab graduation
  records, not a new queue.
- `gann_proofs` (old lab): 1d 456/5568 pass, 4h 326/5382 pass, 1h 19/731 pass. Old-lab
  passers still exist, but `runGannBotStep` is stopped by the paper-only safety stop
  (`57f4797`) unless the operator sets `GANN_LEGACY_AUTOQUEUE=1`.

## 4. Promotion path that bypassed the proof engine and FDR (found and fixed)

- Found: `src/gann_gate.js` (`buildGannGate` -> `runGannLab`, 47 configs) allowed
  `gann_swing_sq9` / `gann_time_cycle` through `strategyGate` on old-lab hits with no
  pre-registration, no corrected fold gate and **no BH FDR**. The stored snapshot
  (`gannGate.builtAt 2026-12-21T07:29:01Z`) was open for 106/118 symbols on 1d and
  103/118 on 4h. `src/firm.js` calls `strategyGate` at cycle start and `src/nostro.js`
  calls it for Nostro templates. This let old-lab Gann desks keep optimizing and trading
  on paper, and their promotion ladder (`promotion_gate.js` / `promoteDryRuns`) does not
  read the proof engine or FDR.
- Fix in `src/gann_gate.js`: `GANN_PROOF_ENGINE_REQUIRED = true`. `strategyGate` for both
  Gann strategies now needs `ok === true`, `proofEngineVerified === true`, `enginePass ===
  true` and `fdrPass === true` (plus the strategy-specific proven degrees / proven cycle).
  Old gate snapshots have no verdict, so they fail closed. `buildGannGate` and
  `closedGate` now set `proofEngineVerified: false, enginePass: false, fdrPass: false`.
  `stampProofEngineVerdict(gate, { enginePass, fdrPass, ... })` and `proofEngineVerified`
  are exported for a future verified proof run. Non-Gann strategies are unchanged.
- Effect: on the next desk cycle with this code, every old-lab Gann desk is blocked and
  cannot trade or promote on old-lab evidence. Locked Gann desks skip the cycle; flexible
  desks switch to a non-Gann strategy. The server was NOT restarted (Antigravity owns
  the restart lane), so the running process still holds the old code until its next
  restart.
- Lane limit: `src/firm.js` was not edited. After this fix a dry-run Gann desk stays
  blocked at cycle time, but `promoteDryRuns` itself still has no proof-engine/FDR check;
  its old-lab Gann candidates all have `promotion.ok: false` and `dryRunCycles: 0` now.
  Add the proof-engine check in `firm.js` in a later step when that lane is free.

## 5. Tests

- `scripts/test_gann_safety_stop.mjs`: 13 -> **29 checks**, new section 4 and 5 cover the
  old-lab gate denial, null gate denial, non-Gann unaffected, engine-only and FDR-only
  denial, stamped pass allowed, and closed gate staying closed.
- `scripts/test_gann_proof_engine.mjs`: unchanged (56 checks).

## 6. Follow-up (14:24 check): promoteDryRuns bypass closed

- Lane was free (`src/firm.js` last commit `3069987`, 09:41 +0200, no pending edit).
- `src/firm.js` `promoteDryRuns` now calls `strategyGate(desk.strategyId,
  gateForDesk(store.state, desk))`, passes `gannGateOk` / `gannGateReason` to
  `promotionGate` (`src/promotion_gate.js`), stores them on `desk.promotion`, and requires
  `gannPromo.allowed` in the live-promotion condition. Old-lab Gann desks therefore cannot
  promote even if their own gates/metrics pass. Non-Gann desks are unchanged.
- `scripts/test_gann_safety_stop.mjs`: 29 -> 34 checks (section 6).
