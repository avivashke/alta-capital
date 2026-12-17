// Prop-firm rule evaluation, kept free of state imports so the book engine can use it.

function fmtDate(ts) {
  if (!ts) return '—';
  try { return new Date(ts).toISOString().slice(0, 10); } catch { return '—'; }
}

export function evaluateCurveAgainstNostro(curve, trades, rules) {
  const startCap = Number(rules.accountSize) || 100000;
  const minTradingDays = Math.max(0, Number(rules.minTradingDays) || 0);
  const dailyLimitPct = Number(rules.maxDailyLossPct) || 0;
  const totalLimitPct = Number(rules.maxTotalDdPct) || 0;
  const trailing = !!rules.trailingDd;
  let peak = startCap;
  let maxTotalDdPct = 0;
  let maxPeakToTroughDdPct = 0;
  let maxDailyLossPct = 0;
  let worstDailyLossDate = null;
  let breached = null;
  let phase1PassedAt = null;
  let phase2PassedAt = null;
  let phase1PassedIndex = null;
  let phase2PassedIndex = null;
  let tradingDays = 0;
  let marketDays = 0;

  // Prop firms count a "trading day" ONLY when a trade was actually opened/executed on that date,
  // NOT every passive market day in the historical backtest window.
  const activeTradeDays = new Set();
  for (const tr of (trades || [])) {
    const entryTs = tr.entryAt || tr.entryTime;
    const exitTs = tr.at || tr.exitTime;
    if (entryTs) activeTradeDays.add(new Date(entryTs).toISOString().slice(0, 10));
    else if (exitTs) activeTradeDays.add(new Date(exitTs).toISOString().slice(0, 10));
  }

  const p1Target = startCap * (1 + (Number(rules.phase1TargetPct) || 0) / 100);
  // FTMO / The5ers / FundedNext reset the balance after phase 1, so "+5% for phase 2"
  // on one continuous curve means another phase2TargetPct on top of phase 1.
  const p2Target = startCap * (1 + ((Number(rules.phase1TargetPct) || 0) + (Number(rules.phase2TargetPct) || 0)) / 100);

  let dayKey = null;
  let dayStart = startCap;
  let prevEq = startCap;

  for (let i = 0; i < curve.length; i++) {
    const pt = curve[i];
    const eq = Number(pt.v);
    if (!Number.isFinite(eq)) continue;
    const key = new Date(pt.t || Date.now()).toISOString().slice(0, 10);
    if (key !== dayKey) {
      // On daily (1d) candles every bar has a new calendar date, so start-of-day equity
      // is the previous bar's closing equity (prevEq), NOT today's already-moved close (eq)!
      dayKey = key;
      dayStart = prevEq;
      marketDays += 1;
      if (activeTradeDays.has(key)) {
        tradingDays += 1;
      }
    }
    if (eq > peak) peak = eq;
    prevEq = eq;

    // Real rule books differ: FTMO/The5ers/FundedNext measure max loss from the initial
    // balance, Topstep/Apex trail it from the high-water mark.
    const ddAnchor = trailing ? peak : startCap;
    const peakDd = peak > 0 ? Math.max(0, ((peak - eq) / peak) * 100) : 0;
    const effectiveDd = ddAnchor > 0 ? Math.max(0, ((ddAnchor - eq) / ddAnchor) * 100) : 0;
    if (effectiveDd > maxTotalDdPct) maxTotalDdPct = effectiveDd;
    if (peakDd > maxPeakToTroughDdPct) maxPeakToTroughDdPct = peakDd;

    const dailyDrop = dayStart > 0 ? Math.max(0, ((dayStart - eq) / dayStart) * 100) : 0;
    if (dailyDrop > maxDailyLossPct) {
      maxDailyLossPct = dailyDrop;
      worstDailyLossDate = key;
    }

    if (!breached) {
      if (dailyLimitPct > 0 && dailyDrop >= dailyLimitPct) {
        breached = `חריגה מהפסד יומי מקסימלי (${dailyDrop.toFixed(2)}% ≥ ${dailyLimitPct}%) בתאריך ${key}`;
      } else if (totalLimitPct > 0 && effectiveDd >= totalLimitPct) {
        breached = `חריגה מ-Drawdown כולל (${effectiveDd.toFixed(2)}% ≥ ${totalLimitPct}%)`;
      }
    }

    // A phase is only passed once the challenge's minimum trading days are behind us,
    // even if the profit target was reached on day one.
    if (!breached && tradingDays >= minTradingDays) {
      if (!phase1PassedAt && eq >= p1Target) { phase1PassedAt = pt.t || i; phase1PassedIndex = i; }
      if (phase1PassedAt && !phase2PassedAt) {
        if ((Number(rules.phase2TargetPct) || 0) <= 0 || eq >= p2Target) { phase2PassedAt = pt.t || i; phase2PassedIndex = i; }
      }
    }
  }

  const finalEq = curve[curve.length - 1]?.v ?? startCap;
  const totalReturnPct = +(((finalEq - startCap) / startCap) * 100).toFixed(2);
  const enoughTrades = (trades?.length || 0) >= rules.minTrades;

  const posTrades = (trades || []).filter((t) => (t.pnl || 0) > 0);
  const sumPos = posTrades.reduce((s, t) => s + t.pnl, 0);
  const maxSingle = posTrades.reduce((m, t) => Math.max(m, t.pnl || 0), 0);
  const bestTradeSharePct = sumPos > 0 ? +((maxSingle / sumPos) * 100).toFixed(1) : 0;

  let status = 'in_progress';
  let statusLabel = '⏳ בתהליך מבחן';
  if (breached) {
    status = 'failed';
    statusLabel = '❌ נפסל (חריגת סיכון)';
  } else if (phase1PassedAt && phase2PassedAt && enoughTrades) {
    status = 'funded';
    statusLabel = '🏆 עבר שלב 1 + 2 (Funded!)';
  } else if (phase1PassedAt && enoughTrades) {
    status = 'phase2';
    statusLabel = '✅ עבר שלב 1 · בשלב 2';
  } else if (!enoughTrades) {
    status = 'in_progress';
    statusLabel = '⏳ מעט מדי עסקאות';
  } else if (minTradingDays > 0 && tradingDays < minTradingDays) {
    status = 'in_progress';
    statusLabel = `⏳ ממתין לימי מסחר (${tradingDays}/${minTradingDays})`;
  }

  // A payout is only the profit made after reaching Funded inside ONE payout cycle
  // (default 14 days). Using the whole rest of the curve booked years of profit as if
  // it were one withdrawable payout, which overstated every "withdrawable" figure.
  let fundedProfitUsd = 0;
  if (status === 'funded') {
    const split = (Number(rules.profitSplitPct) || 80) / 100;
    const cycleMs = (Number(rules.payoutCycleDays) || 14) * 86400000;
    const p2Idx = Number.isInteger(phase2PassedIndex) ? phase2PassedIndex : curve.length - 1;
    const fundedTs = Number(curve[p2Idx]?.t);
    let payoutEq = finalEq;
    if (Number.isFinite(fundedTs) && fundedTs > 0) {
      const deadline = fundedTs + cycleMs;
      let endIdx = curve.length - 1;
      for (let i = p2Idx; i < curve.length; i++) {
        if (Number(curve[i]?.t) >= deadline) { endIdx = i; break; }
      }
      payoutEq = Number(curve[endIdx]?.v);
      if (!Number.isFinite(payoutEq)) payoutEq = finalEq;
    }
    fundedProfitUsd = Math.max(0, Math.round((payoutEq - p2Target) * split));
  }

  return {
    status,
    statusLabel,
    breached,
    totalReturnPct,
    finalEquity: Math.round(finalEq),
    peakEquity: Math.round(peak),
    maxTotalDdPct: +maxTotalDdPct.toFixed(2),
    maxPeakToTroughDdPct: +maxPeakToTroughDdPct.toFixed(2),
    maxDailyLossPct: +maxDailyLossPct.toFixed(2),
    worstDailyLossDate,
    tradingDays,
    marketDays,
    minTradingDays,
    trailingDd: trailing,
    phase1Passed: !!phase1PassedAt && !breached,
    phase1PassedIndex,
    phase2PassedIndex,
    phase2Passed: !!phase2PassedAt && !breached,
    phase1PassedDate: typeof phase1PassedAt === 'number' ? fmtDate(phase1PassedAt) : null,
    phase2PassedDate: typeof phase2PassedAt === 'number' ? fmtDate(phase2PassedAt) : null,
    bestTradeSharePct,
    fundedProfitUsd,
  };
}
