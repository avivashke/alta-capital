// Client-Side Direct Prop-Firm Live Integration Controller & Onboarding Guide
// Connects verified Alta Capital bots to real prop-firm accounts via /api/prop-bridge
// with hard Pre-Trade Risk Guards, Dry-Run safety default, Kill-Switch, and step-by-step registration guides.

import { store } from './store.js';
import { scheduleDatabasePush } from './db.js';
import { mapSymbolForFirm } from './nostro_connect.js';

export const PROP_FIRM_ONBOARDING = [
  {
    id: 'ftmo',
    name: 'FTMO',
    recommendedConnector: 'metaapi',
    signupUrl: 'https://ftmo.com/en/',
    bridgeSignupUrl: 'https://app.metaapi.cloud/',
    recommendedAccount: 'FTMO Challenge · Swing Account · MetaTrader 5 (MT5)',
    challengeCost: '~$540 לתיק $100,000 (מוחזר במשיכה הראשונה)',
    payoutAndRules: {
      firstPayout: '14 יום קלנדריים מהעסקה הראשונה בחשבון ה-Funded (אין מינימום רווח, גם $100+ ניתן למשוך)',
      recurringPayout: 'כל 14 יום (או לפי בקשה — On-Demand לאחר 14 יום)',
      profitSplit: '80% לך (עולה ל-90% ב-Scaling Plan) + החזר מלא של דמי המבחן במשיכה הראשונה',
      payoutMethods: 'העברה בנקאית / Skrill / קריפטו (USDC/USDT)',
      serverReset: '00:00 CE(S)T (שעון פראג — 01:00 שעון ישראל)',
      watchOut: [
        'חובה לבחור חשבון Swing — בחשבון רגיל אסור להחזיק פוזיציות בסופ״ש ואסור לפתוח/לסגור עסקאות ±2 דקות מחדשות אדומות (CPI/NFP/FOMC).',
        'הפסד יומי (5%) מחושב כולל עסקאות פתוחות (Floating Equity) ועמלות/Swap — שים מגן ב-4.0%.',
        'שלב 1 + שלב 2 דורשים מינימום 4 ימי מסחר בכל שלב (גם אם הגעת ליעד ביום אחד, חייבים לפתוח עסקאות קטנות בעוד 3 ימים).',
      ],
    },
    registrationSteps: [
      'היכנס לאתר הרשמי של FTMO ופתח חשבון חינמי (ניתן להתחיל גם ב-Free Trial של 14 יום לבדיקת החיבור לפני שמשלמים!).',
      'בבחירת סוג החשבון בחר **FTMO Swing** ופלטפורמת **MetaTrader 5 (MT5)** — חשבון Swing מאפשר החזקת עסקאות בלילה, בסופ״ש ובזמן חדשות ללא פסילה.',
      'קבל במייל מ-FTMO את פרטי ה-MT5 שלך: מספר חשבון (Login), סיסמת מסחר (Password) ושם השרת (Server).',
      'פתח חשבון חינמי ב-MetaApi.cloud (מאפשר חיבור חשבון MT5 אחד בחינם/בעלות מינימלית), הוסף את חשבון ה-MT5 של FTMO והעתק את ה-**Auth Token** וה-**Account ID**.',
      'הדבק את ה-Token וה-Account ID בטופס החיבור הישיר כאן למטה ולחץ **"🔌 בדוק חיבור ושלוף יתרה חיה"**.',
    ],
  },
  {
    id: 'the5ers',
    name: 'The5ers',
    recommendedConnector: 'metaapi',
    signupUrl: 'https://the5ers.com/high-stakes/',
    bridgeSignupUrl: 'https://app.metaapi.cloud/',
    recommendedAccount: 'The5ers High Stakes 2-Step · MetaTrader 5 (MT5)',
    challengeCost: '~$495 לתיק $100,000 (או $39 לתיק $5,000 להתחלה)',
    payoutAndRules: {
      firstPayout: '14 יום קלנדריים מקבלת חשבון ה-Funded',
      recurringPayout: 'כל 14 יום',
      profitSplit: '80% לך (עולה עד 100% ב-Scaling) + החזר דמי מבחן במשיכה הראשונה',
      payoutMethods: 'Riseworks (Rise) / העברה בנקאית / קריפטו',
      serverReset: '00:00 GMT+2/+3 (זמן שרת MT5 — זהה לשעון ישראל)',
      watchOut: [
        'ב-High Stakes חובה להשלים לפחות 3 ימים רווחיים של +0.5% ומעלה בכל שלב מבחן.',
        'חובה לשים Stop-Loss על כל עסקה! פתיחת עסקאות בלי SL או סיכון מעל 2% בעסקה נחשבים להפרת ניהול סיכונים.',
        'אסור להשתמש בבוטים ציבוריים שנמכרים לאלפי סוחרים — רק אסטרטגיה אישית שלך (כמו הבוטים של Alta Capital).',
      ],
    },
    registrationSteps: [
      'הירשם לתוכנית **High Stakes 2-Step** באתר הרשמי של The5ers (ניתן להתחיל בתיק $5,000 ב-$39 כדי לאמת את הזרימה החיה בעלות נמוכה).',
      'קבל את פרטי ה-MetaTrader 5 (Login, Password, Server) מאזור הלקוחות של The5ers.',
      'חבר את חשבון ה-MT5 ב-MetaApi.cloud והעתק את ה-**Auth Token** ו-**Account ID** לטופס החיבור הישיר כאן למטה.',
      'השאר את המערכת במצב **Dry-Run** ל-24 שעות, ודא שהיתרה נמשכת בזמן אמת ושמגן ההפסד היומי מכוון ל-4.0% (מתחת ל-5% של החברה), ורק אז העבר ל-**LIVE ARMED**.',
    ],
  },
  {
    id: 'fundednext',
    name: 'FundedNext',
    recommendedConnector: 'metaapi',
    signupUrl: 'https://fundednext.com/stellar-challenge',
    bridgeSignupUrl: 'https://app.metaapi.cloud/',
    recommendedAccount: 'Stellar 2-Step Challenge · MetaTrader 5 (MT5)',
    challengeCost: '~$549 לתיק $100,000 (תמיכה מלאה ב-EA ובוטים)',
    payoutAndRules: {
      firstPayout: '21 יום מהעסקה הראשונה ב-Funded (משיכה שנייה ואילך כל 14 יום)',
      recurringPayout: 'כל 14 יום (התחייבות תשלום תוך 24 שעות)',
      profitSplit: '80% לך (עד 95% ב-Add-on) + 15% בונוס רווח משלב המבחן לאחר משיכה ראשונה',
      payoutMethods: 'Riseworks (Rise) / קריפטו (USDC/USDT) / העברה בנקאית',
      serverReset: '00:00 GMT+2/+3 (זמן שרת MT5)',
      watchOut: [
        'מינימום 5 ימי מסחר בכל שלב — אל תנסה לסיים מבחן ביום-יומיים.',
        'שים לב לחוק העקביות (Consistency) ולחדשות אדומות בשלב ה-Funded (ללא פתיחה/סגירה ±5 דקות מחדשות High-Impact).',
        'תמיכה מלאה ב-EA אישי, אבל HFT / ארביטראז׳ / העתקת עסקאות מאנשים אחרים פוסלים משיכה מיידית.',
      ],
    },
    registrationSteps: [
      'פתח חשבון באתר FundedNext ובחר **Stellar 2-Step** עם פלטפורמת **MetaTrader 5 (MT5)**.',
      'קבל את פרטי הגישה ל-MT5 וחבר אותם דרך MetaApi.cloud.',
      'הזן את ה-Token וה-Account ID כאן למטה, שייך את אחד הבוטים שעברו (`Nostro Pro · BTCUSDT 1d` או `NVDA 1h`), ובדוק חיבור.',
    ],
  },
  {
    id: 'topstep',
    name: 'Topstep',
    recommendedConnector: 'webhook',
    signupUrl: 'https://www.topstep.com/trading-combine/',
    bridgeSignupUrl: 'https://traderspost.io/',
    recommendedAccount: 'Trading Combine ($50K / $100K) · Tradovate / TopstepX',
    challengeCost: '$49–$99/חודש במנוי (ללא תשלום גדול מראש) + דמי הפעלה $149 במעבר ל-XFA',
    payoutAndRules: {
      firstPayout: 'אחרי 5 ימי מסחר רווחיים של $200+ בכל יום (לא חייבים להיות רצופים)',
      recurringPayout: 'כל 5 ימי מסחר רווחיים של $200+ — ניתן למשוך עד 50% מהיתרה (מקס׳ $5,000 למשיכה)',
      profitSplit: '100% על $10,000 הרווח הראשונים, ואח״כ 90% לך',
      payoutMethods: 'Wise / ACH / העברה בנקאית בינלאומית',
      serverReset: '17:00 CT (01:00 שעון ישראל) — סגירת פוזיציות חובה ב-15:10 CT (23:10 ישראל)!',
      watchOut: [
        'מלכודת המשיכה (קריטי!): במשיכה הראשונה קו ה-Trailing Drawdown מתאפס ל-$0. אם תמשוך יותר מדי, לא תישאר לך כרית להפסד אחד! השאר לפחות $2,000–$3,000 בחשבון.',
        'חובה Auto-Flatten לפני 15:10 CT (23:10 שעון ישראל) — החזקת חוזה עתידי דקה אחרי שורפת את החשבון אוטומטית.',
        'חוק עקביות 50% במבחן: יום אחד לא יכול להיות יותר מ-50% מיעד הרווח (בתיק $100K מקס׳ ~$3,000 רווח ביום).',
      ],
    },
    registrationSteps: [
      'פתח חשבון **Topstep Trading Combine** ובחר בפלטפורמת **Tradovate** או **TopstepX (ProjectX)**.',
      'פתח חשבון בגשר האוטומציה **TradersPost** (או **PickMyTrade**) וחבר אותו לחשבון ה-Tradovate/TopstepX שלך בקליק.',
      'צור אסטרטגיה ב-TradersPost (על חוזה Micro כגון `MES` ל-SPY) והעתק את כתובת ה-**Webhook URL**.',
      'בחר כאן למטה בסוג חיבור **HTTPS Webhook (TradersPost / PickMyTrade)**, הדבק את כתובת ה-Webhook, והפעל Auto-Flatten ב-15:05 CT.',
    ],
  },
  {
    id: 'apex',
    name: 'Apex Trader Funding',
    recommendedConnector: 'webhook',
    signupUrl: 'https://apextraderfunding.com/',
    bridgeSignupUrl: 'https://traderspost.io/',
    recommendedAccount: 'Apex 1-Step Evaluation · Tradovate (50K / 100K)',
    challengeCost: 'מבצעים קבועים ~$35–$50/חודש לתיק $50K/$100K + דמי הפעלה PA במעבר',
    payoutAndRules: {
      firstPayout: 'אחרי 8 ימי מסחר (מתוכם לפחות 5 ימים עם רווח $50+) + מעבר רף ה-Safety Net',
      recurringPayout: 'כל 8 ימי מסחר (עד $2,000–$2,500 למשיכה ב-3 המשיכות הראשונות, ללא תקרה מ-6 ואילך)',
      profitSplit: '100% על $25,000 הראשונים, ואח״כ 90% לך',
      payoutMethods: 'Plane / Wise / העברה בנקאית בינלאומית',
      serverReset: '18:00 ET (01:00 שעון ישראל) — חובה לסגור הכל עד 15:59 ET (22:59 ישראל)!',
      watchOut: [
        'Intraday Trailing Drawdown (המוקש הכי גדול ב-Apex!): הקו נגרר למעלה גם על רווח פתוח שלא מומש! אם עלית +$1,500 באמצע עסקה ונסגרת ב-0, הפסדת $1,500 מה-Drawdown.',
        'חוק עקביות 30% בשלב PA (ממומן): אף יום בודד לא יכול להוות מעל 30% מהרווח הכולל בעת בקשת משיכה — שים Daily Profit Cap.',
        'חובה Safety Net: במשיכות הראשונות חייבים להשאיר כרית מעל רף ה-Trailing ($2,600 בתיק $50K, $3,100 בתיק $100K).',
      ],
    },
    registrationSteps: [
      'הירשם באתר Apex Trader Funding ובחר **Tradovate Account** (מתחבר חלק לאוטומציית Webhooks).',
      'חבר את חשבון ה-Tradovate לגשר **TradersPost** או **PickMyTrade** והעתק את כתובת ה-**Webhook URL**.',
      'הדבק את ה-Webhook כאן למטה, שייך את הבוט `Nostro Pro · SPY` (ממופה ל-`MES`), וודא הגדרת Auto-Flatten לפני 15:55 ET וכלל עקביות 30%.',
    ],
  },
  {
    id: 'lucidtrading',
    name: 'Lucid Trading',
    recommendedConnector: 'webhook',
    signupUrl: 'https://lucidtrading.com/#plans',
    bridgeSignupUrl: 'https://support.lucidtrading.com/',
    recommendedAccount: 'LucidPro או LucidFlex $100K · פלטפורמת Tradovate (או NinjaTrader / TradingView)',
    challengeCost: 'חד-פעמי, ללא חיוב חודשי; המחיר מוצג בעמוד התוכניות (lucidtrading.com/#plans)',
    payoutAndRules: {
      firstPayout: 'LucidPro $100K: מינימום רווח $750 בין משיכות, לפחות 10 ימי מסחר, 5 ימים עם $250+ רווח, Consistency 40%, ויתרה מעל Buffer ($103,100). LucidFlex: 5 ימי רווח מינימליים + רווח נקי חיובי.',
      recurringPayout: 'הדרישות מתאפסות אחרי כל משיכה; מינימום משיכה $500',
      profitSplit: '90% לך / 10% ל-Lucid',
      payoutMethods: 'Dashboard → Payouts: Plaid (ארה״ב), WorkMarket by ADP (בנק/PayPal), קריפטו (BTC/ETH/LTC/USDT/USDC)',
      serverReset: 'יום מסחר 18:00 ET עד 16:45 ET (17:00–15:45 שעון ישראל); סגירה לפני סגירת החוזים',
      watchOut: [
        'Lucid מוכרת חוזים עתידיים CME בלבד — אין MT5 ואין CFD. חיבור MetaApi/MT5 לא עובד מול Lucid.',
        'LucidPro $100K: יעד $6,000, Max Loss $3,000 (נגרר EOD מה-High Water Mark), Daily Loss קבוע $1,800, בלי חוק עקביות במבחן.',
        'LucidFlex נותן לבחור ב-Checkout אם Daily Loss פעיל (Soft Breach — נעילה עד הסשן הבא) ו-Consistency 40% או 50% (בתוספת). Consistency חל רק על המבחן.',
        'חובה לסחור Micros (MES/MNQ/MGC/MCL) — מקסימום פוזיציה ב-$100K הוא 6 חוזי מיני או 60 מיקרו.',
        'לא מחזיקים פוזיציות מעבר לסגירת יום המסחר של CME; אין החזקת סופ״ש.',
      ],
    },
    registrationSteps: [
      'היכנס ל-lucidtrading.com/#plans, בחר תוכנית (LucidPro או LucidFlex) וגודל חשבון. במסך ה-Checkout של LucidFlex בחר Daily Loss Limit On/Off ו-Consistency 40%/50%.',
      'באותו Checkout בחר את הפלטפורמה: Tradovate / NinjaTrader / TradingView (ספק CQG) או פלטפורמת Rithmic (Quantower, Sierra Chart, ATAS, Tradesea, MotiveWave). Lucid אינה מציעה MT5.',
      'אחרי הרכישה החשבון נפתח אוטומטית (5–30 דקות). פרטי הכניסה מופיעים ב-Dashboard של Lucid תחת החשבונות שלך ובדוא״ל.',
      'לחיבור אוטומטי: אם בחרת Tradovate — חבר כאן את חשבון ה-Tradovate דרך "Tradovate REST" (Username, Password, CID, Secret; demo או live). אחרת חבר Webhook של TradersPost / PickMyTrade לחשבון ולחשבון ה-Lucid ב-Tradovate/TradingView.',
      'משיכה: Dashboard → Payouts → בחר שיטת תשלום (Plaid / WorkMarket / קריפטו) → הזן סכום מעל $500. בדוק את דרישות ה-Buffer והעקביות בעמוד ה-Help Center: support.lucidtrading.com.',
    ],
  },
  {
    id: 'blinkfunding',
    name: 'Blink Funding',
    recommendedConnector: 'webhook',
    signupUrl: 'https://blinkfunding.com/',
    bridgeSignupUrl: 'https://blinkfunding.com/',
    recommendedAccount: '2-Step Evaluation $100K · פלטפורמת cTrader או DXTrade או Match-Trader',
    challengeCost: '2-Step $100K: ~$550 חד-פעמי (1-Step $100K ~$850) · ללא חיוב חודשי',
    payoutAndRules: {
      firstPayout: 'משיכה ראשונה לפי דרישה מחשבון ה-Funded; אחר כך משיכה אחת כל 30 יום',
      recurringPayout: 'כל 30 יום',
      profitSplit: '75% לך כברירת מחדל (עד 90% בתוספת בתשלום)',
      payoutMethods: 'Deel (העברה בנקאית / ארנק דיגיטלי)',
      serverReset: 'הפסד יומי מחושב מהיתרה הסגורה של היום הקודם ומתאפס ב-17:00 EST',
      watchOut: [
        'Blink אינה מציעה MT5 — הפלטפורמות הן DXTrade / cTrader / Match-Trader. לכן חיבור MetaApi/MT5 כאן לא עובד מולה.',
        '2-Step: יעד 10% ואז 5%, הפסד יומי 4%, Drawdown קבוע 8%, מינוף עד 1:30 (קריפטו 2:1, מניות 5:1). 1-Step: יעד 10%, יומי 5%, נגרר 6%. 3-Step: 5% בשלושה שלבים, בלי מגבלת הפסד יומי, נגרר/קבוע 5%.',
        'Stop Loss חובה וכלל אי-פעילות: אין להשאיר חשבון בלי עסקה יותר מ-30 יום.',
        '⚠️ שקיפות: לפי התנאים של Blink, חשבון ה-Funded הוא נייר/וירטואלי (Notional) ולא כסף אמיתי שנמצא אצל ברוקר; החברה פועלת מול Prop Account Group ו-ThinkMarkets. שקול זאת לפני תשלום.',
      ],
    },
    registrationSteps: [
      'היכנס ל-blinkfunding.com ובחר Choose Evaluation Type (1-Step / 2-Step / 3-Step) וגודל חשבון. לרוב הבוטים כאן עדיף 2-Step ($100K ~$550) — הוא היחיד עם Drawdown קבוע.',
      'במסך ה-Checkout בחר פלטפורמה: cTrader, DXTrade או Match-Trader (אין MT5). פרטי הכניסה והדשבורד מגיעים ב-Dashboard (White-label של Prop Account).',
      'אין למערכת חיבור ביצוע ישיר ל-cTrader/DXTrade/Match-Trader. לשליחה אוטומטית נדרשת אינטגרציית Webhook שאתה מגדיר מול הפלטפורמה (ניתן להזין אותה כאן כ-Webhook), אחרת סחור ידנית לפי האותות.',
      'משיכה: חשבון Funded → בקשת משיכה אחרי שהרווח חיובי; לאחר המשיכה הראשונה בקשות נוספות כל 30 יום דרך Deel. בדוק את התנאים המעודכנים ב-blinkfunding.com לפני כל שלב.',
    ],
  },
];

// Concise, no-BS operational rules every Nostro trader MUST know before risking real challenge fees or requesting payouts
export const NOSTRO_NO_BS_RULES = [
  {
    icon: '💰',
    title: 'ימי משיכה ומלכודת הבאפר (אל תמשוך 100%!)',
    text: 'משיכה ראשונה נפתחת לרוב אחרי 14–21 יום (CFD) או 5–8 ימים רווחיים (חוזים). בחברות עם Trailing DD משיכת כל הרווח מאפסת את קו השריפה ל-$0 — תמיד השאר כרית של 3%–5% בחשבון כדי שיום הפסד אחד לא ישרוף אותך.',
  },
  {
    icon: '⏰',
    title: 'הפסד יומי = Equity פתוח + שעון שרת (לא שעון ישראל)',
    text: 'גם עסקה פתוחה שירדה לרגע שורפת את החשבון (Floating Equity), כולל עמלות ו-Swap. איפוס היום קורה לפי שרת החברה (לרוב 01:00 שעון ישראל). שים מגן יומי קשיח 1% מתחת למגבלת החברה (למשל 4% במקום 5%).',
  },
  {
    icon: '📰',
    title: 'חדשות אדומות, סופ״ש ומעבר יום (Rollover 00:00 ישראל)',
    text: 'ב-00:00 שעון ישראל (17:00 NY) הספרדים מתרחבים פי 5–10 ויכולים להעיף סטופים. בחשבון שאינו Swing אסור לפתוח/לסגור עסקאות ±2–5 דקות מחדשות CPI/NFP/FOMC או להחזיק בסופ״ש. בחוזים עתידיים חובה Auto-Flatten לפני נעילה.',
  },
  {
    icon: '⚖️',
    title: 'חוק עקביות (Consistency) — בלי "יום מכה"',
    text: 'בחלק מהחברות (Apex 30%, FundedNext 45%, Topstep 50%) יום אחד עם רווח ענק עוצר לך את המשיכה עד שתייצר עוד רווח בימים אחרים. עבוד בסיכון קבוע של 0.4%–0.65% לעסקה ואל תגדיל מינוף אחרי הפסד.',
  },
  {
    icon: '🚫',
    title: 'מה פוסל משיכה מיידית (קווים אדומים)',
    text: 'שימוש באותו בוט/סיגנל של זרים (Copy Trading חיצוני), HFT / ארביטראז׳ טיקים / Martingale / Grid, פתיחת עסקאות בלי Stop-Loss, או עסקאות של שניות בודדות (Tick Scalping). תמיד SL קשיח על השרת.',
  },
  {
    icon: '🪪',
    title: 'KYC, כתובת IP ומשיכת כסף בפועל',
    text: 'לפני קבלת חשבון Funded תתבקש לשלוח תעודה מזהה + הוכחת כתובת. פתח חשבון רק על שמך, אל תיתן לאף אחד להתחבר מ-IP אחר ואל תסחור עם VPN ציבורי. משיכות עוברות לרוב דרך Rise / Wise / בנק — שמור קבלות לצורכי מס.',
  },
];

export function ensurePropBridgeState(state = store.state) {
  if (!state.propBridge || typeof state.propBridge !== 'object') {
    state.propBridge = {
      firmId: 'ftmo',
      provider: 'metaapi', // 'metaapi' | 'webhook'
      metaApiToken: '',
      metaApiAccountId: '',
      metaApiRegion: 'london',
      webhookUrl: '',
      webhookSecret: '',
      assignedBotId: '',
      trialMode: true,            // Nested FTMO 14-day Free Trial Demo preset
      autoForwardSignals: true,   // Forward closed-bar signals from Nostro Room to bridge
      armed: false,               // STRICT SAFETY DEFAULT: Dry-Run until explicitly armed!
      maxRiskPerTradePct: 0.55,
      hardDailyLossPct: 4.0,
      lastConnectedAt: null,
      lastError: null,
      accountInfo: null,
      orderLog: [],
    };
  }
  if (typeof state.propBridge.trialMode !== 'boolean') state.propBridge.trialMode = true;
  if (typeof state.propBridge.autoForwardSignals !== 'boolean') state.propBridge.autoForwardSignals = true;
  if (!Array.isArray(state.propBridge.orderLog)) state.propBridge.orderLog = [];
  return state.propBridge;
}

export function activateFtmoFreeTrialPreset(state = store.state, botId = '') {
  const pb = ensurePropBridgeState(state);
  pb.firmId = 'ftmo';
  pb.provider = 'metaapi';
  pb.metaApiRegion = pb.metaApiRegion || 'london';
  pb.trialMode = true;
  pb.autoForwardSignals = true;
  pb.maxRiskPerTradePct = 0.55;
  pb.hardDailyLossPct = 4.0;
  if (botId) pb.assignedBotId = botId;
  store.save(true);
  scheduleDatabasePush(1000);
  return pb;
}

async function callPropBridgeApi(body) {
  const endpoints = ['/api/prop-bridge', 'http://localhost:8181/api/prop-bridge'];
  let lastErr = null;
  for (const ep of endpoints) {
    try {
      const res = await fetch(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  return { ok: false, error: lastErr?.message || 'שרת הגשר (/api/prop-bridge) אינו זמין כרגע' };
}

export async function testPropBridgeConnection(state = store.state) {
  const pb = ensurePropBridgeState(state);
  const res = await callPropBridgeApi({
    action: 'test',
    provider: pb.provider,
    token: pb.metaApiToken,
    accountId: pb.metaApiAccountId,
    region: pb.metaApiRegion || 'london',
    webhookUrl: pb.webhookUrl,
    webhookSecret: pb.webhookSecret,
  });

  if (res.ok) {
    pb.lastConnectedAt = Date.now();
    pb.lastError = null;
    pb.accountInfo = res.accountInfo || pb.accountInfo;
    store.log('ok', 'גשר נוסטרו חי', `חיבור אומת בהצלחה (${pb.provider} · ${pb.accountInfo?.broker || pb.firmId})`);
  } else {
    pb.lastError = res.error || 'החיבור נכשל';
    store.log('warn', 'גשר נוסטרו חי', `בדיקת חיבור נכשלה: ${pb.lastError}`);
  }
  store.save(true);
  scheduleDatabasePush(1000);
  return res;
}

export async function dispatchPropBridgeOrder({ bot, side = 'BUY', entryPrice, stopLoss, takeProfit, forceDryRun = false, state = store.state } = {}) {
  const pb = ensurePropBridgeState(state);
  const isDryRun = forceDryRun || !pb.armed;

  // Hard Pre-Trade Prop-Firm Safety Gate
  if (!stopLoss || !Number.isFinite(Number(stopLoss)) || Number(stopLoss) <= 0) {
    return { ok: false, error: 'נחסם ע״י מגן הסיכונים: אסור לשלוח פקודת נוסטרו ללא Stop Loss קשיח' };
  }
  const riskPct = Math.min(1.0, Math.max(0.1, Number(pb.maxRiskPerTradePct) || 0.65));
  const accountEquity = Number(pb.accountInfo?.equity || pb.accountInfo?.balance || state.nostro?.rules?.accountSize || 100000);
  const riskUsd = +(accountEquity * (riskPct / 100)).toFixed(2);
  const brokerSymbol = mapSymbolForFirm(bot?.symbol || 'BTCUSDT', pb.firmId).split(' ')[0];
  const stopDist = Math.abs((Number(entryPrice) || 100) - Number(stopLoss));
  const estVolume = stopDist > 0 ? Math.max(0.01, +(riskUsd / (stopDist * 10)).toFixed(2)) : 0.01;

  const res = await callPropBridgeApi({
    action: 'order',
    provider: pb.provider,
    token: pb.metaApiToken,
    accountId: pb.metaApiAccountId,
    region: pb.metaApiRegion || 'london',
    webhookUrl: pb.webhookUrl,
    webhookSecret: pb.webhookSecret,
    dryRun: isDryRun,
    order: {
      symbol: brokerSymbol,
      side,
      volume: Math.min(5, estVolume),
      riskUsd,
      stopLoss: Number(stopLoss),
      takeProfit: takeProfit ? Number(takeProfit) : undefined,
      comment: `Alta_${bot?.id?.slice(-10) || 'Nostro'}`,
    },
  });

  const entry = {
    id: `ord_${Date.now().toString(36)}`,
    at: Date.now(),
    firmId: pb.firmId,
    provider: pb.provider,
    symbol: brokerSymbol,
    side,
    stopLoss: Number(stopLoss),
    takeProfit: takeProfit ? Number(takeProfit) : null,
    riskUsd,
    dryRun: isDryRun,
    ok: !!res.ok,
    message: res.message || res.error || (res.ok ? 'נשלח לברוקר בהצלחה' : 'נכשל'),
  };
  pb.orderLog.unshift(entry);
  if (pb.orderLog.length > 40) pb.orderLog.length = 40;
  store.save(true);
  scheduleDatabasePush(1000);
  return { ...res, logEntry: entry };
}

export async function emergencyFlattenPropAccount(state = store.state) {
  const pb = ensurePropBridgeState(state);
  const res = await callPropBridgeApi({
    action: 'close_all',
    provider: pb.provider,
    token: pb.metaApiToken,
    accountId: pb.metaApiAccountId,
    region: pb.metaApiRegion || 'london',
    webhookUrl: pb.webhookUrl,
    webhookSecret: pb.webhookSecret,
    dryRun: !pb.armed,
  });
  pb.orderLog.unshift({
    id: `kill_${Date.now().toString(36)}`,
    at: Date.now(),
    firmId: pb.firmId,
    provider: pb.provider,
    symbol: 'ALL',
    side: 'KILL_SWITCH',
    dryRun: !pb.armed,
    ok: !!res.ok,
    message: res.message || res.error || `נסגרו ${res.closedCount ?? 0} פוזיציות`,
  });
  store.log('warn', 'Kill-Switch נוסטרו', `הופעל Kill-Switch על חשבון ${pb.firmId} (${!pb.armed ? 'Dry-Run' : 'LIVE'})`);
  store.save(true);
  scheduleDatabasePush(1000);
  return res;
}
