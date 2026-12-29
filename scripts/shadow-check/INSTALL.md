# Alta Shadow Checker — install note

**What it is (one paragraph):** `shadow-check.mjs` is a read-only daily verifier for the three live-data demo bots (HM1 BNB, BOX QQQ, A2 AUDUSD). It re-runs each bot's own frozen strategy machinery over the freshest data that bot itself consumes, computes the positions the strategy *should* have opened, and compares them against what the demo venue actually executed (each ledger's `demoExecution` section, booked by `mt-bridge/collect_fills.mjs` from real fills, plus still-open demo positions reconstructed from `AltaFills.txt` / `mt-bridge/state/venue-fills.jsonl`). It writes one verdict file, `data/shadow-check/latest.json`, with a per-bot verdict: `match` | `missed-trade` | `data-gap` | `runner-stale`. It never writes a ledger, never emits a signal, never touches the venue executor, MT5 or any secret, and never places a catch-up trade — a `missed-trade` verdict is an alert for a human/agent to fix the plumbing, runner or venue, never the strategy rules.

## Install (on the ASUS, repo root = ~/alta-capital)

```bash
# 1. Land the code (already pushed to the alta-capital repo, branch ruflo-pilot):
#      scripts/shadow-check/shadow-check.mjs
#      scripts/shadow-check/selftest-comparator.mjs
#      scripts/shadow-check/fixtures/hm1-proof-trades.json
#      scripts/shadow-check/systemd/alta-shadow-check.{service,timer}
#      scripts/shadow-check/{README.md,INSTALL.md}
cd ~/alta-capital && git pull   # or copy the folder into scripts/shadow-check/

# 2. Comparator self-test (checker logic only, recorded proof data):
/opt/node26/bin/node --no-warnings scripts/shadow-check/selftest-comparator.mjs
#    expect: ALL PASS (9 checks)

# 3. Full replay self-test (executes the repo's own frozen machinery):
/opt/node26/bin/node --no-warnings scripts/shadow-check/shadow-check.mjs --selftest-replay
#    expect: ALL PASS — HM1 replay over full history yields >= 70 expected
#    signals (the gate proof recorded 77), and the comparator catches a
#    removed demo trade.

# 4. First real run + inspect the verdicts:
/opt/node26/bin/node --no-warnings scripts/shadow-check/shadow-check.mjs
cat ~/alta-capital/data/shadow-check/latest.json

# 5. Install the daily timer (06:30 UTC = 08:30 IST, before the daily report):
sudo cp scripts/shadow-check/systemd/alta-shadow-check.service /etc/systemd/system/
sudo cp scripts/shadow-check/systemd/alta-shadow-check.timer   /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now alta-shadow-check.timer
systemctl list-timers alta-shadow-check.timer
```

## Wire it into the daily report

Add `~/alta-capital/data/shadow-check/latest.json` to the file list the
`alta-demo-execution-daily` report reads, with this rule: for each bot, if
`verdict` is not `match`, the report must carry one explicit line naming the
bot, the verdict and the first mismatch (this is the 5-day no-trade watchdog's
teeth — it also fires on day 1 when a *closed* expected trade has no fill).
Expected first-run state (29 Dec 2026): HM1 `match` (armed 28 Dec, no signal
yet — quiet is a pass, with proof the runner evaluated), A2 `match` (same),
BOX `data-gap` (venue pending — see below).

## BOX decoupling — the one code change still owed (not done by the checker)

BOX's strategy function cannot be imported today:

- `runBoxA(bars)` is a **non-exported** function duplicated inside two
  top-level scripts — `scripts/research/a2/box_forward_run.mjs` (which
  *writes the ledger* when executed, so it must never be imported or run by
  a read-only checker) and `scripts/research/a2/box_backtest.mjs` (which
  runs a study on load).
- Both import `./harness.mjs` (`loadCandles`, `frictionModel`, `TF_MS`,
  `NOTIONAL`, `ROOT`), and **`scripts/research/a2/harness.mjs` is not in the
  GitHub repo** (verified 29 Dec 2026 against `ruflo-pilot` @ f8e7361) — it
  exists, if anywhere, only in the ASUS working tree.

Minimal decoupling (small, mechanical, no rule changes):

1. Commit the existing `harness.mjs` from the ASUS working tree to
   `scripts/research/a2/harness.mjs`.
2. Create `scripts/research/a2/box_strategy.mjs` that moves `groupSessions`,
   `dailyAtr` and `runBoxA` out of `box_forward_run.mjs` verbatim and exports
   one function:
   `export async function replayBoxA(now)` → fetches the same Yahoo 1h QQQ
   bars the runner fetches (closed bars only), runs `runBoxA`, and returns
   `{ trades, barsChecked, dataThrough }` — writing nothing.
3. Make `box_forward_run.mjs` import `runBoxA` from `box_strategy.mjs`
   (deleting its local copy) so runner and checker share one implementation;
   re-run the repo's Box tests to prove the runner is unchanged in behaviour.

The checker's BOX adapter already probes for `box_strategy.mjs` and starts
replaying the moment it exists. Until BOX's venue leaves `pending`
(Alpaca paper activation), the BOX verdict stays `data-gap` either way —
there is no live execution feed to verify against, and the checker will not
manufacture a pass.
