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
    recommendedAccount: 'FTMO Challenge 2-Step · Swing Account · MetaTrader 5 (MT5)',
    challengeCost: '~€439 לתיק $100,000 (2-Step, לפי טבלת ההשוואה הרשמית; משתנה במבצעים — לבדוק ב-Checkout)',
    payoutAndRules: {
      firstPayout: 'ניתן לבקש משיכה מהיום ה-14 מהעסקה הראשונה בחשבון ה-Funded (אין מינימום רווח)',
      recurringPayout: 'לפי בקשה (On-Demand) לאחר שהיום ה-14 עבר',
      profitSplit: '80% לך ב-2-Step (עד 90% ב-Scaling Plan / Premium); במסלול 1-Step החלוקה 90%',
      payoutMethods: 'אמצעי המשיכה מוצגים באזור האישי של FTMO Trader (אימות KYC + בחירת אמצעי תשלום)',
      serverReset: '00:00 CE(S)T (שעון פראג — 01:00 שעון ישראל)',
      watchOut: [
        'חובה לבחור חשבון Swing — בחשבון רגיל אסור להחזיק פוזיציות בסופ״ש ואסור לפתוח/לסגור עסקאות ±2 דקות מחדשות אדומות (CPI/NFP/FOMC). Swing קיים רק במסלול 2-Step (לא ב-1-Step).',
        'הפסד יומי (5%) מחושב כולל עסקאות פתוחות (Floating Equity) ועמלות/Swap — שים מגן ב-4.0%.',
        'שלב 1 + שלב 2 דורשים מינימום 4 ימי מסחר בכל שלב (גם אם הגעת ליעד ביום אחד, חייבים לפתוח עסקאות קטנות בעוד 3 ימים).',
        'קיים גם מסלול FTMO 1-Step: יעד 10%, הפסד יומי 3%, Total Loss 10% נגרר EOD, Consistency 50% — בלי חשבון Swing.',
        'תושבי ארה״ב מנותבים על ידי FTMO ל-FTMO OANDA.',
      ],
    },
    registrationSteps: [
      'היכנס ל-ftmo.com/en → "Challenges" ובחר את כרטיס **FTMO Challenge: 2-Step**. (אפשר сначала להתחיל ב-Free Trial של 14 יום לבדיקת החיבור לפני שמשלמים.)',
      'במסך הבחירה בחר גודל $100,000, סוג חשבון **Swing** ופלטפורמה **MetaTrader 5** (אפשר גם cTrader / DXtrade). Swing מאפשר החזקת עסקאות בלילה, בסופ״ש ובזמן חדשות.',
      'קבל במייל מ-FTMO את פרטי ה-MT5 שלך: מספר חשבון (Login), סיסמת מסחר (Password) ושם השרת (Server).',
      'פתח חשבון ב-MetaApi.cloud, הוסף את חשבון ה-MT5 של FTMO והעתק את ה-**Auth Token** וה-**Account ID**.',
      'הדבק את ה-Token וה-Account ID בטופס החיבור הישיר כאן למטה ולחץ **"🔌 בדוק חיבור ושלוף יתרה חיה"**.',
    ],
  },
  {
    id: 'the5ers',
    name: 'The5ers',
    recommendedConnector: 'metaapi',
    signupUrl: 'https://the5ers.com/high-stakes/',
    bridgeSignupUrl: 'https://app.metaapi.cloud/',
    recommendedAccount: 'The5ers High Stakes 2-Step (tier New) · MetaTrader 5 Hedge',
    challengeCost: '~$149 לתיק $100,000 (tier New: יעד 10%/5%); tier Classic ~$179 (יעד 8%/5%) — לבדוק ב-Checkout',
    payoutAndRules: {
      firstPayout: '14 יום אחרי הפעלת חשבון ה-Pro (Funded); מינימום רווח $500 ותקרת משיכה $4,000 למחזור ב-$100K',
      recurringPayout: 'כל 14 יום',
      profitSplit: '80% לך החל מ-$100K (עולה 85% / 90% / 100% ב-Scaling לפי גודל החשבון)',
      payoutMethods: 'Rise / העברה בנקאית / קריפטו (עמלה 3.5%; תקרת קריפטו $1,500)% — או Hub Credits',
      serverReset: '00:00 זמן שרת MT5 (GMT+2 חורף / GMT+3 קיץ)',
      watchOut: [
        'חובה לפחות 3 ימים רווחיים של +0.5% ומעלה (כלומר $500 ב-$100K) בכל שלב מבחן.',
        'הפסד יומי: FAQ הרשמי של High Stakes מציין 3% מהיתרה/אקוויטי הגבוהים של היום הקודם; טבלת עמוד High Stakes מציגה 5%. המערכת מחשבת לפי 3% הקשיח — לבדוק את החוק ב-Checkout.',
        'חובה Stop-Loss על כל עסקה; אסור copy-trading של סיגנלים של אחרים, tick scalping או ארביטראז׳ lateness. EA אישי עם קוד מקור מותר.',
        'ב-Pro חל חוק עקביות 50%.',
      ],
    },
    registrationSteps: [
      'היכנס ל-the5ers.com → "High Stakes" ובחר 2-Step, גודל $100,000 ו-tier (New או Classic — בדוק את היעד והמחיר ב-Checkout).',
      'במסך בחירת הפלטפורמה בחר **MetaTrader 5 Hedge**.',
      'קבל את פרטי ה-MetaTrader 5 (Login, Password, Server) מאזור הלקוחות של The5ers.',
      'חבר את חשבון ה-MT5 ב-MetaApi.cloud והעתק את ה-**Auth Token** ו-**Account ID** לטופס החיבור הישיר כאן למטה.',
      'השאר את המערכת במצב **Dry-Run** ל-24 שעות, ודא שהיתרה נמשכת בזמן אמת ושמגן ההפסד היומי מכוון ל-2.4% (מתחת ל-3% של החברה), ורק אז העבר ל-**LIVE ARMED**.',
    ],
  },
  {
    id: 'fundednext',
    name: 'FundedNext',
    recommendedConnector: 'metaapi',
    signupUrl: 'https://fundednext.com/cfds/stellar-2-step',
    bridgeSignupUrl: 'https://app.metaapi.cloud/',
    recommendedAccount: 'Stellar 2-Step · MetaTrader 5 · חשבון קטן מ-$50K אם רוצים EA (ב-$100K מסחר ידני בלבד)',
    challengeCost: '~$549.99 לתיק $100,000 (Stellar 2-Step; זול יותר בגדלים קטנים). שים לב: EA אסור בחשבון $50K ומעלה!',
    payoutAndRules: {
      firstPayout: '21 יום מהפעלת חשבון FundedNext (מסלול ברירת מחדל 21 יום); משיכות נוספות כל 14 יום. קיים גם מסלול 3-day (60%) ו-On-Demand (90%, דורש צמיחה 2% ועקביות 40%)',
      recurringPayout: 'כל 14 יום (אישור תוך 24 שעות)',
      profitSplit: '80% לך (עד 90% ב-Scaling, 95% עם Lifetime Reward add-on)',
      payoutMethods: 'USDT / USDC / Confirmo / RiseWorks / העברה בנקאית / כרטיס',
      serverReset: '00:00 זמן שרת (GMT+2 חורף / GMT+3 קיץ)',
      watchOut: [
        'קריטי: FundedNext אוסרת EA ובוטים בחשבונות $50K ומעלה — ב-$100K מסחר ידני בלבד. EA אישי מותר רק בחשבון קטן מ-$50K.',
        'מינימום 5 ימי מסחר נפרדים בכל שלב — אל תנסה לסיים מבחן ביום-יומיים.',
        'במסלול 21 יום אין חוק עקביות; Quick Strike 30% לעסקאות שנפתחו ונסגרו בתוך 30 שניות. במסלול On-Demand יש 40% Best Day.',
        'חדשות מותרות במבחן וב-Funded, אבל ב-Funded עסקאות ±5 דקות מחדשות High-Impact מקבלות רק 40% מהרווח (הפסד נספר במלואו).',
        'HFT / ארביטראז׳ / העתקת עסקאות מאחרים פוסלים משיכה מיידית.',
      ],
    },
    registrationSteps: [
      'היכנס ל-fundednext.com/cfds/stellar-2-step ובחר **Stellar 2-Step** עם פלטפורמת **MetaTrader 5** (או cTrader / Match-Trader). לסחר עם EA אישי בחר חשבון קטן מ-$50K; ב-$100K אין EA.',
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
    recommendedAccount: 'Trading Combine $100K · TopstepX (חובה ל-Combine חדש)',
    challengeCost: '$99/חודש Standard + $149 הפעלה חד-פעמית ל-XFA, או $149/חודש No Activation Fee (ל-$100K). $50K: $49/ $95 לחודש',
    payoutAndRules: {
      firstPayout: 'מסלול Standard: 5 ימי מסחר רווחיים של $150+ כל אחד; מסלול Consistency: 3 ימי מסחר + עקביות 40%. מינימום בקשת משיכה $125',
      recurringPayout: 'מתוך Dashboard → Payouts; עד 50% מהיתרה, תקרה $3,000 (Standard) / $4,000 (Consistency) ב-$100K',
      profitSplit: '90% לך / 10% ל-Topstep (חריג 100% על $10,000 הראשונים חל רק על חשבונות שנרשמו ל-Dashboard החדש לפני 12.1.2026)',
      payoutMethods: 'מוצג באזור ה-Payouts של Topstep (ACH / העברה בנקאית / Wise וכו׳)',
      serverReset: 'סגירת פוזיציות חובה עד 15:10 CT (23:10 שעון ישראל); הסשן הבא מתחיל ב-17:00 CT',
      watchOut: [
        'מבחן Combine חדש נפתח כיום רק ב-TopstepX. חשבונות Tradovate / NinjaTrader / TradingView קיימים רק ללקוחות ותיקים — אל תניח שאפשר לפתוח Combine חדש ב-Tradovate.',
        'מגבלת ההפסד (MLL) $3,000 ב-$100K נגררת EOD לפי יתרת סגירה, מתחילה ב-$97,000, ועוצרת יום מסחר שלם אם נוגעים בה (גם ב-Equity פתוח). פסילה = Reset בתשלום.',
        'Daily Loss Limit הוא אופציונלי ($2,000 ב-$100K) — אם לא הפעלת אותו, אין הגנה יומית מהחברה; עדיין שים מגן פנימי.',
        'חוק עקביות Combine: 55% — יום הטוב ביותר לא יעלה על 55% מיעד הרווח ($3,300 ב-$100K). חריגה מעלה את יעד הרווח.',
        'אוטומציה: Topstep תומכת ב-API Access של TopstepX (אישי/צד-שלישי, ללא HFT). אינטגרציית TradersPost/PickMyTrade מול TopstepX לא אומתה רשמית — בדוק ב-TopstepX API.',
      ],
    },
    registrationSteps: [
      'היכנס ל-topstep.com/trading-combine, בחר גודל ($50K או $100K) ומסלול תשלום (Standard או No Activation Fee), ושלם.',
      'בחר פלטפורמה **TopstepX** (הפלטפורמה היחידה ל-Combine חדש).',
      'חיבור אוטומטי: הפעל **TopstepX API Access** מחשבון TopstepX (Settings → API Access) וחבר לפי התיעוד של Topstep; לחלופין סחור ידנית לפי האותות.',
      'הגדר Auto-Flatten ב-15:05 CT (לפני 15:10 CT) ואכוף את מגבלת ה-$3,000 MLL ואת יעד העקביות 55%.',
      'למשיכה: Topstep Dashboard → Payouts → בחר מסלול (Standard / Consistency) והגש בקשה (מינימום $125).',
    ],
  },
  {
    id: 'apex',
    name: 'Apex Trader Funding',
    recommendedConnector: 'webhook',
    signupUrl: 'https://apextraderfunding.com/#products',
    bridgeSignupUrl: 'https://apextraderfunding.com/help-center/getting-started/prohibited-activities',
    recommendedAccount: 'Evaluation: Intraday Trail או EOD Trail · Tradovate / Rithmic / WealthCharts',
    challengeCost: 'רכישה חד-פעמית ל-30 יום (לא מנוי חודשי); המחיר מוצג ב-Product Selector באתר — לבדוק ב-Checkout. הפעלת PA בתשלום חד-פעמי תוך 7 יום',
    payoutAndRules: {
      firstPayout: '5 ימי זכאות (Intraday: $250+ ליום ב-$100K; EOD: $300+ ליום) + עקביות 50%, אחרי שהחשבון מעל Safety Net ($103,100) ויתרה מינימלית $103,600 לכל בקשה',
      recurringPayout: 'עד 6 משיכות ב-PA; מינימום משיכה $500; תקרות ב-$100K: Intraday $2,000/$2,500/$3,000/$3,000/$4,000/$4,000 · EOD $2,000/$2,500/$2,500/$3,000/$4,000/$4,000',
      profitSplit: '100% מהסכום המאושר בחשבונות Intraday/EOD PA החדשים',
      payoutMethods: 'מוצג בבקשת המשיכה ב-Dashboard',
      serverReset: 'סגירת פוזיציות חובה לפני 16:59 ET (23:59 שעון ישראל); DLL (אם קיים) מתאפס ב-18:00 ET',
      watchOut: [
        'קריטי: Apex אוסרת לפי Prohibited Activities שימוש באלגוריתמים / בוטים / אוטומציה. לכן Apex אינה מסומנת כמוכנה לבוטים — אל תחבר אליה בוט אוטומטי.',
        'מסלולים חדשים: Intraday Trail (נגרר בזמן אמת כולל רווח פתוח, ללא DLL במבחן) ו-EOD Trail (נגרר EOD, DLL של $1,500 ב-$100K במבחן, ללא חוק עקביות במבחן). חשבונות Legacy נפרדים עם חוקים אחרים.',
        'ב-$100K: יעד $6,000, Max Drawdown $3,000; Safety Net $103,100; יתרה מינימלית לבקשת משיכה $103,600.',
        'סגור כל פוזיציה לפני 16:59 ET — החזקה מעבר לסגירה מפרה את הכללים.',
      ],
    },
    registrationSteps: [
      'היכנס ל-apextraderfunding.com/#products, בחר Intraday Trail או EOD Trail, גודל ($50K / $100K) וספק פלטפורמה (Tradovate / Rithmic / WealthCharts) — שים לב שמסלולי Legacy נפרדים.',
      'אחרי מעבר המבחן הפעל את חשבון ה-PA תוך 7 יום (תשלום חד-פעמי).',
      'למשיכה: Dashboard → Account Details → בחר את חשבון ה-PA → Payout tab → Request Payout.',
      'אין להשתמש בבוטים/אוטומציה בחשבון Apex לפי הכללים — סחר ידני בלבד.',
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
    text: 'בחלק מהחברות (Apex PA 50%, Topstep Combine 55%, FundedNext On-Demand 40%, LucidPro 40%) יום אחד עם רווח ענק עוצר לך את המשיכה עד שתייצר עוד רווח בימים אחרים. עבוד בסיכון קבוע של 0.4%–0.65% לעסקה ואל תגדיל מינוף אחרי הפסד.',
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
