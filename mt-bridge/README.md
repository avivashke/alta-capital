# mt-bridge — Alta -> MetaTrader 5 preparation (DEMO ONLY)

Architecture + phases: `reports/metatrader-bridge-architecture-2026-12-27.md`.

- `signal.schema.json` — the signal file format (`alta-signal-1.0.0`, `demoOnly` is a constant `true`).
- `AltaSignalBridge.mq5` — reference bridge EA (demo-locked, SL/TP-mandatory, kill switch). Compiled on the ASUS under Wine 12 (MetaEditor, MT5 build 6416) on 2026-12-27: 0 errors, 0 warnings. The ex5 sits in the terminal Experts folder; the EA runs attached via startup config, demo-locked. See reports/mt5-on-asus-2026-12-27.md and mt-bridge/demo-test-track.md.
- `export_strategy_spec.mjs` — `node mt-bridge/export_strategy_spec.mjs <strategyId>` → `exports/<id>.strategy.json` with the exportability checklist.
- `generate_signals.mjs` — writes `outbox/signals.json` (P0: manual demo-test signals only; automatic emission is gated on forward proof + owner approval).
- `exports/` — exported strategy packages. `outbox/` — the live signal file drop.

Nothing here connects to any account. Paper only; promotionAllowed=false.

## Demo venues beyond MT5 (approved by Aviv 2026-12-28)

MetaQuotes-Demo cannot execute the two gate-passed strategies instruments
(no crypto at all; QQQ server-disabled) — see
reports/platform-decision-demo-execution-2026-12-28.md. Approved venues,
fake funds only, live market data:

- HM1_Rsi2AltSwing_BNB_1d -> Binance Spot Testnet (BNBUSDT)
- BOX_A_QQQ_1h -> Alpaca paper trading (QQQ)

Files:

- venue_executor.mjs — systemd timer (5 min, alta-venue-executor.timer).
  Consumes outbox/strategy-signals.json for strategies whose venue in
  venue-config.json is binance-testnet / alpaca-paper, executes with the
  stop attached at entry (Binance STOP_LOSS_LIMIT; Alpaca oto stop_loss),
  honors exitMode=METHOD_EXIT via explicit CLOSE_ALL, refuses opens without
  a numeric SL, never executes expired signals. Emits fills in the EA deal
  shape to state/venue-fills.jsonl; collect_fills.mjs books them into the
  ledgers demoExecution sections (plumbing fills use magic 770999 and book
  to pipeline-proof-ledger.json, never to a strategy ledger).
- venue_activate.mjs — run once after a venues account exists and its keys
  are in ~/.secrets: validates the keys with a read-only account call,
  flips venue-config.json, relabels the ledger demoExecution venue, resets
  the HM1 mirror state. A venue that fails validation stays pending.
- Credentials live ONLY in ~/.secrets (mode 600), never in the repo:
  alta-binance-testnet.env (BINANCE_TESTNET_API_KEY / BINANCE_TESTNET_API_SECRET),
  alta-alpaca-paper.env (ALPACA_PAPER_API_KEY_ID / ALPACA_PAPER_API_SECRET_KEY).
- Plumbing proof per venue (minimal round-trip, stop path included):
  node mt-bridge/venue_executor.mjs --plumbing binance-testnet
  node mt-bridge/venue_executor.mjs --plumbing alpaca-paper
  (Alpaca entries fill only during the US session; the executor finalizes a
  resting plumbing round-trip on its next runs.)
