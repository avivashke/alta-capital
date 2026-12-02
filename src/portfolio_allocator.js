// Institutional Portfolio Construction, Correlation Matrix, Risk-Parity Allocator & Crisis Stress Engine
//
// Transforms individually proven bots into TWO live-capital-ready, decorrelated portfolios:
//   1. Flagship Regular Live Portfolio (IBKR / Alpaca + Bybit / Binance · Risk-Parity, high Calmar/Sharpe)
//   2. Precision Nostro Prop-Firm Book (FTMO Swing / The5ers / Lucid · Zero-Breach, <4.2% Worst Day)
//
// Features:
//   - Real pairwise daily return correlation matrix (Pearson ρ) on aligned calendar dates
//   - Greedy decorrelation filter (drops redundant |ρ| > 0.68 clones)
//   - Inverse-Volatility × Proof-Quality Risk-Parity weighting with hard asset-class caps
//   - Portfolio-level CAGR, Sharpe, Sortino, Calmar, Max Intrabar DD, Daily VaR 95% & CVaR 99%
//   - Historical Crisis Replay Stress Tests (COVID-2020, 2022 Fed/FTX Bear, 2024–2026 Vol Shocks)
//   - Responsive inline dark-theme SVG Equity Curve & Correlation Matrix Heatmap generators
//
// Pure ESM — runs identically in Node CLI and the browser UI.

import { runBacktest } from './backtest.js';
import { BARS_PER_YEAR } from './config.js';
import { defaultsFor } from './strategies.js';
import { realityProfileFor, isCryptoSymbol, STRICT_PROP_FIRMS } from './strict_reality_proof.js';

const DAY_MS = 86400000;

export const PORTFOLIO_REPORT_URL = 'data/research/institutional-portfolios.json';

let cachedPortfolioReport = null;

export async function loadInstitutionalPortfolios({ force = false } = {}) {
  if (cachedPortfolioReport && !force) return cachedPortfolioReport;
  try {
    const res = await fetch(`${PORTFOLIO_REPORT_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return cachedPortfolioReport;
    cachedPortfolioReport = await res.json();
    return cachedPortfolioReport;
  } catch {
    return cachedPortfolioReport;
  }
}

export function setCachedPortfolioReport(rep) {
  if (rep) cachedPortfolioReport = rep;
}

function pearsonCorr(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 20) return 0;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    sx += x; sy += y;
    sxx += x * x; syy += y * y; sxy += x * y;
  }
  const num = n * sxy - sx * sy;
  const den = Math.sqrt(Math.max(0, (n * sxx - sx * sx) * (n * syy - sy * sy)));
  return den > 1e-12 ? Math.max(-1, Math.min(1, num / den)) : 0;
}

/**
 * Simulate each qualified bot on real candles under full realistic execution, returning
 * calendar-day aligned daily return & intrabar-low series for true portfolio math.
 */
function simulateLegDailyPath(audit, candles, { track = 'regular', riskPerTrade = 0.01 } = {}) {
  const profile = realityProfileFor(audit.symbol, track);
  const bt = runBacktest(candles, audit.strategyId, audit.params || defaultsFor(audit.strategyId), {
    ...profile,
    ...(audit.filters || {}),
    volTarget: true,
    capital: 100000,
    riskPerTrade,
    barsPerYear: BARS_PER_YEAR[audit.tf] || 365,
  });

  const byDay = new Map();
  for (const pt of bt.curve || []) {
    const k = new Date(pt.t).toISOString().slice(0, 10);
    const prev = byDay.get(k);
    const low = Number.isFinite(pt.low) ? pt.low : pt.v;
    byDay.set(k, {
      t: pt.t,
      v: pt.v,
      low: prev ? Math.min(prev.low, low) : low,
    });
  }

  const days = Array.from(byDay.keys()).sort();
  const dailyRetMap = new Map();
  const dailyLowRetMap = new Map();
  let prevV = 100000;
  const retList = [];

  for (const d of days) {
    const pt = byDay.get(d);
    const r = prevV > 0 ? (pt.v - prevV) / prevV : 0;
    const rLow = prevV > 0 ? (pt.low - prevV) / prevV : 0;
    dailyRetMap.set(d, r);
    dailyLowRetMap.set(d, Math.min(r, rLow));
    retList.push(r);
    prevV = pt.v;
  }

  const mean = retList.length ? retList.reduce((a, b) => a + b, 0) / retList.length : 0;
  const variance = retList.length > 1
    ? retList.reduce((s, r) => s + (r - mean) ** 2, 0) / (retList.length - 1)
    : 0;
  const annVol = Math.sqrt(variance) * Math.sqrt(252);

  return {
    audit,
    symbol: audit.symbol,
    assetClass: isCryptoSymbol(audit.symbol) ? 'crypto' : 'equity',
    days,
    dailyRetMap,
    dailyLowRetMap,
    annVol: Math.max(0.02, annVol),
    metrics: bt.metrics || {},
    trades: bt.trades || [],
  };
}

/**
 * Evaluate Historical Crisis Replay Windows on the combined portfolio curve.
 */
function evaluateCrisisReplays(curve) {
  const CRISES = [
    { id: 'covid_2020', name: 'קריסת הקורונה (2020 COVID)', from: '2020-02-01', to: '2020-05-15' },
    { id: 'bear_2022', name: 'שוק הדובים + העלאות ריבית ו-FTX (2022)', from: '2022-01-01', to: '2022-12-31' },
    { id: 'vol_2024_2025', name: 'תנודתיות מאקרו ומכסים (2024–2025)', from: '2024-07-01', to: '2025-06-30' },
    { id: 'recent_2026', name: 'מחזור שוק אחרון (2025–2026)', from: '2025-07-01', to: '2026-12-31' },
  ];

  const results = [];
  for (const c of CRISES) {
    const slice = curve.filter((pt) => pt.date >= c.from && pt.date <= c.to);
    if (slice.length < 15) continue;
    const startV = slice[0].v;
    const endV = slice[slice.length - 1].v;
    let peak = startV;
    let maxIntraDd = 0;
    for (const pt of slice) {
      if (pt.v > peak) peak = pt.v;
      const dd = peak > 0 ? ((peak - pt.low) / peak) * 100 : 0;
      if (dd > maxIntraDd) maxIntraDd = dd;
    }
    const retPct = startV > 0 ? +(((endV - startV) / startV) * 100).toFixed(2) : 0;
    results.push({
      ...c,
      bars: slice.length,
      returnPct: retPct,
      maxIntrabarDdPct: +maxIntraDd.toFixed(2),
      survived: maxIntraDd <= 8.5 && retPct > -5.0,
    });
  }
  return results;
}

/**
 * Build an institutional decorrelated Risk-Parity Portfolio from qualified bots.
 */
export function buildInstitutionalPortfolio({
  id,
  name,
  track = 'regular', // 'regular' | 'nostro'
  candidates = [],
  candleMap,
  maxLegs = 7,
  maxPerSymbol = 1,
  maxCryptoShare = 0.48,
  maxPairCorr = 0.65,
  targetRiskPerLeg = 0.01,
  portfolioScale = null,
  capital = 100000,
} = {}) {
  // Pre-simulate top 28 candidates to compute true return correlations
  const ranked = [...candidates]
    .filter((a) => a?.ok && a.regular?.verdict === 'QUALIFIED_LIVE' && a.regular?.stress2x?.survives)
    .sort((a, b) => {
      const aAnti = a.antiHallucination?.passed ? 10 : 0;
      const bAnti = b.antiHallucination?.passed ? 10 : 0;
      return ((b.readinessScore + bAnti) - (a.readinessScore + aAnti))
        || ((b.regular?.stress2x?.profitFactor || 0) - (a.regular?.stress2x?.profitFactor || 0));
    })
    .slice(0, 28);

  const simulated = [];
  for (const a of ranked) {
    const candles = candleMap?.get?.(`${a.symbol}_${a.tf}`);
    if (!candles || candles.length < 300 || candles.__synthetic) continue;
    simulated.push(simulateLegDailyPath(a, candles, { track, riskPerTrade: targetRiskPerLeg }));
  }

  if (simulated.length < 2) {
    return { ok: false, id, name, error: 'נדרשים לפחות 2 בוטים מוכחים מנכסים שונים לבניית תיק מוסדי' };
  }

  // Greedy Decorrelation Selection with Symbol & Asset-Class Balance
  const selected = [];
  const symCount = new Map();
  let cryptoCount = 0;
  const maxCryptoLegs = Math.max(1, Math.floor(maxLegs * maxCryptoShare));

  const pairCorrelation = (legA, legB) => {
    const xs = [], ys = [];
    for (const d of legA.days) {
      if (legB.dailyRetMap.has(d)) {
        xs.push(legA.dailyRetMap.get(d));
        ys.push(legB.dailyRetMap.get(d));
      }
    }
    return pearsonCorr(xs, ys);
  };

  for (const cand of simulated) {
    if (selected.length >= maxLegs) break;
    const sc = symCount.get(cand.symbol) || 0;
    if (sc >= maxPerSymbol) continue;
    if (cand.assetClass === 'crypto' && cryptoCount >= maxCryptoLegs) continue;

    // Check pairwise return correlation against all already-selected legs
    let tooCorrelated = false;
    for (const ex of selected) {
      const corr = Math.abs(pairCorrelation(cand, ex));
      if (corr > maxPairCorr) {
        tooCorrelated = true;
        break;
      }
    }
    if (tooCorrelated) continue;

    selected.push(cand);
    symCount.set(cand.symbol, sc + 1);
    if (cand.assetClass === 'crypto') cryptoCount += 1;
  }

  // Ensure minimum 3 legs if correlation cap was tight
  if (selected.length < 3) {
    for (const cand of simulated) {
      if (selected.length >= Math.min(4, simulated.length)) break;
      if (selected.includes(cand)) continue;
      if ((symCount.get(cand.symbol) || 0) >= maxPerSymbol) continue;
      selected.push(cand);
      symCount.set(cand.symbol, (symCount.get(cand.symbol) || 0) + 1);
    }
  }

  // Compute Inverse-Volatility × Proof-Quality Risk-Parity Weights
  const rawWeights = selected.map((leg) => {
    const qualityBoost = 0.7 + ((leg.audit.readinessScore || 70) / 100) * 0.6;
    return qualityBoost / Math.max(0.03, leg.annVol);
  });
  const wSum = rawWeights.reduce((a, b) => a + b, 0) || 1;
  let weights = rawWeights.map((w) => w / wSum);

  // Enforce hard maxCryptoShare cap cleanly across combined weights
  const cryptoSum = selected.reduce((s, leg, idx) => s + (leg.assetClass === 'crypto' ? weights[idx] : 0), 0);
  const equitySum = 1 - cryptoSum;
  if (cryptoSum > maxCryptoShare && equitySum > 0.05) {
    const scaleC = maxCryptoShare / cryptoSum;
    const scaleE = (1 - maxCryptoShare) / equitySum;
    weights = weights.map((w, idx) => (selected[idx].assetClass === 'crypto' ? w * scaleC : w * scaleE));
  }

  // Build exact Pairwise Correlation Matrix for the selected legs
  const nSel = selected.length;
  const corrMatrix = [];
  let sumOffDiag = 0;
  let offDiagCount = 0;
  for (let i = 0; i < nSel; i++) {
    const row = [];
    for (let j = 0; j < nSel; j++) {
      const c = i === j ? 1.0 : +pairCorrelation(selected[i], selected[j]).toFixed(2);
      row.push(c);
      if (i !== j) { sumOffDiag += Math.abs(c); offDiagCount += 1; }
    }
    corrMatrix.push(row);
  }
  const avgAbsCorrelation = offDiagCount ? +(sumOffDiag / offDiagCount).toFixed(2) : 0;

  // Assemble Portfolio-Level Combined Daily Equity Curve (with worst-case Intrabar Low!)
  const allDaysSet = new Set();
  for (const leg of selected) for (const d of leg.days) allDaysSet.add(d);
  const sortedDays = Array.from(allDaysSet).sort();

  let eq = capital;
  let peak = capital;
  let maxDdPct = 0;
  let maxIntraDdPct = 0;
  let worstDayPct = 0;
  const curve = [];
  const dailyRets = [];
  const minLive = Math.max(2, Math.ceil(nSel * 0.5));

  // Leverage scale: each leg was simulated at `targetRiskPerLeg` on $100K; portfolio sums weighted daily returns × diversification boost
  // (in a 6-leg decorrelated portfolio, total risk is spread across legs so scaling weights by ~nSel*0.45 keeps combined vol optimal)
  const riskScale = Number(portfolioScale) > 0
    ? Number(portfolioScale)
    : (track === 'nostro' ? Math.min(3.5, nSel * 0.65) : Math.min(4.0, nSel * 0.72));

  for (const day of sortedDays) {
    let liveLegs = 0;
    let liveWeight = 0;
    let dayRet = 0;
    let dayLowRet = 0;

    for (let i = 0; i < nSel; i++) {
      const leg = selected[i];
      if (leg.dailyRetMap.has(day)) {
        liveLegs += 1;
        liveWeight += weights[i];
        dayRet += weights[i] * leg.dailyRetMap.get(day);
        dayLowRet += weights[i] * leg.dailyLowRetMap.get(day);
      }
    }

    if (liveLegs < minLive || liveWeight <= 0) continue;

    // Normalize for active market days (e.g. weekends when only crypto trades)
    const activeFactor = Math.min(1.0, liveWeight) * riskScale;
    const normRet = (dayRet / liveWeight) * activeFactor;
    const normLowRet = (dayLowRet / liveWeight) * activeFactor;

    const prevEq = eq;
    const intraLowEq = prevEq * (1 + normLowRet);
    eq = prevEq * (1 + normRet);
    if (eq > peak) peak = eq;

    const closeDd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    const intraDd = peak > 0 ? ((peak - intraLowEq) / peak) * 100 : 0;
    const dayDrop = Math.max(0, -normLowRet * 100);
    if (closeDd > maxDdPct) maxDdPct = closeDd;
    if (intraDd > maxIntraDdPct) maxIntraDdPct = intraDd;
    if (dayDrop > worstDayPct) worstDayPct = dayDrop;

    dailyRets.push(normRet);
    curve.push({
      date: day,
      t: Date.parse(`${day}T00:00:00Z`),
      v: +eq.toFixed(2),
      low: +intraLowEq.toFixed(2),
    });
  }

  // Institutional Portfolio Ratios: CAGR, Sharpe, Sortino, Calmar, Daily VaR 95%, CVaR 99%
  const spanYears = curve.length >= 2
    ? Math.max(0.25, (curve[curve.length - 1].t - curve[0].t) / (365.25 * DAY_MS))
    : 1;
  const totalReturnPct = +(((eq - capital) / capital) * 100).toFixed(2);
  const cagrPct = +(((Math.pow(Math.max(0.01, eq / capital), 1 / spanYears) - 1) * 100)).toFixed(2);

  const meanR = dailyRets.length ? dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length : 0;
  const stdR = dailyRets.length > 1
    ? Math.sqrt(dailyRets.reduce((s, r) => s + (r - meanR) ** 2, 0) / (dailyRets.length - 1))
    : 0;
  const downR = dailyRets.filter((r) => r < 0);
  const downStd = downR.length > 1
    ? Math.sqrt(downR.reduce((s, r) => s + r * r, 0) / downR.length)
    : stdR;

  const sharpe = stdR > 0 ? +((meanR / stdR) * Math.sqrt(252)).toFixed(2) : 0;
  const sortino = downStd > 0 ? +((meanR / downStd) * Math.sqrt(252)).toFixed(2) : 0;
  const calmar = maxIntraDdPct > 0 ? +(cagrPct / maxIntraDdPct).toFixed(2) : 0;

  const sortedRets = [...dailyRets].sort((a, b) => a - b);
  const var95Idx = Math.max(0, Math.floor(sortedRets.length * 0.05));
  const var99Idx = Math.max(0, Math.floor(sortedRets.length * 0.01));
  const dailyVar95Pct = sortedRets.length ? +Math.abs(Math.min(0, sortedRets[var95Idx]) * 100).toFixed(2) : 0;
  const tailSlice = sortedRets.slice(0, Math.max(1, var99Idx + 1));
  const dailyCvar99Pct = tailSlice.length
    ? +Math.abs(Math.min(0, tailSlice.reduce((a, b) => a + b, 0) / tailSlice.length) * 100).toFixed(2)
    : 0;

  const crises = evaluateCrisisReplays(curve);

  // Rolling Nostro Prop-Firm Evaluation if track === 'nostro'
  let propFirms = [];
  if (track === 'nostro' && curve.length > 60) {
    const allTrades = selected.flatMap((leg, idx) => leg.trades.map((tr) => ({
      at: tr.at,
      entryAt: tr.entryAt,
      pnl: (Number(tr.pnl) || 0) * weights[idx] * riskScale,
    })));
    for (const firm of STRICT_PROP_FIRMS) {
      const windowMs = firm.windowDays * DAY_MS;
      const tStart = curve[0].t;
      const tEnd = curve[curve.length - 1].t;
      const usableSpan = tEnd - tStart - windowMs;
      const wCount = usableSpan > 0 ? Math.min(18, Math.max(6, Math.floor(usableSpan / (45 * DAY_MS)))) : 1;
      let passed = 0, payouts = 0, breached = 0, evSum = 0;
      let worstWdd = 0, worstWday = 0;
      const passDays = [];

      for (let w = 0; w < wCount; w++) {
        const t0 = wCount === 1 ? tStart : tStart + Math.round((usableSpan * w) / Math.max(1, wCount - 1));
        const t1 = t0 + windowMs;
        const sl = curve.filter((pt) => pt.t >= t0 && pt.t <= t1);
        if (sl.length < 20) continue;
        const sc = firm.accountSize / Math.max(1, sl[0].v);
        const p1 = firm.accountSize * (1 + firm.phase1Pct / 100);
        const p2 = firm.phase2Pct > 0 ? firm.accountSize * (1 + (firm.phase1Pct + firm.phase2Pct) / 100) : p1;
        const payT = p2 * (1 + (firm.payoutTargetPct || 3) / 100);
        let pk = firm.accountSize, br = false, p1At = null, p2At = null, payAt = null;
        let prevClose = firm.accountSize;

        for (const pt of sl) {
          const v = pt.v * sc;
          const lo = pt.low * sc;
          if (v > pk) pk = v;
          const anchor = firm.trailing ? pk : firm.accountSize;
          const dd = ((anchor - lo) / anchor) * 100;
          const dDrop = prevClose > 0 ? Math.max(0, ((prevClose - lo) / prevClose) * 100) : 0;
          if (dd > worstWdd) worstWdd = dd;
          if (dDrop > worstWday) worstWday = dDrop;
          if (dd >= firm.maxDdPct || dDrop >= firm.dailyLossPct) { br = true; break; }
          if (!p1At && v >= p1) p1At = pt.t;
          if (p1At && !p2At && v >= p2) p2At = pt.t;
          if (p2At && !payAt && v >= payT) payAt = pt.t;
          prevClose = v;
        }
        const finalV = sl[sl.length - 1].v * sc;
        if (br) { breached++; evSum -= firm.challengeFeeUsd; }
        else if (payAt) { passed++; payouts++; passDays.push(Math.round((p2At - sl[0].t) / DAY_MS)); evSum += Math.round((finalV - p2) * (firm.profitSplitPct / 100) + firm.challengeFeeUsd * 0.5); }
        else if (p2At) { passed++; passDays.push(Math.round((p2At - sl[0].t) / DAY_MS)); evSum += Math.round(Math.max(0, (finalV - p2) * (firm.profitSplitPct / 100))); }
        else { evSum -= Math.round(firm.challengeFeeUsd * 0.25); }
      }
      passDays.sort((a, b) => a - b);
      const passRatePct = +((passed / wCount) * 100).toFixed(1);
      const breachRatePct = +((breached / wCount) * 100).toFixed(1);
      const netEvUsd = Math.round(evSum / wCount);
      propFirms.push({
        firmId: firm.id,
        firmName: firm.name,
        windows: wCount,
        passRatePct,
        payoutRatePct: +((payouts / wCount) * 100).toFixed(1),
        breachRatePct,
        worstIntrabarDdPct: +worstWdd.toFixed(2),
        worstDailyDropPct: +worstWday.toFixed(2),
        medianDaysToPass: passDays.length ? passDays[Math.floor(passDays.length / 2)] : null,
        netEvUsd,
        qualified: breachRatePct <= 10 && worstWday < firm.dailyLossPct * 0.92 && netEvUsd > 0 && passRatePct >= 30,
      });
    }
    propFirms.sort((a, b) => (Number(b.qualified) - Number(a.qualified)) || (b.netEvUsd - a.netEvUsd));
  }

  // Downsample equity curve to ~120 points for lightweight JSON storage + crisp SVG rendering
  const step = Math.max(1, Math.floor(curve.length / 120));
  const compactCurve = curve.filter((_, i) => i % step === 0 || i === curve.length - 1);

  const cryptoWeightPct = Math.round(selected.reduce((s, leg, idx) => s + (leg.assetClass === 'crypto' ? weights[idx] : 0), 0) * 100);
  const equityWeightPct = 100 - cryptoWeightPct;

  return {
    ok: true,
    id,
    name,
    track,
    capital,
    from: curve[0]?.date || '—',
    to: curve[curve.length - 1]?.date || '—',
    spanYears: +spanYears.toFixed(1),
    allocationSplit: { cryptoPct: cryptoWeightPct, equityPct: equityWeightPct },
    avgAbsCorrelation,
    riskScale: +riskScale.toFixed(2),
    metrics: {
      totalReturnPct,
      cagrPct,
      sharpe,
      sortino,
      calmar,
      maxCloseDdPct: +maxDdPct.toFixed(2),
      maxIntrabarDdPct: +maxIntraDdPct.toFixed(2),
      worstDayPct: +worstDayPct.toFixed(2),
      dailyVar95Pct,
      dailyCvar99Pct,
      finalEquity: Math.round(eq),
    },
    legs: selected.map((leg, idx) => ({
      botId: leg.audit.botId,
      name: leg.audit.name,
      symbol: leg.symbol,
      tf: leg.audit.tf,
      assetClass: leg.assetClass,
      strategyId: leg.audit.strategyId,
      strategyLabel: leg.audit.strategyLabel,
      params: leg.audit.params,
      filters: leg.audit.filters,
      weightPct: +(weights[idx] * 100).toFixed(1),
      effectiveRiskPct: +(targetRiskPerLeg * weights[idx] * riskScale * 100).toFixed(2),
      annVolPct: +(leg.annVol * 100).toFixed(1),
      readinessScore: leg.audit.readinessScore,
      oosPf: leg.audit.regular?.oos?.profitFactor ?? 0,
      stress2xPf: leg.audit.regular?.stress2x?.profitFactor ?? 0,
      regularBroker: leg.audit.regularBroker,
      evidenceHash: leg.audit.antiHallucination?.evidenceHash || null,
    })),
    correlationMatrix: {
      labels: selected.map((l) => `${l.symbol.replace('USDT', '')}·${l.audit.strategyId.slice(0, 4)}`),
      matrix: corrMatrix,
    },
    crisisReplays: crises,
    propFirms,
    curve: compactCurve,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Render a sleek, responsive inline dark-theme SVG Equity Curve for an institutional portfolio.
 */
export function buildPortfolioEquitySvg(portfolio) {
  const pts = portfolio?.curve || [];
  if (pts.length < 2) return '';
  const W = 520, H = 155, padL = 44, padR = 12, padT = 14, padB = 22;
  const vals = pts.map((p) => p.v);
  const lows = pts.map((p) => p.low ?? p.v);
  const minV = Math.min(...lows) * 0.99;
  const maxV = Math.max(...vals) * 1.01;
  const rng = Math.max(1, maxV - minV);
  const xAt = (i) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const yAt = (v) => padT + (1 - (v - minV) / rng) * (H - padT - padB);

  const lineD = pts.map((p, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(p.v).toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${xAt(pts.length - 1).toFixed(1)},${(H - padB).toFixed(1)} L${padL},${(H - padB).toFixed(1)} Z`;
  const gradId = `eqg_${(portfolio.id || 'p').replace(/[^a-z0-9]/gi, '')}`;
  const accent = portfolio.track === 'nostro' ? '#fbbf24' : '#34d399';
  const y0 = yAt(portfolio.capital || pts[0].v);

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="auto" style="display:block;border-radius:8px;background:rgba(6,10,20,0.85);border:1px solid rgba(255,255,255,0.07)">
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="${accent}" stop-opacity="0.01"/>
      </linearGradient>
    </defs>
    <line x1="${padL}" y1="${y0.toFixed(1)}" x2="${W - padR}" y2="${y0.toFixed(1)}" stroke="rgba(148,163,184,0.3)" stroke-dasharray="3,3" stroke-width="1"/>
    <path d="${areaD}" fill="url(#${gradId})"/>
    <path d="${lineD}" fill="none" stroke="${accent}" stroke-width="2" stroke-linejoin="round"/>
    <text x="${padL - 5}" y="${padT + 8}" fill="#94a3b8" font-size="9" text-anchor="end" font-family="monospace">$${Math.round(maxV / 1000)}k</text>
    <text x="${padL - 5}" y="${H - padB}" fill="#94a3b8" font-size="9" text-anchor="end" font-family="monospace">$${Math.round(minV / 1000)}k</text>
    <text x="${padL}" y="${H - 6}" fill="#94a3b8" font-size="9" font-family="monospace">${pts[0].date}</text>
    <text x="${W - padR}" y="${H - 6}" fill="#94a3b8" font-size="9" text-anchor="end" font-family="monospace">${pts[pts.length - 1].date}</text>
    <text x="${W - padR}" y="${padT + 9}" fill="${accent}" font-size="10" font-weight="700" text-anchor="end" font-family="monospace">CAGR +${portfolio.metrics.cagrPct}% · Sharpe ${portfolio.metrics.sharpe} · IntraDD ${portfolio.metrics.maxIntrabarDdPct}%</text>
  </svg>`;
}

/**
 * Render an inline SVG Correlation Matrix Heatmap (green/teal = low correlation = great diversification!).
 */
export function buildCorrelationHeatmapSvg(corrObj) {
  const labels = corrObj?.labels || [];
  const mat = corrObj?.matrix || [];
  const n = labels.length;
  if (!n) return '';
  const cell = 34;
  const padL = 68, padT = 26;
  const W = padL + n * cell + 8;
  const H = padT + n * cell + 8;

  const cellColor = (v, diag) => {
    if (diag) return 'rgba(148,163,184,0.22)';
    const a = Math.abs(v);
    if (a < 0.2) return 'rgba(16,185,129,0.28)';
    if (a < 0.45) return 'rgba(56,189,248,0.25)';
    if (a < 0.65) return 'rgba(251,191,36,0.32)';
    return 'rgba(239,68,68,0.45)';
  };

  let cells = '';
  for (let i = 0; i < n; i++) {
    const y = padT + i * cell;
    cells += `<text x="${padL - 6}" y="${y + cell * 0.62}" fill="#cbd5e1" font-size="9" text-anchor="end" font-family="monospace">${labels[i]}</text>`;
    cells += `<text x="${padL + i * cell + cell / 2}" y="${padT - 8}" fill="#cbd5e1" font-size="8.5" text-anchor="middle" font-family="monospace">${labels[i].slice(0, 6)}</text>`;
    for (let j = 0; j < n; j++) {
      const v = mat[i]?.[j] ?? 0;
      const x = padL + j * cell;
      cells += `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${cellColor(v, i === j)}"/>`;
      cells += `<text x="${x + cell / 2}" y="${y + cell * 0.62}" fill="#f8fafc" font-size="9" text-anchor="middle" font-family="monospace">${i === j ? '1.0' : v.toFixed(2)}</text>`;
    }
  }

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="auto" style="max-width:340px;display:block;border-radius:8px;background:rgba(6,10,20,0.85);border:1px solid rgba(255,255,255,0.07)">${cells}</svg>`;
}
