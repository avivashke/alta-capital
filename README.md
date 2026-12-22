# Alta Capital — Agent-Managed Quantitative Research Desk

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Cloudflare%20Pages-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://alta-capital.pages.dev)
[![JavaScript](https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20Workers%20AI-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?style=flat-square&logo=docker&logoColor=white)](./Dockerfile)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](./LICENSE)

An autonomous, agent-driven quantitative trading research and backtesting platform. Multi-timeframe research desks discover candidate strategies, backtest them with realistic transaction costs, harden parameters via walk-forward validation and Monte Carlo bootstrapping, promote versioned releases upon out-of-sample (OOS) improvements, and export production-ready bot code for **Freqtrade, Jesse, OctoBot, Superalgos, and TradingView Pine Script**.

> **Disclaimer:** Alta Capital is strictly a research, backtesting, and paper-trading simulation platform. It does not connect to live exchanges or execute real-money orders.

**Live Dashboard:** [alta-capital.pages.dev](https://alta-capital.pages.dev)

---

## Core Architecture

| Layer | Module(s) | Responsibility |
| --- | --- | --- |
| Multi-Desk Orchestrator | `src/firm.js`, `runner/run.mjs` | Runs 5 independent timeframe desks (`5m`, `15m`, `1h`, `1d`, `1w`), dry-run gates, version promotions, and paper trading |
| Backtest Engine | `src/backtest.js` | 70/30 In-Sample / Out-of-Sample split, ATR stops, risk-based position sizing, maker/taker fees, spread & market-impact cost model |
| Parameter Optimizer | `src/optimizer.js` | Seeded random sampling + local hill-climbing with walk-forward validation (4 windows), Monte Carlo bootstrap, and ±15% sensitivity robustness score (0–100) |
| Strategy Library | `src/strategies.js` | EMA crossover, RSI mean-reversion, Donchian breakout, Momentum, and MACD families |
| Market Data & Research | `src/market.js`, `src/research.js` | Multi-source OHLCV fallback (`Binance → Kraken → Coinbase → synthetic demo`) plus GitHub, Fear & Greed, CoinGecko, and Reddit sentiment scanners |
| Multi-Provider LLM Pool | `src/advisor.js`, `src/llm.js`, `src/webllm.js` | LRU key pool across Cloudflare Workers AI, Groq, Gemini, OpenRouter, Anthropic, OpenAI, **local Ollama** (runs on this computer, `127.0.0.1:11434`), and **in-browser WebGPU WebLLM**, with automatic `429` exponential backoff and local rule-based fallback. The local AI research analyst (`ai_research.mjs`) runs against the local Ollama model (`qwen2.5:3b` by default) |
| Local SQLite Brain & Data Warehouse | `brain_db.mjs`, `data/alta.db` | Node 24 built-in `node:sqlite` (`DatabaseSync`) in WAL mode with zero external dependencies; caches multi-year OHLCV for the whole brain universe, stores every experiment and lesson, and holds the `research_queue` + `bot_entities` tables. Tuned with large page cache, mmap, memory temp store and `PRAGMA optimize` / WAL checkpoints. Exposed at `/api/brain-db` and `/api/bot-entities` |
| Inner Brain Continuous Lab & Bot Entities | `src/bot_entity_engine.mjs`, `brain_cycle.mjs` | Runs on every 24/7 local cycle: warms the candle warehouse, tests the highest-UCB queued strategies on real candles (locked 25% holdout + ±15% stability + 7-gate proof), **trashes** failures with adaptive cooldown (12h → 36h → 72h), **uploads** each graduate as a Bot Entity with its own **$10,000 case and a $100,000 goal** (equity re-measured every step; goal = graduated, −30% floor = trashed), and **heals failing desks** by re-evolving their strategy over the brain's top alternatives — or retires them as proved unprofitable |
| Bot Code Exporters | `src/platforms.js` | Generates runnable strategies for Freqtrade, Jesse, OctoBot, Superalgos, TradingView Pine Script, and JSON |
| Edge Backend & Cron | `cloudflare/worker.js`, `wrangler.toml` | Cloudflare Workers + D1 SQL state persistence + Workers AI + 15-minute autonomous Cron Triggers (`*/15 * * * *`) |

---

## Hard Execution Model & Promotion Gate

Every measured number comes from one engine (`src/backtest.js` + `src/measure.js`):

- **Next-bar fill.** Signal on bar close, fill at the next bar's open, gap-through stops. Evidence from the naive same-bar engine is marked stale and cannot back a live bot (`src/execution_model.js`).
- **Per-venue costs** (`src/fee_schedule.js`). Equities pay a per-share commission with a per-order minimum; crypto pays maker/taker plus funding every 8 hours; MT5 pays pip spread, commission per lot, daily swap and a triple charge on Wednesday. Market impact is charged against the asset's real dollar volume, not a hard-coded 1,000,000 units. Profit targets are maker exits with no slippage.
- **One promotion gate** (`src/promotion_gate.js`). A bot promotes only when its net return after fees beats buy-and-hold of the same symbol, its frozen holdout is positive, and the proof and truth audit passed.
- **Frozen holdout** (`src/holdout.js`). The last 15% of bars is never used by a search, with a 20-bar gap before it; walk-forward folds keep the same gap (`src/stats.js`).
- **Nostro is not an investment account** (`src/nostro_book.js`). A challenge book is scored on target, available trades, best-trade share and time to target. The investment route is the daily book in shadow against IBKR/Alpaca and Bybit/Binance until order-to-fill agreement is stable.
- **Order engine outside the browser** (`src/order_engine.js`). Intent → submitted → acknowledged → partial → filled / rejected, with a broker order id, reconciliation against the real position, and a kill switch that closes positions. An unmeasured bot is blocked by default (`src/bot_live_policy.js`).
- **Growth policy** (`src/growth_policy.js`). Fractional capped Kelly, a dollar heat cap for the book, and a stop rule when live expectancy falls below the round-trip cost.

Run the focused checks with `npm run test:hardening`.

## Research & Promotion Pipeline

1. **Discovery:** Scans market feeds, sentiment indicators, and public strategy repositories.
2. **Backtest (70/30 IS/OOS):** Evaluates candidates with multi-component execution fees (maker/taker fees, bid-ask spread, and volatility-adjusted square-root impact cost).
3. **Optimization:** Searches parameter neighborhoods seeded from the incumbent champion to prevent regression.
4. **Statistical Hardening:** Runs 4-window walk-forward re-optimization, Monte Carlo trade-sequence bootstrapping, and ±15% parameter perturbation tests to compute a `0–100` robustness score.
5. **Risk Gates & Versioning:** Candidates clearing return, trade-count, profit-factor, drawdown, and OOS thresholds promote to a new semantic version (`v1.N`) with exported bot artifacts.
6. **Dry-Run & Paper Trading:** Validates promoted strategies across consecutive paper cycles before tracking simulated live positions.

---

## Tech Stack

- **Frontend:** Zero-build ES Modules web dashboard, TradingView `lightweight-charts`, WebLLM (WebGPU), PWA manifest, Capacitor mobile packaging (`capacitor.config.json`)
- **Edge & Cloud:** Cloudflare Workers + Static Assets, Cloudflare D1, Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), Cron Triggers, optional Supabase sync
- **Automation & Runners:** Node.js autonomous runner (`runner/run.mjs`), GitHub Actions 24/7 workflows (`.github/workflows/firm.yml`, `cloudflare.yml`), Docker & Docker Compose

---

## Local Development

The core web dashboard runs directly with zero build step:

```bash
# Serve the web dashboard locally
python3 -m http.server 8080

# Or run with the Node Base Server
npm install
npm run base-server

# Run autonomous research cycles via CLI
npm run firm          # Standard cycle across all 5 desks
npm run firm:deep     # Deep calibration cycle
```

### Local Cloudflare Edge Simulation

```bash
cp .dev.vars.example .dev.vars
npm run cf:dev
```

---

## Deployment (Cloudflare Workers + D1)

```bash
npx wrangler d1 create alta-db
npm run cf:d1:init
npm run cf:deploy
```

Optional provider secrets can be configured via `npx wrangler secret put` or GitHub Actions Secrets (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`). Without external keys, the platform runs using **Cloudflare Workers AI** or **in-browser WebLLM / deterministic rule-based mode**.

---

## License

This project is licensed under the [MIT License](./LICENSE).
