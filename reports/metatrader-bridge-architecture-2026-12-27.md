# MetaTrader Bridge Architecture — Alta Capital

**Date:** 2026-12-27 · **Status:** preparation (P0) complete; everything beyond this document is gated on Aviv.
**Hard constraints:** demo accounts only · no real-money connection · no live trading · a strategy reaches the bridge only after it completes forward paper proof (30/30 closed ledger trades under the gate policy) AND Aviv approves it per strategy.

## What already exists in the codebase

- `src/nostro_connect.js` — per-bot **EA codegen** for the Nostro prop-firm bots (`buildPropFirmMql5Ea`), Pine Script generation (`buildPropFirmPineScript`), per-firm symbol mapping (`mapSymbolForFirm`) and connection playbooks (`buildFirmConnectionPlaybook`).
- `src/prop_bridge.js` — prop-firm onboarding presets and bridge state in the UI.
- The strategy registry (`data/research/strategy-registry.json`) — 93 strategy entities with backtest verdicts, forward-proof state, and an `mtPrep` field per strategy. Dashboard: `#/strategies`.

## The two routes

### Route A — per-strategy EA codegen (exists, Nostro only)
Each strategy is ported to a standalone MQL5 Expert Advisor that contains its own logic and runs inside the terminal.

- **Pros:** self-contained; keeps working if the server is offline; some prop firms effectively require local execution.
- **Cons:** every strategy needs an MQL5 port and its own validation; the MQL5 copy drifts from Alta's engine over time; extending it from 8 Nostro bots to 90+ registry entities is not realistic; a fix in Alta does not reach the EAs.

### Route B — generic signal bridge (built in this workstream)
Alta — where all strategy logic, data and gates already live — emits signed, expiring **signals**; one hardened EA executes them.

- **Pros:** one EA to compile, test and trust; strategy logic stays in a single codebase; any registry strategy becomes bridge-ready by emitting signals (no per-strategy MQL5); risk guard, kill switch and audit are centralised; the EA stays deliberately dumb.
- **Cons:** the terminal must be online while Alta emits; latency is seconds (poll-based) — fine for the 1h/4h/1d strategies that are actually in forward proof, not for scalping (no sub-1h strategy is a forward candidate); one more moving part (the transport).

### Recommendation
**Route B as the programme default**, Route A retained for the Nostro prop-firm bots where the codegen and playbooks already exist. TradingView stays a fallback surface: the existing Pine generation covers charting/alerts, but execution still lands on MT5.

## What was built (P0, platform-independent)

| Piece | Path | Notes |
|---|---|---|
| Signal format | `mt-bridge/signal.schema.json` | JSON Schema, `alta-signal-1.0.0`. `demoOnly` is a schema-level constant `true` — a file claiming otherwise is invalid. OPEN signals carry absolute SL + TP prices; risk is expressed as % of equity to the stop. |
| Bridge EA (reference) | `mt-bridge/AltaSignalBridge.mq5` | Demo-locked (refuses non-demo accounts in `OnInit`), idempotent per `signalId`, refuses expired signals, opens without SL/TP, risk above its cap, unknown symbols; kill-switch file flattens all bridge positions. **Not compiled** — no MT5 terminal exists on the Debian server; compiling + demo-testing is the Windows phase. Its JSON parsing is a reference implementation to be hardened there. |
| Signal generator | `mt-bridge/generate_signals.mjs` | Emits `mt-bridge/outbox/signals.json`, validated against the same rules. P0 source = optional hand-authored `manual-signals.json` for demo testing only. Automatic per-strategy emission is wired later, per strategy, after proof + approval. |
| Strategy exporter | `mt-bridge/export_strategy_spec.mjs` | Produces `mt-bridge/exports/<id>.strategy.json`: frozen rule spec (read from the same rules module the forward runner uses), gate evidence, forward state, broker-symbol mapping draft, magic number, and a machine-checkable exportability checklist. |
| Worked example | `mt-bridge/exports/E1_SPY_RSI2_1d.strategy.json` | E1 SPY RSI(2) 1d — the strongest forward candidate. Currently **not exportable**: forward proof 0/30 and no owner approval — exactly as the gates intend. |

## Transport options (for the Windows/demo phase)

1. **File drop (start here):** a synced/shared folder delivers `signals.json` into the terminal's Files folder; the EA polls it. Zero server changes.
2. **HTTPS pull:** the EA polls an authenticated endpoint on the Alta server (Tailscale Serve URL). Requires the Tailscale HTTPS enablement and a small authenticated read endpoint — a later, separately-approved server change.
3. **Socket/ZMQ:** unnecessary at these timeframes; rejected.

## What a strategy spec must contain to be exportable

Frozen parameters · structural SL **and** TP rule (strategies whose method has no TP — e.g. the Buffett books — are flagged `TP_ABSENT_BY_METHOD` and are **not** exportable until Aviv rules on the exemption) · symbol + timeframe + session/timezone rules · sizing rule (risk % or fixed notional) · max-hold/expiry · broker symbol mapping **verified on the demo account** (names/suffixes differ per broker: SPY may be `US500`, `SPX500`, or a CFD symbol) · completed forward proof · per-strategy owner approval.

## Safety design

Demo-only at three independent layers (schema constant, generator stamp, EA account check) · per-trade risk cap inside the EA regardless of the signal · SL/TP mandatory for every open (mirrors Alta's protection guard) · signal expiry · idempotency by `signalId` · per-strategy magic numbers · kill switch file · full audit trail on both sides (Alta's signal log + the EA's journal).

## Phases

- **P0 — done:** format, EA reference, exporter, generator, registry + dashboard.
- **P1 — needs Aviv + a Windows machine:** install MT5 with a **demo** account, compile the EA in MetaEditor, harden the JSON parsing, file-drop transport, execute hand-authored test signals on demo.
- **P2 — per strategy, gated:** wire automatic signal emission for ONE strategy that finished forward proof 30/30, with Aviv's explicit approval; demo execution only; compare demo fills against the forward ledger.
- **P3 — a separate owner decision, out of scope here:** any consideration of real accounts/money. Nothing in P0–P2 pre-approves it.

## Gated on Aviv

A Windows machine with an MT5 demo account · any broker/prop-firm account creation · enabling Tailscale HTTPS if the pull transport is chosen · per-strategy approval before any signal emission · anything live, ever.
