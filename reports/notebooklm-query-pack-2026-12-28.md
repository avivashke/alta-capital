# NotebookLM Live Query Pack — 2026-12-28

**Purpose:** One live pull against the existing NotebookLM notebook **"שוק ההון"** to confirm or kill the core rule definitions of the 5 candidate pre-registrations drafted this morning (`reports/notebooklm-candidates-2026-12-28/`). The drafts were written from repo-staged formulas because the automated browser could not sign in to Google; these questions extract the verbatim source wording the drafts could not see.

- **Target notebook (existing only — NEVER create a new notebook):** https://notebook.google.com/notebook/12d10038-a14a-41a6-83d9-668e373a9599
- **Mode:** `paperOnly=true` | `promotionAllowed=false` | `queueAllowed=false`. Research only — no trading code, gates, services or DB touched by this pack.
- **Drafts covered:** `nlm_5d9bac2e_1` MSJ-SQ9-TIME-PRICE-SQUARE · `nlm_5d9bac2e_2` JENKINS-ABC-45DEG-INTERSECTION · `nlm_5d9bac2e_3` GANN-TWOPOINT-SQ9-EIGHTHS · `nlm_5d9bac2e_4` IC3-1D-BOLL-RSI-WIDER-TP · `nlm_5d9bac2e_5` STACKED-LADDER-BE-COOLDOWN

## Run protocol (read first)

1. Open the notebook URL above in the signed-in browser pane. Do not create a new notebook.
2. Paste the **grounding instruction** (below) as the first message.
3. Ask the questions **one at a time, in order**, waiting for each answer before the next.
4. Save every answer **verbatim, with its citations**, to `research/notebooklm/inbox/notebooklm-answers-2026-12-28.md`.
5. After the pull, mark each draft definition in the verdict table at the bottom of the answers file: **CONFIRMED** (source states it as codified), **KILLED** (source states something different — the draft must be rewritten as a new pre-registration or closed, never silently re-tuned), or **NOT STATED** (the notebook's sources are silent — the definition stays an Alta-side convention and the draft stands or falls on its backtest alone).

**Grounding instruction (paste first):**

> Answer ONLY from the sources in this notebook. For every claim, quote the exact wording and name the source it comes from. If the sources do not state something, reply "Not stated in the sources" for that part instead of using outside knowledge.

---

## 1. MSJ-SQ9-TIME-PRICE-SQUARE (`nlm_5d9bac2e_1`)

Codified from repo formulas: time square-out at `round(sqrt(P0/S) × 0.71 × m)` trading bars, `m ∈ {0.5, 1, 2}`, ±2 bars; price scaled by `S = 10^(floor(log10(P0)) − 2)` before the square root; cardinal levels at 90°/180°/270°/360° only; entry requires a reversal close across the level.

**Q1.1 — The time square-out formula and its constant.**
In Jenkins' "Day Trading For 50 Years" and "Michael S Jenkins Explains Gann's Time and Price Squared", what exact formula does Jenkins give for the number of bars or days at which time and price "square out" from a pivot price? Quote the formula verbatim, including any constant (such as 0.71 or 1/√2), any set of multipliers (such as 0.5×, 1×, 2×), and whether the count is in trading bars or calendar days. Name the source for each part.

**Q1.2 — Price scaling before the square root.**
Does Jenkins instruct scaling the price before taking its square root for the Square of 9 — for example dividing a price such as 4500 by 100 or 1000? Quote his rule for choosing the scale verbatim and name the source. If he works from the raw unscaled price, say so explicitly.

**Q1.3 — Which degrees matter, and is confirmation required?**
Which Square-of-9 angles does Jenkins identify as the important support/resistance degrees — 90°, 180°, 270°, 360° only, or also 45°, 135°, 225°, 315°? And when price reaches such a level at a square-out time, does he require a reversal or confirmation signal before trading, or trade the touch itself? Quote verbatim and name the source for each part.

## 2. JENKINS-ABC-45DEG-INTERSECTION (`nlm_5d9bac2e_2`)

Codified from repo formulas: the "45°" slope is the A→B leg's own slope `s = R_AB / (t_B − t_A)`; point C valid on a 38.2%–78.6% retracement; targets projected from C at 50% / 100% / 161.8% of `R_AB`; entry timed by the intersection of the counter-diagonal from B with the 50% level.

**Q2.1 — What makes a line 45°? (the draft's most fragile definition)**
How does Jenkins define a 45-degree line: what price scale makes a line 45° — for example 1 price unit per 1 time unit, or a stated number of points per day/bar for each market? Quote his definition verbatim and name the source. Does he ever define the 45° line's slope as simply the slope of the preceding A→B price leg itself?

**Q2.2 — Retracement convention for point C.**
In Jenkins' A-B-C wave construction, what retracement levels of the A→B leg does he use to locate or validate point C — Fibonacci ratios (38.2%, 61.8%, 78.6%), Gann eighths (3/8, 1/2, 5/8, 2/3), or other stated fractions? Quote verbatim and name the source.

**Q2.3 — Harmonic projections and the intersection entry.**
Does Jenkins project targets from point C using harmonic fractions of the A→B range (50%, 100%, 161.8%), and does he use the time at which a diagonal drawn from B intersects a horizontal price level as an entry trigger? Quote the exact construction he describes verbatim and name the source. If he does not describe this construction, say so explicitly.

## 3. GANN-TWOPOINT-SQ9-EIGHTHS (`nlm_5d9bac2e_3`)

Codified from repo formulas: Sq9 levels computed from BOTH the swing high (downward, 45° steps) and the swing low (upward, 45° steps) and merged; "strong" range eighths = 1/3, 3/8, 4/8, 5/8, 2/3; entries only in the direction of the last swing and EMA(200).

**Q3.1 — One anchor or two?**
In "wdgannbook_copy" and the other Gann sources in this notebook, does Gann calculate Square-of-9 price levels from BOTH a swing high (downward) and a swing low (upward) and combine them, or from a single pivot only? What degree steps does he use — 45° steps, or 90° cardinal steps only? Quote verbatim and name the source.

**Q3.2 — Which range divisions are "strong"?**
Which divisions of a price range does Gann call the strongest or most important — specifically, does he single out 3/8, 1/2 (50%) and 5/8, and does he include 1/3 and 2/3 in the same range-division system? Which single level does he call the most important (for example the 50% level, the middle of the range)? Quote verbatim and name the source.

**Q3.3 — Gann's trend condition at these levels.**
Does Gann state a trend condition for trading at range-division or Square-of-9 levels — for example buying support levels only when the trend is up, or treating a hold/break of the 50% level as the trend signal? Quote the rule verbatim and name the source.

## 4. IC3-1D-BOLL-RSI-WIDER-TP (`nlm_5d9bac2e_4`)

Note: this draft is an empirical Alta follow-up (the 4h IC3 timing edge), not a doctrine rule. The notebook can only settle whether any of its sources state indicator parameters; silence leaves the draft purely empirical.

**Q4.1 — Bollinger Band parameters in the sources.**
Do any sources in this notebook state specific Bollinger Band settings (period and number of standard deviations) or a rule for buying when price closes back inside the lower band? Quote any stated parameters verbatim and name the source. If no source discusses Bollinger Bands, say so explicitly.

**Q4.2 — RSI parameters and turn-up rules in the sources.**
Do any sources state RSI parameters or entry rules — a period (for example 14), an oversold threshold (for example below 40 or below 30), or a "turning up" condition? Quote verbatim and name the source. If not stated, say so explicitly.

## 5. STACKED-LADDER-BE-COOLDOWN (`nlm_5d9bac2e_5`)

Note: this draft codifies a position-management overlay (tranches at 1R / 2R / 3.5R, stop to breakeven after the first target, 5-bar cooldown after a breakeven stop-out) from an outbox video note whose entry signal was undisclosed. These questions check whether the notebook's Gann/Jenkins sources state any of these management rules directly.

**Q5.1 — Moving the stop to breakeven.**
Do any sources in this notebook state a rule for moving the stop-loss to breakeven after a stated amount of profit — and if so, after how much profit (a fixed number of points, a fraction of the range, or a multiple of the initial risk)? Quote verbatim and name the source. If not stated, say so explicitly.

**Q5.2 — Taking profits in parts.**
Do any sources describe taking profits in parts — scaling out at successive targets, or dividing a position into portions with different exit levels? Quote the exact scheme (how many parts, at what levels) verbatim and name the source. If not stated, say so explicitly.

**Q5.3 — Cooling-off after a stop-out.**
Do any sources state a waiting or cooling-off rule after a stopped-out trade before taking the next trade in the same direction or market? Quote verbatim and name the source. If not stated, say so explicitly.
