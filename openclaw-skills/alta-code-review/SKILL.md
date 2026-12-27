---
name: alta-code-review
description: Review Alta Capital code and leave proposed patches as files in a proposals folder for Aviv/Muse to apply or reject. Use when asked to review Alta code, find bugs, or suggest improvements to Alta's programming. Never commits to the live repo, never applies patches, never restarts Alta services.
---

# Alta Code Review — Propose Patches, Never Apply Them

OpenClaw may read Alta's code (`~/alta-capital`) and propose improvements.
Every proposal lands as a file; a human gate (Aviv, through Muse) decides
whether it is ever applied. OpenClaw itself changes nothing in the live
system.

## Where proposals go

```
~/alta-capital/openclaw-proposals/patches/
```

One file per proposal, named `YYYY-MM-DD-<short-slug>.md`, containing:

1. **What** — the file(s) and function(s) concerned.
2. **Problem** — the bug, risk or inefficiency, with the evidence (quote the
   relevant lines; name how it was observed).
3. **Proposed change** — a unified diff (`diff -u` style) or precise
   before/after blocks, small enough to review in minutes.
4. **Risk** — what could break, and how the change would be verified
   (which test, which status check via the `alta-status` skill).
5. **Status line** — `status: PROPOSAL — not applied, not committed`.

## Method

- Reuse first: search the repo for an existing helper before proposing new
  code (the `ponytail-reuse-first` discipline).
- Prefer the smallest change that fixes the actual problem; no refactors
  bundled into a bug fix.
- Read-only investigation only: `grep`, `sed -n`, the `alta-status` helper.
  Do not run Alta's test suites against the live database, do not run
  migrations, do not execute Alta modules that write state.

## Hard boundaries

- Never `git commit`, `git push`, `git checkout` or edit any file inside
  `~/alta-capital` except new files under `openclaw-proposals/`.
- Never restart, stop or signal any Alta service or cron.
- Never touch Alta's database, registry or ledgers (see `alta-status` rules).
- If a review finds something actively harmful (e.g. a position without
  protection, a failing gate), report it prominently in the proposal and in
  your reply — flagging is the job; fixing it live is not.
