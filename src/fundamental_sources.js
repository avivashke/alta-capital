// Professional, paper-style source legend for the Fundamental Analysis module.
// Every number that appears on the screen is traceable to one of these numbered
// references (in-text markers like [1,3] are rendered next to the dependent metric).

import { h, tag, timeAgo } from './ui.js';

// ---------------------------------------------------------------------------
// Numbered reference list. Order of `n` is the citation order used on the page.
// ---------------------------------------------------------------------------
export const FUNDAMENTAL_SOURCES = [
  // --- A. Primary market & filing data -------------------------------------
  {
    n: 1,
    group: 'primary',
    authors: 'U.S. Securities and Exchange Commission',
    year: '2026',
    title: 'EDGAR Company Facts — XBRL API',
    medium: 'מאגר נתונים ממשלתי',
    url: 'https://data.sec.gov/api/xbrl/companyfacts/',
    usedFor: 'הכנסות, רווח נקי, EPS, הון עצמי, מזומן, חוב, P/E ושולי רווח לחברות ציבוריות בארה״ב',
    caveat: 'מבוסס דיווחים רשמיים (10-K / 10-Q). ייתכנו תיקונים רטרואקטיביים (restatements) ופערי תגיות XBRL בין חברות.',
  },
  {
    n: 2,
    group: 'primary',
    authors: 'CoinGecko',
    year: '2026',
    title: 'CoinGecko API v3 — /coins/{id}',
    medium: 'API ציבורי',
    url: 'https://www.coingecko.com/en/api/documentation',
    usedFor: 'שווי שוק, נפח מסחר, היצע במחזור, מרחק מהשיא (ATH) וסנטימנט קהילה בנכסי קריפטו',
    caveat: 'סנטימנט הקהילה הוא הצבעת משתמשים באתר ולא מדד מתוקף סטטיסטית; שווי שוק נגזר מהיצע מדווח.',
  },
  {
    n: 3,
    group: 'primary',
    authors: 'Yahoo Finance',
    year: '2026',
    title: 'Chart API v8 — /v8/finance/chart/{symbol}',
    medium: 'API',
    url: 'https://query1.finance.yahoo.com/v8/finance/chart/',
    usedFor: 'סדרות מחיר יומיות, מדד הפחד VIX (^VIX), תשואת אג״ח 10Y (^TNX) ומדד הדולר DXY',
    caveat: 'נתוני ציטוט עשויים להיות מושהים בדקות בודדות; מדדי מאקרו מתעדכנים בשעות המסחר בלבד.',
  },
  {
    n: 4,
    group: 'primary',
    authors: 'Stooq',
    year: '2026',
    title: 'Historical daily price data (CSV endpoint)',
    medium: 'מאגר נתונים',
    url: 'https://stooq.com/q/d/',
    usedFor: 'גיבוי היסטורי יומי כשספק המחירים הראשי אינו זמין',
    caveat: 'משמש כמקור חלופי בלבד; לעיתים חסרים בו נרות בודדים.',
  },
  {
    n: 5,
    group: 'primary',
    authors: 'European Central Bank (via Frankfurter)',
    year: '2026',
    title: 'ECB reference exchange rates — /v1/latest',
    medium: 'API',
    url: 'https://api.frankfurter.dev/v1/latest',
    usedFor: 'שערי מט״ח ייחוס: EUR/USD ו‑USD/ILS',
    caveat: 'שערי ייחוס יומיים של ECB, לא שערי מסחר תוך‑יומיים.',
  },

  // --- B. News & qualitative evidence --------------------------------------
  {
    n: 6,
    group: 'news',
    authors: 'Yahoo Finance · CNBC · MarketWatch · Federal Reserve · CoinDesk · Cointelegraph · Decrypt · Seeking Alpha · Google News',
    year: '2026',
    title: 'ערוצי RSS לחדשות פיננסיות ומאקרו',
    medium: 'פידים רשמיים',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
    usedFor: 'זרם הכותרות בזמן אמת והסבר ההשפעה הפונדמנטלית לכל כותרת',
    caveat: 'הסבר ההשפעה הוא סיווג לפי מילות מפתח (rule-based) ולא מודל סטטיסטי מכוייל — הוא מציין כיוון חשיבה, לא הסתברות.',
  },
  {
    n: 7,
    group: 'news',
    authors: 'X (Twitter) — פוסטים ציבוריים via Roni Browser Agent',
    year: '2026',
    title: 'מחקר פונדמנטלי איכותני מרשת X',
    medium: 'מקור ראשוני מקוון',
    url: 'https://x.com/',
    usedFor: 'ציוצים מאומתים עם קישור ישיר, זיהוי נכסים, זרזים וסנטימנט',
    caveat: 'תוכן גולשים — לא מאומת עובדתית על ידי המערכת; כל שורה בטבלה מקושרת לפוסט המקורי לצורך הצלבה.',
  },

  // --- C. Methodological literature ---------------------------------------
  {
    n: 8,
    group: 'literature',
    authors: 'Graham, B.',
    year: '1949',
    title: 'The Intelligent Investor',
    medium: 'Harper & Brothers (מהדורה מתוקנת 1973)',
    url: 'https://www.harpercollins.com/products/the-intelligent-investor-benjamin-graham',
    usedFor: 'ציון גרהאם: מרווח ביטחון, מכפיל רווח שמרני ויציבות מאזן. ראו גם: Graham, B. & Dodd, D. (1934). Security Analysis.',
    caveat: 'הספים בעמוד הם יישום היוריסטי של העקרונות, לא שחזור של מסנני גרהאם המקוריים.',
  },
  {
    n: 9,
    group: 'literature',
    authors: 'Buffett, W.',
    year: '1977–2024',
    title: 'Letters to the Shareholders of Berkshire Hathaway',
    medium: 'מכתבי בעלים שנתיים',
    url: 'https://www.berkshirehathaway.com/letters/letters.html',
    usedFor: 'ציון באפט: חפיר תחרותי (Moat), איכות רווחיות ושולי רווח נקי',
    caveat: 'אין באתר מדד רשמי של באפט; השימוש הוא בפרשנות עקרונות החפיר והרווחיות.',
  },
  {
    n: 10,
    group: 'literature',
    authors: 'Lynch, P.',
    year: '1989',
    title: 'One Up on Wall Street',
    medium: 'Simon & Schuster',
    url: 'https://www.simonandschuster.com/books/One-Up-on-Wall-Street/Peter-Lynch/9780743200400',
    usedFor: 'ציון לינץ׳: GARP — צמיחה במחיר סביר, EPS חיובי ושולי רווח תומכים',
    caveat: 'יחס PEG מלא אינו מחושב כאן; הציון מבוסס EPS ושולי רווח בלבד.',
  },
  {
    n: 11,
    group: 'literature',
    authors: 'Dalio, R.',
    year: '2018',
    title: 'Principles for Navigating Big Debt Crises',
    medium: 'Bridgewater Associates',
    url: 'https://www.bridgewater.com/research-and-insights',
    usedFor: 'ציון דליו: משטר מאקרו All-Weather לפי VIX ותשואות אג״ח',
    caveat: 'המשטר נגזר מספים קבועים (VIX 18/25, תשואה 4.4%/4.7%) ולא ממודל מאקרו מלא.',
  },

  // --- D. Standards & technical documentation -----------------------------
  {
    n: 12,
    group: 'standards',
    authors: 'FASB',
    year: '2026',
    title: 'US GAAP Financial Reporting Taxonomy (XBRL)',
    medium: 'תקן דיווח',
    url: 'https://xbrl.fasb.org/',
    usedFor: 'מיפוי תגיות XBRL לשדות המאזן והרווח והפסד (Revenues, NetIncomeLoss, CashAndCashEquivalents…)',
    caveat: 'חברות משתמשות לעיתים בתגיות שונות לאותו סעיף — המיפוי כאן הוא קירוב.',
  },
  {
    n: 13,
    group: 'standards',
    authors: 'CoinGecko',
    year: '2026',
    title: 'API Documentation — rate limits & response schema',
    medium: 'תיעוד טכני',
    url: 'https://docs.coingecko.com/',
    usedFor: 'מבנה השדות, מגבלות קצב ואימות נתוני קריפטו',
    caveat: 'במסלול החינמי קיימת מגבלת קריאות; במקרה של חסימה הנתון מוצג כלא זמין ולא מומצא.',
  },
  {
    n: 14,
    group: 'standards',
    authors: 'שכבת ה‑AI של Alta Capital',
    year: '2026',
    title: 'מודלי שפה (Gemini / Pollinations / Ollama מקומי) על אותו הקשר נתונים',
    medium: 'רכיב מערכת',
    url: 'https://ollama.com/',
    usedFor: 'הסיכום החכם, המענה לשאלות והתדרוך המצטבר — תמיד על בסיס הנתונים שבמסך בלבד',
    caveat: 'הטקסט נוצר אוטומטית ועשוי לשגות. הוא אינו מקור נתונים, אינו ייעוץ השקעות, ואין להסתמך עליו בלי הצלבה מול [1]–[7].',
  },
];

const GROUP_META = {
  primary: { title: 'א. מקורות נתונים ראשוניים', icon: '🗄️', sub: 'דוחות רשמיים, API‑ים של שוק ומט״ח' },
  news: { title: 'ב. חדשות וראיות איכותניות', icon: '📰', sub: 'פידי RSS רשמיים ותוכן ציבורי מאומת' },
  literature: { title: 'ג. ספרות מתודולוגית', icon: '📚', sub: 'האסכולות שלפיהן מחושבים ארבעת הציונים' },
  standards: { title: 'ד. תקנים ותיעוד טכני', icon: '📐', sub: 'סכמות נתונים ושכבת הניתוח' },
};

export const METHOD_CITES = {
  graham: [8, 1],
  buffett: [9, 1],
  lynch: [10, 1],
  dalio: [11, 3],
};

export function citationLabel(nums = []) {
  if (!nums.length) return '';
  return `[${nums.join(',')}]`;
}

// In-text marker, e.g. Revenue [1,12]
export function cite(...nums) {
  const flat = nums.flat().filter((n) => Number.isFinite(Number(n)));
  if (!flat.length) return null;
  const refs = flat.map((n) => FUNDAMENTAL_SOURCES.find((s) => s.n === n)).filter(Boolean);
  const tip = refs.map((r) => `[${r.n}] ${r.authors} (${r.year}) — ${r.title}`).join('\n');
  return h('sup', {
    style: { color: '#7dd3fc', fontWeight: '700', fontSize: '10px', marginInlineStart: '3px', cursor: 'help' },
    title: tip,
  }, citationLabel(flat));
}

function entryBlock(src) {
  return h('div', {
    style: {
      display: 'grid',
      gridTemplateColumns: '30px 1fr',
      gap: '8px',
      padding: '8px 10px',
      borderRadius: '8px',
      background: 'rgba(255,255,255,0.025)',
      border: '1px solid rgba(148, 163, 184, 0.14)',
      marginBottom: '8px',
    },
  },
    h('div', { class: 'mono', style: { color: '#7dd3fc', fontWeight: '800', fontSize: '12px' }, text: `[${src.n}]` }),
    h('div', { style: { minWidth: 0 } },
      h('div', { style: { fontSize: '12.5px', lineHeight: '1.55', color: '#e2e8f0' } },
        h('span', { text: `${src.authors} ` }),
        h('span', { style: { fontWeight: '700' }, text: `(${src.year}). ` }),
        h('span', { style: { fontStyle: 'italic' }, text: `${src.title}. ` }),
        h('span', { class: 'muted', text: `${src.medium}. ` }),
        src.url
          ? h('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer', class: 'mono', style: { color: '#93c5fd', fontSize: '11px', overflowWrap: 'anywhere' } }, '↗ מקור מקוון')
          : null,
      ),
      h('div', { class: 'tiny', style: { color: '#a5b4fc', marginTop: '3px', lineHeight: '1.5' }, text: `משמש ל: ${src.usedFor}` }),
      h('div', { class: 'tiny', style: { color: '#8fa3bf', marginTop: '2px', lineHeight: '1.5' }, text: `הערת מהימנות: ${src.caveat}` }),
    ),
  );
}

export function renderFundamentalSources({ updatedAt = null } = {}) {
  const accessed = new Date().toISOString().slice(0, 10);
  const groups = Object.keys(GROUP_META);

  return h('div', {
    class: 'card',
    style: {
      marginTop: '14px',
      borderColor: 'rgba(125, 211, 252, 0.45)',
      background: 'linear-gradient(180deg, rgba(10, 18, 32, 0.97), rgba(7, 12, 22, 0.97))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '📚 מקרא מקורות המידע והמתודולוגיה' }),
        h('div', {
          class: 'card-sub',
          text: 'רשימת מקורות ממוספרת בסגנון מאמר מדעי. כל נתון במסך מסומן במספר הסימוכין שממנו הוא נגזר — לדוגמה P/E ‎[1,12] פירושו דיווח SEC EDGAR לפי תגיות XBRL של FASB.',
        }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
        tag(`${FUNDAMENTAL_SOURCES.length} מקורות`, 'live'),
        tag(`נגיש ל: ${accessed}`, 'opt'),
        updatedAt ? tag(`נתונים עודכנו ${timeAgo(updatedAt)}`, 'dry') : null,
      ),
    ),

    h('div', {
      class: 'notice',
      style: { marginBottom: '12px', fontSize: '12.4px', lineHeight: '1.6', display: 'block' },
    },
      h('span', {}, 'שיטת הציטוט: '),
      h('b', { text: 'APA‑style (Author, Year. Title. Source). ' }),
      h('span', {
        text: 'סדר המקורות נקבע לפי סוג הראיה — נתוני גלם, ראיות חדשותיות, ספרות מתודולוגית ותקנים — ולא לפי סדר הופעה במסך. כל ציון (0–100) הוא יישום היוריסטי של הספרות ב‑[8]–[11] על הנתונים ב‑[1]–[3], ואינו מודל פקטורים שפורסם ונדרש ביקורת עמיתים.',
      }),
    ),

    ...groups.map((g) => {
      const meta = GROUP_META[g];
      const items = FUNDAMENTAL_SOURCES.filter((s) => s.group === g);
      return h('div', { style: { marginBottom: '14px' } },
        h('div', { class: 'row between wrap', style: { gap: '6px', marginBottom: '6px', alignItems: 'baseline' } },
          h('strong', { style: { fontSize: '13px', color: '#c4b5fd' }, text: `${meta.icon} ${meta.title}` }),
          h('span', { class: 'tiny muted', text: meta.sub }),
        ),
        ...items.map(entryBlock),
      );
    }),

    h('div', {
      style: {
        marginTop: '4px',
        padding: '10px 12px',
        borderRadius: '9px',
        background: 'rgba(56, 189, 248, 0.07)',
        border: '1px solid rgba(56, 189, 248, 0.3)',
      },
    },
      h('strong', { style: { fontSize: '12.5px', color: '#7dd3fc' }, text: '⚖️ הגבלות השיטה (Limitations)' }),
      h('ul', { style: { margin: '6px 0 0', paddingInlineStart: '18px', fontSize: '12px', lineHeight: '1.7', color: '#cbd5e1' } },
        h('li', { text: 'עדכניות: הנתונים נשאבים מחדש כל 10 דקות; דוחות SEC מתעדכנים רק עם פרסום דיווח חדש, ולכן ייתכנו פערים של רבעון שלם.' }),
        h('li', { text: 'הצלבה: מחירי שוק [3,4] ומדדי מאקרו [3] הם ציטוטים חיצוניים — במקרה של כשל ספק המערכת מציגה "לא זמין" ואינה ממציאה נתון.' }),
        h('li', { text: 'הסבר חדשות [6] הוא סיווג מילות מפתח, וציוצי X [7] הם תוכן גולשים; אין בהם אימות עובדתי אוטומטי.' }),
        h('li', { text: 'הציון הפונדמנטלי הוא היוריסטיקה שקופה (ספים קבועים לשולי רווח, P/E ויחס חוב) — לא תחזית תשואה ולא המלצת השקעה.' }),
        h('li', { text: 'שכבת ה‑AI [14] מנסחת הסברים על בסיס אותם מקורות בלבד; שגיאות ניסוח אפשריות ואינן מהוות מקור נתונים.' }),
      ),
    ),

    h('div', { class: 'tiny muted', style: { marginTop: '10px', lineHeight: '1.6' } },
      'אופן הציטוט בעבודה או במצגת: ',
      h('span', { class: 'mono', style: { color: '#93c5fd' } },
        `Alta Capital Fundamental Lab (2026). ציוני גרהאם/באפט/לינץ׳/דליו המחושבים מנתוני SEC EDGAR [1], CoinGecko [2] ו‑Yahoo Finance [3]. נגיש ל: ${accessed}.`),
    ),
  );
}
