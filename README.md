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
| Multi-Provider LLM Pool | `src/advisor.js`, `src/llm.js`, `src/webllm.js` | LRU key pool across Cloudflare Workers AI, Groq, Gemini, OpenRouter, Anthropic, OpenAI, Ollama, and **in-browser WebGPU WebLLM**, with automatic `429` exponential backoff and local rule-based fallback |
| Bot Code Exporters | `src/platforms.js` | Generates runnable strategies for Freqtrade, Jesse, OctoBot, Superalgos, TradingView Pine Script, and JSON |
| Edge Backend & Cron | `cloudflare/worker.js`, `wrangler.toml` | Cloudflare Workers + D1 SQL state persistence + Workers AI + 15-minute autonomous Cron Triggers (`*/15 * * * *`) |

---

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
