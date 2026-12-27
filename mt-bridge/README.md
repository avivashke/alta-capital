# mt-bridge — Alta -> MetaTrader 5 preparation (DEMO ONLY)

Architecture + phases: `reports/metatrader-bridge-architecture-2026-12-27.md`.

- `signal.schema.json` — the signal file format (`alta-signal-1.0.0`, `demoOnly` is a constant `true`).
- `AltaSignalBridge.mq5` — reference bridge EA (demo-locked, SL/TP-mandatory, kill switch). Not compiled yet; that happens on a Windows MT5 terminal in phase P1.
- `export_strategy_spec.mjs` — `node mt-bridge/export_strategy_spec.mjs <strategyId>` → `exports/<id>.strategy.json` with the exportability checklist.
- `generate_signals.mjs` — writes `outbox/signals.json` (P0: manual demo-test signals only; automatic emission is gated on forward proof + owner approval).
- `exports/` — exported strategy packages. `outbox/` — the live signal file drop.

Nothing here connects to any account. Paper only; promotionAllowed=false.
