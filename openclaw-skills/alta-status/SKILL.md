---
name: alta-status
description: Answer questions about Alta Capital's live state — system health, paper books, open positions with their protection (SL/TP/stop distance), realised P/L per book, strategy registry states, the Nostro challenge, forward ledgers and bot entities — using a read-only helper. Use whenever Aviv asks how Alta is doing, what a book earned, what is open, or what state a strategy is in.
---

# Alta Status — Read-Only Answers About Alta Capital

Alta Capital runs on this machine as a separate service (paper trading only).
This skill answers status questions from Alta's own live data. It is
**read-only by construction**: the helper script only issues HTTP GET requests
to the local Alta API and opens Alta's SQLite database with `mode=ro`.

## The one tool

Run the helper (python3, no arguments beyond the subcommand):

```
python3 ~/.openclaw/workspace/skills/alta-status/scripts/alta_status.py <command>
```

| Command | Answers |
|---|---|
| `health` | Is Alta up? cron state, local AI, firm counters, last errors (incl. the known Cloudflare mirror sync error) |
| `books` | Every paper book: cash, equity, open-position count, closed trades, realised P/L, fees, tax, max drawdown |
| `positions [book_id]` | Open positions per book: symbol, direction, entry, qty, opened-at, and protection fields (`stopLoss` / `takeProfit` / `stopDist`) |
| `pnl` | Realised P/L per book, worst first, with fees, tax, wins, equity |
| `registry [filter]` | Strategy registry (99 entities): backtest status, forward status, gate class; optional text filter |
| `nostro` | The 22 Nostro challenge accounts: bot, firm, phase, status, equity |
| `ledgers` | Forward ledgers from the registry plus the A2 ledger files: status, closed trades, net P/L, promotion flags |
| `entities` | Bot entities from the live API: count by status, top by equity |

## Rules

- **Never** call any Alta endpoint with POST/PUT/DELETE, never open the Alta
  database without `mode=ro`, and never write to any Alta file. If a question
  cannot be answered with the helper, say so — do not improvise a write path.
- Report numbers exactly as the helper returns them; do not round P/L figures.
- Protection honesty: a position whose record carries only `stopDist` has a
  strategy stop distance recorded, not explicit SL/TP order fields — say
  which one it is. If `protectionFields` is empty, the helper flags
  `NO_PROTECTION_FIELDS_RECORDED` — surface that flag, never hide it.
- Alta is paper-only. If asked to trade, change a position, promote a
  strategy or restart Alta: refuse and explain that those actions are gated
  to Aviv through Muse, not available to OpenClaw.
- Timestamps in the data are UTC; convert to Asia/Jerusalem when speaking to Aviv.
