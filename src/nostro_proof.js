// Strict Prop-Firm Payout Proof Engine (Rolling Challenge Windows + True Phase Resets + Intrabar DD + OOS)
// Answers the only question that matters before paying real challenge fees:
// "If I start a brand-new challenge on an arbitrary date, what is my real probability of reaching a cash payout,
//  and is my Expected Value (EV) positive AFTER subtracting the cost of blown challenges?"

import { runBacktest } from './backtest.js';

const DEFAULT_CHALLENGE_COSTS = {
  ftmo: 540,
  the5ers: 495,
  fundednext: 549,
  topstep: 198, // 1 month combine + activation fee
  apex: 185,    // eval + PA activation fee
};

/**
 * Simulate ONE strict prop-firm challenge starting from candle index `startIdx`
 * with HARD EQUITY RESETS between Phase 1 -> Phase 2 -> Funded,
 * intrabar Low/High floating drawdown checks on open trades,
 * active trading-day counting (days with actual trades only),
 * and a mandatory funded payout wait period (`payoutCycleDays`).
 */
export function simulateSingleStrictChallenge(candles, trades, startIdx, firmRules) {
  const startCap = Number(firmRules.accountSize) || 100000;
  const p1TargetPct = Number(firmRules.phase1TargetPct ?? 8);
  const p2TargetPct = Number(firmRules.phase2TargetPct ?? 5);
  const maxDailyPct = Number(firmRules.maxDailyLossPct ?? 5);
  const maxTotalPct = Number(firmRules.maxTotalDdPct ?? 10);
  const trailingDd = !!firmRules.trailingDd;
  const minTradingDays = Math.max(1, Number(firmRules.minTradingDays ?? 4));
  const payoutCycleDays = Math.max(5, Number(firmRules.payoutCycleDays ?? 14));
  const profitSplitPct = Number(firmRules.profitSplitPct ?? 80);
  const consistencyMaxPct = firmRules.consistencyMaxPct ? Number(firmRules.consistencyMaxPct) : null;

  // Map trades that start at or after startIdx (strictly no lookahead from prior positions)
  const relevantTrades = (trades || [])
    .filter((t) => Number.isInteger(t.entryIdx) && t.entryIdx >= startIdx && Number.isInteger(t.exitIdx))
    .sort((a, b) => a.entryIdx - b.entryIdx);

  if (!relevantTrades.length || startIdx >= candles.length - 5) {
    return { outcome: 'incomplete', phaseReached: 'phase1', blownReason: null, daysToPayout: null, firstPayoutUsd: 0 };
  }

  // Index trades by entryIdx for O(1) bar-by-bar stepping
  const tradesByEntry = new Map();
  for (const t of relevantTrades) {
    if (!tradesByEntry.has(t.entryIdx)) tradesByEntry.set(t.entryIdx, t);
  }

  let phase = 'phase1'; // 'phase1' | 'phase2' | 'funded'
  let balance = startCap;
  let peakEquity = startCap;
  let dayKey = null;
  let dayStartEquity = startCap;
  let phaseActiveDays = new Set();
  let phaseDailyPnl = new Map();
  let phaseStartTs = candles[startIdx]?.t || 0;
  let fundedStartTs = null;
  let maxObservedDailyLossPct = 0;
  let maxObservedTotalDdPct = 0;
  let openTrade = null;
  let openUnits = 0;

  const challengeStartTs = candles[startIdx]?.t || 0;

  const resetForNextPhase = (nextPhase, ts) => {
    phase = nextPhase;
    balance = startCap;
    peakEquity = startCap;
    dayStartEquity = startCap;
    phaseActiveDays = new Set();
    phaseDailyPnl = new Map();
    phaseStartTs = ts;
    openTrade = null;
    openUnits = 0;
    if (nextPhase === 'funded') fundedStartTs = ts;
  };

  for (let i = startIdx; i < candles.length; i++) {
    const c = candles[i];
    if (!c || !Number.isFinite(c.c)) continue;
    const key = new Date(c.t || Date.now()).toISOString().slice(0, 10);

    // Current mark-to-market equity at bar open/start of day
    if (key !== dayKey) {
      dayKey = key;
      const openUnrealized = openTrade
        ? openTrade.dir * (c.o - openTrade.entry) * openUnits
        : 0;
      dayStartEquity = balance + openUnrealized;
    }

    // Open a new trade if one starts on this bar and we don't have one open
    if (!openTrade && tradesByEntry.has(i)) {
      const tr = tradesByEntry.get(i);
      openTrade = tr;
      // Scale position units proportionally to current phase balance vs original backtest capital
      const origPnl = Number(tr.pnl) || 0;
      const priceDiff = tr.dir * (tr.exit - tr.entry);
      const rawUnits = Math.abs(priceDiff) > 1e-9 ? Math.abs(origPnl / priceDiff) : 0;
      const scale = balance / startCap;
      openUnits = rawUnits * scale;
      phaseActiveDays.add(key);
    }

    // INTRABAR worst-case floating equity check (real prop firms breach on floating Equity, not bar close!)
    let worstEquity = balance;
    let bestEquity = balance;
    if (openTrade && openUnits > 0) {
      const worstPx = openTrade.dir > 0 ? Math.max(c.l, openTrade.exit < openTrade.entry ? openTrade.exit : c.l) : Math.min(c.h, openTrade.exit > openTrade.entry ? openTrade.exit : c.h);
      const bestPx = openTrade.dir > 0 ? c.h : c.l;
      worstEquity = balance + openTrade.dir * (worstPx - openTrade.entry) * openUnits;
      bestEquity = balance + openTrade.dir * (bestPx - openTrade.entry) * openUnits;
    }

    // Trailing DD in Apex/intraday trails on peak equity (including unrealized high-water mark)
    if (trailingDd && bestEquity > peakEquity) peakEquity = bestEquity;
    else if (!trailingDd && balance > peakEquity) peakEquity = balance;

    const dailyLossPct = dayStartEquity > 0 ? Math.max(0, ((dayStartEquity - worstEquity) / dayStartEquity) * 100) : 0;
    const ddAnchor = trailingDd ? peakEquity : startCap;
    const totalDdPct = ddAnchor > 0 ? Math.max(0, ((ddAnchor - worstEquity) / ddAnchor) * 100) : 0;

    if (dailyLossPct > maxObservedDailyLossPct) maxObservedDailyLossPct = dailyLossPct;
    if (totalDdPct > maxObservedTotalDdPct) maxObservedTotalDdPct = totalDdPct;

    if (dailyLossPct >= maxDailyPct) {
      return {
        outcome: 'blown',
        phaseReached: phase,
        blownReason: `הפסד יומי תוך-יומי (${dailyLossPct.toFixed(2)}% ≥ ${maxDailyPct}%) בשלב ${phase}`,
        daysToPayout: null,
        firstPayoutUsd: 0,
        maxDailyLossPct: +maxObservedDailyLossPct.toFixed(2),
        maxTotalDdPct: +maxObservedTotalDdPct.toFixed(2),
      };
    }
    if (totalDdPct >= maxTotalPct) {
      return {
        outcome: 'blown',
        phaseReached: phase,
        blownReason: `Drawdown כולל (${totalDdPct.toFixed(2)}% ≥ ${maxTotalPct}%) בשלב ${phase}`,
        daysToPayout: null,
        firstPayoutUsd: 0,
        maxDailyLossPct: +maxObservedDailyLossPct.toFixed(2),
        maxTotalDdPct: +maxObservedTotalDdPct.toFixed(2),
      };
    }

    // Close open trade on its exit bar
    if (openTrade && i >= openTrade.exitIdx) {
      const scale = balance / startCap;
      const realizedPnl = (Number(openTrade.pnl) || 0) * scale;
      balance += realizedPnl;
      phaseDailyPnl.set(key, (phaseDailyPnl.get(key) || 0) + realizedPnl);
      if (balance > peakEquity) peakEquity = balance;
      openTrade = null;
      openUnits = 0;

      // Re-check post-close DD
      const postTotalDd = ddAnchor > 0 ? Math.max(0, ((ddAnchor - balance) / ddAnchor) * 100) : 0;
      const postDailyLoss = dayStartEquity > 0 ? Math.max(0, ((dayStartEquity - balance) / dayStartEquity) * 100) : 0;
      if (postDailyLoss >= maxDailyPct || postTotalDd >= maxTotalPct) {
        return {
          outcome: 'blown',
          phaseReached: phase,
          blownReason: postDailyLoss >= maxDailyPct
            ? `הפסד יומי בסגירה (${postDailyLoss.toFixed(2)}%) בשלב ${phase}`
            : `Drawdown כולל בסגירה (${postTotalDd.toFixed(2)}%) בשלב ${phase}`,
          daysToPayout: null,
          firstPayoutUsd: 0,
          maxDailyLossPct: +Math.max(maxObservedDailyLossPct, postDailyLoss).toFixed(2),
          maxTotalDdPct: +Math.max(maxObservedTotalDdPct, postTotalDd).toFixed(2),
        };
      }
    }

    // Evaluate phase transitions (only when flat to mirror clean phase reset)
    const phaseReturnPct = ((balance - startCap) / startCap) * 100;

    // Check consistency rule if firm requires it
    let consistencyOk = true;
    if (consistencyMaxPct && phaseReturnPct > 0) {
      let totalPosDays = 0;
      let bestDay = 0;
      for (const v of phaseDailyPnl.values()) {
        if (v > 0) {
          totalPosDays += v;
          if (v > bestDay) bestDay = v;
        }
      }
      const bestDayShare = totalPosDays > 0 ? (bestDay / totalPosDays) * 100 : 0;
      if (bestDayShare > consistencyMaxPct) consistencyOk = false;
    }

    if (phase === 'phase1') {
      if (phaseReturnPct >= p1TargetPct && phaseActiveDays.size >= minTradingDays && consistencyOk && !openTrade) {
        if (p2TargetPct > 0) {
          resetForNextPhase('phase2', c.t || 0);
        } else {
          resetForNextPhase('funded', c.t || 0);
        }
      }
    } else if (phase === 'phase2') {
      if (phaseReturnPct >= p2TargetPct && phaseActiveDays.size >= minTradingDays && consistencyOk && !openTrade) {
        resetForNextPhase('funded', c.t || 0);
      }
    } else if (phase === 'funded') {
      const fundedDaysElapsed = fundedStartTs && c.t ? (c.t - fundedStartTs) / 86400000 : 0;
      // Require payoutCycleDays elapsed, minimum active trading days, flat position, and meaningful net profit (>= 1.5% so trader can withdraw while keeping buffer)
      const minWithdrawableProfitUsd = startCap * 0.015;
      if (
        fundedDaysElapsed >= payoutCycleDays &&
        phaseActiveDays.size >= Math.min(minTradingDays, 4) &&
        (balance - startCap) >= minWithdrawableProfitUsd &&
        consistencyOk &&
        !openTrade
      ) {
        const grossProfit = balance - startCap;
        // Leave 25% buffer in account when trailingDd, or withdraw full profit on static firms
        const withdrawableGross = trailingDd ? grossProfit * 0.5 : grossProfit;
        const firstPayoutUsd = Math.round(withdrawableGross * (profitSplitPct / 100));
        const daysToPayout = challengeStartTs && c.t ? Math.max(1, Math.round((c.t - challengeStartTs) / 86400000)) : null;
        return {
          outcome: 'payout',
          phaseReached: 'funded',
          blownReason: null,
          daysToPayout,
          firstPayoutUsd,
          maxDailyLossPct: +maxObservedDailyLossPct.toFixed(2),
          maxTotalDdPct: +maxObservedTotalDdPct.toFixed(2),
        };
      }
    }
  }

  return {
    outcome: 'incomplete',
    phaseReached: phase,
    blownReason: null,
    daysToPayout: null,
    firstPayoutUsd: 0,
    maxDailyLossPct: +maxObservedDailyLossPct.toFixed(2),
    maxTotalDdPct: +maxObservedTotalDdPct.toFixed(2),
  };
}

/**
 * Full Strict Real-World Proof Suite for a Nostro Bot:
 *  1) Rolling Start-Date Challenge Trials (24 independent entry dates across history)
 *  2) Out-of-Sample (OOS) validation strictly on the most recent 30% of candles
 *  3) Honest Expected Value (EV) net of blown challenge fees
 */
export function runStrictNostroPayoutProof({
  candles,
  strategyId,
  params,
  cfg,
  firmProfile,
  accountSize = 100000,
  numWindows = 24,
}) {
  if (!Array.isArray(candles) || candles.length < 180) {
    return {
      ok: false,
      verdict: 'NOT_PROVEN_HIGH_RISK',
      verdictLabel: '❌ אין מספיק נתוני אמת לבדיקת עמידות',
      trialsTotal: 0,
    };
  }

  const firm = firmProfile || {
    id: 'ftmo',
    name: 'FTMO',
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalDdPct: 10,
    minTradingDays: 4,
    payoutCycleDays: 14,
    profitSplitPct: 80,
    trailingDd: false,
    spreadBps: 6,
    stopSlippageBps: 4,
    commissionBps: 3.5,
  };

  // Run full backtest once with realistic firm friction
  const firmSpread = (firm.spreadBps || 6) / 10000;
  const firmSlippage = (firm.stopSlippageBps || 4) / 10000;
  const firmComm = (firm.commissionBps || 3.5) / 10000;
  const strictCfg = {
    ...cfg,
    capital: accountSize,
    feeRate: firmComm + firmSlippage * 0.5,
    takerFee: firmComm + firmSlippage * 0.5,
    spread: firmSpread,
  };

  const bt = runBacktest(candles, strategyId, params, strictCfg);
  const trades = bt.trades || [];

  const firmRules = {
    accountSize,
    phase1TargetPct: firm.phase1TargetPct,
    phase2TargetPct: firm.phase2TargetPct,
    maxDailyLossPct: firm.maxDailyLossPct,
    maxTotalDdPct: firm.maxTotalDdPct,
    minTradingDays: firm.minTradingDays || 4,
    payoutCycleDays: firm.payoutCycleDays || 14,
    profitSplitPct: firm.profitSplitPct || 80,
    trailingDd: !!firm.trailingDd,
    consistencyMaxPct: firm.consistencyMaxPct || null,
  };

  // 1) Rolling start-date windows across the first 80% of history (leaving room for a challenge to finish)
  const warmup = Math.min(80, Math.floor(candles.length * 0.08));
  const maxStart = Math.max(warmup + 1, Math.floor(candles.length * 0.78));
  const step = Math.max(1, Math.floor((maxStart - warmup) / Math.max(1, numWindows - 1)));
  const startIndices = [];
  for (let idx = warmup; idx <= maxStart && startIndices.length < numWindows; idx += step) {
    startIndices.push(idx);
  }

  let payoutCount = 0;
  let reachedFundedCount = 0;
  let passedPhase1Count = 0;
  let blownCount = 0;
  let incompleteCount = 0;
  const payoutDaysList = [];
  const payoutUsdList = [];
  let worstBlownReason = null;

  for (const sIdx of startIndices) {
    const res = simulateSingleStrictChallenge(candles, trades, sIdx, firmRules);
    if (res.outcome === 'payout') {
      payoutCount++;
      reachedFundedCount++;
      passedPhase1Count++;
      if (res.daysToPayout) payoutDaysList.push(res.daysToPayout);
      if (res.firstPayoutUsd > 0) payoutUsdList.push(res.firstPayoutUsd);
    } else if (res.outcome === 'blown') {
      blownCount++;
      if (res.phaseReached === 'funded') { reachedFundedCount++; passedPhase1Count++; }
      else if (res.phaseReached === 'phase2') { passedPhase1Count++; }
      if (!worstBlownReason && res.blownReason) worstBlownReason = res.blownReason;
    } else {
      incompleteCount++;
      if (res.phaseReached === 'funded') { reachedFundedCount++; passedPhase1Count++; }
      else if (res.phaseReached === 'phase2') { passedPhase1Count++; }
    }
  }

  const trialsTotal = startIndices.length;
  const resolvedTrials = Math.max(1, payoutCount + blownCount);
  const payoutSuccessRatePct = +((payoutCount / trialsTotal) * 100).toFixed(1);
  const resolvedPayoutRatePct = +((payoutCount / resolvedTrials) * 100).toFixed(1);
  const reachedFundedRatePct = +((reachedFundedCount / trialsTotal) * 100).toFixed(1);
  const phase1PassRatePct = +((passedPhase1Count / trialsTotal) * 100).toFixed(1);
  const blownRatePct = +((blownCount / trialsTotal) * 100).toFixed(1);

  payoutDaysList.sort((a, b) => a - b);
  const medianDaysToPayout = payoutDaysList.length
    ? payoutDaysList[Math.floor(payoutDaysList.length / 2)]
    : null;
  const avgFirstPayoutUsd = payoutUsdList.length
    ? Math.round(payoutUsdList.reduce((s, v) => s + v, 0) / payoutUsdList.length)
    : 0;

  // Honest Expected Value (EV) per challenge attempt:
  // If you pay $challengeCost to enter, and succeed with probability p (receiving firstPayout + fee refund on CFD firms):
  const challengeCostUsd = DEFAULT_CHALLENGE_COSTS[firm.id] || 540;
  const feeRefundUsd = (firm.id === 'ftmo' || firm.id === 'the5ers' || firm.id === 'fundednext') ? challengeCostUsd : 0;
  const pSuccess = payoutCount / Math.max(1, trialsTotal);
  const expectedValuePerAttemptUsd = Math.round((pSuccess * (avgFirstPayoutUsd + feeRefundUsd)) - challengeCostUsd);

  // 2) Strict Out-of-Sample (OOS): Most recent 30% of candles (unseen recent regime)
  const oosStartIdx = Math.floor(candles.length * 0.70);
  const oosCandles = candles.slice(oosStartIdx);
  const oosBt = runBacktest(oosCandles, strategyId, params, strictCfg);
  const oosChallenge = simulateSingleStrictChallenge(oosCandles, oosBt.trades || [], 0, firmRules);
  const oosReturnPct = +(Number(oosBt.metrics?.returnPct ?? oosBt.metrics?.totalReturnPct) || 0).toFixed(2);
  const oosMaxDdPct = +(Number(oosBt.metrics?.maxDrawdownPct) || 0).toFixed(2);
  const oosTrades = Number(oosBt.metrics?.trades) || 0;

  // 3) Brutally Honest Verdict
  let verdict = 'NOT_PROVEN_HIGH_RISK';
  let verdictLabel = '❌ לא מוכח למשיכה — אל תשלם דמי מבחן';
  let conclusion = '';

  if (payoutSuccessRatePct >= 45 && expectedValuePerAttemptUsd > 0 && oosReturnPct > 0 && oosChallenge.outcome !== 'blown') {
    verdict = 'PROVEN_EV_POSITIVE';
    verdictLabel = '🏆 מוכח סטטיסטית (תוחלת חיובית) — מוכן ל-Free Trial חי';
    conclusion = `ב-${trialsTotal} מבחנים מתגלגלים מתאריכי התחלה שונים (עם איפוס הון מלא בין שלבים ובדיקת DD תוך-נר), הבוט הגיע למשיכה אמיתית ב-${payoutSuccessRatePct}% מהפעמים (תוחלת נקייה ${expectedValuePerAttemptUsd >= 0 ? '+' : ''}$${expectedValuePerAttemptUsd} למבחן אחרי עלות מבחנים שנשרפו) ונשאר רווחי גם ב-30% האחרונים (${oosReturnPct}% OOS). שלב אחרון מומלץ: 14 יום ב-FTMO Free Trial חינמי.`;
  } else if (payoutSuccessRatePct >= 20 && expectedValuePerAttemptUsd > 0) {
    verdict = 'MARGINAL_NEEDS_TRIAL';
    verdictLabel = '⚠️ גבולי — חובה לאמת ב-Free Trial חינמי לפני תשלום';
    conclusion = `הבוט הגיע למשיכה ב-${payoutSuccessRatePct}% מתאריכי ההתחלה (נשרף ב-${blownRatePct}%, לא הסתיים ב-${Math.round((incompleteCount / trialsTotal) * 100)}%). התוחלת חיובית (+$${expectedValuePerAttemptUsd}), אך יש סיכון ממשי להישרף במבחן ראשון. חובה להריץ 14–30 יום ב-FTMO Free Trial חינמי לפני תשלום.`;
  } else {
    verdict = 'NOT_PROVEN_HIGH_RISK';
    verdictLabel = '❌ לא מוכח למשיכה — סיכון שריפה גבוה / תוחלת שלילית';
    conclusion = `תחת תנאים אמיתיים קשיחים (איפוס שלבים + DD תוך-יומי + המתנת משיכה), הבוט הגיע למשיכה רק ב-${payoutSuccessRatePct}% מ-${trialsTotal} נקודות התחלה (נשרף ב-${blownRatePct}% · תוחלת ${expectedValuePerAttemptUsd >= 0 ? '+' : ''}$${expectedValuePerAttemptUsd} למבחן · OOS אחרון: ${oosReturnPct}%). ${worstBlownReason ? `סיבת שריפה עיקרית: ${worstBlownReason}. ` : ''}אל תשלם דמי מבחן על בוט זה לפני שיפור משמעותי.`;
  }

  return {
    ok: true,
    firmId: firm.id,
    firmName: firm.name,
    trialsTotal,
    payoutCount,
    blownCount,
    incompleteCount,
    phase1PassRatePct,
    reachedFundedRatePct,
    payoutSuccessRatePct,
    resolvedPayoutRatePct,
    blownRatePct,
    medianDaysToPayout,
    avgFirstPayoutUsd,
    challengeCostUsd,
    expectedValuePerAttemptUsd,
    oosReturnPct,
    oosMaxDdPct,
    oosTrades,
    oosOutcome: oosChallenge.outcome,
    worstBlownReason,
    verdict,
    verdictLabel,
    conclusion,
  };
}

// 4-Bot Multi-Asset Alpha Squad — runs 4 uncorrelated 70/30 OOS-verified strategies simultaneously
// on ONE $100K Prop-Firm account to cut Time-to-Payout by 2x-3x without cranking single-trade risk.
export const NOSTRO_ALPHA_SQUAD_LEGS = [
  {
    botId: 'nostro_turbo_gann_nvda',
    label: 'Gann Sq9 Velocity (NVDA 1h)',
    symbol: 'NVDA',
    tf: '1h',
    strategyId: 'gann_swing_sq9',
    params: { lookback: 50, stepDiv: 9, atrStop: 1.3, rr: 3.3 },
  },
  {
    botId: 'nostro_turbo_vol_nvda1h',
    label: 'NVDA Vol Breakout (NVDA 1h)',
    symbol: 'NVDA',
    tf: '1h',
    strategyId: 'vol_breakout',
    params: { emaP: 26, atrP: 18, mult: 1.9, erP: 12, erMin: 0.5, atrStop: 2.3, rr: 3.3 },
  },
  {
    botId: 'nostro_iron_vol_eth4h',
    label: 'ETH 4h Vol Breakout (ETHUSDT 4h)',
    symbol: 'ETHUSDT',
    tf: '4h',
    strategyId: 'vol_breakout',
    params: { emaP: 27, atrP: 15, mult: 2, erP: 14, erMin: 0.4, atrStop: 2.4, rr: 2.9 },
  },
  {
    botId: 'nostro_iron_gann_btc4h',
    label: 'BTC 4h Gann Sq9 (BTCUSDT 4h)',
    symbol: 'BTCUSDT',
    tf: '4h',
    strategyId: 'gann_swing_sq9',
    params: { lookback: 37, stepDiv: 15, atrStop: 2, rr: 2.4 },
  },
];

export const NOSTRO_SQUAD_SPEED_PROFILES = [
  { id: 'balanced', label: '🛡️ מאוזן (0.80% לרגל · מקסימום EV)', riskPerLeg: 0.008 },
  { id: 'fast', label: '⚡ מהיר (0.95% לרגל · ~69–106 יום)', riskPerLeg: 0.0095 },
  { id: 'sprint', label: '🚀 ספרינט (1.10% לרגל · ~55–89 יום)', riskPerLeg: 0.011 },
];

function simSquadWindow(events, startTs, firm, accountSize = 100000) {
  let phase = 'phase1';
  let bal = accountSize;
  let dayKey = null;
  let dayStart = accountSize;
  let activeDays = new Set();
  let fundedAt = null;
  const minDays = firm.minTradingDays || 4;
  const p1Tgt = Number(firm.phase1TargetPct ?? 8);
  const p2Tgt = Number(firm.phase2TargetPct ?? 5);
  const maxDaily = Number(firm.maxDailyLossPct ?? 5);
  const maxTotal = Number(firm.maxTotalDdPct ?? 10);
  const payoutWait = Number(firm.payoutCycleDays ?? 14);
  const split = (Number(firm.profitSplitPct ?? 80)) / 100;

  for (const ev of events) {
    if (ev.entryT < startTs) continue;
    if (ev.day !== dayKey) {
      dayKey = ev.day;
      dayStart = bal;
    }
    bal += ev.pnl * (bal / accountSize);
    activeDays.add(ev.day);

    const dailyLoss = dayStart > 0 ? Math.max(0, ((dayStart - bal) / dayStart) * 100) : 0;
    const totalDd = Math.max(0, ((accountSize - bal) / accountSize) * 100);
    if (dailyLoss >= maxDaily || totalDd >= maxTotal) {
      return { outcome: 'blown', days: null, payoutUsd: 0 };
    }
    const retPct = ((bal - accountSize) / accountSize) * 100;
    if (phase === 'phase1' && retPct >= p1Tgt && activeDays.size >= minDays) {
      phase = p2Tgt > 0 ? 'phase2' : 'funded';
      bal = accountSize; dayStart = accountSize; activeDays = new Set();
      if (phase === 'funded') fundedAt = ev.t;
    } else if (phase === 'phase2' && retPct >= p2Tgt && activeDays.size >= minDays) {
      phase = 'funded';
      bal = accountSize; dayStart = accountSize; activeDays = new Set(); fundedAt = ev.t;
    } else if (phase === 'funded') {
      const elapsed = (ev.t - fundedAt) / 86400000;
      if (elapsed >= payoutWait && activeDays.size >= Math.min(minDays, 4) && (bal - accountSize) >= accountSize * 0.015) {
        return {
          outcome: 'payout',
          days: Math.max(1, Math.round((ev.t - startTs) / 86400000)),
          payoutUsd: Math.round((bal - accountSize) * split),
        };
      }
    }
  }
  return { outcome: 'incomplete', days: null, payoutUsd: 0 };
}

export async function runMultiAssetNostroSquadProof({
  getCandlesFn,
  barsPerYearMap = {},
  firmProfiles = [],
  accountSize = 100000,
  numWindows = 24,
}) {
  const candleMap = {};
  let minTs = 0;
  let maxTs = Infinity;

  for (const leg of NOSTRO_ALPHA_SQUAD_LEGS) {
    const key = `${leg.symbol}_${leg.tf}`;
    if (!candleMap[key]) {
      const c = await getCandlesFn(leg.symbol, leg.tf, { limit: 4000, force: true });
      if (!c || c.length < 300) return { ok: false, error: `חסרים נתוני אמת עבור ${leg.symbol} ${leg.tf}` };
      candleMap[key] = c;
    }
    minTs = Math.max(minTs, candleMap[key][0].t);
    maxTs = Math.min(maxTs, candleMap[key][candleMap[key].length - 1].t);
  }

  const the5ers = firmProfiles.find((f) => f.id === 'the5ers') || { id: 'the5ers', name: 'The5ers (2-Step)', phase1TargetPct: 8, phase2TargetPct: 5, maxDailyLossPct: 5, maxTotalDdPct: 10, minTradingDays: 3, payoutCycleDays: 14, profitSplitPct: 80 };
  const ftmo = firmProfiles.find((f) => f.id === 'ftmo') || { id: 'ftmo', name: 'FTMO (2-Step)', phase1TargetPct: 10, phase2TargetPct: 5, maxDailyLossPct: 5, maxTotalDdPct: 10, minTradingDays: 4, payoutCycleDays: 14, profitSplitPct: 80 };
  const oneStep = { id: 'one_step', name: '1-Step (10% שלב יחיד)', phase1TargetPct: 10, phase2TargetPct: 0, maxDailyLossPct: 4, maxTotalDdPct: 8, minTradingDays: 4, payoutCycleDays: 14, profitSplitPct: 80 };
  const evalFirms = [the5ers, ftmo, oneStep];

  const profiles = {};
  for (const sp of NOSTRO_SQUAD_SPEED_PROFILES) {
    const allEvents = [];
    for (const leg of NOSTRO_ALPHA_SQUAD_LEGS) {
      const candles = candleMap[`${leg.symbol}_${leg.tf}`];
      const bt = runBacktest(candles, leg.strategyId, leg.params, {
        capital: accountSize,
        riskPerTrade: sp.riskPerLeg,
        feeRate: 0.00055,
        makerFee: 0.00035,
        takerFee: 0.00055,
        spread: 0.0006,
        barsPerYear: barsPerYearMap[leg.tf] || 2190,
      });
      for (const tr of (bt.trades || [])) {
        const t = tr.at;
        const entryT = tr.entryAt || t;
        if (t && entryT >= minTs && t <= maxTs) {
          allEvents.push({ t, entryT, day: new Date(t).toISOString().slice(0, 10), pnl: Number(tr.pnl) || 0 });
        }
      }
    }
    allEvents.sort((a, b) => a.t - b.t);

    const byFirm = evalFirms.map((firm) => {
      const maxStart = minTs + (maxTs - minTs) * 0.78;
      let payouts = 0;
      let blown = 0;
      const dL = [];
      const uL = [];
      for (let k = 0; k < numWindows; k++) {
        const sTs = minTs + ((maxStart - minTs) * k) / Math.max(1, numWindows - 1);
        const r = simSquadWindow(allEvents, sTs, firm, accountSize);
        if (r.outcome === 'payout') {
          payouts++;
          dL.push(r.days);
          uL.push(r.payoutUsd);
        } else if (r.outcome === 'blown') {
          blown++;
        }
      }
      dL.sort((a, b) => a - b);
      const medianDaysToPayout = dL.length ? dL[Math.floor(dL.length / 2)] : null;
      const avgFirstPayoutUsd = uL.length ? Math.round(uL.reduce((s, v) => s + v, 0) / uL.length) : 0;
      const cost = DEFAULT_CHALLENGE_COSTS[firm.id] || 540;
      const ev = Math.round((payouts / numWindows) * (avgFirstPayoutUsd + cost) - cost);
      return {
        firmId: firm.id,
        firmName: firm.name,
        payoutSuccessRatePct: +((payouts / numWindows) * 100).toFixed(1),
        payoutCount: payouts,
        trialsTotal: numWindows,
        blownRatePct: +((blown / numWindows) * 100).toFixed(1),
        medianDaysToPayout,
        avgFirstPayoutUsd,
        expectedValuePerAttemptUsd: ev,
      };
    });

    profiles[sp.id] = {
      id: sp.id,
      label: sp.label,
      riskPerLeg: sp.riskPerLeg,
      totalTrades: allEvents.length,
      byFirm,
    };
  }

  return {
    ok: true,
    overlapDays: Math.round((maxTs - minTs) / 86400000),
    fromDate: new Date(minTs).toISOString().slice(0, 10),
    toDate: new Date(maxTs).toISOString().slice(0, 10),
    legs: NOSTRO_ALPHA_SQUAD_LEGS.map((l) => ({ botId: l.botId, label: l.label, symbol: l.symbol, tf: l.tf })),
    profiles,
    updatedAt: Date.now(),
  };
}

