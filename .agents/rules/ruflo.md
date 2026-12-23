---
description: Ruflo in this project — memory, swarms and learning hooks; how to reach its MCP tools
---

# Ruflo

This project uses Ruflo (`npx ruflo@latest`) for multi-agent coordination,
memory and learning. Ruflo coordinates; you still do the work with your own
tools.

- **Hooks**: `.agents/hooks.json` (hook set `ruflo`) records shell commands,
  file edits and session ends so Ruflo can learn routing and patterns. The
  hooks never block a tool call.
- **MCP tools**: when the `ruflo` MCP server is registered (`agy mcp list`),
  use `memory_search` / `memory_store` before and after non-trivial work,
  `hooks_route` to pick an agent type, and `swarm_init` / `agent_spawn` for
  multi-agent tasks. Register it with:
  `agy mcp add ruflo -- cmd /c npx -y ruflo@3.88.1 mcp start`
- **CLI**: everything is also available as `npx ruflo@latest <command>`
  (`memory search -q "…"`, `swarm init`, `doctor`).
