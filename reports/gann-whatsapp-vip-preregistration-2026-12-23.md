# Pre-registration: Gann WhatsApp VIP signal candidates and paper shadow desk

Date: 23 Dec 2026. Written before any code, tests or data for this feature.
Scope: paper only. No live orders. No change to the live desk, main_50k, or the cost gate.

## 1. Why

The WhatsApp reader (`scripts/whatsapp-browser-agent.mjs`) reads the group "מסחר בשיטת גאן".
Its session has been logged out since 2026-11-27. Nothing turns group messages into signals.
This work adds that link, paper only, and makes the feed state honest.

## 2. Signal candidates (what counts)

A candidate is one group message where all of these hold:

- Author is exactly יגאל or שמחה. Match on the author field only. Do not match a name that appears in the text. (The existing `detectVipAuthor` also matches text; the new code must not use that path.)
- The message has a direction word: long (לונג, long, קנייה, buy) or short (שורט, short, מכירה, sell). No direction word = not a candidate.
- The message has a stop level (סטופ, SL, stop) and at least one target (יעד, TP, target). Missing either = stored as `incomplete`, never traded.
- The symbol maps to a crypto pair: BTCUSDT or ETHUSDT. Other symbols or no symbol: stored with status `not_tradable`, never traded.

Status values stored per row: `candidate` (valid, tradable pair), `incomplete` (missing direction, stop or target, or stop on the wrong side), `not_tradable` (no BTC/ETH symbol).

Each candidate stores: symbol, direction, entry (if stated), stop, target(s), message time (as the group shows it), capture time, raw text, author, message id, and a dedup key (author + message time + first 80 characters of text).

Candidates are candidates, not trades. A candidate never opens a position by itself.

## 3. Storage

- New table `whatsapp_vip_signals` in `data/alta.db` (SQLite). Columns follow section 2. Primary key: dedup key.
- The scanner writes only new rows. It never deletes rows.

## 4. Feed state (honest status)

The scanner stores a feed state in `data/whatsapp_feed_state.json` after each scan:

- `LIVE`: session logged in, and the last scan read at least 1 message.
- `DISCONNECTED`: session logged out, or the login check failed. Shows "feed disconnected since <loggedOut date>".
- `NO_MESSAGES`: logged in, but the last scan read 0 messages. Shows "scan read 0 messages at <time>".

The UI and the scanner output show the state text in plain words. They must not show "live" unless the state is `LIVE`.

## 5. Eligibility for the paper desk (inert while feed is dead)

- `feedLiveSince` = the capture time of the first scan that reads a logged-in session with at least 1 message after a re-login. Stored in the feed state file.
- A candidate is eligible for the desk only if: its message time >= `feedLiveSince`, and it was captured after `feedLiveSince`.
- Old messages (for example from 2026-12-04) are stored for history but never traded.
- While `feedLiveSince` is unset, the desk takes no entries.

## 6. Paper desk: `gann_whatsapp_vip`

- Shadow book: $10,000 notional. Paper only. One open position at a time per symbol.
- Entry: open of the first 1h bar that starts at or after the capture time (next-bar open, no look-ahead). The stated entry price, if any, is stored for reference only. If no such bar exists within 2 hours after capture, skip the candidate and log `no_fresh_price`.
- Bars: 1h bars from `raw_bars` in `data/alta.db`.
- Entry side and direction: follow the candidate direction.
- Cost-to-risk gate: apply the existing gate in `src/cost_to_risk.js`, unchanged. Each entry must pass it. Entries that fail are logged `blocked_cost_to_risk`.
- Friction: exact values from `src/fee_schedule.js` for crypto: taker fee 0.055%, slippage 5 bps, spread 2 bps, funding 0.01% per 8 h. Applied to each closed trade.
- Exit: first of stop hit, target 1 hit, or time stop of 10 days. Bar highs and lows decide the hit. When stop and target are both inside one bar, count the stop (worst case).
- Ledger: append-only file `data/gann_whatsapp_vip_ledger.json`. Each closed trade is one row.

## 7. Judgement rule (pre-registered)

The desk counts as profitable only if all hold on its forward ledger:

- 30 or more closed trades.
- Net P&L after friction > 0.
- One-sided t-statistic of per-trade net return >= 1.70.
- Benjamini-Hochberg FDR q-value within its family. The family is this single desk's ledger series, so q equals p for this desk. If more desks are added later, they form the family and q is recomputed then.

Until all four hold, the verdict is "not proven". No one may call the desk profitable before that.

## 8. Re-login (for Aviv, at the ASUS)

- One command opens WhatsApp Web in the saved profile `data/whatsapp-browser-profile/` and shows the QR code.
- Nothing logs in automatically. Aviv scans the QR code with his own phone.
- The code does not log in as anyone and does not scan anything itself.

## 9. Tests (planned, no tuning after this note)

- Parser: VIP author rule, direction rule, stop/target rule, crypto-only rule, text-name spoof rejected.
- Dedup: same message twice gives one row.
- Feed state: logged out gives `DISCONNECTED` with date; 0 messages gives `NO_MESSAGES`.
- Eligibility: old message before `feedLiveSince` is not eligible; no `feedLiveSince` means no entries.
- Desk: cost gate blocks a bad entry; stop-and-target-in-one-bar counts stop; friction matches `fee_schedule.js`.

## 10. What this does not do

- No live orders. No real money.
- No change to the live desk, main_50k, or `cost_to_risk.js`.
- No tuning of the rules above after this note.

## 11. Amendment log

- 23 Dec 2026, before any code: section 2 symbol rule and status values, and section 6 entry rule (next-bar open) were clarified. No threshold, friction value or judgement rule changed.
- 23 Dec 2026, before any code: section 6 details fixed. Sizing: risk 1% of the starting $10,000 book = $100 per trade; units = 100 / |entry - stop|. Target 1 = first target listed in the message. If a bar opens past the stop, the exit fills at the bar open. The time stop exits at the close of the first bar at or after 10 days. The p-value comes from a normal approximation of the one-sided t-statistic.
- 23 Dec 2026, before any code: section 6 details fixed. Sizing: risk 1% of the starting $10,000 book = $100 per trade, units = 100 / |entry - stop|. Target 1 = first target listed in the message. If a bar opens past the stop, the exit fills at the bar open. The time stop exits at the close of the first bar at or after 10 days. The p-value comes from a normal approximation of the one-sided t-statistic.
