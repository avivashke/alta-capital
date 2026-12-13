// Dual-Track Strict Real-World Profitability Proof & Live-Qualification Engine
// Audits every bot/strategy under harsh, real-market execution conditions for BOTH:
//   Track A — Regular Live Accounts (IBKR / Alpaca / Bybit / Binance):
//             Next-Bar Open fills, Gap-Through Stops, Adverse Stop Slippage,
//             Overnight Funding/Swap/Borrow Carry, Full Commissions + Spread,
//             3-Fold Expanding Walk-Forward OOS, Brutal 2x Friction Stress Test,
//             400-Path Monte Carlo Bootstrap, and Bull/Bear/Sideways Regime Split.
//   Track B — Nostro / Prop-Firm Accounts (FTMO Swing / The5ers / Lucid / Topstep):
//             Rolling multi-start challenge windows evaluated on INTRABAR worst-case equity,
//             hard Daily Loss & Static/Trailing DD limits, Consistency rule, Active Trading Days,
//             and Net Expected Value (USD) after challenge fees and profit split.
//
// Pure ESM — runs identically in Node CLI scripts and the browser UI.

import { runBacktest } from './backtest.js';
import { walkForwardWindows } from './bot_profitability.js';
import { regimeFeatures } from './regime.js';
import { BARS_PER_YEAR } from './config.js';
import { buyHoldReturn } from './promotion_gate.js';
import { splitFrozenHoldout, frozenHoldoutVerdict } from './holdout.js';
import { buildChallengeBook } from './nostro_book.js';
import { STRATEGIES, defaultsFor } from './strategies.js';

const DAY_MS = 86400000;

export const REALITY_PROFILES = Object.freeze({
  crypto_regular: {
    id: 'crypto_regular',
    label: 'קריפטו חי (Bybit / Binance)',
    capital: 25000,
    riskPerTrade: 0.01,
    makerFee: 0.0002,
    takerFee: 0.00055,
    spread: 0.0006,
    entrySlippageBps: 5,
    stopSlippageBps: 12,
    fundingRatePerDay: 0.0003, // ~0.01% per 8h perpetual carry
    nextBarOpen: true,
    gapStopFill: true,
    realisticMode: true,
    recommendedBroker: 'bybit',
  },
  equity_regular: {
    id: 'equity_regular',
    label: 'מניות/ETF חי (Interactive Brokers / Alpaca)',
    capital: 25000,
    riskPerTrade: 0.01,
    makerFee: 0.0001,
    takerFee: 0.00015,
    spread: 0.0005,
    entrySlippageBps: 4,
    stopSlippageBps: 10,
    fundingRatePerDay: 0.00018, // ~6.5%/yr overnight margin/borrow carry
    nextBarOpen: true,
    gapStopFill: true,
    realisticMode: true,
    recommendedBroker: 'interactivebrokers',
  },
  nostro_prop: {
    id: 'nostro_prop',
    label: 'נוסטרו / Prop-Firm (MT5 CFD / Futures)',
    capital: 100000,
    riskPerTrade: 0.006, // Strict 0.6% per-trade risk to survive 5% daily / 10% total DD
    makerFee: 0.0003,
    takerFee: 0.00045,
    spread: 0.001, // Real raw + markup CFD spread
    entrySlippageBps: 6,
    stopSlippageBps: 14,
    fundingRatePerDay: 0.00035, // Real MT5 overnight swap/triple-Wednesday carry
    nextBarOpen: true,
    gapStopFill: true,
    realisticMode: true,
    recommendedBroker: 'ftmo',
  },
});

export const STRICT_PROP_FIRMS = Object.freeze([
  {
    id: 'ftmo',
    name: 'FTMO Swing ($100K · ללא הגבלת זמן)',
    connector: 'metaapi',
    accountSize: 100000,
    phase1Pct: 10,
    phase2Pct: 5,
    dailyLossPct: 5.0,
    maxDdPct: 10.0,
    trailing: false,
    minTradingDays: 4,
    maxBestTradeSharePct: 50,
    challengeFeeUsd: 540,
    profitSplitPct: 80,
    payoutTargetPct: 4.0,
    windowDays: 365, // Real FTMO rule: unlimited time (audited over 365d rolling windows)
  },
  {
    id: 'the5ers',
    name: 'The5ers High Stakes ($100K · ללא הגבלת זמן)',
    connector: 'metaapi',
    accountSize: 100000,
    phase1Pct: 8,
    phase2Pct: 5,
    dailyLossPct: 5.0,
    maxDdPct: 10.0,
    trailing: false,
    minTradingDays: 3,
    maxBestTradeSharePct: 50,
    challengeFeeUsd: 495,
    profitSplitPct: 80,
    payoutTargetPct: 4.0,
    windowDays: 365, // Real The5ers rule: unlimited time
  },
  {
    id: 'lucidtrading',
    name: 'Lucid Trading ($50K · ללא הגבלת זמן)',
    connector: 'metaapi',
    accountSize: 50000,
    phase1Pct: 8,
    phase2Pct: 5,
    dailyLossPct: 5.0,
    maxDdPct: 10.0,
    trailing: false,
    minTradingDays: 4,
    maxBestTradeSharePct: 45,
    challengeFeeUsd: 150,
    profitSplitPct: 90,
    payoutTargetPct: 4.0,
    windowDays: 365, // Real Lucid 2-Step rule: unlimited time
  },
  {
    id: 'topstep_webhook',
    name: 'Topstep Combine ($100K Trailing)',
    connector: 'webhook',
    accountSize: 100000,
    phase1Pct: 6,
    phase2Pct: 0,
    dailyLossPct: 3.0,
    maxDdPct: 4.5,
    trailing: true,
    minTradingDays: 5,
    maxBestTradeSharePct: 50,
    challengeFeeUsd: 149,
    profitSplitPct: 90,
    payoutTargetPct: 3.0,
    windowDays: 120,
  },
]);

export function isCryptoSymbol(symbol) {
  return /USDT$|USD$|BTC|ETH|SOL|BNB|XRP|ADA|AVAX|DOGE/i.test(String(symbol || '')) && !/^(SPY|QQQ|NVDA|AAPL|MSFT|TSLA|AMZN|GOOGL|META|AMD|NFLX|PLTR)$/i.test(String(symbol || ''));
}

export function realityProfileFor(symbol, track = 'regular') {
  if (track === 'nostro') {
    const base = { ...REALITY_PROFILES.nostro_prop };
    if (!isCryptoSymbol(symbol)) {
      base.spread = 0.0006;
      base.fundingRatePerDay = 0.0002;
    }
    return base;
  }
  return isCryptoSymbol(symbol) ? { ...REALITY_PROFILES.crypto_regular } : { ...REALITY_PROFILES.equity_regular };
}

function summarizeTrades(trades, capital = 25000) {
  const list = (trades || []).filter(Boolean);
  const n = list.length;
  if (!n) {
    return {
      trades: 0, wins: 0, winRate: 0, expectancyR: 0, profitFactor: 0,
      maxDrawdownPct: 0, totalReturnPct: 0, grossReturnPct: 0,
      totalFees: 0, totalFunding: 0, totalSlippage: 0, avgHoldBars: 0,
    };
  }
  let gw = 0, gl = 0, sumR = 0, wins = 0;
  let totalFees = 0, totalFunding = 0, totalSlippage = 0, totalBars = 0;
  let eq = 100, peak = 100, maxDD = 0;

  for (const t of list) {
    const pnl = Number(t.pnl) || 0;
    const r = Number(t.rMultiple) || 0;
    sumR += r;
    totalFees += Number(t.fee) || 0;
    totalFunding += Number(t.funding) || 0;
    totalSlippage += Number(t.slippage) || 0;
    totalBars += Number(t.bars) || 0;
    if (pnl > 0) { wins += 1; gw += pnl; } else { gl += Math.abs(pnl); }
    eq *= 1 + (Number(t.pnlPct) || 0) / 100;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
  }

  const netReturnPct = eq - 100;
  const frictionPct = capital > 0 ? ((totalFees + totalFunding + totalSlippage) / capital) * 100 : 0;

  return {
    trades: n,
    wins,
    winRate: +((wins / n) * 100).toFixed(1),
    expectancyR: +(sumR / n).toFixed(3),
    profitFactor: +(gl > 0 ? Math.min(99, gw / gl) : (gw > 0 ? 99 : 0)).toFixed(2),
    maxDrawdownPct: +maxDD.toFixed(2),
    totalReturnPct: +netReturnPct.toFixed(2),
    grossReturnPct: +(netReturnPct + frictionPct).toFixed(2),
    totalFees: +totalFees.toFixed(2),
    totalFunding: +totalFunding.toFixed(2),
    totalSlippage: +totalSlippage.toFixed(2),
    frictionDragPct: +frictionPct.toFixed(2),
    avgHoldBars: +(totalBars / n).toFixed(1),
  };
}

/** Deterministic seeded Monte Carlo bootstrap over trade returns (400 paths). */
export function runMonteCarloBootstrap(trades, seedKey = 'alta', paths = 400) {
  const pcts = (trades || []).map((t) => Number(t.pnlPct) || 0);
  const n = pcts.length;
  if (n < 5) {
    return { paths: 0, mcMedianReturnPct: 0, mcP5ReturnPct: 0, mc95DrawdownPct: 100, mcProbPositivePct: 0 };
  }
  let seed = Array.from(String(seedKey)).reduce((a, c) => (a * 31 + c.charCodeAt(0)) & 0x7fffffff, 1337) || 1337;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  const finals = [];
  const dds = [];
  let posCount = 0;

  for (let p = 0; p < paths; p++) {
    let eq = 100;
    let peak = 100;
    let maxDd = 0;
    for (let i = 0; i < n; i++) {
      const pick = pcts[Math.floor(rnd() * n)];
      eq *= Math.max(0.05, 1 + pick / 100);
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
    }
    const ret = eq - 100;
    finals.push(ret);
    dds.push(maxDd);
    if (ret > 0) posCount++;
  }

  finals.sort((a, b) => a - b);
  dds.sort((a, b) => a - b);

  return {
    paths,
    mcMedianReturnPct: +finals[Math.floor(paths * 0.5)].toFixed(2),
    mcP5ReturnPct: +finals[Math.floor(paths * 0.05)].toFixed(2),
    mc95DrawdownPct: +dds[Math.min(paths - 1, Math.floor(paths * 0.95))].toFixed(2),
    mcProbPositivePct: +((posCount / paths) * 100).toFixed(1),
  };
}

/** Break down OOS trades by market regime (bull / sideways / bear) at entry bar. */
function computeRegimeBreakdown(candles, trades) {
  const rf = regimeFeatures(candles);
  const buckets = { bull: [], sideways: [], bear: [] };
  for (const t of trades || []) {
    const lab = rf.label?.[t.entryIdx];
    if (lab && buckets[lab]) buckets[lab].push(t);
  }
  const out = {};
  for (const [k, list] of Object.entries(buckets)) {
    const s = summarizeTrades(list);
    out[k] = {
      trades: s.trades,
      winRate: s.winRate,
      expectancyR: s.expectancyR,
      profitFactor: s.profitFactor,
      returnPct: s.totalReturnPct,
    };
  }
  return out;
}

/**
 * Evaluate a single prop-firm challenge window on a precomputed realistic equity curve (using INTRABAR `low`!).
 */
function evaluatePropWindow(curveSlice, tradesSlice, firm) {
  if (!curveSlice || curveSlice.length < 10) return { outcome: 'incomplete' };
  const baseV = Number(curveSlice[0].v) || firm.accountSize;
  const scale = firm.accountSize / Math.max(1, baseV);

  const p1Target = firm.accountSize * (1 + firm.phase1Pct / 100);
  const p2Target = firm.phase2Pct > 0
    ? firm.accountSize * (1 + (firm.phase1Pct + firm.phase2Pct) / 100)
    : p1Target;
  const payoutTarget = p2Target * (1 + (firm.payoutTargetPct || 3) / 100);

  const activeDays = new Set();
  for (const tr of tradesSlice || []) {
    const ts = tr.entryAt || tr.at;
    if (ts) activeDays.add(new Date(ts).toISOString().slice(0, 10));
  }

  let peak = firm.accountSize;
  let dayKey = null;
  let dayStart = firm.accountSize;
  let tradingDays = 0;
  let maxDdPct = 0;
  let maxDailyDropPct = 0;
  let breached = null;
  let p1At = null;
  let p2At = null;
  let payoutAt = null;

  for (let i = 0; i < curveSlice.length; i++) {
    const pt = curveSlice[i];
    const closeEq = Number(pt.v) * scale;
    const lowEq = Number.isFinite(pt.low) ? Number(pt.low) * scale : closeEq;
    if (!Number.isFinite(closeEq)) continue;

    const key = new Date(pt.t || 0).toISOString().slice(0, 10);
    if (key !== dayKey) {
      dayKey = key;
      dayStart = closeEq;
      if (activeDays.has(key)) tradingDays += 1;
    }
    if (closeEq > peak) peak = closeEq;

    // Evaluate breaches on INTRABAR worst-case low equity (exactly how prop servers liquidate!)
    const ddAnchor = firm.trailing ? peak : firm.accountSize;
    const ddPct = ddAnchor > 0 ? Math.max(0, ((ddAnchor - lowEq) / ddAnchor) * 100) : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    const dailyDropPct = dayStart > 0 ? Math.max(0, ((dayStart - lowEq) / dayStart) * 100) : 0;
    if (dailyDropPct > maxDailyDropPct) maxDailyDropPct = dailyDropPct;

    if (!breached) {
      if (dailyDropPct >= firm.dailyLossPct) breached = 'daily_loss';
      else if (ddPct >= firm.maxDdPct) breached = 'max_dd';
    }

    if (!breached && tradingDays >= firm.minTradingDays) {
      if (!p1At && closeEq >= p1Target) p1At = pt.t;
      if (p1At && !p2At && closeEq >= p2Target) p2At = pt.t;
      if (p2At && !payoutAt && closeEq >= payoutTarget) payoutAt = pt.t;
    }
  }

  const posTrades = (tradesSlice || []).filter((t) => (t.pnl || 0) > 0);
  const sumPos = posTrades.reduce((s, t) => s + t.pnl, 0);
  const maxSingle = posTrades.reduce((m, t) => Math.max(m, t.pnl || 0), 0);
  const bestTradeSharePct = sumPos > 0 ? +((maxSingle / sumPos) * 100).toFixed(1) : 0;

  const startTs = curveSlice[0].t || 0;
  const daysToPass = p2At ? Math.max(1, Math.round((p2At - startTs) / DAY_MS)) : null;

  let outcome = 'unresolved';
  if (breached) outcome = 'breached';
  else if (payoutAt) outcome = 'payout';
  else if (p2At) outcome = 'funded';
  else if (p1At) outcome = 'phase1';

  const finalEq = (Number(curveSlice[curveSlice.length - 1].v) || baseV) * scale;
  const fundedGain = outcome === 'payout' || outcome === 'funded'
    ? Math.max(0, (finalEq - p2Target) * (firm.profitSplitPct / 100))
    : 0;
  const netUsd = outcome === 'payout'
    ? Math.round(fundedGain + firm.challengeFeeUsd * 0.5)
    : outcome === 'funded'
      ? Math.round(Math.max(0, fundedGain))
      : outcome === 'breached'
        ? -firm.challengeFeeUsd
        : -Math.round(firm.challengeFeeUsd * 0.35);

  return {
    outcome,
    breached,
    maxDdPct: +maxDdPct.toFixed(2),
    maxDailyDropPct: +maxDailyDropPct.toFixed(2),
    bestTradeSharePct,
    tradingDays,
    daysToPass,
    netUsd,
  };
}

/**
 * Run rolling Nostro/Prop-Firm challenge audits across the full realistic curve.
 */
function auditNostroPropTrack(candles, strategyId, params, extraCfg, symbol, tf, regularStressOk) {
  const propProfile = realityProfileFor(symbol, 'nostro');
  const barsPerYear = BARS_PER_YEAR[tf] || 365;
  const cfg = {
    ...propProfile,
    ...extraCfg,
    capital: propProfile.capital,
    riskPerTrade: Math.min(propProfile.riskPerTrade, Number(extraCfg?.riskPerTrade) || propProfile.riskPerTrade),
    barsPerYear,
  };

  const bt = runBacktest(candles, strategyId, params, cfg);
  const curve = bt.curve || [];
  const trades = bt.trades || [];
  const m = bt.metrics || {};

  if (curve.length < 60 || trades.length < 8) {
    return {
      verdict: 'BLOCKED',
      label: '⛔ חסום לנוסטרו (מעט מדי עסקאות)',
      compatibleFirms: [],
      firms: [],
      bestFirm: null,
      blockers: ['פחות מ-8 עסקאות בתנאי נוסטרו ריאליסטיים — לא ניתן להוכיח עבירות מבחן'],
      metrics: m,
    };
  }

  const firmResults = [];
  for (const firm of STRICT_PROP_FIRMS) {
    const windowMs = firm.windowDays * DAY_MS;
    const startTs = curve[0].t;
    const endTs = curve[curve.length - 1].t;
    const usableSpan = endTs - startTs - windowMs;
    const windowCount = usableSpan > 0 ? Math.min(14, Math.max(4, Math.floor(usableSpan / (45 * DAY_MS)))) : 1;

    const runs = [];
    for (let w = 0; w < windowCount; w++) {
      const t0 = windowCount === 1 ? startTs : startTs + Math.round((usableSpan * w) / Math.max(1, windowCount - 1));
      const t1 = t0 + windowMs;
      const cSlice = curve.filter((pt) => pt.t >= t0 && pt.t <= t1);
      if (cSlice.length < 15) continue;
      const tSlice = trades.filter((tr) => (tr.at || 0) >= t0 && (tr.at || 0) <= t1);
      runs.push(evaluatePropWindow(cSlice, tSlice, firm));
    }

    const total = Math.max(1, runs.length);
    const passed = runs.filter((r) => r.outcome === 'funded' || r.outcome === 'payout').length;
    const payouts = runs.filter((r) => r.outcome === 'payout').length;
    const phase1Only = runs.filter((r) => r.outcome === 'phase1').length;
    const breached = runs.filter((r) => r.outcome === 'breached').length;
    const passRatePct = +((passed / total) * 100).toFixed(1);
    const payoutRatePct = +((payouts / total) * 100).toFixed(1);
    const phase1RatePct = +(((passed + phase1Only) / total) * 100).toFixed(1);
    const breachRatePct = +((breached / total) * 100).toFixed(1);
    const worstIntrabarDdPct = +Math.max(0, ...runs.map((r) => r.maxDdPct || 0)).toFixed(2);
    const worstDailyDropPct = +Math.max(0, ...runs.map((r) => r.maxDailyDropPct || 0)).toFixed(2);
    const avgBestTradeSharePct = runs.length
      ? +(runs.reduce((s, r) => s + (r.bestTradeSharePct || 0), 0) / runs.length).toFixed(1)
      : 0;
    const passDays = runs.map((r) => r.daysToPass).filter((d) => Number.isFinite(d)).sort((a, b) => a - b);
    const medianDaysToPass = passDays.length ? passDays[Math.floor(passDays.length / 2)] : null;
    const netEvUsd = Math.round(runs.reduce((s, r) => s + (r.netUsd || 0), 0) / total);

    const safeDd = worstDailyDropPct < firm.dailyLossPct * 0.92 && worstIntrabarDdPct < firm.maxDdPct * 0.92 && breachRatePct <= 15;
    const consistencyOk = avgBestTradeSharePct <= firm.maxBestTradeSharePct;
    const qualified = safeDd && consistencyOk && regularStressOk && m.profitFactor >= 1.3 && (passRatePct >= 20 || (phase1RatePct >= 40 && m.returnPct > 8));

    firmResults.push({
      firmId: firm.id,
      firmName: firm.name,
      connector: firm.connector,
      windows: runs.length,
      passRatePct,
      payoutRatePct,
      phase1RatePct,
      breachRatePct,
      worstIntrabarDdPct,
      worstDailyDropPct,
      avgBestTradeSharePct,
      medianDaysToPass,
      netEvUsd,
      safeDd,
      consistencyOk,
      qualified,
    });
  }

  firmResults.sort((a, b) => (Number(b.qualified) - Number(a.qualified)) || (b.passRatePct - a.passRatePct) || (a.breachRatePct - b.breachRatePct));
  const compatibleFirms = firmResults.filter((f) => f.qualified).map((f) => f.firmName);
  const bestFirm = firmResults[0] || null;

  const blockers = [];
  if (!regularStressOk) blockers.push('לא שרד מבחן עומס 2x עמלות/סליפג׳');
  if (bestFirm && bestFirm.breachRatePct > 15) blockers.push(`שיעור פסילה גבוה מדי (${bestFirm.breachRatePct}% בחלונות מתגלגלים)`);
  if (bestFirm && bestFirm.worstDailyDropPct >= 4.5) blockers.push(`ירידה יומית תוך-נרית חריגה (${bestFirm.worstDailyDropPct}%)`);
  if (bestFirm && !bestFirm.consistencyOk) blockers.push(`חריגת חוק עקביות (עסקה מובילה ${bestFirm.avgBestTradeSharePct}%)`);
  if (m.profitFactor < 1.3) blockers.push(`Profit Factor תחת עלויות נוסטרו נמוך (${m.profitFactor})`);
  if (!compatibleFirms.length && !blockers.length) blockers.push('קצב צבירת תשואה איטי מדי למעבר מבחן יחיד (מתאים כרכיב בתיק משולב / Book)');

  const bookReady = bestFirm && bestFirm.breachRatePct <= 10 && m.profitFactor >= 1.3 && regularStressOk;
  const verdict = compatibleFirms.length > 0
    ? 'QUALIFIED_NOSTRO'
    : bookReady
      ? 'BOOK_COMPONENT_ONLY'
      : 'BLOCKED';

  const label = verdict === 'QUALIFIED_NOSTRO'
    ? `🏆 כשיר לנוסטרו (${compatibleFirms.length} חברות)`
    : verdict === 'BOOK_COMPONENT_ONLY'
      ? '🧩 כשיר כחלק מתיק נוסטרו משולב (Book)'
      : '⛔ חסום לנוסטרו';

  return {
    verdict,
    label,
    compatibleFirms,
    firms: firmResults,
    bestFirm,
    blockers,
    metrics: {
      returnPct: m.returnPct,
      grossReturnPct: m.grossReturnPct,
      profitFactor: m.profitFactor,
      intrabarMaxDrawdownPct: m.intrabarMaxDrawdownPct,
      totalFees: m.totalFees,
      totalFunding: m.totalFunding,
      totalSlippage: m.totalSlippage,
      trades: m.trades,
    },
  };
}

/**
 * Full Dual-Track Strict Real-World Audit for one bot/strategy on real historical candles.
 */
export function runStrictRealityProof({
  botId,
  name,
  symbol,
  tf = '1d',
  strategyId,
  params = null,
  filters = {},
  candles = [],
}) {
  const strat = STRATEGIES[strategyId];
  if (!strat || !Array.isArray(candles) || candles.length < 220) {
    return {
      ok: false,
      botId,
      name: name || botId,
      symbol,
      tf,
      strategyId,
      error: `אין מספיק היסטוריה אמיתית (${candles?.length || 0} נרות; נדרשים ≥220)`,
    };
  }

  const useParams = { ...(defaultsFor(strategyId) || {}), ...(params || {}) };
  const regProfile = realityProfileFor(symbol, 'regular');
  const barsPerYear = BARS_PER_YEAR[tf] || 365;
  const baseCfg = {
    ...regProfile,
    ...filters,
    barsPerYear,
    symbol,
    // Venue schedule: crypto funding every 8h, equity per-share commission, MT5
    // swap with a triple Wednesday charge.
    venue: isCryptoSymbol(symbol) ? 'crypto' : 'equity',
  };

  // Benchmark: holding the same asset over the same window, net of one entry fee.
  const benchmark = buyHoldReturn(candles, {
    startIdx: Math.min(220, Math.max(60, Math.floor(candles.length * 0.2))),
    commissionRate: baseCfg.takerFee || 0.0005,
  });

  // Frozen holdout: the last 15% of bars, with a gap, that no tuning touched.
  const holdoutSplit = splitFrozenHoldout(candles);
  let frozenHoldout = { ok: false, reasons: [holdoutSplit.ok ? 'טרם נמדד' : 'היסטוריה קצרה מדי'] };
  if (holdoutSplit.ok) {
    const run = runBacktest(candles, strategyId, useParams, { ...baseCfg, startIdx: holdoutSplit.holdoutStart });
    frozenHoldout = {
      ...frozenHoldoutVerdict(run.metrics),
      bars: holdoutSplit.holdoutBars,
      gapBars: holdoutSplit.gapBars,
      returnPct: run.metrics?.returnPct ?? 0,
      trades: run.metrics?.trades ?? 0,
    };
  }

  // 1. Expanding 3-Fold Walk-Forward OOS under strict realistic execution
  const windows = walkForwardWindows(candles, { folds: 3, warmup: Math.max(strat.warmup || 60, 80), minTestBars: 60 });
  const folds = [];
  const pooledOosTrades = [];
  let worstFoldIntrabarDd = 0;

  for (const w of windows) {
    const r = runBacktest(candles, strategyId, useParams, { ...baseCfg, startIdx: w.testFrom, endIdx: w.testTo });
    const fm = r.metrics;
    const positive = fm.returnPct > 0 && fm.profitFactor >= 1.05 && fm.trades >= 3;
    if ((fm.intrabarMaxDrawdownPct || 0) > worstFoldIntrabarDd) {
      worstFoldIntrabarDd = fm.intrabarMaxDrawdownPct || 0;
    }
    folds.push({
      fold: w.fold,
      from: candles[w.testFrom]?.t ? new Date(candles[w.testFrom].t).toISOString().slice(0, 10) : '—',
      to: candles[w.testTo - 1]?.t ? new Date(candles[w.testTo - 1].t).toISOString().slice(0, 10) : '—',
      trades: fm.trades,
      returnPct: fm.returnPct,
      grossReturnPct: fm.grossReturnPct,
      profitFactor: fm.profitFactor,
      winRate: fm.winRate,
      expectancyR: fm.avgR,
      intrabarDdPct: fm.intrabarMaxDrawdownPct,
      positive,
    });
    pooledOosTrades.push(...(r.trades || []));
  }

  const oos = summarizeTrades(pooledOosTrades, regProfile.capital);
  const positiveFolds = folds.filter((f) => f.positive).length;

  // 2. Full-History Realistic Run (for total intrabar DD and gross-vs-net friction waterfall)
  const fullRealistic = runBacktest(candles, strategyId, useParams, baseCfg);
  const fullMetrics = fullRealistic.metrics || {};

  // 3. Brutal 2x Friction Stress Test (doubles fees, spread, slippage, and funding on OOS window!)
  const oosStart = windows[0]?.testFrom || Math.floor(candles.length * 0.5);
  const stress2x = runBacktest(candles, strategyId, useParams, {
    ...baseCfg,
    startIdx: oosStart,
    costMultiplier: 2.0,
  });
  const stressMetrics = stress2x.metrics || {};
  const stressSurvives = stressMetrics.returnPct > 0 && stressMetrics.profitFactor >= 1.10;

  // 4. Monte Carlo 400-path Bootstrap on OOS trades
  const mc = runMonteCarloBootstrap(pooledOosTrades, `${botId}_${symbol}_${tf}`, 400);

  // 5. Bull / Sideways / Bear Regime Breakdown on OOS trades
  const regimes = computeRegimeBreakdown(candles, pooledOosTrades);

  // 6. Track A (Regular Live) — 7 Hard Real-World Gates
  const intrabarDd = Math.max(oos.maxDrawdownPct, worstFoldIntrabarDd);
  const gates = [
    { id: 'sample', label: 'מדגם OOS מספק (≥15 עסקאות)', pass: oos.trades >= 15, actual: `${oos.trades} עסקאות` },
    { id: 'folds', label: 'עקביות Walk-Forward (≥2/3 חלונות חיוביים)', pass: folds.length > 0 && positiveFolds >= Math.max(2, Math.ceil(folds.length * 0.66)), actual: `${positiveFolds}/${folds.length} חלונות` },
    { id: 'expectancy', label: 'תוחלת נטו אחרי חיכוך (≥+0.12R)', pass: oos.expectancyR >= 0.12, actual: `${oos.expectancyR}R` },
    { id: 'pf', label: 'Profit Factor נטו (≥1.35)', pass: oos.profitFactor >= 1.35, actual: `${oos.profitFactor}` },
    { id: 'dd', label: 'Drawdown תוך-נרי מרוסן (≤18%)', pass: intrabarDd <= 18.0, actual: `${intrabarDd.toFixed(1)}%` },
    { id: 'stress2x', label: 'שרידות מבחן עומס ×2 עמלות/סליפג׳/מימון', pass: stressSurvives, actual: `PF ${stressMetrics.profitFactor} · ${stressMetrics.returnPct >= 0 ? '+' : ''}${stressMetrics.returnPct}%` },
    { id: 'mc', label: 'שרידות Monte Carlo (95% DD ≤25%, הסתברות רווח ≥75%)', pass: mc.mc95DrawdownPct <= 25.0 && mc.mcProbPositivePct >= 75, actual: `95% DD ${mc.mc95DrawdownPct}% · רווח ${mc.mcProbPositivePct}%` },
  ];

  const passedGates = gates.filter((g) => g.pass).length;
  const failedGates = gates.filter((g) => !g.pass);

  const regularVerdict = passedGates === gates.length
    ? 'QUALIFIED_LIVE'
    : (passedGates >= 5 && oos.profitFactor >= 1.15 && oos.totalReturnPct > 0)
      ? 'SHADOW_PAPER_ONLY'
      : 'BLOCKED';

  const regularLabel = regularVerdict === 'QUALIFIED_LIVE'
    ? '✅ כשיר לחיבור חי (מסחר רגיל)'
    : regularVerdict === 'SHADOW_PAPER_ONLY'
      ? '🧪 נייר / צל בלבד (קרוב לכשירות)'
      : '⛔ חסום למסחר רגיל';

  // 7. Track B (Nostro / Prop-Firm) — Strict Rolling Intrabar Audit
  const nostro = auditNostroPropTrack(candles, strategyId, useParams, filters, symbol, tf, stressSurvives);

  // 8. Unified Readiness Score (0–100) & Recommended Live Track / Broker
  let score = Math.round((passedGates / gates.length) * 65);
  if (stressSurvives) score += 10;
  if (oos.profitFactor >= 1.8) score += 8;
  if (oos.expectancyR >= 0.25) score += 7;
  if (nostro.verdict === 'QUALIFIED_NOSTRO') score += 10;
  else if (nostro.verdict === 'BOOK_COMPONENT_ONLY') score += 5;
  score = Math.max(0, Math.min(100, score));

  const recommendedTrack = regularVerdict === 'QUALIFIED_LIVE' && nostro.verdict === 'QUALIFIED_NOSTRO'
    ? 'both'
    : regularVerdict === 'QUALIFIED_LIVE'
      ? 'regular'
      : nostro.verdict === 'QUALIFIED_NOSTRO'
        ? 'nostro'
        : nostro.verdict === 'BOOK_COMPONENT_ONLY'
          ? 'nostro_book'
          : 'none';

  const recommendedBroker = recommendedTrack === 'nostro' || recommendedTrack === 'both'
    ? (nostro.bestFirm?.firmId || 'ftmo')
    : regProfile.recommendedBroker;

  const spanYears = candles[0]?.t && candles[candles.length - 1]?.t
    ? +((candles[candles.length - 1].t - candles[0].t) / (365.25 * DAY_MS)).toFixed(1)
    : 0;

  // Nostro is a challenge book, not an investment account. Score the target, the
  // trades available in the window, the best-trade share and the time to target.
  const tradesPerYear = spanYears > 0 ? Math.max(1, Math.round((oos.trades || 0) / spanYears)) : 15;
  const w = Math.max(0.05, Math.min(0.95, (Number(oos.winRate) || 45) / 100));
  const pf = Math.max(0.1, Number(oos.profitFactor) || 1);
  const payoffRatio = Math.max(0.2, (pf * (1 - w)) / w);
  const bestR = (pooledOosTrades || []).reduce((mx, t) => Math.max(mx, Number(t.rMultiple) || 0), 0);
  const challengeBook = buildChallengeBook({
    targetPct: 10,
    windowDays: 90,
    riskPerTradePct: 0.6,
    tradesPerYear,
    expectancyR: oos.expectancyR,
    winRate: w,
    payoffRatio,
    largestTradeR: bestR || 3,
  });

  return {
    ok: true,
    botId,
    name: name || `${STRATEGIES[strategyId]?.label || strategyId} · ${symbol} ${tf}`,
    symbol,
    tf,
    strategyId,
    strategyLabel: STRATEGIES[strategyId]?.label || strategyId,
    params: useParams,
    filters,
    dataMeta: {
      bars: candles.length,
      spanYears,
      from: candles[0]?.t ? new Date(candles[0].t).toISOString().slice(0, 10) : '—',
      to: candles[candles.length - 1]?.t ? new Date(candles[candles.length - 1].t).toISOString().slice(0, 10) : '—',
      provider: candles.__provider || 'Live',
      synthetic: !!candles.__synthetic,
    },
    executionAssumptions: {
      nextBarOpen: true,
      gapStopFill: true,
      spreadBps: Math.round((baseCfg.spread || 0) * 10000),
      takerFeeBps: Math.round((baseCfg.takerFee || 0) * 10000),
      entrySlippageBps: baseCfg.entrySlippageBps,
      stopSlippageBps: baseCfg.stopSlippageBps,
      fundingAnnualPct: +((baseCfg.fundingRatePerDay || 0) * 365 * 100).toFixed(1),
    },
    regular: {
      verdict: regularVerdict,
      label: regularLabel,
      passedGates,
      totalGates: gates.length,
      gates,
      blockers: failedGates.map((g) => `${g.label} (נמדד: ${g.actual})`),
      oos,
      folds,
      positiveFolds,
      totalFolds: folds.length,
      fullRealistic: {
        returnPct: fullMetrics.returnPct,
        grossReturnPct: fullMetrics.grossReturnPct,
        profitFactor: fullMetrics.profitFactor,
        intrabarMaxDrawdownPct: fullMetrics.intrabarMaxDrawdownPct,
        totalFees: fullMetrics.totalFees,
        totalFunding: fullMetrics.totalFunding,
        totalSlippage: fullMetrics.totalSlippage,
        trades: fullMetrics.trades,
      },
      stress2x: {
        survives: stressSurvives,
        returnPct: stressMetrics.returnPct,
        profitFactor: stressMetrics.profitFactor,
        maxDrawdownPct: stressMetrics.intrabarMaxDrawdownPct,
        trades: stressMetrics.trades,
      },
      monteCarlo: mc,
      regimes,
    },
    nostro,
    benchmark,
    frozenHoldout,
    challengeBook,
    executionModel: 'strict-next-bar',
    readinessScore: score,
    recommendedTrack,
    recommendedBroker,
    regularBroker: regProfile.recommendedBroker,
    auditedAt: new Date().toISOString(),
  };
}

/**
 * Strictly audit a diversified Multi-Asset Nostro Book (combining the strongest uncorrelated
 * qualified bots across crypto + US equities onto ONE shared $100K Prop-Firm account with
 * realistic MT5 friction, overnight swap, and conservative intrabar worst-case equity).
 */
export function auditMultiAssetNostroBook({ legs = [], candleMap, riskPerLeg = 0.007, maxLegs = 8 } = {}) {
  // Select truly diversified legs: max 1 leg per symbol and max 3 crypto legs total
  // so a single correlated crypto flash-crash cannot trigger a 5% prop-firm daily breach.
  const chosen = [];
  const symCounts = new Map();
  let cryptoLegs = 0;
  for (const leg of legs) {
    if (chosen.length >= maxLegs) break;
    const sc = symCounts.get(leg.symbol) || 0;
    if (sc >= 1) continue;
    const crypto = isCryptoSymbol(leg.symbol);
    if (crypto && cryptoLegs >= 3) continue;
    const candles = candleMap?.get?.(`${leg.symbol}_${leg.tf}`);
    if (!candles || candles.length < 300) continue;
    symCounts.set(leg.symbol, sc + 1);
    if (crypto) cryptoLegs += 1;
    chosen.push({ ...leg, candles });
  }

  if (chosen.length < 2) {
    return { ok: false, reason: 'נדרשים לפחות 2 בוטים כשירים מנכסים שונים לבניית תיק נוסטרו משולב (Book)' };
  }

  const ACCOUNT = 100000;
  const legRuns = [];
  const allDayKeys = new Set();

  for (const leg of chosen) {
    const propProfile = realityProfileFor(leg.symbol, 'nostro');
    const bt = runBacktest(leg.candles, leg.strategyId, leg.params || defaultsFor(leg.strategyId), {
      ...propProfile,
      ...(leg.filters || {}),
      volTarget: true,
      capital: ACCOUNT,
      riskPerTrade: riskPerLeg,
      barsPerYear: BARS_PER_YEAR[leg.tf] || 365,
    });
    const byDay = new Map();
    for (const pt of bt.curve || []) {
      const k = new Date(pt.t).toISOString().slice(0, 10);
      const prev = byDay.get(k);
      byDay.set(k, {
        t: pt.t,
        v: pt.v,
        low: prev ? Math.min(prev.low, Number.isFinite(pt.low) ? pt.low : pt.v) : (Number.isFinite(pt.low) ? pt.low : pt.v),
      });
      allDayKeys.add(k);
    }
    legRuns.push({
      botId: leg.botId,
      name: leg.name,
      symbol: leg.symbol,
      tf: leg.tf,
      strategyId: leg.strategyId,
      strategyLabel: leg.strategyLabel || leg.strategyId,
      byDay,
      trades: bt.trades || [],
      metrics: bt.metrics || {},
    });
  }

  // Build shared overlapping timeline (start when at least 50% of legs have real data)
  const sortedDays = Array.from(allDayKeys).sort();
  const minLiveLegs = Math.max(2, Math.ceil(legRuns.length * 0.5));
  const combinedCurve = [];
  const lastVal = new Map();
  let startTs = null;

  for (const dayKey of sortedDays) {
    let liveCount = 0;
    let sumDeltaClose = 0;
    let sumDeltaLow = 0;
    let dayTs = Date.parse(`${dayKey}T00:00:00Z`);

    for (const lr of legRuns) {
      const pt = lr.byDay.get(dayKey);
      if (pt) {
        lastVal.set(lr.botId, pt.v);
        liveCount += 1;
        sumDeltaClose += (pt.v - ACCOUNT);
        sumDeltaLow += (pt.low - ACCOUNT);
        dayTs = pt.t;
      } else if (lastVal.has(lr.botId)) {
        liveCount += 1;
        const lv = lastVal.get(lr.botId);
        sumDeltaClose += (lv - ACCOUNT);
        sumDeltaLow += (lv - ACCOUNT);
      }
    }

    if (liveCount < minLiveLegs) continue;
    if (startTs == null) startTs = dayTs;

    // Normalize relative to starting point so combined account starts at exactly $100,000
    combinedCurve.push({ t: dayTs, rawClose: ACCOUNT + sumDeltaClose, rawLow: ACCOUNT + sumDeltaLow });
  }

  if (combinedCurve.length < 60) {
    return { ok: false, reason: 'טווח החפיפה בין הנכסים קצר מדי לבדיקת Book' };
  }

  const offset = combinedCurve[0].rawClose - ACCOUNT;
  const curve = combinedCurve.map((p) => ({
    t: p.t,
    v: +(p.rawClose - offset).toFixed(2),
    low: +(p.rawLow - offset).toFixed(2),
  }));

  const allTrades = legRuns
    .flatMap((lr) => lr.trades.map((tr) => ({ ...tr, botId: lr.botId, symbol: lr.symbol })))
    .filter((tr) => (tr.at || 0) >= curve[0].t)
    .sort((a, b) => (a.at || 0) - (b.at || 0));

  const firmResults = [];
  for (const firm of STRICT_PROP_FIRMS) {
    const windowMs = firm.windowDays * DAY_MS;
    const tStart = curve[0].t;
    const tEnd = curve[curve.length - 1].t;
    const usableSpan = tEnd - tStart - windowMs;
    const windowCount = usableSpan > 0 ? Math.min(18, Math.max(5, Math.floor(usableSpan / (45 * DAY_MS)))) : 1;

    const runs = [];
    for (let w = 0; w < windowCount; w++) {
      const t0 = windowCount === 1 ? tStart : tStart + Math.round((usableSpan * w) / Math.max(1, windowCount - 1));
      const t1 = t0 + windowMs;
      const cSlice = curve.filter((pt) => pt.t >= t0 && pt.t <= t1);
      if (cSlice.length < 15) continue;
      const tSlice = allTrades.filter((tr) => (tr.at || 0) >= t0 && (tr.at || 0) <= t1);
      runs.push(evaluatePropWindow(cSlice, tSlice, firm));
    }

    const total = Math.max(1, runs.length);
    const passed = runs.filter((r) => r.outcome === 'funded' || r.outcome === 'payout').length;
    const payouts = runs.filter((r) => r.outcome === 'payout').length;
    const phase1Only = runs.filter((r) => r.outcome === 'phase1').length;
    const breached = runs.filter((r) => r.outcome === 'breached').length;
    const passRatePct = +((passed / total) * 100).toFixed(1);
    const payoutRatePct = +((payouts / total) * 100).toFixed(1);
    const phase1RatePct = +(((passed + phase1Only) / total) * 100).toFixed(1);
    const breachRatePct = +((breached / total) * 100).toFixed(1);
    const worstIntrabarDdPct = +Math.max(0, ...runs.map((r) => r.maxDdPct || 0)).toFixed(2);
    const worstDailyDropPct = +Math.max(0, ...runs.map((r) => r.maxDailyDropPct || 0)).toFixed(2);
    const avgBestTradeSharePct = runs.length
      ? +(runs.reduce((s, r) => s + (r.bestTradeSharePct || 0), 0) / runs.length).toFixed(1)
      : 0;
    const passDays = runs.map((r) => r.daysToPass).filter((d) => Number.isFinite(d)).sort((a, b) => a - b);
    const medianDaysToPass = passDays.length ? passDays[Math.floor(passDays.length / 2)] : null;
    const netEvUsd = Math.round(runs.reduce((s, r) => s + (r.netUsd || 0), 0) / total);

    const qualified = breachRatePct <= 15 && worstDailyDropPct < firm.dailyLossPct * 0.95 && netEvUsd > 0 && passRatePct >= 40;

    firmResults.push({
      firmId: firm.id,
      firmName: firm.name,
      connector: firm.connector,
      windows: runs.length,
      passRatePct,
      payoutRatePct,
      phase1RatePct,
      breachRatePct,
      worstIntrabarDdPct,
      worstDailyDropPct,
      avgBestTradeSharePct,
      medianDaysToPass,
      netEvUsd,
      qualified,
    });
  }

  firmResults.sort((a, b) => (Number(b.qualified) - Number(a.qualified)) || (b.netEvUsd - a.netEvUsd));
  const compatibleFirms = firmResults.filter((f) => f.qualified).map((f) => f.firmName);
  const summaryStats = summarizeTrades(allTrades, ACCOUNT);

  return {
    ok: true,
    bookId: 'alta_strict_nostro_book_v2',
    name: `Alta Strict Multi-Asset Nostro Book (${legRuns.length} רגליים מאומתות)`,
    riskPerLegPct: +(riskPerLeg * 100).toFixed(2),
    from: new Date(curve[0].t).toISOString().slice(0, 10),
    to: new Date(curve[curve.length - 1].t).toISOString().slice(0, 10),
    legs: legRuns.map((lr) => ({
      botId: lr.botId,
      name: lr.name,
      symbol: lr.symbol,
      tf: lr.tf,
      strategyId: lr.strategyId,
      strategyLabel: lr.strategyLabel,
      trades: lr.trades.length,
      pf: lr.metrics.profitFactor,
      returnPct: lr.metrics.returnPct,
    })),
    combinedMetrics: {
      totalReturnPct: +(((curve[curve.length - 1].v - ACCOUNT) / ACCOUNT) * 100).toFixed(1),
      profitFactor: summaryStats.profitFactor,
      winRate: summaryStats.winRate,
      expectancyR: summaryStats.expectancyR,
      trades: allTrades.length,
      frictionDragPct: summaryStats.frictionDragPct,
    },
    qualified: compatibleFirms.length > 0,
    verdict: compatibleFirms.length > 0 ? 'QUALIFIED_NOSTRO_BOOK' : 'BOOK_NEEDS_TUNING',
    label: compatibleFirms.length > 0
      ? `🏆 תיק נוסטרו משולב כשיר לחיבור (${compatibleFirms.length} חברות)`
      : '⚠️ תיק ה-Book נבדק ודורש כיול סיכון נוסף',
    compatibleFirms,
    firms: firmResults,
    auditedAt: new Date().toISOString(),
  };
}

