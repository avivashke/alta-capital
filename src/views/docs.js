import { mount, h, commandBlock, notice, tag, toast } from '../ui.js';
import { store } from '../store.js';
import { BROKER_TYPES, getAllBrokerStatuses } from '../broker_router.js';
import { PROP_FIRM_ONBOARDING, NOSTRO_NO_BS_RULES, ensurePropBridgeState } from '../prop_bridge.js';
import { LLM_PROVIDERS } from '../config.js';
import { dbState } from '../db.js';

let bridgeStatus = null;
let testingBridges = false;

function card(title, subtitle, body, extraStyle = {}) {
  return h('div', { class: 'card', style: { marginBottom: '14px', ...extraStyle } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: title }),
        subtitle ? h('div', { class: 'card-sub', text: subtitle }) : null,
      ),
    ),
    body,
  );
}

function stepItem(numStr, title, body) {
  return h('div', {
    style: {
      padding: '10px 12px',
      borderRadius: '8px',
      background: 'rgba(15, 23, 42, 0.72)',
      border: '1px solid var(--line-soft)',
      marginBottom: '8px',
    },
  },
    h('div', { style: { fontWeight: 700, fontSize: '13.5px', marginBottom: '4px', color: '#f8fafc' }, text: `${numStr}. ${title}` }),
    typeof body === 'string' ? h('div', { class: 'small muted', text: body }) : body,
  );
}

async function pingLiveBridges(ui) {
  if (testingBridges) return;
  testingBridges = true;
  ui?.rerender?.();
  const testEndpoint = async (url, payload) => {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await r.json().catch(() => ({}));
      // A 400 validation JSON response proves the live bridge route is mounted & validating safely
      return { reachable: r.status !== 404 && r.status < 500, status: r.status, msg: data.error || data.message || 'OK' };
    } catch (err) {
      return { reachable: false, status: 0, msg: err?.message || 'network-error' };
    }
  };
  const [broker, prop, health] = await Promise.all([
    testEndpoint('/api/broker-bridge', { brokerId: 'alpaca', action: 'test' }),
    testEndpoint('/api/prop-bridge', { provider: 'metaapi', action: 'test' }),
    fetch('/api/health').then((r) => r.json()).catch(() => null),
  ]);
  bridgeStatus = { at: Date.now(), broker, prop, health };
  testingBridges = false;
  toast(
    broker.reachable && prop.reachable
      ? 'תשתית הגשרים החיים (/api/broker-bridge + /api/prop-bridge) זמינה ופעילה!'
      : 'חלק מנקודות הגשר אינן זמינות בדומיין זה — בדוק פריסה או שרת בסיס.',
    broker.reachable && prop.reachable ? 'ok' : 'warn',
  );
  ui?.rerender?.();
}

export function renderDocs(root, ui) {
  const brokers = getAllBrokerStatuses(store.state);
  const propBridge = ensurePropBridgeState(store.state);
  const connectedBrokers = brokers.filter((b) => b.connected).length;
  const armedBrokers = brokers.filter((b) => b.armed).length;

  mount(root,
    // Header
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Live Execution Infrastructure · Real Brokers · Prop Firms · 24/7 Base Server' }),
        h('h1', { text: '📖 מדריך חיבור לחשבונות אמת, ברוקרים ונוסטרו' }),
        h('p', { text: 'המדריך המלא והעדכני לחיבור Alta Capital לתיקי אמת (IBKR, Alpaca, Binance, Bybit), לחברות נוסטרו (FTMO, The5ers, FundedNext, Lucid Trading, Blink Funding, Topstep, Apex), וניהול שרת הבסיס 24/7 עם Intel Arc GPU + Ollama.' }),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-primary', disabled: testingBridges, onclick: () => pingLiveBridges(ui) }, testingBridges ? '⏳ בודק גשרים…' : '🔌 בדוק תקינות תשתית גשרים חיים'),
        h('button', { class: 'btn', onclick: () => ui?.go?.('bots') }, '🚦 פתח חיבורי ברוקרים'),
        h('button', { class: 'btn', onclick: () => ui?.go?.('nostro') }, '🏆 פתח חיבור נוסטרו'),
      ),
    ),

    // Live Infrastructure Readiness Banner
    h('div', { class: 'card', style: { marginBottom: '14px', borderColor: 'rgba(56, 189, 248, 0.45)', background: 'rgba(14, 24, 38, 0.94)' } },
      h('div', { class: 'card-head', style: { marginBottom: '10px' } },
        h('div', {},
          h('h2', { text: '🔌 סטטוס תשתית גשרים חיים' }),
          h('div', { class: 'card-sub', text: 'בדיקת זמינות בזמן אמת של /api/broker-bridge ו-/api/prop-bridge מול השרת הפעיל' }),
        ),
      ),
      h('div', { class: 'grid cols-4', style: { gap: '10px' } },
        h('div', { class: 'metric' },
          h('span', { text: 'גשר ברוקרים רגיל (/api/broker-bridge)' }),
          h('b', { class: (bridgeStatus?.broker?.reachable ? 'green' : 'mono'), text: bridgeStatus ? (bridgeStatus.broker.reachable ? `✅ פעיל (HTTP ${bridgeStatus.broker.status})` : '❌ לא זמין') : 'לחץ "בדוק תקינות"' }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'גשר נוסטרו חי (/api/prop-bridge)' }),
          h('b', { class: (bridgeStatus?.prop?.reachable ? 'green' : 'mono'), text: bridgeStatus ? (bridgeStatus.prop.reachable ? `✅ פעיל (HTTP ${bridgeStatus.prop.status})` : '❌ לא זמין') : 'לחץ "בדוק תקינות"' }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'ברוקרים מחוברים / חמושים' }),
          h('b', { class: 'mono', text: `${connectedBrokers} מחוברים · ${armedBrokers} חמושים` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'מצב גשר נוסטרו' }),
          h('b', { class: (propBridge.armed ? 'green' : 'gold') + ' mono', text: propBridge.armed ? 'LIVE חמוש' : 'Dry-Run מוגן' }),
        ),
      ),
      h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: 'אבטחה: מפתחות API אינם נשמרים לעולם על השרת או ב-GitHub. הגשרים (/api/broker-bridge ו-/api/prop-bridge) פועלים כ-Stateless Proxy מאומת עם חובת Stop-Loss, נעילת Kill-Switch ו-Dry-Run כברירת מחדל.' }),
    ),

    // =========================================================================
    // TRACK A: REGULAR LIVE BROKERS (PERSONAL CAPITAL)
    // =========================================================================
    card(
      '🏦 מסלול A — חיבור לחשבון ברוקר אמיתי (מניות, תעודות סל וקריפטו)',
      'התשתית המובנית תומכת ב-Alpaca, Bybit v5, Binance, Interactive Brokers (IBKR) ו-Polymarket — תמיד מתחילים ב-Paper/Testnet',
      h('div', {},
        h('div', { class: 'grid cols-2', style: { gap: '12px', marginBottom: '12px' } },
          // Alpaca
          h('div', { class: 'card', style: { padding: '12px', background: 'rgba(10, 17, 29, 0.9)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { text: '🦙 Alpaca Markets (מניות ארה״ב + ETFs · ללא עמלה)' }),
              tag('REST v2 · Bracket SL/TP', 'live'),
            ),
            stepItem('1', 'יצירת מפתחות Paper (חינם)', 'הירשם ב-app.alpaca.markets → עבור למצב Paper Trading → API Keys → Generate New Key. שמור את API Key ID ו-Secret Key.'),
            stepItem('2', 'חיבור ובדיקת חשבון ב-Alta Capital', 'כנס ללשונית "בוטים, כשירות וברוקרים" → תת-טאב "🔌 חיבור ברוקרים" → בחר Alpaca (Paper) → הזן מפתחות → לחץ "בדוק חיבור" וודא שמופיעה יתרת החשבון.'),
            stepItem('3', 'שיוך בוטים ומעבר ל-Live', 'שייך רק בוטים שעברו QUALIFIED_LIVE, הרץ 14 יום Paper, ורק לאחר התאמת ביצועים החלף למפתחות Live והפעל Armed.'),
          ),

          // Bybit & Binance
          h('div', { class: 'card', style: { padding: '12px', background: 'rgba(10, 17, 29, 0.9)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { text: '🟡 Binance & ⚫ Bybit v5 (קריפטו Spot / Linear)' }),
              tag('HMAC-SHA256 · SL קשיח', 'live'),
            ),
            stepItem('1', 'יצירת API Key מאובטח (חוקי ברזל)', 'ב-Bybit/Binance → API Management → צור System-generated Key. סמן מסחר Spot/Contract בלבד. ⚠️ חובה להשאיר "Enable Withdrawals" כבוי לחלוטין!'),
            stepItem('2', 'הרצת Testnet לפני כסף אמת', 'התחל ב-testnet.bybit.com או testnet.binance.vision כדי לוודא חתימת HMAC, גודל פוזיציה וסטופ-לוס אוטומטי.'),
            stepItem('3', 'הגבלת IP וחימוש הדרגתי', 'הזן IP Whitelist, בחר סיכון 0.5%–1.0% לעסקה בשבועיים הראשונים, ובדוק שכפתור Kill-Switch סוגר מיד פוזיציות בדיקה.'),
          ),

          // Interactive Brokers (IBKR)
          h('div', { class: 'card', style: { padding: '12px', background: 'rgba(10, 17, 29, 0.9)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { text: '🏛️ Interactive Brokers (IBKR · מניות, חוזים, זהב, מט״ח)' }),
              tag('Client Portal Gateway / TWS', 'opt'),
            ),
            stepItem('1', 'מצאת חשבון ה-Paper (Activity) ב-Client Portal', 'התחבר ל-Client Portal של IBKR (ndcdyn.interactivebrokers.com/sso/Login) עם חשבון ה-Live. לחץ על אייקון "Head & Shoulders" בפינה הימנית העליונה → Settings → תחת Account Configuration בחר Paper Trading Account. שם מופיעים Paper Trading Username, Paper Trading Account Number (מתחיל ב-DU) ואפשרות Reset Paper Trading Password.'),
            stepItem('2', 'התקנה והפעלת Client Portal Gateway', 'התקן Java (בדוק java -version). הורד את clientportal.gw.zip מעמוד ה-Web API של IBKR, חלץ, פתח טרמינל בתיקיית clientportal.gw והרץ bin\\run.bat root\\conf.yaml (ב-Windows). השאר את החלון פתוח.'),
            stepItem('3', 'התחברות ל-Gateway', 'פתח בדפדפן https://localhost:5000, התחבר עם ה-Paper Trading Username והסיסמה (לא עם ה-Live username), אשר שהסטטוס Connected. אם אתה משתמש ב-TWS במקום Gateway: File/Edit → Global Configuration → API → Settings → סמן Enable ActiveX and Socket Clients, בטל Read-Only API, פורט 7497 ל-Paper / 7496 ל-Live.'),
            stepItem('4', 'הזנה ב-Alta Capital ובדיקה', 'בלשונית "בוטים, כשירות וברוקרים" → Interactive Brokers → Gateway URL https://localhost:5000 (או https://127.0.0.1:5000) ו-Account ID (DUxxxxxxx לנייר / Uxxxxxxx לחי) → "בדוק חיבור". אשר מעבר ל-Uxxxxxxx רק אחרי 14 ימי Paper תקינים.'),
          ),

          // Quick jump card
          h('div', { class: 'card', style: { padding: '12px', background: 'rgba(10, 17, 29, 0.9)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { text: '📋 סטטוס ברוקרים זמינים במערכת' }),
              tag(`${Object.values(BROKER_TYPES).length} חיבורים`, 'live'),
            ),
            h('ul', { class: 'list-clean', style: { marginBottom: '10px' } },
              ...Object.values(BROKER_TYPES).map((bt) => {
                const st = brokers.find((b) => b.id === bt.id);
                const icon = bt.track === 'nostro' ? '🏆' : bt.track === 'paper' ? '🧪' : '🏦';
                const mkts = Array.isArray(bt.supportedKinds) ? bt.supportedKinds.join('/') : (bt.connector || '');
                return h('li', {},
                  h('span', { class: 'bul', text: icon }),
                  h('span', { class: 'grow', text: `${bt.name} (${mkts}) — ${st?.connected ? (st.armed ? '🟢 חמוש חי' : '🔵 מחובר Dry-Run') : '⚪ ממתין להגדרה'}` }),
                );
              }),
            ),
            h('button', { class: 'btn btn-sm btn-primary', onclick: () => ui?.go?.('bots') }, 'פתח לוח חיבורי ברוקרים ←'),
          ),
        ),
      ),
    ),

    // =========================================================================
    // TRACK B: PROP FIRMS / NOSTRO LIVE CONNECTION
    // =========================================================================
    card(
      '🏆 מסלול B — חיבור לחברות נוסטרו (FTMO · The5ers · FundedNext · Lucid Trading · Blink Funding · Topstep · Apex)',
      'מסלולי ביצוע: MetaApi Cloud עבור MT5 (FTMO/The5ers/FundedNext בחשבון קטן מ-$50K) · Tradovate REST או Webhook עבור Lucid · TopstepX API/Topstep (חוזים) · Webhook או ידני ל-Blink (ללא MT5) · Apex — ידני בלבד (אוטומציה אסורה לפי כללי Apex)',
      h('div', {},
        notice('כלל ברזל לפני תשלום דמי מבחן: הפעל קודם 14 יום ב-FTMO Free Trial חינמי או The5ers Demo, וודא 0 הפרות DD יומי, ורק אז שלם על מבחן $100K!', 'blue'),
        h('div', { class: 'grid cols-2', style: { gap: '12px', marginTop: '12px' } },
          // MT5 + MetaApi
          h('div', { class: 'card', style: { padding: '12px', background: 'rgba(10, 17, 29, 0.9)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { text: '⚡ מסלול MT5 + MetaApi (FTMO · The5ers · FundedNext)' }),
              tag('אוטומטי מלא 24/7', 'live'),
            ),
            stepItem('1', 'פתיחת חשבון MT5 (רצוי FTMO Swing / The5ers High Stakes)', 'בחר חשבון Swing כדי לאפשר החזקת עסקאות 4h/1d בסופ״ש ובאירועי חדשות בלי הפרת חוקים.'),
            stepItem('2', 'חיבור MT5 ל-MetaApi.cloud', 'הירשם ב-app.metaapi.cloud → הוסף את חשבון ה-MT5 שלך (Login, Password, Server) → העתק את Auth Token, Account ID ו-Region (לרוב london או new-york).'),
            stepItem('3', 'הזנה ב-Alta Capital ובדיקת Dry-Run', 'עבור ללשונית "נוסטרו וחיבור חי" → "🔌 חיבור חי ו-Free Trial" → בחר MetaApi → הזן פרטים → לחץ "בדוק חיבור" ושלח פקודת Dry-Run לבדיקת סימול ו-Stop-Loss.'),
            stepItem('4', 'חימוש עם בלם יומי 4.0%', 'המערכת עוצרת אוטומטית ב-4.0% הפסד יומי (FTMO: 5%, FundedNext: 5%) או 2.4% (The5ers High Stakes: 3% לפי ה-FAQ) וכוללת כפתור חירום Flatten All. שים לב: FundedNext אוסרת EA בחשבונות $50K ומעלה; ב-$100K מסחר ידני בלבד.'),
            stepItem('⚠️', 'Lucid Trading — חוזים עתידיים בלבד (ללא MT5)', 'Lucid אינה מציעה MT5 או CFD, ולכן MetaApi לא עובד מולה. חשבון $100K LucidPro: יעד $6,000, Max Loss $3,000 נגרר EOD, Daily Loss $1,800, 90% חלוקת רווח. פלטפורמות: Tradovate / NinjaTrader / TradingView (CQG) או Rithmic. חבר דרך Tradovate REST או Webhook; משיכה ב-Dashboard → Payouts.'),
            stepItem('⚠️', 'Blink Funding — CFD על cTrader / DXTrade / Match-Trader (ללא MT5)', '2-Step: יעד 10% ואז 5%, יומי 4%, Drawdown קבוע 8%, חלוקת רווח 75%. אין למערכת חיבור ביצוע ישיר לפלטפורמות האלה — Webhook מותאם או מסחר ידני. לפי תנאי Blink חשבון ה-Funded הוא וירטואלי (Notional) — בדוק לפני תשלום.'),
            stepItem('⚠️', 'FundedNext — EA רק מתחת ל-$50K', 'Stellar 2-Step $100K (~$549.99): יעד 8%/5%, יומי 5%, כולל 10%, 5 ימי מסחר בכל שלב, ללא חוק עקביות במסלול 21 יום. משיכה ראשונה אחרי 21 יום ואז כל 14 יום, חלוקה 80%–95%. FundedNext אוסרת EA בחשבונות $50K ומעלה — לסחר עם בוט בחר חשבון קטן מ-$50K.'),
            stepItem('⚠️', 'The5ers — לבדוק tier ב-Checkout', 'High Stakes 2-Step $100K: tier New (~$149, יעד 10%/5%) או Classic (~$179, יעד 8%/5%); יומי 3% לפי ה-FAQ (טבלת העמוד מציגה 5%), כולל 10%, 3 ימים רווחיים +0.5%, ללא עקביות במבחן; משיכה ראשונה אחרי 14 יום מה-Pro ואז כל 14 יום ($500 מינ׳, תקרה $4,000 למחזור), חלוקה 80%–100% ב-Scaling.'),
          ),

          // Futures (Topstep / Apex)
          h('div', { class: 'card', style: { padding: '12px', background: 'rgba(10, 17, 29, 0.9)' } },
            h('div', { class: 'row between', style: { marginBottom: '6px' } },
              h('strong', { text: '📊 מסלול חוזים עתידיים (TopstepX · Lucid · Tradovate)' }),
              tag('API / Tradovate REST / Webhook', 'opt'),
            ),
            stepItem('1', 'בחירת פלטפורמה לפי הפירמה', 'Topstep: Combine חדש נפתח רק ב-TopstepX (אוטומציה דרך TopstepX API Access; סגירה עד 15:10 CT, MLL $3,000 נגרר EOD, עקביות 55%). Lucid: Tradovate / NinjaTrader / TradingView (CQG) או Rithmic; חיבור Tradovate REST או Webhook. Apex: מסלולי Intraday Trail / EOD Trail — אסור בוט/אלגוריתם לפי הכללים, סחר ידני בלבד.'),
            stepItem('2', 'הגדרת Auto-Flatten לפני סגירת יום', '⚠️ חובה בחוזים: סגירה אוטומטית לפני 15:10 CT ב-Topstep/Lucid, ולפני 16:59 ET ב-Apex (ידני).'),
            stepItem('3', 'הזנת Webhook URL ו-Secret ב-Alta Capital', 'בלשונית "נוסטרו וחיבור חי" → בחר Webhook (או Tradovate REST ל-Lucid) → הדבק את ה-URL (HTTPS חיצוני תקני) → הרץ בדיקת Dry-Run לפני הפעלת Live.'),
          ),
        ),

        // Compact Firm Onboarding Matrix from live PROP_FIRM_ONBOARDING
        h('div', { class: 'table-wrap', style: { marginTop: '12px' } },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'חברת נוסטרו' }),
              h('th', { text: 'מסלול מומלץ' }),
              h('th', { text: 'סוג חיבור' }),
              h('th', { text: 'עלות מבחן' }),
              h('th', { text: 'כלל קריטי' }),
              h('th', { text: 'קישור' }),
            )),
            h('tbody', {}, (PROP_FIRM_ONBOARDING || []).map((f) => h('tr', {},
              h('td', { style: { fontWeight: 700 }, text: f.name }),
              h('td', { class: 'tiny', text: f.recommendedAccount || '—' }),
              h('td', {}, tag(f.recommendedConnector === 'metaapi' ? 'MT5 · MetaApi' : 'Tradovate · Webhook', f.recommendedConnector === 'metaapi' ? 'live' : 'opt')),
              h('td', { class: 'mono tiny', text: f.challengeCost || '—' }),
              h('td', { class: 'tiny muted', text: f.payoutAndRules?.watchOut?.[0] || f.payoutAndRules?.firstPayout || '—' }),
              h('td', {}, h('a', { href: f.signupUrl, target: '_blank', rel: 'noopener noreferrer', class: 'btn-link', text: 'אתר רשמי ↗' })),
            ))),
          ),
        ),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
          h('button', { class: 'btn btn-sm btn-primary', onclick: () => ui?.go?.('nostro') }, 'פתח מרכז נוסטרו ונבחרת Alpha Squad ←'),
        ),
      ),
    ),

    // =========================================================================
    // PRE-FLIGHT SAFETY CHECKLIST (6 MANDATORY GATES)
    // =========================================================================
    card(
      '🛡️ רשימת בדיקה קשיחה לפני מעבר לכסף אמת (Pre-Flight Safety Checklist)',
      'אסור לחמש חשבון אמת לפני שכל 6 השערים הבאים מסומנים בירוק',
      h('div', {},
        h('div', { class: 'grid cols-2', style: { gap: '8px', marginBottom: '10px' } },
          ...(NOSTRO_NO_BS_RULES || []).map((rule) =>
            h('div', {
              style: { padding: '10px 12px', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.3)', fontSize: '12.5px' },
            },
              h('div', { style: { fontWeight: 700, marginBottom: '4px', color: '#f8fafc' }, text: `${rule.icon || '✔'} ${rule.title || ''}` }),
              h('div', { class: 'tiny muted', text: rule.text || String(rule) }),
            )
          ),
        ),
        notice('לעולם אל תפעיל 15m/1h בנוסטרו או בתיק הראשי — המחקר שלנו הוכיח שטווחי 4h ו-1d בלבד שורדים עלויות חיכוך, החלקה ומרווחי ברוקר לאורך שנים.', 'bad'),
      ),
    ),

    // =========================================================================
    // BASE SERVER 24/7 + INTEL ARC GPU + OLLAMA + CLOUDFLARE WORKERS
    // =========================================================================
    card(
      '🖥️ תשתית שרת הבסיס 24/7 (ASUS Windows + Intel Arc GPU + Ollama + Cloudflare)',
      'איך המערכת רצה ברציפות 24/7 גם כשהדפדפן סגור — כולל מאיץ AI מקומי בחינם',
      h('div', {},
        h('div', { class: 'grid cols-3', style: { gap: '8px', marginBottom: '12px' } },
          h('div', { class: 'metric' }, h('span', { text: 'שרת בסיס מקומי' }), h('b', { class: dbState.baseServerConnected ? 'green' : 'mono', text: dbState.baseServerConnected ? 'מחובר · localhost:8181' : 'Cloudflare Edge 24/7' })),
          h('div', { class: 'metric' }, h('span', { text: 'AI מקומי (Intel Arc GPU)' }), h('b', { class: 'mono', text: bridgeStatus?.health?.ollama?.ok ? `Ollama 100% GPU (${bridgeStatus.health.ollama.activeModel || 'qwen3:4b-instruct-2507-q4_K_M'})` : 'Ollama · 127.0.0.1:11434' })),
          h('div', { class: 'metric' }, h('span', { text: 'ספקי AI נתמכים בבריכה' }), h('b', { class: 'mono', text: `${Object.keys(LLM_PROVIDERS).length} ספקים + Ollama` })),
        ),
        stepItem('1', 'בדיקת בריאות שרת הבסיס וה-GPU המקומי', commandBlock('Invoke-RestMethod http://127.0.0.1:8181/api/health | ConvertTo-Json -Depth 4')),
        stepItem('2', 'בדיקת משימות Windows 24/7 (AltaOllamaServe + AltaCapitalBaseServer)', commandBlock('Get-ScheduledTask -TaskName AltaOllamaServe,AltaCapitalBaseServer | Select-Object TaskName,State')),
        stepItem('3', 'בדיקת מודל על Intel Arc GPU (100% GPU Offload)', commandBlock('ollama ps')),
        stepItem('4', 'סנכרון מיידי של התיקים ובוטים מול Cloudflare D1', commandBlock('Invoke-RestMethod -Method Post https://alta-capital.avivashke95.workers.dev/api/hub-sync | ConvertTo-Json')),
      ),
    ),
  );
}
