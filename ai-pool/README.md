# AI Pool

- **Live Remote URL**: `https://ai-pool.avivashke95.workers.dev` (protected by PBKDF2 admin auth; unauthenticated `/api/*` returns `401`)

Aviv's internal **Freebuff / Antigravity-style dev environment** running on his ASUS (`aviv-ashkenazi-zero-mars`) with an optional authenticated **Cloudflare Workers + D1 remote UI** so Aviv can queue tasks, inspect live logs, review diffs, and approve/merge from anywhere.

## Stack Choice
- **ASUS Local Engine**: **Node.js 24 ESM** + built-in **`node:sqlite`** (WAL) + **`node:test`** (zero external npm dependencies).
- **Remote Control Plane**: **Cloudflare Workers + D1** (`cloudflare/worker.mjs`, `cloudflare/schema.sql`), PBKDF2-SHA256 admin session auth (`HttpOnly` cookie) + separate `AI_POOL_WORKER_TOKEN` for the outbound ASUS worker.

## Architecture

```
Remote Browser (anywhere)
  └── HTTPS + Session Cookie ──> Cloudflare Worker + D1 (cloudflare/worker.mjs)
                                     ▲
                                     │ Outbound HTTPS long-poll + Bearer AI_POOL_WORKER_TOKEN
                                     │ (no inbound ports opened on ASUS)
ASUS Worker Agent (src/worker_agent.mjs)
  ├── Provider Registry & Router (src/registry.mjs, src/router.mjs) ──> Free APIs + local Ollama
  ├── Quota Ledger (src/ledger.mjs) ──> SQLite RPM/RPD windows, 429 cooldowns, call audit
  ├── Per-Project Context Store (src/context.mjs) ──> Summary, decisions, history
  └── Dev Execution + Approval Gate (src/dev_agent.mjs, src/sandbox.mjs, src/gate.mjs)
        ├── Isolated git worktree & branch (ai-pool/<taskId>) inside allowlisted repos
        ├── Sandboxed test runner (allowlisted executables, scrubbed env, timeouts)
        └── Hard Approval Gate: merge blocked (HTTP 409) until Aviv explicitly approves
```

## Local Setup & Commands (Windows / PowerShell)

```powershell
cd c:\Users\aviva\ai-pool
Copy-Item .env.example .env   # add any free-tier keys + remote worker settings

npm test                      # run full automated test suite
npm run pool -- status        # check provider quota & cooldowns
npm run pool -- health        # probe configured providers (GET /models)
npm run ui                    # localhost-only (127.0.0.1:4173) dashboard
npm run demo                  # local end-to-end smoke demo
```

## Remote Cloudflare Deploy & ASUS Worker Runbook

### 1. Deploy Remote Control Plane (Cloudflare Workers + D1)
```powershell
cd c:\Users\aviva\ai-pool\cloudflare
npx wrangler d1 execute ai-pool-db --remote --file=schema.sql
npx wrangler secret put AI_POOL_ADMIN_PASSWORD_HASH   # or AI_POOL_ADMIN_PASSWORD
npx wrangler secret put AI_POOL_WORKER_TOKEN
npx wrangler deploy
```

### 2. Run ASUS Outbound Worker
Set these env vars in `c:\Users\aviva\ai-pool\.env` (names only):
- `AI_POOL_REMOTE_URL` — your deployed `https://ai-pool.<subdomain>.workers.dev` URL
- `AI_POOL_WORKER_TOKEN` — must match the Cloudflare Worker secret
- `AI_POOL_ALLOWED_REPOS` — semicolon-separated list of repo paths on the ASUS that the worker is allowed to edit

Start interactively or install as a Windows logon Scheduled Task:
```powershell
# Interactive
cd c:\Users\aviva\ai-pool
npm run worker

# Or with auto-restart wrapper
powershell -ExecutionPolicy Bypass -File .\scripts\start-worker.ps1

# Or install Windows Scheduled Task (runs at logon)
powershell -ExecutionPolicy Bypass -File .\scripts\install-worker-task.ps1
```

### 3. Connect Remotely
Open `AI_POOL_REMOTE_URL` in any browser, sign in with your admin password, verify the **ASUS Online** badge, choose a project/repo and model pool, submit a prompt, watch live logs, and review/approve/merge diffs.

## Provider Catalog (Free Daily Quotas & Coding Models)

| Provider | Free Tier Quota (RPM / RPD) | Coding Models | Base URL (OpenAI-compatible) | Env Var Name(s) |
| :--- | :--- | :--- | :--- | :--- |
| **Ollama (local)** | Unlimited (local CPU/GPU) | `qwen3:4b-instruct-2507-q4_K_M`, `qwen2.5:7b` | `http://127.0.0.1:11434/v1` | `OLLAMA_BASE_URL` |
| **Groq** | 30 RPM / ~1,000 RPD per model | `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` |
| **Cerebras** | 30 RPM / 14,400 RPD per model | `qwen-3-32b`, `llama-3.3-70b` | `https://api.cerebras.ai/v1` | `CEREBRAS_API_KEY` |
| **Google Gemini** | 15 RPM / 500 RPD per model | `gemini-3.5-flash-lite` | `https://generativelanguage.googleapis.com/v1beta/openai` | `GEMINI_API_KEY` / `GOOGLE_API_KEY` |
| **SambaNova** | 20 RPM / 1,000 RPD per model | `DeepSeek-V3-0324`, `Qwen3-32B`, `Meta-Llama-3.3-70B-Instruct` | `https://api.sambanova.ai/v1` | `SAMBANOVA_API_KEY` |
| **GitHub Models** | 15 RPM / 150 RPD per model | `openai/gpt-4.1-mini`, `deepseek/DeepSeek-V3-0324` | `https://models.github.ai/inference` | `GITHUB_MODELS_TOKEN` / `GITHUB_TOKEN` |
| **NVIDIA NIM** | 40 RPM / ~1,000 RPD | `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3-ultra-550b-a55b` | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` |
| **OpenRouter** | 20 RPM / 50 RPD (free models) | `openrouter/free` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| **Mistral** | 5 RPM / 300 RPD | `open-mistral-nemo` | `https://api.mistral.ai/v1` | `MISTRAL_API_KEY` |
| **Z.AI (GLM)** | 10 RPM / 200 RPD | `glm-4.5-flash` | `https://api.z.ai/api/paas/v4` | `ZAI_API_KEY` |
| **Cloudflare Workers AI** | 10,000 Neurons/day (~200 RPD) | `@cf/qwen/qwen2.5-coder-32b-instruct`, `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | `https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1` | `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` |
| **Cohere (Trial)** | 20 RPM / 1,000/month (~33 RPD) | `command-r-plus-08-2024` | `https://api.cohere.ai/compatibility/v1` | `COHERE_API_KEY` |
| **Hugging Face Router** | BYO key / PRO ($2/mo credits) | `Qwen/Qwen2.5-72B-Instruct` | `https://router.huggingface.co/v1` | `HF_TOKEN` / `HUGGINGFACE_API_KEY` |
| **Together AI / DeepSeek** | No ongoing free daily tier (existing credits only) | `Llama-3.3-70B-Instruct-Turbo`, `deepseek-chat` | `https://api.together.xyz/v1` / `https://api.deepseek.com/v1` | `TOGETHER_API_KEY` / `DEEPSEEK_API_KEY` |

## WebLLM (In-Browser WebGPU) & Legitimate Web AI Services
- **WebLLM (MLC WebGPU)**: Built into the remote UI (`Llama-3.2-1B` ~0.9 GB, `Qwen2.5-1.5B` ~1.1 GB, `Qwen2.5-Coder-3B` ~2.0 GB, `Phi-3.5-mini` ~2.2 GB). Requires a WebGPU-capable browser (Chrome/Edge 113+ with GPU). Zero API keys or cost; falls back gracefully to ASUS/cloud workers if WebGPU is unavailable.
- **Legitimate Manual Web AI Handoffs (No Scraping / No UI Automation)**:
  - **Hugging Face Chat** (`https://huggingface.co/chat/`): Free open-weight chat; manual copy-prompt + open link (HF account sign-in; terms prohibit automated UI scraping).
  - **Google AI Studio** (`https://aistudio.google.com/`): Free Gemini web workbench; manual copy-prompt + open link (Google account sign-in; or use `GEMINI_API_KEY` for API).
  - **GitHub Models Playground** (`https://github.com/marketplace/models`): Free model playground; manual copy-prompt + open link (GitHub sign-in; or use `GITHUB_MODELS_TOKEN` for API).
  - **Excluded**: ChatGPT, Claude, Perplexity, and Poe web UIs are excluded from automation/embedding because their terms prohibit headless scraping/automation or unauthorized framing.

## Enrolling Additional Worker Machines
In the remote UI under **Workers Pool & Enrolment**, enter a worker name (e.g. `desktop-win`) and click **Generate Worker Token**. Copy the generated `AI_POOL_REMOTE_URL`, `AI_POOL_WORKER_ID`, `AI_POOL_WORKER_TOKEN`, and `AI_POOL_ALLOWED_REPOS` into that machine's `.env` and run `npm run worker`.

## Smart Worker Handoff & Lease Locks
- **Handoff Bundles** (`src/handoff.mjs`): Before rotating or finishing, workers write a redacted versioned handoff (`HANDOFF.json` + `HANDOFF.md` in the worktree, plus local `pool.db` and Cloudflare D1 `handoffs`) capturing goal, state, decisions, files changed, diff, test results, next step, git refs, and provider/quota state.
- **Lease Locks**: Tasks and file sets use lease-based locks (`owner_worker_id`, `fencing_token`, `expires_at`). Overlapping edits return `409 LOCK_CONFLICT`; stale locks can only be taken over after expiry or explicit Aviv approval in the UI, and takeover automatically loads the latest handoff bundle.

## Env Var Names Supported
- Local & Router: `OLLAMA_BASE_URL`, `ALTA_CLOUD_LLM_URL`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `SAMBANOVA_API_KEY`, `GITHUB_MODELS_TOKEN`, `GITHUB_TOKEN`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `ZAI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `COHERE_API_KEY`, `HF_TOKEN`, `HUGGINGFACE_API_KEY`, `TOGETHER_API_KEY`, `DEEPSEEK_API_KEY` (append `_2`..`_9` for multi-key rotation)
- Overrides: `AI_POOL_DATA_DIR`, `AI_POOL_DB`, `AI_POOL_DISABLE_<PROVIDER>`
- Remote & ASUS Worker: `AI_POOL_REMOTE_URL`, `AI_POOL_WORKER_ID`, `AI_POOL_WORKER_TOKEN`, `AI_POOL_ALLOWED_REPOS`, `AI_POOL_ADMIN_PASSWORD_HASH`, `AI_POOL_ADMIN_PASSWORD`, `CF_ACCESS_ALLOWED_EMAIL`
