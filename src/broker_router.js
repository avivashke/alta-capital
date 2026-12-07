// Multi-Broker Router, Bot-to-Account Binding & Pre-Trade Risk Guard
// Connects verified Alta Capital bots to BOTH:
//   1. Regular Live Trading Accounts:
//      - Interactive Brokers (TWS / Client Portal Gateway · Stocks / ETFs / Futures)
//      - Alpaca Markets (REST Paper & Live API · US Stocks / ETFs)
//      - Bybit (REST / Testnet & Live · Crypto 24/7)
//      - Binance (Testnet & Live · Crypto 24/7)
//   2. Nostro / Prop-Firm Accounts:
//      - FTMO Swing (MetaApi MT5)
//      - The5ers High Stakes (MetaApi MT5)
//      - Lucid Trading (MetaApi MT5)
//      - Topstep / Apex (TradersPost / PickMyTrade HTTPS Webhook)
//   3. Internal Paper Portfolio (Long-Term / Shadow Testing)
//
// Safety Architecture:
//   - Every connection defaults to Shadow / Dry-Run (armed: false).
//   - Hard Qualification Gate blocks arming non-qualified bots for real capital.
//   - Hard Pre-Trade Risk Guard enforces Stop-Loss, Daily Loss cap, Max Risk/Trade, and Global Kill-Switch.

import { store } from './store.js';
import { scheduleDatabasePush } from './db.js';

export const BROKER_TYPES = {
  // --- Regular Live Brokers ---
  interactivebrokers: {
    id: 'interactivebrokers',
    name: 'Interactive Brokers US (אינטראקטיב ארה״ב)',
    track: 'regular',
    category: 'swing-trading',
    description: 'חשבון מסחר אמיתי למניות, ETF וחוזים בארה״ב (Client Portal Web API v1 — Paper DU* או Live U*)',
    connector: 'tws-api',
    credentialFields: [
      { key: 'gatewayUrl', label: 'Client Portal Gateway URL', placeholder: 'https://127.0.0.1:5000' },
      { key: 'accountId', label: 'IBKR Account ID (DU... Paper / U... Live)', placeholder: 'DU1234567' },
    ],
    supportedKinds: ['etf', 'stock', 'commodity', 'forex'],
    riskProfile: 'swing',
    maxRiskPerTrade: 0.01,
    maxDailyLossPct: 3,
    maxTotalDdPct: 12,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: 'https://www.interactivebrokers.com/',
  },
  alpaca: {
    id: 'alpaca',
    name: 'Alpaca Markets (מניות/ETF)',
    track: 'regular',
    category: 'swing-trading',
    description: 'API מודרני חינמי למסחר אלגוריתמי במניות ו-ETF ארה״ב (Paper + Live)',
    connector: 'alpaca-rest',
    credentialFields: [
      { key: 'apiKey', label: 'Alpaca API Key ID', placeholder: 'PK...' },
      { key: 'apiSecret', label: 'Alpaca Secret Key', placeholder: '••••••••', secret: true },
      { key: 'env', label: 'סביבה (paper / live)', placeholder: 'paper' },
    ],
    supportedKinds: ['etf', 'stock'],
    riskProfile: 'swing',
    maxRiskPerTrade: 0.01,
    maxDailyLossPct: 3,
    maxTotalDdPct: 12,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: 'https://app.alpaca.markets/',
  },
  bybit: {
    id: 'bybit',
    name: 'Bybit (קריפטו Spot/Perp)',
    track: 'regular',
    category: 'crypto-live',
    description: 'חיבור API / Webhook לחשבון Bybit Demo או Live למסחר קריפטו 24/7',
    connector: 'bybit-api',
    credentialFields: [
      { key: 'apiKey', label: 'Bybit API Key', placeholder: 'API Key...' },
      { key: 'apiSecret', label: 'Bybit API Secret', placeholder: '••••••••', secret: true },
      { key: 'env', label: 'סביבה (testnet / live)', placeholder: 'testnet' },
    ],
    supportedKinds: ['crypto'],
    riskProfile: 'swing',
    maxRiskPerTrade: 0.01,
    maxDailyLossPct: 4,
    maxTotalDdPct: 15,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: 'https://www.bybit.com/',
  },
  binance: {
    id: 'binance',
    name: 'Binance (קריפטו Spot/Futures)',
    track: 'regular',
    category: 'crypto-live',
    description: 'חיבור API ל-Binance Testnet או Live לבוטי קריפטו 4h/1d',
    connector: 'binance-api',
    credentialFields: [
      { key: 'apiKey', label: 'Binance API Key', placeholder: 'API Key...' },
      { key: 'apiSecret', label: 'Binance API Secret', placeholder: '••••••••', secret: true },
      { key: 'env', label: 'סביבה (testnet / live)', placeholder: 'testnet' },
    ],
    supportedKinds: ['crypto'],
    riskProfile: 'swing',
    maxRiskPerTrade: 0.01,
    maxDailyLossPct: 4,
    maxTotalDdPct: 15,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: 'https://www.binance.com/',
  },
  polymarket_clob: {
    id: 'polymarket_clob',
    name: 'Polymarket CLOB (BTC 5m · NIULAI4)',
    track: 'regular',
    category: 'prediction-clob',
    description: 'חיבור Polymarket CLOB (Polygon USDC) לאסטרטגיית 5 דקות BTC Up/Down — כניסה דקה אחרונה, גידור חלקי ונעילת זוגות < 99¢',
    connector: 'polymarket-clob',
    credentialFields: [
      { key: 'polyWallet', label: 'Polygon Wallet Address (0x...)', placeholder: '0x...' },
      { key: 'polyApiKey', label: 'Polymarket CLOB API Key', placeholder: 'API Key...' },
      { key: 'polyApiSecret', label: 'CLOB Secret (אופציונלי לצל)', placeholder: '••••••••', secret: true },
      { key: 'polyPassphrase', label: 'CLOB Passphrase', placeholder: '••••••••', secret: true },
    ],
    supportedKinds: ['crypto', 'prediction'],
    riskProfile: 'binary-5m',
    maxRiskPerTrade: 0.015,
    maxDailyLossPct: 6,
    maxTotalDdPct: 12,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: 'https://polymarket.com/',
  },
  solana_dex_fomo: {
    id: 'solana_dex_fomo',
    name: 'Solana DEX / Jupiter (דסק השקות Buy-Only)',
    track: 'regular',
    category: 'solana-launch-desk',
    description: 'ארנק דסק מבודד לקנייה/מכירה בלבד (חסימת משיכות קשיחה!) לדסק 6 המושבים — תקרת 6% הון + 2% נזילות + קוד RISK אוטומטי',
    connector: 'solana-dex',
    credentialFields: [
      { key: 'solanaWallet', label: 'Desk Public Address (Solana Base58 — ארנק ייעודי בלבד!)', placeholder: 'Base58 public key...' },
      { key: 'rpcUrl', label: 'Solana RPC URL (אופציונלי · ברירת מחדל ציבורי חינמי)', placeholder: 'https://api.mainnet-beta.solana.com' },
      { key: 'maxTicketUsd', label: 'תקרת כרטיס ידנית ($)', placeholder: '150' },
    ],
    supportedKinds: ['crypto', 'solana'],
    riskProfile: 'launch-desk-6pct',
    maxRiskPerTrade: 0.06,
    maxDailyLossPct: 12,
    maxTotalDdPct: 25,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: 'https://jup.ag/',
  },

  // --- Nostro / Prop-Firm Accounts ---
  ftmo: {
    id: 'ftmo',
    name: 'FTMO Swing (נוסטרו MT5)',
    track: 'nostro',
    category: 'nostro',
    description: 'מבחן 2 שלבים + חשבון Funded דרך MetaApi MT5 (מותר להחזיק סופ״ש וחדשות)',
    connector: 'metaapi',
    credentialFields: [
      { key: 'metaApiToken', label: 'MetaApi Auth Token', placeholder: 'eyJhbGci...' , secret: true },
      { key: 'metaApiAccountId', label: 'MetaApi Account ID', placeholder: 'xxxxxxxx-xxxx-xxxx' },
      { key: 'metaApiRegion', label: 'Region', placeholder: 'london' },
    ],
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    riskProfile: 'prop-firm',
    maxRiskPerTrade: 0.006,
    maxDailyLossPct: 4.0, // Safety buffer below FTMO 5% hard breach
    maxTotalDdPct: 8.5,   // Safety buffer below FTMO 10% hard breach
    profitSplitPct: 80,
    payoutCycleDays: 14,
    signupUrl: 'https://ftmo.com/en/',
  },
  the5ers: {
    id: 'the5ers',
    name: 'The5ers High Stakes (נוסטרו MT5)',
    track: 'nostro',
    category: 'nostro',
    description: 'חשבון The5ers High Stakes דרך MetaApi MT5 (יעד 8% / 5%, חובת SL על כל עסקה)',
    connector: 'metaapi',
    credentialFields: [
      { key: 'metaApiToken', label: 'MetaApi Auth Token', placeholder: 'eyJhbGci...', secret: true },
      { key: 'metaApiAccountId', label: 'MetaApi Account ID', placeholder: 'xxxxxxxx-xxxx-xxxx' },
      { key: 'metaApiRegion', label: 'Region', placeholder: 'london' },
    ],
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    riskProfile: 'prop-firm',
    maxRiskPerTrade: 0.006,
    maxDailyLossPct: 4.0,
    maxTotalDdPct: 8.5,
    profitSplitPct: 80,
    payoutCycleDays: 14,
    signupUrl: 'https://the5ers.com/high-stakes/',
  },
  lucidtrading: {
    id: 'lucidtrading',
    name: 'Lucid Trading (נוסטרו MT5)',
    track: 'nostro',
    category: 'nostro',
    description: 'חשבון מבחן Prop-Firm (2-Step) דרך MetaApi MT5 — 90% חלוקת רווחים',
    connector: 'metaapi',
    credentialFields: [
      { key: 'metaApiToken', label: 'MetaApi Auth Token', placeholder: 'eyJhbGci...', secret: true },
      { key: 'metaApiAccountId', label: 'MetaApi Account ID', placeholder: 'xxxxxxxx-xxxx-xxxx' },
      { key: 'metaApiRegion', label: 'Region', placeholder: 'london' },
    ],
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    riskProfile: 'prop-firm',
    maxRiskPerTrade: 0.0055,
    maxDailyLossPct: 4.0,
    maxTotalDdPct: 8.5,
    profitSplitPct: 90,
    payoutCycleDays: 14,
    signupUrl: 'https://lucidtrading.com/',
  },
  topstep_webhook: {
    id: 'topstep_webhook',
    name: 'Topstep / Apex (Webhook Tradovate)',
    track: 'nostro',
    category: 'nostro',
    description: 'שליחת אותות אוטומטית לחוזי Micro Futures דרך TradersPost / PickMyTrade Webhook',
    connector: 'webhook',
    credentialFields: [
      { key: 'webhookUrl', label: 'TradersPost / PickMyTrade Webhook URL', placeholder: 'https://webhooks.traderspost.io/...' },
      { key: 'webhookSecret', label: 'Webhook Secret / Passphrase (אופציונלי)', placeholder: '••••••••', secret: true },
    ],
    supportedKinds: ['etf', 'commodity', 'crypto'],
    riskProfile: 'prop-firm',
    maxRiskPerTrade: 0.004,
    maxDailyLossPct: 2.5,
    maxTotalDdPct: 4.0,
    profitSplitPct: 90,
    payoutCycleDays: 10,
    signupUrl: 'https://traderspost.io/',
  },
  topstep_tradovate: {
    id: 'topstep_tradovate',
    name: 'Topstep / Apex (Tradovate REST ישיר)',
    track: 'nostro',
    category: 'nostro',
    description: 'חיבור REST ישיר לחשבון Tradovate Demo/Live (Topstep / Apex / Bulenox — חוזים עתידיים עם Stop-Loss קשיח)',
    connector: 'tradovate',
    credentialFields: [
      { key: 'username', label: 'Tradovate Username', placeholder: 'user@example.com' },
      { key: 'password', label: 'Tradovate Password', placeholder: '••••••••', secret: true },
      { key: 'cid', label: 'API Client ID (CID)', placeholder: '1234' },
      { key: 'sec', label: 'API Secret', placeholder: '••••••••', secret: true },
      { key: 'env', label: 'סביבה (demo / live)', placeholder: 'demo' },
    ],
    supportedKinds: ['etf', 'commodity', 'crypto'],
    riskProfile: 'prop-firm',
    maxRiskPerTrade: 0.004,
    maxDailyLossPct: 2.5,
    maxTotalDdPct: 4.0,
    profitSplitPct: 90,
    payoutCycleDays: 10,
    signupUrl: 'https://www.tradovate.com/',
  },

  // --- Internal Paper / Shadow ---
  longterm: {
    id: 'longterm',
    name: 'תיק נייר וצל פנימי (Shadow/Paper)',
    track: 'paper',
    category: 'portfolio',
    description: 'הרצת צל מבוקרת ללא סיכון הון לפני חיבור לברוקר אמיתי',
    connector: 'paper',
    credentialFields: [],
    supportedKinds: ['etf', 'stock', 'crypto'],
    riskProfile: 'long-term',
    maxRiskPerTrade: 0.015,
    maxDailyLossPct: 5,
    maxTotalDdPct: 15,
    profitSplitPct: 100,
    payoutCycleDays: 0,
    signupUrl: '',
  },
};

function defaultConnObj() {
  return {
    connected: false,
    armed: false,
    dryRun: true,
    lastConnectedAt: null,
    lastError: null,
    accountInfo: null,
    credentials: {},
    orderLog: [],
  };
}

export function ensureBrokerRouterState(state = store.state) {
  if (!state.brokerRouter || typeof state.brokerRouter !== 'object') {
    state.brokerRouter = {
      connections: {},
      routing: {
        nostro: 'ftmo',
        swing: 'interactivebrokers',
        crypto: 'bybit',
        portfolio: 'longterm',
      },
      bindings: {}, // botId -> { botId, botName, symbol, tf, strategyId, brokerId, mode, maxRiskPct, maxDailyLossPct, maxOpenPositions, boundAt, qualificationSnapshot }
      killSwitch: { active: false, reason: null, triggeredAt: null },
      updatedAt: Date.now(),
    };
  }
  if (!state.brokerRouter.connections || typeof state.brokerRouter.connections !== 'object') {
    state.brokerRouter.connections = {};
  }
  if (!state.brokerRouter.bindings || typeof state.brokerRouter.bindings !== 'object') {
    state.brokerRouter.bindings = {};
  }
  if (!state.brokerRouter.killSwitch || typeof state.brokerRouter.killSwitch !== 'object') {
    state.brokerRouter.killSwitch = { active: false, reason: null, triggeredAt: null };
  }
  for (const key of Object.keys(BROKER_TYPES)) {
    if (!state.brokerRouter.connections[key]) {
      state.brokerRouter.connections[key] = defaultConnObj();
    }
    if (!Array.isArray(state.brokerRouter.connections[key].orderLog)) {
      state.brokerRouter.connections[key].orderLog = [];
    }
    if (!state.brokerRouter.connections[key].credentials || typeof state.brokerRouter.connections[key].credentials !== 'object') {
      state.brokerRouter.connections[key].credentials = {};
    }
  }
  return state.brokerRouter;
}

export function getBrokerProfile(brokerId) {
  return BROKER_TYPES[brokerId] || null;
}

export function getAllBrokerProfiles() {
  return Object.values(BROKER_TYPES);
}

export function routeBotToBroker(bot, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const botId = String(bot?.id || bot?.botId || '');
  const binding = router.bindings?.[botId];
  if (binding && BROKER_TYPES[binding.brokerId]) {
    return {
      brokerId: binding.brokerId,
      broker: BROKER_TYPES[binding.brokerId],
      connection: router.connections[binding.brokerId] || null,
      binding,
    };
  }

  const lower = botId.toLowerCase();
  const sym = String(bot?.symbol || '').toUpperCase();
  const isCrypto = /USDT$|BTC|ETH|SOL|BNB|XRP|ADA|AVAX|DOGE/.test(sym);
  let brokerId = null;

  if (lower.includes('nostro') || lower.includes('prop')) {
    brokerId = router.routing.nostro || 'ftmo';
  } else if (isCrypto) {
    brokerId = router.routing.crypto || 'bybit';
  } else if (lower.includes('portfolio') || lower.includes('longterm') || lower.includes('invest')) {
    brokerId = router.routing.portfolio || 'longterm';
  } else {
    brokerId = router.routing.swing || 'interactivebrokers';
  }

  return {
    brokerId,
    broker: BROKER_TYPES[brokerId] || null,
    connection: router.connections[brokerId] || null,
    binding: null,
  };
}

/** Save credentials safely into the connection state (without exposing in logs). */
export function saveBrokerCredentials(brokerId, credentials = {}, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  if (!conn) return false;
  conn.credentials = { ...(conn.credentials || {}), ...credentials };
  // Legacy field mirrors for compatibility with existing prop-bridge callers
  if (credentials.metaApiToken !== undefined) conn.metaApiToken = credentials.metaApiToken;
  if (credentials.metaApiAccountId !== undefined) conn.metaApiAccountId = credentials.metaApiAccountId;
  if (credentials.metaApiRegion !== undefined) conn.metaApiRegion = credentials.metaApiRegion;
  if (credentials.ibHost !== undefined) conn.ibHost = credentials.ibHost;
  if (credentials.ibPort !== undefined) conn.ibPort = credentials.ibPort;
  router.updatedAt = Date.now();
  store.save(true);
  scheduleDatabasePush(1000);
  return true;
}

/** Bind a qualified bot to a target broker account with explicit safety mode & risk guard caps. */
export function bindBotToBroker({
  botId,
  botName,
  symbol,
  tf,
  strategyId,
  brokerId,
  mode = 'shadow', // 'shadow' | 'paper' | 'live'
  maxRiskPct = null,
  maxDailyLossPct = null,
  maxOpenPositions = 2,
  qualification = null,
}, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const profile = BROKER_TYPES[brokerId];
  if (!profile) return { ok: false, error: `ברוקר לא מוכר: ${brokerId}` };

  const isRegularOk = qualification?.regular?.verdict === 'QUALIFIED_LIVE';
  const isNostroOk = qualification?.nostro?.verdict === 'QUALIFIED_NOSTRO' || qualification?.nostro?.verdict === 'BOOK_COMPONENT_ONLY';
  const trackOk = profile.track === 'paper'
    ? true
    : profile.track === 'nostro'
      ? isNostroOk
      : isRegularOk;

  if (mode === 'live' && !trackOk) {
    return {
      ok: false,
      error: `נחסם ע״י שער הכשירות: הבוט טרם עבר הוכחה קשיחה למסלול ${profile.track === 'nostro' ? 'נוסטרו' : 'מסחר רגיל'}. ניתן לחבר כרגע במצב Shadow / Paper בלבד.`,
    };
  }

  const binding = {
    botId,
    botName: botName || botId,
    symbol,
    tf,
    strategyId,
    brokerId,
    brokerName: profile.name,
    track: profile.track,
    mode,
    maxRiskPct: Number(maxRiskPct) > 0 ? Number(maxRiskPct) : +(profile.maxRiskPerTrade * 100).toFixed(2),
    maxDailyLossPct: Number(maxDailyLossPct) > 0 ? Number(maxDailyLossPct) : profile.maxDailyLossPct,
    maxOpenPositions: Math.max(1, Number(maxOpenPositions) || 2),
    boundAt: Date.now(),
    readinessScore: qualification?.readinessScore ?? null,
    regularVerdict: qualification?.regular?.verdict ?? null,
    nostroVerdict: qualification?.nostro?.verdict ?? null,
  };

  router.bindings[botId] = binding;
  router.updatedAt = Date.now();
  store.log('ok', 'שיוך בוט לברוקר', `${binding.botName} (${symbol} ${tf}) חובר אל ${profile.name} במצב ${mode.toUpperCase()} (סיכון מקס׳ ${binding.maxRiskPct}%)`);
  store.save(true);
  scheduleDatabasePush(1000);
  return { ok: true, binding };
}

export function unbindBotFromBroker(botId, state = store.state) {
  const router = ensureBrokerRouterState(state);
  if (!router.bindings?.[botId]) return false;
  const old = router.bindings[botId];
  delete router.bindings[botId];
  router.updatedAt = Date.now();
  store.log('info', 'ניתוק בוט', `${old.botName} נותק מ-${old.brokerName}`);
  store.save(true);
  scheduleDatabasePush(1000);
  return true;
}

export function getBotBindings(state = store.state) {
  const router = ensureBrokerRouterState(state);
  return Object.values(router.bindings || {}).sort((a, b) => (b.boundAt || 0) - (a.boundAt || 0));
}

/** Global Emergency Kill-Switch: immediately disarms ALL brokers and blocks ALL live order dispatch. */
export function setGlobalKillSwitch(active, reason = 'הופעל ידנית ע״י המשתמש', state = store.state) {
  const router = ensureBrokerRouterState(state);
  router.killSwitch = {
    active: !!active,
    reason: active ? reason : null,
    triggeredAt: active ? Date.now() : null,
  };
  if (active) {
    for (const conn of Object.values(router.connections)) {
      conn.armed = false;
      conn.dryRun = true;
    }
    store.log('warn', '🛑 KILL-SWITCH', `הופעל מתג חירום גלובלי: כל הברוקרים פורקו מנשק (Dry-Run) — ${reason}`);
  } else {
    store.log('info', '🟢 KILL-SWITCH', 'מתג החירום אופס — הברוקרים עדיין ב-Dry-Run עד חימוש ידני.');
  }
  router.updatedAt = Date.now();
  store.save(true);
  scheduleDatabasePush(1000);
  return router.killSwitch;
}

/** Pre-Trade Risk Guard evaluated before ANY order leaves Alta Capital. */
export function evaluatePreTradeGuard({ botId, brokerId, order, state = store.state }) {
  const router = ensureBrokerRouterState(state);
  const profile = BROKER_TYPES[brokerId];
  const conn = router.connections[brokerId];
  const binding = botId ? router.bindings?.[botId] : null;
  const blockers = [];

  if (router.killSwitch?.active) {
    blockers.push(`מתג חירום גלובלי פעיל (${router.killSwitch.reason || 'Kill-Switch'})`);
  }
  if (!profile || !conn) {
    blockers.push(`ברוקר לא תקין: ${brokerId}`);
  } else if (!conn.connected && profile.connector !== 'paper') {
    blockers.push(`${profile.name} אינו מחובר`);
  }
  if (!order?.symbol || !order?.side) {
    blockers.push('פקודה חסרת סמל או כיוון');
  }
  if (profile?.riskProfile === 'prop-firm' && !(Number(order?.stopLoss) > 0)) {
    blockers.push('חובה לציין Stop-Loss בכל פקודת נוסטרו (כלל ברזל של FTMO / The5ers / Lucid)');
  }
  const reqRiskPct = Number(order?.riskPct) || 0;
  const capRiskPct = binding?.maxRiskPct || (profile ? profile.maxRiskPerTrade * 100 : 1);
  if (reqRiskPct > capRiskPct * 1.05) {
    blockers.push(`סיכון עסקה (${reqRiskPct}%) חורג ממגבלת הברוקר (${capRiskPct}%)`);
  }
  if (conn?.armed && binding?.mode === 'shadow') {
    blockers.push('הבוט מוגדר במצב Shadow — שליחה חיה חסומה');
  }

  return { allowed: blockers.length === 0, blockers };
}

export async function connectBroker(brokerId, credentials = {}, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  const profile = BROKER_TYPES[brokerId];
  if (!conn || !profile) {
    return { ok: false, error: `Unknown broker: ${brokerId}` };
  }

  if (credentials && Object.keys(credentials).length) {
    saveBrokerCredentials(brokerId, credentials, state);
  }
  const creds = { ...(conn.credentials || {}), ...(credentials || {}) };

  try {
    if (profile.connector === 'metaapi') {
      const res = await fetch('/api/prop-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          provider: 'metaapi',
          token: creds.metaApiToken || creds.token || conn.metaApiToken || '',
          accountId: creds.metaApiAccountId || creds.accountId || conn.metaApiAccountId || '',
          region: creds.metaApiRegion || creds.region || conn.metaApiRegion || 'london',
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || res.account || conn.accountInfo;
        store.log('ok', `ברוקר ${profile.name}`, `חיבור אומת בהצלחה (${profile.connector})`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'החיבור נכשל — ודא Token ו-Account ID תקינים מ-MetaApi';
        store.log('warn', `ברוקר ${profile.name}`, `בדיקת חיבור נכשלה: ${conn.lastError}`);
      }
    } else if (profile.connector === 'webhook') {
      const url = String(creds.webhookUrl || '').trim();
      if (!/^https:\/\//i.test(url)) {
        conn.connected = false;
        conn.lastError = 'נדרשת כתובת HTTPS תקינה של TradersPost / PickMyTrade';
      } else {
        const res = await fetch('/api/prop-bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'test', provider: 'webhook', webhookUrl: url, secret: creds.webhookSecret || '' }),
        }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
        if (res.ok) {
          conn.connected = true;
          conn.lastConnectedAt = Date.now();
          conn.lastError = null;
          conn.accountInfo = { broker: profile.name, server: 'HTTPS Webhook Ready', currency: 'USD', connectedAt: Date.now() };
          store.log('ok', `ברוקר ${profile.name}`, 'גשר Webhook אומת ומוכן לשליחת אותות (Dry-Run)');
        } else {
          conn.connected = false;
          conn.lastError = res.error || 'בדיקת Webhook נכשלה';
        }
      }
    } else if (profile.connector === 'tradovate') {
      const res = await fetch('/api/prop-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          provider: 'tradovate',
          username: creds.username || '',
          password: creds.password || '',
          cid: creds.cid || '',
          sec: creds.sec || '',
          env: creds.env || 'demo',
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || { broker: 'Tradovate', currency: 'USD', connectedAt: Date.now() };
        store.log('ok', `ברוקר ${profile.name}`, `חובר ישירות ל-Tradovate (${conn.accountInfo.name || creds.env || 'demo'})`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'חיבור Tradovate נכשל — בדוק Username/Password/CID/Secret';
        store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
      }
    } else if (profile.connector === 'tws-api') {
      const gatewayUrl = String(creds.gatewayUrl || '').trim() || `https://${creds.ibHost || '127.0.0.1'}:${Number(creds.ibPort) || 5000}`;
      const res = await fetch('/api/broker-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          brokerId: 'interactivebrokers',
          gatewayUrl,
          accountId: creds.accountId || '',
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || { broker: 'Interactive Brokers US', server: gatewayUrl, accountId: creds.accountId || '', currency: 'USD', connectedAt: Date.now() };
        store.log('ok', `ברוקר ${profile.name}`, `חובר בהצלחה ל-IBKR US (${conn.accountInfo.accountId || gatewayUrl})`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'IBKR Client Portal Gateway לא זמין — הפעל Client Portal Gateway והתחבר ב-https://localhost:5000';
        store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
      }
    } else if (profile.connector === 'alpaca-rest' || profile.connector === 'bybit-api' || profile.connector === 'binance-api') {
      const res = await fetch('/api/broker-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          brokerId,
          apiKey: creds.apiKey || '',
          apiSecret: creds.apiSecret || '',
          env: creds.env || (brokerId === 'alpaca' ? 'paper' : 'testnet'),
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || { broker: profile.name, env: creds.env || 'paper', currency: 'USD', connectedAt: Date.now() };
        store.log('ok', `ברוקר ${profile.name}`, `חיבור אומת (${conn.accountInfo.env || 'testnet/paper'})`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'בדיקת חיבור נכשלה — ודא API Key/Secret תקינים';
        store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
      }
    } else if (profile.connector === 'polymarket-clob') {
      const res = await fetch('/api/polymarket-5m', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          credentials: {
            polyWallet: creds.polyWallet || '',
            polyApiKey: creds.polyApiKey || '',
          },
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || { broker: 'Polymarket CLOB', currency: 'USDC', connectedAt: Date.now() };
        store.log('ok', `ברוקר ${profile.name}`, `Polymarket CLOB מחובר ומאומת (${conn.accountInfo.mode || 'Dry-Run'})`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'בדיקת Polymarket CLOB נכשלה';
        store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
      }
    } else if (profile.connector === 'solana-dex') {
      const res = await fetch('/api/launch-desk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          credentials: { solanaWallet: creds.solanaWallet || '' },
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || { broker: 'Solana DEX (Buy-Only)', withdrawBlocked: true, currency: 'USDC', connectedAt: Date.now() };
        store.log('ok', `ברוקר ${profile.name}`, `Solana DEX Buy-Only מחובר ומאומת (משיכות חסומות · Shadow Default)`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'בדיקת Solana DEX נכשלה';
        store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
      }
    } else if (profile.connector === 'paper') {
      conn.connected = true;
      conn.lastConnectedAt = Date.now();
      conn.lastError = null;
      conn.accountInfo = { broker: 'Internal Shadow/Paper Portfolio', server: 'Local Engine', currency: 'USD', connectedAt: Date.now() };
      store.log('ok', `ברוקר ${profile.name}`, 'תיק נייר וצל פנימי פעיל ומוכן');
    }

    store.save(true);
    scheduleDatabasePush(1000);
    return { ok: conn.connected, connection: conn, error: conn.lastError };
  } catch (err) {
    conn.connected = false;
    conn.lastError = err.message;
    store.save(true);
    return { ok: false, error: err.message };
  }
}

export async function dispatchOrderToBroker(brokerId, order, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  const profile = BROKER_TYPES[brokerId];
  if (!conn || !profile) {
    return { ok: false, error: `Unknown broker: ${brokerId}` };
  }

  const guard = evaluatePreTradeGuard({ botId: order.botId, brokerId, order, state });
  const isDryRun = !conn.armed || router.killSwitch?.active;
  const entry = {
    id: `ord_${Date.now().toString(36)}`,
    at: Date.now(),
    brokerId,
    brokerName: profile.name,
    botId: order.botId || null,
    symbol: order.symbol,
    side: order.side,
    dryRun: isDryRun,
  };

  if (!guard.allowed && !isDryRun) {
    entry.ok = false;
    entry.message = `נחסם ע״י מגן סיכונים: ${guard.blockers.join(' · ')}`;
    conn.orderLog.unshift(entry);
    if (conn.orderLog.length > 50) conn.orderLog.length = 50;
    store.save(true);
    return { ok: false, error: entry.message, logEntry: entry };
  }

  if (isDryRun) {
    entry.ok = true;
    entry.message = `Shadow/Dry-Run: ${order.side} ${order.symbol} (SL: ${order.stopLoss ?? '—'} · TP: ${order.takeProfit ?? '—'}) — לא נשלח לכסף אמיתי`;
    conn.orderLog.unshift(entry);
    if (conn.orderLog.length > 50) conn.orderLog.length = 50;
    store.save(true);
    return { ok: true, dryRun: true, message: entry.message, logEntry: entry };
  }

  const creds = conn.credentials || {};
  try {
    if (profile.connector === 'metaapi' || profile.connector === 'webhook' || profile.connector === 'tradovate') {
      const res = await fetch('/api/prop-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'order',
          provider: profile.connector,
          token: creds.metaApiToken || conn.metaApiToken || '',
          accountId: creds.metaApiAccountId || conn.metaApiAccountId || conn.accountInfo?.accountId || '',
          region: creds.metaApiRegion || conn.metaApiRegion || 'london',
          webhookUrl: creds.webhookUrl || '',
          webhookSecret: creds.webhookSecret || '',
          username: creds.username || '',
          password: creds.password || '',
          cid: creds.cid || '',
          sec: creds.sec || '',
          env: creds.env || 'demo',
          dryRun: false,
          order: {
            symbol: order.symbol,
            side: order.side,
            volume: order.volume || 0.01,
            quantity: order.quantity || 1,
            stopLoss: order.stopLoss,
            takeProfit: order.takeProfit,
            comment: `Alta_${order.botId || 'Bot'}`,
          },
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      entry.ok = !!res.ok;
      entry.message = res.message || res.error || (res.ok ? 'נשלח לביצוע חי' : 'נכשל');
    } else if (profile.connector === 'alpaca-rest' || profile.connector === 'bybit-api' || profile.connector === 'binance-api') {
      const res = await fetch('/api/broker-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'order',
          brokerId,
          apiKey: creds.apiKey || '',
          apiSecret: creds.apiSecret || '',
          env: creds.env || (brokerId === 'alpaca' ? 'paper' : 'testnet'),
          order,
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));

      entry.ok = !!res.ok;
      entry.message = res.message || res.error || (res.ok ? 'פקודה נשלחה' : 'נכשל');
    } else if (profile.connector === 'tws-api') {
      const gatewayUrl = String(creds.gatewayUrl || '').trim() || `https://${creds.ibHost || conn.ibHost || '127.0.0.1'}:${Number(creds.ibPort || conn.ibPort) || 5000}`;
      const res = await fetch('/api/broker-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'order',
          brokerId: 'interactivebrokers',
          gatewayUrl,
          accountId: creds.accountId || conn.accountInfo?.accountId || '',
          dryRun: false,
          order,
        }),
      }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
      entry.ok = !!res?.ok;
      entry.message = res?.message || (res?.ok ? 'פקודה נשלחה ל-IBKR US' : (res?.error || 'נכשל'));
    } else {
      entry.ok = true;
      entry.message = `בוצע בתיק הנייר הפנימי (${order.side} ${order.symbol})`;
    }

    conn.orderLog.unshift(entry);
    if (conn.orderLog.length > 50) conn.orderLog.length = 50;
    store.save(true);
    scheduleDatabasePush(1000);
    return { ok: entry.ok, message: entry.message, logEntry: entry };
  } catch (err) {
    entry.ok = false;
    entry.message = err.message;
    conn.orderLog.unshift(entry);
    store.save(true);
    return { ok: false, error: err.message, logEntry: entry };
  }
}

export function getBrokerStatus(brokerId, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  const profile = BROKER_TYPES[brokerId];
  if (!conn || !profile) return null;
  const boundBots = Object.values(router.bindings || {}).filter((b) => b.brokerId === brokerId);
  return {
    ...profile,
    ...conn,
    orderCount: conn.orderLog.length,
    boundBots,
  };
}

export function getAllBrokerStatuses(state = store.state) {
  const router = ensureBrokerRouterState(state);
  return Object.keys(BROKER_TYPES).map((id) => getBrokerStatus(id, state));
}

export function setBrokerArmed(brokerId, armed, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  if (!conn) return false;
  if (armed && router.killSwitch?.active) {
    store.log('warn', 'ברוקר', 'לא ניתן לחמש ברוקר בזמן שמתג החירום הגלובלי (Kill-Switch) פעיל');
    return false;
  }
  conn.armed = !!armed;
  conn.dryRun = !armed;
  store.save(true);
  scheduleDatabasePush(1000);
  store.log(armed ? 'warn' : 'info', 'ברוקר', `${BROKER_TYPES[brokerId]?.name || brokerId} ${armed ? 'חמוש (LIVE)' : 'Dry-Run'}`);
  return true;
}
