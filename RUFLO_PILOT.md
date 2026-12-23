# Ruflo pilot — dev-only guardrails (branch `ruflo-pilot`)

Ruflo (`npx ruflo@latest`, v3.88.1) is installed on this branch as **development tooling only**.
It exists to test persistent cross-session memory and swarm coordination for development agents
(Cline / Antigravity / Claude Code). It must never run or change the trading system.

## Hard limits

- **Never touch the paper-trading runtime or data:** no edits to `server.mjs`, `brain_cycle.mjs`,
  `src/gann_whatsapp_vip_desk.js`, `src/forward_*`, paper desks, `src/gann_gate*`, or any trading logic.
- **Never write to the SQLite DB:** do not open `data/alta.db`, `data/db.json`, or any `data/*.db` for writing.
  Ruflo's memory store is `.swarm/memory.db` (dev handoff memory only), not the Alta DB.
- **Never start, stop, restart or deploy anything:** no base server, no Cloudflare deploy, no cron changes.
- **No paid models or credits:** do not use Anthropic/OpenAI/Google keys through Ruflo. The pilot uses
  the local Ollama endpoint (`http://127.0.0.1:11434`, model `qwen3:4b-instruct-2507-q4_K_M`) only.
  The OpenAI key visible in the environment (`OPENAI_API_KEY`) must not be used by Ruflo hooks/workflows.
- **No secrets in memory or docs.** Ruflo memory is plain SQLite; never store `.env` values or tokens.
- Commit only Ruflo scaffolding files on `ruflo-pilot`. Do not merge to `main` or deploy from this branch.

## What was installed

- `npx ruflo@latest init` → `.claude/` (agents, commands, helpers, skills, settings.json), `.claude-flow/`
  (config, data, logs, metrics, agents, workflows), `CLAUDE.md`, `.mcp.json`, `.swarm/` (runtime memory DB).
- `npx ruflo@latest init --antigravity` → `.agents/hooks.json`, `.agents/ruflo/ruflo-hook.cjs`,
  `.agents/rules/ruflo.md`, `.agents/skills/*`.
- `npx ruflo@latest doctor --fix` → 26 passed, 10 warnings (optional components only; see pilot report).
- `.gitignore` adds Ruflo runtime data ignores (`.claude-flow/data|logs|sessions`, `.env.*.local`, `.swarm/`).

## Memory and coordination

- Memory: `npx ruflo@latest memory store -k <key> --value <text>` and
  `npx ruflo@latest memory retrieve -k <key>` / `memory search -q <query>`.
  Store lives in `.swarm/memory.db`; local developers can recall handoffs across separate sessions.
- Tasks: `npx ruflo@latest task create ...`, `task list`, `task status <id>`.
- Swarm: `npx ruflo@latest swarm init --v3-mode` then `swarm start -o "<objective>" -s development`.
  Note: `swarm start` only writes coordination state. Actual agent execution needs Claude Code
  (`claude -p` / `hive-mind spawn --claude`), which may use a paid Anthropic account. On this pilot
  the worker step is done with local Ollama and the result is written back to Ruflo memory.
- MCP: `.mcp.json` defines the `claude-flow` server (`cmd /c npx -y ruflo@3.88.1 mcp start`); Antigravity
  can register it with `agy mcp add ruflo -- cmd /c npx -y ruflo@3.88.1 mcp start`.
