# Alta Capital — Copy-Trading Research & Verification Pipeline

- Date: 2027-01-01 · Origin: Aviv voice note, 1 Jan 2027 · Status: DESIGN + SCAFFOLD, paper/demo only
- Code: `copy_traders/` (registry, lib, intake) · Tests: `tests/copy_traders.test.mjs` · First watchlist: `reports/copy-trading-watchlist-2027-01-01.md` (+ `.json`)
- Hard limits: no live orders, no paid subscriptions, no account signups. Nothing in this pipeline touches existing bots/books or the BOX_A emitter.

## 0. The direct answer to Aviv's question

**Is trader-copying actually active anywhere, with data showing the copied traders succeed?**

- The *mechanism* is real and mature: Darwinex, Collective2, eToro CopyTrader, MQL5 Signals and ZuluTrade all replicate other traders' trades today, at seconds-to-minutes latency.
- The *evidence that copying makes the copier money* is weak-to-negative. The only full-population test found (ZuluTrade, all 1,310 real-money leaders with ≥3 years, daily records 2023–2026): copying the **best past-year quintile**, re-picked quarterly, lost **7.7% per quarter on average before fees** (−72.5% compounded over 14 quarters); every quintile lost money in every quarter on average. Leaderboard rank is mostly survivorship + risk, not skill you can rent.
- Therefore Alta's design treats copy-trading as a **candidate generator under the same gates as everything else** — not as a shortcut around them. A copied trader earns demo execution only by passing Alta's own forward gate on Alta's own mirrored book (§4). Their platform headline numbers are never the evidence; our mirrored, after-friction ledger is.

## 1. Source audit — what each source actually proves

| Source | What the record rests on | Verification strength | Trade stream access | Mirroring route for Alta | Cost |
|---|---|---|---|---|---|
| **Darwinex (DARWINs)** | Trades executed on Darwinex's own regulated broker (FCA/CNMV/FSA entities); platform computes the DARWIN quote | **Strongest structural proof the trades happened** — the broker is the record. Caveats: investors see a VaR-risk-resized quote, not underlying trades; no independent re-verification of quotes/D-Score; Darwinex Zero records are virtual-capital | **None externally.** No API/feed of underlying trades | Only inside Darwinex: allocate to the DARWIN in a Darwinex investor account (= Aviv's step). Alta-side book tracks the DARWIN quote series | 1.2%/yr mgmt + 20% performance fee; account needed |
| **Myfxbook** | History pulled from the trader's broker via read-only investor password, several times/day | **Dual-verified = strong**: Track Record Verified (history matches broker) AND Trading Privileges Verified (owner proved control). One badge alone = insufficient. Survivorship (dead sibling accounts invisible) survives verification | Public system pages only. **AutoTrade copy service is discontinued** (the /autotrade URL redirects home — confirmed in two independent Nov 2026 reviews) | **Manual intake** (`copy_traders/intake.mjs`): journal closed trades from the public page. Most pages don't expose per-trade stops → most trades journal as `REJECTED_NO_STOP` by design | Free to read; some providers charge $20–100/mo for notifications (paid, not authorized) |
| **Collective2** | Signals timestamped forward as submitted; record can't be backfilled/edited; losses stay | **Mixed**: results are labelled *hypothetical* unless the strategy is **TOS-certified** (signals transmitted from a funded broker account = real funds). Records can be reset by the manager for $30 — a real weakness | **Best programmatic surface audited**: REST General API — `SearchStrategies`, `GetStrategyHistoricalClosedTrades`, subscription + autotrade control. Needs a C2 account + API key (Aviv's step) | API journal into the paper book now (account-gated); true autotrade = paid subscription per strategy ($39–100/mo typical) into a linked broker — not authorized | API: account-gated; copying: paid per strategy |
| **eToro Popular Investors** | Real accounts held at eToro; eToro computes stats (gain, risk score, copiers, AUM) | Platform-reported: broker is the data source, but no independent audit, and non-copiers see portfolio allocations, not a trade tape | **Public API launched Oct 2025** (free key, created by the account holder): trader search, public portfolio, gain/tradeinfo/daily-gain. Independent daily census of top 1,500 PIs exists (open-source, GitHub) | (a) Portfolio-diff journaling into the paper book (approximate, poll-time prices, flagged); (b) true copying only inside eToro via CopyTrader (account needed) | API free; CopyTrader no subscription (spreads apply) |
| **MQL5 Signals** | Real accounts only (demo/contest/cent banned, leverage >1:500 excluded); MetaQuotes monitors balance/equity/trades in real time; provider identity checked | **Real verification floor, zero profitability proof**: the live leaderboard is dominated by young signals advertising 400–7,800% growth — survivorship in plain sight | Public signal pages (free to screen). Copying happens inside the MT5 terminal | **Technically easiest true mirror**: subscribe in Alta's existing MT5 demo terminal; terminal replicates provider deals. BUT free signals ended Jan 2024 — every subscription is paid, non-refundable | **$30–1,000/mo per signal (median ~$30) — paid, not authorized** |
| **ZuluTrade** | Stats in ZuluTrade's own database, fed by partner brokers; no independent audit; ~16% of leaders on demo; 5.6% identity-verified | **Weak**, and the population evidence is negative (§0) | Public leader pages + an unauthenticated performance endpoint exists | **Rejected**: copying requires handing ZuluTrade your broker **master password** (its own user guide says so). Security reject, independent of performance | Copying itself $0 since 2023 (broker spread markup, undisclosed) — irrelevant given the reject |
| **FX Blue / Kinfo** (secondary) | FX Blue: verified via read-only credentials; Kinfo: read-only broker/exchange connections (US stocks/options focus) | Useful as *cross-checks* when a trader publishes there; neither is a copy venue | Public profiles | Verification cross-reference only | Free |
| **YouTube traders** | Self-published video claims, screenshots, lifestyle marketing | **Essentially none verifiable.** In this pass, **zero** YouTube-famous traders were found publishing a broker-verified live record (dual-verified Myfxbook, FX Blue verified, Kinfo, or a Darwinex/C2-TOS record under their public name). The biggest case, ICT (see watchlist), has no verified record and reported public competition failures | No trade stream exists to mirror | **Never person-copied.** Their *methods* already flow through Alta's existing YouTube research loop → H-candidates → gates. That split — test the method, don't copy the person — is the pipeline's core rule for social-media sources | — |
| **Copy-trading "bots"** (Telegram copiers, MT copier EAs, SignalStart etc.) | Software that replicates trades between accounts you control or signals you subscribe to | They verify nothing; they are plumbing | n/a | Alta already owns better plumbing (signal_mirror + bridge). Buying copier software adds no evidence and new key/password exposure. **Not adopted** | Mostly paid — not authorized |

**Bottom line of the audit:** exactly three routes can ever feed Alta a *verified* stream — (1) Darwinex, but only inside Darwinex; (2) Collective2's API, gated on per-strategy TOS confirmation; (3) MQL5 native MT5 copying, gated on a paid subscription Aviv hasn't approved. Everything else is journaling/observation. That is why the first watchlist (companion report) is short.

## 2. Pipeline design

```
discovery (daily step, §5) ──► registry (copy_traders/registry.json)
                                   │  tier A/B only; W = observation, mirrorMode=none (enforced in code)
                                   ▼
intake (copy_traders/intake.mjs) ──► per-trader isolated paper book
   per source:                       copy_traders/books/<bookId>.json
   - darwinex: quote-series marks    - identical accounting to other Alta books:
   - collective2: API closed trades    per-trade, friction-adjusted (default 10 bps
   - etoro: portfolio-diff journal     round trip, book-configurable), SL/TP mechanism
   - mql5: MT5-demo subscription*      rule enforced at intake — no stop, no open;
   - myfxbook: manual intake           rejections journaled, never dropped
                                   ▼
gate evaluation (lib.evaluateGate) ──► graduation (§4) = MT5-demo / Alpaca-paper
                                       execution of the mirrored book ONLY
```
\* MQL5 subscription is paid → blocked until Aviv approves that specific spend.

Design rules inherited from Alta, unchanged:
- **SL/TP are mechanism-level**: `normalizeMirroredTrade` refuses any mirrored trade that ends up without a stop-loss (journaled `REJECTED_NO_STOP`). TP may be absent only under `METHOD_EXIT` semantics (the source trader's exit is the exit), exactly like the Alta signal schema. ~~Alta never invents a stop the source trader didn't have~~ — **superseded in part by the policy amendment in §8 (2027-01-01, Aviv)**: when the source trader has no observable stop, Alta now attaches its own rule stop instead of rejecting the position. The mechanism-level requirement (no position without a stop) is unchanged; only whose stop it is changed.
- **A trade that should have opened and didn't is a plumbing fault**: intake rejections and source outages surface in the daily report with counts, per trader. Silent gaps are failures, not nulls.
- **Isolation**: each trader = one book, one ledger file, own friction config; no shared state with existing strategies; nothing here writes to `firm_trades`, `db.json`, or any existing book.
- **demoOnly everywhere**: book files carry `paperOnly/demoOnly: true`; the graduation target venues are the existing MT5 demo and Alpaca paper only.

## 3. Registry schema

`copy_traders/registry.json` — one entry per trader: `id, displayName, source, sourceRef` (the concrete public evidence the entry rests on), `verificationLevel` (enum in `lib.mjs`), `evidence` (what the record does and does not prove, in words), `realFundsCertified`, `tier` (derived, validated), `bookId`, `mirrorMode` (`platform_native_only | api_journal_only | portfolio_diff_journal | mt5_native_subscription | manual_intake | none`), `mirrorNotes`, `status`, `cost`. `intake.mjs validate` + the test suite fail the build if a W-tier entry ever gets a mirror mode, or a tier disagrees with its verification level.

## 4. Verification & graduation rules (pre-registered)

1. **Admission**: a trader enters tier A/B only with the evidence fields filled from a primary source page/record read at registration time. Marketing pages and secondary reviews never admit anyone.
2. **Watchlist (W)**: unverified or self-reported records — including every YouTube-famous name without a broker-verified record — are observation-only. W entries can be *promoted* only by new primary evidence, never by popularity, follower counts, or a good month.
3. **Judgement is on our book, not their page**: a copied trader is judged exactly like an Alta candidate, on their mirrored Alta paper book: **≥30 closed mirrored trades AND ≥30 days of mirroring, net > 0 after friction, placebo p ≤ 0.05, BH q ≤ 0.05** across the copy-trader family (multiple-testing correction applied family-wide, as elsewhere in Alta), plus the standard asset-class hit-rate gate at review time.
4. **Graduation** = on gate pass, the trader's mirrored execution may be connected to the **MT5 demo / Alpaca paper** routes (their own magic/bookkeeping identity, SL/TP guard active). Graduation is **demo-only, permanently, under this design**. Live money remains governed solely by Aviv's standing rule (~1 month profitable paper NET of fees + his explicit go) and would need a fresh, separate decision naming the trader.
5. **Demotion/kill**: a mirrored book that goes net-negative after friction over any rolling 30-trade window, a source that loses its verification status, or a record reset (C2) / account change at the source → book frozen, entry demoted to W, reported same day. No averaging-down of trust.
6. **No retroactive credit**: source-platform history before our mirroring start counts for *admission screening only*. The gate clock starts when our book starts — forward proof, like every other Alta ledger.

## 5. Daily task integration (rides the existing ~11:29 YouTube research run — no new cron)

Append one step, `copy-trading refresh`, to the existing daily run. It does, in order:

1. **Re-verify the registry**: for each A/B entry, re-read the primary source (Darwinex DarwinIA/ranking page, C2 strategy page incl. TOS flag, eToro API/census snapshot, MQL5 signal page, Myfxbook badges). Any verification downgrade, record reset, or >14 days of source inactivity → apply §4.5 and flag in the report.
2. **Screen for new admissions** (fill the screen slots; at most 2 new candidates/day, evidence-first):
   - Darwinex: DarwinIA monthly top-10s + ranking — require track record ≥12 months, 6M drawdown ≤10%, prefer longest records over highest returns.
   - Collective2: Old-Timers-style screen (age ≥3y, beats S&P 500 over life, drawdown ≤20%) **and TOS certified** — non-TOS strategies are named in the report as B-tier candidates only.
   - eToro (once Aviv creates the free API key): PI search — ≥24 months, risk score ≤6, positive 12M and 24M, copiers not in freefall; fill `etoro-screen-slot-1` with a real name + the API numbers as `sourceRef`.
   - MQL5: screen public pages — ≥12 months, Reliability ≥90%, equity drawdown ≤25%, growth plausible vs drawdown, no grid/martingale equity shape. Names passing are reported as *subscription candidates for Aviv's paid decision* — the step never subscribes.
   - Myfxbook: public systems with **both** badges, ≥12 months, equity drawdown ≤25%, ≥100 trades.
3. **Intake**: pull whatever the admitted sources expose (C2 closed trades via API when an account exists; eToro portfolio diff; Myfxbook manual list) through `intake.mjs`; report per-book: new trades, rejections by reason (esp. `REJECTED_NO_STOP` counts), gate progress (n/30, days/30, net after friction).
4. **YouTube cross-check**: for each trader named in that day's YouTube research batch, check whether they hold *any* verifiable record (Darwinex / dual-verified Myfxbook / FX Blue verified / Kinfo / C2-TOS). Result goes into the daily candidates file as one line per name — `copy-evidence: none found | <source>` — so method-candidates (H-series) and person-evidence stay visibly separate.
5. **Report**: one section in the daily research output: admissions, demotions, verification changes, per-book gate progress, and any Aviv-step blockers (Darwinex account, C2 account/API key, eToro API key, MQL5 subscription decision). Silence = nothing changed; the section still prints gate progress weekly.

## 6. What needs Aviv (and only Aviv)

| Step | Why it's his | Cost |
|---|---|---|
| Darwinex investor account (if he wants DARWIN allocation tracked as a real book) | Account signup + identity; funding is a separate later decision | Account free; DARWIN fees 1.2%/yr + 20% perf |
| Collective2 account + API key | Key is issued to a signed-in member | Free tier exists; copying is paid per strategy |
| eToro account + free Public API key (Settings → Trading → API Key Management) | Key must be created by the account holder | Free |
| MQL5 signal subscription(s) | Paid, non-refundable, per signal | $30+/mo each — his explicit spend decision |

Until those exist, the pipeline runs in journal/screen mode and the daily step reports the blockers instead of working around them. No step in this design asks Aviv to paste a key anywhere — keys go to the ASUS secret store by the usual route when he creates them.

## 7. Honest limitations

- Darwinex's proof is strong but closed: we can verify returns, never reconstruct trades. A DARWIN book in Alta is a quote-series book, labelled as such.
- C2's $30 record-reset and hypothetical-by-default labelling cap its tier at B until TOS is confirmed per strategy.
- Portfolio-diff journaling (eToro) approximates entries; those trades carry poll-time prices and are flagged, and the gate treats that book's friction at a higher default (set `frictionBps` ≥ 25 on that book before any gate review).
- Copying latency and slippage mean our mirrored result will be *worse* than the source's record even when the source is honest. The gate is on our number, so this is priced in — it is also the most likely reason most copied traders will fail the gate, which is the design working as intended.

## 8. Policy amendment — Alta-set stop-loss for copied positions (2027-01-01, Aviv)

- **Decision**: Aviv, 2027-01-01 (instruction in chat): *"Regarding stop-loss — you may take the traders' positions without the stop-loss; set the stop-loss according to stop-loss rules."*
- **Status**: pre-registered policy amendment to this design, effective 2027-01-01, applying to the whole `copy_traders/` pipeline (all sources, not only Invo/Hyperliquid). Implemented in `copy_traders/lib.mjs` (`ALTA_STOP_POLICY`, policy version `alta-stop-v1`, `computeAltaStop`) and `copy_traders/invo_poll.mjs`.
- **Trigger**: the first Invo poll (2027-01-01) found 33 live positions across 7 verified traders with **zero** observable resting stops — 13,731 backfilled opening fills journaled `REJECTED_NO_STOP`. Even strong Hyperliquid traders generally do not rest visible stop orders, so under the original rule the copy books could mirror almost nothing.

### 8.1 What did NOT change

Alta's standing rule stands: **every mirrored position carries a mechanism-level stop-loss.** No position is opened stopless, in any book, ever. What changed is whose stop satisfies the rule when the copied trader has none observable.

### 8.2 Stop precedence

1. The source trader's own observable stop, if present and on the correct side of entry → `stopSource=TRADER_STOP`, journaled `MIRRORED_WITH_TRADER_STOP`.
2. Otherwise, the Alta rule stop (§8.3) → `stopSource=ALTA_RULE`, journaled `MIRRORED_WITH_ALTA_STOP`.
3. Otherwise — only when even the rule stop cannot be computed (§8.5) → `REJECTED_NO_STOP`, journaled with the specific compute detail, never silently dropped.

### 8.3 The Alta rule stop (one primary rule, uniform across traders and instruments)

Computed at mirror time from data in the same poll snapshot (entry price, side, leverage, liquidation price):

```
d_lev = 0.50 / leverage
d_liq = 0.50 * |liquidationPx - entryPrice| / entryPrice   (only when liquidationPx is on the liquidation side of entry)
d     = min(d_lev, d_liq) over whichever inputs are available
stop  = entryPrice * (1 - d)  for a long
        entryPrice * (1 + d)  for a short
```

- `d_lev` is half the ~`1/leverage` distance-to-liquidation implied by the position's own leverage.
- `d_liq` is half the actual entry→liquidation distance. It is a **cap, not the sole input**, because on Hyperliquid cross-margin accounts `liquidationPx` is account-wide, not per-position: observed live values ranged from 3% away (a genuinely near-liquidation position) to ~80x the entry price (a small position in a large account), and in one case it sat on the wrong side of entry for a short. A wrong-side liquidation price is ignored for the cap and flagged (`liquidationWrongSide`) rather than producing a stop on the wrong side of the trade.

Why this rule satisfies the policy requirements:

- **(a) Always present**: whenever entry plus at least one of (positive leverage, usable liquidation price) is known — the normal case in the Hyperliquid poll, which carries both in `clearinghouseState`.
- **(b) Inside liquidation, with a buffer**: when the liquidation cap binds, the stop sits at most halfway to liquidation — at least 50% of the liquidation distance remains as buffer, so the position is stoppable before liquidation. The leverage term targets the same halfway point of the leverage-implied liquidation distance.
- **(c) Not noise-tight**: the Alta stop is deliberately a **catastrophic backstop, not an entry second-guess** — a 10% adverse move at 5x leverage, 5% at 10x, 2.5% at 20x. Normal intraday noise at those leverages does not guarantee a stop-out; the stop exists to cap the loss well before liquidation, while the trading decision (entry and ordinary exit) remains the copied trader's.

### 8.4 Take-profit / exit rule

- If the trader has an observable take-profit, it is used (`TP_PRICE`).
- If not, the exit is `METHOD_EXIT`, stated explicitly: **the position closes when the trader closes** — in the poller, when the position leaves the trader's snapshot (journaled `TRADER_CLOSE_EXIT`, closed at the current mid, friction-adjusted). In that case **the Alta stop is the only price-based exit.**
- Stop exits in the shadow books: a mirrored position whose current market price (Hyperliquid `allMids`) has crossed its stop is closed in the book **at the stop price**, friction-adjusted per pipeline conventions, appended to the book's closed `trades` (so the graduation gate sees it) and journaled in `altaStopExits` with `exitReason=ALTA_STOP_EXIT` (or `TRADER_STOP_EXIT` for the trader's own stop). Once Alta has stopped out of a position, later polls do not re-open it while the trader still holds it (position key persisted in `altaExitedKeys`).

### 8.5 When REJECTED_NO_STOP still applies (exhaustive)

- Entry price missing or ≤ 0 (or symbol/side malformed — those journal as `MALFORMED*` as before); or
- Neither a positive leverage nor a usable liquidation price is available (liquidation price missing/null, or present but on the wrong side of entry with no leverage to fall back on) — compute detail `MISSING_STOP_INPUTS`; or
- The computed stop distance is invalid (≤ 0 or ≥ 100% of entry) — detail `STOP_DISTANCE_INVALID`.
- A trader stop or take-profit on the wrong side of entry keeps its own pre-existing rejections (`REJECTED_STOP_WRONG_SIDE`, `REJECTED_TP_WRONG_SIDE`); a wrong-side trader stop on a *snapshot position* (not a fill) is ignored and the Alta rule stop is used instead, since a resting trigger on the wrong side cannot protect the position.

### 8.6 Scope and limits

Paper/shadow only, exactly like the rest of this pipeline: no live orders, no change to the graduation gate (§4), no change to any other Alta bot or book. Historical `REJECTED_NO_STOP` journal entries from before this amendment are **not** rewritten — they were correct under the policy then in force; the amendment applies from its effective date forward.
