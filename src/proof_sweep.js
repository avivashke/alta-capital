// Autonomous profit-proof sweep.
//
// The research view no longer waits for a human to press "פתח בוט והוכח רווחיות"
// on each idea: this module walks every bot in the book, proves each one on the
// deepest real history of its own asset and timeframe, opens bots for the YouTube
// blueprints that have none yet, promotes what passes and demotes what does not.
// It is safe to call from the UI (on mount), from the autopilot tick and from the
// base server: every entry point shares one in-flight guard and one cooldown.

import { store } from './store.js';
import { syncLiveLabel } from './research_book.js';
import {
  measureDesk,
  commitDeskMeasurement,
  measurementIsCurrent,
  hasParams,
  deskProofRow,
  proofSummary,
  cfgForDesk,
  paramsHash,
  deskCagr,
  completePendingProof,
} from './measure.js';
import {
  runDeskCycle,
  spawnDedicatedStrategyBot,
  promoteDryRuns,
  firmBusy,
  gateSettings,
  isBacktestProfitableAfterFeesAndTax,
  LIVE_RISK,
} from './firm.js';
import { optimize, detectMarketRegime, repairParams, sampleParams } from './optimizer.js';
import { getCandles } from './market.js';
import { passesGates } from './backtest.js';
import { BACKTEST_HISTORY } from './config.js';
import { STRATEGIES } from './strategies.js';
import { getBacktestGateVerdict, strictBacktestGateVerdict } from './layers.js';

export const AUTO_PROOF_INTERVAL_MS = 5 * 60 * 1000;
const MAX_YOUTUBE_BOTS = 8;
const OPEN_PER_SWEEP = 2;

/** Live progress for the research card (not persisted). */
export const sweepRuntime = {
  running: false,
  index: 0,
  total: 0,
  current: '',
  note: '',
  startedAt: null,
  finishedAt: null,
  last: [],
};

let running = false;

/** Waits for the autopilot cycle lock instead of starving the parameter step. */
async function waitForIdle(maxMs = 20000) {
  const startedAt = Date.now();
  while (firmBusy() && Date.now() - startedAt < maxMs) {
    await new Promise((r) => setTimeout(r, 400));
  }
  return !firmBusy();
}

export function proofLedger(state = store.state) {
  return proofSummary(state.desks || [], state.settings || {});
}

/** 'params' = the bot has no parameters yet, 'measure' = prove what it has. */
export function deskProofAction(desk) {
  if (!desk || desk.status === 'retired') return null;
  if (!hasParams(desk) || !desk.strategyId) return 'params';
  if (!measurementIsCurrent(desk) || !desk.deepProof) return 'measure';
  return null;
}

export function proofPlan(state = store.state) {
  const pending = (state.desks || [])
    .map((desk) => ({ deskId: desk.id, action: deskProofAction(desk) }))
    .filter((s) => s.action);

  const openable = [];
  const blueprints = Array.isArray(state.youtubeScout?.blueprints) ? state.youtubeScout.blueprints : [];
  if (state.settings?.autoProof !== false && blueprints.length) {
    const ytCount = (state.desks || []).filter((d) => d.source === 'youtube_scout').length;
    for (const bp of blueprints) {
      if (ytCount + openable.length >= MAX_YOUTUBE_BOTS) break;
      if (!bp?.deskId) continue;
      if ((state.desks || []).some((d) => d.id === bp.deskId)) continue;
      openable.push(bp);
    }
  }
  return { pending, openable };
}

function pushResult(entry) {
  sweepRuntime.last = [entry, ...sweepRuntime.last].slice(0, 40);
}

/**
 * One bounded batch of the sweep. Returns how much work is still queued so the
 * caller can continue immediately (UI) or wait for the next tick (autopilot).
 */
export async function runProofSweep({ max = 6, force = false } = {}) {
  if (running) return { ok: false, reason: 'running' };
  if (store.state.settings?.autoProof === false && !force) return { ok: false, reason: 'disabled' };
  running = true;
  sweepRuntime.running = true;
  sweepRuntime.startedAt = Date.now();
  sweepRuntime.index = 0;
  sweepRuntime.note = 'מתכנן סבב הוכחה';
  try {
    const state = store.state;

    // 1. Open bots for blueprints that never had one — no click required.
    const opened = [];
    for (const bp of proofPlan(state).openable.slice(0, OPEN_PER_SWEEP)) {
      try {
        const res = await spawnDedicatedStrategyBot(bp, { runNow: false });
        if (res?.desk) {
          opened.push(res.desk.id);
          pushResult({ id: res.desk.id, label: res.desk.label, action: 'open', verdict: 'נפתח בוט' });
        }
      } catch (err) {
        console.warn('[proof-sweep] open', err.message);
      }
    }
    if (opened.length) {
      state.proofSweep = {
        ...(state.proofSweep || {}),
        openedAt: Date.now(),
        openedTotal: ((state.proofSweep?.openedTotal) || 0) + opened.length,
      };
      store.save(true);
    }

    // 2. Prove the bots that need it, one at a time, on real candles.
    const queue = proofPlan(state).pending;
    const batch = queue.slice(0, Math.max(1, max));
    sweepRuntime.total = queue.length;
    const results = [];
    for (const step of batch) {
      const desk = (state.desks || []).find((d) => d.id === step.deskId);
      if (!desk) continue;
      if (step.action === 'params' && !(await waitForIdle())) {
        sweepRuntime.note = 'מנוע האוטופיילוט באמצע מחזור — אמשיך בסבב הבא';
        continue;
      }
      sweepRuntime.index += 1;
      sweepRuntime.current = `${desk.label} · ${desk.symbol} ${desk.tf}`;
      sweepRuntime.note = step.action === 'params' ? 'מחפש פרמטרים ומריץ בקטסט' : 'מוכיח רווחיות על ההיסטוריה המלאה';
      try {
        if (step.action === 'params') {
          await runDeskCycle(desk, { focus: true, deep: false });
        } else {
          const pairTf = desk.tf || '4h';
        const fetched = await getCandles(desk.symbol, pairTf, { limit: BACKTEST_HISTORY[pairTf] || 700, force: true }).catch(() => null);
        const shared = Array.isArray(fetched) && fetched.length ? fetched : null;
        const res = await measureDesk(desk, { settings: state.settings, force: !shared, candles: shared });
          if (res.ok) commitDeskMeasurement(desk, res.measurement);
          else {
            desk.proofStale = true;
            desk.staleReason = `המדידה לא הושלמה (${res.reason})`;
          }
        }
      } catch (err) {
        desk.proofStale = true;
        desk.staleReason = `שגיאת מדידה: ${String(err.message || err).slice(0, 120)}`;
        console.warn('[proof-sweep]', desk.id, err.message);
      }
      const row = deskProofRow(desk);
      results.push(row);
      pushResult({ id: row.id, label: row.label, action: step.action, verdict: row.pass ? 'PASS' : (row.reasons[0] || 'VETO') });
      store.save(true);
      store.emit();
    }

    // 3. Winners go to the paper book; losers were already demoted by the commit.
    await promoteDryRuns();

    const summary = proofLedger(state);
    state.proofSweep = {
      ...(state.proofSweep || {}),
      at: Date.now(),
      proved: summary.proven,
      total: summary.total,
      remaining: proofPlan(state).pending.length,
      lastRun: results.map((r) => ({ id: r.id, pass: r.pass, trades: r.trades, reason: r.pass ? '' : (r.reasons[0] || '') })),
      summary: proofStateSummary(state),
    };
    store.save(true);
    store.emit();
    return { ok: true, measured: results.length, opened, remaining: state.proofSweep.remaining, summary };
  } finally {
    running = false;
    sweepRuntime.running = false;
    sweepRuntime.current = '';
    sweepRuntime.note = '';
    sweepRuntime.finishedAt = Date.now();
  }
}

/** The frozen numbers a round records: proven/total, capital, CAGR, drift, live. */
export function proofStateSummary(state = store.state) {
  const summary = proofSummary(state.desks || [], state.settings || {});
  const drift = proofDriftCheck(state);
  return {
    proven: summary.proven,
    total: summary.total,
    vetoed: summary.vetoed,
    unmeasured: summary.unmeasured,
    capital: summary.provenCapital,
    cagr: summary.portfolioCagr,
    trades: summary.provenTrades,
    drift: drift.issues.length,
    pendingProofs: (state.desks || []).filter((x) => x.pendingProof).length,
    live: (state.desks || []).filter((x) => x.status === 'live').length,
    heldOut: (state.desks || [])
      .filter((x) => x.status !== 'archived' && x.deepProof?.pass && !x.liveDecision?.live)
      .map((x) => ({ id: x.id, reason: x.liveDecision?.reason || 'טרם נבחן בסבב', numbers: x.liveDecision?.numbers || null })),
    at: Date.now(),
  };
}

/** True when there is unproven work and the cooldown since the last sweep passed. */
export function proofSweepDue(state = store.state) {
  if (state.settings?.autoProof === false) return false;
  const last = Number(state.proofSweep?.at || 0);
  if (Date.now() - last < AUTO_PROOF_INTERVAL_MS) return false;
  const { pending, openable } = proofPlan(state);
  return pending.length > 0 || openable.length > 0;
}

/**
 * Runs the whole proof queue in the background, batch after batch, and refreshes
 * the view as it goes. Called automatically when the research page opens.
 */
export async function autoProofSweep(ui) {
  if (running) return null;
  if (!fullRoundDue()) return null;
  try {
    await runFullProofRound({ budgetMs: 10 * 60_000, onProgress: () => ui?.refreshProgress?.() });
  } catch (err) {
    console.warn('[proof-sweep] auto', err.message);
  }
  ui?.rerender?.();
  return { ok: true };
}

/** Headless entry point for the autopilot tick / base server. */
export function runProofSweepIfDue({ max = 2 } = {}) {
  if (!proofSweepDue()) return Promise.resolve({ ok: false, reason: 'not-due' });
  return runProofSweep({ max });
}

// ---------------------------------------------------------------------------
// Full proof round: every bot measured, every failure searched through the
// research library already in the system, winners promoted. This is what runs
// in the browser, in the 24/7 server cron and in the headless CLI.
// ---------------------------------------------------------------------------

// One deep fetch per asset/timeframe per few minutes: consecutive rounds must judge
// the same bots on the same bars, and a provider hiccup must not move the numbers.
const CANDLE_TTL_MS = 10 * 60 * 1000;
const roundCandles = new Map(); // key -> { at, candles }

export const TECHNIQUE_LIBRARY = [
  'structure_pullback', 'vol_breakout', 'ema_trend', 'supertrend_adx',
  'mean_reversion_z', 'rsi_reversion', 'breakout', 'macd_swing',
  'gann_swing_sq9', 'gann_time_cycle', 'momentum', 'squeeze_breakout',
  'regime_reversion', 'ignition_continuation', 'horizon_alignment',
];

/** What the research library offers a specific bot: blueprint families first. */
export function researchLibraryFor(desk, state = store.state) {
  const out = [];
  const push = (id) => {
    if (id && STRATEGIES[id] && !out.includes(id)) out.push(id);
  };
  for (const bp of state.youtubeScout?.blueprints || []) {
    if (bp?.deskId === desk.id || bp?.symbol === desk.symbol) push(bp.strategyId);
  }
  return out;
}

/**
 * Searches REAL alternatives for a bot that failed its proof: its own family with
 * re-optimized parameters first, then the blueprint families from the research
 * library, then the technical techniques the system already implements. Each
 * alternative is judged by the same deepProof on the same candles.
 */
export async function optimizeFailedDesk(desk, { settings = store.state.settings, maxStrategies = 8, candles: provided = null } = {}) {
  const tf = desk.tf || '4h';
  const limit = BACKTEST_HISTORY[tf] || 700;
  let candles = provided && provided.length ? provided : (desk.__searchCandles || null);
  if (!candles) {
    candles = await getCandles(desk.symbol, tf, { limit, force: true }).catch(() => null);
    if (candles) desk.__searchCandles = candles;
  }
  if (!candles || candles.length < 80) return { ok: false, pass: false, reason: 'no-candles', tried: [] };

  const cfg = cfgForDesk(desk, settings);
  const regime = detectMarketRegime(candles);
  // Research memory: a family that already proved itself on this exact desk/window is
  // retried first with fresh parameters instead of being rediscovered by luck.
  const provenBefore = (desk.proofAlternatives?.tried || [])
    .filter((t) => t.pass && STRATEGIES[t.strategyId])
    .map((t) => t.strategyId);
  const pool = [
    ...provenBefore,
    desk.strategyId,
    ...(regime.recommendedFamilies || []),
    ...researchLibraryFor(desk),
    ...TECHNIQUE_LIBRARY,
  ];
  const strategies = [...new Set(pool)].filter((id) => STRATEGIES[id]).slice(0, maxStrategies);

  const tried = [];
  let winner = null;
  let best = null;
  for (const strategyId of strategies) {
    let params = null;
    try {
      const res = await optimize({ candles, strategyId, cfg, regime, rounds: 14, climb: 6 });
      params = res?.best?.params || null;
    } catch { /* fall back to a repaired sample below */ }
    if (!params) params = repairParams(strategyId, sampleParams(strategyId));

    const measurement = await measureDesk({ ...desk, strategyId, params }, { settings, candles, force: false });
    if (!measurement.ok) {
      tried.push({ strategyId, error: measurement.reason });
      continue;
    }
    const proof = measurement.measurement.deepProof;
    const row = {
      strategyId,
      params: measurement.measurement.params,
      pass: proof.pass,
      trades: proof.full.trades,
      returnPct: proof.full.returnPct,
      profitFactor: proof.full.profitFactor,
      positiveFolds: proof.positiveFolds,
      foldsRun: proof.foldsRun,
      monteCarlo: proof.monteCarlo?.probProfit ?? null,
      reasons: (proof.reasons || []).slice(0, 2),
    };
    tried.push(row);
    if (!best || row.positiveFolds > best.positiveFolds
      || (row.positiveFolds === best.positiveFolds && (row.monteCarlo || 0) > (best.monteCarlo || 0))) {
      best = { ...row, measurement: measurement.measurement };
    }
    if (proof.pass) {
      winner = measurement.measurement;
      break;
    }
  }
  desk.__searchCandles = null;

  const commit = winner || best?.measurement || null;
  if (commit) {
    const wasRetired = desk.status === 'retired';
    commitDeskMeasurement(desk, commit);
    if (winner && wasRetired) desk.status = 'dry-run';
    if (winner) {
      desk.proofAlternatives = { at: Date.now(), tried };
      desk.proofVerdict = null;
    } else {
      const top = tried.filter((t) => !t.error).sort((a, b) => b.positiveFolds - a.positiveFolds || (b.monteCarlo || 0) - (a.monteCarlo || 0))[0];
      desk.proofVerdict = {
        at: Date.now(),
        conclusion: top
          ? `נבדקו ${tried.length} חלופות (${tried.map((t) => t.strategyId).join(', ')}) — הטוב ביותר ${STRATEGIES[top.strategyId]?.label || top.strategyId}: ${top.trades} עסקאות, ${top.positiveFolds}/${top.foldsRun} חלונות חיוביים, MC ${Math.round((top.monteCarlo || 0) * 100)}% · ${top.reasons[0] || 'לא עברה את שער ההוכחה'}`
          : 'לא נמצאה חלופה שאפשר למדוד על ההיסטוריה של הנכס',
        tried,
      };
    }
  }
  return { ok: !!commit, pass: !!winner, strategyId: commit?.strategyId || null, tried, verdict: desk.proofVerdict || null };
}

/**
 * Capital follows evidence: a bot whose deep proof passed on its current setup is
 * put in the live paper book (or kept at dry-run when the live cap is reached).
 */
export async function promoteProvenDesks({ settings = store.state.settings } = {}) {
  const state = store.state;
  const s = settings || {};
  const promoted = [];
  const held = [];
  if (s.emergencyStop) return promoted;
  let liveCount = (state.desks || []).filter((d) => d.status === 'live').length;
  const candidates = (state.desks || [])
    .filter((d) => d.status !== 'archived')
    .sort((a, b) => (b.deepProof?.consistency || 0) - (a.deepProof?.consistency || 0)
      || (b.metrics?.returnPct || 0) - (a.metrics?.returnPct || 0));
  for (const desk of candidates) {
    if (!desk.deepProof?.pass || !measurementIsCurrent(desk)) continue;
    if (desk.dataWindow?.synthetic) continue; // demo data can never trade real capital
    // A desk that already trades the live book keeps its slot: this pass only fills
    // free slots and records why the others wait. Demoting here would take a proven,
    // trading bot off the book on every round.
    if (desk.status === 'live') {
      const liveNumbers = {
        oosReturn: desk.oosMetrics?.returnPct ?? null,
        returnPct: desk.metrics?.returnPct ?? null,
        trades: desk.metrics?.trades ?? null,
        profitFactor: desk.metrics?.profitFactor ?? null,
        maxDrawdownPct: desk.metrics?.maxDrawdownPct ?? null,
        folds: `${desk.deepProof.positiveFolds}/${desk.deepProof.foldsRun}`,
        mc: Math.round((desk.deepProof.monteCarlo?.probProfit || 0) * 100),
      };
      desk.liveDecision = { at: Date.now(), live: true, reason: desk.promotionReason || 'מוכח ומסחר בנייר החי', numbers: liveNumbers };
      continue;
    }
    const gates = passesGates(desk.metrics, gateSettings(desk));
    const profitable = isBacktestProfitableAfterFeesAndTax(desk.metrics, desk);
    const oosReturn = desk.oosMetrics?.returnPct ?? null;
    const oosOk = (oosReturn ?? 0) > 0;
    const gate = strictBacktestGateVerdict(await getBacktestGateVerdict({ symbol: desk.symbol, tf: desk.tf, strategyId: desk.strategyId }));
    desk.backtestGate = { ...gate, strategyId: desk.strategyId, symbol: desk.symbol, tf: desk.tf, recordedAt: Date.now() };
    // Robustness comes from the deep proof when the cycle has not scored the desk
    // yet: fold consistency + Monte Carlo are exactly the two risks it measures.
    const proofRobustness = Math.round(((desk.deepProof.consistency || 0) * 0.6
      + (desk.deepProof.monteCarlo?.probProfit || 0) * 0.4) * 100);
    const robustness = desk.assessment?.robustness ?? desk.robustness ?? proofRobustness;
    if (!desk.assessment?.robustness) desk.assessment = { ...(desk.assessment || {}), robustness, source: 'deepProof' };
    const robustOk = robustness >= (s.minRobustness ?? 50);
    const auditOk = !desk.lastAudit?.vetoed;
    const numbers = {
      oosReturn,
      returnPct: desk.metrics?.returnPct ?? null,
      trades: desk.metrics?.trades ?? null,
      profitFactor: desk.metrics?.profitFactor ?? null,
      maxDrawdownPct: desk.metrics?.maxDrawdownPct ?? null,
      folds: `${desk.deepProof.positiveFolds}/${desk.deepProof.foldsRun}`,
      mc: Math.round((desk.deepProof.monteCarlo?.probProfit || 0) * 100),
      robustness,
    };
    const blockers = [];
    if (!gate.ok) blockers.push(gate.reason || 'שער הבקטסט על היסטוריה ארוכה נכשל');
    if (!gates.ok) blockers.push(`שערי בקטסט: ${(gates.reasons || []).join(' · ')}`);
    if (!profitable) blockers.push(`לא רווחית אחרי עמלות ומס (תשואה ${numbers.returnPct}% · PF ${numbers.profitFactor})`);
    if (!oosOk) blockers.push(`OOS ${oosReturn == null ? 'חסר' : oosReturn + '%'} — לא חיובי`);
    if (!robustOk) blockers.push(`חוסן ${robustness}/100 מתחת ל־${s.minRobustness ?? 50}`);
    if (!auditOk) blockers.push(`ביקורת אמת סימנה וטו${desk.lastAudit?.reason ? ': ' + desk.lastAudit.reason : ''}`);
    if (desk.status === 'retired') blockers.unshift('הוצא מהמשחק (retired) — לא מוחזר לנייר החי אוטומטית');

    if (!blockers.length && liveCount < LIVE_RISK.maxLiveDesks) {
      desk.status = 'live';
      desk.liveSince = desk.liveSince || Date.now();
      syncLiveLabel(desk);
      desk.promotionReason = `הוכחה מעמיקה עברה (${numbers.folds} חלונות · MC ${numbers.mc}% · ${numbers.trades} עסקאות) — הון מוקצה`;
      desk.liveDecision = { at: Date.now(), live: true, reason: desk.promotionReason, numbers };
      liveCount += 1;
      promoted.push({ id: desk.id, status: 'live', returnPct: numbers.returnPct });
    } else {
      if (!blockers.length) blockers.push(`תקרת המסחר החי תפוסה (${liveCount}/${LIVE_RISK.maxLiveDesks} בוטים) — מוכח וממתין בתור לנייר החי`);
      if (desk.status !== 'dry-run') desk.status = 'dry-run';
      desk.liveDecision = { at: Date.now(), live: false, reason: blockers.join(' · '), blockers, numbers };
      held.push({ id: desk.id, status: desk.status, reason: desk.liveDecision.reason, numbers });
    }
  }
  promoteProvenDesks.lastHeld = held;
  return promoted;
}

/**
 * Capital follows the proof: the proven book gets the deployable budget, split by
 * risk-adjusted return (CAGR per unit of drawdown), and bots that have not proven
 * themselves keep a small parked allocation so they keep iterating.
 */
export function applyProofAllocation(state = store.state) {
  const desks = (state.desks || []).filter((d) => d.status !== 'archived');
  if (!desks.length) return null;
  const PROVEN_BUDGET = 0.9;
  const PARKED_BUDGET = 0.1;
  const proven = desks.filter((d) => d.deepProof?.pass && measurementIsCurrent(d) && !d.dataWindow?.synthetic);
  // The book is weighted by proven return over drawdown (CAGR²/DD): the bots that
  // earned the most per unit of risk carry more of the book, while drawdown still
  // divides the score, so a high-return/high-risk bot never dominates.
  const score = (d) => {
    const c = deskCagr(d);
    const dd = Math.max(1, d.metrics?.maxDrawdownPct || 1);
    return c != null && c > 0 ? (c * c) / dd : 0.0025;
  };
  // Every proven bot keeps a small floor: proof earns capital, even when its edge is
  // thin — a zero weight would mean a proven bot with no position at all.
  const scored = proven.map((d) => Math.max(0.04, score(d)));
  const totalScore = scored.reduce((sum, v) => sum + v, 0) || 1;
  const parked = Math.max(1, desks.length - proven.length);
  const at = Date.now();
  for (const d of desks) {
    const idx = proven.indexOf(d);
    if (idx >= 0) d.weight = +((PROVEN_BUDGET * scored[idx]) / totalScore).toFixed(4);
    else d.weight = +(PARKED_BUDGET / parked).toFixed(4);
    // Stamped so the newest allocation survives every cross-device merge.
    d.weightAt = at;
  }
  state.proofAllocation = {
    at: Date.now(),
    provenBudget: PROVEN_BUDGET,
    parkedBudget: PARKED_BUDGET,
    provenDesks: proven.length,
    rule: 'weight = CAGR²/drawdown, proven book 0.9 · unproven parked 0.1',
  };
  return state.proofAllocation;
}

/** The same check the research panel shows: numbers must match their proof. */
export function proofDriftCheck(state = store.state) {
  const issues = [];
  for (const desk of state.desks || []) {
    if (desk.status === 'archived') continue;
    if (!desk.metrics && !desk.deepProof) { issues.push({ id: desk.id, reason: 'no-evidence' }); continue; }
    if (!hasParams(desk)) { issues.push({ id: desk.id, reason: 'no-params' }); continue; }
    if (!desk.metricsStamp?.paramsHash || desk.metricsStamp.paramsHash !== paramsHash(desk.strategyId, desk.params)) {
      issues.push({ id: desk.id, reason: 'params-hash-mismatch' });
    }
    if (desk.metrics && desk.deepProof?.full && desk.metrics.trades !== desk.deepProof.full.trades) {
      issues.push({ id: desk.id, reason: 'metrics-proof-trades-mismatch' });
    }
    if (desk.dataWindow?.to && desk.metricsStamp?.to && desk.dataWindow.to !== desk.metricsStamp.to) {
      issues.push({ id: desk.id, reason: 'window-stamp-mismatch' });
    }
  }
  return { ok: issues.length === 0, checked: (state.desks || []).length, issues };
}

export function fullRoundDue(state = store.state) {
  if (state.settings?.autoProof === false) return false;
  return Date.now() - Number(state.proofSweep?.roundAt || 0) >= AUTO_PROOF_INTERVAL_MS;
}

/**
 * One complete round, no click and no tab needed:
 *   1. opens bots for research blueprints that have none,
 *   2. measures EVERY bot on its own asset/timeframe/parameters,
 *   3. searches real alternatives for every bot that did not prove,
 *   4. promotes what proved to the live paper book,
 *   5. reports proven/vetoed/drift so the panel shows the same numbers.
 */
export async function runFullProofRound({ budgetMs = 8 * 60_000, optimizeFailures = true, onProgress = null, force = false } = {}) {
  // force=true re-fetches and re-measures every bot; the default only measures what
  // changed (new parameters, a queued candidate, or missing evidence).
  if (running) return { ok: false, reason: 'running' };
  if (store.state.settings?.autoProof === false && !force) return { ok: false, reason: 'disabled' };
  running = true;
  sweepRuntime.running = true;
  sweepRuntime.startedAt = Date.now();
  sweepRuntime.index = 0;
  sweepRuntime.total = 0;
  sweepRuntime.last = [];
  const startedAt = Date.now();
  const state = store.state;
  const progress = (note, extra = {}) => {
    sweepRuntime.note = note;
    state.proofSweep = { ...(state.proofSweep || {}), progress: { note, at: Date.now(), ...extra } };
    try { onProgress?.({ note, ...extra }); } catch { /* report only */ }
  };

  try {
    // 1. Blueprint bots nobody clicked.
    const opened = [];
    for (const bp of proofPlan(state).openable.slice(0, OPEN_PER_SWEEP)) {
      try {
        const res = await spawnDedicatedStrategyBot(bp, { runNow: false });
        if (res?.desk) opened.push(res.desk.id);
      } catch (err) { progress(`פתיחת בוט נכשלה: ${err.message}`); }
    }

    // 2. Measure every bot — in a small pool, because a deep provider fetch is
    // network bound and the round must still finish in minutes, not hours.
    const desks = (state.desks || []).filter((d) => d.status !== 'archived');
    sweepRuntime.total = desks.length;
    const POOL = Math.max(1, Math.min(8, Number(state.settings?.proofPool) || 6));
    // One deep fetch per asset/timeframe, shared by every bot that trades it: nine bots
    // on BTC 1d must not pull the same ten thousand bars nine times, and they must all
    // be judged on exactly the same bars.
    const needsMeasure = (d) => force || !!d.pendingProof || !measurementIsCurrent(d) || !d.deepProof || !!d.dataWindow?.synthetic;
    const pairs = [...new Set(desks.filter(needsMeasure).map((d) => `${d.symbol}|${d.tf || '4h'}`))];
    const candleBook = new Map();
    const fetchPair = async (key) => {
      const [symbol, tf] = key.split('|');
      const limit = BACKTEST_HISTORY[tf] || 700;
      const hit = roundCandles.get(key);
      if (hit && Date.now() - hit.at < CANDLE_TTL_MS && hit.candles?.length) {
        candleBook.set(key, hit.candles);
        return;
      }
      try {
        const c = await getCandles(symbol, tf, { limit, force: true });
        if (c?.length) {
          candleBook.set(key, c);
          roundCandles.set(key, { at: Date.now(), candles: c });
        }
      } catch (err) {
        progress(`טעינת היסטוריה נכשלה · ${symbol} ${tf}: ${String(err.message || err).slice(0, 60)}`, { phase: 'fetch' });
      }
    };
    for (let i = 0; i < pairs.length; i += 4) {
      progress(`טוען היסטוריית אמת · ${i + 1}-${Math.min(i + 4, pairs.length)}/${pairs.length} נכסים`, { phase: 'fetch' });
      await Promise.all(pairs.slice(i, i + 4).map(fetchPair));
    }
    let measured = 0;
    let reused = 0;
    const measureOne = async (desk) => {
      // Nothing about this bot changed since its own measurement: reusing it is what
      // makes two consecutive rounds return identical numbers instead of re-rolling
      // the dice on a fresh provider fetch.
      if (!needsMeasure(desk)) {
        reused += 1;
        measured += 1;
        sweepRuntime.index = measured;
        sweepRuntime.last = [{ id: desk.id, label: desk.label, action: 'reuse', verdict: desk.deepProof?.pass ? 'PASS' : 'VETO' }, ...sweepRuntime.last].slice(0, 60);
        progress(`מדידה ${measured}/${desks.length} · ${desk.label} (מדידה קיימת תקפה)`, { phase: 'measure', index: measured, total: desks.length, desk: desk.id });
        return;
      }
      progress(`מדידה · ${desk.label}`, { phase: 'measure', desk: desk.id });
      try {
        if (desk.pendingProof) {
          progress(`השלמת הוכחה ממתינה · ${desk.label} (${desk.pendingProof.strategyId})`, { phase: 'pending', desk: desk.id });
          const pending = await completePendingProof(desk, { settings: state.settings });
          sweepRuntime.last = [{
            id: desk.id,
            label: desk.label,
            action: 'pending',
            verdict: pending.applied
              ? `מועמד אושר: ${pending.strategyId}`
              : `מועמד נדחה: ${(pending.reasons || [])[0] || pending.reason || ''}`,
          }, ...sweepRuntime.last].slice(0, 60);
        }
        const res = await measureDesk(desk, { settings: state.settings, force: true });
        if (res.ok) commitDeskMeasurement(desk, res.measurement);
        else if (res.reason === 'no-real-data' || String(res.reason).startsWith('shallow-data')) {
          // Never punish a bot for a provider outage: its recorded proof stands.
          desk.lastAttempt = { at: Date.now(), reason: res.reason };
        } else {
          desk.proofStale = true;
          desk.staleReason = `המדידה לא הושלמה (${res.reason})`;
        }
      } catch (err) {
        desk.lastAttempt = { at: Date.now(), reason: String(err.message || err).slice(0, 120) };
      }
      measured += 1;
      sweepRuntime.index = measured;
      sweepRuntime.current = `${desk.label} · ${desk.symbol} ${desk.tf}`;
      sweepRuntime.last = [{ id: desk.id, label: desk.label, action: 'measure', verdict: desk.deepProof?.pass ? 'PASS' : ((desk.deepProof?.reasons || [])[0] || 'VETO') }, ...sweepRuntime.last].slice(0, 60);
      progress(`מדידה ${measured}/${desks.length} · ${desk.label}`, { phase: 'measure', index: measured, total: desks.length, desk: desk.id });
    };
    for (let i = 0; i < desks.length; i += POOL) {
      await Promise.all(desks.slice(i, i + POOL).map(measureOne));
      store.save(true);
    }

    // 3. Real alternative search for everything that did not prove.
    const searched = [];
    if (optimizeFailures) {
      const failures = (state.desks || []).filter((d) => d.status !== 'archived' && (!d.deepProof?.pass || !measurementIsCurrent(d)));
      const SEARCH_COOLDOWN_MS = 30 * 60 * 1000;
      for (const desk of failures) {
        // A fresh verdict is not re-rolled on every round: the alternative search is
        // expensive and re-running it would make two consecutive rounds disagree.
        const lastSearch = Number(desk.proofVerdict?.at || desk.proofAlternatives?.at || 0);
        if (!force && lastSearch && Date.now() - lastSearch < SEARCH_COOLDOWN_MS) {
          progress(`חלופות נבדקו לאחרונה · ${desk.label} (${desk.proofVerdict?.conclusion?.slice(0, 60) || 'ניסיון קודם'}) — לא נסרק מחדש`, { phase: 'search-skip', desk: desk.id });
          continue;
        }
        if (Date.now() - startedAt > budgetMs) {
          progress('תקציב הזמן של הסבב נגמר — החלופות שנותרו ייבדקו בסבב הבא', { phase: 'budget' });
          break;
        }
        progress(`חיפוש חלופות · ${desk.label}`, { phase: 'search', desk: desk.id });
        try {
          const sharedCandles = candleBook.get(`${desk.symbol}|${desk.tf || '4h'}`) || null;
          const res = await optimizeFailedDesk(desk, { settings: state.settings, candles: sharedCandles });
          searched.push({ id: desk.id, pass: res.pass, strategyId: res.strategyId, tried: res.tried, verdict: res.verdict });
        } catch (err) {
          searched.push({ id: desk.id, pass: false, error: err.message });
        }
        store.save(true);
      }
    }

    // 4. Winners follow their evidence into the book, and capital follows the proof.
    await promoteDryRuns();
    const promoted = await promoteProvenDesks({ settings: state.settings });
    applyProofAllocation(state);

    // A live slot may only be held by a bot whose proof was measured on real bars:
    // a demo-data proof (provider outage) sends the bot back to the bench with the
    // numbers that failed it.
    for (const desk of state.desks || []) {
      if (desk.status !== 'live') continue;
      if (desk.deepProof?.pass && !desk.dataWindow?.synthetic) continue;
      desk.status = 'dry-run';
      desk.liveDecision = {
        at: Date.now(),
        live: false,
        reason: desk.dataWindow?.synthetic
          ? `ההוכחה נמדדה על נתוני הדגמה (${desk.metricsStamp?.provider || '—'}) — אין הוכחת רווחיות אמיתית`
          : `אין הוכחה תקפה לפרמטרים הנוכחיים (${(desk.deepProof?.reasons || [])[0] || 'נדרשת מדידה'})`,
        numbers: {
          oosReturn: desk.oosMetrics?.returnPct ?? null,
          returnPct: desk.metrics?.returnPct ?? null,
          trades: desk.metrics?.trades ?? null,
          profitFactor: desk.metrics?.profitFactor ?? null,
          maxDrawdownPct: desk.metrics?.maxDrawdownPct ?? null,
          folds: desk.deepProof ? `${desk.deepProof.positiveFolds}/${desk.deepProof.foldsRun}` : null,
          mc: desk.deepProof ? Math.round((desk.deepProof.monteCarlo?.probProfit || 0) * 100) : null,
        },
      };
    }

    // 5. Report.
    const summary = proofLedger(state);
    const drift = proofDriftCheck(state);
    state.proofSweep = {
      ...(state.proofSweep || {}),
      roundAt: Date.now(),
      at: Date.now(),
      proved: summary.proven,
      total: summary.total,
      remaining: (state.desks || []).filter((d) => d.status !== 'archived' && (!d.metrics || !d.deepProof)).length,
      drift: drift.issues.length,
      opened: [...(state.proofSweep?.opened || []), ...opened].slice(-20),
      searched: searched.map((s) => ({ id: s.id, pass: s.pass, tried: (s.tried || []).length })),
      promoted: promoted.map((p) => ({ id: p.id, status: p.status })),
      reused,
      summary: proofStateSummary(state),
      progress: { note: `סבב הושלם · ${summary.proven}/${summary.total} מוכחים · drift ${drift.issues.length}`, at: Date.now(), phase: 'done' },
    };
    store.save(true);
    store.emit();
    return {
      ok: true,
      summary,
      drift,
      opened,
      searched,
      promoted,
      reused,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    running = false;
    sweepRuntime.running = false;
    sweepRuntime.current = '';
    sweepRuntime.note = '';
    sweepRuntime.finishedAt = Date.now();
  }
}
