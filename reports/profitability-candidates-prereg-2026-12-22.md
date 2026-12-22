# Pre-Registration Addendum: Friction Bugfixes & Gated Paper Structural-Drag Candidates

**Date:** 2026-12-22T18:00:00Z (`20:00 Asia/Jerusalem`), written **BEFORE** code changes.
**Mode:** PAPER ONLY (`forceDryRun: true`). No live trading, no promotions without the 30-closed-trade forward-ledger criteria + BH FDR `q <= 0.05`.
**Extends:** [reports/profitability-preregistration-2026-12-22.md](file:///c:/Users/aviva/alta-capital/reports/profitability-preregistration-2026-12-22.md).

---

## 1. Proven Defects in Natural Order Flow (Empirical Evidence Before Fix)

1. **`[hub] cost-to-risk` fired `0` times on natural live paper orders today** (`0` matches in `data/server.log` / `data/server.log.old`), even though `main_50k` executed `4` natural opens today (`XAU`, `ANTHROPIC` closed at `-$106.25`, `NEAR`, and `QQQ` at `2026-12-22T16:33:30Z` — 39 minutes after the `15:54:29Z` server restart).
2. **Root Cause A (Architectural Bypass):** `COST_TO_RISK_BLOCK_PCT = 25` was wired only in `hubOnDeskOpen` (strategy desks, `0` non-zero signals today), whereas `30 / 31` recent `main_50k` trades (`$55,758` notional) execute via `syncMirrorBooks` → `openOnBook` (`15 bps`/side slip + `10 bps`/side taker fee = `50 bps` round-trip friction, `stopDist = 0`), completely bypassing `hubOnDeskOpen`.
3. **Root Cause B (`notional` vs `units` Bug in `src/cost_to_risk.js:51` + Bare-Symbol Venue Bug):**
   - `estimateLiveCostToRisk` assigned USD `notional` directly to `qty` (`units`) and passed it to `commissionFor({ price, units })` (which multiplies `units * price` again, inflating cost by `price`).
   - `venueForSymbol` in `src/fee_schedule.js` treated OKX bare crypto/swap symbols (`BTC`, `ETH`, `SOL`, `NEAR`, `*-SWAP`) as US equities, and `resolveCostModel` dropped `takerSlippageBps` overrides.

---

## 2. Gated Paper-Only Candidate Hypotheses (No Promotion Without 30 Forward Trades)

### H1 — Paper-Verified Mirror Sleeve Gate & 30-Trade Mirror Pause (`syncMirrorBooks`)
- **Mirror 30-trade pause (extends Rule A to `mirror_*` books):** Any `mirror_<code>` book with `stats.closed >= 30` AND `netAfterFriction < 0` pauses new opens (`book.pausedByRule = 'pre-reg-2026-12-22-H1 mirror>=30 net<0'`), while allowing closes/exits. Catches `mirror_890590855323813400` (`WZC-ZenTrader`: `33` closed, `-$220.70` net, `$65.85` friction).
- **`main_50k` sleeve paper-proof gate (`cfg.main.requirePositivePaperMirror`, default `true`):** A leader cannot open new `main_okx` sleeve positions in `main_50k` if its own paper `mirror_<code>` book has `closed >= 5` AND `netAfterFriction < 0` (blocks `okx_Disti` at `12` closed / `-$110.12` net). Existing open positions still close normally when the leader exits.
- **Promotion gate:** Candidate remains a paper hypothesis until `main_50k` / mirror forward window records `>= 30` closed trades with net-positive after-friction P/L.

### H2 — Universal `openOnBook` & `tickNostroTradingRoom` Cost-to-Risk Enforcement (`<= 25%` of 1R)
- Fix `estimateLiveCostToRisk` (`units = explicitUnits || notional / price || riskAmount / stopDist`, honor `liveSlippageBps` & `liveTakerFee` floors so actual `PaperPortfolio` + `openOnBook` friction is never under-estimated).
- Enforce `COST_TO_RISK_BLOCK_PCT = 25` inside `openOnBook` (covering `desk_*`, `gann_pro_bot`, `main_50k`, and `mirror_*` using explicit `stopDist` or `openOnBook`'s `2%` implied stop `fill * 0.02` when `stopDist` is omitted) AND inside `tickNostroTradingRoom` (`src/nostro.js`), persisting `book.stats.costChecks`, `book.stats.costBlocks`, and `book.stats.lastCostCheck` for auditable DB evidence. Closes/exits are never blocked.

### H3 — Non-Live Desk Open-Position Audit (Read-Only Identification)
- Flag every `dry-run` / `optimizing` / `retired` desk whose isolated `desk_<id>` book or `main_50k` track still holds an open position so orphan drag is transparently separated from active strategy performance without altering historical closed-trade counts.
