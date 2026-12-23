# Gann WhatsApp VIP link: build report (2026-12-23)

Paper only. No live orders. The live desk, main_50k and the cost gate are unchanged.

Pre-registration (written and committed before any code):
`reports/gann-whatsapp-vip-preregistration-2026-12-23.md`

## What was built

| Item | File | What it does |
|---|---|---|
| Signal candidates | `src/whatsapp_vip_signals.js` | Exact VIP author match (יגאל, שמחה). A name in the text does not count. Pulls symbol (BTCUSDT / ETHUSDT only), direction, entry, stop, targets, message time, raw text, author. Status is `candidate`, `incomplete` or `not_tradable`. Dedup on author + message time + first 80 text chars. Stores into table `whatsapp_vip_signals` in `data/alta.db`. Candidates are not trades. |
| Scanner hook | `scripts/whatsapp-browser-agent.mjs` | After each group scan, builds candidates from the parsed messages, saves new rows, and writes the feed state. A QR screen in a scan writes `DISCONNECTED` and returns the plain feed text. |
| Honest feed state | `src/whatsapp_feed_state.js`, `data/whatsapp_feed_state.json` | States: `LIVE`, `DISCONNECTED`, `NO_MESSAGES`, `UNKNOWN`. `LIVE` needs a logged-in scan that read 1+ messages. Plain text, e.g. `feed disconnected since 2026-11-27`. The first live scan sets `feedLiveSince`; a disconnect clears it and a new login starts a new window. |
| Gann UI + status | `src/whatsapp_gann_ui.js`, `src/whatsapp_agent.js` | Shows the plain feed text tag (e.g. `⚠️ feed disconnected since 2026-11-27`) when the feed is not live. Removed the fake seed report that was shown while the session was logged out. Status API returns `feedState`, `feedStateText`, `feedLive`. |
| Paper shadow desk | `src/gann_whatsapp_vip_desk.js` | Desk `gann_whatsapp_vip`. Inert with no `feedLiveSince`. Skips messages before the live window. Entry = open of the first 1h bar at/after capture (max 2 h, else `no_fresh_price`). Cost-to-risk gate on every entry (existing `estimateLiveCostToRisk`, block above 25%). Friction from `src/fee_schedule.js` crypto values: 0.055% taker, 5 bps slippage, 2 bps spread, 0.01%/8h funding. Stop wins over target in the same bar. Gap through stop fills at the bar open. Time stop 10 days. Risk $100 (1% of $10,000). |
| Runner | `scripts/gann_whatsapp_vip_runner.mjs` | `node scripts/gann_whatsapp_vip_runner.mjs` updates `data/gann_whatsapp_vip_ledger.json` from stored candidates and `raw_bars`. `--status` prints the verdict without writing. Verdict: 30+ closed trades, net > 0, t >= 1.70, p <= 0.05 (single series, so q = p). |
| Tests | `scripts/test_whatsapp_vip_signals.mjs`, `scripts/test_gann_whatsapp_vip_desk.mjs` | Parser, author spoof, dedup, storage, feed state, inert rule, entry timing, friction, cost gate, stop-before-target, gap, time stop, verdict thresholds. |

## Current state

- Feed: `feed disconnected since 2026-11-27` (session logged out). The desk is inert.
- Candidates stored: 0. Closed trades: 0. Verdict: `not_proven` (0 of 30 trades).
- Last real group scan with messages: 2026-12-04 (8 messages, before this build).

## Test results

`DB_MODE=local node scripts/test_whatsapp_vip_signals.mjs` → 10 checks passed.
`DB_MODE=local node scripts/test_gann_whatsapp_vip_desk.mjs` → 13 checks passed.
`node --check` passes on the scanner, `src/whatsapp_agent.js`, `src/whatsapp_gann_ui.js`, `src/gann_whatsapp_vip_desk.js`.
`npm run wa-agent:status` now returns `feedState.state = DISCONNECTED` and `loggedIn = false`.
`node scripts/gann_whatsapp_vip_runner.mjs` runs on the real database: 0 candidates, 0 trades, verdict `not_proven`.

Not verified: a live logged-in scan and real VIP messages, because the WhatsApp session is logged out.

## Aviv's steps at the ASUS (in order)

1. Open a terminal in the project folder: `C:\Users\aviva\alta-capital`.
2. Run: `npm run wa-agent:login`
3. A Chrome window opens at web.whatsapp.com with the saved profile `data/whatsapp-browser-profile/` and shows the QR code. The QR is also saved to `data/whatsapp-qr.png`.
4. On your phone: WhatsApp → Settings → Linked devices → Link a device. Scan the QR on the computer screen.
5. Wait for the green message that says the connection succeeded (about 5–8 seconds after the scan). Do not close the window early.
6. After the window closes, run: `npm run wa-agent:scan`
7. Check the output. If the scan read messages, the feed becomes `LIVE` and you will see `feed live since 2026-12-23`. If it reads 0 messages, it will say `scan read 0 messages`.
8. Run `node scripts/gann_whatsapp_vip_runner.mjs --status` to see the desk verdict. New VIP messages become candidates only after the feed is live.

The scanner never sends messages. It only reads the group. Nothing is traded.
