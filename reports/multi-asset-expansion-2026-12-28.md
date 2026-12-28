# Multi-asset expansion — inventory, demo promotions, new candidate queue

Date: 2026-12-28. Directive: Aviv, 2026-12-28 12:56 IST — develop
strategies not only on crypto but across all asset classes, each class with
its own strategy families; promote any bot that has already proven
profitability on other assets onto the real-data demo platforms (MetaTrader /
Binance Testnet / Alpaca paper). No crypto-only focus.

Gates unchanged. Nothing here is live trading: every execution track named
below is a fake-money demo venue, `promotionAllowed=false` everywhere, and
each strategy's demo-track proof counter (n/30) advances only from executed
demo fills booked by `mt-bridge/collect_fills.mjs`.

Sources: `data/research/strategy-registry.json` (123 entities, read
2026-12-28), the forward ledgers under `data/forward-ledgers/` and
`data/research/a2-forward-ledgers/`, and `mt-bridge/venue-config.json`.

## 1. Per-asset-class inventory (registry, exact)

### Crypto — 36 entries, 1 gate PASS
- BTCUSDT (18): IC1–IC5 pairs, HS1–HS3 pairs, BOX_A/B, ZIV — all FAIL.
  HS4_DonchianIgnition15m_BTC_15m: candidate, backtest not run (awaiting
  15m data). cycle_49_type_btcusdt_4h and gann_time_cycle_voltarget_5x1d:
  forward ledgers open, no gate verdict (bt not_run). Nostro sim bots
  nostro_btc_st_4h, nostro_gann_pro_btc4h: forward-active, gate n/a.
- ETHUSDT (13): IC1–IC5, HS1–HS3, HM2, ZIV — all FAIL. HS4 ETH: candidate,
  not run. Nostro sim: nostro_iron_vol_eth4h, nostro_eth_st_4h (active).
- BNBUSDT (1): **HM1_Rsi2AltSwing_BNB_1d — PASS** (77 trades, net
  +$10,434.11, hit 0.727, p=0.002, q=0.004, Gann/swing gate). Forward ledger
  open; **demo track: Binance Spot Testnet, ACTIVE since 2026-12-28**.
- SOLUSDT (2): HM1_Rsi2AltSwing_SOL_1d FAIL; nostro_gann_pro_sol1d active.
- Pooled BTC+ETH weekly (2): HL1/HL2 — OBSERVATION (pooled n<30), analysis
  only.

### US index ETFs (SPY / QQQ) — 29 entries, 4 gate PASS
- **E1_SPY_RSI2_1d — PASS** (317 trades, net +$7,395.90, p=0.002, q=0.009).
- **E1_QQQ_RSI2_1d — PASS** (259 trades, net +$5,867.16, p=0.002, q=0.009).
- **R3_MR_SPY_1d — PASS** (381 trades, net +$9,068.48, p=0.002, q=0.002).
- **BOX_A_QQQ_1h — PASS** (682 trades, net +$2,442.33, p=0.002, q=0.003).
- R3_MR_QQQ_1d: backtest FAIL but its forward paper ledger is open
  (opened under the asset-TA programme); it is NOT a pass and was NOT
  promoted.
- Everything else on SPY/QQQ FAIL: E2, E3, R2_EMA/MACD, RUMERS, ZIV 1d,
  U1–U3 60m, ZIV_WK_RETEST, BOX_A_SPY, BOX_B (both symbols).
- nostro_spy_ema_1d: Nostro sim, forward-active, gate n/a.
- R4_SPY_RSI2_DEEP_1d / R4_QQQ_RSI2_DEEP_1d: pre-registered drafts, not run.

### US single stocks (NVDA / AAPL / MSFT / PLTR) — 17 entries, 0 gate PASS
- NVDA (12): E1/E2/E3 RSI2-Donchian-ORB, R2 EMA/MACD, R3_MR, RUMERS, ZIV,
  U1–U3, ZIV_WK — all FAIL. nostro_nvda_macd_1d: Nostro sim active.
- AAPL (2): ZIV 1d + ZIV_WK — FAIL. MSFT (2): ZIV 1d + ZIV_WK — FAIL.
- PLTR (1): pltr_144_gann — FAIL, analysis-only.

### FX — 7 entries, 1 gate PASS (only 2 pairs ever tested)
- **A2_AUDUSD_BOLL_1d — PASS** (66 trades, net +$1,517.07, expectancy
  +$22.99, p=0.002, q=0.009). Forward ledger open.
- AUDUSD: A1_RSI14 FAIL, A3_DONCHIAN FAIL. USDJPY: J1/J2/J3 all FAIL.
- R4_AUDUSD_BOLL_ADX_1d: pre-registered draft, not run.
- EURUSD, GBPUSD and every other pair: **never tested — no strategies**.

### Metals — 4 entries, 0 gate PASS
- XAUUSD: G1_DONCHIAN, G2_EMA, G3_MACD (all 1d) — all FAIL.
- GLD: nostro_gann_pro_gld1d — Nostro sim active, no gate verdict.
- Silver (XAGUSD): **never tested — no strategies**.

### US indices as instruments (US500 / USTEC / US30 CFDs) — 0 entries
No strategy targets an index CFD directly; SPY/QQQ ETFs are the only
index exposure. (MetaQuotes-Demo disables these CFDs anyway — tradeMode=0;
the broker MT5 demo being opened under a separate 2026-12-28 task is the
intended execution venue once it exists.)

### Energy (WTI / Brent / natural gas) — 0 entries
**Never tested — no strategies exist.**

### Multi-asset / other — 27 entries
- desk_* (20): paper-desk bots, forward-active, gate n/a (not gate-passed
  backtests — they are not promotion candidates under this directive).
- buffett_quality_value / buffett_durable_moat: long-horizon paper books.
- invo_mirror: backtest FAIL, forward-active under Aviv's explicit override.
- basket_exit_overlay: candidate (overlay, not a standalone strategy).
- gannalyst_course_rules: candidate, blocked by gate (spec not yet frozen).
- gann_proof_rule_families FAIL; gann_calculation_methods analysis-only.
- The five 2026-12-28 NotebookLM candidates (reports/
  notebooklm-candidates-2026-12-28/) are pre-registered drafts, not yet
  registry entries.

## 2. Promotions executed in this work (gate-passed, non-crypto)

The complete gate-PASS set in the registry is exactly six strategies:
HM1 BNB (crypto — already on Binance Testnet), BOX_A_QQQ_1h (already
configured, pending Alpaca), and the four below. All four are now wired
into `mt-bridge/venue-config.json`; the asset-TA signal mirror
(`mt-bridge/signal_mirror.mjs`) now generically translates any configured
asset-TA ledger's live `openPosition` into bridge signals (OPEN_LONG /
OPEN_SHORT with the ledger's own numeric SL and TP, CLOSE_ALL on ledger
exit; an OPEN is refused if SL or TP is missing). Mirror transitions were
verified end-to-end in a sandbox (long open, short open, close, idempotent
re-run) before this went live.

| Strategy | Venue | State after this work |
|---|---|---|
| A2_AUDUSD_BOLL_1d (magic 770014) | **MT5 demo (MetaQuotes-Demo)** — AUDUSD tradeMode=4 | **LIVE.** venue="mt5"; the mirror + generate_signals chain (user timers, 15 min / 5 min) delivers its signals to the AltaSignalBridge EA. No new account needed. demoExecution section initialized in its ledger (venue "mt5-demo"). |
| E1_SPY_RSI2_1d (magic 770001) | Alpaca paper (real SPY) | **Ready — pending account.** venue="pending", targetVenue="alpaca-paper". SPY is tradeMode=0 on the MT5 demo. Mirror already generates its signals (held, never delivered). Flips automatically via venue_activate.mjs when the Alpaca API keys land in ~/.secrets (sign-up still awaiting Aviv's completion click; the vault file currently holds only the account email/password, no API key pair). |
| E1_QQQ_RSI2_1d (magic 770002) | Alpaca paper (real QQQ) | **Ready — pending account.** Same state as E1_SPY. |
| R3_MR_SPY_1d (magic 770025) | Alpaca paper (real SPY) | **Ready — pending account, with one stated limitation:** the frozen spec trades both sides; the Alpaca executor executes long entries + CLOSE_ALL only. OPEN_SHORT signals are now journaled as SKIP by the executor (previously they would have been re-scanned forever) and the short side keeps proving on the paper engine until executor short support is built. |

Also done: `mt-bridge/venue_activate.mjs` now covers all four Alpaca
strategies (BOX + the three above) so one activation run flips them
together; `mt-bridge/venue_executor.mjs` gained the unsupported-action
SKIP guard described above; MT5-prep spec exports were generated for
A2_AUDUSD_BOLL_1d, E1_QQQ_RSI2_1d and R3_MR_SPY_1d
(`mt-bridge/exports/`). A manual run of the whole chain after the change
was clean: mirror 0 events (no open positions anywhere — correct),
generate_signals 0 emitted / 0 held / 0 rejected, executor no-ops,
collect_fills initialized the four ledgers' demoExecution sections,
venue_activate correctly reports all Alpaca entries "secret file missing
or incomplete" and leaves them pending.

US indices: no gate-passed strategy exists, so there was nothing to
promote; the new index candidates (§3) are the path, and their execution
target is the broker MT5 demo once the separate account task lands.

## 3. New candidate families — pre-registered and queued

Eleven new specs, all `paperOnly=true`, `promotionAllowed=false`, frozen
BEFORE any backtest, in `reports/multi-asset-candidates-2026-12-28/`
(one `<ID>-preregistration.md` per spec + `queue.json` manifest). Every
spec is a new technique×instrument combination — no failed strategy was
re-tuned. All eleven form ONE backtest family for Benjamini–Hochberg
(q ≤ 0.05 across the batch); each must pass the unchanged short-term gate
(n ≥ 30, net > 0 after friction, positive expectancy, placebo p ≤ 0.05,
BH q ≤ 0.05; hit rate is not a criterion). On PASS only, a forward paper
ledger opens; on FAIL the spec closes without in-place tuning.

- FX majors: FX1_EURUSD_DONCHIAN_1d (trend, both sides),
  FX2_EURUSD_RSI2_1d (E1 technique, long), FX3_GBPUSD_BOLL_1d
  (A2 technique, long).
- Metals: MT1_XAGUSD_DONCHIAN_1d (silver trend, both sides),
  MT2_XAUUSD_RSI2_1d (E1 technique on gold, long).
- US indices: IX1_US500_RSI2_1d (E1 technique on the S&P 500 series,
  long), IX2_USTEC_DONCHIAN_1d (Nasdaq-100 trend, both sides). Execution
  target when proven: broker MT5 demo CFDs; the specs state the
  signal-series vs CFD basis caveat.
- US large-cap stocks: EQ1_AAPL_RSI2_1d (E1 technique, long),
  EQ2_MSFT_DONCHIAN_1d (trend, both sides).
- Energy: EN1_WTI_DONCHIAN_1d (both sides, wide ATR stops),
  EN2_NATGAS_BOLL_1d (A2 technique, wide stops, long).

## 4. What still waits on Aviv / other tasks

- Alpaca paper sign-up completion (his click) → API keys into
  ~/.secrets/alta-alpaca-paper.env → one venue_activate run flips BOX +
  E1_SPY + E1_QQQ + R3_MR_SPY live on the demo track.
- Broker MT5 demo account (separate task, approved 2026-12-28) → index
  CFD execution route for the IX family if/when it passes its gates.
- The eleven queued specs run when the next research backtest batch is
  scheduled through the normal pipeline; nothing about their queueing
  changes any running service, gate or verdict.
