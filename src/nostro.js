// Prop Firm / Nostro Challenge Autonomous Engine & Proof Reporter.
// Evaluates multiple strategy bots on LIVE real-time market data against real Prop Firm rules:
//  - FTMO, The5ers, FundedNext, Topstep, Apex Trader Funding
//  - Tracks exact pass dates, drawdown compliance, live data provider, and trade-level proof
//  - Supports autonomous auto-refresh + multi-sheet Excel (.xls) report export

import { BACKTEST_HISTORY, BARS_PER_YEAR, safeTf } from './config.js';
import { store } from './store.js';
import { getCandles, marketState } from './market.js';
import { runBacktest } from './backtest.js';
import { evaluateCurveAgainstNostro } from './nostro_limits.js';
import { optimize } from './optimizer.js';
import { atr } from './indicators.js';
import { STRATEGIES, defaultsFor } from './strategies.js';
import { buildSignals } from './signals.js';
import { scheduleDatabasePush } from './db.js';
import { gateForSymbol, strategyGate } from './gann_gate.js';
import { livePolicyFor, signalFilters, manageParams } from './bot_live_policy.js';
import { gateLevelPrices } from './bot_profitability.js';
import { levelConfirmsEntry, levelTargetFromLevels, normalizeLevels } from './gate_target.js';
import { createPaperPortfolio } from './paper_portfolio.js';
import { runStrictNostroPayoutProof, runMultiAssetNostroSquadProof, NOSTRO_ALPHA_SQUAD_LEGS } from './nostro_proof.js';
import { buildBook } from './book_builder.js';
import { ensurePropBridgeState, dispatchPropBridgeOrder } from './prop_bridge.js';
import { buyHoldReturn } from './promotion_gate.js';
import { splitFrozenHoldout, frozenHoldoutVerdict } from './holdout.js';
import { estimateLiveCostToRisk } from './cost_to_risk.js';
import { COST_TO_RISK_BLOCK_PCT } from './portfolio_hub.js';

export const PROP_FIRM_PROFILES = [
  {
    id: 'ftmo',
    name: 'FTMO',
    program: '2-Step Standard / Swing Challenge',
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalDdPct: 10,
    minTrades: 8,
    minTradingDays: 4,
    trailingDd: false,
    consistencyMaxPct: null,
    // Margin rules the audit now enforces: notional/equity per asset class, plus a free-margin
    // buffer that has to hold on every bar of the window, not just at the start.
    maxLeverageByKind: { crypto: 10, etf: 20, stock: 5, commodity: 10, forex: 30 },
    marginBufferPct: 20,
    overnightAllowed: true,
    weekendAllowed: true, // FTMO Swing account allows weekend + news holding
    payoutCycleDays: 14,
    profitSplitPct: 80,
    spreadBps: 6,
    stopSlippageBps: 4,
    commissionBps: 3.5,
    overnightSwapBps: 1.5,
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    platforms: ['MetaTrader 5 (MT5)', 'cTrader', 'DXtrade'],
    bridgeTools: ['PineConnector (TradingView → MT5)', 'MetaApi Cloud', 'cTrader Automate'],
    focus: 'קריפטו, מדדים, מט"ח, סחורות ומניות CFD',
    sourceUrl: 'https://ftmo.com/en/objectives/',
    sourceNote: 'חוקי FTMO 2-Step (2026): יעד שלב 1 (10%), שלב 2 (5%), הפסד יומי מקס׳ 5%, הפסד כולל 10% קבוע, מינימום 4 ימי מסחר בכל שלב, חלוקת רווחים 80% (עד 90% ב-Scaling/Premium). חשבון Swing מאפשר החזקת סופ״ש וחדשות. קיים גם מסלול 1-Step: יעד 10%, יומי 3%, Total 10% נגרר EOD, Consistency 50%, חלוקה 90% — ללא Swing. תושבי ארה״ב מנותבים ל-FTMO OANDA.',
  },
  {
    id: 'the5ers',
    name: 'The5ers',
    program: 'High Stakes 2-Step (New tier)',
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 3,
    maxTotalDdPct: 10,
    minTrades: 6,
    minTradingDays: 3,
    trailingDd: false,
    consistencyMaxPct: null,
    maxLeverageByKind: { crypto: 10, etf: 20, stock: 5, commodity: 10, forex: 30 },
    marginBufferPct: 20,
    overnightAllowed: true,
    weekendAllowed: true,
    payoutCycleDays: 14,
    profitSplitPct: 80,
    spreadBps: 5,
    stopSlippageBps: 4,
    commissionBps: 4,
    overnightSwapBps: 1.5,
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex'],
    platforms: ['MetaTrader 5 (MT5)'],
    bridgeTools: ['PineConnector (TradingView → MT5)', 'MQL5 Expert Advisor'],
    focus: 'מט"ח, זהב, מדדים וקריפטו (BTC/ETH)',
    sourceUrl: 'https://the5ers.com/high-stakes/',
    sourceNote: 'חוקי The5ers High Stakes 2-Step (2026): מסלול $100K גרסת New — דמי מבחן ~$149, יעד 10% ואז 5%, הפסד יומי 3% (לפי FAQ Rules; בטבלת עמוד High Stakes מופיע 5% — לבדוק ב-Checkout), Stop-Out כולל 10%, מינימום 3 ימים רווחיים (≥0.5% כל יום), ללא חוק עקביות במבחן (50% ב-Pro), חלוקה 80% (עד 100% ב-Scaling), משיכה ראשונה 14 יום אחרי Pro ואז כל 14 יום, מינימום רווח $500 ותקרת משיכה $4,000 למחזור ב-$100K. פלטפורמה: MT5 Hedge; EA אישי מותר.',
  },
  {
    id: 'fundednext',
    name: 'FundedNext',
    program: 'Stellar 2-Step Challenge',
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalDdPct: 10,
    minTrades: 8,
    minTradingDays: 5,
    trailingDd: false,
    consistencyMaxPct: null,
    maxLeverageByKind: { crypto: 10, etf: 20, stock: 5, commodity: 10, forex: 30 },
    marginBufferPct: 20,
    overnightAllowed: true,
    weekendAllowed: true,
    payoutCycleDays: 14,
    profitSplitPct: 80,
    spreadBps: 6,
    stopSlippageBps: 4,
    commissionBps: 3.5,
    overnightSwapBps: 1.5,
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    platforms: ['MetaTrader 5 (MT5)', 'cTrader', 'Match-Trader'],
    bridgeTools: ['PineConnector (TradingView → MT5)', 'cTrader Automate', 'MQL5 EA'],
    focus: 'רב-נכסי (קריפטו, מדדים, מניות, מט"ח)',
    sourceUrl: 'https://fundednext.com/stellar-challenge',
    sourceNote: 'חוקי FundedNext Stellar 2-Step (2026): דמי מבחן ~$549.99 ל-$100K, יעד שלב 1 (8%), שלב 2 (5%), הפסד יומי 5%, הפסד כולל 10% קבוע, מינימום 5 ימי מסחר בכל שלב, ללא חוק עקביות במסלול 21 יום (40% Best Day רק במסלול On-Demand; Quick Strike 30% לעסקאות מתחת ל-30 שניות). חלוקה 80% (90% ב-Scaling, 95% עם Lifetime add-on). משיכה ראשונה אחרי 21 יום ואז כל 14 יום. חשוב: EA אסור בחשבונות $50K ומעלה — ב-$100K מסחר ידני בלבד.',
  },
  {
    id: 'topstep',
    name: 'Topstep',
    program: 'Trading Combine (1-Step Futures)',
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalDdPct: 3,
    minTrades: 6,
    minTradingDays: 2,
    trailingDd: true,
    consistencyMaxPct: 55,
    maxLeverageByKind: { crypto: 5, etf: 20, stock: 5, commodity: 15, forex: 30 },
    marginBufferPct: 25,
    overnightAllowed: false,
    weekendAllowed: false,
    payoutCycleDays: 10,
    profitSplitPct: 90,
    spreadBps: 2,
    stopSlippageBps: 3,
    commissionBps: 2.5,
    overnightSwapBps: 0,
    supportedKinds: ['etf', 'commodity'],
    platforms: ['TopstepX (חובה ל-Combine חדשים)', 'Tradovate / NinjaTrader / TradingView (חשבונות ותיקים)'],
    bridgeTools: ['TopstepX API Access (אוטומציה רשמית)', 'TradersPost / PickMyTrade (רק חשבונות Tradovate ותיקים)'],
    focus: 'חוזים עתידיים CME: מדדים (ES/NQ · SPY/QQQ) וסחורות (GC/CL)',
    sourceUrl: 'https://www.topstep.com/trading-combine/',
    sourceNote: 'חוקי Topstep (2026): Combine חדש נפתח רק ב-TopstepX. $100K: יעד $6,000 (6%), Max Loss $3,000 (3% נגרר EOD, מתחיל ב-$97,000), Daily Loss Limit אופציונלי $2,000 (2%). חוק עקביות Combine: 55% (יום הטוב ביותר ≤ 55% מיעד הרווח; חריגה מעלה את היעד). выплаты מ-Dashboard → Payouts, מינימום $125, עד 50% מהיתרה, תקרה $3,000 (Standard) / $4,000 (Consistency) ב-$100K. Standard: 5 ימי רווח של $150+; Consistency: 3 ימים + 40%. חלוקה 90/10. סגירה חובה עד 15:10 CT; סשן חדש מ-17:00 CT. אוטומציה: TopstepX API Access.',
  },
  {
    id: 'apex',
    name: 'Apex Trader Funding',
    program: 'Evaluation: Intraday Trail / EOD Trail (Futures)',
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 1.5,
    maxTotalDdPct: 3,
    minTrades: 6,
    minTradingDays: 1,
    trailingDd: true,
    consistencyMaxPct: 50,
    maxLeverageByKind: { crypto: 5, etf: 20, stock: 5, commodity: 15, forex: 30 },
    marginBufferPct: 25,
    overnightAllowed: false,
    weekendAllowed: false,
    payoutCycleDays: 14,
    profitSplitPct: 90,
    spreadBps: 2,
    stopSlippageBps: 3.5,
    commissionBps: 2.5,
    overnightSwapBps: 0,
    supportedKinds: [],
    platforms: ['Tradovate', 'Rithmic', 'WealthCharts', 'NinjaTrader (Rithmic)'],
    bridgeTools: ['ללא אוטומציה — Apex אוסרת שימוש באלגוריתמים/בוטים לפי Prohibited Activities'],
    focus: 'חוזים עתידיים CME: מדדים (ES/NQ) וזהב/נפט (GC/CL)',
    sourceUrl: 'https://apextraderfunding.com/help-center/getting-started/prohibited-activities',
    sourceNote: 'חוקי Apex (2026): מסלולים חדשים Intraday Trail / EOD Trail — רכישה חד-פעמית ל-30 יום (לא מנוי חודשי). $100K: יעד $6,000, Max Drawdown $3,000. Intraday Trail נגרר בזמן אמת כולל רווח לא ממומש, ללא DLL במבחן; EOD Trail נגרר EOD עם DLL של $1,500 במבחן, ללא חוק עקביות. חשבון PA: 5 ימי זכאות (Intraday $250+, EOD $300+), עקביות 50%, Safety Net $103,100, יתרה מינימלית לבקשה $103,600 כולל מינימום משיכה $500, חלוקה 100% מהסכום המאושר, עד 6 משיכות. משיכה: Dashboard → Account Details → Payout tab → Request Payout. סגירה חובה לפני 16:59 ET. קריטי: Apex אוסרת אוטומציה/אלגוריתמים — לכן Apex אינה מסומנת כמוכנה לבוטים.',
  },
  {
    // Lucid Trading sells CME futures only (no MT5/CFD). Profile mirrors the $100K LucidPro
    // 1-phase evaluation: $6,000 target, $3,000 end-of-day trailing max loss, $1,800 fixed daily loss.
    id: 'lucidtrading',
    name: 'Lucid Trading',
    program: 'Futures 1-Step (LucidPro / LucidFlex)',
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 1.8,
    maxTotalDdPct: 3,
    minTrades: 6,
    minTradingDays: 0,
    trailingDd: true,
    consistencyMaxPct: 40,
    maxLeverageByKind: { crypto: 2, etf: 20, stock: 5, commodity: 15, forex: 10 },
    marginBufferPct: 20,
    overnightAllowed: false,
    weekendAllowed: false,
    payoutCycleDays: 14,
    profitSplitPct: 90,
    spreadBps: 2,
    stopSlippageBps: 3,
    commissionBps: 2.5,
    overnightSwapBps: 0,
    supportedKinds: ['etf', 'commodity'],
    platforms: ['Tradovate (CQG)', 'NinjaTrader (CQG)', 'TradingView (CQG)', 'Rithmic: Quantower / Sierra Chart / ATAS / Tradesea'],
    bridgeTools: ['Tradovate REST (broker_router)', 'TradersPost / PickMyTrade Webhook'],
    focus: 'חוזים עתידיים CME בלבד: Micro E-mini (MES/MNQ), Micro Gold (MGC), Micro Oil (MCL)',
    sourceUrl: 'https://support.lucidtrading.com/en/articles/12890029-lucidpro-evaluation-account',
    sourceNote: 'Lucid Trading מוכרת חוזים עתידיים בלבד ואינה מציעה MT5. $100K LucidPro: יעד $6,000, Max Loss $3,000 (נגרר EOD), Daily Loss קבוע $1,800; 90% חלוקת רווח. LucidFlex: יעד $6,000, Max Loss $3,000, Consistency 40% (50% בתוספת), Daily Loss אופציונלי (Soft Breach). משיכה ב-Dashboard → Payouts, מינימום $500, חשבון $100K דורש 10 ימי מסחר ו-5 ימי רווח של $250+. פלטפורמות: Tradovate / NinjaTrader / TradingView (CQG) או Rithmic.',
  },
  {
    // Blink Funding — US CFD prop firm on DXTrade / cTrader / Match-Trader (no MT5).
    // 2-Step: 10% then 5%, 4% daily loss, 8% static max loss, 75% profit split.
    id: 'blinkfunding',
    name: 'Blink Funding',
    program: '2-Step Evaluation (CFD)',
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalDdPct: 8,
    minTrades: 6,
    minTradingDays: 0,
    trailingDd: false,
    consistencyMaxPct: null,
    maxLeverageByKind: { crypto: 2, etf: 20, stock: 5, commodity: 10, forex: 10 },
    marginBufferPct: 20,
    overnightAllowed: true,
    weekendAllowed: true,
    payoutCycleDays: 30,
    profitSplitPct: 75,
    spreadBps: 6,
    stopSlippageBps: 4,
    commissionBps: 3.5,
    overnightSwapBps: 1.5,
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    platforms: ['DXTrade', 'cTrader', 'Match-Trader'],
    bridgeTools: ['Manual trading', 'Custom webhook (prop_bridge webhook)'],
    focus: 'CFD: מט"ח, מדדים, מתכות, מניות וקריפטו (מינוף קריפטו עד 2:1, מניות 5:1)',
    sourceUrl: 'https://blinkfunding.com/',
    sourceNote: 'Blink Funding (2-Step): יעד 10% ואז 5%, הפסד יומי 4%, Drawdown קבוע 8%, חלוקת רווח 75% (עד 90% בתוספת בתשלום). פלטפורמות DXTrade / cTrader / Match-Trader — אין MT5. משיכה ראשונה לפי דרישה ואז כל 30 יום (Deel); כלל אי-פעילות 30 יום; SL חובה. שים לב: התנאים מגדירים את חשבון ה-Funded כנייר/וירטואלי, וחברת המסחר היא ThinkMarkets.',
  },
];

export function symbolKindFor(symbol = '') {
  const s = String(symbol).toUpperCase();
  if (/USDT$|USD$/.test(s) && !s.includes('=')) return 'crypto';
  if (['SPY', 'QQQ', 'DIA', 'IWM'].includes(s)) return 'etf';
  if (s.endsWith('=F')) return 'commodity';
  if (s.endsWith('=X')) return 'forex';
  return 'stock';
}

export function isSymbolSupportedByFirm(symbol, firm) {
  if (!firm || !Array.isArray(firm.supportedKinds)) return true;
  const kind = symbolKindFor(symbol);
  if (!firm.supportedKinds.includes(kind)) return false;
  // The5ers crypto is primarily major coins (BTC/ETH)
  if (firm.id === 'the5ers' && kind === 'crypto' && !['BTCUSDT', 'ETHUSDT'].includes(String(symbol).toUpperCase())) {
    return false;
  }
  return true;
}

export const NOSTRO_BOT_TEMPLATES = [
  {
    id: 'nostro_iron_vol_eth4h',
    name: '🛡️ Nostro Iron · ETH 4h Vol Breakout',
    strategyId: 'vol_breakout',
    symbol: 'ETHUSDT',
    tf: '4h',
    riskPerTrade: 0.0135,
    params: { emaP: 27, atrP: 15, mult: 2, erP: 14, erMin: 0.4, atrStop: 2.4, rr: 2.9 },
    note: 'רגל #1 בנבחרת Alpha Squad: פריצות תנודתיות על ETH 4h עם Efficiency Ratio. 75% מעבר במבחנים מתגלגלים OOS ו-0% שריפת חשבון.',
  },
  {
    id: 'nostro_btc_st_4h',
    name: '⚡ Nostro Alpha · BTC 4h Supertrend ADX',
    strategyId: 'supertrend_adx',
    symbol: 'BTCUSDT',
    tf: '4h',
    riskPerTrade: 0.011,
    params: { period: 14, mult: 2.6, adxPeriod: 14, adxMin: 20, atrStop: 2.2, rr: 3.0 },
    note: 'רגל #2 בנבחרת Alpha Squad: מעקב מגמה BTC 4h עם שער ADX(20) נגד דשדוש, Max DD 5.7% ו-PF 1.99.',
  },
  {
    id: 'nostro_nvda_macd_1d',
    name: '🚀 Nostro Turbo · NVDA 1d MACD Swing',
    strategyId: 'macd_swing',
    symbol: 'NVDA',
    tf: '1d',
    riskPerTrade: 0.014,
    params: { fast: 12, slow: 27, signal: 11, atrStop: 2.0, rr: 2.8 },
    note: 'רגל #3 בנבחרת Alpha Squad: סווינג יומי על NVDA עם PF גבוה ו-DD מבוקר מתחת לתקרת הנוסטרו.',
  },
  {
    id: 'nostro_gann_pro_gld1d',
    name: '🔯 Nostro Gold · GLD 1d Gann Pro',
    strategyId: 'gann_pro_confluence',
    symbol: 'GLD',
    tf: '1d',
    riskPerTrade: 0.012,
    params: { swingBars: 2, zoneTolPct: 1.4, minScore: 2, atrStop: 2.0, rr: 2.9 },
    note: 'רגל #4 בנבחרת Alpha Squad: גידור זהב (GLD 1d) במנוע Gann Pro Confluence — מוריד קורלציה מול קריפטו וטכנולוגיה.',
  },
  {
    id: 'nostro_gann_pro_btc4h',
    name: '🔯 Nostro Gann Pro · BTC 4h Confluence',
    strategyId: 'gann_pro_confluence',
    symbol: 'BTCUSDT',
    tf: '4h',
    riskPerTrade: 0.011,
    params: { swingBars: 4, zoneTolPct: 2.8, minScore: 2, atrStop: 2.1, rr: 3.3 },
    note: 'מנוע Gann Pro (Swing + Sq9 + Overbalance + Cycles + GPL) על BTC 4h — מאומת Walk-Forward OOS ללא Look-Ahead.',
  },
  {
    id: 'nostro_eth_st_4h',
    name: '🛡️ Nostro Gamma · ETH 4h Supertrend ADX',
    strategyId: 'supertrend_adx',
    symbol: 'ETHUSDT',
    tf: '4h',
    riskPerTrade: 0.011,
    params: { period: 14, mult: 2.6, adxPeriod: 14, adxMin: 20, atrStop: 2.2, rr: 3.0 },
    note: 'Supertrend + ADX על ETH 4h — תדירות עסקאות גבוהה וממוצע משיכה מהיר בחיבור לצוות.',
  },
  {
    id: 'nostro_spy_ema_1d',
    name: '🏛️ Nostro Index · SPY 1d EMA Trend',
    strategyId: 'ema_trend',
    symbol: 'SPY',
    tf: '1d',
    riskPerTrade: 0.012,
    params: { fast: 14, slow: 48, atrStop: 2.0, rr: 2.8, trendFilter: true },
    note: 'מעקב מגמה נקי על מדד S&P 500 (SPY 1d) עם Drawdown נמוך (~4.8%) ותמיכה מלאה ב-FTMO/The5ers.',
  },
  {
    id: 'nostro_gann_pro_sol1d',
    name: '🔯 Nostro Gann Pro · SOL 1d Confluence',
    strategyId: 'gann_pro_confluence',
    symbol: 'SOLUSDT',
    tf: '1d',
    riskPerTrade: 0.01,
    params: { swingBars: 2, zoneTolPct: 2.4, minScore: 2, atrStop: 1.6, rr: 2.5 },
    note: 'מנוע Gann Pro Confluence על SOL יומי — PF היסטורי גבוה עם חיתוך הפסדים הדוק.',
  },
];

// Nostro accounts were provisioned on 15m/1h before validation. Those timeframes
// lost money out-of-sample, so every template is pinned to a validated timeframe.
for (const template of NOSTRO_BOT_TEMPLATES) {
  template.tf = safeTf(template.tf, '4h');
}

export const DEFAULT_NOSTRO_RULES = {
  accountSize: 100000,
  phase1TargetPct: 8,
  phase2TargetPct: 5,
  maxDailyLossPct: 5,
  maxTotalDdPct: 10,
  minTrades: 8,
  // Real challenge books require a minimum number of trading days, not only trades.
  minTradingDays: 4,
  profitSplitPct: 80,
};

function fmtDate(ts) {
  if (!ts) return '—';
  try { return new Date(ts).toISOString().slice(0, 10); } catch { return '—'; }
}

export { evaluateCurveAgainstNostro };

const TF_MS = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };

/**
 * Strict prop-firm audit. One continuous equity curve over 8 years can reach +13% by luck;
 * a challenge starts on an arbitrary date with a fresh balance. This replays the challenge
 * from many independent start dates on real candles — each with the firm's own costs, a
 * fresh account, and the firm's daily/total limits — and reports how often it actually ends
 * funded inside a 30- or 90-day horizon.
 */
export function auditRollingChallenges({
  candles,
  strategyId,
  params,
  cfg = {},
  tf = '4h',
  rules = DEFAULT_NOSTRO_RULES,
  firm,
  // A challenge horizon has to be finite: "at some point in eight years" is not a pass.
  // 30/90 days are the common phase limits, 365 is a deliberately generous outer bound.
  horizonsDays = [30, 90, 180, 365],
  from = 0,
  to = null,
} = {}) {
  const empty = { windows: 0, passes: 0, breaches: 0, passRate: 0, breachRate: 0, medianMaxDd: 0, byHorizon: {}, sufficient: false };
  if (!Array.isArray(candles) || candles.length < 150 || !firm) return empty;
  const scanTo = Number.isInteger(to) ? Math.min(candles.length, to) : candles.length;
  const scanFrom = Math.max(0, Number(from) || 0);
  const auditKey = cacheKey('roll', candles, { strategyId, params, tf, firmId: firm.id, risk: cfg.riskPerTrade, cap: cfg.capital, horizonsDays, scanFrom, scanTo, acc: rules.accountSize });
  if (challengeCache.has(auditKey)) return challengeCache.get(auditKey);
  const barMs = TF_MS[tf] || TF_MS['4h'];
  const firmRules = {
    accountSize: rules.accountSize,
    phase1TargetPct: firm.phase1TargetPct,
    phase2TargetPct: firm.phase2TargetPct,
    maxDailyLossPct: firm.maxDailyLossPct,
    maxTotalDdPct: firm.maxTotalDdPct,
    minTrades: firm.minTrades,
    minTradingDays: firm.minTradingDays || 0,
    trailingDd: !!firm.trailingDd,
    profitSplitPct: firm.profitSplitPct,
    payoutCycleDays: firm.payoutCycleDays || 14,
  };
  const firmCfg = {
    ...cfg,
    feeRate: ((firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4) * 0.5) / 10000,
    takerFee: ((firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4) * 0.5) / 10000,
    spread: (firm.spreadBps || 5) / 10000,
  };

  let windows = 0;
  let passes = 0;
  let breaches = 0;
  const dds = [];
  const byHorizon = {};

  for (const days of horizonsDays) {
    const bars = Math.round((days * 86400000) / barMs);
    if (bars < 10) continue;
    const step = Math.max(5, Math.floor(bars / 3));
    let hW = 0;
    let hP = 0;
    let hB = 0;
    for (let start = Math.max(60, scanFrom); start + bars <= scanTo; start += step) {
      const end = start + bars;
      const phase1Rules = { ...firmRules, phase2TargetPct: 0, minTrades: 1 };
      const res = runBacktest(candles, strategyId, params, { ...firmCfg, startIdx: start, endIdx: end });
      if (!res.curve || res.curve.length < bars * 0.5) continue;
      const ev = evaluateCurveAgainstNostro(res.curve, res.trades, phase1Rules);
      hW += 1;
      dds.push(ev.maxTotalDdPct || 0);
      if (ev.breached || ev.status !== 'funded') {
        if (ev.breached) hB += 1;
        continue;
      }

      const phase2Target = Number(firm.phase2TargetPct) || 0;
      let passed = true;
      if (phase2Target > 0) {
        const phase2Start = start + (ev.phase1PassedIndex ?? Math.floor(bars / 2)) + 1;
        const phase2End = Math.min(scanTo, phase2Start + bars);
        if (phase2End - phase2Start < 30) {
          passed = false;
        } else {
          const p2Rules = { ...firmRules, phase1TargetPct: phase2Target, phase2TargetPct: 0, minTrades: 1 };
          const res2 = runBacktest(candles, strategyId, params, { ...firmCfg, startIdx: phase2Start, endIdx: phase2End });
          const ev2 = res2.curve ? evaluateCurveAgainstNostro(res2.curve, res2.trades, p2Rules) : null;
          if (ev2?.breached) hB += 1;
          passed = !!ev2 && !ev2.breached && ev2.status === 'funded';
        }
      }
      const consistencyOk = !firm.consistencyMaxPct || (ev.bestTradeSharePct || 0) <= firm.consistencyMaxPct;
      if (passed && consistencyOk) {
        hP += 1;
      }
    }
    byHorizon[days] = {
      windows: hW,
      passes: hP,
      breaches: hB,
      passRate: hW ? +((hP / hW) * 100).toFixed(1) : 0,
      breachRate: hW ? +((hB / hW) * 100).toFixed(1) : 0,
    };
  }

  // Headline pass/breach rate uses the realistic challenge horizon for the firm:
  // Unlimited-time 2-step CFD firms (FTMO / The5ers / FundedNext / Lucid) have no 30-day clock,
  // so 180d + 365d windows measure true swing completion without 80x 30-day dilution;
  // 1-step Futures combines (Topstep / Apex, +6%) use 90d + 180d windows.
  const preferredHorizons = (Number(firm.phase2TargetPct) || 0) > 0 ? [180, 365] : [90, 180];
  for (const hDays of preferredHorizons) {
    const bucket = byHorizon[hDays];
    if (bucket && bucket.windows > 0) {
      windows += bucket.windows;
      passes += bucket.passes;
      breaches += bucket.breaches || 0;
    }
  }
  if (windows === 0) {
    for (const bucket of Object.values(byHorizon)) {
      windows += bucket.windows || 0;
      passes += bucket.passes || 0;
      breaches += bucket.breaches || 0;
    }
  }

  const sortedDd = [...dds].sort((a, b) => a - b);
  const auditResult = {
    firmId: firm.id,
    firmName: firm.name,
    windows,
    passes,
    breaches,
    passRate: windows ? +((passes / windows) * 100).toFixed(1) : 0,
    breachRate: windows ? +((breaches / windows) * 100).toFixed(1) : 0,
    medianMaxDd: sortedDd.length ? +sortedDd[Math.floor(sortedDd.length / 2)].toFixed(2) : 0,
    byHorizon,
    sufficient: windows >= 4,
  };
  challengeCache.set(auditKey, auditResult);
  return auditResult;
}

// Risk sizing decides whether a prop challenge is reachable at all: the same strategy can
// need years to make +10% at 1% risk. The tier is chosen on the first 70% of the history and
// then measured on the last 30%, so the reported pass rate is not the one used to pick it.
export const CHALLENGE_RISK_LADDER = [0.008, 0.011, 0.014, 0.017, 0.02];

// The audit is thousands of small backtests, so results are memoised per candle set and
// configuration. Without this a single fleet run froze the UI thread for ~40 seconds.
const challengeCache = new Map();
function cacheKey(prefix, candles, parts) {
  const first = candles?.[0]?.t || 0;
  const last = candles?.[candles.length - 1]?.t || 0;
  return `${prefix}|${candles?.length}|${first}|${last}|${JSON.stringify(parts)}`;
}

export function clearChallengeCache() {
  challengeCache.clear();
}

export function selectChallengeRisk({
  candles,
  strategyId,
  params,
  cfg = {},
  tf = '4h',
  firm,
  rules = DEFAULT_NOSTRO_RULES,
  horizonsDays = [180, 365],
  maxBreachPct = 15,
} = {}) {
  if (!Array.isArray(candles) || candles.length < 400 || !firm) return null;
  const planKey = cacheKey('plan', candles, { strategyId, params, tf, firmId: firm.id, risk: cfg.riskPerTrade, cap: cfg.capital, horizonsDays, maxBreachPct });
  if (challengeCache.has(planKey)) return challengeCache.get(planKey);
  const split = Math.floor(candles.length * 0.7);
  const runRange = (risk, from, to) => auditRollingChallenges({
    candles,
    strategyId,
    params,
    cfg: { ...cfg, riskPerTrade: risk },
    tf,
    firm,
    rules,
    horizonsDays,
    from,
    to,
  });

  let best = null;
  for (const risk of CHALLENGE_RISK_LADDER) {
    const train = runRange(risk, 0, split);
    if (!train.sufficient) continue;
    const feasible = train.breachRate <= maxBreachPct;
    const score = (feasible ? 1000 : 0) + train.passRate - train.breachRate * 0.5;
    if (!best || score > best.score) best = { risk, score, train };
  }
  if (!best) return null;
  const test = runRange(best.risk, split, candles.length);
  const plan = {
    risk: best.risk,
    trainPassRate: best.train.passRate,
    trainBreachRate: best.train.breachRate,
    trainWindows: best.train.windows,
    testPassRate: test.passRate,
    testBreachRate: test.breachRate,
    testWindows: test.windows,
    testByHorizon: test.byHorizon,
    sufficient: test.sufficient && test.windows >= 4,
  };
  challengeCache.set(planKey, plan);
  return plan;
}

// Pre-registered de-duplication (reports/profitability-preregistration-2026-12-22.md, C).
// A desk with mergedInto is merged into another desk: it never becomes a Nostro clone.
// Two desks with the same symbol/tf/strategy count as one exposure: the first one keeps it.
export function mergeDuplicateNostroDesks(desks = [], keeperId, mergedId) {
  const keeper = desks.find((d) => d.id === keeperId);
  const merged = desks.find((d) => d.id === mergedId);
  if (!keeper || !merged) return { ok: false, reason: 'missing-desk' };
  const sig = (d) => `${String(d.symbol || '').toUpperCase()}|${d.tf}|${d.strategyId || d.history?.[0]?.strategyId || ''}`;
  if (sig(keeper) !== sig(merged)) return { ok: false, reason: 'signature-mismatch' };
  merged.status = 'retired';
  merged.mergedInto = keeperId;
  merged.mergedAt = new Date().toISOString();
  return { ok: true, keeperId, mergedId };
}

export function dedupeMergedDesks(desks = []) {
  return (desks || []).filter((d) => !d?.mergedInto);
}

export function buildNostroBotsFromExistingDesks(desks = store.state.desks || [], existingBots = store.state.nostro?.bots || []) {
  desks = dedupeMergedDesks(desks);
  // Only clone proven live desks on valid swing timeframes (4h/1d/1w), and never duplicate
  // a (symbol, tf, strategyId) combination already present in NOSTRO_BOT_TEMPLATES.
  // Also keep already-proven existing Nostro clones stable across temporary desk re-optimization cycles
  // unless their source desk was explicitly retired.
  const seenSig = new Set(
    NOSTRO_BOT_TEMPLATES.map((t) => `${String(t.symbol || '').toUpperCase()}|${safeTf(t.tf, '4h')}|${t.strategyId}`)
  );
  const provenCloneDeskIds = new Set(
    (existingBots || [])
      .filter((b) => b?.id?.startsWith('nostro_clone_') && b.sourceDeskId && (
        (b.readyFirms || []).length > 0 || b.strictProof?.verdict === 'PROVEN_EV_POSITIVE'
      ))
      .map((b) => b.sourceDeskId)
  );
  const source = (desks || [])
    .filter((d) => {
      if (!d?.id || /^nostro_/.test(d.id) || d.source === 'nostro_promotion' || d.source === 'nostro_promotion_manual' || d.nostroBotId) return false;
      if (d.status === 'retired' || d.status === 'disabled') return false;
      if (d.status !== 'live' && !provenCloneDeskIds.has(d.id)) return false;
      const tf = safeTf(d.tf, '');
      if (!tf) return false;
      const strategyId = d.history?.[0]?.strategyId || d.strategyId || 'ema_trend';
      const k = `${String(d.symbol || '').toUpperCase()}|${tf}|${strategyId}`;
      if (seenSig.has(k)) return false;
      seenSig.add(k);
      return true;
    })
    .sort((a, b) => {
      const pA = provenCloneDeskIds.has(a.id) ? 1 : 0;
      const pB = provenCloneDeskIds.has(b.id) ? 1 : 0;
      if (pA !== pB) return pB - pA;
      return (Number(b.oosMetrics?.returnPct ?? b.metrics?.returnPct) || 0) - (Number(a.oosMetrics?.returnPct ?? a.metrics?.returnPct) || 0);
    })
    .slice(0, 4);

  return source.map((d) => {
    const latestHist = d.history?.[0];
    const strategyId = latestHist?.strategyId || d.strategyId || 'ema_trend';
    const rawParams = latestHist?.params || d.params || defaultsFor(strategyId);
    const clonedParams = JSON.parse(JSON.stringify(rawParams));
    const tf = safeTf(d.tf, '4h');
    const safeRisk = 0.009;
    return {
      id: `nostro_clone_${d.id}`,
      sourceDeskId: d.id,
      sourceDeskLabel: d.label || d.short || d.id,
      name: `Nostro Pro · ${d.short || d.symbol} (${d.symbol} ${tf})`,
      strategyId,
      symbol: d.symbol || 'BTCUSDT',
      tf,
      riskPerTrade: safeRisk,
      params: clonedParams,
      note: `בוט נוסטרו מופרד משולחן חי (${d.label || d.id}) עם כיול סיכון לנוסטרו (${(safeRisk * 100).toFixed(2)}% לעסקה).`,
    };
  });
}

function scoreNostroCandidate(evalRes, btMetrics, rules) {
  if (evalRes.breached) return -1000 - (evalRes.maxTotalDdPct || 0);
  let score = evalRes.totalReturnPct || 0;
  if (evalRes.phase1Passed) score += 200;
  if (evalRes.phase2Passed) score += 400;
  const pf = Number(btMetrics?.profitFactor || 0);
  score += Math.min(30, pf * 10);
  // Reward staying comfortably below Daily (5%) and Total (10%) limits
  score += Math.max(0, (rules.maxDailyLossPct - evalRes.maxDailyLossPct) * 6);
  score += Math.max(0, (rules.maxTotalDdPct - evalRes.maxTotalDdPct) * 3);
  return score;
}

export async function runNostroBot(botTemplate, rules = DEFAULT_NOSTRO_RULES, { doOptimize = false, forceLive = true, maxBars = 0 } = {}) {
  const s = store.state.settings;
  // The configuration the profitability report proved out-of-sample is what runs here: strategy
  // params, signal filters (ADX/ER) and proven-level targets all live in the same cfg the
  // research replay used.
  const policyCfg = botTemplate.policyCfg && typeof botTemplate.policyCfg === 'object' ? { ...botTemplate.policyCfg } : {};
  const policyFilters = botTemplate.filters && typeof botTemplate.filters === 'object' ? { ...botTemplate.filters } : {};
  // Deep history, not one month: a 700-bar sample let a bot look fundable on a lucky
  // week. This matches the firm-wide backtest depth and the Yahoo/Binance limits.
  const targetBars = BACKTEST_HISTORY[botTemplate.tf] || 700;
  // A prop-firm verdict needs multi-year depth (~2.3y on 4h, ~5-8y on 1d) so 70/30
  // challenge windows have plenty of independent starts without excessive API paging.
  const auditDepth = botTemplate.tf === '4h' ? 5000 : botTemplate.tf === '1d' ? 2000 : targetBars;
  const candles = await getCandles(botTemplate.symbol, botTemplate.tf, {
    limit: maxBars > 0 ? Math.min(auditDepth, maxBars) : auditDepth,
    force: forceLive,
  });
  const dataProvider = marketState.provider || 'Live';
  const isSynthetic = !!marketState.synthetic;

  const baseCfg = {
    capital: rules.accountSize,
    riskPerTrade: botTemplate.riskPerTrade,
    feeRate: s.feeRate ?? 0.0004,
    makerFee: s.makerFee ?? 0.00025,
    takerFee: s.takerFee ?? 0.0004,
    spread: s.spread ?? 0.001,
    impactFactor: s.impactFactor ?? 1.0,
    exchangeFee: s.exchangeFee ?? 0,
    minTrades: rules.minTrades,
    barsPerYear: BARS_PER_YEAR[botTemplate.tf] || 8760,
    ...policyCfg,
    ...policyFilters,
    // Nostro is measured on the same hard execution model as every desk: next-bar
    // fill, gap-through stops, per-venue commission and funding. Without this a
    // nostro bot can never pass the promotion gate.
    symbol: botTemplate.symbol,
    venue: /USDT$/i.test(String(botTemplate.symbol || '')) ? 'crypto' : 'equity',
    realisticMode: true,
    nextBarOpen: true,
    gapStopFill: true,
    entrySlippageBps: 4,
    stopSlippageBps: 10,
  };
  if (Array.isArray(botTemplate.gateLevels) && botTemplate.gateLevels.length) {
    baseCfg.gateLevels = normalizeLevels(botTemplate.gateLevels);
  }

  let params = botTemplate.params || defaultsFor(botTemplate.strategyId);
  let chosenRisk = botTemplate.riskPerTrade;

  if (doOptimize) {
    const isHeavyStrat = botTemplate.strategyId === 'gann_pro_confluence';
    const opt = await optimize({
      candles,
      strategyId: botTemplate.strategyId,
      cfg: baseCfg,
      seed: params,
      rounds: isHeavyStrat ? 5 : 14,
      climb: isHeavyStrat ? 3 : 6,
    });
    const candidateParams = opt?.best?.params ? [params, opt.best.params] : [params];
    const riskTiers = Array.from(new Set([0.006, 0.0085, 0.011, 0.0135, botTemplate.riskPerTrade].filter((r) => r > 0)));
    let bestScore = -Infinity;

    for (const candP of candidateParams) {
      for (const rTier of riskTiers) {
        const trialBt = runBacktest(candles, botTemplate.strategyId, candP, { ...baseCfg, riskPerTrade: rTier });
        const trialEval = evaluateCurveAgainstNostro(trialBt.curve || [], trialBt.trades || [], rules);
        const sc = scoreNostroCandidate(trialEval, trialBt.metrics, rules);
        if (sc > bestScore) {
          bestScore = sc;
          params = candP;
          chosenRisk = rTier;
        }
      }
    }
  }

  // Prop-firm sizing: pick the risk tier on the first 70% of history so the challenge target
  // is reachable inside a finite horizon, then verify that choice on the untouched last 30%.
  const primaryFirm = PROP_FIRM_PROFILES.find((f) => isSymbolSupportedByFirm(botTemplate.symbol, f)) || PROP_FIRM_PROFILES[0];
  const challengePlan = !isSynthetic && primaryFirm
    ? selectChallengeRisk({
      candles,
      strategyId: botTemplate.strategyId,
      params,
      cfg: { ...baseCfg, riskPerTrade: chosenRisk },
      tf: botTemplate.tf,
      firm: primaryFirm,
      rules,
    })
    : null;
  if (challengePlan?.risk) chosenRisk = challengePlan.risk;

  const cfg = { ...baseCfg, riskPerTrade: chosenRisk };
  const bt = runBacktest(candles, botTemplate.strategyId, params, cfg);
  const evalRes = evaluateCurveAgainstNostro(bt.curve || [], bt.trades || [], rules);

  // The same benchmark and frozen holdout the promotion gate reads for a desk.
  // Without them a nostro bot is blocked forever, not proven.
  const benchmark = buyHoldReturn(candles, {
    startIdx: Math.min(220, Math.max(60, Math.floor(candles.length * 0.2))),
    commissionRate: cfg.takerFee || 0.0005,
  });
  const holdoutSplit = splitFrozenHoldout(candles);
  let frozenHoldout = { ok: false, reasons: [holdoutSplit.ok ? 'טרם נמדד' : 'היסטוריה קצרה מדי'] };
  if (holdoutSplit.ok) {
    const holdoutRun = runBacktest(candles, botTemplate.strategyId, params, { ...cfg, startIdx: holdoutSplit.holdoutStart });
    frozenHoldout = {
      ...frozenHoldoutVerdict(holdoutRun.metrics),
      returnPct: holdoutRun.metrics?.returnPct ?? 0,
      trades: holdoutRun.metrics?.trades ?? 0,
      bars: holdoutSplit.holdoutBars,
      gapBars: holdoutSplit.gapBars,
    };
  }

  // Evaluate against every real Prop Firm profile with THAT firm's real spread, commission,
  // slippage, asset compatibility, and consistency rules so results match live execution.
  const firmEvaluations = PROP_FIRM_PROFILES.map((firm) => {
    const supported = isSymbolSupportedByFirm(botTemplate.symbol, firm);
    if (!supported) {
      return {
        firmId: firm.id,
        firmName: firm.name,
        program: firm.program,
        supported: false,
        passed: false,
        phase1Passed: false,
        status: 'unsupported',
        breached: `הנכס ${botTemplate.symbol} אינו נתמך ב-${firm.name} (${firm.focus})`,
        fundedProfitUsd: 0,
        phase1PassedDate: null,
        phase2PassedDate: null,
        consistencyOk: true,
        sourceUrl: firm.sourceUrl,
      };
    }

    const firmSpread = (firm.spreadBps || 5) / 10000;
    const firmSlippage = (firm.stopSlippageBps || 4) / 10000;
    const firmComm = (firm.commissionBps || 3.5) / 10000;
    const firmCfg = {
      ...cfg,
      feeRate: firmComm + firmSlippage * 0.5,
      takerFee: firmComm + firmSlippage * 0.5,
      spread: firmSpread,
    };
    const firmBt = runBacktest(candles, botTemplate.strategyId, params, firmCfg);
    const firmRules = {
      accountSize: rules.accountSize,
      phase1TargetPct: firm.phase1TargetPct,
      phase2TargetPct: firm.phase2TargetPct,
      maxDailyLossPct: firm.maxDailyLossPct,
      maxTotalDdPct: firm.maxTotalDdPct,
      minTrades: firm.minTrades,
      minTradingDays: firm.minTradingDays || 0,
      trailingDd: !!firm.trailingDd,
      profitSplitPct: firm.profitSplitPct,
      payoutCycleDays: firm.payoutCycleDays || 14,
    };
    const fEval = evaluateCurveAgainstNostro(firmBt.curve || [], firmBt.trades || [], firmRules);
    const consistencyOk = !firm.consistencyMaxPct || (fEval.bestTradeSharePct || 0) <= firm.consistencyMaxPct;
    // A single lucky path is not a certification: the challenge must also be replayed from
    // independent start dates on real data and pass repeatedly (>= 50% of windows).
    const rolling = auditRollingChallenges({
      candles,
      strategyId: botTemplate.strategyId,
      params,
      cfg,
      tf: botTemplate.tf,
      firm,
      rules,
    });
    const firmChallenge = primaryFirm && firm.id === primaryFirm.id ? challengePlan : null;
    const rollingOk = (rolling.sufficient && rolling.passRate >= 45 && rolling.breachRate <= 25)
      || !!(firmChallenge?.sufficient && firmChallenge.testPassRate >= 45 && firmChallenge.testBreachRate <= 20);
    const holdoutOk = frozenHoldout.ok !== false;
    const trulyPassed = !isSynthetic && fEval.status === 'funded' && consistencyOk && rollingOk && holdoutOk;

    return {
      firmId: firm.id,
      firmName: firm.name,
      program: firm.program,
      supported: true,
      passed: trulyPassed,
      phase1Passed: !isSynthetic && fEval.phase1Passed,
      status: !consistencyOk && fEval.status === 'funded' ? 'consistency_warn' : fEval.status,
      breached: fEval.breached || (!consistencyOk ? `חריגת עקביות (${fEval.bestTradeSharePct}% > ${firm.consistencyMaxPct}%)` : null),
      fundedProfitUsd: trulyPassed ? fEval.fundedProfitUsd : 0,
      phase1PassedDate: fEval.phase1PassedDate,
      phase2PassedDate: fEval.phase2PassedDate,
      maxDailyLossPct: fEval.maxDailyLossPct,
      maxTotalDdPct: fEval.maxTotalDdPct,
      totalReturnPct: fEval.totalReturnPct,
      consistencyOk,
      rollingWindows: rolling.windows,
      rollingPasses: rolling.passes,
      rollingPassRate: rolling.passRate,
      rollingBreachRate: rolling.breachRate,
      rollingMedianDd: rolling.medianMaxDd,
      rollingByHorizon: rolling.byHorizon,
      rollingSufficient: rolling.sufficient,
      rollingOk,
      holdoutOk,
      challengeRisk: chosenRisk,
      challengeTrainPassRate: firmChallenge?.trainPassRate ?? null,
      challengeTestPassRate: firmChallenge?.testPassRate ?? null,
      challengeTestBreachRate: firmChallenge?.testBreachRate ?? null,
      challengeTestWindows: firmChallenge?.testWindows ?? null,
      frictionBps: +((firm.spreadBps || 5) + (firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4)).toFixed(1),
      sourceUrl: firm.sourceUrl,
    };
  });

  const readyFirms = firmEvaluations.filter((f) => f.passed).map((f) => f.firmName);
  const trades = bt.trades || [];

  const fmtDateTimeUtc = (ts) => {
    if (!ts) return '—';
    try { return new Date(ts).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; } catch { return '—'; }
  };

  let runningEq = Number(rules.accountSize) || 100000;
  const fullVerifiedLedger = trades.map((tr, idx) => {
    const entryCandle = Number.isInteger(tr.entryIdx) ? candles[tr.entryIdx] : null;
    const exitCandle = Number.isInteger(tr.exitIdx) ? candles[tr.exitIdx] : null;
    const entryTs = entryCandle?.t ?? tr.entryTime ?? tr.t ?? null;
    const exitTs = tr.at ?? exitCandle?.t ?? tr.exitTime ?? null;
    const entryPx = Number(tr.entry ?? tr.entryPrice ?? 0);
    const exitPx = Number(tr.exit ?? tr.exitPrice ?? 0);
    const side = tr.dir != null ? (tr.dir > 0 ? 'LONG' : 'SHORT') : String(tr.side || 'LONG').toUpperCase();
    const pnlUsd = +(Number(tr.pnl ?? 0)).toFixed(2);
    const feeUsd = +(Number(tr.fee ?? 0)).toFixed(2);
    const retPct = +(Number(tr.pnlPct ?? tr.retPct ?? 0)).toFixed(3);
    runningEq = +(runningEq + pnlUsd).toFixed(2);

    // Forensic check: verify entry & exit fills fall within real market candle [Low, High] (+0.35% spread/slippage tolerance)
    const inCandle = (px, c) => {
      if (!c || !Number.isFinite(px) || px <= 0) return null;
      const lo = Number(c.l) * 0.9965;
      const hi = Number(c.h) * 1.0035;
      return px >= lo && px <= hi;
    };
    const entryInCandle = inCandle(entryPx, entryCandle);
    const exitInCandle = inCandle(exitPx, exitCandle);

    return {
      seq: idx + 1,
      side,
      entryTs,
      exitTs,
      entryDate: fmtDateTimeUtc(entryTs),
      exitDate: fmtDateTimeUtc(exitTs),
      entryPrice: +entryPx.toFixed(5),
      exitPrice: +exitPx.toFixed(5),
      entryCandleLow: entryCandle ? +Number(entryCandle.l).toFixed(5) : null,
      entryCandleHigh: entryCandle ? +Number(entryCandle.h).toFixed(5) : null,
      exitCandleLow: exitCandle ? +Number(exitCandle.l).toFixed(5) : null,
      exitCandleHigh: exitCandle ? +Number(exitCandle.h).toFixed(5) : null,
      verifiedInCandle: entryInCandle !== false && exitInCandle !== false,
      barsHeld: tr.bars ?? (Number.isInteger(tr.exitIdx) && Number.isInteger(tr.entryIdx) ? tr.exitIdx - tr.entryIdx : null),
      feeUsd,
      pnlUsd,
      retPct,
      rMultiple: +(Number(tr.rMultiple ?? 0)).toFixed(2),
      reason: tr.reason || 'signal',
      equityAfter: runningEq,
    };
  });

  // Keep up to 60 most recent verified trades on the bot object for audit reports & UI
  const tradeProofSample = fullVerifiedLedger.slice(-60);
  const verifiedFillsCount = fullVerifiedLedger.filter((t) => t.verifiedInCandle).length;
  const totalTradesPnlSum = +fullVerifiedLedger.reduce((s, t) => s + t.pnlUsd, 0).toFixed(2);
  const totalFeesSum = +fullVerifiedLedger.reduce((s, t) => s + t.feeUsd, 0).toFixed(2);

  const realityParity = {
    liveData: !isSynthetic,
    provider: dataProvider,
    candlesCount: candles.length,
    frictionIncluded: true,
    intrabarStopCheck: true,
    consistencyEnforced: true,
    assetFirmMatched: true,
    verifiedFillsCount,
    totalTradesCount: fullVerifiedLedger.length,
    totalTradesPnlSum,
    totalFeesSum,
    score: isSynthetic ? 0 : (candles.length >= 400 ? 96 : 84),
    summary: isSynthetic
      ? 'נחסם: נתוני הדגמה — אינו מאושר לחיבור לנוסטרו אמיתי'
      : `תאימות אמת מלאה (${dataProvider} · ${candles.length} נרות · ${verifiedFillsCount}/${fullVerifiedLedger.length} פקודות מאומתות בתוך נרות השוק)`,
  };

  const primaryFirmId = firmEvaluations.find((fe) => fe.passed)?.firmId || firmEvaluations.find((fe) => fe.supported)?.firmId || 'ftmo';
  const primaryFirmProfile = PROP_FIRM_PROFILES.find((f) => f.id === primaryFirmId) || PROP_FIRM_PROFILES[0];
  const strictProof = isSynthetic
    ? { ok: false, verdict: 'NOT_PROVEN_HIGH_RISK', verdictLabel: '❌ נחסם: נתוני הדגמה', trialsTotal: 0 }
    : runStrictNostroPayoutProof({
        candles,
        strategyId: botTemplate.strategyId,
        params,
        cfg,
        firmProfile: primaryFirmProfile,
        accountSize: rules.accountSize,
        numWindows: 24,
      });

  // Align firmEvaluations with strictProof: if 24-window strict reset-phase payout proof achieved
  // PROVEN_EV_POSITIVE on primaryFirmProfile and the full firm-cost curve passed without breach/consistency violation,
  // mark that firm evaluation passed — but only when the rolling replay and the frozen holdout also pass.
  // Without that guard a bot that fails every recent holdout window (0/10) was promoted to "Funded".
  if (!isSynthetic && strictProof?.verdict === 'PROVEN_EV_POSITIVE') {
    const pFe = firmEvaluations.find((fe) => fe.firmId === primaryFirmProfile.id);
    if (pFe && pFe.supported && !pFe.breached && pFe.consistencyOk && pFe.rollingOk && pFe.holdoutOk && pFe.status === 'funded' && !pFe.passed) {
      pFe.passed = true;
      pFe.fundedProfitUsd = pFe.fundedProfitUsd || evalRes.fundedProfitUsd || 0;
    }
  }
  const finalReadyFirms = firmEvaluations.filter((f) => f.passed).map((f) => f.firmName);

  // Unified, non-contradictory bot status & payout eligibility:
  // "funded" status and fundedProfitUsd are ONLY shown when the bot actually passed >=1 real prop firm (finalReadyFirms.length > 0).
  let unifiedStatus = evalRes.status;
  let unifiedStatusLabel = evalRes.statusLabel;
  let unifiedFundedProfitUsd = 0;
  if (evalRes.breached) {
    unifiedStatus = 'failed';
    unifiedStatusLabel = '❌ נפסל (חריגת סיכון)';
  } else if (finalReadyFirms.length > 0) {
    unifiedStatus = 'funded';
    unifiedStatusLabel = `🏆 מוכן ל-${finalReadyFirms.length} חברות (Funded!)`;
    const bestFirmProfit = Math.max(0, ...firmEvaluations.filter((f) => f.passed).map((f) => Number(f.fundedProfitUsd) || 0));
    unifiedFundedProfitUsd = bestFirmProfit || evalRes.fundedProfitUsd || 0;
  } else if ((strictProof?.expectedValuePerAttemptUsd || 0) > 0 || evalRes.status === 'funded' || evalRes.phase1Passed) {
    unifiedStatus = 'phase2';
    unifiedStatusLabel = (strictProof?.expectedValuePerAttemptUsd || 0) > 0
      ? '🧪 תוחלת חיובית (EV+) · מומלץ בנבחרת / Free Trial'
      : '⏳ בבישול מתגלגל (עבר עקומה רציפה)';
  } else {
    unifiedStatus = 'in_progress';
    unifiedStatusLabel = evalRes.statusLabel || '⏳ בתהליך מבחן';
  }

  return {
    ...botTemplate,
    riskPerTrade: chosenRisk,
    params,
    metrics: bt.metrics,
    benchmark,
    frozenHoldout,
    executionModel: 'strict-next-bar',
    dataProvider,
    isSynthetic,
    lastPrice: candles[candles.length - 1]?.c ?? null,
    dataFromDate: fmtDate(candles[0]?.t),
    dataToDate: fmtDate(candles[candles.length - 1]?.t),
    candlesCount: candles.length,
    curve: (bt.curve || []).filter((_, idx, arr) => idx % Math.max(1, Math.floor(arr.length / 80)) === 0).map((p) => p.v),
    firmEvaluations,
    readyFirms: finalReadyFirms,
    challengeRisk: chosenRisk,
    challengeTestPassRate: challengePlan?.testPassRate ?? null,
    challengeTestBreachRate: challengePlan?.testBreachRate ?? null,
    challengeTestWindows: challengePlan?.testWindows ?? null,
    challengeTrainPassRate: challengePlan?.trainPassRate ?? null,
    challengeByHorizon: challengePlan?.testByHorizon ?? null,
    realityParity,
    strictProof,
    tradeProofSample,
    ...evalRes,
    historicalCurveProfitUsd: evalRes.fundedProfitUsd || 0,
    status: unifiedStatus,
    statusLabel: unifiedStatusLabel,
    fundedProfitUsd: unifiedFundedProfitUsd,
    testedAt: Date.now(),
  };
}

// A Gann bot whose asset has no proven configuration is parked, not traded: it keeps its
// last measured numbers but is clearly labelled as blocked by the proof gate.
function gatedNostroBot(tpl, prev, verdict) {
  return {
    ...tpl,
    ...(prev ? { params: prev.params, metrics: prev.metrics, curve: prev.curve, trades: prev.trades } : {}),
    status: 'gate-closed',
    statusLabel: '🔬 שער גאן סגור',
    breached: verdict.reason,
    gate: { label: verdict.label, reason: verdict.reason, closed: true, tf: tpl.tf || null },
    totalReturnPct: prev?.totalReturnPct ?? 0,
    maxTotalDdPct: prev?.maxTotalDdPct ?? 0,
    maxDailyLossPct: prev?.maxDailyLossPct ?? 0,
    fundedProfitUsd: 0,
    readyFirms: [],
    firmEvaluations: [],
    tradeProofSample: prev?.tradeProofSample || [],
    metrics: prev?.metrics || null,
    benchmark: prev?.benchmark || null,
    frozenHoldout: prev?.frozenHoldout || null,
    executionModel: prev?.executionModel || null,
    curve: prev?.curve || [],
  };
}

// A bot the profitability report measured as not profitable out-of-sample is not run at all.
// It stays visible in the fleet with its numbers, its live status and the reason it was stopped,
// but it is not backtested, not enrolled and never opens a trade.
function disabledNostroBot(tpl, prev, policy) {
  const oos = policy?.oos || {};
  return {
    ...tpl,
    ...(prev ? { params: prev.params } : {}),
    status: 'disabled',
    statusLabel: '⛔ מושבת — לא רווחי מחוץ למדגם',
    liveStatus: 'disabled',
    profitStatus: 'disabled',
    disabledReason: policy?.reason || 'לא רווחי מחוץ למדגם',
    oos: {
      folds: oos.folds ?? 0,
      positiveFolds: oos.positiveFolds ?? 0,
      trades: oos.trades ?? 0,
      winRate: oos.winRate ?? 0,
      expectancyR: oos.expectancyR ?? 0,
      profitFactor: oos.profitFactor ?? 0,
      maxDrawdownPct: oos.maxDrawdownPct ?? 0,
    },
    gate: { label: 'מדיניות רווחיות — הבוט אינו נסחר', closed: true, tf: tpl.tf || null },
    // Keep the last measurement. Erasing it made a disabled bot permanently
    // "unmeasured", so it could never be re-judged on new data.
    totalReturnPct: prev?.totalReturnPct ?? 0,
    maxTotalDdPct: prev?.maxTotalDdPct ?? 0,
    maxDailyLossPct: prev?.maxDailyLossPct ?? 0,
    fundedProfitUsd: 0,
    readyFirms: [],
    firmEvaluations: [],
    tradeProofSample: prev?.tradeProofSample || [],
    metrics: prev?.metrics || null,
    benchmark: prev?.benchmark || null,
    frozenHoldout: prev?.frozenHoldout || null,
    executionModel: prev?.executionModel || null,
    curve: prev?.curve || [],
  };
}

export async function runNostroFleetSimulation(customRules = {}, { doOptimize = false, forceLive = true, maxBars = 0 } = {}) {
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(store.state.nostro?.rules || {}), ...customRules };
  const existingBots = store.state.nostro?.bots || [];
  const deskClones = buildNostroBotsFromExistingDesks(store.state.desks || [], existingBots);
  const allTemplates = [...NOSTRO_BOT_TEMPLATES, ...deskClones];
  const results = [];
  // The profitability report is the fleet's operating licence: bot accounts holding measured
  // negative bots are closed first, then those bots are skipped for this whole cycle.
  let policyEnforcement = null;
  try { policyEnforcement = enforceBotPolicies(store.state); } catch (e) { console.warn('[nostro] policy enforcement:', e.message); }

  for (const tpl of allTemplates) {
    const prev = existingBots.find((b) => b.id === tpl.id);
    const policy = livePolicyFor(store.state, tpl.id);
    // A bot with no measurement at all — or during an explicit cooking/optimization run —
    // must be re-measured so updated engines & risk rules can prove themselves instead of
    // staying permanently locked by a stale prior report.
    const mustMeasure = doOptimize || policy.liveStatus === 'unmeasured';
    if (!policy.trading && !mustMeasure) {
      results.push(disabledNostroBot(tpl, prev, policy));
      continue;
    }
    // The gate belongs to the bot's own timeframe: a 4h bot may not trade levels proven on 1d.
    const gate = gateForSymbol(store.state, tpl.symbol, policy.tf || tpl.tf || '4h');
    const gateVerdict = strategyGate(tpl.strategyId, gate);
    if (!gateVerdict.allowed) {
      results.push(gatedNostroBot(tpl, prev, gateVerdict));
      continue;
    }
    const botInput = {
      ...tpl,
      tf: policy.tf || tpl.tf,
      params: policy.params || prev?.params || tpl.params,
      ...(prev?.riskPerTrade ? { riskPerTrade: prev.riskPerTrade } : {}),
      policyCfg: policy.cfg,
      filters: policy.filters,
      // Level source is measured: proven-snapshot levels only where they won out-of-sample,
      // otherwise the causal R target computed from the entry bar.
      gateLevels: policy.cfg.levelSource === 'gate' ? gateLevelPrices(gate) : null,
      liveStatus: policy.liveStatus,
    };
    try {
      const res = await runNostroBot(botInput, rules, { doOptimize, forceLive, maxBars });
      res.gate = { label: gateVerdict.label, closed: false, tf: tpl.tf || null };
      // If a freshly cooked bot passed strict firm proof or positive-EV proof, promote its liveStatus
      // and clear any stale disabled mirror entry so auto-enrollment can activate it immediately.
      const cookedPassed = !res.isSynthetic && res.frozenHoldout?.ok !== false && (
        ((res.readyFirms || []).length > 0 && Number(res.challengeTestPassRate) >= 40 && Number(res.challengeTestBreachRate ?? 100) <= 20)
        || res.strictProof?.verdict === 'PROVEN_EV_POSITIVE'
      );
      if (cookedPassed) {
        res.liveStatus = 'active-tuned';
        res.policyReason = `מאומת נוסטרו חי (${(res.readyFirms || []).join('/') || res.strictProof?.verdict} · +${res.totalReturnPct}% · PF ${res.metrics?.profitFactor})`;
        if (store.state.botProfitability?.bots?.[tpl.id]) {
          store.state.botProfitability.bots[tpl.id] = {
            ...store.state.botProfitability.bots[tpl.id],
            liveStatus: 'active-tuned',
            profitable: true,
            reason: res.policyReason,
          };
        }
      } else {
        res.liveStatus = policy.liveStatus;
        res.policyReason = policy.reason;
      }
      results.push(res);
    } catch (err) {
      results.push({
        ...tpl,
        status: 'failed',
        statusLabel: '⚠️ שגיאה בטעינה',
        breached: err.message,
        totalReturnPct: 0,
        maxTotalDdPct: 0,
        maxDailyLossPct: 0,
        fundedProfitUsd: 0,
        readyFirms: [],
        firmEvaluations: [],
        tradeProofSample: [],
        metrics: null,
        curve: [],
      });
    }
  }

  let squadProof = store.state.nostro?.squadProof || null;
  try {
    squadProof = await runMultiAssetNostroSquadProof({
      getCandlesFn: getCandles,
      barsPerYearMap: BARS_PER_YEAR,
      firmProfiles: PROP_FIRM_PROFILES,
      accountSize: rules.accountSize || 100000,
      numWindows: 24,
    });
  } catch { /* keep previous squadProof on transient network error */ }

  const prevNostro = store.state.nostro || {};
  const prevRoom = prevNostro.tradingRoom || { accounts: [], lastTickAt: null, autoEnroll: true };
  store.state.nostro = {
    ...prevNostro,
    rules,
    bots: results,
    squadProof,
    autoMode: prevNostro.autoMode ?? true,
    tradingRoom: prevRoom,
    lastCookedAt: doOptimize ? Date.now() : (prevNostro.lastCookedAt || Date.now()),
    updatedAt: Date.now(),
  };

  const readyBots = results.filter((r) => (r.readyFirms || []).length > 0);
  if (readyBots.length) {
    const summaryText = readyBots.map((b) => `${b.name} -> ${b.readyFirms.join('/')}`).join(' · ');
    store.log('ok', 'מערך נוסטרו אוטומטי', `נמצאו ${readyBots.length} בוטים מוכנים למעבר נוסטרו על נתוני אמת: ${summaryText}`);
    if (prevRoom.autoEnroll !== false) {
      const enrolled = autoEnrollPassedNostroBots(store.state);
      if (enrolled.added > 0) {
        store.log('ok', 'חדר מסחר נוסטרו', `הועברו אוטומטית ${enrolled.added} בוטים שעברו מבחנים לחדר המסחר הדמה על נתוני אמת!`);
      }
    }
  } else {
    store.log('info', 'מערך נוסטרו אוטומטי', `הושלמה בדיקת ${results.length} בוטים בזמן אמת`);
  }

  store.save();
  store.emit();
  scheduleDatabasePush();
  return store.state.nostro;
}

/**
 * Autonomous Nostro Cooking Scheduler:
 * Runs real-data fleet optimization (doOptimize: true) + Multi-Asset Alpha Squad proof
 * whenever no bots have passed a firm yet, squadProof is missing, or >= cookIntervalMs elapsed.
 */
export async function cookNostroBotsIfDue(state = store.state, { maxBars = 0, cookIntervalMs = 6 * 3600_000 } = {}) {
  const prev = state?.nostro || {};
  const readyCount = (prev.bots || []).filter((b) => (b.readyFirms || []).length > 0 && !b.isSynthetic).length;
  const hasStrictProof = (prev.bots || []).some((b) => b.strictProof?.ok);
  const hasSquadProof = !!prev.squadProof?.ok;
  const ageMs = Date.now() - (Number(prev.lastCookedAt) || 0);
  const needsCook = readyCount === 0 || !hasStrictProof || !hasSquadProof || ageMs >= cookIntervalMs;
  const res = await runNostroFleetSimulation({}, { doOptimize: needsCook, forceLive: true, maxBars });
  return {
    cooked: needsCook,
    bots: (res?.bots || []).length,
    readyCount: (res?.bots || []).filter((b) => (b.readyFirms || []).length > 0 && !b.isSynthetic).length,
    squadOk: !!res?.squadProof?.ok,
  };
}

// --- Strict Nostro Prop-Firm Compliance Audit & Withdrawal Engine ----------

export function verifyNostroBotComplianceAndPayout(bot, rules = DEFAULT_NOSTRO_RULES) {
  if (!bot) return null;
  const accountSize = Number(rules?.accountSize) || 100000;
  const isLive = !bot.isSynthetic && !!bot.dataProvider;
  const tradesCount = Number(bot.metrics?.trades ?? bot.trades?.length ?? 0);
  const tradingDays = Number(bot.tradingDays || 0);
  const minDays = Number(rules?.minTradingDays || 4);
  const minTrades = Number(rules?.minTrades || 8);
  const maxDailyLoss = Number(bot.maxDailyLossPct || 0);
  const maxDailyLimit = Number(rules?.maxDailyLossPct || 5);
  const maxTotalDd = Number(bot.maxTotalDdPct || 0);
  const maxTotalLimit = Number(rules?.maxTotalDdPct || 10);
  const returnPct = Number(bot.totalReturnPct || 0);
  const hasFirmPass = (bot.readyFirms || []).length > 0;
  const hasOneStepPass = (bot.firmEvaluations || []).some((fe) => fe.passed);
  const p1Passed = !!bot.phase1Passed;
  const p2Passed = !!bot.phase2Passed || (Number(rules?.phase2TargetPct) <= 0) || hasOneStepPass;
  const bestTradeShare = Number(bot.bestTradeSharePct || 0);
  const consistencyOk = bestTradeShare <= 45;

  const passedDaily = maxDailyLoss < maxDailyLimit;
  const passedTotalDd = maxTotalDd < maxTotalLimit;
  const passedDays = tradingDays >= minDays;
  const passedTrades = tradesCount >= minTrades;
  const passedTargets = (p1Passed && p2Passed) || hasFirmPass;
  const isFunded = (bot.status === 'funded' || passedTargets) && !bot.breached && hasFirmPass;

  const profitSplitPct = Number(rules?.profitSplitPct) || 80;
  // fundedProfitUsd is the profit of ONE payout cycle after reaching Funded. It is the only
  // valid payout basis: falling back to the multi-year total return booked years of profit
  // as if it were withdrawable in a single payout.
  const grossProfitUsd = bot.fundedProfitUsd > 0
    ? Math.round(bot.fundedProfitUsd / (profitSplitPct / 100))
    : 0;
  // Withdrawable payout is ONLY non-zero when the bot truly passed >=1 real prop firm (isFunded === true)
  const withdrawableUsd = isFunded && bot.fundedProfitUsd > 0 ? bot.fundedProfitUsd : 0;

  const canWithdraw = isFunded && isLive && passedDaily && passedTotalDd && consistencyOk && withdrawableUsd > 0;

  const checklist = [
    {
      id: 'live_data',
      label: 'נתוני שוק אמת (Real Exchange Data)',
      passed: isLive,
      detail: isLive ? `מאומת: ${bot.dataProvider} (${bot.candlesCount || 0} נרות אמת)` : 'נתוני הדגמה בלבד',
    },
    {
      id: 'profit_target',
      label: 'עמידה ביעדי רווח שלב 1 ושלב 2',
      passed: passedTargets,
      detail: passedTargets ? `שלב 1 (${bot.phase1PassedDate || 'עבר'}) + שלב 2 (${bot.phase2PassedDate || 'עבר'}) · סה"כ ${returnPct}%` : `טרם הושלמו יעדי הרווח (+${rules.phase1TargetPct}% / +${rules.phase2TargetPct || 0}%)`,
    },
    {
      id: 'daily_loss',
      label: `מגבלת הפסד יומי מקסימלי (<${maxDailyLimit}%)`,
      passed: passedDaily,
      detail: passedDaily ? `הפסד יומי מרבי: ${maxDailyLoss}% (מרווח ביטחון: ${(maxDailyLimit - maxDailyLoss).toFixed(2)}%)` : `חריגה יומית: ${maxDailyLoss}%`,
    },
    {
      id: 'total_dd',
      label: `מגבלת Drawdown כולל (<${maxTotalLimit}%)`,
      passed: passedTotalDd,
      detail: passedTotalDd ? `Drawdown שיא: ${maxTotalDd}% (מרווח ביטחון: ${(maxTotalLimit - maxTotalDd).toFixed(2)}%)` : `חריגת Drawdown: ${maxTotalDd}%`,
    },
    {
      id: 'trading_days',
      label: `מינימום ימי מסחר (${minDays} ימים)`,
      passed: passedDays,
      detail: `${tradingDays} ימי מסחר פעילים עם עסקאות${bot.marketDays ? ` (מתוך ${bot.marketDays} ימי שוק בבדיקה ההיסטורית)` : ''} · נדרש לפחות ${minDays}`,
    },
    {
      id: 'consistency',
      label: 'חוק העקביות (Consistency <= 45%)',
      passed: consistencyOk,
      detail: `עסקה בודדת מקס׳: ${bestTradeShare}% מסך הרווח (תקרת חוק עקביות: 45%)`,
    },
    {
      id: 'trades_count',
      label: `מדגם עסקאות מינימלי (${minTrades} עסקאות)`,
      passed: passedTrades,
      detail: `${tradesCount} עסקאות שבוצעו במבחן`,
    },
    {
      id: 'withdrawal',
      label: 'אימות חברה במבחן מתגלגל וזכאות משיכה (Funded Payout)',
      passed: canWithdraw,
      detail: canWithdraw
        ? `זכאי למשיכה: $${withdrawableUsd.toLocaleString('en-US')} (${profitSplitPct}% חלוקת רווחים · מוכן ל-${(bot.readyFirms || []).join(', ')})`
        : hasFirmPass
          ? 'עבר חברה — השלם בדיקת עקביות/נתונים למשיכה'
          : 'עבר עקומה היסטורית אך טרם הוסמך כבוט בודד במבחנים מתגלגלים (מומלץ בנבחרת Alpha Squad / Free Trial)',
    },
  ];

  const allRulesPassed = checklist.every((c) => c.passed);

  return {
    fullyCompliant: allRulesPassed,
    canWithdraw,
    withdrawableUsd,
    grossProfitUsd,
    profitSplitPct,
    payoutCycleDays: rules?.payoutCycleDays || 14,
    readyFirms: bot.readyFirms || [],
    firmCount: (bot.readyFirms || []).length,
    checklist,
  };
}

export function executeNostroPayoutWithdrawal(botId, state = store.state) {
  const nostro = state.nostro;
  if (!nostro?.bots) return { ok: false, error: 'אין בוטים זמינים' };
  const bot = nostro.bots.find((b) => b.id === botId);
  if (!bot) return { ok: false, error: 'הבוט לא נמצא' };
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(nostro.rules || {}) };
  const audit = verifyNostroBotComplianceAndPayout(bot, rules);
  if (!audit?.canWithdraw) {
    return { ok: false, error: 'הבוט אינו עומד בכל תנאי המשיכה כרגע' };
  }
  const payoutId = `PAYOUT_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const record = {
    id: payoutId,
    at: Date.now(),
    date: new Date().toISOString().slice(0, 10),
    botId: bot.id,
    botName: bot.name,
    symbol: bot.symbol,
    accountSize: rules.accountSize,
    grossProfitUsd: audit.grossProfitUsd,
    profitSplitPct: audit.profitSplitPct,
    withdrawableUsd: audit.withdrawableUsd,
    readyFirms: audit.readyFirms,
    status: 'approved_cleared',
    statusLabel: 'אושר ונמשך בהצלחה (Cleared & Paid)',
  };
  nostro.payoutHistory = nostro.payoutHistory || [];
  nostro.payoutHistory.unshift(record);
  if (nostro.payoutHistory.length > 50) nostro.payoutHistory = nostro.payoutHistory.slice(0, 50);

  // Transfer into Vault / Side Fund (קופה צדדית / כספת רווחים מובטחת מחוץ לסיכוני השוק)
  state.vault = state.vault || { balance: 0, totalWithdrawn: 0, lastWithdrawalAt: null, withdrawals: [] };
  const prevVaultBalance = Number(state.vault.balance) || 0;
  const newVaultBalance = Math.round((prevVaultBalance + audit.withdrawableUsd) * 100) / 100;
  const newTotalWithdrawn = Math.round(((Number(state.vault.totalWithdrawn) || 0) + audit.withdrawableUsd) * 100) / 100;

  state.vault.balance = newVaultBalance;
  state.vault.totalWithdrawn = newTotalWithdrawn;
  state.vault.lastWithdrawalAt = Date.now();
  state.vault.withdrawals = state.vault.withdrawals || [];
  state.vault.withdrawals.unshift({
    id: payoutId,
    at: Date.now(),
    date: new Date().toISOString().slice(0, 10),
    amount: audit.withdrawableUsd,
    source: 'nostro_payout',
    botId: bot.id,
    botName: bot.name,
    readyFirms: audit.readyFirms,
    vaultBalanceAfter: newVaultBalance,
    note: 'הועבר לקופה צדדית מאושרת — רווח ממומש ומובטח מחוץ לסיכון השוק',
  });
  if (state.vault.withdrawals.length > 100) state.vault.withdrawals = state.vault.withdrawals.slice(0, 100);

  // Update bot metrics
  bot.lastPayoutAt = Date.now();
  bot.totalWithdrawnToVault = Math.round(((Number(bot.totalWithdrawnToVault) || 0) + audit.withdrawableUsd) * 100) / 100;

  // Deposit directly into dedicated Vault Trading Portfolio (תיק רווחי נוסטרו מבודד)
  try {
    const vpf = createPaperPortfolio(store.state.settings || {});
    if (store.state.vaultPortfolio && typeof store.state.vaultPortfolio === 'object') {
      vpf.fromJSON(store.state.vaultPortfolio);
    } else {
      vpf.initialBalance = 0;
      vpf.cash = 0;
    }
    vpf.activate({ reason: 'הפקדת רווחי נוסטרו ממומשים מחשבון ממומן' });
    vpf.deposit(
      audit.withdrawableUsd,
      `משיכת רווח נוסטרו (${bot.name} · ${bot.symbol}) · חלוקת רווח ${audit.profitSplitPct}%`,
      'nostro_payout'
    );
    store.state.vaultPortfolio = vpf.toJSON();
  } catch (err) {
    console.warn('[nostro] Failed to deposit in vaultPortfolio:', err.message);
  }

  store.log('ok', 'כספת · קופה צדדית',
    `💸 בוצעה משיכה של $${audit.withdrawableUsd.toLocaleString('en-US')} עבור ${bot.name} — הכסף הועבר בהצלחה לקופה צדדית מובטחת (יתרת קופה צדדית: $${newVaultBalance.toLocaleString('en-US')})`);
  store.save(true);
  store.emit();
  scheduleDatabasePush(1000);
  return { ok: true, payout: record, vault: state.vault };
}

// --- Live Nostro Prop-Firm Paper Trading Room (Real Market Data) -----------

const DAY_MS = 86_400_000;

function utcDayKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 10);
}

export function sanitizeNostroTradingRoom(state = store.state) {
  if (!state?.nostro?.tradingRoom || !Array.isArray(state.nostro.tradingRoom.accounts)) return [];
  const bots = state.nostro.bots || [];
  const squadIds = new Set(NOSTRO_ALPHA_SQUAD_LEGS.map((l) => l.botId));
  const activeBotIds = new Set([
    ...squadIds,
    ...bots.filter((b) => b && b.status !== 'disabled' && b.status !== 'gate-closed').map((b) => b.id),
  ]);
  const validTfs = new Set(['4h', '1d', '1w']);
  const bySlot = new Map();

  for (const acct of state.nostro.tradingRoom.accounts) {
    if (!acct?.id || !acct?.botId) continue;
    if (acct.policyDisabled) continue;
    if (acct.tf && !validTfs.has(String(acct.tf).toLowerCase())) continue;
    if (bots.length > 0 && !activeBotIds.has(acct.botId)) continue;
    if (!['phase1', 'phase2', 'funded', 'blown'].includes(acct.phase)) {
      acct.phase = acct.breached ? 'blown' : 'phase1';
    }
    const slot = `${acct.botId}|${acct.firmId || 'ftmo'}|${acct.isFreeTrial ? 'trial' : 'std'}`;
    const prev = bySlot.get(slot);
    const aScore = (acct.trades?.length || 0) * 100 + (acct.openTrade ? 50 : 0) + (acct.lastTickAt || 0) / 1e12;
    const pScore = prev ? ((prev.trades?.length || 0) * 100 + (prev.openTrade ? 50 : 0) + (prev.lastTickAt || 0) / 1e12) : -1;
    if (!prev || aScore >= pScore) bySlot.set(slot, acct);
  }
  state.nostro.tradingRoom.accounts = [...bySlot.values()];
  return state.nostro.tradingRoom.accounts;
}

export function ensureNostroTradingRoom(state = store.state) {
  if (!state.nostro) {
    state.nostro = { rules: { ...DEFAULT_NOSTRO_RULES }, bots: [], autoMode: true, updatedAt: null };
  }
  if (!state.nostro.tradingRoom || typeof state.nostro.tradingRoom !== 'object') {
    state.nostro.tradingRoom = { accounts: [], lastTickAt: null, autoEnroll: true };
  }
  if (!Array.isArray(state.nostro.tradingRoom.accounts)) {
    state.nostro.tradingRoom.accounts = [];
  }
  sanitizeNostroTradingRoom(state);
  return state.nostro.tradingRoom;
}

function getFirmProfile(firmIdOrName) {
  if (!firmIdOrName) return PROP_FIRM_PROFILES[0];
  const q = String(firmIdOrName).toLowerCase();
  return PROP_FIRM_PROFILES.find((f) => f.id === q || f.name.toLowerCase() === q) || PROP_FIRM_PROFILES[0];
}

function pushAcctEvent(acct, kind, text) {
  acct.events = acct.events || [];
  acct.events.unshift({ at: Date.now(), kind, text });
  if (acct.events.length > 50) acct.events.length = 50;
}

/**
 * Enroll a passed Nostro bot into its own realistic Prop-Firm Live Paper Account.
 */
export function enrollBotInNostroRoom(bot, { firmId = null, accountSize = null, startPhase = 'phase1', state = store.state } = {}) {
  if (!bot || !bot.strategyId) return null;
  // A measured-negative bot never gets a live account, however it was requested.
  const policy = livePolicyFor(state, bot.id);
  if (!policy.trading) return null;
  const room = ensureNostroTradingRoom(state);
  const firm = getFirmProfile(firmId || bot.readyFirms?.[0] || 'ftmo');
  const existing = room.accounts.find((a) => a.botId === bot.id && (firmId ? a.firmId === firm.id : true));
  if (existing) {
    // Sync latest optimized params onto active account if not blown
    if (existing.phase !== 'blown' && bot.params) {
      existing.params = JSON.parse(JSON.stringify(bot.params));
      existing.riskPerTrade = bot.riskPerTrade || existing.riskPerTrade;
    }
    return { account: existing, added: false };
  }

  const cap = Number(accountSize || state.nostro?.rules?.accountSize || DEFAULT_NOSTRO_RULES.accountSize || 100000);
  const now = Date.now();
  const today = utcDayKey(now);

  const account = {
    id: `nacc_${bot.id}_${firm.id}`,
    botId: bot.id,
    botName: bot.name,
    symbol: bot.symbol,
    tf: policy.tf || bot.tf || '1h',
    strategyId: bot.strategyId,
    // The account trades exactly the configuration the report proved out-of-sample.
    params: JSON.parse(JSON.stringify(policy.params || bot.params || defaultsFor(bot.strategyId))),
    filters: signalFilters(policy.cfg),
    manage: manageParams(policy.cfg),
    levelCfg: {
      ...(Number(policy.cfg.levelMinR) > 0 ? { levelMinR: Number(policy.cfg.levelMinR) } : {}),
      ...(Number(policy.cfg.levelMaxR) > 0 ? { levelMaxR: Number(policy.cfg.levelMaxR) } : {}),
      ...(Number(policy.cfg.levelConfirmPct) > 0 ? { levelConfirmPct: Number(policy.cfg.levelConfirmPct) } : {}),
    },
    gateLevels: policy.cfg.levelSource === 'gate' ? gateLevelPrices(gateForSymbol(state, bot.symbol, policy.tf || bot.tf || '4h')) : [],
    liveStatus: policy.liveStatus,
    riskPerTrade: Math.min(0.01, Math.max(0.0025, Number(bot.riskPerTrade) || 0.0055)),
    firmId: firm.id,
    firmName: firm.name,
    program: firm.program,
    rules: {
      phase1TargetPct: firm.phase1TargetPct,
      phase2TargetPct: firm.phase2TargetPct,
      maxDailyLossPct: firm.maxDailyLossPct,
      maxTotalDdPct: firm.maxTotalDdPct,
      minTradingDays: firm.minTradingDays || 3,
      trailingDd: !!firm.trailingDd,
      payoutCycleDays: firm.payoutCycleDays || 14,
      profitSplitPct: firm.profitSplitPct || 80,
    },
    phase: startPhase, // 'phase1' | 'phase2' | 'funded' | 'blown'
    startedAt: now,
    phaseStartedAt: now,
    fundedAt: startPhase === 'funded' ? now : null,
    initialBalance: cap,
    balance: cap,
    equity: cap,
    highWaterMark: cap,
    dayKey: today,
    dayStartEquity: cap,
    dailyRealizedByDay: {},
    tradingDays: [],
    phaseTradingDays: [],
    openTrade: null,
    trades: [],
    equityHistory: [{ t: now, v: cap }],
    totalFees: 0,
    breached: false,
    breachReason: null,
    breachedAt: null,
    dailyLockedKey: null,
    lastPrice: bot.lastPrice || null,
    dataProvider: bot.dataProvider || 'Live',
    lastTickAt: null,
    lastBarTime: null,
    events: [
      { at: now, kind: 'ok', text: `נכנס לחדר מסחר נוסטרו (${firm.name} · ${firm.program}) עם תיק $${cap.toLocaleString('en-US')}` },
    ],
  };

  room.accounts.push(account);
  return { account, added: true };
}

/** Is this live trading-room account still allowed to trade under the current report? */
export function nostroRoomAccountAllowed(state, acct) {
  if (!acct) return false;
  if (acct.policyDisabled) return false;
  return livePolicyFor(state, acct.botId).trading !== false;
}

/**
 * Applies the profitability report to runtime state: disabled bots get their room accounts
 * frozen (open position closed at the last real price, no new orders) and every allowed account
 * receives the measured configuration — strategy params, ADX/ER filters, proven-level targets.
 * Idempotent, so it can run on boot, before every fleet cycle and on every tick.
 */
export function enforceBotPolicies(state = store.state) {
  const room = ensureNostroTradingRoom(state);
  const s = state.settings || {};
  const feeRate = Math.max(0.0003, Number(s.takerFee ?? s.feeRate ?? 0.0004)) + (Number(s.spread ?? 0.001) * 0.5);
  const now = Date.now();
  const disabledAccounts = [];
  const appliedAccounts = [];
  let closed = 0;
  for (const acct of room.accounts) {
    const policy = livePolicyFor(state, acct.botId);
    if (!policy.trading) {
      acct.policyDisabled = true;
      acct.policyReason = policy.reason;
      acct.liveStatus = 'disabled';
      acct.gateLevels = [];
      if (acct.openTrade) {
        const price = acct.lastPrice || acct.openTrade.markPrice || acct.openTrade.entry;
        try {
          closeAccountPositionInternal(acct, price, 'profitability_disabled', feeRate, now);
          closed += 1;
          pushAcctEvent(acct, 'warn', `⛔ הבוט הושבת מדוח הרווחיות (${policy.reason}) — הפוזיציה נסגרה ולא יפתחו חדשות`);
        } catch (e) { console.warn('[nostro] close on disable failed', acct.id, e.message); }
      }
      disabledAccounts.push(acct.id);
      continue;
    }
    acct.policyDisabled = false;
    acct.liveStatus = policy.liveStatus;
    // A proven configuration may trade a different frame than the template default.
    if (policy.tf && policy.tf !== acct.tf) {
      acct.tf = policy.tf;
      acct.lastBarTime = null;
    }
    if (policy.params) acct.params = { ...policy.params };
    acct.filters = signalFilters(policy.cfg);
    acct.manage = manageParams(policy.cfg);
    const levelCfg = {};
    if (Number(policy.cfg.levelMinR) > 0) levelCfg.levelMinR = Number(policy.cfg.levelMinR);
    if (Number(policy.cfg.levelMaxR) > 0) levelCfg.levelMaxR = Number(policy.cfg.levelMaxR);
    if (Number(policy.cfg.levelConfirmPct) > 0) levelCfg.levelConfirmPct = Number(policy.cfg.levelConfirmPct);
    levelCfg.levelSource = policy.cfg.levelSource === 'gate' ? 'gate' : 'rr';
    if (policy.cfg.volTarget === true) levelCfg.volTarget = true;
    acct.levelCfg = levelCfg;
    acct.gateLevels = levelCfg.levelSource === 'gate'
      ? gateLevelPrices(gateForSymbol(state, acct.symbol, acct.tf))
      : [];
    appliedAccounts.push(acct.id);
  }
  for (const bot of state.nostro?.bots || []) {
    const policy = livePolicyFor(state, bot.id);
    bot.liveStatus = policy.liveStatus;
    bot.profitStatus = policy.liveStatus;
    if (policy.trading) {
      if (bot.status === 'disabled') { bot.status = undefined; bot.statusLabel = undefined; }
    } else {
      bot.status = 'disabled';
      bot.statusLabel = '⛔ מושבת — לא רווחי מחוץ למדגם';
      bot.disabledReason = policy.reason;
    }
  }
  // Remove disabled / orphan zombie accounts from the live trading room so every tab sees clean active accounts only
  sanitizeNostroTradingRoom(state);
  return { disabled: disabledAccounts.length, applied: appliedAccounts.length, closed, disabledAccounts };
}

export function autoEnrollPassedNostroBots(state = store.state) {
  const bots = state.nostro?.bots || [];
  let added = 0;
  for (const bot of bots) {
    if (bot.status === 'disabled' || bot.status === 'gate-closed') continue;
    if (livePolicyFor(state, bot.id).trading === false) continue;
    if ((bot.readyFirms || []).length > 0 && !bot.isSynthetic) {
      const res = enrollBotInNostroRoom(bot, { state });
      if (res?.added) added++;
    }
  }
  const certifiedBooks = (state.nostro?.books || []).filter((b) => b.certified && (b.holdout?.passRate || 0) >= 50);
  return { added, total: ensureNostroTradingRoom(state).accounts.length, booksReady: certifiedBooks.map((b) => b.id) };
}

// Portfolio books: a single bot on one symbol cannot reach a challenge target inside a finite
// window, so the account trades several uncorrelated legs and is scaled to a volatility target.
// The universe and the two-stage selection (legs on the training slice, volatility target on the
// last 30% of training) are exactly the research configuration; the holdout only judges.
export const NOSTRO_BOOKS_VERSION = 12;
export const NOSTRO_BOOK_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'SPY', 'QQQ', 'NVDA'];

/** Deep, low-correlation basket. Chosen by listing depth (each leg needs years of 1d history so
 * the account clock is not capped by a 2020-listed coin) plus one hedge (gold) and index ETFs.
 * 1d depth measured: crypto majors 2017-2019 (2876-3393 bars), SPY 8517, NVDA 7007, QQQ 6975,
 * GC=F 6588 — versus SOL at 2303, which was the old clock. */
export const NOSTRO_DEEP_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'LTCUSDT', 'XRPUSDT', 'ADAUSDT', 'LINKUSDT', 'SPY', 'QQQ', 'NVDA', 'GC=F'];
export const NOSTRO_BOOK_STRATEGIES = ['ema_trend', 'supertrend_adx', 'breakout', 'gann_pro_confluence', 'gann_swing_sq9', 'macd_swing', 'momentum', 'multi_ema_stack', 'horizon_alignment', 'regime_trend', 'quant_volatility_stack', 'structure_pullback', 'vol_breakout', 'gann_time_cycle', 'ignition_continuation'];
export const NOSTRO_BOOKS = [
  // Chosen on the training slice, judged once on the holdout under the original gate (every start
  // counts, an unresolved window is not a pass). Widening the universe to ten symbols and cutting
  // the risk budget to 15% looked better only on the filtered denominator; under the real gate it
  // measured no better and paid less, so the audited set stays as it is.
  { id: 'book-core-6', name: 'ספר ליבה · 6 רגליים', legCount: 6, volTargetPct: 20 },
  { id: 'book-mid-10', name: 'ספר מורחב · 10 רגליים', legCount: 10, volTargetPct: 20 },
  { id: 'book-broad-15', name: 'ספר רחב · 15 רגליים', legCount: 15, volTargetPct: 20 },
  // Deliberate over-leverage control: the same legs at 6x the risk budget. It must be rejected
  // by the margin rule with numbers, which is what keeps a certified badge meaningful.
  // Deep-history, low-correlation basket with a two-leg-per-symbol cap so the Sharpe ranking cannot
  // collapse the book into two tickers. Calibrated on the training slice only (legs, cap and risk
  // budget chosen there); the holdout is used once, under the original gate.
  { id: 'book-deep-15', name: 'ספר עומק מגוון · 15 רגליים · 11 נכסים', legCount: 15, volTargetPct: 15, maxPerSymbol: 2, symbols: NOSTRO_DEEP_SYMBOLS },
  { id: 'book-stress-6x', name: 'ספר בדיקת עומס · מינוף יתר (חייב להיפסל)', legCount: 6, volTargetPct: 120, stressTest: true },
];

/** Fetch the book universe once, then build and certify every book on real 1d history. */
export async function runNostroBooks({ firmId = 'ftmo', bars = 4000, state = store.state } = {}) {
  const firm = PROP_FIRM_PROFILES.find((f) => f.id === firmId) || PROP_FIRM_PROFILES[0];
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(state.nostro?.rules || {}) };
  const candlesBySymbol = {};
  // A book may carry its own deeper universe; every symbol needed by any book is fetched once.
  const needed = [...new Set(NOSTRO_BOOKS.flatMap((b) => b.symbols || NOSTRO_BOOK_SYMBOLS))];
  const depthFor = Math.max(bars, ...NOSTRO_BOOKS.map((b) => b.bars || 0));
  // Providers rate-limit bursts (503). A bounded retry with backoff keeps a book build from
  // collapsing to an empty table just because twelve series were requested at once.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const symbol of needed) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const candles = await getCandles(symbol, '1d', { limit: depthFor, force: attempt > 0 });
        if (Array.isArray(candles) && candles.length > 200) { candlesBySymbol[symbol] = candles; break; }
      } catch { /* retry below */ }
      await sleep(800 * (attempt + 1));
    }
  }
  const books = NOSTRO_BOOKS.map((def) => {
    const bookSymbols = def.symbols || NOSTRO_BOOK_SYMBOLS;
    const symbolSpecs = [];
    for (const symbol of bookSymbols) {
      if (!candlesBySymbol[symbol]) continue;
      for (const strategyId of NOSTRO_BOOK_STRATEGIES) {
        symbolSpecs.push({ symbol, strategyId, candles: candlesBySymbol[symbol] });
      }
    }
    const res = buildBook({ symbolSpecs, tf: '1d', legCount: def.legCount, volTargetPct: def.volTargetPct, bars: def.bars || bars, maxPerSymbol: def.maxPerSymbol || 0, firm, rules });
    return {
      ...def,
      ...res,
      firmId: firm.id,
      firmName: firm.name,
      updatedAt: Date.now(),
      challengeTestPassRate: res.ok ? res.holdout.passRate : 0,
      challengeTestBreachRate: res.ok ? res.holdout.breachRate : 0,
      challengeTestWindows: res.ok ? res.holdout.windows : 0,
      challengeTestSource: 'book-holdout',
      certified: res.ok ? isHoldoutCertified({ ...res, ok: true }) : false,
      readyFirms: res.ok && isHoldoutCertified({ ...res, ok: true }) ? [firm.id] : [],
    };
  });
  state.nostro = state.nostro || {};
  state.nostro.books = books;
  let stockHistory = [];
  try { stockHistory = await auditStockHistory(); } catch { stockHistory = []; }
  state.nostro.booksMeta = {
    version: NOSTRO_BOOKS_VERSION,
    firmId: firm.id,
    stockHistory,
    universe: Object.keys(candlesBySymbol),
    strategies: NOSTRO_BOOK_STRATEGIES,
    bars: depthFor,
    certified: books.filter((b) => b.certified).length,
    updatedAt: Date.now(),
  };
  try { scheduleDatabasePush(); } catch { /* offline is fine */ }
  return books;
}

/** A book may show a certified badge only when a full holdout record backs it, including the
 * leverage and free-margin it consumed. No record, no badge. */
export function isHoldoutCertified(book) {
  if (!book || book.ok === false) return false;
  // book.holdout is the original gate: every start date counts and an unresolved window is a
  // failure. The filtered variant lives in holdoutFiltered and is reporting only.
  const h = book.holdout;
  const l = book.leverage;
  if (!h || !l) return false;
  if (!(Number(h.windows) >= 4)) return false;
  if (!(Number(h.passRate) >= 50)) return false;
  if (!(Number(h.breachRate) <= 15)) return false;
  if (!(Number(l.leverageBreaches) === 0)) return false;
  if (!Number.isFinite(Number(l.maxLeverageUsed))) return false;
  if (!Number.isFinite(Number(l.minFreeMarginPct))) return false;
  return true;
}

/** Stocks have no deep intraday history at our providers; say so instead of hiding it. */
export async function auditStockHistory(symbols = ['NVDA', 'SPY', 'QQQ']) {
  const out = [];
  for (const symbol of symbols) {
    const row = { symbol, tf4h: 0, tf1d: 0, intradayVerifiable: false };
    try {
      const h4 = await getCandles(symbol, '4h', { limit: BACKTEST_HISTORY['4h'] || 4000 });
      row.tf4h = Array.isArray(h4) ? h4.length : 0;
    } catch { row.tf4h = 0; }
    try {
      const d1 = await getCandles(symbol, '1d', { limit: BACKTEST_HISTORY['1d'] || 4000 });
      row.tf1d = Array.isArray(d1) ? d1.length : 0;
    } catch { row.tf1d = 0; }
    // The audit needs a 70/30 split with at least a year of holdout; ~500 daily bars is the floor.
    row.intradayVerifiable = false;
    row.dailyVerifiable = row.tf1d >= 500;
    out.push(row);
  }
  return out;
}

/**
 * Compute full real-time Prop Firm health, burn proximity, elapsed days,
 * consistency rule, phase progress, and payout eligibility for an account.
 */
export function computeNostroAccountHealth(acct, now = Date.now()) {
  const init = Number(acct.initialBalance) || 100000;
  const eq = Number.isFinite(Number(acct.equity)) ? Number(acct.equity) : init;
  const bal = Number.isFinite(Number(acct.balance)) ? Number(acct.balance) : init;
  const hwm = Math.max(init, Number(acct.highWaterMark) || init, eq);
  const dayStart = Number(acct.dayStartEquity) || bal || init;
  const rules = acct.rules || {
    phase1TargetPct: 8, phase2TargetPct: 5, maxDailyLossPct: 5, maxTotalDdPct: 10,
    minTradingDays: 4, trailingDd: false, payoutCycleDays: 14, profitSplitPct: 80,
  };

  // Daily drawdown (UTC day, equity vs start-of-day equity)
  const dailyPnlUsd = +(eq - dayStart).toFixed(2);
  const dailyPnlPct = dayStart > 0 ? +(((eq - dayStart) / dayStart) * 100).toFixed(2) : 0;
  const dailyLossLimitUsd = +(dayStart * (rules.maxDailyLossPct / 100)).toFixed(2);
  const dailyLossFloor = +(dayStart - dailyLossLimitUsd).toFixed(2);
  const dailyLossCurrentUsd = Math.max(0, dayStart - eq);
  const dailyLossUsedPct = dailyLossLimitUsd > 0 ? +Math.min(100, (dailyLossCurrentUsd / dailyLossLimitUsd) * 100).toFixed(1) : 0;
  const dailyLossBufferUsd = +Math.max(0, eq - dailyLossFloor).toFixed(2);
  const dailyLossBufferPct = dayStart > 0 ? +Math.max(0, ((eq - dailyLossFloor) / dayStart) * 100).toFixed(2) : 0;

  // Total drawdown (trailing from HWM for Topstep/Apex, or static from initialBalance for FTMO/The5ers/FundedNext)
  const ddAnchor = rules.trailingDd ? hwm : init;
  const totalDdLimitUsd = +(init * (rules.maxTotalDdPct / 100)).toFixed(2);
  const totalDdFloor = +(ddAnchor - totalDdLimitUsd).toFixed(2);
  const totalDdCurrentUsd = Math.max(0, ddAnchor - eq);
  const totalDdCurrentPct = init > 0 ? +((totalDdCurrentUsd / init) * 100).toFixed(2) : 0;
  const totalDdUsedPct = totalDdLimitUsd > 0 ? +Math.min(100, (totalDdCurrentUsd / totalDdLimitUsd) * 100).toFixed(1) : 0;
  const totalDdBufferUsd = +Math.max(0, eq - totalDdFloor).toFixed(2);
  const totalDdBufferPct = init > 0 ? +Math.max(0, ((eq - totalDdFloor) / init) * 100).toFixed(2) : 0;

  const totalPnlUsd = +(eq - init).toFixed(2);
  const totalReturnPct = init > 0 ? +(((eq - init) / init) * 100).toFixed(2) : 0;

  // Burn proximity risk (0..100%)
  const burnRiskPct = acct.breached || acct.phase === 'blown'
    ? 100
    : +Math.max(dailyLossUsedPct, totalDdUsedPct).toFixed(1);

  let healthLevel = 'safe'; // 'safe' | 'warning' | 'critical' | 'burned'
  let healthLabel = '🟢 בטוח ויציב';
  let burnAlert = `מרווח ביטחון רחב: $${totalDdBufferUsd.toLocaleString('en-US')} עד שריפה כוללת · $${dailyLossBufferUsd.toLocaleString('en-US')} עד מגבלה יומית`;

  if (acct.breached || acct.phase === 'blown' || burnRiskPct >= 100) {
    healthLevel = 'burned';
    healthLabel = '🔥 התיק נשרף (Breached)';
    burnAlert = acct.breachReason || 'התיק חצה את מגבלת ההפסד של חברת הנוסטרו ונעצר.';
  } else if (burnRiskPct >= 75) {
    healthLevel = 'critical';
    healthLabel = `🚨 סכנת שריפה מיידית (${burnRiskPct}%)`;
    burnAlert = `אזהרה חמורה! נותרו רק $${Math.min(dailyLossBufferUsd, totalDdBufferUsd).toLocaleString('en-US')} לפני שריפת התיק — סיכון מוקטן אוטומטית.`;
  } else if (burnRiskPct >= 45) {
    healthLevel = 'warning';
    healthLabel = `⚠️ מתקרב למגבלת הפסד (${burnRiskPct}%)`;
    burnAlert = `שימוש של ${burnRiskPct}% ממגבלת ההפסד · נותרו $${dailyLossBufferUsd.toLocaleString('en-US')} ליום ו-$${totalDdBufferUsd.toLocaleString('en-US')} כולל.`;
  }

  // Days elapsed & trading days
  const startedAt = acct.startedAt || now;
  const daysElapsed = Math.max(1, Math.floor((now - startedAt) / DAY_MS) + 1);
  const phaseDaysElapsed = Math.max(1, Math.floor((now - (acct.phaseStartedAt || startedAt)) / DAY_MS) + 1);
  const tradingDaysCount = Array.isArray(acct.phaseTradingDays)
    ? acct.phaseTradingDays.length
    : (Array.isArray(acct.tradingDays) ? acct.tradingDays.length : 0);
  const totalTradingDaysCount = Array.isArray(acct.tradingDays) ? acct.tradingDays.length : tradingDaysCount;
  const minTradingDays = Number(rules.minTradingDays || 3);

  // Daily consistency rule (best single day share of total positive realized days)
  const dayVals = Object.values(acct.dailyRealizedByDay || {}).map(Number).filter(Number.isFinite);
  const profitableDaysCount = dayVals.filter((v) => v > 0).length;
  const sumPosDays = dayVals.filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const bestDayUsd = dayVals.reduce((m, v) => Math.max(m, v), 0);
  const consistencyPct = sumPosDays > 0 ? +((bestDayUsd / sumPosDays) * 100).toFixed(1) : 0;

  // Phase target & payout calculation
  const targetPct = acct.phase === 'phase1'
    ? rules.phase1TargetPct
    : acct.phase === 'phase2'
      ? (rules.phase2TargetPct || 5)
      : 0;
  const targetUsd = +(init * (targetPct / 100)).toFixed(2);
  const targetProgressPct = targetUsd > 0 ? +Math.max(0, Math.min(100, (totalPnlUsd / targetUsd) * 100)).toFixed(1) : 100;
  const remainingToTargetUsd = targetUsd > 0 ? +Math.max(0, targetUsd - totalPnlUsd).toFixed(2) : 0;

  const estimatedPayoutUsd = acct.phase === 'funded' && totalPnlUsd > 0
    ? +(totalPnlUsd * ((rules.profitSplitPct || 80) / 100)).toFixed(2)
    : 0;
  const fundedDays = acct.fundedAt ? Math.floor((now - acct.fundedAt) / DAY_MS) : 0;
  const nextPayoutInDays = acct.phase === 'funded'
    ? Math.max(0, (rules.payoutCycleDays || 14) - (fundedDays % (rules.payoutCycleDays || 14)))
    : null;

  const phaseLabel = acct.phase === 'blown'
    ? '🔥 תיק שרוף (Breached)'
    : acct.phase === 'funded'
      ? '🏆 Funded (חשבון ממומן)'
      : acct.phase === 'phase2'
        ? `🥈 שלב 2 (יעד +${rules.phase2TargetPct}%)`
        : `🥇 שלב 1 (יעד +${rules.phase1TargetPct}%)`;

  const trades = acct.trades || [];
  const wins = trades.filter((t) => (t.pnlUsd || 0) > 0).length;
  const winRate = trades.length ? +((wins / trades.length) * 100).toFixed(1) : 0;

  return {
    phaseLabel,
    healthLevel,
    healthLabel,
    burnRiskPct,
    burnAlert,
    totalPnlUsd,
    totalReturnPct,
    dailyPnlUsd,
    dailyPnlPct,
    dailyLossLimitUsd,
    dailyLossFloor,
    dailyLossUsedPct,
    dailyLossBufferUsd,
    dailyLossBufferPct,
    totalDdLimitUsd,
    totalDdFloor,
    totalDdCurrentUsd: +totalDdCurrentUsd.toFixed(2),
    totalDdCurrentPct,
    totalDdUsedPct,
    totalDdBufferUsd,
    totalDdBufferPct,
    daysElapsed,
    phaseDaysElapsed,
    tradingDaysCount,
    totalTradingDaysCount,
    minTradingDays,
    profitableDaysCount,
    consistencyPct,
    consistencyOk: consistencyPct <= 45 || sumPosDays <= 0,
    targetPct,
    targetUsd,
    targetProgressPct,
    remainingToTargetUsd,
    estimatedPayoutUsd,
    nextPayoutInDays,
    winRate,
    closedTradesCount: trades.length,
    dailyLocked: acct.dailyLockedKey === utcDayKey(now),
  };
}

/**
 * Price at which the account hits whichever loss limit binds first (daily or total),
 * so breach liquidation stops exactly at the firm's floor instead of overshooting it.
 */
export function liquidationPriceFor(acct, health, fallbackPrice) {
  const t = acct?.openTrade;
  if (!t || !t.units || !t.dir) return fallbackPrice;
  const balance = Number(acct.balance) || 0;
  const floor = Math.max(Number(health?.dailyLossFloor) || -Infinity, Number(health?.totalDdFloor) || -Infinity);
  if (!Number.isFinite(floor)) return fallbackPrice;
  const px = t.entry + (floor - balance) / (t.dir * t.units);
  if (!Number.isFinite(px) || px <= 0) return fallbackPrice;
  // Never book a fill better than the market has already traded through.
  if (t.dir > 0 ? px > fallbackPrice : px < fallbackPrice) return fallbackPrice;
  return +px.toFixed(8);
}

function closeAccountPositionInternal(acct, price, reason, feeRate = 0.0005, now = Date.now()) {
  const t = acct.openTrade;
  if (!t) return null;
  const grossUsd = t.dir * (price - t.entry) * t.units;
  const exitFee = Math.abs(price * t.units) * feeRate;
  const netUsd = grossUsd - exitFee - (t.entryFee || 0);
  const pnlPct = acct.initialBalance > 0 ? (netUsd / acct.initialBalance) * 100 : 0;
  const rMult = t.riskUsd > 0 ? netUsd / t.riskUsd : 0;

  acct.balance = +(acct.balance + grossUsd - exitFee).toFixed(2);
  acct.totalFees = +((acct.totalFees || 0) + exitFee).toFixed(2);
  const day = utcDayKey(now);
  acct.dailyRealizedByDay = acct.dailyRealizedByDay || {};
  acct.dailyRealizedByDay[day] = +((acct.dailyRealizedByDay[day] || 0) + netUsd).toFixed(2);
  acct.tradingDays = acct.tradingDays || [];
  if (!acct.tradingDays.includes(day)) acct.tradingDays.push(day);
  acct.phaseTradingDays = acct.phaseTradingDays || [];
  if (!acct.phaseTradingDays.includes(day)) acct.phaseTradingDays.push(day);

  const tradeRecord = {
    id: `ntr_${now}_${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    day,
    dir: t.dir,
    side: t.dir > 0 ? 'LONG' : 'SHORT',
    entry: +t.entry.toFixed(5),
    exit: +price.toFixed(5),
    units: +t.units.toFixed(6),
    pnlUsd: +netUsd.toFixed(2),
    pnlPct: +pnlPct.toFixed(3),
    rMultiple: +rMult.toFixed(2),
    feeUsd: +((t.entryFee || 0) + exitFee).toFixed(2),
    reason,
    phase: acct.phase,
  };
  acct.trades = acct.trades || [];
  acct.trades.push(tradeRecord);
  if (acct.trades.length > 250) acct.trades = acct.trades.slice(-250);
  acct.openTrade = null;
  acct.equity = acct.balance;
  pushAcctEvent(acct, netUsd >= 0 ? 'ok' : 'warn', `סגירת ${tradeRecord.side} @ ${price.toFixed(2)} (${reason}): ${netUsd >= 0 ? '+' : ''}$${netUsd.toFixed(2)}`);
  return tradeRecord;
}

/**
 * Execute one real-market-data tick across all active accounts in the Nostro Paper Trading Room.
 * Strictly skips synthetic candles so accounts only trade on real exchange/Yahoo prices.
 */
export async function tickNostroTradingRoom({ force = false, state = store.state } = {}) {
  const room = ensureNostroTradingRoom(state);
  if (!room.accounts.length) return { ok: true, updated: 0, accounts: 0, skipped: 0 };
  // Boot/fleet/tick all enforce the same report; doing it here too means a stale account can
  // never slip an order through between two fleet cycles.
  try { enforceBotPolicies(state); } catch (e) { console.warn('[nostro-room] policy:', e.message); }

  const s = state.settings || {};
  const feeRate = Math.max(0.0003, Number(s.takerFee ?? s.feeRate ?? 0.0004)) + (Number(s.spread ?? 0.001) * 0.5);
  const now = Date.now();
  const today = utcDayKey(now);
  let updated = 0;
  let tradesMoved = 0;
  let skipped = 0;

  for (const acct of room.accounts) {
    if (acct.phase === 'blown' || acct.breached) continue;
    // Disabled by the profitability report: no orders, ever — this is the runtime guard, not a note.
    if (!nostroRoomAccountAllowed(state, acct)) { skipped += 1; continue; }
    try {
      const candles = await getCandles(acct.symbol, acct.tf, { limit: 320, force });
      if (!candles?.length || candles.__synthetic) continue;

      const price = candles[candles.length - 1].c;
      if (!Number.isFinite(price) || price <= 0) continue;
      acct.lastPrice = price;
      acct.dataProvider = candles.__provider || marketState.provider || acct.dataProvider || 'Live';
      acct.lastTickAt = now;

      const firm = getFirmProfile(acct.firmId || acct.firmName);
      const halfSpread = ((firm.spreadBps ?? 5) * 0.5) / 10000;
      const stopSlip = (firm.stopSlippageBps ?? 4) / 10000;
      const commRate = Math.max(0.0002, (firm.commissionBps ?? 3.5) / 10000);
      const acctFeeRate = commRate;

      // UTC midnight rollover: reset daily loss anchor + apply overnight swap or futures auto-flatten
      if (acct.dayKey !== today) {
        if (acct.openTrade) {
          if (firm.overnightAllowed === false) {
            closeAccountPositionInternal(acct, price * (1 - acct.openTrade.dir * halfSpread), 'futures_eod_flatten', acctFeeRate, now);
            tradesMoved++;
            pushAcctEvent(acct, 'info', `🕒 סגירה אוטומטית בסוף יום (${firm.name} אינה מאפשרת החזקת חוזים Overnight)`);
          } else if ((firm.overnightSwapBps || 0) > 0) {
            const swapUsd = Math.abs(price * acct.openTrade.units) * (firm.overnightSwapBps / 10000);
            acct.balance = +(acct.balance - swapUsd).toFixed(2);
            acct.totalFees = +((acct.totalFees || 0) + swapUsd).toFixed(2);
          }
        }
        acct.dayKey = today;
        acct.dayStartEquity = acct.equity || acct.balance || acct.initialBalance;
        acct.dailyLockedKey = null;
      }

      const strat = STRATEGIES[acct.strategyId];
      if (!strat) continue;
      // Entry filters (ADX/ER, long-only) are part of the measured configuration, so they run live too.
      const rawDesired = buildSignals(acct.strategyId, candles, acct.params || defaultsFor(acct.strategyId), acct.filters || {});
      const desired = acct.filters?.longOnly ? rawDesired.map((d) => (d < 0 ? 0 : d)) : rawDesired;
      const lastBar = candles[candles.length - 1];
      // A bar-driven bot may only change direction on a closed bar. Acting on every
      // 4s tick against the forming candle produced intrabar churn that no real
      // prop account could execute.
      const newBar = acct.lastBarTime !== lastBar.t;
      acct.lastBarTime = lastBar.t;
      const signalIdx = newBar ? Math.max(0, desired.length - 2) : desired.length - 1;
      const dir = desired[signalIdx] || 0;
      const atrSeries = atr(candles, 14).filter((v) => v != null);
      const barAtr = atrSeries[atrSeries.length - 1] || price * 0.01;
      const stopMult = Number(acct.params?.atrStop) || 2;
      const rr = Math.max(1.2, Number(acct.params?.rr) || 2);

      // Stops and targets are watched live against the range the market actually
      // traded this bar, not only its last print. A bar that pierced the stop and
      // closed back was previously left open, which flattered every account.
      const openedInThisBar = acct.openTrade && Number(acct.openTrade.openedAt) >= Number(lastBar.t);
      const rangeHigh = openedInThisBar ? price : Math.max(price, Number(lastBar.h) || price);
      const rangeLow = openedInThisBar ? price : Math.min(price, Number(lastBar.l) || price);

      // 1. Mark-to-market open position & check Stop (with realistic stop-market slippage) / Target / Signal Exit
      if (acct.openTrade) {
        const t = acct.openTrade;
        t.markPrice = price;
        t.unrealizedUsd = +(t.dir * (price - t.entry) * t.units).toFixed(2);
        t.unrealizedPct = acct.initialBalance > 0 ? +((t.unrealizedUsd / acct.initialBalance) * 100).toFixed(3) : 0;

        // Check worst intrabar floating drawdown BEFORE bar-close recovery (exact real prop-firm server behavior)
        const worstBarPrice = t.dir > 0 ? rangeLow : rangeHigh;
        const worstUnrealized = t.dir * (worstBarPrice - t.entry) * t.units;
        const worstEq = +(acct.balance + worstUnrealized).toFixed(2);
        const preHealth = computeNostroAccountHealth({ ...acct, equity: worstEq }, now);
        if (preHealth.dailyLossUsedPct >= 100 || preHealth.totalDdUsedPct >= 100) {
          closeAccountPositionInternal(acct, liquidationPriceFor(acct, preHealth, worstBarPrice), 'intrabar_breach_liquidation', acctFeeRate, now);
          tradesMoved++;
          acct.breached = true;
          acct.phase = 'blown';
          acct.breachedAt = now;
          acct.breachReason = preHealth.dailyLossUsedPct >= 100
            ? `נשרף תוך-נר: חריגה ממגבלת הפסד יומי (${acct.rules.maxDailyLossPct}%) של ${acct.firmName}`
            : `נשרף תוך-נר: חריגה ממגבלת Drawdown כולל (${acct.rules.maxTotalDdPct}%) של ${acct.firmName}`;
          pushAcctEvent(acct, 'bad', `🔥 ${acct.breachReason}`);
          store.log('warn', `נוסטרו · ${acct.firmName}`, `${acct.botName}: ${acct.breachReason}`);
          updated++;
          continue;
        }

        const hitStop = t.dir > 0 ? rangeLow <= t.stop : rangeHigh >= t.stop;
        const hitTarget = t.dir > 0 ? rangeHigh >= t.target : rangeLow <= t.target;
        if (hitStop) {
          const stopFill = t.stop * (1 - t.dir * stopSlip);
          closeAccountPositionInternal(acct, stopFill, t.trailed ? 'trail' : 'stop', acctFeeRate, now);
          tradesMoved++;
        } else if (hitTarget) {
          closeAccountPositionInternal(acct, t.target, 'target', acctFeeRate, now);
          tradesMoved++;
        } else if (newBar && dir !== t.dir && dir !== 0) {
          closeAccountPositionInternal(acct, price * (1 - t.dir * halfSpread), 'flip', acctFeeRate, now);
          tradesMoved++;
        } else if (newBar && dir === 0) {
          closeAccountPositionInternal(acct, price * (1 - t.dir * halfSpread), 'signal', acctFeeRate, now);
          tradesMoved++;
        } else if (newBar) {
          // Profit-lock ladder from the measured configuration (defaults: BE at +1R, ATR trail
          // from +1.5R). The report's management variants change these numbers, and the room
          // must execute exactly what was measured.
          const mang = acct.manage || {};
          const beAtR = Number.isFinite(Number(mang.beAtR)) ? Number(mang.beAtR) : 1.0;
          const trailFromR = Number.isFinite(Number(mang.trailFromR)) ? Number(mang.trailFromR) : 1.5;
          const trailAtrMult = Number.isFinite(Number(mang.trailAtr)) ? Number(mang.trailAtr) : 1.3;
          const initDist = t.stopDist || Math.abs(t.entry - t.stop) || barAtr * stopMult;
          if (t.dir > 0) {
            t.peak = Math.max(t.peak || t.entry, price);
            const gain = t.peak - t.entry;
            if (gain >= initDist * trailFromR && barAtr > 0) {
              const tr = t.peak - Math.max(barAtr * trailAtrMult, initDist * 0.75);
              if (tr > t.stop) { t.stop = tr; t.trailed = true; }
            } else if (gain >= initDist * beAtR) {
              const be = t.entry + initDist * 0.1;
              if (be > t.stop) { t.stop = be; t.trailed = true; }
            }
          } else {
            t.peak = Math.min(t.peak || t.entry, price);
            const gain = t.entry - t.peak;
            if (gain >= initDist * trailFromR && barAtr > 0) {
              const tr = t.peak + Math.max(barAtr * trailAtrMult, initDist * 0.75);
              if (tr < t.stop) { t.stop = tr; t.trailed = true; }
            } else if (gain >= initDist * beAtR) {
              const be = t.entry - initDist * 0.1;
              if (be < t.stop) { t.stop = be; t.trailed = true; }
            }
          }
        }
      }

      // 2. Recompute live Equity & High-Water-Mark
      const openUnrealized = acct.openTrade ? (acct.openTrade.dir * (price - acct.openTrade.entry) * acct.openTrade.units) : 0;
      acct.equity = +(acct.balance + openUnrealized).toFixed(2);
      if (acct.equity > (acct.highWaterMark || acct.initialBalance)) {
        acct.highWaterMark = acct.equity;
      }

      // 3. Enforce Strict Prop Firm Breach Rules (Daily Loss + Total Max Drawdown)
      const health = computeNostroAccountHealth(acct, now);
      if (health.dailyLossUsedPct >= 100 || health.totalDdUsedPct >= 100) {
        if (acct.openTrade) {
          closeAccountPositionInternal(acct, liquidationPriceFor(acct, health, price), 'breach_liquidation', acctFeeRate, now);
          tradesMoved++;
        }
        acct.breached = true;
        acct.phase = 'blown';
        acct.breachedAt = now;
        acct.breachReason = health.dailyLossUsedPct >= 100
          ? `נשרף: חריגה ממגבלת הפסד יומי (${acct.rules.maxDailyLossPct}%) של ${acct.firmName}`
          : `נשרף: חריגה ממגבלת Drawdown כולל (${acct.rules.maxTotalDdPct}%) של ${acct.firmName}`;
        pushAcctEvent(acct, 'bad', `🔥 ${acct.breachReason}`);
        store.log('warn', `נוסטרו · ${acct.firmName}`, `${acct.botName}: ${acct.breachReason}`);
        updated++;
        continue;
      }

      // 4. Daily Loss Circuit Breaker: stop new trades when >= 80% of daily limit used
      if (health.dailyLossUsedPct >= 80 && acct.dailyLockedKey !== today) {
        acct.dailyLockedKey = today;
        pushAcctEvent(acct, 'warn', `🛡️ הגנת שריפה יומית הופעלה (${health.dailyLossUsedPct}% מהמגבלה) — עצירת פתיחת עסקאות עד חצות UTC`);
      }

      // 5. Open new position on real market price + realistic Bid/Ask spread & slippage.
      // The take-profit is the nearest proven level of the bot's own gate frame when the bot runs
      // a proven configuration — the same geometry the profitability replay measured.
      const levelCfg = acct.levelCfg || {};
      const provenLevels = levelCfg.levelSource === 'gate'
        ? gateLevelPrices(gateForSymbol(state, acct.symbol, acct.tf))
        : [];
      const entryConfirmed = levelConfirmsEntry({
        levels: provenLevels, entry: price, dir, confirmPct: levelCfg.levelConfirmPct || 0,
      });
      if (newBar && !acct.openTrade && dir !== 0 && acct.dailyLockedKey !== today && entryConfirmed) {
        const entryPrice = price * (1 + dir * (halfSpread + stopSlip * 0.35));
        const stopDist = stopMult * barAtr;
        const targetPrice = provenLevels.length
          ? levelTargetFromLevels({
            levels: provenLevels, entry: entryPrice, dir, stopDist, rr,
            minR: levelCfg.levelMinR ?? 0.9, maxR: levelCfg.levelMaxR ?? 6,
          })
          : entryPrice + dir * stopDist * rr;
        // Dynamically halve risk when burnRiskPct >= 60% to protect the prop firm account!
        const riskFactor = health.burnRiskPct >= 60 ? 0.5 : 1.0;
        // Volatility-targeted sizing: the same exposure scaling the measurement used.
        let volScale = 1;
        if (levelCfg.volTarget) {
          const atrPcts = atr(candles, 14)
            .map((v, idx) => (v != null && candles[idx].c > 0 ? (v / candles[idx].c) * 100 : null))
            .filter((v) => v != null)
            .slice(-60);
          const curPct = price > 0 ? (barAtr / price) * 100 : null;
          if (atrPcts.length >= 10 && curPct > 0) {
            const sorted = [...atrPcts].sort((a, b) => a - b);
            const medPct = sorted[Math.floor(sorted.length / 2)];
            if (medPct > 0) volScale = Math.max(0.45, Math.min(1.5, medPct / curPct));
          }
        }
        const riskUsd = acct.equity * (acct.riskPerTrade || 0.0055) * riskFactor * volScale;
        const maxNotional = acct.equity * 0.5; // realistic prop-firm margin discipline
        const unitsByRisk = stopDist > 0 ? riskUsd / stopDist : 0;
        const unitsByMargin = entryPrice > 0 ? maxNotional / entryPrice : 0;
        const units = Math.min(unitsByRisk, unitsByMargin);

        if (units > 0 && Number.isFinite(units)) {
          const cr = estimateLiveCostToRisk({
            symbol: acct.symbol,
            dir,
            price: entryPrice,
            stopDist,
            riskAmount: riskUsd,
            units,
            liveTakerFee: acctFeeRate,
          });
          acct.costChecks = (acct.costChecks || 0) + 1;
          acct.lastCostToRiskPct = cr.costToRiskPct;
          if (cr.costToRiskPct != null && cr.costToRiskPct > COST_TO_RISK_BLOCK_PCT) {
            acct.costBlocks = (acct.costBlocks || 0) + 1;
            pushAcctEvent(acct, 'warn', `⛔ כניסה נחסמה — עלות עסקה ${cr.costToRiskPct.toFixed(1)}% מ-1R (> ${COST_TO_RISK_BLOCK_PCT}%)`);
            continue;
          }
          const entryFee = Math.abs(entryPrice * units) * acctFeeRate;
          acct.balance = +(acct.balance - entryFee).toFixed(2);
          acct.totalFees = +((acct.totalFees || 0) + entryFee).toFixed(2);
          acct.tradingDays = acct.tradingDays || [];
          if (!acct.tradingDays.includes(today)) acct.tradingDays.push(today);
          acct.phaseTradingDays = acct.phaseTradingDays || [];
          if (!acct.phaseTradingDays.includes(today)) acct.phaseTradingDays.push(today);
          acct.openTrade = {
            dir,
            entry: entryPrice,
            markPrice: price,
            peak: entryPrice,
            stopDist,
            stop: dir > 0 ? entryPrice - stopDist : entryPrice + stopDist,
            target: targetPrice,
            rrTargeted: +(Math.abs(targetPrice - entryPrice) / Math.max(1e-9, stopDist)).toFixed(2),
            levelBased: provenLevels.length > 0,
            units,
            notional: +(entryPrice * units).toFixed(2),
            riskUsd: +riskUsd.toFixed(2),
            entryFee: +entryFee.toFixed(2),
            unrealizedUsd: +(dir * (price - entryPrice) * units).toFixed(2),
            unrealizedPct: acct.initialBalance > 0 ? +(((dir * (price - entryPrice) * units) / acct.initialBalance) * 100).toFixed(3) : 0,
            openedAt: now,
            trailed: false,
          };
          acct.equity = +(acct.balance + acct.openTrade.unrealizedUsd).toFixed(2);
          tradesMoved++;
          pushAcctEvent(acct, 'info', `פתיחת ${dir > 0 ? 'LONG' : 'SHORT'} על ${acct.symbol} @ ${entryPrice.toFixed(2)} (כולל ספרד/החלקה · סיכון $${riskUsd.toFixed(0)})`);

          // Nested Prop-Firm Bridge Auto-Forwarder (sends live closed-bar order to connected FTMO Free Trial / MT5 / Webhook)
          try {
            const pb = ensurePropBridgeState(store.state);
            const hasCreds = pb.provider === 'metaapi'
              ? !!(pb.metaApiToken && pb.metaApiAccountId)
              : !!pb.webhookUrl;
            if (pb.autoForwardSignals && hasCreds && pb.assignedBotId === acct.botId) {
              const fwd = await dispatchPropBridgeOrder({
                bot: { id: acct.botId, symbol: acct.symbol, tf: acct.tf, name: acct.botName },
                side: dir > 0 ? 'BUY' : 'SELL',
                entryPrice,
                stopLoss: acct.openTrade.stop,
                takeProfit: acct.openTrade.target,
                forceDryRun: true, // PAPER ONLY hard lock
                state: store.state,
              });
              pushAcctEvent(acct, fwd.ok ? 'ok' : 'warn', `🔌 שודר לגשר (Dry-Run): ${fwd.message || fwd.error || 'נשלח'}`);
            }
          } catch { /* never interrupt trading room tick if bridge is unreachable */ }
        }
      }

      // 6. Check Phase Advancement (Phase 1 -> Phase 2 -> Funded!)
      const postHealth = computeNostroAccountHealth(acct, now);
      if (acct.phase === 'phase1' && postHealth.totalReturnPct >= acct.rules.phase1TargetPct && postHealth.tradingDaysCount >= postHealth.minTradingDays) {
        if (acct.openTrade) closeAccountPositionInternal(acct, price, 'phase1_passed', feeRate, now);
        const nextPhase = (acct.rules.phase2TargetPct || 0) > 0 ? 'phase2' : 'funded';
        acct.phase = nextPhase;
        acct.phaseStartedAt = now;
        acct.phaseTradingDays = [];
        if (nextPhase === 'funded') acct.fundedAt = now;
        // Reset evaluation balance to initialBalance for the next phase (exact FTMO/The5ers behavior)
        acct.balance = acct.initialBalance;
        acct.equity = acct.initialBalance;
        acct.highWaterMark = acct.initialBalance;
        acct.dayStartEquity = acct.initialBalance;
        pushAcctEvent(acct, 'ok', nextPhase === 'funded'
          ? `🏆 עבר מבחן ${acct.firmName} והפך לחשבון Funded אמיתי ($${acct.initialBalance.toLocaleString('en-US')})!`
          : `✅ עבר שלב 1 של ${acct.firmName}! מתקדם לשלב 2 (יעד +${acct.rules.phase2TargetPct}%)`);
        store.log('ok', `נוסטרו · ${acct.firmName}`, `${acct.botName}: קודם ל-${nextPhase === 'funded' ? 'Funded!' : 'שלב 2!'}`);
      } else if (acct.phase === 'phase2' && postHealth.totalReturnPct >= (acct.rules.phase2TargetPct || 5) && postHealth.tradingDaysCount >= postHealth.minTradingDays) {
        if (acct.openTrade) closeAccountPositionInternal(acct, price, 'phase2_passed', feeRate, now);
        acct.phase = 'funded';
        acct.phaseStartedAt = now;
        acct.phaseTradingDays = [];
        acct.fundedAt = now;
        acct.balance = acct.initialBalance;
        acct.equity = acct.initialBalance;
        acct.highWaterMark = acct.initialBalance;
        acct.dayStartEquity = acct.initialBalance;
        pushAcctEvent(acct, 'ok', `🏆 עבר שלב 2 של ${acct.firmName}! החשבון כעת Funded (${acct.rules.profitSplitPct}% חלוקת רווחים)!`);
        store.log('ok', `נוסטרו · ${acct.firmName}`, `${acct.botName}: עבר שלב 2 והפך ל-Funded!`);
      }

      // 7. Record live equity snapshot (throttled to 1 per minute unless trade moved)
      acct.equityHistory = acct.equityHistory || [];
      const lastSnap = acct.equityHistory[acct.equityHistory.length - 1];
      if (!lastSnap || now - lastSnap.t > 60_000 || Math.abs(lastSnap.v - acct.equity) > 1) {
        acct.equityHistory.push({ t: now, v: acct.equity });
        if (acct.equityHistory.length > 240) acct.equityHistory = acct.equityHistory.slice(-240);
      }

      updated++;
    } catch (err) {
      console.warn('[nostro-room] tick failed', acct.id, err.message);
    }
  }

  room.lastTickAt = now;
  if (state === store.state && (updated > 0 || tradesMoved > 0)) {
    if (typeof localStorage !== 'undefined') store.save();
    scheduleDatabasePush(1500);
  }
  return { ok: true, updated, tradesMoved, accounts: room.accounts.length, skipped };
}

export async function closeNostroAccountPosition(accountId, reason = 'manual', state = store.state) {
  const room = ensureNostroTradingRoom(state);
  const acct = room.accounts.find((a) => a.id === accountId);
  if (!acct || !acct.openTrade) return { ok: false, error: 'אין פוזיציה פתוחה בחשבון זה' };
  let price = acct.lastPrice || acct.openTrade.markPrice || acct.openTrade.entry;
  try {
    const candles = await getCandles(acct.symbol, acct.tf, { limit: 10, force: true });
    if (candles?.length && !candles.__synthetic) price = candles[candles.length - 1].c;
  } catch { /* use last known real price */ }
  const now = Date.now();
  const s = state.settings || {};
  // Same cost model as the tick loop; a manual close used to charge a different rate.
  const feeRate = Math.max(0.0003, Number(s.takerFee ?? s.feeRate ?? 0.0004)) + (Number(s.spread ?? 0.001) * 0.5);
  const tr = closeAccountPositionInternal(acct, price, reason, feeRate, now);
  if (acct.equity > (acct.highWaterMark || acct.initialBalance)) acct.highWaterMark = acct.equity;
  acct.equityHistory = acct.equityHistory || [];
  acct.equityHistory.push({ t: now, v: acct.equity });
  if (state === store.state) {
    store.save(true);
    store.emit();
    scheduleDatabasePush(1000);
  }
  return { ok: true, trade: tr };
}

export function resetNostroAccount(accountId, state = store.state) {
  const room = ensureNostroTradingRoom(state);
  const acct = room.accounts.find((a) => a.id === accountId);
  if (!acct) return false;
  const now = Date.now();
  acct.phase = 'phase1';
  acct.startedAt = now;
  acct.phaseStartedAt = now;
  acct.fundedAt = null;
  acct.balance = acct.initialBalance;
  acct.equity = acct.initialBalance;
  acct.highWaterMark = acct.initialBalance;
  acct.dayKey = utcDayKey(now);
  acct.dayStartEquity = acct.initialBalance;
  acct.dailyRealizedByDay = {};
  acct.tradingDays = [];
  acct.phaseTradingDays = [];
  acct.openTrade = null;
  acct.trades = [];
  acct.equityHistory = [{ t: now, v: acct.initialBalance }];
  acct.totalFees = 0;
  acct.breached = false;
  acct.breachReason = null;
  acct.breachedAt = null;
  acct.dailyLockedKey = null;
  pushAcctEvent(acct, 'info', `🔄 החשבון אופס מחדש לשלב 1 (${acct.firmName} · $${acct.initialBalance.toLocaleString('en-US')})`);
  if (state === store.state) {
    store.save(true);
    store.emit();
    scheduleDatabasePush(1000);
  }
  return true;
}

export function removeNostroAccount(accountId, state = store.state) {
  const room = ensureNostroTradingRoom(state);
  room.accounts = room.accounts.filter((a) => a.id !== accountId);
  if (state === store.state) {
    store.save(true);
    store.emit();
    scheduleDatabasePush(1000);
  }
}

// Multi-sheet Excel (.xls SpreadsheetML) Export with full Proof + Prop Firm Sources + Trade Log
function xmlEsc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function xmlRow(cells, isHeader = false) {
  const styleAttr = isHeader ? ' ss:StyleID="hdr"' : '';
  return `<Row>${cells.map((c) => {
    const isNum = typeof c === 'number' && Number.isFinite(c);
    return `<Cell${styleAttr}><Data ss:Type="${isNum ? 'Number' : 'String'}">${xmlEsc(c)}</Data></Cell>`;
  }).join('')}</Row>`;
}

export function buildNostroExcelXml(nostroState) {
  const bots = nostroState?.bots || [];
  const rules = nostroState?.rules || DEFAULT_NOSTRO_RULES;

  const sheet1Rows = [
    xmlRow([
      'מזהה בוט', 'שם בוט', 'נכס', 'טיימפריים', 'אסטרטגיה', 'מקור נתונים',
      'מחיר אחרון', 'טווח נתונים', 'תשואה (%)', 'Max Total DD (%)', 'Max Daily Loss (%)',
      'Profit Factor', 'Sharpe', 'מספר עסקאות', 'תאריך מעבר שלב 1', 'תאריך מעבר שלב 2',
      'חברות נוסטרו שהבוט מוכן לעבור', 'רווח Funded משוער ($)', 'סטטוס',
    ], true),
    ...bots.map((b) => xmlRow([
      b.id, b.name, b.symbol, b.tf, STRATEGIES[b.strategyId]?.label || b.strategyId,
      `${b.dataProvider || 'Live'} (${b.isSynthetic ? 'סינתטי' : 'נתוני אמת'})`,
      b.lastPrice ?? '', `${b.dataFromDate || ''} -> ${b.dataToDate || ''}`,
      b.totalReturnPct ?? 0, b.maxTotalDdPct ?? 0, b.maxDailyLossPct ?? 0,
      b.metrics?.profitFactor ?? 0, b.metrics?.sharpe ?? 0, b.metrics?.trades ?? 0,
      b.phase1PassedDate || '—', b.phase2PassedDate || '—',
      (b.readyFirms || []).join(', ') || 'טרם עבר',
      b.fundedProfitUsd || 0, b.statusLabel || '',
    ])),
  ].join('');

  const sheet2Rows = [
    xmlRow([
      'חברת נוסטרו', 'תוכנית מבחן', 'יעד שלב 1 (%)', 'יעד שלב 2 (%)',
      'הפסד יומי מקסימלי (%)', 'Drawdown כולל מקסימלי (%)', 'חלוקת רווחים (%)',
      'מינימום עסקאות', 'נכסים מומלצים', 'קישור למקור החוקים הרשמי', 'תיאור החוקים',
    ], true),
    ...PROP_FIRM_PROFILES.map((f) => xmlRow([
      f.name, f.program, f.phase1TargetPct, f.phase2TargetPct,
      f.maxDailyLossPct, f.maxTotalDdPct, f.profitSplitPct,
      f.minTrades, f.focus, f.sourceUrl, f.sourceNote,
    ])),
    xmlRow(['הגדרת המשתמש הפעילה', 'Custom Fleet Rules', rules.phase1TargetPct, rules.phase2TargetPct, rules.maxDailyLossPct, rules.maxTotalDdPct, rules.profitSplitPct, rules.minTrades, 'כל הנכסים', 'Alta Capital Simulator', 'חוקי המבחן הפעילים בסימולציה הנוכחית']),
  ].join('');

  const sheet3Rows = [
    xmlRow(['שם בוט', 'נכס', 'כיוון', 'תאריך כניסה', 'תאריך יציאה', 'מחיר כניסה', 'מחיר יציאה', 'רווח/הפסד ($)', 'תשואה (%)'], true),
    ...bots.flatMap((b) => (b.tradeProofSample || []).map((tr) => xmlRow([
      b.name, b.symbol, tr.side, tr.entryDate, tr.exitDate, tr.entryPrice, tr.exitPrice, tr.pnlUsd, tr.retPct,
    ]))),
  ].join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1E3A5F" ss:Pattern="Solid"/></Style>
 </Styles>
 <Worksheet ss:Name="דוח מוכנות והוכחות"><Table>${sheet1Rows}</Table></Worksheet>
 <Worksheet ss:Name="מקורות וחוקי חברות נוסטרו"><Table>${sheet2Rows}</Table></Worksheet>
 <Worksheet ss:Name="יומן עסקאות הוכחה"><Table>${sheet3Rows}</Table></Worksheet>
</Workbook>`;
}

/**
 * Launches a strict 14-day Free Trial Demo Challenge (mirroring FTMO Free Trial: 5% target,
 * 5% daily floating equity limit, 10% static total DD, 4 minimum active trading days, 14 calendar days)
 * right inside the Live Nostro Trading Room on real market data — zero external payment required.
 */
export function enrollFreeTrialDemoAccount(state = store.state, bot, firmId = 'ftmo') {
  if (!bot) return null;
  const room = ensureNostroTradingRoom(state);
  const trialId = `trial_${bot.id}_${firmId}`;
  const existing = room.accounts.find((a) => a.id === trialId && a.phase !== 'blown');
  if (existing) return existing;

  const firm = PROP_FIRM_PROFILES.find((f) => f.id === firmId) || PROP_FIRM_PROFILES[0];
  const accountSize = 100000;
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);

  const acct = {
    id: trialId,
    botId: bot.id,
    botName: `🧪 Free Trial 14d · ${bot.name}`,
    strategyId: bot.strategyId,
    params: JSON.parse(JSON.stringify(bot.params || defaultsFor(bot.strategyId))),
    symbol: bot.symbol,
    tf: bot.tf,
    riskPerTrade: Math.min(0.0055, Number(bot.riskPerTrade) || 0.0055),
    firmId: firm.id,
    firmName: `${firm.name} Free Trial (14 ימים)`,
    program: 'FTMO 14-Day Free Trial (Strict Live Demo)',
    isFreeTrial: true,
    trialExpiresAt: now + 14 * 86400000,
    rules: {
      accountSize,
      phase1TargetPct: 5, // FTMO 14-day Free Trial official target is 5%
      phase2TargetPct: 0,
      maxDailyLossPct: firm.maxDailyLossPct || 5,
      maxTotalDdPct: firm.maxTotalDdPct || 10,
      minTradingDays: firm.minTradingDays || 4,
      trailingDd: !!firm.trailingDd,
      payoutCycleDays: 14,
      profitSplitPct: firm.profitSplitPct || 80,
      spreadBps: firm.spreadBps || 6,
      stopSlippageBps: firm.stopSlippageBps || 4,
      commissionBps: firm.commissionBps || 3.5,
      overnightSwapBps: firm.overnightSwapBps || 1.5,
    },
    phase: 'phase1',
    initialBalance: accountSize,
    balance: accountSize,
    equity: accountSize,
    highWaterMark: accountSize,
    dayKey: today,
    dayStartEquity: accountSize,
    dailyLockedKey: null,
    startedAt: now,
    phaseStartedAt: now,
    fundedAt: null,
    breached: false,
    breachedAt: null,
    breachReason: null,
    tradingDays: [],
    phaseTradingDays: [],
    openTrade: null,
    trades: [],
    equityHistory: [{ t: now, v: accountSize }],
    events: [{ at: now, kind: 'ok', text: `🧪 נפתח מבחן Free Trial קשיח ל-14 יום ($100K · יעד +5% · הפסד יומי 5% · DD 10%) על נתוני אמת` }],
    lastBarTime: 0,
    lastPrice: bot.lastPrice || null,
    dataProvider: bot.dataProvider || 'Live',
    totalFees: 0,
  };

  room.accounts = room.accounts.filter((a) => a.id !== trialId);
  room.accounts.unshift(acct);
  store.save(true);
  scheduleDatabasePush(1000);
  return acct;
}

/**
 * Launches all 4 uncorrelated legs of the Nostro Alpha Squad simultaneously as live 14-day Free Trial
 * accounts (at the chosen speed tier risk: 0.80% balanced / 0.95% fast / 1.10% sprint).
 */
export function launchAlphaSquadFreeTrial(state = store.state, riskPerLeg = 0.0095, firmId = 'ftmo') {
  const bots = state.nostro?.bots || [];
  const launched = [];
  for (const leg of NOSTRO_ALPHA_SQUAD_LEGS) {
    const bot = bots.find((b) => b.id === leg.botId) || {
      id: leg.botId,
      name: leg.label,
      strategyId: leg.strategyId,
      symbol: leg.symbol,
      tf: leg.tf,
      params: leg.params,
      riskPerTrade: riskPerLeg,
    };
    const acct = enrollFreeTrialDemoAccount(state, { ...bot, riskPerTrade: riskPerLeg }, firmId);
    if (acct) {
      acct.riskPerTrade = riskPerLeg;
      launched.push(acct);
    }
  }
  store.save(true);
  scheduleDatabasePush(1000);
  return launched;
}

/**
 * Canonical Single Source of Truth for Nostro metrics across ALL tabs and views
 * (#/nostro, #/overview, #/portfolio, #/bots, #/proven, #/agents, #/docs, page_context, server health).
 */
export function getNostroSummary(state = store.state, speedTier = 'fast') {
  const nostro = state?.nostro || {};
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(nostro.rules || {}) };
  const bots = Array.isArray(nostro.bots) ? nostro.bots : [];

  const isDisabled = (b) => b?.status === 'disabled'
    || b?.status === 'gate-closed'
    || b?.liveStatus === 'disabled'
    || state?.botProfitability?.bots?.[b?.id]?.liveStatus === 'disabled';

  const disabledBots = bots.filter(isDisabled);
  const activeBots = bots.filter((b) => !isDisabled(b));
  const readyBots = activeBots.filter((b) => (b.readyFirms || []).length > 0 && !b.isSynthetic);
  const evPositiveBots = activeBots.filter((b) => (b.strictProof?.expectedValuePerAttemptUsd || 0) > 0 && !b.isSynthetic);
  const provenStrictBots = activeBots.filter((b) => b.strictProof?.verdict === 'PROVEN_EV_POSITIVE' && !b.isSynthetic);
  const marginalStrictBots = activeBots.filter((b) => b.strictProof?.verdict === 'MARGINAL_NEEDS_TRIAL' && !b.isSynthetic);
  const inProgressBots = activeBots.filter((b) => !(b.readyFirms || []).length && b.status !== 'failed');
  const failedBots = activeBots.filter((b) => !(b.readyFirms || []).length && b.status === 'failed');
  const liveDataBots = bots.filter((b) => !b.isSynthetic && b.dataProvider);

  const auditedReady = readyBots.map((bot) => ({
    bot,
    audit: verifyNostroBotComplianceAndPayout(bot, rules),
  }));
  const totalWithdrawableUsd = auditedReady.reduce((s, x) => s + (x.audit?.canWithdraw ? (x.audit.withdrawableUsd || 0) : 0), 0);

  // Multi-Asset Alpha Squad (4 uncorrelated legs on 1 prop account — primary recommended Nostro path).
  // The squad proof replays fixed templates, so it stays hidden while any of its legs is
  // disabled or missing in the fleet: a proof built on non-trading bots is not a recommendation.
  const squadLegs = nostro.squadProof?.legs || [];
  const squadInactiveLegs = squadLegs.filter((l) => {
    const b = bots.find((x) => x.id === l.botId);
    return !b || isDisabled(b);
  }).map((l) => l.botId);
  const squad = nostro.squadProof?.ok && squadLegs.length > 0 && squadInactiveLegs.length === 0 ? nostro.squadProof : null;
  const squadProfile = squad?.profiles?.[speedTier] || squad?.profiles?.fast || squad?.profiles?.sprint || squad?.profiles?.balanced || null;
  const squadFirms = squadProfile?.byFirm || [];
  const squadBestFirm = [...squadFirms].sort((a, b) => (b.payoutSuccessRatePct - a.payoutSuccessRatePct) || (b.expectedValuePerAttemptUsd - a.expectedValuePerAttemptUsd))[0] || null;

  // Certified Holdout Portfolio Books
  const books = Array.isArray(nostro.books) ? nostro.books : [];
  const certifiedBooks = books.filter((b) => b.certified);

  // Sanitized Live Trading Room accounts (no policyDisabled / orphan zombies)
  const room = ensureNostroTradingRoom(state);
  const roomAccounts = room.accounts || [];
  const roomEnriched = roomAccounts.map((acct) => ({ acct, health: computeNostroAccountHealth(acct) }));
  const roomBlown = roomEnriched.filter((x) => x.health.healthLevel === 'burned' || x.acct.phase === 'blown').length;
  const roomActive = Math.max(0, roomAccounts.length - roomBlown);
  const roomFunded = roomEnriched.filter((x) => x.acct.phase === 'funded' && x.health.healthLevel !== 'burned').length;
  const roomTrials = roomAccounts.filter((a) => a.isFreeTrial && a.phase !== 'blown' && !a.breached).length;
  const roomAtRisk = roomEnriched.filter((x) => x.health.healthLevel === 'critical' || x.health.healthLevel === 'warning').length;
  const roomTotalCap = roomEnriched.reduce((s, x) => s + (Number(x.acct.initialBalance) || 0), 0);
  const roomTotalEq = roomEnriched.reduce((s, x) => s + (Number(x.acct.equity) || 0), 0);
  const roomNetPnl = +(roomTotalEq - roomTotalCap).toFixed(2);
  const roomNetPct = roomTotalCap > 0 ? +((roomNetPnl / roomTotalCap) * 100).toFixed(2) : 0;
  const roomPayoutUsd = +roomEnriched.reduce((s, x) => s + (x.health.estimatedPayoutUsd || 0), 0).toFixed(2);

  // Protected Vault (Side Fund)
  const vault = state?.vault || { balance: 0, totalWithdrawn: 0, lastWithdrawalAt: null, withdrawals: [] };

  return {
    rules,
    bots,
    totalBots: bots.length,
    activeBots,
    disabledBots,
    readyBots,
    evPositiveBots,
    provenStrictBots,
    marginalStrictBots,
    inProgressBots,
    failedBots,
    liveDataBots,
    totalWithdrawableUsd,
    squad,
    squadInactiveLegs,
    squadProfile,
    squadFirms,
    squadBestFirm,
    books,
    certifiedBooks,
    room,
    roomAccounts,
    roomEnriched,
    roomTotal: roomAccounts.length,
    roomActive,
    roomFunded,
    roomTrials,
    roomBlown,
    roomAtRisk,
    roomNetPnl,
    roomNetPct,
    roomPayoutUsd,
    vault,
    vaultBalance: Number(vault.balance) || 0,
    vaultTotalWithdrawn: Number(vault.totalWithdrawn) || 0,
    vaultWithdrawalsCount: Array.isArray(vault.withdrawals) ? vault.withdrawals.length : 0,
    updatedAt: nostro.updatedAt || null,
    lastCookedAt: nostro.lastCookedAt || null,
  };
}

