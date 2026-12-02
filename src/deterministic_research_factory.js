// Zero-Hallucination Deterministic Research, Proof & Autonomous Bot Evolution Factory
//
// Core Design Principles:
//   1. ZERO LLM / AI involvement in proving, scoring, selecting, or promoting bots.
//   2. Strictly real historical OHLCV bars only (hard blocks synthetic data).
//   3. Strict Zero-Leakage Split: evolutionary mutations ONLY see the first 75% of bars;
//      the final 25% Holdout Vault stays locked until final graduation examination.
//   4. Full Real-World Execution Friction: Next-Bar Open + Gap-Through Stops +
//      Adverse Slippage + Overnight Funding/Swap + Spread + Commissions + 2x Stress Test.
//   5. Anti-Overfitting Neighbor Stability Check: perturbs every numeric parameter by ±15%
//      under realistic execution and requires ≥65% of neighbors to remain profitable (broad plateau).
//   6. Tamper-Evident Deterministic Evidence Hash (`evidenceHash`) on every graduated bot.
//
// Pure ESM — runs identically in Node CLI, 24/7 runner daemon, and the browser UI.

import { runBacktest } from './backtest.js';
import { STRATEGIES, defaultsFor } from './strategies.js';
import { BARS_PER_YEAR, safeTf } from './config.js';
import { runStrictRealityProof, realityProfileFor } from './strict_reality_proof.js';
import { rankMutationsWithBrain, scoreBlueprintWithBrain } from './internal_brain.js';

export const FACTORY_REPORT_URL = 'data/research/deterministic-factory.json';

let cachedFactoryReport = null;

export async function loadDeterministicFactoryReport({ force = false } = {}) {
  if (cachedFactoryReport && !force) return cachedFactoryReport;
  try {
    const res = await fetch(`${FACTORY_REPORT_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return cachedFactoryReport;
    cachedFactoryReport = await res.json();
    return cachedFactoryReport;
  } catch {
    return cachedFactoryReport;
  }
}

export function setCachedFactoryReport(report) {
  if (report) cachedFactoryReport = report;
}

/** Deterministic FNV-1a 64-bit-like hex fingerprint for reproducible proof receipts (no Node crypto needed). */
export function computeEvidenceHash(payload) {
  const str = JSON.stringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `proof_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(4, '0').slice(0, 4)}`;
}

// Curated, empirically grounded filter & trade-management architectures for Gen-1 evolution
const EVOLUTION_FILTER_MUTATIONS = [
  { id: 'base', label: 'בסיס נקי', cfg: {} },
  { id: 'vol_target', label: 'סייזינג מותאם תנודתיות (VolTarget)', cfg: { volTarget: true } },
  { id: 'hold10', label: 'הפחתת תחלופה (minHold=10)', cfg: { minHoldBars: 10 } },
  { id: 'hold10_vol', label: 'minHold=10 + VolTarget', cfg: { minHoldBars: 10, volTarget: true } },
  { id: 'adx18', label: 'פילטר מגמה ADX≥18', cfg: { adxGate: 18 } },
  { id: 'adx22_vol', label: 'ADX≥22 + VolTarget', cfg: { adxGate: 22, volTarget: true } },
  { id: 'long_only', label: 'לונג בלבד (לנכסים עם סחף חיובי)', cfg: { longOnly: true } },
  { id: 'long_vol', label: 'לונג בלבד + VolTarget', cfg: { longOnly: true, volTarget: true } },
  { id: 'long_hold10', label: 'לונג בלבד + minHold=10', cfg: { longOnly: true, minHoldBars: 10 } },
  { id: 'trail_tight', label: 'נעילת רווח מוקדמת (BE 0.8R / Trail 1.4R)', cfg: { beAtR: 0.8, trailFromR: 1.4, volTarget: true } },
  { id: 'trail_wide', label: 'טרייל רחב למגמות (Trail 1.8R / ATR 1.6)', cfg: { trailFromR: 1.8, trailAtr: 1.6, volTarget: true } },
  { id: 'er35_vol', label: 'יעילות מגמה ER≥0.35 + VolTarget', cfg: { erGate: 0.35, volTarget: true } },
];

/**
 * Anti-Overfitting ±15% Parameter Neighbor Stability Check.
 * Perturbs each numeric strategy parameter by -15% and +15% inside space bounds under realistic execution.
 * A true edge sits on a broad plateau (≥65% neighbors profitable); a curve-fit spike collapses.
 */
export function runNeighborStabilityCheck({ candles, strategyId, params, filters = {}, symbol, tf = '1d' }) {
  const space = STRATEGIES[strategyId]?.space || {};
  const profile = realityProfileFor(symbol, 'regular');
  const barsPerYear = BARS_PER_YEAR[tf] || 365;
  const baseCfg = { ...profile, ...filters, barsPerYear };

  const numericKeys = Object.entries(space).filter(([, spec]) => spec && spec.type !== 'bool');
  if (!numericKeys.length) {
    return { tested: 0, profitable: 0, stabilityPct: 100, avgPf: 0, passed: true, details: [] };
  }

  const roundVal = (spec, v) => {
    const clamped = Math.max(spec.min, Math.min(spec.max, v));
    return spec.type === 'int' ? Math.round(clamped) : +clamped.toFixed(3);
  };

  const details = [];
  let profitable = 0;
  let sumPf = 0;

  for (const [key, spec] of numericKeys) {
    const cur = Number(params?.[key]);
    if (!Number.isFinite(cur)) continue;
    for (const mult of [0.85, 1.15]) {
      const nextVal = roundVal(spec, cur * mult);
      if (nextVal === cur) continue;
      const mutParams = { ...params, [key]: nextVal };
      const bt = runBacktest(candles, strategyId, mutParams, baseCfg);
      const m = bt.metrics || {};
      const ok = m.returnPct > 0 && m.profitFactor >= 1.05 && m.trades >= 8;
      if (ok) profitable += 1;
      sumPf += Number(m.profitFactor) || 0;
      details.push({
        param: key,
        delta: mult < 1 ? '-15%' : '+15%',
        value: nextVal,
        returnPct: m.returnPct,
        profitFactor: m.profitFactor,
        trades: m.trades,
        ok,
      });
    }
  }

  const tested = details.length;
  const stabilityPct = tested > 0 ? Math.round((profitable / tested) * 100) : 100;
  const avgPf = tested > 0 ? +(sumPf / tested).toFixed(2) : 0;

  return {
    tested,
    profitable,
    stabilityPct,
    avgPf,
    passed: stabilityPct >= 65,
    details,
  };
}

/**
 * Full Anti-Hallucination Mathematical Verification on REAL candles:
 *   1) Blocks synthetic data
 *   2) Evaluates untouched Locked 25% Holdout Vault under realistic frictions
 *   3) Runs ±15% Parameter Neighbor Stability Check
 *   4) Runs Full 7-Gate Dual-Track Strict Reality Proof (Next-Bar Open, Gap Stops, Slippage, Funding, 3-Fold OOS, 2x Stress, 400-Path MC, Nostro Intrabar)
 *   5) Stamps a reproducible deterministic `evidenceHash`
 */
export function verifyAntiHallucinationProof({
  botId,
  name,
  symbol,
  tf = '1d',
  strategyId,
  params = null,
  filters = {},
  candles = [],
  holdoutFrac = 0.25,
}) {
  if (!Array.isArray(candles) || candles.length < 300) {
    return { ok: false, blockedReason: `היסטוריה קצרה מדי (${candles?.length || 0} < 300 נרות)` };
  }
  if (candles.__synthetic) {
    return { ok: false, blockedReason: 'נתוני הדגמה (Synthetic) נחסמו — מותר להוכיח על נתוני שוק אמיתיים בלבד' };
  }

  const useParams = { ...(defaultsFor(strategyId) || {}), ...(params || {}) };
  const profile = realityProfileFor(symbol, 'regular');
  const barsPerYear = BARS_PER_YEAR[tf] || 365;
  const baseCfg = { ...profile, ...filters, barsPerYear };

  // 1. Untouched Locked 25% Holdout Vault
  const splitIdx = Math.floor(candles.length * (1 - holdoutFrac));
  const holdoutBt = runBacktest(candles, strategyId, useParams, { ...baseCfg, startIdx: splitIdx });
  const hm = holdoutBt.metrics || {};
  const holdoutStressBt = runBacktest(candles, strategyId, useParams, { ...baseCfg, startIdx: splitIdx, costMultiplier: 2.0 });
  const hsm = holdoutStressBt.metrics || {};
  const holdout = {
    from: candles[splitIdx]?.t ? new Date(candles[splitIdx].t).toISOString().slice(0, 10) : '—',
    to: candles[candles.length - 1]?.t ? new Date(candles[candles.length - 1].t).toISOString().slice(0, 10) : '—',
    bars: candles.length - splitIdx,
    trades: hm.trades || 0,
    returnPct: hm.returnPct || 0,
    grossReturnPct: hm.grossReturnPct || 0,
    profitFactor: hm.profitFactor || 0,
    expectancyR: hm.avgR || 0,
    intrabarMaxDdPct: hm.intrabarMaxDrawdownPct || 0,
    stress2xReturnPct: hsm.returnPct || 0,
    stress2xPf: hsm.profitFactor || 0,
    passed: (hm.trades || 0) >= 4 && (hm.returnPct || 0) > 0 && (hm.profitFactor || 0) >= 1.15 && (hsm.returnPct || 0) > 0,
  };

  // 2. ±15% Parameter Neighbor Stability Check
  const stability = runNeighborStabilityCheck({ candles, strategyId, params: useParams, filters, symbol, tf });

  // 3. Full Dual-Track Strict Reality Proof
  const strict = runStrictRealityProof({
    botId,
    name,
    symbol,
    tf,
    strategyId,
    params: useParams,
    filters,
    candles,
  });

  if (!strict.ok) {
    return { ok: false, blockedReason: strict.error || 'הוכחת מציאות נכשלה' };
  }

  const antiHallucinationPassed =
    strict.regular.verdict === 'QUALIFIED_LIVE'
    && strict.regular.stress2x.survives
    && holdout.passed
    && stability.passed;

  const evidenceHash = computeEvidenceHash({
    symbol,
    tf,
    strategyId,
    params: useParams,
    filters,
    bars: candles.length,
    firstTs: candles[0]?.t,
    lastTs: candles[candles.length - 1]?.t,
    oosRet: strict.regular.oos.totalReturnPct,
    oosPf: strict.regular.oos.profitFactor,
    stress2xPf: strict.regular.stress2x.profitFactor,
    holdoutRet: holdout.returnPct,
    stabilityPct: stability.stabilityPct,
  });

  // Attach anti-hallucination receipt directly onto the strict audit object so Bots UI shows it seamlessly
  strict.antiHallucination = {
    verifiedWithoutAi: true,
    passed: antiHallucinationPassed,
    evidenceHash,
    holdout,
    stability: {
      tested: stability.tested,
      profitable: stability.profitable,
      stabilityPct: stability.stabilityPct,
      avgPf: stability.avgPf,
      passed: stability.passed,
    },
    verifiedAt: new Date().toISOString(),
  };

  return {
    ok: true,
    passed: antiHallucinationPassed,
    evidenceHash,
    holdout,
    stability,
    strict,
  };
}

/**
 * Score a candidate STRICTLY on the 75% Training Slice under realistic friction + 2x stress.
 * NEVER peeks at the locked 25% holdout!
 */
function scoreOnTrainSlice(trainCandles, strategyId, params, filters, symbol, tf) {
  const profile = realityProfileFor(symbol, 'regular');
  const barsPerYear = BARS_PER_YEAR[tf] || 365;
  const baseCfg = { ...profile, ...filters, barsPerYear };

  const bt1x = runBacktest(trainCandles, strategyId, params, baseCfg);
  const m1 = bt1x.metrics || {};
  if ((m1.trades || 0) < 12 || (m1.returnPct || 0) <= 0 || (m1.profitFactor || 0) < 1.1) {
    return { score: -999, m1, m2: null };
  }

  const bt2x = runBacktest(trainCandles, strategyId, params, { ...baseCfg, costMultiplier: 2.0 });
  const m2 = bt2x.metrics || {};
  const stressOk = (m2.returnPct || 0) > 0 && (m2.profitFactor || 0) >= 1.05;

  // Composite risk-adjusted score on 75% train slice (penalizes drawdown & weak 2x stress)
  const score =
    (Number(m1.avgR) || 0) * 45
    + Math.min(3.5, Number(m1.profitFactor) || 0) * 12
    + Math.min(3.0, Number(m2.profitFactor) || 0) * 14
    + (stressOk ? 15 : -25)
    - Math.max(0, (Number(m1.intrabarMaxDrawdownPct) || 0) - 8) * 1.4
    + Math.min(10, (m1.trades || 0) * 0.15);

  return { score: +score.toFixed(3), m1, m2, stressOk };
}

/**
 * Autonomous Zero-Hallucination 3-Generation Bot Evolution Engine:
 *   - Gen 0: Baseline evaluation on 75% train slice
 *   - Gen 1: Deterministic Filter & Risk Architecture Sweep (12 architectures) on 75% train slice
 *   - Gen 2: Bounded ±20% Single-Axis Coordinate Parameter Refinement on 75% train slice
 *   - Gen 3: Final Vault Exam on UNTOUCHED 25% Holdout + ±15% Stability + 7-Gate Strict Reality Proof
 *
 * Promotes ONLY if mathematically proven without AI hallucinations!
 */
export function evolveBotToProfitability({ blueprint, candles, holdoutFrac = 0.25, brainMemory = null }) {
  const symbol = blueprint.symbol;
  const tf = safeTf(blueprint.tf, '1d');
  const strategyId = blueprint.strategyId;
  const strat = STRATEGIES[strategyId];
  if (!strat) return { ok: false, status: 'INVALID_STRATEGY', reason: `אסטרטגיה לא קיימת: ${strategyId}` };
  if (!Array.isArray(candles) || candles.length < 300 || candles.__synthetic) {
    return { ok: false, status: 'INSUFFICIENT_REAL_DATA', reason: 'נדרשים ≥300 נרות אמת (ללא נתוני הדגמה)' };
  }

  const splitIdx = Math.floor(candles.length * (1 - holdoutFrac));
  const trainCandles = candles.slice(0, splitIdx);
  const baseParams = { ...(defaultsFor(strategyId) || {}), ...(blueprint.params || {}) };
  const baseFilters = { ...(blueprint.filterHints || {}) };

  let evaluations = 0;

  // --- GEN 0: Baseline on 75% Train ---
  const gen0 = scoreOnTrainSlice(trainCandles, strategyId, baseParams, baseFilters, symbol, tf);
  evaluations += 2;
  let best = {
    generation: 0,
    mutationId: 'base',
    mutationLabel: 'בסיס מקורי',
    params: { ...baseParams },
    filters: { ...baseFilters },
    trainScore: gen0.score,
    trainMetrics: gen0.m1,
    trainStress2x: gen0.m2,
  };

  // --- GEN 1: Brain-Guided Deterministic Filter & Risk Architecture Sweep on 75% Train ---
  const orderedMutations = rankMutationsWithBrain(EVOLUTION_FILTER_MUTATIONS, symbol, brainMemory);
  for (const mut of orderedMutations) {
    const mergedFilters = { ...baseFilters, ...mut.cfg };
    const ev = scoreOnTrainSlice(trainCandles, strategyId, baseParams, mergedFilters, symbol, tf);
    evaluations += ev.m2 ? 2 : 1;
    if (ev.score > best.trainScore + 0.5 && ev.stressOk) {
      best = {
        generation: 1,
        mutationId: mut.id,
        mutationLabel: mut.label,
        params: { ...baseParams },
        filters: mergedFilters,
        trainScore: ev.score,
        trainMetrics: ev.m1,
        trainStress2x: ev.m2,
      };
    }
  }

  // --- GEN 2: Bounded ±20% Coordinate Refinement on 75% Train ---
  const space = strat.space || {};
  const roundSpec = (spec, v) => {
    const clamped = Math.max(spec.min, Math.min(spec.max, v));
    return spec.type === 'int' ? Math.round(clamped) : +clamped.toFixed(3);
  };
  let curParams = { ...best.params };
  const appliedParamChanges = [];

  for (const [key, spec] of Object.entries(space)) {
    if (!spec || spec.type === 'bool') continue;
    const curVal = Number(curParams[key]);
    if (!Number.isFinite(curVal)) continue;
    for (const factor of [0.8, 1.2]) {
      const candVal = roundSpec(spec, curVal * factor);
      if (candVal === curVal) continue;
      const testParams = { ...curParams, [key]: candVal };
      const ev = scoreOnTrainSlice(trainCandles, strategyId, testParams, best.filters, symbol, tf);
      evaluations += ev.m2 ? 2 : 1;
      if (ev.score > best.trainScore + 1.2 && ev.stressOk) {
        curParams = testParams;
        appliedParamChanges.push(`${key}:${curVal}→${candVal}`);
        best = {
          generation: 2,
          mutationId: best.mutationId || 'base',
          mutationLabel: `${best.mutationLabel} + ${appliedParamChanges.join(', ')}`,
          params: { ...curParams },
          filters: { ...best.filters },
          trainScore: ev.score,
          trainMetrics: ev.m1,
          trainStress2x: ev.m2,
        };
      }
    }
  }

  // --- GEN 3: FINAL LOCKED 25% HOLDOUT VAULT + ±15% STABILITY + FULL 7-GATE REALITY PROOF ---
  const botId = blueprint.botId || `factory_${strategyId}_${symbol}_${tf}`;
  const botName = blueprint.name || `🏭 ${strat.label} · ${symbol} ${tf}`;

  const baseProof = verifyAntiHallucinationProof({
    botId: `${botId}_base`,
    name: botName,
    symbol,
    tf,
    strategyId,
    params: baseParams,
    filters: baseFilters,
    candles,
    holdoutFrac,
  });

  const evolvedChanged = best.generation > 0;
  const evolvedProof = evolvedChanged
    ? verifyAntiHallucinationProof({
        botId,
        name: `${botName} [Evolved G${best.generation}]`,
        symbol,
        tf,
        strategyId,
        params: best.params,
        filters: best.filters,
        candles,
        holdoutFrac,
      })
    : baseProof;

  // Choose winner strictly by UNTOUCHED Holdout + Anti-Hallucination gates (never by train score!)
  const evolvedBeatsBase = evolvedChanged
    && evolvedProof.ok
    && evolvedProof.passed
    && (
      !baseProof.passed
      || evolvedProof.strict.readinessScore > baseProof.strict.readinessScore
      || (evolvedProof.holdout.returnPct >= baseProof.holdout.returnPct && evolvedProof.strict.regular.oos.expectancyR > baseProof.strict.regular.oos.expectancyR)
    );

  let status = 'REJECTED_REALITY_GATE';
  let winnerProof = evolvedChanged && evolvedProof.ok && (!baseProof.ok || evolvedProof.strict.readinessScore > baseProof.strict.readinessScore)
    ? evolvedProof
    : baseProof;
  let winningConfig = { params: baseParams, filters: baseFilters, generation: 0, mutationId: 'base', mutationLabel: 'בסיס מקורי' };

  if (evolvedBeatsBase) {
    status = 'GRADUATED_EVOLVED';
    winnerProof = evolvedProof;
    winningConfig = {
      params: best.params,
      filters: best.filters,
      generation: best.generation,
      mutationId: best.mutationId || 'base',
      mutationLabel: best.mutationLabel,
    };
  } else if (baseProof.ok && baseProof.passed) {
    status = 'GRADUATED_BASELINE';
    winnerProof = baseProof;
    winnerProof.strict.botId = botId;
    winnerProof.strict.name = botName;
  }

  const graduated = status === 'GRADUATED_EVOLVED' || status === 'GRADUATED_BASELINE';
  const rejectionReasons = [];
  if (!graduated && winnerProof.ok) {
    if (winnerProof.strict.regular.verdict !== 'QUALIFIED_LIVE') {
      rejectionReasons.push(...(winnerProof.strict.regular.blockers || []).slice(0, 2));
    }
    if (!winnerProof.holdout.passed) {
      rejectionReasons.push(`נפל ב-25% Holdout נעול (תשואה ${winnerProof.holdout.returnPct}% · PF ${winnerProof.holdout.profitFactor} · 2x ${winnerProof.holdout.stress2xReturnPct}%)`);
    }
    if (!winnerProof.stability.passed) {
      rejectionReasons.push(`יציבות פרמטרים ±15% נמוכה (${winnerProof.stability.stabilityPct}% < 65%) — חשד ל-Overfitting`);
    }
  } else if (!winnerProof.ok) {
    rejectionReasons.push(winnerProof.blockedReason || 'כשל בהוכחה');
  }

  return {
    ok: true,
    botId,
    name: winnerProof?.strict?.name || botName,
    source: blueprint.source || 'Autonomous Factory',
    sourceTitle: blueprint.title || blueprint.name || strategyId,
    sourceUrl: blueprint.url || null,
    symbol,
    tf,
    strategyId,
    strategyLabel: strat.label,
    status,
    graduated,
    evaluationsRun: evaluations,
    mutationTelemetry: {
      bestMutationId: winningConfig.mutationId,
      bestMutationLabel: winningConfig.mutationLabel,
      attemptedMutationId: best.mutationId || 'base',
    },
    evolutionSummary: {
      bestGeneration: winningConfig.generation,
      mutationApplied: winningConfig.mutationLabel,
      baselineReadiness: baseProof.ok ? baseProof.strict.readinessScore : 0,
      finalReadiness: winnerProof.ok ? winnerProof.strict.readinessScore : 0,
      baselineOosPf: baseProof.ok ? baseProof.strict.regular.oos.profitFactor : 0,
      finalOosPf: winnerProof.ok ? winnerProof.strict.regular.oos.profitFactor : 0,
      baselineHoldoutPct: baseProof.ok ? baseProof.holdout.returnPct : 0,
      finalHoldoutPct: winnerProof.ok ? winnerProof.holdout.returnPct : 0,
      baselineStress2xPf: baseProof.ok ? baseProof.strict.regular.stress2x.profitFactor : 0,
      finalStress2xPf: winnerProof.ok ? winnerProof.strict.regular.stress2x.profitFactor : 0,
      stabilityPct: winnerProof.ok ? winnerProof.stability.stabilityPct : 0,
      evidenceHash: winnerProof.ok ? winnerProof.evidenceHash : null,
    },
    winningParams: winningConfig.params,
    winningFilters: winningConfig.filters,
    rejectionReasons,
    strictAudit: winnerProof.ok ? winnerProof.strict : null,
    evolvedAt: new Date().toISOString(),
  };
}

/**
 * Harvest & prioritize concrete Bot Blueprints using Closed-Loop Brain UCB1 Scoring:
 *   1) Near-miss Shadow/Paper bots from Strict Qualification (upgrade candidates!)
 *   2) External collected ideas (GitHub / arXiv q-fin / YouTube / Reddit)
 *   3) Unexplored high-edge Strategy × Market frontier combinations
 * Automatically skips dead-ends currently in Brain Cooldown!
 */
export function buildAutonomousBlueprints({
  collectedIdeas = [],
  existingAudits = [],
  availableMarkets = [],
  maxBlueprints = 24,
  brainMemory = null,
} = {}) {
  const blueprints = [];
  const seen = new Set();
  const marketSet = new Set(availableMarkets);

  const pushBp = (bp) => {
    const tf = safeTf(bp.tf, '1d');
    const mKey = `${bp.symbol}_${tf}`;
    if (marketSet.size && !marketSet.has(mKey)) return;
    if (!STRATEGIES[bp.strategyId]) return;
    const dedup = `${bp.strategyId}:${bp.symbol}:${tf}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    const brainEval = scoreBlueprintWithBrain({ ...bp, tf }, brainMemory);
    if (!brainEval.allowed) return; // Automatically skip Graveyard dead-ends in cooldown!
    blueprints.push({
      ...bp,
      tf,
      priority: brainEval.score,
      brainReason: brainEval.reason,
    });
  };

  // 1) Near-miss Shadow bots from Strict Qualification (highest ROI: 1–2 gates away from live!)
  const nearMisses = (existingAudits || [])
    .filter((a) => a.ok && a.regular?.verdict === 'SHADOW_PAPER_ONLY')
    .sort((a, b) => (b.readinessScore || 0) - (a.readinessScore || 0));

  for (const nm of nearMisses) {
    pushBp({
      botId: `factory_heal_${nm.strategyId}_${nm.symbol}_${nm.tf}`,
      name: `🔧 ${nm.strategyLabel} · ${nm.symbol} ${nm.tf}`,
      symbol: nm.symbol,
      tf: nm.tf,
      strategyId: nm.strategyId,
      params: nm.params,
      filterHints: nm.filters || {},
      source: 'Auto-Heal (Shadow→Live)',
      title: `השבחה אוטומטית של ${nm.name} (${nm.readinessScore}/100)`,
      priority: 95,
    });
  }

  // 2) Collected external research ideas (arXiv / GitHub / YouTube / Reddit)
  const rankedIdeas = [...(collectedIdeas || [])].sort((a, b) => (b.qualityScore || 50) - (a.qualityScore || 50));
  for (const idea of rankedIdeas) {
    const bp = idea.blueprint || {};
    const strategyId = bp.strategyId || idea.strategy || idea.suggestedStrategy;
    const symbol = bp.symbol || idea.symbol || 'BTCUSDT';
    const tf = safeTf(bp.tf || idea.timeframe || '1d', '1d');
    pushBp({
      botId: `factory_idea_${strategyId}_${symbol}_${tf}`,
      name: `📡 ${STRATEGIES[strategyId]?.label || strategyId} · ${symbol} ${tf}`,
      symbol,
      tf,
      strategyId,
      filterHints: bp.filterHints || idea.filterHints || {},
      source: `Intel: ${idea.source || 'Research'}`,
      title: idea.title || strategyId,
      url: idea.url || null,
      priority: idea.qualityScore || 75,
    });
  }

  // 3) High-edge frontier expansion across fresh equities & crypto (QQQ, MSFT, SOL, BTC, ETH, NVDA, SPY, AAPL)
  const frontierStrats = [
    'horizon_alignment',
    'macd_swing',
    'vol_breakout',
    'gann_swing_sq9',
    'gann_time_cycle',
    'quant_volatility_stack',
    'supertrend_adx',
    'multi_ema_stack',
    'breakout',
    'regime_trend',
  ];
  const frontierMarkets = availableMarkets.length
    ? availableMarkets
    : ['QQQ_1d', 'MSFT_1d', 'NVDA_1d', 'SPY_1d', 'AAPL_1d', 'BTCUSDT_1d', 'ETHUSDT_1d', 'SOLUSDT_1d'];

  for (const mk of frontierMarkets) {
    const [symbol, tf] = mk.split('_');
    for (const sid of frontierStrats) {
      pushBp({
        botId: `factory_${sid}_${symbol}_${tf}`,
        name: `🏭 ${STRATEGIES[sid]?.label || sid} · ${symbol} ${tf}`,
        symbol,
        tf,
        strategyId: sid,
        filterHints: {},
        source: 'Frontier Discovery',
        title: `סריקת גבולות שיטתית: ${STRATEGIES[sid]?.label || sid} על ${symbol} ${tf}`,
        priority: 70,
      });
    }
  }

  return blueprints.sort((a, b) => (b.priority || 0) - (a.priority || 0)).slice(0, maxBlueprints);
}
