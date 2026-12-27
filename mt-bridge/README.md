# mt-bridge — Alta -> MetaTrader 5 preparation (DEMO ONLY)

Architecture + phases: `reports/metatrader-bridge-architecture-2026-12-27.md`.

- `signal.schema.json` — the signal file format (`alta-signal-1.0.0`, `demoOnly` is a constant `true`).
- `AltaSignalBridge.mq5` — reference bridge EA (demo-locked, SL/TP-mandatory, kill switch). Compiled on the ASUS under Wine 12 (MetaEditor, MT5 build 6416) on 2026-12-27: 0 errors, 0 warnings. The ex5 sits in the terminal Experts folder; the EA runs attached via startup config, demo-locked. See reports/mt5-on-asus-2026-12-27.md and mt-bridge/demo-test-track.md.
- `export_strategy_spec.mjs` — `node mt-bridge/export_strategy_spec.mjs <strategyId>` → `exports/<id>.strategy.json` with the exportability checklist.
- `generate_signals.mjs` — writes `outbox/signals.json` (P0: manual demo-test signals only; automatic emission is gated on forward proof + owner approval).
- `exports/` — exported strategy packages. `outbox/` — the live signal file drop.

Nothing here connects to any account. Paper only; promotionAllowed=false.
