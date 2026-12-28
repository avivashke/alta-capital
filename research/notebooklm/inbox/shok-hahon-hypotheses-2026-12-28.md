# NotebookLM "שוק ההון" (Shok Hahon) — Candidate Hypotheses — 2026-12-28

- **Target notebook (existing only; no new notebook created):** https://notebook.google.com/notebook/12d10038-a14a-41a6-83d9-668e373a9599
- **Captured:** 2026-12-28T07:36:00Z
- **Mode:** Paper only (`paperOnly=true`, `promotionAllowed=false`, `queueAllowed=false`). No live trading, no gate changes, no new notebook created, no Google credentials entered.

## NotebookLM access status (blocker log)

- **Outcome:** Unable to read live answers from the NotebookLM notebook in this turn.
- **Exact blocker:** Navigating to `https://notebook.google.com/notebook/12d10038-a14a-41a6-83d9-668e373a9599` in the automated browser session immediately redirected to Google's sign-in page (`https://accounts.google.com`). The automated browser session does not inherit the host Chrome signed-in profile, and automated agent navigation to `accounts.google.com` is blocked so the owner must sign in directly in the browser pane.
- **Actions NOT taken:** Did not create a new notebook, did not attempt login or credential entry, did not inspect host Chrome cookies or profiles.
- **Fallback applied (per run instructions):** Continued to Step 3 using the existing 48-source notebook inventory (`research/notebooklm/inbox/shok-hahon-notebook-inventory-2026-12-27.md`), the staged Gann/Jenkins doctrine pack (`research/notebooklm/outbox/gann-full-doctrine-source-pack-2026-12-27/square-of-9-formulas.md` and `reports/gann-calculation-inventory-2026-12-27.md`), the integrated calculation engines (`src/gann.js`, `src/gann_square9.js`, `src/jenkins.js`), and the outbox research summaries (`research/notebooklm/outbox/candidate-hypotheses-2026-12-27.md`, `research/notebooklm/outbox/indicator-combos-candidate-hypotheses-2026-12-27.md`, `research/notebooklm/outbox/2026-12-27-live-forex-trading-btcusd-stacked-entries-iuonCMJX6y0.md`).
- **Pending live-notebook follow-up:** Once Aviv signs in to Google in the browser pane, re-run the staged prompt in `research/notebooklm/outbox/2026-12-27-inventory-request-shok-hahon.md` against the existing notebook URL above to capture verbatim page/timestamp citations from `704383405-Day-Trading-For-50-Years-Michael-S-Jenkins.pdf`, `wdgannbook_copy.pdf`, `Cosmic Secrets_Russall Smith.pdf`, `gann indicator script sq9.txt`, `תבניות צ'רטיסיטיות.pdf`, and the 27 existing Gemini chats.

---

## Grounded Gann / Jenkins & Outbox Candidate Hypotheses (Non-Duplicate)

All rules below are derived strictly from formulas and research material already staged in the repo (tied to the 48-source "שוק ההון" inventory and outbox). Every item is a **CANDIDATE ONLY** — not proof. Performance claims from any original YouTube/book source are unverified marketing until proven by Alta's isolated backtest + placebo + BH FDR gates and a subsequent 30-trade forward paper ledger.

### 1. MSJ_GannSQ9 Price-Time Square-Out Reversal (Michael S. Jenkins)
- **Inventory & repo sources:** `704383405-Day-Trading-For-50-Years-Michael-S-Jenkins.pdf`, `Michael S Jenkins Explains Gann's Time and Price Squared`, `gann indicator script sq9.txt` (in notebook inventory); `square-of-9-formulas.md` (`computeMsjSq9Analysis`), `reports/gann-calculation-inventory-2026-12-27.md`.
- **Formula basis:** `normVal = P0 / scale`, `sqrtVal = sqrt(normVal)`, cardinal Sq9 price targets `(sqrtVal ± deg/180)^2 * scale` (`deg ∈ {90, 180, 270, 360}`), and Jenkins trading-bar time square-outs `round(sqrtVal * 0.71 * m)` for `m ∈ {0.5, 1.0, 2.0}` (±2 bars tolerance).
- **Non-duplicate check:** Prior `gann_proof_rule_families` tested calendar-day cycles alone and single-pivot Sq9 price fades alone (0/391 passed); it never tested dual-axis `√P` time square-out combined with cardinal Sq9 price confluence and reversal confirmation.
- **Unverified source claim:** None quoted (live PDF pages not yet queried).

HYPOTHESIS: MSJ-SQ9-TIME-PRICE-SQUARE | Gate: gann_swing | Source: Jenkins MSJ_GannSQ9 (inventory + square-of-9-formulas.md) | Asset/TF: US equities (SPY, QQQ, AAPL), Gold (GLD), Crypto (BTCUSDT, ETHUSDT), 1d | Entry: Next-bar open after causal pivot P0 produces simultaneous trading-bar time square-out round(sqrt(P0/S)*0.71*{0.5,1,2}) +/-2 bars AND touch within 0.25*ATR14 of cardinal Sq9 level (sqrt(P0/S)+/-{90,180,270,360}/180)^2*S with directional reversal close back across the level | Exit: First of SL, TP, or 15-bar time stop | Stop: Reversal bar extreme +/- 0.5*ATR14 (capped at 2.0*ATR14) | Target: Next cardinal Sq9 90-deg step capped at 2.5R (min 1.5R required)

### 2. Jenkins Wave A-B-C 45° Diagonal & Harmonic Time-Price Intersection
- **Inventory & repo sources:** `Michael S Jenkins Explains Gann's Time and Price Squared`, `Michael S Jenkins The Science of Numbers Forecasting the Stock Market`, `Gann Intraday Trading by Michael S Jenkins` (in notebook inventory); `square-of-9-formulas.md` and `src/jenkins.js` (`calculateJenkinsAnalysis`).
- **Formula basis:** Causal 3-point wave `(A, B, C)` with retracement `C ∈ [38.2%, 78.6%]` of `R_AB = |P_B - P_A|`, 45° base slope `s = R_AB / (t_B - t_A)`, counter-diagonal `D_B(t)` from `B`, and vertical time-price intersection `t_int` where `D_B(t)` meets the 50% harmonic level `H_50 = P_C ± 0.5 * R_AB`.
- **Non-duplicate check:** Not in `strategy-registry.json`, never tested in `gann_proof_rule_families`, not in any forward ledger.
- **Unverified source claim:** None quoted (live video transcripts pending NotebookLM access).

HYPOTHESIS: JENKINS-ABC-45DEG-INTERSECTION | Gate: gann_swing | Source: Jenkins Wave A-B-C 45-deg intersection (inventory + src/jenkins.js) | Asset/TF: US equities (SPY, QQQ), Gold (GLD, GC=F), Crypto (BTCUSDT, ETHUSDT), 1d | Entry: Next-bar open when causal wave A-B-C (38.2%-78.6% pullback) closes across the B-origin 45-deg counter-diagonal D_B(t) in the A->B trend direction within +/-2 bars of the D_B x H_50 time-price intersection while holding beyond Point C | Exit: First of SL, TP, or H_1618 intersection bar / 20-bar cap | Stop: Point C +/- 0.5*ATR14 (valid only when distance is 0.5-2.5*ATR14) | Target: 100% wave equality H_100 = P_C +/- |P_B - P_A| capped at 3.0R (min 1.2R required)

### 3. W.D. Gann Two-Point Square-of-9 + Range-Eighths Confluence Swing
- **Inventory & repo sources:** `wdgannbook_copy.pdf`, `gann indicator script sq9.txt`, `Cosmic Secrets_Russall Smith.pdf` (in notebook inventory); `square-of-9-formulas.md` (`square9FromTwoPoints`, `rangeEighths`), `src/gann_square9.js`.
- **Formula basis:** Merge downward Sq9 vibrations from causal swing high `H` and upward Sq9 vibrations from causal swing low `L` with `rangeEighths(H, L)` strong levels (`3/8`, `4/8=50%`, `5/8`, `1/3`, `2/3`). Trade only when a Sq9 level and a strong Range Eighth cluster within `0.30 * ATR(14)` inside an EMA(200)-aligned trend.
- **Non-duplicate check:** Unlike `gann_proof_rule_families` (which faded unconfirmed single-anchor Sq9 levels regardless of range geometry or trend), this requires two-point Sq9 + range-eighths structural clustering and reversal confirmation.
- **Unverified source claim:** None quoted (live PDF pages pending NotebookLM access).

HYPOTHESIS: GANN-TWOPOINT-SQ9-EIGHTHS | Gate: gann_swing | Source: W.D. Gann Two-Point Sq9 + Range Eighths (inventory + src/gann_square9.js) | Asset/TF: US equities (SPY, QQQ, AAPL, MSFT), Gold (GLD), Crypto (BTCUSDT, ETHUSDT), 1d | Entry: Next-bar open after price tests a Two-Point Sq9 + Range-Eighth cluster (within 0.30*ATR14) in the direction of EMA200 and last major swing, and closes back across the cluster with a rejection candle | Exit: First of SL, TP, or 15-bar time stop | Stop: Cluster/rejection-bar extreme +/- 0.75*ATR14 | Target: Next major Range Eighth (6/8 or 7/8 long; 2/8 or 1/8 short), clamped to [1.5R, 3.0R]

### 4. Daily Bollinger Lower-Band Re-Entry + RSI(14) Turn-Up with Upper-Band Target (IC3 Follow-Up)
- **Inventory & repo sources:** `research/notebooklm/outbox/indicator-combos-candidate-hypotheses-2026-12-27.md` (IC3 open research thread).
- **Empirical motivation:** In Indicator-Combos Batch 1, IC3 on 4h BTC/ETH was the sole setup with a statistically significant timing edge (`placebo p = 0.002`, `BH q = 0.010` on both BTC and ETH), yet lost money after friction due to tight 4h mid-band exits. The outbox explicitly flagged a separate pre-registration on 1d bars with a wider target (upper band) as the next honest test.
- **Non-duplicate check:** Distinct from failed 4h mid-band `IC3_BollingerRsiConfirm_{BTC,ETH}_4h`, distinct from failed plain lower-band touch `HM2_BollingerSnapback_{BTC,ETH}_1d` (no re-entry, no RSI turn-up, mid-band exit, swing gate), and distinct from FX `A2_AUDUSD_BOLL_1d`.

HYPOTHESIS: IC3-1D-BOLL-RSI-WIDER-TP | Gate: short_term | Source: Outbox indicator-combos-candidate-hypotheses-2026-12-27.md (IC3 open thread) | Asset/TF: Crypto (BTCUSDT, ETHUSDT, BNBUSDT, SOLUSDT, LINKUSDT), 1d | Entry: Long at next-bar open when bar i-1 closes below BB_lower(20,2), bar i closes back above BB_lower(20,2), RSI(14)(i) > RSI(14)(i-1), and RSI(14)(i-1) < 40 | Exit: First of SL, TP, or 15-bar time stop | Stop: min(low(i), low(i-1)) - 0.5*ATR14 clamped to [1.0, 2.5]*ATR14 below entry | Target: min(BB_upper(20,2)(i), entry + 3.0*ATR14), skipped if distance < 1.0R

### 5. Stacked 3-Tranche Take-Profit Ladder + Breakeven-After-TP1 + Post-BE Cooldown Overlay
- **Inventory & repo sources:** `research/notebooklm/outbox/candidate-hypotheses-2026-12-27.md` (H4 & H5), `research/notebooklm/outbox/2026-12-27-live-forex-trading-btcusd-stacked-entries-iuonCMJX6y0.md`, `research/notebooklm/outbox/channels-inventory-2026-12-27.md` (Live Forex Trading).
- **Non-duplicate check:** Distinct from `basket_exit_overlay` (which tested portfolio-level cross-symbol dollar stops/targets/drawdowns B1/B2/B3). Tests per-trade staggered TP exits (`1R / 2R / 3.5R`), breakeven stop move after TP1, and 5-bar same-direction cooldown after BE stop-out on unchanged baseline entry signals.
- **Unverified source claim:** Public video description claims consistent profitability (unverified marketing; no live transcript available; entry signal undisclosed so ONLY the position-management overlay is tested).

HYPOTHESIS: STACKED-LADDER-BE-COOLDOWN | Gate: short_term | Source: Outbox H4+H5 / Live Forex Trading (iuonCMJX6y0) | Asset/TF: Multi-asset overlay on frozen baseline signals (SPY, QQQ, AUDUSD=X, BNBUSDT), 1d | Entry: Split $10,000 notional into 3 equal tranches at unchanged baseline entry open with shared initial SL distance R | Exit: Staggered TPs (1R, 2R, 3.5R), move remaining SL to entry+friction after TP1 hit, 5-bar same-direction cooldown after any BE stop-out, plus 10-bar max-hold time stop | Stop: Shared baseline structural SL initially, moved to breakeven+friction on remaining tranches after TP1 | Target: Tranche 1 at 1.0R, Tranche 2 at 2.0R, Tranche 3 capped runner at 3.5R

### 6. Gann Hexagon 60° Vibration Pullback (Secondary / Deferred Candidate)
- **Inventory & repo sources:** `wdgannbook_copy.pdf` (inventory), `square-of-9-formulas.md` (`buildHexagonVibrationTable`: 60° steps `angle/180` in `√P` space).
- **Non-duplicate check:** Hexagon 60°/120°/240° levels were never evaluated in `gann_proof_rule_families` (which tested 45°/90°/180°/360° Sq9 only). Deferred behind Candidate 3 in today's pre-registration batch to avoid testing two correlated `√P`-grid variants simultaneously.

HYPOTHESIS: GANN-HEXAGON-60-SWING | Gate: gann_swing | Source: W.D. Gann Hexagon Chart (inventory + square-of-9-formulas.md buildHexagonVibrationTable) | Asset/TF: US equities (SPY, QQQ), Gold (GLD), Crypto (BTCUSDT, ETHUSDT), 1d | Entry: Next-bar open after confirmed swing pivot P0 retraces into a 60-deg or 120-deg Hexagon level (sqrt(P0) +/- deg/180)^2 aligned with EMA200 and prints a rejection close | Exit: First of SL, TP, or 15-bar time stop | Stop: Rejection extreme +/- 0.75*ATR14 | Target: Next 60-deg Hexagon harmonic (180-deg or 240-deg) clamped to [1.5R, 3.0R]

---

## Excluded / Already-Tested / Deferred Outbox Material (NOT emitted as `HYPOTHESIS:` lines)

- **Ziv Hakshorian cyclic pullback (1d & 1w):** Already tested and FAILED (`ZIV_*_1d` 0/7, `ZIV_WK_RETEST_*` 0/6). Excluded.
- **The Rumers Sneaky Pivot (60m as tested):** Already tested and FAILED (`RUMERS_{SPY,QQQ,NVDA}_1h` 0/3). The sharper 15m full-transcript sub-variant (`outbox/2026-12-27-rumers-sneaky-pivot-zspMXJVbfAY.md`, H3) is deferred — not proposed here — because no 15m US equity history exists in `data/alta.db` (local 15m data is crypto-only ~58 days).
- **The Rumers Box Theory Variant A & B (1h, H1/H2):** Already in `strategy-registry.json` (`BOX_A_QQQ_1h` is `in_forward_proof`; `BOX_A_{SPY,BTCUSDT}_1h` and `BOX_B_{SPY,QQQ,BTCUSDT}_1h` FAILED). 5m US equity history is not cached locally. Excluded as duplicate.
- **US-Open family (U1/U2/U3):** Already tested and FAILED (0/9). Excluded.
- **Basket exits (B1/B2/B3):** Already tested and registered (`basket_exit_overlay`, candidate). Excluded.
- **Raw Gann calendar-day time cycles (`cycle_30..360_type`), `cycle_49_type_btcusdt_4h`, `gann_time_cycle_voltarget_5x1d`, `pltr_144_gann`, and single-pivot `sq9_45..360` / `jenkins_sqrt_45..90` fades:** Already tested/failed (0/391 in `gann_proof_rule_families`) or active in forward ledgers. Excluded.
- **Gannalyst course rules (`gannalyst_course_rules`):** Already registered in `strategy-registry.json` (`candidate`). Excluded to avoid duplicate registration.
- **Horizon Programme (`HS1–HS4`, `HM1–HM2`, `HL1–HL2`), Asset-TA (`E1–E3`, `J1–J3`, `A1–A3`, `G1–G3`, `R2–R4`), Indicator Combos (`IC1–IC5` 4h/1d):** Already tested/registered/in forward ledgers. Excluded.
