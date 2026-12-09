// Institutional Live Signal Scanner, Position Sizer, Portfolio Heat Guard & Go-Live Engine
//
// Bridges the gap between proven backtests and REAL LIVE CAPITAL with zero signal drift:
//   - Uses the EXACT same `buildSignals` + `atr` + `regimeFeatures` as `src/backtest.js`.
//   - Computes exact stop-loss, take-profit, risk USD, units, notional USD & leverage per leg.
//   - Enforces Portfolio Heat Cap (total open risk across all legs) + Idempotency Key (no duplicate bar orders).
//   - Computes Live Market Regime Radar across all core markets (Bull / Sideways / Bear + ATR% + EMA200).
//   - Computes a transparent 6-Gate Institutional Pre-Flight Go-Live Readiness Checklist (0–100%).
//   - Supports 1-click whole-portfolio binding onto Regular Brokers or Nostro Prop-Firms in safe Shadow mode.

import { getCandles } from './market.js';
import { buildSignals } from './signals.js';
import { atr, ema } from './indicators.js';
import { regimeFeatures } from './regime.js';
import { defaultsFor } from './strategies.js';
import {
  BROKER_TYPES,
  ensureBrokerRouterState,
  bindBotToBroker,
  evaluatePreTradeGuard,
  dispatchOrderToBroker,
  routeBotToBroker,
} from './broker_router.js';
import { isCryptoSymbol } from './strict_reality_proof.js';
import { store } from './store.js';
import { dollarHeatCap } from './growth_policy.js';
import { standaloneNostroLegs } from './nostro_book.js';

export const CORE_RADAR_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'SPY', 'AAPL', 'QQQ', 'MSFT'];

/**
 * Compute live market regime, trend distance to EMA200, and volatility state across core markets.
 */
export async function scanLiveMarketRegimeRadar(symbols = CORE_RADAR_SYMBOLS) {
  const rows = [];
  for (const symbol of symbols) {
    try {
      const candles = await getCandles(symbol, '1d', { limit: 300, force: false });
      if (!candles?.length || candles.length < 60) continue;
      const closes = candles.map((c) => c.c);
      const last = candles[candles.length - 1];
      const prev = candles[candles.length - 2] || last;
      const ema200Arr = ema(closes, 200);
      const atr14Arr = atr(candles, 14);
      const rf = regimeFeatures(candles);
      const lastIdx = candles.length - 1;
      const ema200Val = ema200Arr[lastIdx] || last.c;
      const atrVal = atr14Arr[lastIdx] || 0;
      const regime = rf.label?.[lastIdx] || 'sideways';
      const atrPct = last.c > 0 ? +((atrVal / last.c) * 100).toFixed(2) : 0;
      const emaDistPct = ema200Val > 0 ? +(((last.c - ema200Val) / ema200Val) * 100).toFixed(2) : 0;
      const change1dPct = prev.c > 0 ? +(((last.c - prev.c) / prev.c) * 100).toFixed(2) : 0;
      const volState = atrPct > 5.5 ? 'סוער (High Vol)' : atrPct > 2.8 ? 'תנודתי' : 'תקין / רגוע';
      const recommendedAction = regime === 'bull'
        ? '✅ מגמת עלייה — בוטים מופעלים ללונג בלבד'
        : regime === 'bear'
          ? '🔻 מגמת ירידה — לונגים חסומים ע״י Regime Gate'
          : '⏸️ דשדוש — אסטרטגיות מגמה בהמתנה (אפס שחיקה)';

      rows.push({
        symbol,
        assetClass: isCryptoSymbol(symbol) ? 'crypto' : 'equity',
        price: +last.c.toFixed(last.c < 10 ? 4 : 2),
        change1dPct,
        regime,
        emaDistPct,
        atrPct,
        volState,
        recommendedAction,
        provider: candles.__provider || 'Live',
        synthetic: !!candles.__synthetic,
        asOf: last.t ? new Date(last.t).toISOString().slice(0, 10) : '—',
      });
    } catch {
      /* skip unreachable symbol */
    }
  }
  return {
    scannedAt: new Date().toISOString(),
    rows,
  };
}

/**
 * Compute exact real-time signals, ATR stops/targets, risk-based position sizes, and
 * Portfolio-Level Heat Guard verdicts for every leg in a target portfolio or bound roster.
 */
export async function scanLiveSignalsForPortfolio({
  legs = [],
  accountEquity = 25000,
  maxPortfolioHeatPct = 3.5,
  state = store.state,
} = {}) {
  const router = ensureBrokerRouterState(state);
  const executedKeys = new Set(
    Object.values(router.connections || {})
      .flatMap((c) => (c.orderLog || []).map((o) => o.idempotencyKey))
      .filter(Boolean),
  );

  const tickets = [];
  let cumulativeHeatPct = 0;

  // Dollar heat first: the cap is money, not a percentage of a portfolio that a
  // growing book can quietly over-allocate.
  const heat = dollarHeatCap({
    equity: accountEquity,
    openLegs: legs.map((l) => ({ ...l, riskPct: Number(l.effectiveRiskPct) || Number(l.maxRiskPct) || 0.75 })),
    maxHeatPct: maxPortfolioHeatPct,
  });
  const heatAllowed = new Set(heat.accepted.map((l) => l.botId));

  for (const leg of legs) {
    try {
      const candles = await getCandles(leg.symbol, leg.tf || '1d', { limit: 350, force: false });
      if (!candles?.length || candles.length < 80) continue;
      const params = { ...(defaultsFor(leg.strategyId) || {}), ...(leg.params || {}) };
      const filters = { ...(leg.filters || {}) };
      const desired = buildSignals(leg.strategyId, candles, params, filters);
      const atrArr = atr(candles, 14);
      const rf = regimeFeatures(candles);

      const i = candles.length - 1;
      const last = candles[i];
      const rawDir = filters.longOnly && desired[i] < 0 ? 0 : (desired[i] || 0);
      const signal = rawDir > 0 ? 'LONG' : rawDir < 0 ? 'SHORT' : 'FLAT';
      const barAtr = atrArr[i] || (last.c * 0.02);
      const stopMult = Number(params.atrStop) > 0 ? Number(params.atrStop) : 2.0;
      const rr = Math.max(1.0, Number(params.rr) || 2.0);
      const stopDist = stopMult * barAtr;

      const entryEst = last.c;
      const stopLoss = rawDir > 0 ? +(entryEst - stopDist).toFixed(4) : rawDir < 0 ? +(entryEst + stopDist).toFixed(4) : null;
      const takeProfit = rawDir > 0 ? +(entryEst + stopDist * rr).toFixed(4) : rawDir < 0 ? +(entryEst - stopDist * rr).toFixed(4) : null;

      const riskPct = Number(leg.effectiveRiskPct) || Number(leg.maxRiskPct) || 0.75;
      const riskUsd = +(accountEquity * (riskPct / 100)).toFixed(2);
      const units = rawDir !== 0 && stopDist > 0 ? +Math.min(riskUsd / stopDist, (accountEquity * 0.35) / entryEst).toFixed(6) : 0;
      const notionalUsd = +(units * entryEst).toFixed(2);
      const leverageX = accountEquity > 0 ? +(notionalUsd / accountEquity).toFixed(2) : 0;

      const routing = routeBotToBroker({ id: leg.botId, symbol: leg.symbol }, state);
      const brokerId = routing.brokerId || leg.regularBroker || (isCryptoSymbol(leg.symbol) ? 'bybit' : 'interactivebrokers');
      const broker = BROKER_TYPES[brokerId] || BROKER_TYPES.interactivebrokers;
      const idempotencyKey = `${leg.botId}:${last.t}:${signal}`;
      const alreadyDispatched = executedKeys.has(idempotencyKey);

      const heatExceeded = rawDir !== 0 && (
        !heatAllowed.has(leg.botId)
        || (cumulativeHeatPct + riskPct > maxPortfolioHeatPct)
        || (accountEquity * ((cumulativeHeatPct + riskPct) / 100) > heat.capUsd + 1e-9)
      );
      if (rawDir !== 0 && !heatExceeded) cumulativeHeatPct += riskPct;

      const guard = rawDir !== 0
        ? evaluatePreTradeGuard({
            botId: leg.botId,
            brokerId,
            order: { symbol: leg.symbol, side: rawDir > 0 ? 'BUY' : 'SELL', stopLoss, takeProfit, riskPct },
            state,
          })
        : { allowed: false, blockers: ['אין אות כניסה פעיל (FLAT)'] };

      const blockers = [...guard.blockers];
      if (candles.__synthetic) blockers.unshift('נתוני הדגמה — שיגור חי חסום');
      if (heatExceeded) blockers.push(`חריגת Portfolio Heat (${(cumulativeHeatPct + riskPct).toFixed(2)}% > ${maxPortfolioHeatPct}%)`);
      if (alreadyDispatched) blockers.push('אות הנר הנוכחי כבר שוגר (Idempotency Lock)');

      tickets.push({
        botId: leg.botId,
        name: leg.name || `${leg.strategyLabel} · ${leg.symbol}`,
        symbol: leg.symbol,
        tf: leg.tf || '1d',
        strategyId: leg.strategyId,
        strategyLabel: leg.strategyLabel || leg.strategyId,
        signal,
        rawDir,
        regime: rf.label?.[i] || 'sideways',
        price: +entryEst.toFixed(entryEst < 10 ? 4 : 2),
        stopLoss,
        takeProfit,
        rr: +rr.toFixed(2),
        riskPct: +riskPct.toFixed(2),
        riskUsd,
        units,
        notionalUsd,
        leverageX,
        brokerId,
        brokerName: broker.name,
        idempotencyKey,
        alreadyDispatched,
        canDispatchLive: rawDir !== 0 && blockers.length === 0,
        canDispatchShadow: rawDir !== 0 && !candles.__synthetic && !alreadyDispatched,
        blockers,
        barDate: last.t ? new Date(last.t).toISOString().slice(0, 10) : '—',
        provider: candles.__provider || 'Live',
        synthetic: !!candles.__synthetic,
      });
    } catch {
      /* skip failed leg */
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    accountEquity,
    maxPortfolioHeatPct,
    activeHeatPct: +cumulativeHeatPct.toFixed(2),
    heatCapUsd: heat.capUsd,
    heatUsedUsd: heat.usedUsd,
    activeSignalsCount: tickets.filter((t) => t.rawDir !== 0).length,
    tickets,
  };
}

/**
 * Execute a single Live Signal Ticket through the hardened broker router with Idempotency Lock.
 */
export async function executeSignalTicket(ticket, state = store.state) {
  if (!ticket || ticket.rawDir === 0) return { ok: false, error: 'אין אות כניסה פעיל לביצוע' };
  if (ticket.synthetic) return { ok: false, error: 'חסום: לא משגרים פקודות על נתוני הדגמה' };

  const res = await dispatchOrderToBroker(ticket.brokerId, {
    botId: ticket.botId,
    symbol: ticket.symbol,
    side: ticket.rawDir > 0 ? 'BUY' : 'SELL',
    quantity: ticket.units,
    volume: ticket.units,
    price: ticket.price,
    stopLoss: ticket.stopLoss,
    takeProfit: ticket.takeProfit,
    riskPct: ticket.riskPct,
    idempotencyKey: ticket.idempotencyKey,
  }, state);

  if (res?.logEntry) {
    res.logEntry.idempotencyKey = ticket.idempotencyKey;
    store.save(true);
  }
  return res;
}

/**
 * One-click institutional onboarding: bind ALL legs of a Flagship Regular Portfolio or Precision Nostro Book
 * onto their designated brokers with Risk-Parity caps in safe `shadow` mode.
 */
export function bindWholePortfolioToBrokers({
  portfolio,
  nostroBrokerId = 'ftmo',
  equityBrokerId = 'interactivebrokers',
  cryptoBrokerId = 'bybit',
  mode = 'shadow',
  state = store.state,
} = {}) {
  if (!portfolio?.legs?.length) return { ok: false, error: 'אין רגליים בתיק לשיוך' };
  let bound = 0;
  const errors = [];

  for (const leg of portfolio.legs) {
    const brokerId = portfolio.track === 'nostro'
      ? nostroBrokerId
      : (isCryptoSymbol(leg.symbol) ? cryptoBrokerId : equityBrokerId);

    // A leg is not a nostro account. Only a leg whose own proof says
    // QUALIFIED_NOSTRO may carry that verdict; everything else in a combined book
    // is a book component, and the investment account is not nostro at all.
    const legNostro = leg.nostro?.verdict === 'QUALIFIED_NOSTRO' || leg.verdicts?.nostro === 'QUALIFIED_NOSTRO'
      ? 'QUALIFIED_NOSTRO'
      : 'BOOK_COMPONENT_ONLY';
    const nostroVerdict = portfolio.track === 'nostro' ? legNostro : null;

    const res = bindBotToBroker({
      botId: leg.botId,
      botName: leg.name,
      symbol: leg.symbol,
      tf: leg.tf,
      strategyId: leg.strategyId,
      brokerId,
      mode,
      maxRiskPct: leg.effectiveRiskPct || 0.75,
      maxDailyLossPct: portfolio.track === 'nostro' ? 3.5 : 3.0,
      maxOpenPositions: portfolio.legs.length,
      qualification: {
        readinessScore: leg.readinessScore,
        regular: { verdict: leg.regular?.verdict || 'QUALIFIED_LIVE' },
        nostro: { verdict: nostroVerdict },
      },
    }, state);

    if (res.ok) bound += 1;
    else errors.push(`${leg.symbol}: ${res.error}`);
  }

  const nostro = standaloneNostroLegs(portfolio.legs);
  return {
    ok: bound > 0,
    bound,
    total: portfolio.legs.length,
    errors,
    track: portfolio.track,
    nostroStandalone: nostro.verdict,
    note: portfolio.track === 'nostro'
      ? 'הספר מחובר כספר אתגר; אף רגל לא נרשמה כחשבון נוסטרו בודד ללא הוכחה משלה'
      : 'חשבון השקעות — נוסטרו מנוהל בספר נפרד',
  };
}

/**
 * Compute the 6-Gate Institutional Pre-Flight Go-Live Readiness Checklist (0–100%).
 */
export function computePreFlightReadiness({ strictReport, portfolioReport, brainMemory, state = store.state }) {
  const router = ensureBrokerRouterState(state);
  const qualifiedCount = strictReport?.summary?.qualifiedRegularCount || 0;
  const regularPf = portfolioReport?.regularFlagship || null;
  const nostroPf = portfolioReport?.nostroPrecision || null;
  const crisesOk = regularPf?.crisisReplays?.length
    ? regularPf.crisisReplays.every((c) => c.survived)
    : false;
  const connectedExternal = Object.entries(router.connections || {})
    .filter(([id, c]) => id !== 'longterm' && c.connected);
  const bindingsCount = Object.keys(router.bindings || {}).length;
  const shadowOrdersTested = Object.values(router.connections || {})
    .reduce((sum, c) => sum + (c.orderLog?.length || 0), 0);

  const gates = [
    {
      id: 'strict_proof',
      title: '1. הוכחת רווחיות קשיחה ללא הזיות AI (Holdout 25% + ±15% Stability + 2x Stress)',
      done: qualifiedCount >= 5,
      detail: `${qualifiedCount} בוטים עברו את כל 7 שערי המציאות הקשיחה (דור מוח #${brainMemory?.generation || 1})`,
    },
    {
      id: 'risk_parity',
      title: '2. בניית תיק Risk-Parity מפוזר (ללא קורלציה עודפת)',
      done: !!regularPf?.ok && (regularPf.avgAbsCorrelation ?? 1) < 0.55,
      detail: regularPf?.ok
        ? `${regularPf.legs.length} רגליים · קורלציה ממוצעת ${regularPf.avgAbsCorrelation} · CAGR +${regularPf.metrics.cagrPct}% · Sharpe ${regularPf.metrics.sharpe}`
        : 'ממתין לבניית תיק מוסדי',
    },
    {
      id: 'crisis_stress',
      title: '3. עמידות במשברי עבר אמיתיים (2020 COVID · 2022 Bear · 2024–2025 Vol)',
      done: crisesOk,
      detail: regularPf?.crisisReplays?.length
        ? `${regularPf.crisisReplays.filter((c) => c.survived).length}/${regularPf.crisisReplays.length} משברים עברו עם Intrabar DD ≤8.5%`
        : 'טרם נבדק',
    },
    {
      id: 'bindings',
      title: '4. שיוך תיק הנבחרת לברוקרים (במצב Shadow בטוח תחילה)',
      done: bindingsCount >= 2,
      detail: bindingsCount ? `${bindingsCount} בוטים משויכים עם מגן סיכון ותקרת הפסד יומי` : 'לחץ "⚡ שייך נבחרת ב-1 קליק" למטה',
    },
    {
      id: 'broker_conn',
      title: '5. חיבור ואימות מפתח API ברוקר (Alpaca / IBKR / Bybit / Binance / FTMO MetaApi)',
      done: connectedExternal.length > 0,
      detail: connectedExternal.length
        ? `מחוברים: ${connectedExternal.map(([id]) => BROKER_TYPES[id]?.name || id).join(', ')}`
        : 'הזן מפתח Paper/Testnet או MetaApi בטאב "🔌 חיבור ברוקרים"',
    },
    {
      id: 'shadow_drill',
      title: '6. תרגול שיגור פקודות Shadow / Paper API + אימות Kill-Switch',
      done: shadowOrdersTested > 0 && !router.killSwitch?.active,
      detail: shadowOrdersTested > 0
        ? `${shadowOrdersTested} פקודות תורגלו ביומן הנתב · Kill-Switch מוכן להפעלה מיידית`
        : 'הרץ "📡 סרוק אותות חיים" ושגר פקודת Shadow/Dry-Run אחת לאימות מלא',
    },
  ];

  const completed = gates.filter((g) => g.done).length;
  const pctScore = Math.round((completed / gates.length) * 100);
  const stage = pctScore === 100
    ? 'READY_FOR_CAPITAL'
    : pctScore >= 65
      ? 'READY_FOR_BROKER_API'
      : 'IN_PREPARATION';

  return {
    pctScore,
    completed,
    total: gates.length,
    stage,
    stageLabel: stage === 'READY_FOR_CAPITAL'
      ? '🚀 מוכן 100% להשקת הון אמיתי!'
      : stage === 'READY_FOR_BROKER_API'
        ? '🔌 התשתית הכמותית מוכנה — חבר מפתחות API והרץ תרגיל Shadow'
        : '🛠️ בהכנה להשקה',
    gates,
    nostroZeroBreach: !!nostroPf?.propFirms?.some((f) => f.breachRatePct === 0 && f.netEvUsd > 0),
  };
}
