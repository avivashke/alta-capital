# MT5 demo-test track — candidates and pipeline (prepared 2026-12-27)

Owner directive (2026-12-27 11:14 IST): MT5 **demo** testing is a standing, approved part of the
Alta project — bots that passed the backtest gate are to be tested on demo against live market
data to see if they profit there. Free only, demo only, never live money. Gate-failed strategies
stay blocked (same discipline as `data/research/strategy-registry.json`).

## Infrastructure state (done)

- MT5 terminal build 6416 runs on the ASUS under Wine 12 (see
  `reports/mt5-on-asus-2026-12-27.md`). systemd user services `xvfb-mt5` (display :100) and
  `mt5-terminal` (linger on, auto-restart). No Windows VM needed.
- `AltaSignalBridge.ex5` compiled in MetaEditor: **0 errors, 0 warnings**. The EA is attached to
  EURUSD,H1 via the startup config (`C:\startup_alta.ini`) and logs
  `AltaBridge: started (demo). Polling AltaSignals.json` — standby, no signal file exists,
  **no signals have been emitted**.
- Signal drop folder (Common Files): `Terminal/Common/Files/AltaSignals.json` inside the Wine
  prefix. `generate_signals.mjs` remains the only sanctioned writer, still manual/gated.

## The one blocker before any demo execution

The built-in MetaQuotes demo account form requires personal details — first name, second name,
date of birth, email, mobile phone, plus account type / deposit (100,000 USD virtual) /
leverage (1:100) and a terms checkbox. **This step is Aviv's to fill** (his details, his click).
There is no no-personal-data demo path in the terminal. Until the demo account exists the
terminal has no live prices, so no end-to-end execution test can run.

After Aviv opens the demo account, the remaining pipeline per strategy is:
1. Verify the broker symbol on the demo terminal (e.g. E1: US500 vs SPX500 vs SPY).
2. Enable the Algo Trading toggle in the terminal.
3. Emit ONE hand-checked test signal for the worked example (E1) and watch the full round trip
   (signal file -> EA log -> demo position with SL/TP -> close) — plumbing proof, not profit proof.
4. Only then: per-strategy demo runs for candidates whose forward proof completes (30/30),
   each still requiring the per-strategy owner approval recorded in its export checklist.

## Candidates (backtest-gate passers, in Alta forward proof)

| Strategy | Family | Forward state | MT5 export | Demo blockers |
|---|---|---|---|---|
| E1_SPY_RSI2_1d | asset_ta | open, 0/30 | `exports/E1_SPY_RSI2_1d.strategy.json` (magic 770001) | demo symbol verify; forward 0/30; owner approval for demo execution |
| E1_QQQ_RSI2_1d | asset_ta | open, 0/30 | not yet generated | export; symbol verify; forward proof |
| A2_AUDUSD_BOLL_1d | asset_ta | open, 0/30 | not yet generated | export; symbol verify; forward proof |
| R3_MR_SPY_1d | asset_ta | open, 0/30 | not yet generated | export; symbol verify; forward proof |
| R3_MR_QQQ_1d | asset_ta | open, 0/30 | not yet generated | export; symbol verify; forward proof |
| BOX_A_QQQ_1h | rumers_box | open, 0/30 | `exports/BOX_A_QQQ_1h.strategy.json` | no machine-readable rule spec yet; symbol verify; forward proof |
| cycle_49_type_btcusdt_4h | gann | open, 1/30 (+$310.23) | not yet generated | export; symbol verify; forward proof |
| gann_time_cycle_voltarget_5x1d | gann | open | not yet generated | export; symbol verify; forward proof |
| nostro_iron_vol_eth4h, nostro_btc_st_4h, nostro_eth_st_4h, nostro_nvda_macd_1d, nostro_spy_ema_1d, nostro_gann_pro_btc4h, nostro_gann_pro_gld1d, nostro_gann_pro_sol1d | nostro | active (challenge sims running in Alta) | per-bot EA codegen route exists (`src/nostro_connect.js`) | these run their proof inside Alta's prop-firm challenge simulation first; MT5 demo is a later mirror, per-strategy approval |

Everything else in the registry (desk-engine strategies, Invo mirror, Buffett paper books) stays
on Alta's internal forward proof; an MT5 export is created per strategy only when it is promoted
to this track. Gate-failed strategies (47) are not candidates and get no export and no demo slot.
