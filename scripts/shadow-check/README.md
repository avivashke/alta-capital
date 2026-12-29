# Alta Shadow Checker

Read-only daily verification that Alta's live-data **demo** bots actually
trade what their frozen strategies tell them to trade. Requested by Aviv on
2026-12-29 after bots that silently never opened a trade: *"a mechanism that
every day re-checks the latest market data and verifies, by the bots' own
strategy rules, that they really were not supposed to open a trade — and if a
trade should have opened but didn't, it alerts and the fault gets fixed."*

## How it works

For each bot, the checker **replays the strategy's own code** — never a
re-implementation — over the freshest data that bot consumes, producing the
expected position timeline since the bot was armed. It then compares that
timeline with reality:

- **Expected** — from the frozen evaluation machinery (see per-bot table).
- **Actual** — the ledger's `demoExecution.trades` (closed demo positions,
  booked by `mt-bridge/collect_fills.mjs` from real MT5/testnet fills only)
  plus still-open demo positions reconstructed from the same fills files
  `collect_fills` reads (`AltaFills.txt`, `mt-bridge/state/venue-fills.jsonl`),
  grouped by position with MT5 DEAL_ENTRY semantics (0 = in, 1 = out).
- **Matching** — chronological, by side, one-to-one; a demo open matches an
  expected entry if it lands within [entry − 1h, exit + 48h grace]. The 48h
  grace absorbs the daily runner → signal mirror (15 min) → venue executor
  (5 min) → fills collector chain.

Output: `data/shadow-check/latest.json` —

```json
{ "generatedAt": "…", "checker": "alta-shadow-check/1.0.0", "readOnly": true,
  "bots": { "<strategyId>": {
      "venue": "binance-testnet", "verdict": "match",
      "expectedSignals": [{ "entryAt": "…", "side": 1, "entryPx": 0, "exitAt": "…|null", "exitPx": 0 }],
      "actualTrades": 0, "actualOpen": 0, "matched": 0,
      "checkedBars": 2900, "dataThrough": "…", "reason": "…",
      "mismatches": [{ "kind": "expected-not-executed|close-not-executed|executed-not-expected", "…": "…" }],
      "pending": [] } } }
```

## Verdicts

| verdict | meaning |
|---|---|
| `match` | every expected demo execution is present (positions younger than the 48h grace are listed under `pending`, not faults) |
| `missed-trade` | at least one discrepancy: an expected trade never executed, a demo position was never closed after the strategy exited, or a demo execution exists that the strategy never called for. **This is the alert.** The fix is always plumbing / runner / venue — never a strategy-rule change, never a catch-up trade. |
| `data-gap` | the check itself cannot be performed honestly: no fresh data, insufficient bars, the ledger is missing, the venue is not activated, or the strategy code is not importable yet. Never dressed up as a pass. |
| `runner-stale` | the bot's own forward runner has not stamped its ledger within its window (36h daily bots, 84h BOX) — the runner/timer is dead, which outranks the other verdicts because even the paper proof has stopped. |

## Per-bot replay

| bot | data source (the bot's own) | strategy code invoked | status |
|---|---|---|---|
| HM1_Rsi2AltSwing_BNB_1d (BNB 1d, Binance Spot Testnet) | `raw_bars` in `data/alta.db` via `loadBarsGeneral` (read-only) | `buildHorizonRule('HM1', bars)` + `simulate()` from `scripts/horizon_programme.mjs` / `scripts/ta_strategy_backtest.mjs` — the proof engine; the repo's own `test_horizon_forward_ledger.mjs` proves the forward runner's trades equal `simulate()`'s, with the still-open tail carried as the ledger's `openPosition` (the checker mirrors exactly that convention) | live |
| A2_AUDUSD_BOLL_1d (AUDUSD 1d, MT5 demo, magic 770014) | Yahoo daily bars (`AUDUSD=X`) via the runner's own `fetchYahooDaily` | `simulateAssetLedger(ledger, bars, now)` from `src/asset_ta_forward_ledgers_rules.js` — a pure function ("No side effects on import" per its header); the checker calls it and discards the result instead of merging it into the ledger | live |
| BOX_A_QQQ_1h (QQQ 1h, venue pending) | Yahoo 1h (the runner's own fetch) | **not importable yet** — `runBoxA` is a non-exported function inside two executable scripts and their `./harness.mjs` is not committed to the repo. Minimal decoupling is specified in `INSTALL.md`; the adapter activates automatically once `scripts/research/a2/box_strategy.mjs` exists | `data-gap` (also `data-gap` while the venue is `pending`, by design) |

Demo-window start per bot is taken from `mt-bridge/venue-config.json`
(`activatedAt`) — expected positions are only required to have executions if
they were open at or after venue activation.

## Safety

- Read-only: ledgers, venue-config, fills files are read, never written;
  `alta.db` is opened only through the repo's read-only loader. The single
  write is the checker's own verdict file (atomic tmp + rename).
- No imports of the venue executor, signal mirror, EA bridge writers or any
  secret store. No signals emitted, no orders placed, demo/paper only.
- A mismatch is evidence for a fix in the execution chain. The checker has no
  remediation power by design.

## Tests

- `selftest-comparator.mjs` — comparator logic against the **real recorded
  HM1 gate proof** (77 trades, `fixtures/hm1-proof-trades.json`): full match,
  one removed trade caught at the exact entry date, the proof's real
  multi-month signal gap reported quiet, close-not-executed, grace-window
  pending, rogue execution. **9/9 PASS** (run 2026-12-29).
- `shadow-check.mjs --selftest-replay` — install-time, on the ASUS: replays
  HM1 over full history (expects ≥ 70 expected signals at proof scale) and
  re-verifies the comparator against the live replay. Not run from Muse's
  VM — see the build report for why.
