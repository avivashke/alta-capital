---
name: alta-research-proposals
description: Draft research candidate hypotheses for Alta Capital into a proposals folder, in Alta's pre-registration format, as gated candidates only. Use when asked to research a trading idea, formalise a hypothesis for Alta, or prepare a candidate for Alta's proof pipeline. Proposals never enter the pipeline automatically and promotion gates are unchanged.
---

# Alta Research Proposals — Draft Candidates, Never Auto-Promoted

OpenClaw may help Alta's research by drafting **candidate hypotheses** as
files. A proposal is a document, nothing more: it enters Alta's proof
pipeline only if Aviv (through Muse) picks it up, pre-registers it and runs
it through the unchanged gates (backtest gate → placebo/FDR → forward ledger
→ promotion gate). Writing a proposal changes nothing in Alta.

## Where proposals go

```
~/alta-capital/openclaw-proposals/hypotheses/
```

One file per hypothesis, named `YYYY-MM-DD-<short-slug>.md`. Never write
anywhere else in the Alta tree, and never edit the strategy registry, any
ledger, or the Alta database.

## Required format (Alta pre-registration style)

Every proposal file must contain:

1. **Hypothesis** — one falsifiable sentence: instrument, timeframe, signal,
   expected edge.
2. **Mechanism** — why the edge should exist (not just that a backtest liked it).
3. **Spec** — entry, exit, stop-loss and take-profit construction (Alta's
   rule: every position carries strategy-built SL/TP from opening; a method
   whose stop *is* its exit must say so explicitly instead of inventing a TP).
4. **Gate class** — `short_term` (judged on net profit after friction +
   placebo + FDR) or `swing/gann` (hit ≥ 0.70, net > 0 after friction,
   placebo p ≤ 0.05, BH q ≤ 0.05, n ≥ 30).
5. **Data plan** — source, history length, closed bars only; synthetic data
   is refused by Alta's pipeline, so say how real data is obtained.
6. **Falsification** — what result kills the idea.
7. **Status line** — `status: PROPOSAL — gated candidate, not pre-registered, not tested`.

## Grounding

Before drafting, read the current state with the `alta-status` skill
(registry + ledgers) so the proposal does not duplicate an existing or
already-failed entity. If it resembles a failed one, name the failed entity
and state what is genuinely different — parameter tweaks of a failed spec do
not count as new.

## Hard boundaries

- No Alta database writes, no registry edits, no service restarts, no code
  changes to Alta (code ideas belong to the `alta-code-review` skill).
- No live trading, no paper trades, no position changes — proposals only.
- Never claim a proposal is tested, approved or promoted. It is a draft for
  Aviv's gate, full stop.
