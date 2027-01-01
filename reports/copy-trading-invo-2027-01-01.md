# Alta Capital — Invo branch: venue resolution, raw verification, shadow books

- Date: 2027-01-01 · Branch of: `reports/copy-trading-design-2027-01-01.md` · Code: `copy_traders/invo_poll.mjs`, tests `tests/invo_poll.test.mjs` · PAPER ONLY — no account, no deposit, no orders.

## 1. Venue answer — the December open question is resolved

**Invo trades execute on Hyperliquid. Not OKX.** Evidence, all checked 2027-01-01:

- invoapp.com (official site): "trade 170+ futures pairs on a Hyperliquid-powered platform".
- The web app bundle at app.invo.com calls `api.hyperliquid.xyz` directly and carries Hyperliquid referral/builder wiring; its own backend is `api.invo.com`.
- Independent records agree: DefiLlama tracks Invo's Hyperliquid builder fees (~$409.7K rolling 30d, OpenChainBench, 2027-01-01); the Hawkeye Digital investment release (2026-11-30) says "Built on Hyperliquid"; multiple Dec 2026 reviews describe the same.
- Invo's ranking is its own **Invo Score** (official guide, invo.com/guides/how-invo-score-works): profitability 40% / risk 30% / consistency 20% / track record 10% over 30/90/180-day windows, computed from the traders' Hyperliquid portfolios. The leaderboard itself is served by the **authenticated** api.invo.com inside the app (LeaderboardDto in the app bundle; unauthenticated probes return 404) — **there is no public Invo wallet list**. Getting Invo-profile names/wallets requires an Invo login, which does not exist for Alta and was not created (hard limit).

**Was December's 0/22 a source mismatch? Partly, in method — but the negative was real.** The suspicion that Invo's feed "may come from OKX" is disproven: the venue was always Hyperliquid, so checking Hyperliquid was the right venue. What December could not do — and still cannot, without an Invo login — is map Invo *profile identities* to Hyperliquid wallets. This run therefore screened Hyperliquid's own public leaderboard (49,239 wallets, stats-data.hyperliquid.xyz, 2027-01-01) as the candidate pool for Invo's execution universe and verified every candidate against raw venue data. Registered wallets are verified Hyperliquid top performers, **not confirmed Invo-profile holders** — that identity gap is recorded in every registry entry.

## 2. Verification (raw venue data only; Invo-displayed numbers used for nothing)

Deep-verified **65 wallets** (portfolio history, userFills, clearinghouseState via api.hyperliquid.xyz/info), in two pools: top-25 by 30d PnL among $10K–$2M accounts with 30d ROI 5–150%, and top-40 by 30d PnL among $10K–$250K accounts with 30d ROI 5–60%. Final screen (v3): history ≥180d · ≥200 fills spanning ≥30d · all-time and 30d PnL >0 · cumulative-PnL giveback ≤50% of peak PnL · current leverage ≤20x.

Method note: account-value drawdown was **rejected as a gate** after inspection — Hyperliquid account value drops on withdrawals as well as losses (several wallets show ~100% account-value drops with <5% PnL giveback). Drawdown is measured on the cumulative-PnL curve instead.

**Result: 16/65 verified at mirror-eligible tier A; 16 shadow books opened.** The other 49 failed on raw-data risk: PnL givebacks of 50–100% of peak, histories as short as 13–58 days behind headline 30d returns, 30–40x leverage, or burst fill patterns (2,000 fills in 1–6 days — market-maker/HFT flow, not copyable trading). Leaderboard rank alone would have admitted all of them.

## 3. Books opened (tier A, source `invo_hyperliquid`)

| Wallet | Acct value | 30d PnL (ROI) | All-time PnL | History | PnL giveback | Fills (span) | Closed win% | Max lev |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0x28595150c2e47d8291d994883fac8fe501efd3d8 | $1,820,728 | $542,446 (42.44%) | $1,622,969 | 757.7d | 29.7% | 346 (761.0d) | 66.0% | 5.0x |
| 0x5db22b067c3ec6a8435ec37555abeab44cd58a21 | $971,184 | $513,409 (50.94%) | $1,456,796 | 491.7d | 8.4% | 2000 (37.7d) | 97.2% | 3.0x |
| 0x001a1a5eb6800e78197b92a527b3ba8b8d5bfef6 | $723,806 | $354,870 (31.71%) | $2,802,926 | 792.7d | 46.0% | 1787 (773.3d) | 91.5% | 10.0x |
| 0xd494766856cb00bbe141c34a952ac6cb7db4a4e2 | $936,098 | $310,425 (43.53%) | $1,058,159 | 939.6d | 32.0% | 1916 (943.5d) | 68.5% | 0x |
| 0xad8be12a452b5b8f9ad9883f6e8e67536627db4b | $870,105 | $283,987 (34.21%) | $11,357,759 | 1058.7d | 11.7% | 782 (1043.1d) | 52.5% | 0x |
| 0x418aa6bf98a2b2bc93779f810330d88cde488888 | $12,434 | $254,745 (28.8%) | $41,107,838 | 526.6d | 20.4% | 2000 (33.4d) | 86.8% | 0x |
| 0x38042d713af713f0275b00640a83654db91ea543 | $872,920 | $191,717 (28.14%) | $843,527 | 568.6d | 38.6% | 2000 (88.7d) | 65.8% | 0x |
| 0x0980b34ade9476dba81bcdb0f865a333793ad1c2 | $795,847 | $174,691 (20.74%) | $1,305,276 | 449.7d | 27.8% | 2000 (306.1d) | 64.2% | 20.0x |
| 0xa380444a9299df2a15bddf949dd493bb6d30d939 | $1,715,095 | $171,287 (11.1%) | $1,530,199 | 631.6d | 14.1% | 540 (625.2d) | 50.0% | 0x |
| 0x65f1de0d3715941dad6a1279d8d0a96a2eeb8171 | $808,460 | $168,808 (26.39%) | $622,414 | 351.6d | 33.9% | 1723 (350.6d) | 81.1% | 20.0x |
| 0x8a6b54f6212673af30c2135838db29b5c79b86bb | $1,752,429 | $161,502 (10.12%) | $2,889,162 | 1128.6d | 15.7% | 2000 (35.0d) | 69.1% | 0x |
| 0xb798aef79972ce8f73d47b9ebbcda6bbb7ec4fbf | $1,033,965 | $153,726 (17.46%) | $11,052,330 | 477.6d | 49.0% | 2000 (90.3d) | 97.2% | 2.0x |
| 0x5661a070eb13c7c55ac3210b2447d4bea426cbf5 | $1,830,725 | $152,560 (8.75%) | $526,613 | 491.7d | 11.7% | 2000 (126.0d) | 64.0% | 20.0x |
| 0xf62edeee17968d4c55d1c74936d2110333342f30 | $507,978 | $148,741 (41.4%) | $6,505,704 | 946.6d | 17.9% | 2000 (348.5d) | 89.6% | 0x |
| 0x10cd85d0257e666fa74de7c03965a6ec9383e171 | $858,260 | $147,794 (20.63%) | $935,526 | 813.7d | 42.1% | 2000 (356.6d) | 41.6% | 0x |
| 0x05a42708e46733da056d09e0a355bfd2c3054eba | $237,488 | $89,490 (41.05%) | $589,544 | 1107.6d | 30.5% | 2000 (54.1d) | 81.2% | 20.0x |

Flag: `0x418aa6bf…8888` has a $12,434 current account value against $41.1M all-time PnL — profits are swept out; it passed on the PnL curve and is flagged in the registry for daily re-verification.

Watchlist (tier W, observation only, mirrorMode=none): the 10 largest 30d-PnL failures from pool 1 are registered individually with their fail reasons (e.g. `0x3440f23a…32c5`: 90.4% account-value drawdown / 40x leverage; `0xfe40fa3d…4743`: 100% drawdown). Full stats for all screened wallets are in `reports/copy-trading-invo-2027-01-01.json`.

## 4. First poll — and the stop-loss finding

`node copy_traders/invo_poll.mjs` ran once for all 16 books (2027-01-01 ~13:29 UTC): **33 live positions snapshotted across 7 traders** into `shadowPositions`; **0 openings carried an observable resting stop order**, so the backfilled opening fills (13,731 across the books, up to the 2,000-fill API cap per wallet) were journaled `REJECTED_NO_STOP` — by design, never opened. That first poll is a backfill baseline (`seenFillIds` is now set); forward polls journal only new fills.

Substantive finding: these Hyperliquid traders, including the verified ones, generally do **not** rest visible stop orders. Under Alta's mechanism-level SL/TP rule their trades therefore cannot be mirrored as protected positions — the books shadow positions and journal rejections until/unless a trader's own stop is observable. The graduation gate (§4 of the design doc) is unchanged and runs on these books from 2027-01-01.

## 5. Blocked / next

- **Invo-profile identity mapping is blocked on Aviv**: it needs an Invo login inside the app (no saved login; creating an account was out of scope). If Aviv signs into Invo on the ASUS/Waydroid and reads off the top-15 profile wallets, the daily step can re-screen exactly those wallets through this same verifier.
- Polling is manual/on-run for now; wiring `invo_poll.mjs` into the daily copy-trading refresh (§5 of the design doc) is the next step — no new cron was created.
- No deposits, no Invo sign-in, no live orders, nothing paid. Existing Alta bots/books untouched.

## 6. Policy amendment implemented — Alta rule stop (2027-01-01, Aviv)

Aviv's instruction (2027-01-01): *"you may take the traders' positions without the stop-loss; set the stop-loss according to stop-loss rules."* Implemented the same day as design doc §8 (`alta-stop-v1`): trader stop if observable, otherwise the Alta rule stop — `d = min(0.50/leverage, 0.50 x |liquidationPx-entry|/entry when liquidationPx is on the liquidation side)`, stop at entry x (1-/+ d) — journaled `MIRRORED_WITH_ALTA_STOP`. `REJECTED_NO_STOP` now applies only when no stop is computable (no positive leverage and no usable liquidation price). With no observable trader take-profit, exits are `METHOD_EXIT` (trader closes) plus the Alta stop as the only price-based exit; a mirrored position whose mid crosses its stop is closed in the book at the stop price with friction and journaled in `altaStopExits` as `ALTA_STOP_EXIT`.

**Re-run (2027-01-01, two consecutive polls):** tests 21/21 pass (extended suites in `tests/copy_traders.test.mjs` + `tests/invo_poll.test.mjs`); registry validation 36/36 ok. First poll under the new policy: **33 live positions across 7 traders -> 29 mirrored with Alta stop, 4 Alta-stop exits, 0 rejected positions.** No trader rested an observable stop for any position (all 29 active are `ALTA_RULE`). The 5 positions whose `liquidationPx` is null (Hyperliquid returns no finite liquidation price) were still mirrored via the leverage term — null liquidation does not block the rule when leverage is known. Second poll was idempotent: 29 active, 0 new exits, the 4 exited positions stayed excluded (`altaExitedKeys`) while their traders still hold them.

Per-book state after the re-run (active mirrored positions, all `MIRRORED_WITH_ALTA_STOP`):

| Book | Active | Alta stops set (coin side entry -> stop) |
|---|---:|---|
| copy-invo-001a1a5e | 4 | BTC short 49066 -> 51519.30; ETH short 2022.19 -> 2054.99 (liquidation cap, 1.62%); SOL short 189.9103 -> 199.41; DOGE short 0.093386 -> 0.0980553 |
| copy-invo-0980b34a | 12 | BTC short 93463.9 -> 95800.50; ETH short 2693.16 -> 2760.49; SOL short 76.3514 -> 78.260185; BNB short 741.246 -> 778.3083; DOGE short 0.12932 -> 0.135786; CRV short 0.25968 -> 0.272664; XRP short 1.395025 -> 1.42990062; FIL short 1.18395 -> 1.302345; HYPE short 87.5366 -> 91.91343; FARTCOIN short 0.35838 -> 0.394218; CASHCAT short 0.204885 -> 0.2390325; PONS short 0.738386 -> 0.86145033 |
| copy-invo-05a42708 | 7 | BTC long 45465.1 -> 44328.4725; AVAX short 8.749 -> 9.18645; LTC short 49.9366 -> 52.43343; ARB short 0.14472 -> 0.151956; ADA short 0.159231 -> 0.16719255; HYPE long 65.2637 -> 62.000515; LIT short 2.597055 -> 2.8567605 |
| copy-invo-28595150 | 2 | BTC long 47014 -> 42312.60; ZEC long 725.4545 -> 634.7726875 |
| copy-invo-5db22b06 | 1 | HYPE short 64.1668 -> 74.86126667 |
| copy-invo-65f1de0d | 1 | BTC short 48143.6 -> 49347.19 |
| copy-invo-5661a070 | 1 | BTC long 49346 -> 48112.35 |
| copy-invo-b798aef7 | 1 | BTC short 50767 -> 62994.79 (liquidation cap, 24.09%) |
| other 8 books | 0 | traders currently hold no live positions |

Alta-stop exits on the first poll (price was already beyond the Alta stop at mirror time; closed in the book at the stop price, friction-adjusted, counted in each book's closed `trades`): copy-invo-001a1a5e HYPE short (entry 25.1262, stop 27.63882, mid 72.4675, PnL -10.11%); copy-invo-0980b34a ENA short (0.117304 -> stop 0.1231692, PnL -5.11%), ZEC short (496.3008 -> stop 521.11584, PnL -5.11%), LIT short (2.176301 -> stop 2.3939311, PnL -10.11%).

**Remaining rejections:** none among live positions. The historical backfill journals (13,731 `REJECTED_NO_STOP` fill entries across the books) are unchanged — they were correct under the policy then in force and are not rewritten (design doc §8.6). No new fills arrived during the re-run polls (the first poll had already set the `seenFillIds` baseline), so no new fill-level rejections or `shadowOpens` were produced; going forward, a new opening fill with no trader stop is mirrored via the Alta rule using its coin's current leverage/liquidation data, and rejects only when neither is available.
