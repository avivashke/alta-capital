# Read-only check — 2026-12-22 ~07:58 Asia/Jerusalem

Paper only. No DB write, no restart, no code change, no tests.

## (a) DB state vs 07:13 check

Source: `data/alta.db`, read-only (`firm_state` latest row).

| Item | 07:13 check | Now (05:58Z) | Changed |
|---|---|---|---|
| `firm_state.updated_at` | 2026-12-22T03:40:16.901Z | 2026-12-22T05:29:31.488Z | Yes |
| `firm_state.cycles` | 41536 | 41538 | Yes (+2) |
| `raw_bars` rows | 143,537 | 143,537 | No |
| `raw_bars` series fresh / stale | 0 / 32 | 0 / 32 | No |
| `raw_bars` last bar | 2026-12-20T19:45Z | 2026-12-20T19:45Z | No |
| ETH4h desk `livePnl` | 0 | 0 | No |
| ETH4h desk `liveTrades` | 0 | 0 | No |
| ETH4h desk book equity | $9,759.24 | $9,730.73 | Yes (−$28.51) |
| ETH4h desk book net / DD | −$240.76 (−2.41%) | −$269.27 (−2.69%) | Yes |
| ETH4h desk max DD | 3.47% | 3.47% | No |
| ETH4h desk closed trades | 0 | 0 | No |
| `main_50k` stats equity | $49,562.88 | $49,418.57 | Yes (−$144.31) |
| `main_50k` stats DD | 3.06% | 3.34% | Yes |
| `main_50k` max DD | 4.69% | 4.69% | No |
| `main_50k` closed / wins | 106 / 30 | 106 / 30 | No |
| Gann ledger tables | absent | absent | No |
| Gann ledger closed count | 0 | 0 | No |

Notes:
- Both ETH desks (`nostro_live_nostro_clone_gann_pro_eth_4h`, `nostro_live_nostro_clone_desk_eth_4h`) have the same numbers. Each book holds one ETHUSDT short of 1.38236 @ 1314.612365, mark 1508.09 (was 1487.46 at 03:00Z).
- `main_50k` book `updatedAt` is 2026-12-22T03:59:03.080Z. `stats.equity` is 49,418.57. The last `equityHistory` snapshot (03:59:03.064Z) shows 49,450.11.
- Book trades are BUY/SHORT entries only (SHORT entry is not a close). Closed trades stay 0.
- `gann_forecast_ledger` and `gann_forecast_scores` tables do not exist. Gann tables: bots 211, events 400, proof_history 10,800, proofs 12,100, research 107.
- Server process PID 25876 listens on 0.0.0.0:8181, but `GET /api/health` gave no response within 8–20 s (HTTP 000) in three tries. Not restarted. Not investigated.

## (b) Firecrawl status

- Env NAME only: `FIRECRAWL_API_KEY` is in `.env` and is set (value not printed). It is also in `.env.example` line 44 as a comment.
- Code references (name only):
  - `src/firecrawl.js` (untracked, mtime 2026-12-18): `isFirecrawlConfigured`, `firecrawlScrape` (`POST /scrape`), `firecrawlSearch` (`POST /search`), `firecrawlStatus`. Base `https://api.firecrawl.dev/v2` or `FIRECRAWL_BASE_URL`.
  - `src/whatsapp_gann_ui.js` line 142: placeholder text only.
  - `scripts/whatsapp-browser-agent.mjs` line 113: comment only.
- Where Firecrawl is called: nowhere. `code_search` found 0 imports of `src/firecrawl.js`. `server.mjs` does not reference it.
- Live in running server? No. It is code only. Server PID 25876 started 2026-12-21 14:50 local, before the current `server.mjs` timestamp (2026-12-21 16:18) and it has no import of the module.
- Worker scraping today: `cloudflare/day-trader.js` line 118 and `cloudflare/trader-skill.js` lines 189, 282, 304 fetch RSS/XML (`res.text()`); `cloudflare/cron.js` fetches the GitHub API and `brain-memory.json`. No Firecrawl code in `cloudflare/`.
- What remains to offload scraping from the Worker:
  1. Add a caller. Import `src/firecrawl.js` in the server or replace the RSS/XML fetch in the Worker. The Worker cannot import `src/firecrawl.js` as is. It needs a copy or a relay call.
  2. Set the key where the caller runs: local `.env` (already set) and, for the Worker, a Cloudflare secret on the server side only.
  3. Keep it off the server cycle path (no Firecrawl call in a loop), so quota is not burned.
  4. Restart the server (needs Aviv approval) or deploy the Worker (needs Aviv approval).
  5. No Firecrawl call was made in this check. No credits spent.

## (c) Forward paper-test ledgers

Both files last written 2026-12-22T00:04:0xZ (last wrapper run). Runner is not scheduled.

| Ledger | Spec hash (short) | Status | Closed trades | Scored | Needs |
|---|---|---|---|---|---|
| `gann_time_cycle_voltarget_5x1d` | `bc0ac7ad…` | `refuse_stale` | 0 | No | 1d bars for AVAX, BNB, BTC, SOL must reach 2026-12-21 (now 2026-12-20); ETH is fresh |
| `BTCUSDT_4h_cycle_49_type` | `be50fc8d…` | `open` | 0 | Yes | 0/30 closed trades; window open |

- Both: `promotionAllowed: false`, `queueAllowed: false`, `paperOnly: true`.
- Both: 0 closed trades, 0 trades recorded.
- Wrapper rerun and cron install still wait for Aviv.

## Not done

- No DB write, no restart, no deploy, no push, no billing, no tests.
- No fix for the unresponsive `/api/health`.

## Open Aviv blockers (unchanged)

- Server restart approval (Option A or B).
- ETH proposal 1 (close/cap shared short) vs 2 (14-day review rule).
- Hard stop rule (−10% / $12,500 or −$1,500 at ≥10 trades).
- Cron approval for the forward ledger wrapper.
- `high_winrate_grind`: pick D1, D2 or D3, or give its location.
- No Gann rule is proven (0/391).
