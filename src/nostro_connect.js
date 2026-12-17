// Prop-Firm Live Connection Playbook, Symbol Mapper & Ready-to-Deploy Bot Exporter
// Gives the trader exact, step-by-step instructions + ready code (Pine Script v5 + MQL5 EA + Webhook JSON)
// to connect any real-data-verified Nostro bot directly to FTMO, The5ers, FundedNext, Topstep, or Apex.

import { PROP_FIRM_PROFILES } from './nostro.js';
import { STRATEGIES } from './strategies.js';

const FIRM_SYMBOL_MAP = {
  ftmo: {
    BTCUSDT: 'BTCUSD',
    ETHUSDT: 'ETHUSD',
    SOLUSDT: 'SOLUSD',
    SPY: 'US500.cash',
    QQQ: 'US100.cash',
    NVDA: 'NVDA',
    AAPL: 'AAPL',
    'GC=F': 'XAUUSD',
    'CL=F': 'USOIL.cash',
    'EURUSD=X': 'EURUSD',
  },
  the5ers: {
    BTCUSDT: 'BTCUSD',
    ETHUSDT: 'ETHUSD',
    SPY: 'SPX500',
    QQQ: 'NAS100',
    'GC=F': 'XAUUSD',
    'CL=F': 'USOIL',
    'EURUSD=X': 'EURUSD',
  },
  fundednext: {
    BTCUSDT: 'BTCUSD',
    ETHUSDT: 'ETHUSD',
    SOLUSDT: 'SOLUSD',
    SPY: 'US500',
    QQQ: 'NDX100',
    NVDA: 'NVDA',
    AAPL: 'AAPL',
    'GC=F': 'XAUUSD',
    'EURUSD=X': 'EURUSD',
  },
  topstep: {
    SPY: 'MES (Micro E-mini S&P 500)',
    QQQ: 'MNQ (Micro E-mini Nasdaq-100)',
    'GC=F': 'MGC (Micro Gold Futures)',
    'CL=F': 'MCL (Micro WTI Crude Oil)',
  },
  apex: {
    SPY: 'MES (Micro E-mini S&P 500)',
    QQQ: 'MNQ (Micro E-mini Nasdaq-100)',
    'GC=F': 'MGC (Micro Gold Futures)',
    'CL=F': 'MCL (Micro WTI Crude Oil)',
  },
  lucidtrading: {
    SPY: 'MES (Micro E-mini S&P 500)',
    QQQ: 'MNQ (Micro E-mini Nasdaq-100)',
    'GC=F': 'MGC (Micro Gold Futures)',
    'CL=F': 'MCL (Micro WTI Crude Oil)',
  },
  blinkfunding: {
    BTCUSDT: 'BTCUSD',
    ETHUSDT: 'ETHUSD',
    SOLUSDT: 'SOLUSD',
    SPY: 'US500',
    QQQ: 'US100',
    NVDA: 'NVDA',
    'GC=F': 'XAUUSD',
    'CL=F': 'USOIL',
    'EURUSD=X': 'EURUSD',
  },
};

export function mapSymbolForFirm(symbol, firmId) {
  const sym = String(symbol || 'BTCUSDT').toUpperCase();
  return FIRM_SYMBOL_MAP[firmId]?.[sym] || sym;
}

export function buildFirmConnectionPlaybook(bot, firmId, accountSize = 100000) {
  const firm = PROP_FIRM_PROFILES.find((f) => f.id === firmId) || PROP_FIRM_PROFILES[0];
  const cap = Number(accountSize) || 100000;
  const brokerSymbol = mapSymbolForFirm(bot.symbol, firm.id);
  const riskPct = +((Number(bot.riskPerTrade) || 0.0055) * 100).toFixed(2);
  const riskUsd = Math.round(cap * (riskPct / 100));
  const safeDailyLimitPct = +(firm.maxDailyLossPct * 0.8).toFixed(2);
  const safeDailyLimitUsd = Math.round(cap * (safeDailyLimitPct / 100));
  const safeTotalDdPct = +(firm.maxTotalDdPct * 0.85).toFixed(2);
  const safeTotalDdUsd = Math.round(cap * (safeTotalDdPct / 100));
  const isFutures = firm.id === 'topstep' || firm.id === 'apex' || firm.id === 'lucidtrading';

  const stepsByFirm = {
    ftmo: [
      {
        title: '1. פתיחת FTMO Challenge 2-Step · Swing (MT5 או cTrader)',
        detail: `ב-ftmo.com/en → "Challenges" בחר FTMO Challenge: 2-Step, גודל $100K, סוג חשבון Swing (מאפשר החזקת עסקאות בסופ״ש ובזמן חדשות; קיים רק ב-2-Step — לא ב-1-Step) ופלטפורמת MetaTrader 5 (MT5) או cTrader. תושבי ארה״ב מנותבים ל-FTMO OANDA.`,
      },
      {
        title: `2. אימות סימול וטווח זמן (${brokerSymbol} · ${bot.tf})`,
        detail: `פתח ב-MT5 את הסימול ${brokerSymbol} (מקביל ל-${bot.symbol}). ודא שהספרד בשעות המסחר תקין (כ-${firm.spreadBps} bps) ושהבוט רץ על נר סגור בלבד (${bot.tf}).`,
      },
      {
        title: '3. חיבור אוטומטי: TradingView → PineConnector → MT5 (או MQL5 EA ישיר)',
        detail: `אפשרות א׳ (המהירה ביותר): הדבק את סקריפט ה-Pine Script v5 למטה ב-TradingView על ${bot.symbol} (${bot.tf}), צור Alert עם Webhook ל-PineConnector, והתקן את ה-EA של PineConnector על MT5 של FTMO. אפשרות ב׳: התקן ישירות את קובץ ה-MQL5 EA שהפקנו תחת MQL5/Experts ב-MT5.`,
      },
      {
        title: `4. הגדרת מגן הפסד יומי קשיח ($${safeDailyLimitUsd.toLocaleString('en-US')} / ${safeDailyLimitPct}%)`,
        detail: `המגבלה הרשמית של FTMO היא ${firm.maxDailyLossPct}% ליום. הבוט מוגדר לעצור אוטומטית ב-${safeDailyLimitPct}% ($${safeDailyLimitUsd.toLocaleString('en-US')}) כדי שמרווח הספרד/החלקה לעולם לא ישרוף את החשבון.`,
      },
      {
        title: '5. הפעלה על VPS יציב 24/7 ואימות עסקה ראשונה',
        detail: `הרץ את MT5 על VPS קרוב לשרתי FTMO (לונדון/פרנקפורט) עם AutoTrading דלוק. בדוק שהעסקה הראשונה נפתחת עם סיכון של ${riskPct}% ($${riskUsd.toLocaleString('en-US')}) ועם Stop Loss ו-Take Profit אוטומטיים על השרת.`,
      },
    ],
    the5ers: [
      {
        title: '1. פתיחת The5ers High Stakes 2-Step (MetaTrader 5 Hedge)',
        detail: `ב-the5ers.com → "High Stakes" בחר 2-Step וגודל $100K. יש שני tier-ים: New (יעד 10%/5%, ~$149) ו-Classic (יעד 8%/5%, ~$179) — בחר tier ובדוק את החוקים ב-Checkout. בחר פלטפורמת MT5 Hedge וקבל Login/Password/Server מאזור הלקוחות.`,
      },
      {
        title: `2. הגדרת הנכס (${brokerSymbol} · ${bot.tf})`,
        detail: `אתר את ${brokerSymbol} בחלון Market Watch ב-MT5. ודא שמופעל Allow Algo Trading ב-MT5.`,
      },
      {
        title: '3. חיבור הבוט (PineConnector או MQL5 EA)',
        detail: `הורד את ה-Pine Script או את קובץ ה-MQL5 EA למטה. ב-The5ers חובה שכל פוזיציה תיפתח עם Stop Loss קשיח — הקוד שלנו שולח SL ו-TP בכל פקודה.`,
      },
      {
        title: `4. אכיפת 3 ימים רווחיים (+0.5%) ומגן יומי (${safeDailyLimitPct}%)`,
        detail: `ב-The5ers נדרשים לפחות 3 ימי מסחר עם רווח של 0.5%+ ($500 ב-$100K). ה-FAQ הרשמי קובע הפסד יומי 3% (טבלת העמוד מציגה 5% — לבדוק ב-Checkout); המערכת שמה מגן יומי של $${safeDailyLimitUsd.toLocaleString('en-US')} (${safeDailyLimitPct}%). אסור copy-trading או tick scalping; EA אישי עם קוד מקור מותר.`,
      },
    ],
    fundednext: [
      {
        title: '1. בחירת FundedNext Stellar 2-Step (MT5 / cTrader / Match-Trader)',
        detail: `ב-fundednext.com/cfds/stellar-2-step בחר Stellar 2-Step. קריטי: FundedNext אוסרת EA בחשבונות $50K ומעלה — ב-$100K מסחר ידני בלבד; לסחר עם EA אישי בחר חשבון קטן מ-$50K.`,
      },
      {
        title: `2. טעינת הנכס (${brokerSymbol} · ${bot.tf})`,
        detail: `חבר את הבוט על ${brokerSymbol} בטווח זמן ${bot.tf} באמצעות PineConnector / MetaApi או קובץ ה-MQL5 EA הישיר.`,
      },
      {
        title: `3. הגדרת מגן סיכון יומי (${safeDailyLimitPct}%) ומינימום 5 ימי מסחר`,
        detail: `אל תגדיל סיכון מעל ${riskPct}% ($${riskUsd}) לעסקה. במסלול 21 יום אין חוק עקביות (Quick Strike 30% לעסקאות מתחת ל-30 שניות; במסלול On-Demand יש 40% Best Day). הפסד יומי 5%, כולל 10% קבוע, מינימום 5 ימי מסחר בכל שלב.`,
      },
    ],
    topstep: [
      {
        title: '1. פתיחת Topstep Trading Combine (TopstepX — חובה ל-Combine חדש)',
        detail: `ב-topstep.com/trading-combine בחר $100K Combine ומסלול תשלום ($99/חודש Standard + $149 הפעלה, או $149/חודש No Activation Fee). Combine חדש נפתח רק ב-TopstepX; Tradovate/NinjaTrader/TradingView נשארו ללקוחות ותיקים.`,
      },
      {
        title: `2. מיפוי לחוזה עתידי Micro (${brokerSymbol})`,
        detail: `בחוזים עתידיים CME סוחרים בחוזי Micro (${brokerSymbol}) כדי לשמור על גודל פוזיציה מדויק של סיכון $${riskUsd.toLocaleString('en-US')} לעסקה בלי לחרוג ממגבלת ה-Trailing MLL.`,
      },
      {
        title: '3. חיבור אוטומטי: TopstepX API Access (TradersPost לא אומת מול TopstepX)',
        detail: `Topstep תומכת באוטומציה דרך TopstepX API Access (Settings → API Access בחשבון TopstepX; ללא HFT). TradersPost/PickMyTrade עבדו מול חשבונות Tradovate ותיקים בלבד ולא אומתו רשמית מול TopstepX. לחלופין סחור ידנית לפי האותות.`,
      },
      {
        title: `4. חובה: סגירה עד 15:10 CT + MLL $3,000 + עקביות 55%`,
        detail: `סגור פוזיציות עד 15:10 CT (הסשן הבא מ-17:00 CT). ב-$100K: Max Loss $3,000 נגרר EOD (מתחיל ב-$97,000), Daily Loss Limit אופציונלי $2,000, עקביות Combine 55% (יום טוב ≤ $3,300). משיכה: Dashboard → Payouts, 5 ימי $150+ (Standard) או 3 ימים + 40% (Consistency), מינימום $125, תקרה $3,000/$4,000, חלוקה 90/10.`,
      },
    ],
    apex: [
      {
        title: '1. Apex — חשבון ידני בלבד (אוטומציה אסורה לפי הכללים)',
        detail: `ב-apextraderfunding.com/#products בחר Intraday Trail או EOD Trail (רכישה חד-פעמית ל-30 יום), גודל ו-$100K וספק (Tradovate / Rithmic / WealthCharts). לפי Prohibited Activities של Apex אסור להפעיל בוט/אלגוריתם על החשבון — לכן Apex אינה מסומנת כמוכנה לבוטים.`,
      },
      {
        title: `2. מיפוי לחוזה Micro (${brokerSymbol})`,
        detail: `ב-$100K: יעד $6,000, Max Drawdown $3,000. Intraday Trail נגרר בזמן אמת כולל רווח פתוח; EOD Trail נגרר EOD עם DLL של $1,500 במבחן. עבוד Micro (${brokerSymbol}) בסיכון ~$${riskUsd.toLocaleString('en-US')} (${riskPct}%).`,
      },
      {
        title: '3. ללא חיבור בוטים — העברת אותות ידנית',
        detail: `אפשר להעתיק את האותות מהחדר החי ולבצע ידנית עם SL/TP על שרת הברוקר. אין לחבר Webhook או בוט אוטומטי לחשבון Apex.`,
      },
      {
        title: '4. משיכות לפי כללי 2026: 5 ימי זכאות, עקביות 50%, Safety Net $103,100',
        detail: `סגור פוזיציות לפני 16:59 ET. חשבון PA: 5 ימי זכאות (Intraday $250+ / EOD $300+), עקביות 50%, יתרה מינימלית לבקשה $103,600 כולל משיכה מינימלית $500, חלוקה 100% מהסכום המאושר, עד 6 משיכות. משיכה: Dashboard → Account Details → Payout tab → Request Payout.`,
      },
    ],
    lucidtrading: [
      {
        title: '1. פתיחת חשבון Lucid Trading (LucidPro או LucidFlex)',
        detail: `היכנס ל-lucidtrading.com/#plans ובחר תוכנית וגדול. Lucid מוכרת חוזי CME בלבד — אין MT5. בחר בפלטפורמה Tradovate (CQG) או TradingView / NinjaTrader; ב-LucidFlex בחר Daily Loss On/Off ו-Consistency 40% או 50%.`,
      },
      {
        title: `2. מיפוי לחוזה Micro (${brokerSymbol})`,
        detail: `ב-$100K מותר עד 6 חוזי מיני או 60 מיקרו. סחר ב-Micro (${brokerSymbol}) כדי לשמור על סיכון ~$${riskUsd.toLocaleString('en-US')} (${riskPct}%). Max Loss הוא $3,000 נגרר EOD ותקרת ההפסד היומית $1,800.`,
      },
      {
        title: '3. חיבור Tradovate REST או TradingView → Webhook',
        detail: `אפשרות א׳: חבר את חשבון ה-Tradovate שלך דרך "Tradovate REST" בכרטיס החיבור (Username, Password, CID, Secret; demo/live). אפשרות ב׳: הדבק את ה-Pine Script ב-TradingView וחבר Webhook דרך TradersPost / PickMyTrade לחשבון ה-Lucid.`,
      },
      {
        title: '4. סגירה יומית ומשיכות (Dashboard → Payouts)',
        detail: `סגור פוזיציות לפני סגירת יום המסחר של CME (17:00–16:45 ET ביום המסחר). אחרי מעבר ל-Funded: משיכה ב-Dashboard → Payouts, מינימום $500; חשבון $100K דורש מינימום 10 ימי מסחר, 5 ימים עם $250+ רווח, Consistency 40% ויתרה מעל Buffer של $103,100.`,
      },
    ],
    blinkfunding: [
      {
        title: '1. פתיחת חשבון Blink Funding (2-Step)',
        detail: `היכנס ל-blinkfunding.com → Choose Evaluation Type → 2-Step Evaluation → בחר גודל ($100K ~$550). בחר פלטפורמה: cTrader, DXTrade או Match-Trader — Blink אינה מציעה MT5.`,
      },
      {
        title: `2. מיפוי הנכס (${brokerSymbol} · ${bot.tf})`,
        detail: `ודא שהסימול ${brokerSymbol} זמין בפלטפורמה. סיכון לעסקה ${riskPct}% (~$${riskUsd.toLocaleString('en-US')}). מגבלות 2-Step: יעד 10% ואז 5%, הפסד יומי 4%, Drawdown קבוע 8%.`,
      },
      {
        title: '3. חיבור: אין MetaApi/MT5 — Webhook או ידני',
        detail: 'למערכת אין חיבור ביצוע ישיר ל-cTrader/DXTrade/Match-Trader. לשליחה אוטומטית חבר Webhook משלך מול הפלטפורמה והזן אותו כאן; אחרת סחור ידנית לפי האותות של הבוט.',
      },
      {
        title: '4. שמירה על הכללים ומשיכה',
        detail: 'Stop Loss חובה; אין להשאיר חשבון בלי עסקה יותר מ-30 יום. משיכה ראשונה מחשבון Funded לפי דרישה ואז כל 30 יום דרך Deel. שים לב: לפי התנאים של Blink חשבון ה-Funded הוא וירטואלי (Notional) — בדוק זאת לפני שאתה משלם.',
      },
    ],
  };

  const webhookPayload = isFutures
    ? JSON.stringify({
        ticker: brokerSymbol.split(' ')[0],
        action: '{{strategy.order.action}}',
        quantityType: 'risk_dollar',
        riskAmount: riskUsd,
        stopLoss: { type: 'atr_mult', value: Number(bot.params?.atrStop) || 2 },
        takeProfit: { type: 'rr', value: Number(bot.params?.rr) || 2 },
        account: `${firm.name}_${cap}`,
      }, null, 2)
    : `LICENSE_ID,{{strategy.order.action}},${brokerSymbol},risk=${riskPct},sl={{plot_0}},tp={{plot_1}}`;

  return {
    firm,
    brokerSymbol,
    accountSize: cap,
    riskPct,
    riskUsd,
    safeDailyLimitPct,
    safeDailyLimitUsd,
    safeTotalDdPct,
    safeTotalDdUsd,
    isFutures,
    steps: stepsByFirm[firm.id] || stepsByFirm.ftmo,
    webhookPayload,
  };
}

export function buildPropFirmPineScript(bot, firmId, accountSize = 100000) {
  const pb = buildFirmConnectionPlaybook(bot, firmId, accountSize);
  const stratLabel = STRATEGIES[bot.strategyId]?.label || bot.strategyId;
  const p = bot.params || {};
  const fast = Number(p.fast ?? p.emaFast ?? 12);
  const slow = Number(p.slow ?? p.emaSlow ?? 26);
  const atrStop = Number(p.atrStop ?? 2.0);
  const rr = Number(p.rr ?? 2.2);

  return `//@version=5
// ============================================================================
// Alta Capital — Verified Nostro Prop-Firm Bot (${pb.firm.name})
// Bot: ${bot.name} | Strategy: ${stratLabel} (${bot.strategyId})
// Instrument: ${bot.symbol} -> ${pb.brokerSymbol} | Timeframe: ${bot.tf}
// Reality Parity: Verified on ${bot.dataProvider || 'Live Exchange'} (${bot.candlesCount || 0} bars)
// ============================================================================
strategy("Alta Nostro · ${pb.firm.name} · ${bot.symbol}",
     overlay=true,
     initial_capital=${pb.accountSize},
     default_qty_type=strategy.percent_of_equity,
     commission_type=strategy.commission.percent,
     commission_value=${((pb.firm.commissionBps || 3.5) / 100).toFixed(4)},
     slippage=2,
     calc_on_every_tick=false)

// --- Prop-Firm Safety Guard Inputs (${pb.firm.name}) ---
i_riskPct       = input.float(${pb.riskPct}, "Risk Per Trade (%)", minval=0.1, maxval=2.0, step=0.05)
i_dailyMaxLoss  = input.float(${pb.safeDailyLimitPct}, "Hard Daily Loss Guard (%)", minval=0.5, maxval=5.0, step=0.1)
i_totalMaxDd    = input.float(${pb.safeTotalDdPct}, "Hard Total Drawdown Guard (%)", minval=1.0, maxval=10.0, step=0.25)
i_fastLen       = input.int(${fast}, "Fast Length")
i_slowLen       = input.int(${slow}, "Slow Length")
i_atrLen        = input.int(14, "ATR Length")
i_atrStop       = input.float(${atrStop}, "ATR Stop Multiplier", step=0.1)
i_rr            = input.float(${rr}, "Reward : Risk Ratio", step=0.1)
i_flattenEod    = input.bool(${pb.isFutures ? 'true' : 'false'}, "Auto-Flatten Before Session Close (Futures)")

// --- Equity & Prop-Firm Daily Loss Kill-Switch ---
var float dayStartEq = strategy.equity
var float peakEq     = strategy.equity
if ta.change(time("D")) != 0
    dayStartEq := strategy.equity
peakEq := math.max(peakEq, strategy.equity)

dailyLossPct = dayStartEq > 0 ? math.max(0.0, (dayStartEq - strategy.equity) / dayStartEq * 100.0) : 0.0
totalDdPct   = ${pb.firm.trailingDd ? 'peakEq' : 'strategy.initial_capital'} > 0 ? math.max(0.0, (${pb.firm.trailingDd ? 'peakEq' : 'strategy.initial_capital'} - strategy.equity) / ${pb.firm.trailingDd ? 'peakEq' : 'strategy.initial_capital'} * 100.0) : 0.0
canTrade     = dailyLossPct < i_dailyMaxLoss and totalDdPct < i_totalMaxDd

// --- Core Signal Engine (Closed Bar Only — Zero Repainting) ---
fastMa = ta.ema(close, i_fastLen)
slowMa = ta.ema(close, i_slowLen)
atrVal = ta.atr(i_atrLen)

longCond  = ta.crossover(fastMa, slowMa) and canTrade
shortCond = ta.crossunder(fastMa, slowMa) and canTrade

// --- Dynamic Position Sizing by Exact Dollar Risk ---
stopDist = math.max(atrVal * i_atrStop, syminfo.mintick * 10)
riskUsd  = strategy.equity * (i_riskPct / 100.0)
qtyUnits = stopDist > 0 ? (riskUsd / stopDist) : 0.0

var float activeSl = na
var float activeTp = na

if longCond and strategy.position_size == 0
    activeSl := close - stopDist
    activeTp := close + stopDist * i_rr
    strategy.entry("LONG", strategy.long, qty=qtyUnits, comment="ALTA_LONG")
    strategy.exit("LONG_EXIT", "LONG", stop=activeSl, limit=activeTp)

if shortCond and strategy.position_size == 0
    activeSl := close + stopDist
    activeTp := close - stopDist * i_rr
    strategy.entry("SHORT", strategy.short, qty=qtyUnits, comment="ALTA_SHORT")
    strategy.exit("SHORT_EXIT", "SHORT", stop=activeSl, limit=activeTp)

// Hard Kill-Switch Liquidation
if not canTrade and strategy.position_size != 0
    strategy.close_all(comment="PROP_GUARD_STOP")

// Futures EOD Flatten (15:05 America/Chicago)
if i_flattenEod and hour(time, "America/Chicago") == 15 and minute(time, "America/Chicago") >= 5
    strategy.close_all(comment="FUTURES_EOD_FLATTEN")

plot(fastMa, "Fast EMA", color=color.aqua)
plot(slowMa, "Slow EMA", color=color.orange)
`;
}

export function buildPropFirmMql5Ea(bot, firmId, accountSize = 100000) {
  const pb = buildFirmConnectionPlaybook(bot, firmId, accountSize);
  const p = bot.params || {};
  const fast = Number(p.fast ?? p.emaFast ?? 12);
  const slow = Number(p.slow ?? p.emaSlow ?? 26);
  const atrStop = Number(p.atrStop ?? 2.0);
  const rr = Number(p.rr ?? 2.2);

  return `//+------------------------------------------------------------------+
//| AltaCapital_Nostro_${pb.firm.name.replace(/\W+/g, '')}_${bot.symbol}.mq5
//| Ready-to-Compile MetaTrader 5 EA with Hard Prop-Firm Risk Guard
//| Target Firm: ${pb.firm.name} (${pb.firm.program}) | Symbol: ${pb.brokerSymbol}
//+------------------------------------------------------------------+
#property strict
#include <Trade/Trade.mqh>
CTrade trade;

input double InpRiskPercent      = ${pb.riskPct};     // Risk % per trade
input double InpDailyLossGuard   = ${pb.safeDailyLimitPct};     // Hard daily equity loss stop (%)
input double InpTotalDdGuard     = ${pb.safeTotalDdPct};     // Hard total DD stop (%)
input int    InpFastEma          = ${fast};
input int    InpSlowEma          = ${slow};
input int    InpAtrPeriod        = 14;
input double InpAtrStopMult      = ${atrStop};
input double InpRewardRisk       = ${rr};
input long   InpMagic            = 202611;

double g_dayStartEquity = 0;
double g_initialBalance = 0;
int    g_lastDay        = -1;
datetime g_lastBarTime  = 0;
int hFast, hSlow, hAtr;

int OnInit() {
   g_initialBalance = AccountInfoDouble(ACCOUNT_BALANCE);
   g_dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);
   trade.SetExpertMagicNumber(InpMagic);
   hFast = iMA(_Symbol, _Period, InpFastEma, 0, MODE_EMA, PRICE_CLOSE);
   hSlow = iMA(_Symbol, _Period, InpSlowEma, 0, MODE_EMA, PRICE_CLOSE);
   hAtr  = iATR(_Symbol, _Period, InpAtrPeriod);
   return INIT_SUCCEEDED;
}

bool CheckPropFirmGuard() {
   MqlDateTime dt; TimeToStruct(TimeGMT(), dt);
   if (dt.day != g_lastDay) {
      g_lastDay = dt.day;
      g_dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);
   }
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double dailyDrop = (g_dayStartEquity - eq) / MathMax(1.0, g_dayStartEquity) * 100.0;
   double totalDrop = (g_initialBalance - eq) / MathMax(1.0, g_initialBalance) * 100.0;
   if (dailyDrop >= InpDailyLossGuard || totalDrop >= InpTotalDdGuard) {
      for (int i = PositionsTotal() - 1; i >= 0; i--) {
         if (PositionGetSymbol(i) == _Symbol && PositionGetInteger(POSITION_MAGIC) == InpMagic)
            trade.PositionClose(PositionGetInteger(POSITION_TICKET));
      }
      return false;
   }
   return true;
}

double CalcLots(double stopDist) {
   double riskMoney = AccountInfoDouble(ACCOUNT_EQUITY) * (InpRiskPercent / 100.0);
   double tickVal   = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   double tickSize  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double minLot    = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxLot    = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double stepLot   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   if (stopDist <= 0 || tickVal <= 0 || tickSize <= 0) return minLot;
   double lots = riskMoney / ((stopDist / tickSize) * tickVal);
   lots = MathFloor(lots / stepLot) * stepLot;
   return MathMax(minLot, MathMin(maxLot, lots));
}

void OnTick() {
   if (!CheckPropFirmGuard()) return;
   datetime barTime = iTime(_Symbol, _Period, 0);
   if (barTime == g_lastBarTime) return; // Closed-bar execution only!
   g_lastBarTime = barTime;

   double f[3], s[3], a[2];
   if (CopyBuffer(hFast, 0, 1, 2, f) < 2 || CopyBuffer(hSlow, 0, 1, 2, s) < 2 || CopyBuffer(hAtr, 0, 1, 1, a) < 1) return;
   if (PositionSelect(_Symbol)) return;

   double stopDist = a[0] * InpAtrStopMult;
   double lots = CalcLots(stopDist);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);

   if (f[1] <= s[1] && f[0] > s[0]) {
      trade.Buy(lots, _Symbol, ask, ask - stopDist, ask + stopDist * InpRewardRisk, "AltaNostro_LONG");
   } else if (f[1] >= s[1] && f[0] < s[0]) {
      trade.Sell(lots, _Symbol, bid, bid + stopDist, bid - stopDist * InpRewardRisk, "AltaNostro_SHORT");
   }
}
`;
}
