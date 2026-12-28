# Platform decision — live-data demo execution for the two gate-passed strategies

Date: 2026-12-28. Directive: Aviv, 2026-12-28 09:27–09:29 IST — put
HM1_Rsi2AltSwing_BNB_1d and BOX_A_QQQ_1h on MetaTrader, or (in his order)
TradingView, or any platform truly connected to real market data, as running
bots on their real instruments, demo only, to prove profitability over ~1
month. Live money only after a month of net-of-fees proof and his explicit
go — not part of this work.

## 1. The "[Trade disabled]" block — root cause (compound) and fix

The EA had never completed a trade; it retried one expired manual test signal
~3,320 times. Diagnosis with the EA's own flag snapshots proved the account
itself was never the problem: ACCOUNT_TRADE_ALLOWED=1, ACCOUNT_TRADE_EXPERT=1,
ACCOUNT_TRADE_MODE=0 (DEMO — not investor mode). Three stacked causes:

1. **Terminal-level Algo Trading was OFF** and resets to OFF on every
   terminal start in this Wine + startup-config setup; MT5 also disables it
   on every account (re)login ("automated trading is disabled because the
   account has been changed"). Orders failed with retcode 10027
   "auto trading disabled by client".
2. **EA-instance permission** (MQL_TRADE_ALLOWED) was 0 for terminals
   launched from the startup config. Fixed by an `[Experts]` section
   (Enabled=1, AllowLiveTrading=1, AllowDllImport=0) in `startup_alta.ini`.
3. **The test signal's symbol itself**: US500 is tradeMode=0 (disabled) on
   MetaQuotes-Demo — the server rejected those orders with "[Trade
   disabled]" (retcode 10017) regardless of the Algo Trading toggle.

Fixes applied:
- `startup_alta.ini` [Experts] section (above).
- EA AltaSignalBridge v1.100: real expiry enforcement (expired signals are
  dead-lettered, never executed, never retried); permanent failures and local
  refusals dead-lettered to `AltaDeadLetters.txt`; transient retcodes retry
  only until expiry; fills feed (`AltaFills.txt`) via OnTradeTransaction.
- `mt5-watchdog` (systemd user timer, every 2 min): confirms the pre-filled
  Login dialog after each terminal start and switches the Algo Trading
  toolbar button ON whenever the account is trade-allowed but the terminal
  flag is 0; every action is logged to `~/mt5-install/watchdog.log`.

Proof (demo account, EURUSD 0.05, magic 770999, explicit SL/TP):
- Probe 001: BUY filled @ 1.06773 (deal 59546290942, 2026-12-28 09:47:48
  server), closed @ 1.06771 (deal 59546305586), P/L −$0.10.
- Cold-restart test: terminal restarted; the watchdog autonomously confirmed
  the login and re-enabled Algo Trading (flags after click:
  TERMINAL_TRADE_ALLOWED=1).
- Probe 003, in the watchdog-maintained state with no manual GUI action:
  BUY filled @ 1.06795 (deal 59546485433, 09:58:40), closed @ 1.06798
  (deal 59546493388), P/L +$0.15. Both round trips are booked in
  `mt-bridge/pipeline-proof-ledger.json`.
- Probe 002 (before the watchdog existed) failed once with 10027 and was
  dead-lettered exactly once — the retry storm cannot recur.

## 2. Instrument inventory — MetaQuotes-Demo (13,039 symbols, EA dump 2026-12-28)

- FX majors/minors and metals (EURUSD, GBPUSD, USDJPY, XAUUSD…): tradeMode=4
  (full access).
- US individual stocks (e.g. AMD): tradeMode=4.
- US index CFDs US500, USTEC, US30, US2000: **tradeMode=0 (disabled)**.
- ETFs QQQ, SPY, DIA: **tradeMode=0 (disabled)**; a few others (IWM, QQQM)
  are tradeMode=4 — the disabling is per-symbol, server-side.
- Crypto CFDs: **none at all**. BTCUSD, ETHUSD, BNBUSD, SOLUSD, XRPUSD are
  absent. Symbols named BTC/ETH/BETH/FBTC are US-listed securities/ETFs,
  not crypto. **No BNB instrument of any kind exists** (only the stocks
  ABNB and HBNB match the substring).

## 3. Per-strategy platform decision (Aviv's order: MT5 → TradingView → other)

### HM1_Rsi2AltSwing_BNB_1d (BNB, daily)
- MT5: **impossible** — BNB does not exist on MetaQuotes-Demo.
- TradingView: BNBUSD charts exist (Binance feed), but TradingView paper
  trading has no public execution API; automation would need paid-plan
  webhooks into a separate execution backend, which does not exist.
- Other live-data platform: **Binance Spot Testnet** — BNBUSDT quoted from
  the real market, fake funds, API-native. Creating the testnet account is
  an account opening in Aviv's name and is outside this mission's limits,
  so it is **pending Aviv's approval**.
- Until then: the strategy keeps proving on Alta's own paper engine (real
  Binance data, forward ledger, currently 0/30), and `signal_mirror.mjs`
  already translates every ledger position change into schema-valid bridge
  signals (journaled; held by the emitter per `venue-config.json`). The day
  the venue is approved, flipping one config value routes real signals to
  execution with no further wiring. If the testnet adapter reuses this
  bridge contract, note the mirror state file must be reset once at flip
  time so a then-open position emits a fresh OPEN.

### BOX_A_QQQ_1h (QQQ, hourly)
- MT5: **blocked** — QQQ is listed but tradeMode=0; the server rejects its
  orders ("[Trade disabled]"). No setting on our side changes a server-side
  symbol property. QQQM was considered and **rejected**: same index, but a
  different fund, ticker and price series — a different instrument is a
  different proof.
- TradingView: same limitation as HM1 — no automatable paper execution.
- Other live-data platform: **Alpaca paper trading** — QQQ on real US
  market data, API-native, fake funds. Opening the paper account needs
  **Aviv's approval** (outside this mission's limits).
- Until then: proof continues on Alta's paper engine (real Yahoo QQQ data,
  forward ledger, currently 0/30). Because the BOX runner books completed
  sessions after the fact, the mirror journals its closed trades as
  WOULD_EXECUTE_CLOSED evidence; a real-time BOX emitter will be built
  against the approved venue's feed rather than duplicated against delayed
  data (a second, divergent rule implementation would corrupt the proof).

## 4. The TP conflict — resolved without inventing a TP

HM1's method has no take-profit price (TP_ABSENT_BY_METHOD; its exits are
close > EMA(5) or 10 bars, plus the 2.0×ATR(14) stop). The bridge contract
now carries this explicitly:

- Signal field `exitMode`: `TP_PRICE` (default; numeric takeProfit required)
  or `METHOD_EXIT` (takeProfit MUST be null; the position is closed by an
  explicit CLOSE_ALL signal when the method exit fires).
- The stop-loss stays mandatory for every OPEN in both modes — the EA
  refuses any open without a numeric SL, and refuses a METHOD_EXIT open that
  carries a TP.
- Enforced in three places: `signal.schema.json` (conditional rules),
  `generate_signals.mjs` (emitter validation), and the EA (v1.100 sends
  tp=0 for METHOD_EXIT orders; comment `Alta <signalId>` preserved).

## 5. Accounting

`collect_fills.mjs` (systemd timer, 5 min) groups the EA's fills by position
and books each fully-closed demo position into the strategy forward ledger's
`demoExecution` section: executed open/close prices, volume, server-reported
profit, commission, swap, and net P/L after friction (the spread is inside
the executed prices). The demo proof counters (n/30) advance only from these
executed fills; paper-engine trades never enter the demo track, and demo
fills never enter the paper track. Pipeline test fills (magic 770999) are
booked separately to `mt-bridge/pipeline-proof-ledger.json`.

Magic assignments (owned by `mt-bridge/venue-config.json`): E1_SPY_RSI2_1d
770001 and BOX_A_QQQ_1h 770048 predate the 2026-12-27 strategy-registry
rebuild and keep their legacy values; HM1_Rsi2AltSwing_BNB_1d is 770118 per
the current registry index; PIPELINE_PROOF tests use 770999.

## 6. What is still needed from Aviv

1. Approve creating a **Binance Spot Testnet** account (HM1) — fake funds,
   no deposit, API keys stay in the ASUS vault.
2. Approve opening an **Alpaca paper** account (BOX) — fake funds, no
   deposit.
With both approvals, both strategies execute on their real instruments with
live data within this same bridge/ledger/reporting setup, and the ~1-month
demo proof clock starts from the first executed fills.

## 7. Addendum — multi-asset expansion (2026-12-28, Aviv directive 12:56 IST)

Aviv directed that strategies be developed across all asset classes (not
crypto only) and that every already-gate-passed non-crypto bot be promoted
onto the real-data demo platforms. Full record:
`reports/multi-asset-expansion-2026-12-28.md`. What changed:

- **A2_AUDUSD_BOLL_1d → MT5 demo, LIVE.** Gate PASS (66 trades, net
  +$1,517.07, p=0.002, q=0.009). AUDUSD is tradeMode=4 on the existing
  MetaQuotes-Demo account, so no new account was needed. venue-config:
  venue "mt5", magic 770014. The signal mirror (below) feeds it; fills
  book into its ledger's demoExecution section via collect_fills.
- **E1_SPY_RSI2_1d (770001), E1_QQQ_RSI2_1d (770002), R3_MR_SPY_1d
  (770025) → Alpaca paper, READY-PENDING-ACCOUNT.** All gate PASS
  (317 / 259 / 381 trades; nets +$7,395.90 / +$5,867.16 / +$9,068.48).
  SPY/QQQ are tradeMode=0 on MetaQuotes-Demo, so Alpaca is their venue,
  same reasoning as BOX in §3. Config entries are in place with
  venue "pending" + targetVenue "alpaca-paper"; venue_activate.mjs now
  covers all four Alpaca strategies and flips them together when the
  paper account's API keys validate (the sign-up Aviv approved is still
  awaiting his completion click — the vault file holds no API key pair
  yet). §6 item 2 is therefore half-resolved: approved, not yet opened.
  (§6 item 1 resolved earlier today: Binance Testnet is live for HM1.)
- **Generic asset-TA mirror.** signal_mirror.mjs now translates ANY
  venue-config strategy declaring `mirror: "asset-ta"` from its forward
  ledger's live openPosition: OPEN_LONG/OPEN_SHORT carrying the ledger's
  own numeric SL and TP (exitMode=TP_PRICE), CLOSE_ALL on ledger exit,
  OPEN refused if SL or TP is missing. Transitions verified in a sandbox
  (long, short, close, idempotency) before going live. While a venue is
  "pending", its signals are generated and held — never delivered.
- **R3_MR_SPY_1d short-side limitation, on record.** Its frozen spec
  trades both sides; the Alpaca executor executes long entries and
  CLOSE_ALL only. OPEN_SHORT signals are journaled as SKIP by the
  executor (a guard added in this work — previously they would have been
  re-scanned indefinitely) and the short side keeps proving on the paper
  engine until executor short support is built.
- **New candidate queue.** Eleven pre-registered specs across FX majors,
  metals, US indices, US large-cap stocks and energy are queued in
  `reports/multi-asset-candidates-2026-12-28/` (queue.json manifest),
  under the unchanged gates. US indices and energy had zero strategies
  before this batch. Nothing was re-tuned; no gate, threshold or prior
  verdict changed.
