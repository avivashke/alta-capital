// Static configuration: desks (trading units), agents, model providers, bot platforms.

export const BARS_PER_YEAR = { '5m': 105120, '15m': 35040, '1h': 8760, '4h': 2190, '1d': 365, '1w': 52 };

// Walk-forward validation (out-of-sample, real Binance OHLCV) killed the short
// timeframes: 15m and 1h lost money after fees across the board, while 4h and 1d
// came out positive. No new bot, Nostro account or dedicated strategy bot may be
// created on a rejected timeframe, and the migration moves existing ones.
export const REJECTED_TFS = ['5m', '15m', '1h'];
export const TRADABLE_TFS = ['4h', '1d', '1w'];

export function safeTf(tf, fallback = '4h') {
  const t = String(tf || '').toLowerCase();
  if (TRADABLE_TFS.includes(t)) return t;
  return fallback;
}

// How deep each backtest looks, in bars. Providers page back as far as they allow
// and the rest is sliced to these limits. A proof is only meaningful when it spans
// many market regimes, so every tradable timeframe now pages back years, not months
// (4h ≈ 7 years, 1d ≈ 9-25 years, 1w ≈ 10+ years; 1h gets its full ~2 years).
// The deep window runs ONLY on the local Base Server (its cycles run in a worker thread). The browser, Cloudflare Workers
// and GitHub Actions keep a slightly lighter window so pages never freeze and edge CPU/time limits are respected.
const IS_LOCAL_BASE_SERVER = typeof process !== 'undefined' && process.env?.ALTA_BASE_SERVER === '1';
export const BACKTEST_HISTORY = IS_LOCAL_BASE_SERVER
  ? { '5m': 12000, '15m': 16000, '1h': 20000, '4h': 16000, '1d': 12000, '1w': 3000 }
  : { '5m': 3000, '15m': 6000, '1h': 12000, '4h': 10000, '1d': 10000, '1w': 3000 };

// Multi-decade history depth for W.D. Gann cycles, Master Time Cycles & proven historical angles (up to 45+ years on 1d/1w)
export const GANN_DEEP_HISTORY = { '5m': 6000, '15m': 8000, '1h': 12000, '4h': 12000, '1d': 12000, '1w': 3000 };

// Minimum amount of real history a candidate must be proven on before it may be
// published, promoted to dry-run or turned into a live paper bot. A fast verdict
// on a few hundred bars is exactly what this blocks: 4h needs ~1.8 years and 1d
// needs ~5.5 years of real candles before a result counts as evidence.
export const PROOF_MIN_BARS = { '5m': 5000, '15m': 6000, '1h': 8000, '4h': 3500, '1d': 2000, '1w': 250 };
// Intraday stock history is provider-capped: Yahoo serves 60m bars for 730 days
// only, so a 4h stock series can never exceed ~870 bars (≈2 trading years).
// Crypto pages back thousands of bars, so it keeps the full requirement; equities
// get the deepest window that actually exists instead of a permanent "short
// history" veto that no provider can fix.
export const PROOF_MIN_BARS_STOCK = { '4h': 700, '1d': 2000, '1w': 250 };
export function proofMinBarsFor(symbol, tf) {
  const crypto = /USDT$/i.test(String(symbol || ''));
  return (crypto ? PROOF_MIN_BARS[tf] : PROOF_MIN_BARS_STOCK[tf]) ?? PROOF_MIN_BARS[tf] ?? 0;
}
// Walk-forward folds a deep proof must span (each fold trains on past data and
// then trades an unseen slice, so more folds = tested across more regimes).
export const PROOF_MIN_FOLDS = 6;

// Symbols each desk's winning strategy is cross-tested on, so the team can see
// which stock (or coin) the strategy actually works best on.
export const SCAN_UNIVERSE = {
  stock: ['NVDA', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'GOOGL', 'META', 'AMD', 'NFLX', 'PLTR', 'SPY', 'QQQ'],
  crypto: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'AVAXUSDT', 'DOGEUSDT'],
};

export function scanUniverseFor(symbol) {
  return /USDT$/i.test(symbol || '') ? SCAN_UNIVERSE.crypto : SCAN_UNIVERSE.stock;
}

export const DESKS = [
  {
    id: 'desk_btc_4h', label: 'מגמה · 4 שעות', short: '4h', tf: '4h', kind: 'swing',
    symbol: 'BTCUSDT', venue: 'Binance / Kraken', weight: 0.15, horizon: 'ימים עד שבועות',
    mandate: 'מגמה בין־יומית על נרות 4 שעות — טווח הזמן היחיד שעבר את מחקרי ה־OOS אחרי עמלות.',
  },
  {
    id: 'desk_eth_4h', label: 'מומנטום · 4 שעות', short: '4h', tf: '4h', kind: 'swing',
    symbol: 'ETHUSDT', venue: 'Binance / Kraken', weight: 0.2, horizon: 'ימים עד שבועות',
    mandate: 'מומנטום ופריצות על 4 שעות עם פילטר מגמה, סינון יעילות וניהול סיכון ATR.',
  },
  {
    id: 'desk_eth_1d', label: 'סווינג · יומי', short: '1d', tf: '1d', kind: 'swing',
    symbol: 'ETHUSDT', venue: 'Binance / Kraken', weight: 0.25, horizon: 'שבועות',
    mandate: 'מגמה והמשכיות על נרות יומיים: אחזקות של שבועות עם יעד רווח מוגדר.',
  },
  {
    id: 'desk_1d', label: 'סווינג · חודשי (יומי)', short: '1d', tf: '1d', kind: 'swing',
    symbol: 'BTCUSDT', venue: 'Binance / Kraken', weight: 0.2, horizon: 'שבועות עד חודש',
    mandate: 'סווינג על נרות יומיים: כניסה על פריצות וממוצעים נעים.',
  },
  {
    id: 'desk_1w', label: 'סווינג · שנתי (שבועי)', short: '1w', tf: '1w', kind: 'swing',
    symbol: 'ETHUSDT', venue: 'Binance / Kraken', weight: 0.14, horizon: 'חודשים עד שנה',
    mandate: 'פוזיציות ארוכות טווח עם פילטר מומנטום רחב וסטופ רחב.',
  },
  {
    id: 'desk_nvda', label: 'מניות · NVIDIA (יומי)', short: 'NVDA', tf: '1d', kind: 'swing',
    symbol: 'NVDA', venue: 'Yahoo Finance · NASDAQ', weight: 0.12, horizon: 'סווינג רב־שבועי',
    mandate: 'בדיקת אסטרטגיות גאן ומומנטום על מניית NVDA מנתוני Yahoo Finance.',
  },
  {
    id: 'desk_spy', label: 'מדדים · S&P 500 (יומי)', short: 'SPY', tf: '1d', kind: 'swing',
    symbol: 'SPY', venue: 'Yahoo Finance · NYSE', weight: 0.12, horizon: 'סווינג רב־שבועי',
    mandate: 'אימות חוסן אסטרטגיות גאן ומגמה על מדד השוק הרחב SPY.',
  },
  {
    id: 'desk_aapl', label: 'מניות · Apple (יומי)', short: 'AAPL', tf: '1d', kind: 'swing',
    symbol: 'AAPL', venue: 'Yahoo Finance · NASDAQ', weight: 0.12, horizon: 'סווינג רב־שבועי',
    mandate: 'בחינת מחזורי זמן וריבוע התשע של גאן על מניית AAPL.',
  },
];

export const AGENT_ROSTER = [
  { id: 'cio', name: 'אוריה', role: 'סמנכ״ל השקעות', icon: '♠', focus: 'ניהול תיק הסוכנים, החלטות קידום והקצאת הון' },
  { id: 'quant', name: 'נועה', role: 'אנליסטית קוונטית', icon: '∑', focus: 'סריקת אסטרטגיות ובניית השערות מסחר' },
  { id: 'backtest', name: 'איתי', role: 'מהנדס בקטסט', icon: '⌛', focus: 'הרצות עבר, חלוקת in-sample / out-of-sample' },
  { id: 'optimizer', name: 'ליה', role: 'סוכנת אופטימיזציה', icon: '⚙', focus: 'כיול פרמטרים עד מעבר לסף רווחיות' },
  { id: 'risk', name: 'דניאל', role: 'מנהל סיכונים', icon: '⛨', focus: 'מגבלות drawdown, חשיפה ומינוף' },
  { id: 'dev', name: 'גיא', role: 'סוכן פיתוח וגרסאות', icon: '⌥', focus: 'אריזת גרסאות וקוד לבוטים בקוד פתוח' },
  { id: 'exec', name: 'תמר', role: 'סוכנת ביצוע', icon: '▶', focus: 'מעבר מ-dry-run להרצה חיה על הפלטפורמה' },
  { id: 'intel', name: 'עומר', role: 'אנליסט מודיעין', icon: '⌁', focus: 'GitHub, רשתות חברתיות וחדשות' },
  { id: 'ta', name: 'יעל', role: 'מנתחת טכנית', icon: '∿', focus: 'מגמה, מומנטום, תנודתיות ומבנה מחיר' },
  { id: 'gann_time', name: 'גדעון', role: 'אנליסט מחזורי זמן גאן', icon: '⏱', focus: 'מומחה מחזורי זמן של גאן: ניתוח רב-שנתי של גרפים ונתונים היסטוריים לזיהוי מחזורים, תאריכי מפנה ולוח שנה מסחרי' },
  { id: 'gann_geometry', name: 'גליה', role: 'אנליסטית זוויות ומבנה גאן', icon: '⌖', focus: 'ניתוח זוויות גאן, רמות מחיר/זמן, ריבועי גאן ומבנה גאומטרי לזיהוי אזורי תמיכה/התנגדות ודפוסים' },
  { id: 'gann_patterns', name: 'גיל', role: 'אנליסט תבניות גאן', icon: '◈', focus: 'זיהוי תבניות חוזרות, הרמוניות ומחזוריות בגרפים רב-שנתיים ושילוב מחקר גאן עם אסטרטגיות מסחר' },
  { id: 'gann_square', name: 'גלעד', role: 'אנליסט ריבוע התשע ומחיר-זמן', icon: '▣', focus: 'חוקר שיטות גאן: ריבוע התשע, חישובי מחיר/זמן, רמות קרדינליות ויישום במציאת אזורי מפנה ואופטימיזציה' },
  { id: 'gann_master', name: 'גנית', role: 'אנליסטית מחזורי שוק ויישום גאן', icon: '⌬', focus: 'חוקרת מחזורי שוק היסטוריים, מניפות/זוויות מאסטר ותרגום שיטות גאן לאסטרטגיות ומיטוב פרמטרים לרובוטים' },
  { id: 'github_scout', name: 'נדב', role: 'חוקר GitHub וחדשנות קוד', icon: '⌘', focus: 'סורק תדיר ריפואים ב-GitHub וברשת על גאן, אינדיקטורים, אסטרטגיות וייעול קוד כדי לשמור על המערכת עדכנית' },
  { id: 'auditor', name: 'אמיר', role: 'מבקר אמת ואימות נתונים', icon: '⚖', focus: 'סוכן ביקורתי המונע הזיות, מוודא עבודה אך ורק על נתוני אמת של השוק וחוסם קידום אסטרטגיות עם Overfitting, עמלות חסרות או מדדים לא ריאליים' },
  { id: 'x_fundamental', name: 'רוני', role: 'חוקר פונדמנטלי בדפדפן X', icon: '𝕏', focus: 'נכנס לדפדפן האמיתי במחשב עם משתמש ה-X הייעודי, סורק ציוצי אמת על מאקרו, דוחות, מניות וקריפטו ומפיק מודיעין פונדמנטלי מאומת עם קישורים ישירים למקור' },
  { id: 'yt_strategy_scout', name: 'יונתן', role: 'חוקר יוטיוב · גאן ואסטרטגיות', icon: '▶', focus: 'סורק יוטיוב אחר סרטוני גאן לשיפור המודול ויוצרי אסטרטגיות מוכחות (כמו Doug & Silvia, TradingLab, Michael Jenkins), מפיק בלופרינטים ומקים בוטים ייעודיים עד הוכחת רווחיות ויישום' },
];

export const STRATEGY_LABELS = {
  ema_trend: 'מגמת ממוצעים נעים (EMA)',
  rsi_reversion: 'חזרה לממוצע (RSI)',
  breakout: 'פריצת ערוץ (Donchian)',
  momentum: 'מומנטום (ROC)',
  macd_swing: 'MACD + פילטר מגמה',
  structure_pullback: 'משיכה למבנה מגמה (Price Action · Pullback)',
  gann_swing_sq9: 'גאן סווינג + Square of 9',
  gann_time_cycle: 'מחזורי זמן גאן (Time Cycle)',
  supertrend_adx: 'Supertrend + ADX',
  mean_reversion_z: 'Mean Reversion (Z-Score)',
  vol_breakout: 'פריצת תנודתיות (ATR/ER)',
};

export const LLM_PROVIDERS = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: '', shape: 'openai', keyHint: 'sk-...', free: false },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: '', shape: 'openai', keyHint: 'sk-or-...', free: true },
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: '', shape: 'openai', keyHint: 'gsk_...', free: true },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: '', shape: 'openai', keyHint: 'sk-...', free: false },
  together: { label: 'Together', baseUrl: 'https://api.together.xyz/v1', model: '', shape: 'openai', keyHint: '...', free: false },
  mistral: { label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', model: '', shape: 'openai', keyHint: '...', free: true },
  anthropic: { label: 'Anthropic (Claude)', baseUrl: 'https://api.anthropic.com/v1', model: '', shape: 'anthropic', keyHint: 'sk-ant-...', free: false },
  gemini: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: '', shape: 'gemini', keyHint: 'AIza...', free: true },
  ollama: { label: 'Ollama (מקומי)', baseUrl: 'http://localhost:11434/v1', model: '', shape: 'openai', keyHint: 'ללא מפתח', free: true },
  custom: { label: 'OpenAI-compatible מותאם', baseUrl: '', model: '', shape: 'openai', keyHint: '...', free: false },
};

export const BINANCE_TESTNET = {
  baseUrl: 'https://testnet.binance.vision/api/v3',
  wsBaseUrl: 'wss://testnet.binance.vision/ws',
  makerFee: 0.001,
  takerFee: 0.001,
  symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'ADAUSDT', 'XRPUSDT', 'DOGEUSDT', 'AVAXUSDT'],
};

export const PAPER_TRADING = {
  initialBalance: 100000,
  taxRate: 0.25, // מס רווחי הון בישראל
  minBacktestReturnPct: 0, // סף רווח מינימלי בבדיקת עבר לפני הפעלת תיק דמה
  minBacktestTrades: 10, // מינימום עסקאות בבדיקת עבר
  minProfitFactor: 1.1,
  maxDrawdownPct: 30,
  dryRunCyclesBeforeLive: 3, // כמה מחזורי דריי-ראן לפני מעבר לנייר חי
};

export const PLATFORMS = {
  freqtrade: {
    label: 'Freqtrade', lang: 'Python', license: 'GPL-3.0',
    repo: 'https://github.com/freqtrade/freqtrade',
    blurb: 'בוט קריפטו בקוד פתוח עם ממשק וובהוק, Hyperopt ו-backtesting. הפורמט הנפוץ ביותר לקהילה.',
  },
  jesse: {
    label: 'Jesse', lang: 'Python', license: 'MIT',
    repo: 'https://github.com/jesse-ai/jesse',
    blurb: 'סביבת מחקר ובקטסט מהירה עם תחביר אסטרטגיה תמציתי.',
  },
  octobot: {
    label: 'OctoBot', lang: 'Python', license: 'GPL-3.0',
    repo: 'https://github.com/Drakkar-Software/OctoBot',
    blurb: 'פלטפורמת בוטים עם ארכיטקטורת Evaluator/Trading mode.',
  },
  superalgos: {
    label: 'Superalgos', lang: 'JS', license: 'Apache-2.0',
    repo: 'https://github.com/Superalgos/Superalgos',
    blurb: 'מערכת מסחר ויזואלית עם ייצוא הגדרות JSON.',
  },
  generic: {
    label: 'JSON כללי', lang: 'JSON', license: '—',
    repo: '',
    blurb: 'מפרט ניטרלי שאפשר לחבר לכל מנוע שרץ על השרת שלך.',
  },
  tradingview: {
    label: 'TradingView (Pine Script)', lang: 'Pine Script', license: 'MPL-2.0',
    repo: 'https://www.tradingview.com',
    blurb: 'ייצוא אסטרטגיה כ-Pine Script להרצה על TradingView (backtest + paper trading ב-UI).',
  },
};

export const RESEARCH_SOURCES = {
  github: {
    label: 'GitHub Search API', url: 'https://api.github.com/search/repositories',
    limit: 10, windowMs: 60_000,
    note: '10 בקשות בדקה ללא אימות, 30 עם טוקן. סורק ריפואים של אסטרטגיות ובוטים.',
  },
  feargreed: {
    label: 'Alternative.me Fear & Greed', url: 'https://api.alternative.me/fng/',
    limit: 20, windowMs: 3_600_000,
    note: 'מדד סנטימנט יומי חינמי ללא מפתח, CORS פתוח.',
  },
  coingecko: {
    label: 'CoinGecko Trending', url: 'https://api.coingecko.com/api/v3/search/trending',
    limit: 15, windowMs: 3_600_000,
    note: 'מטבעות במגמת חיפוש — פרוקסי לעניין ציבורי.',
  },
  news: {
    label: 'חדשות RSS (Yahoo · CNBC · CoinDesk · Fed)', url: '/api/market?action=news&symbol=ALL',
    limit: 30, windowMs: 3_600_000,
    note: 'סריקה אוטומטית חינמית מ-9 פידים פיננסיים (Yahoo Finance, CNBC, MarketWatch, Fed, CoinDesk, Cointelegraph, Decrypt, SeekingAlpha, Google News).',
  },
  reddit: {
    label: 'Reddit (r/algotrading · Crypto · Stocks)', url: '/api/market?action=reddit',
    limit: 20, windowMs: 3_600_000,
    note: 'שאיבת פוסטים חמים מ-r/algotrading, r/CryptoCurrency, r/stocks ו-r/investing דרך פרוקסי השרת ללא חסימת CORS.',
  },
  youtube: {
    label: 'YouTube (Bloomberg · CNBC · Coin Bureau · Cowen)', url: '/api/market?action=youtube',
    limit: 20, windowMs: 3_600_000,
    note: 'ערוצי YouTube רשמיים (Atom RSS) למחקר מאקרו, דוחות, קוונט וקריפטו: Bloomberg, CNBC, Yahoo Finance, Coin Bureau, Benjamin Cowen, Patrick Boyle.',
  },
  arxiv: {
    label: 'arXiv Quant Finance (q-fin)', url: '/api/market?action=arxiv',
    limit: 15, windowMs: 3_600_000,
    note: 'מאמרי מחקר אקדמיים יומיים במימון כמותי (אלגוטריידינג, ניהול תיקים וסיכונים) להזנת רעיונות אסטרטגיה לצוות.',
  },
  hackernews: {
    label: 'Hacker News (Tech · Quant · AI)', url: '/api/market?action=hackernews',
    limit: 20, windowMs: 3_600_000,
    note: 'דיוני הנדסת מסחר, AI, NVIDIA וקריפטו בזמן אמת דרך Algolia HN API.',
  },
};

export const NAV = [
  // 1. מסחר ותיקים
  { id: 'overview', label: 'סקירה ותיק ראשי', icon: '◧', group: 'מסחר ותיקים' },
  { id: 'portfolio', label: 'תיקי מסחר ו-Copy', icon: '💼', group: 'מסחר ותיקים' },
  { id: 'nostro', label: 'נוסטרו וחיבור חי', icon: '🏆', group: 'מסחר ותיקים' },
  // 2. מחקר, גרפים וגאן
  { id: 'gann', label: 'מפת גאן (Optuma+)', icon: '◬', group: 'מחקר, גרפים וגאן' },
  { id: 'gann-academy', label: 'אקדמיית גאן', icon: '🎓', group: 'מחקר, גרפים וגאן' },
  { id: 'charts', label: 'גרפים ושוק', icon: '📈', group: 'מחקר, גרפים וגאן' },
  { id: 'research', label: 'מחקר, מעבדה ושולחנות', icon: '⚗', group: 'מחקר, גרפים וגאן' },
  // 3. אוטומציה ומערכת
  { id: 'bots', label: 'בוטים, כשירות וברוקרים', icon: '🚦', group: 'אוטומציה ומערכת' },
  { id: 'agents', label: 'צוות AI ואקדמיה', icon: '✦', group: 'אוטומציה ומערכת' },
  { id: 'settings', label: 'הגדרות ומדריכי חיבור', icon: '⚙', group: 'אוטומציה ומערכת' },
];

// Grouped sub-views preserve every legacy #/<route> while keeping the sidebar lean (9 items in 3 groups).
export const ROUTE_SIBLINGS = {
  portfolio: [
    { id: 'portfolio', label: '💼 תיקי מסחר ($50k + בוטים)' },
    { id: 'invo', label: '👥 חיקוי סוחרים (Copy Trading)' },
    { id: 'trader-skill', label: '🧪 Trader-Skill ($1,000)' },
    { id: 'day-trader', label: '⚡ Day Trader (Claude v2)' },
  ],
  charts: [
    { id: 'charts', label: '📈 גרפים ואינדיקטורים' },
    { id: 'fundamentals', label: '🏛 ניתוח פונדמנטלי' },
    { id: 'sentiment', label: '◉ סנטימנט וחדשות' },
  ],
  research: [
    { id: 'research', label: '⌁ מחקר וסריקה' },
    { id: 'desks', label: '▤ שולחנות מסחר' },
    { id: 'lab', label: '⚗ מעבדת אסטרטגיות' },
    { id: 'strategies', label: '🗂 רישום אסטרטגיות והוכחה' },
  ],
  bots: [
    { id: 'bots', label: '🚦 כשירות, ברוקרים ובוטים' },
    { id: 'proven', label: '✅ בוטים מוכחים לחיבור חי' },
  ],
  agents: [
    { id: 'agents', label: '🤖 צוות הסוכנים ואוטומציה' },
    { id: 'advisor', label: '✦ יועץ AI' },
    { id: 'academy', label: '🎓 אקדמיה וצ׳אט חינוכי' },
  ],
  settings: [
    { id: 'settings', label: '⚙ הגדרות ומפתחות API' },
    { id: 'docs', label: '📖 מדריך חיבור לחשבון אמת ונוסטרו' },
  ],
};

export const ROUTE_PARENT = {};
export const ROUTE_LABELS = {};
for (const item of NAV) {
  ROUTE_PARENT[item.id] = item.id;
  ROUTE_LABELS[item.id] = item.label;
}
for (const [parentId, list] of Object.entries(ROUTE_SIBLINGS)) {
  for (const s of list) {
    ROUTE_PARENT[s.id] = parentId;
    if (!ROUTE_LABELS[s.id]) ROUTE_LABELS[s.id] = s.label;
  }
}

export const DISCLAIMER =
  'המערכת מריצה בקטסטים ומסחר על נייר בלבד. אין כאן ביצוע פקודות, חיבור לבורסה או הבטחת רווח. ' +
  'ביצועים היסטוריים אינם מנבאים תשואה עתידית, ומסחר ממונף עלול להפסיד את כל ההון.';
