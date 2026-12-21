// Gann Brain — the Gann module's own research & proof engine.
//
// Runs inside the local 24/7 brain step (brain_cycle.mjs) on the Base Server, on the same
// SQLite warehouse as the rest of the firm. It has three jobs that feed each other:
//
//   1. PROVE  — runs the Gann proof lab (W.D. Gann + Michael S. Jenkins configurations) on the
//               accumulated historical + contemporary candles in data/alta.db, stores every
//               verdict cumulatively (gann_proofs), keeps a time series of how each theory's
//               edge evolves (gann_proof_history) and records the real dated events that
//               support or reject it (gann_events).
//   2. RESEARCH — searches the web (Bing RSS + Google News RSS) and YouTube for Gann methods,
//               with Michael Jenkins as a priority source, classifies the findings by method
//               and stores them (gann_research). The local AI (Ollama) may distill a short
//               grounded digest from the fetched titles — never from memory.
//   3. DEPLOY — proven configurations become Gann bot candidates (gann_swing_sq9 /
//               gann_time_cycle). Each candidate goes through the deterministic factory
//               (train → mutations → locked holdout → ±15% stability → 7-gate reality proof).
//               Graduates are uploaded as Bot Entities ($10k → $100k) and spawned as desks
//               that continue on real-time data (dry-run → live).

import crypto from 'node:crypto';
import { runGannLab, GANN_LAB_CONFIGS, GANN_LAB_GATES } from './gann_lab.js';
import { safeTf } from './config.js';

// ---------------------------------------------------------------------------
// Method catalogue: plain-language, educational layer shown in the Gann module.
// ---------------------------------------------------------------------------
export const GANN_METHODS = [
  {
    id: 'sq9',
    icon: '🔢',
    name: 'Square of 9',
    heName: 'ריבוע של 9 (Sq9)',
    teacher: 'W.D. Gann',
    families: ['price'],
    configIds: ['sq9_45', 'sq9_90', 'sq9_180', 'sq9_360'],
    strategyIds: ['gann_swing_sq9'],
    what: 'גאן האמין שלמחיר יש "ויברציה": הוא מתורגם לשורש ריבועי, וכל סיבוב של 45°, 90°, 180° או 360° בריבוע יוצר רמת תמיכה או התנגדות. 90° הוא הצלב הקרדינלי — הזווית החזקה ביותר.',
    how: 'המוח לוקח כל שיא/שפל משמעותי, מפיק ממנו את רמות הריבוע, ובודק על ההיסטוריה של אותו נכס אם מחיר שנגע ברמה החזיק (בounce) או נפרץ. נדרשים 25 מבחנים ומעלה והחזקה של 60% כדי שהרמה תיחשב מוכחת.',
    sourceUrl: 'https://www.traderslog.com/wd-gann',
  },
  {
    id: 'angles',
    icon: '📐',
    name: 'Gann Angles & Fans',
    heName: 'מניפות וזוויות גאן (1x1 = 45°)',
    teacher: 'W.D. Gann',
    families: ['angle', 'angleBounce'],
    configIds: ['fan_1x1', 'fan_1x2', 'fan_2x1', 'fan_1x1_touch', 'fan_1x2_touch', 'fan_2x1_touch'],
    strategyIds: ['gann_swing_sq9'],
    what: 'קו 1x1 (45°) הוא קו האיזון של גאן: יחידת מחיר על יחידת זמן. 1x2 מהיר ממנו ו-2x1 איטי ממנו. כשמחיר מעל 1x1 השוק חזק, מתחתיו חלש, ונגיעה בקו בודקת אם הוא מחזיק.',
    how: 'המוח בודק שני דברים בנפרד: (א) האם להיות מעל או מתחת לקו נותן יתרון תשואה אמיתי בעשרת הנרות הבאים, (ב) האם נגיעה בקו מחזיקה לפחות ATR אחד. רק זווית שעומדת בשער נכנסת לתחזית הבוט.',
    sourceUrl: 'https://www.investopedia.com/articles/trading/06/gannangles.asp',
  },
  {
    id: 'time_cycles',
    icon: '⏳',
    name: 'Gann Time Cycles',
    heName: 'מחזורי זמן (30–365 יום)',
    teacher: 'W.D. Gann',
    families: ['time'],
    configIds: ['cycle_30', 'cycle_45', 'cycle_60', 'cycle_90', 'cycle_120', 'cycle_144', 'cycle_180', 'cycle_225', 'cycle_270', 'cycle_365', 'cycle_144_type', 'cycle_365_type'],
    strategyIds: ['gann_time_cycle'],
    what: 'גאן תיעד היפוכי מגמה במרווחי זמן קבועים מתאריך שיא או שפל: 30, 45, 60, 90, 144, 180, 225 ו-365 יום. 144 (12²) נחשב המספר המרכזי.',
    how: 'מכל פיבוט מרכזי המוח מקרין את תאריכי היעד ובודק אם באמת נוצר שם פיבוט (שיא/שפל) — ומשווה לסיכוי האקראי של אותו נכס. מחזור נחשב מוכח רק אם הפגיעה גבוהה מ-55% והליפט מעל 1.15.',
    sourceUrl: 'https://www.traderslog.com/wd-gann',
  },
  {
    id: 'jenkins_sqrt',
    icon: '🧮',
    name: 'Jenkins Square Root Calculator',
    heName: 'מחשבון השורש של מייקל ג׳נקינס',
    teacher: 'Michael S. Jenkins',
    families: ['jenkinsSqrt'],
    configIds: ['jenkins_sqrt_45', 'jenkins_sqrt_90', 'jenkins_sqrt_180', 'jenkins_sqrt_360'],
    strategyIds: ['gann_swing_sq9'],
    what: 'מייקל ג׳נקינס (The Past as the Foundation of the Future, SquareRoots) תרגם מחיר לשורש ריבועי: יעד = (√P ± deg/360)². תוספת של 45° בשורש היא תנועה של 45° בזמן-מחיר, 360° היא ריבוע שלם.',
    how: 'המוח מפיק מכל עוגן אמיתי את רמות השורש של ג׳נקינס ובודק אם מחיר שנגע בהן החזיק או נפרץ — בדיוק כמו Sq9, אבל בנוסחה של ג׳נקינס. רמה מוכחת מזכה את הנכס בפתיחת שער הבוט גאן.',
    sourceUrl: 'https://www.traderslog.com/michael-jenkins',
  },
  {
    id: 'jenkins_time',
    icon: '🕰️',
    name: 'Jenkins Master Time Calculator',
    heName: 'ריבועי זמן טבעיים (ג׳נקינס)',
    teacher: 'Michael S. Jenkins',
    families: ['jenkinsTime'],
    configIds: ['jenkins_sq_16', 'jenkins_sq_25', 'jenkins_sq_36', 'jenkins_sq_49', 'jenkins_sq_64', 'jenkins_sq_81', 'jenkins_sq_100', 'jenkins_sq_144'],
    strategyIds: ['gann_time_cycle'],
    what: 'ג׳נקינס ספר זמן בָּרים ולא בימים: שיא או שפל "מרובע" את עצמו אחרי 4², 5², 6² … 12² נרות (16, 25, 36, 49, 64, 81, 100, 144). זה ה-Square Out של הזמן.',
    how: 'המוח סופר נרות מכל פיבוט ובודק אם נוצר פיבוט אמיתי בדיוק במרחק של הריבוע הטבעי (±2 נרות) ומשווה לבסיס אקראי. ריבוע זמן מוכח נכנס לחלונות הזמן של התחזית.',
    sourceUrl: 'https://www.traderslog.com/michael-jenkins',
  },
  {
    id: 'jenkins_wave',
    icon: '📏',
    name: 'Jenkins 45° Wave Angles (A→B→C)',
    heName: 'זווית גל 45° של ג׳נקינס',
    teacher: 'Michael S. Jenkins',
    families: ['jenkinsWave'],
    configIds: ['jenkins_wave_45'],
    strategyIds: ['gann_swing_sq9', 'gann_pro_confluence'],
    what: 'ג׳נקינס מודד את הגל הראשון (A→B) ואז משליך מנקודה C קו 45° באותו שיפוע. הקו הופך לתמיכה/התנגדות דינמית שמראה מתי המגמה ממשיכה ומתי היא נשברת.',
    how: 'המוח מזהה שלשות פיבוטים עוקבות (A, B, C), מקרין את הקו מנקודה C ובודק אם נגיעה בקו החזיקה ATR אחד או נפרצה.',
    sourceUrl: 'https://www.traderslog.com/michael-jenkins',
  },
  {
    id: 'confluence',
    icon: '🎯',
    name: 'Cycle Confluence',
    heName: 'התכנסות מחזורים',
    teacher: 'W.D. Gann',
    families: ['confluence'],
    configIds: ['cycle_confluence'],
    strategyIds: ['gann_time_cycle'],
    what: 'כששני מחזורי זמן או יותר (מעוגנים שונים) נופלים על אותו חלון, גאן ראה בזה סימן היפוך חזק במיוחד — "זמן ומחיר נסגרים יחד".',
    how: 'המוח מקבץ את כל תאריכי היעד של המחזורים לחלונות, ובודק אם חלון עם 2+ מחזורים באמת מייצר פיבוט לעומת חלון רגיל.',
    sourceUrl: 'https://www.traderslog.com/wd-gann',
  },
  {
    id: 'box',
    icon: '🔲',
    name: 'Gann Box 50%',
    heName: 'תיבת גאן · אחזור 50%',
    teacher: 'W.D. Gann',
    families: ['box'],
    configIds: ['box_50'],
    strategyIds: ['gann_swing_sq9'],
    what: 'אמצע הטווח (50%) הוא קו שיווי המשקל של התיבה. גאן השתמש בתיבות זמן-מחיר כדי לראות אם מחיר חוזר לאמצע וממשיך או נשבר דרכו.',
    how: 'המוח בודק כל חצייה של אמצע הטווח של 60 הנרות האחרונים: האם המחיר נדחה חזרה או ממשיך לחדור.',
    sourceUrl: 'https://www.traderslog.com/wd-gann',
  },
  {
    id: 'jenkins_abc',
    icon: '🔺',
    name: 'Points A, B, C & Time-Price Intersections',
    heName: 'נקודות A-B-C וצומתי זמן-מחיר',
    teacher: 'Michael S. Jenkins',
    families: [],
    configIds: [],
    strategyIds: ['gann_pro_confluence'],
    what: 'שלוש נקודות קיצון (A, B, C) מגדירות את הגאומטריה של השוק. מגל A→B ומנקודה C נבנים קווים אופקיים וזוויות, והצטלבות שלהם עם רמות מחיר יוצרת תאריכי מפנה.',
    how: 'מוצג בכלי ג׳נקינס בדף (גרף וצמתים) ומשמש את מנוע gann_pro_confluence. אינו נמדד בשער ההוכחה הסטטיסטי אלא מוצג ככלי ניתוח.',
    sourceUrl: 'https://www.traderslog.com/michael-jenkins',
  },
  {
    id: 'seasonal',
    icon: '🌘',
    name: 'Seasonal & Planetary Cycles',
    heName: 'עונתיות ומחזורים פלנטריים',
    teacher: 'W.D. Gann & Michael S. Jenkins',
    families: [],
    configIds: [],
    strategyIds: ['gann_pro_confluence'],
    what: 'גאן וג׳נקינס עסקו גם במחזורי שנה (עונות, תאריכי מפתח בלוח השנה) ובתנועות כוכבים. זה נשמר ככלי ניתוח וסידרוגרף — לא כתחזית מוכחת.',
    how: 'מוצג בכלי לוחות השנה והסידרוגרף. המוח אינו מכניס מחזורים פלנטריים לתחזית בוט אלא אם הם עומדים בשער ההוכחה על נתוני אמת.',
    sourceUrl: 'https://www.traderslog.com/wd-gann',
  },
];

export const GANN_METHOD_BY_ID = Object.fromEntries(GANN_METHODS.map((m) => [m.id, m]));

const WEB_QUERIES = [
  'Michael Jenkins Gann time price analysis',
  'Michael Jenkins square root calculator Gann',
  'W.D. Gann master time factor square of nine',
  'Gann angles 1x1 swing chart trading method',
  'Gann time cycles seasonal dates backtest',
  'Gann square of 9 trading strategy rules',
];

const YT_QUERIES = [
  'Michael Jenkins Gann time cycles',
  'Michael Jenkins Gann square root calculator',
  'W.D. Gann Square of 9 trading strategy',
  'Gann angles 1x1 swing chart tutorial',
];

const NOTABLE_RE = [
  ['jenkins', /michael\s*(s\.?\s*)?jenkins|\bjenkins\b/i],
  ['sq9', /square\s*of\s*(9|nine)|\bsq\s*9\b|\bsq9\b/i],
  ['sqrt', /square\s*root|sqrt|root\s*calculator/i],
  ['angles', /\bangles?\b|\bfan\b|1\s*x\s*1|45\s*(°|deg)/i],
  ['cycles', /time\s*cycle|\bcycles?\b|master\s*time|square\s*out/i],
  ['seasonal', /seasonal|solstice|equinox|eclipse|planetary|astro/i],
  ['swing', /swing\s*chart|\bswings?\b/i],
  ['strategy', /strategy|backtest|rules?|entry|exit|setup/i],
  ['gann', /\bgann\b|גאן/i],
];

function nowIso() { return new Date().toISOString(); }
function round2(n) { const v = Number(n); return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0; }
function round3(n) { const v = Number(n); return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0; }
function hashId(text) { return crypto.createHash('md5').update(String(text || '')).digest('hex').slice(0, 16); }

function withTimeout(promise, ms, fallback = null) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

function pushEvent(state, level, text) {
  if (!state || !Array.isArray(state.events)) state.events = [];
  state.events.unshift({
    id: `ev_gann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    level,
    kind: level,
    actor: '🔯 מוח גאן',
    text: String(text).slice(0, 400),
  });
  if (state.events.length > 350) state.events.length = 350;
}

function stripHtml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyResearch(text) {
  const tags = [];
  let relevance = 0;
  for (const [tag, re] of NOTABLE_RE) {
    if (re.test(text)) {
      tags.push(tag);
      relevance += tag === 'jenkins' ? 5 : tag === 'gann' ? 3 : tag === 'seasonal' ? 1 : 2;
    }
  }
  return { tags, relevance };
}

function parseRssItems(xml, limit = 8) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || ''))) && items.length < limit) {
    const block = m[1];
    const pick = (tag) => {
      const r = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
      return r ? stripHtml(r[1]) : '';
    };
    const title = pick('title');
    const link = pick('link') || pick('guid');
    const desc = pick('description');
    const pub = pick('pubDate');
    if (title) items.push({ title, link, desc, pub });
  }
  return items;
}

async function fetchTextTimeout(url, headers = {}, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AltaCapitalGannBrain/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml, text/html, */*',
        ...headers,
      },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function strategyForFamily(family) {
  if (family === 'time' || family === 'confluence' || family === 'jenkinsTime') return 'gann_time_cycle';
  return 'gann_swing_sq9';
}

function familyLabel(family) {
  const map = {
    time: 'מחזור זמן',
    jenkinsTime: 'ריבוע זמן ג׳נקינס',
    confluence: 'התכנסות מחזורים',
    price: 'רמת Sq9',
    jenkinsSqrt: 'שורש ג׳נקינס',
    angle: 'זווית מגן',
    angleBounce: 'זווית כנגיעה',
    jenkinsWave: 'זווית גל ג׳נקינס',
    box: 'תיבת גאן',
  };
  return map[family] || family;
}

async function getCandlesForGann(brain, symbol, tf, limit = 3000) {
  try {
    const cached = brain.readCachedCandles(symbol, tf, limit);
    if (cached?.candles?.length >= 300) return cached.candles;
  } catch { /* ignore */ }
  try {
    const { getCandles } = await import('./market.js');
    const fetched = await withTimeout(getCandles(symbol, tf, { limit, force: false }), 20000, null);
    if (fetched?.length >= 300 && !fetched.__synthetic) {
      try { brain.upsertCachedCandles(symbol, tf, fetched, fetched.__provider || 'Live'); } catch { /* ignore */ }
      return fetched;
    }
  } catch { /* ignore */ }
  try {
    const stale = brain.readCachedCandles(symbol, tf, limit);
    if (stale?.candles?.length >= 300) return stale.candles;
  } catch { /* ignore */ }
  return null;
}

// ---------------------------------------------------------------------------
// 1. PROVE — cumulative proof of every Gann/Jenkins configuration on real data
// ---------------------------------------------------------------------------
export async function runGannProofStep(state, { brain, maxSeries = 4, budgetMs = 30000, log = () => {} } = {}) {
  const out = { ok: false, series: 0, tested: 0, proven: 0, events: 0, skipped: true, seriesKeys: [] };
  if (!brain?.isBrainDbAvailable?.()) return out;
  const started = Date.now();
  const meta = brain.listCandleSeriesMeta().filter((m) => Number(m.cnt) >= 300);
  if (!meta.length) return out;
  const proofs = brain.listGannProofs({ limit: 2000 });
  const lastBySeries = new Map();
  for (const p of proofs) {
    const k = `${p.symbol}|${p.tf}`;
    const ts = Date.parse(p.measuredAt || '') || 0;
    if (ts > (lastBySeries.get(k) || 0)) lastBySeries.set(k, ts);
  }
  const tfRank = { '1d': 0, '4h': 1, '1h': 2, '1w': 3 };
  const todo = meta
    .map((m) => ({
      symbol: m.symbol,
      tf: String(m.tf || '1d').toLowerCase(),
      bars: Number(m.cnt) || 0,
      last: lastBySeries.get(`${m.symbol}|${String(m.tf || '1d').toLowerCase()}`) || 0,
    }))
    .sort((a, b) => (a.last - b.last) || ((tfRank[a.tf] ?? 9) - (tfRank[b.tf] ?? 9)) || (b.bars - a.bars));

  out.skipped = false;
  const touchedConfigs = new Map();
  let processed = 0;
  for (const item of todo) {
    if (processed >= maxSeries || Date.now() - started > budgetMs) break;
    const candles = await getCandlesForGann(brain, item.symbol, item.tf, 4000);
    if (!candles || candles.length < 120) continue;
    processed += 1;
    out.series += 1;
    out.seriesKeys.push(`${item.symbol}|${item.tf}`);
    let lab;
    try { lab = runGannLab(candles, { lookback: 12 }); } catch (err) {
      log(`[gann-brain] lab failed ${item.symbol} ${item.tf}: ${err.message}`);
      continue;
    }
    if (!lab?.ok) continue;
    const measuredAt = nowIso();
    const lastBarDate = new Date(candles[candles.length - 1].t).toISOString().slice(0, 10);
    const events = [];
    for (const row of lab.rows) {
      out.tested += 1;
      if (row.samples < 1) continue;
      brain.upsertGannProof({
        configId: row.id,
        family: row.family,
        symbol: item.symbol,
        tf: item.tf,
        samples: row.samples,
        hits: row.hits,
        hitRate: row.hitRate,
        baseline: row.baseline,
        lift: row.lift,
        pass: row.pass,
        bars: lab.bars,
        fromTs: lab.from,
        toTs: lab.to,
        reasons: row.reasons || [],
        measuredAt,
      });
      touchedConfigs.set(row.id, row.family);
      if (!row.pass) continue;
      out.proven += 1;
      // Real dated events: cycle hits already printed on this asset's history.
      for (const d of row.examples || []) {
        if (!d) continue;
        events.push({
          id: `ev_${row.id}_${item.symbol}_${item.tf}_${d}`,
          configId: row.id,
          family: row.family,
          symbol: item.symbol,
          tf: item.tf,
          date: d,
          kind: 'cycle_hit',
          title: `${row.label} פגע בפיבוט אמיתי ב-${item.symbol} ${item.tf}`,
          detail: `מדגם ${row.samples} · פגיעה ${Math.round((row.hitRate || 0) * 100)}% · ליפט ${row.lift} (בסיס ${Math.round((row.baseline || 0) * 100)}%) · ${row.origin || ''}`,
          hitRate: row.hitRate,
          lift: row.lift,
        });
      }
      // Proven levels: nearest levels produced by this configuration.
      if (row.family === 'price' || row.family === 'jenkinsSqrt') {
        for (const lv of (lab.forecast?.levels || []).filter((l) => l.config === row.label).slice(0, 2)) {
          events.push({
            id: `ev_${row.id}_${item.symbol}_${item.tf}_${lv.price}`,
            configId: row.id,
            family: row.family,
            symbol: item.symbol,
            tf: item.tf,
            date: lastBarDate,
            kind: 'level',
            title: `${lv.side} מוכחת ב-${lv.price} (${row.label})`,
            detail: `מרחק ${lv.distPct > 0 ? '+' : ''}${lv.distPct}% מהמחיר · החזיקה ${Math.round((lv.holdRate || 0) * 100)}% מהנגיעות`,
            hitRate: lv.holdRate ?? row.hitRate,
            lift: row.lift,
          });
        }
      }
    }
    // Forward proven time windows (what the theory says about the next dates).
    for (const d of (lab.forecast?.dates || []).slice(0, 2)) {
      events.push({
        id: `ev_window_${item.symbol}_${item.tf}_${d.date}_${d.configs?.join('_') || ''}`,
        configId: (d.configs || [])[0] || null,
        family: 'time',
        symbol: item.symbol,
        tf: item.tf,
        date: d.date,
        kind: 'window',
        title: `חלון זמן מוכח ל-${item.symbol} ${item.tf}: ${d.date} (בעוד ${d.daysAhead} ימים)`,
        detail: `${d.strength} מחזורים מצביעים · ${(d.configs || []).join(', ')} · ביטחון ${d.confidence}%`,
        hitRate: 0,
        lift: 0,
      });
    }
    if (events.length) {
      brain.upsertGannEvents(events);
      out.events += events.length;
    }
    log(`[gann-brain] proof ${item.symbol} ${item.tf}: ${lab.passed}/${lab.tested} proven · ${lab.bars} bars`);
  }

  // Proof evolution: one history row per touched configuration per run.
  if (touchedConfigs.size) {
    const all = brain.listGannProofs({ limit: 2000 });
    const agg = new Map();
    for (const p of all) {
      const cell = agg.get(p.configId) || { family: p.family, series: 0, pass: 0, hitSum: 0, liftSum: 0, samples: 0 };
      cell.series += 1;
      if (p.pass) cell.pass += 1;
      cell.hitSum += Number(p.hitRate) || 0;
      cell.liftSum += Number(p.lift) || 0;
      cell.samples += Number(p.samples) || 0;
      agg.set(p.configId, cell);
    }
    const measuredAt = nowIso();
    const histRows = [];
    for (const [configId, family] of touchedConfigs) {
      const cell = agg.get(configId);
      if (!cell || !cell.series) continue;
      histRows.push({
        configId,
        family,
        measuredAt,
        seriesCount: cell.series,
        passCount: cell.pass,
        avgHitRate: round3(cell.hitSum / cell.series),
        avgLift: round2(cell.liftSum / cell.series),
        samples: cell.samples,
      });
    }
    brain.insertGannProofHistory(histRows);
  }

  out.ok = true;
  return out;
}

// ---------------------------------------------------------------------------
// 2. RESEARCH — continuous web + YouTube research (Michael Jenkins first)
// ---------------------------------------------------------------------------
export async function runGannResearchStep(state, { brain, budgetMs = 35000, force = false, log = () => {} } = {}) {
  const out = { ok: false, skipped: true, items: 0, newItems: 0, youtube: 0, web: 0, digest: null };
  if (!brain?.isBrainDbAvailable?.()) return out;
  const ttl = Number(process.env.GANN_RESEARCH_TTL_MS) || 6 * 3600_000;
  const lastAt = Number(brain.brainMetaGet?.('gannResearchAt') || 0);
  if (!force && lastAt && (Date.now() - lastAt) < ttl) {
    out.digest = brain.brainMetaGet?.('gannBrainDigest') || null;
    return out;
  }
  out.skipped = false;
  const started = Date.now();
  const foundAt = nowIso();
  const items = [];

  // Web: Bing RSS + Google News RSS (zero-key, real fetched titles & links).
  await Promise.all(WEB_QUERIES.map(async (q, i) => {
    if (Date.now() - started > budgetMs * 0.6) return;
    try {
      const xml = await fetchTextTimeout(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}`, {}, 8000);
      for (const it of parseRssItems(xml, 5)) {
        const text = `${it.title} ${it.desc}`;
        const { tags, relevance } = classifyResearch(text);
        if (relevance < 2) continue;
        items.push({
          id: `web_${hashId(it.link || it.title)}`,
          kind: 'web',
          source: 'Bing RSS',
          title: it.title,
          url: it.link,
          publishedAt: it.pub || null,
          summary: (it.desc || '').slice(0, 420),
          tags,
          relevance,
          foundAt,
        });
        out.web += 1;
      }
    } catch { /* single query failure is fine */ }
    if (i % 2 === 0) {
      try {
        const xml = await fetchTextTimeout(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, {}, 8000);
        for (const it of parseRssItems(xml, 4)) {
          const text = `${it.title} ${it.desc}`;
          const { tags, relevance } = classifyResearch(text);
          if (relevance < 2) continue;
          items.push({
            id: `news_${hashId(it.link || it.title)}`,
            kind: 'web',
            source: 'Google News',
            title: it.title,
            url: it.link,
            publishedAt: it.pub || null,
            summary: (it.desc || '').slice(0, 420),
            tags,
            relevance,
            foundAt,
          });
          out.web += 1;
        }
      } catch { /* ignore */ }
    }
  }));

  // YouTube: reuse the existing YouTube scout (Atom feeds + live search) with Jenkins queries.
  try {
    const remaining = Math.max(4000, budgetMs - (Date.now() - started));
    const { handleMarketRequest } = await import('../netlify/functions/market.mjs');
    const yt = await withTimeout(
      handleMarketRequest({ action: 'youtube_scout', queries: YT_QUERIES.join('|') }),
      remaining,
      null,
    );
    for (const v of (yt?.videos || [])) {
      const title = String(v.title || '').trim();
      if (!title) continue;
      const text = `${title} ${v.snippet || ''} ${v.channel || ''}`;
      const { tags, relevance } = classifyResearch(text);
      if (relevance < 2) continue;
      const url = v.url || (v.videoId ? `https://www.youtube.com/watch?v=${v.videoId}` : '');
      items.push({
        id: `yt_${hashId(v.videoId || url || title)}`,
        kind: 'youtube',
        source: v.source || 'YouTube',
        title,
        url,
        channel: v.channel || '',
        publishedAt: v.published || null,
        summary: String(v.snippet || '').slice(0, 420),
        tags,
        relevance,
        foundAt,
      });
      out.youtube += 1;
    }
  } catch (err) {
    log(`[gann-brain] youtube research skipped: ${err.message}`);
  }

  // Deduplicate by id/title and keep the most relevant.
  const seen = new Set();
  const unique = items
    .sort((a, b) => b.relevance - a.relevance)
    .filter((it) => {
      const k = it.id || it.title.toLowerCase().slice(0, 70);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 80);

  if (unique.length) {
    out.items = brain.upsertGannResearch(unique);
    const prevIds = new Set((brain.listGannResearch({ limit: 600 }) || []).map((r) => r.id));
    out.newItems = unique.filter((it) => !prevIds.has(it.id)).length;
  }
  try { brain.brainMetaSet('gannResearchAt', Date.now()); } catch { /* ignore */ }

  // Optional grounded AI digest with the local model: uses ONLY the fetched titles/tags.
  const digest = brain.brainMetaGet?.('gannBrainDigest') || null;
  const jenkinsTop = unique.filter((it) => (it.tags || []).includes('jenkins')).slice(0, 4);
  if (unique.length >= 2 && (Date.now() - started) < budgetMs) {
    try {
      const { chatDetailed } = await import('./llm.js');
      const lines = unique.slice(0, 10).map((it) => `- [${it.kind === 'youtube' ? 'YouTube' : 'Web'}] ${it.title}${it.channel ? ` (${it.channel})` : ''} · תגיות: ${(it.tags || []).join(', ')}`).join('\n');
      const res = await withTimeout(chatDetailed({
        system: 'אתה מוח הגאן של Alta Capital. כתוב 3 נקודות קצרות בעברית (בלי JSON) על שיטות גאן ומייקל ג׳נקינס שאפשר לבדוק כעת על נתוני אמת. הסתמך רק על הכותרות שסופקו — אל תמציא מקורות או מספרים.',
        messages: [{ role: 'user', content: `מחקרים חדשים שנסרקו מהאינטרנט ומיוטיוב:\n${lines}` }],
        maxTokens: 320,
        preferLocal: true,
        preferWeb: false,
      }), Math.min(25000, Math.max(5000, budgetMs - (Date.now() - started))), null);
      if (res?.text) {
        const next = {
          at: Date.now(),
          text: String(res.text).slice(0, 1200),
          provider: res.provider || 'ollama',
          model: res.model || null,
          jenkinsItems: jenkinsTop.length,
        };
        try { brain.brainMetaSet('gannBrainDigest', next); } catch { /* ignore */ }
        out.digest = next;
      }
    } catch { /* AI digest is optional */ }
  }

  out.ok = true;
  out.digest = out.digest || digest;
  log(`[gann-brain] research: web=${out.web} youtube=${out.youtube} saved=${out.items} new=${out.newItems}`);
  return out;
}

// ---------------------------------------------------------------------------
// 3. DEPLOY — proven Gann configurations become bots that go on air
// ---------------------------------------------------------------------------
export async function runGannBotStep(state, { brain, spawnBot = null, maxTests = 2, budgetMs = 45000, log = () => {}, allowLegacyAutoQueue = null } = {}) {
  const out = { ok: false, skipped: true, queued: 0, tested: 0, graduated: 0, trashed: 0, live: 0, spawned: [], safetyStop: false };
  if (!brain?.isBrainDbAvailable?.()) return out;
  if (!state || typeof state !== 'object') return out;
  out.skipped = false;
  // PAPER-ONLY SAFETY STOP: the old lab protocol is not proof. Passers from gann_proofs
  // must not auto-queue bots, enter the factory, or spawn desks. Only an explicit
  // operator opt-in (GANN_LEGACY_AUTOQUEUE=1) re-enables the old path.
  const legacyEnabled = allowLegacyAutoQueue ?? (process.env.GANN_LEGACY_AUTOQUEUE === '1');
  if (!legacyEnabled) {
    out.ok = true;
    out.safetyStop = true;
    out.paperOnly = true;
    out.reason = 'paper-only safety stop: old-lab passers cannot auto-queue Gann bots';
    log('[gann-brain] bot step stopped by paper-only safety stop (old lab passers cannot auto-queue)');
    return out;
  }
  const started = Date.now();
  const remaining = () => Math.max(0, budgetMs - (Date.now() - started));

  // 3a. Queue: every market whose best proven Gann configuration is not yet a bot.
  const proofs = brain.listGannProofs({ limit: 2000, passOnly: true });
  const bestByMarket = new Map();
  for (const p of proofs) {
    const key = `${p.symbol}|${p.tf}`;
    const score = (Number(p.lift) || 0) * (Number(p.hitRate) || 0) * Math.log10(10 + (Number(p.samples) || 0));
    const cur = bestByMarket.get(key);
    if (!cur || score > cur.score) bestByMarket.set(key, { ...p, score });
  }
  const existing = brain.listGannBots({ limit: 400 });
  const byIdent = new Map(existing.map((b) => [`${b.strategyId}|${b.symbol}|${b.tf}`, b]));
  for (const p of bestByMarket.values()) {
    const strategyId = strategyForFamily(p.family);
    const ident = `${strategyId}|${p.symbol}|${p.tf}`;
    const ex = byIdent.get(ident);
    if (ex) {
      const ageMs = Date.now() - (Date.parse(ex.updatedAt || '') || 0);
      if (['backtested', 'entity', 'live', 'retired'].includes(ex.stage)) continue;
      if (ex.stage === 'trashed' && ageMs < 24 * 3600_000) continue;
      if (ex.stage === 'backtesting' && ageMs < 2 * 3600_000) continue;
      if (ex.stage === 'queued' && ex.configId === p.configId) continue;
    }
    const id = `gbot_${strategyId}_${p.symbol}_${p.tf}`;
    brain.upsertGannBot({
      id,
      configId: p.configId,
      family: p.family,
      strategyId,
      symbol: p.symbol,
      tf: p.tf,
      stage: 'queued',
      note: `הוכחה: ${p.configId} · פגיעה ${Math.round((p.hitRate || 0) * 100)}% · ליפט ${p.lift} · ${p.samples} מבחנים`,
      updatedAt: nowIso(),
    });
    out.queued += 1;
  }

  // 3b. Test queued candidates through the deterministic factory (backtest → proof).
  const queued = brain.listGannBots({ limit: 200, stage: 'queued' })
    .sort((a, b) => (Number(b.oosReturn) || 0) - (Number(a.oosReturn) || 0));
  let factory = null;
  let uploadEntity = null;
  try { factory = await import('./deterministic_research_factory.js'); } catch { /* ignore */ }
  try { ({ uploadBotEntity: uploadEntity } = await import('./bot_entity_engine.mjs')); } catch { /* ignore */ }

  for (const bot of queued) {
    if (out.tested >= maxTests || remaining() < 10000) break;
    const symbol = bot.symbol;
    const tf = safeTf(bot.tf, '1d');
    const strategyId = bot.strategyId;
    const candles = await getCandlesForGann(brain, symbol, tf, 3000);
    if (!candles || candles.length < 300) {
      brain.upsertGannBot({ ...bot, stage: 'trashed', note: 'אין מספיק נתוני אמת', updatedAt: nowIso() });
      continue;
    }
    brain.upsertGannBot({ ...bot, stage: 'backtesting', updatedAt: nowIso() });
    out.tested += 1;
    const cfgRow = GANN_LAB_CONFIGS.find((c) => c.id === bot.configId);
    const bp = {
      botId: bot.id,
      name: `🔯 גאן · ${cfgRow?.label || strategyId} · ${symbol} ${tf}`,
      symbol,
      tf,
      strategyId,
      source: 'Gann Brain',
      title: `בוט גאן שנבנה מהוכחה על נתוני אמת: ${bot.configId} על ${symbol} ${tf}`,
    };
    let ev = null;
    try {
      if (!factory?.evolveBotToProfitability) throw new Error('factory unavailable');
      ev = factory.evolveBotToProfitability({ blueprint: bp, candles, holdoutFrac: 0.25 });
    } catch (err) {
      log(`[gann-brain] bot test failed ${bot.id}: ${err.message}`);
      brain.upsertGannBot({ ...bot, stage: 'trashed', note: err.message.slice(0, 200), updatedAt: nowIso() });
      out.trashed += 1;
      continue;
    }
    const audit = ev?.strictAudit || null;
    const oos = audit?.regular?.oos || {};
    const summary = ev?.evolutionSummary || {};
    try {
      brain.recordExperiment({
        id: `gbot_${bot.id}_${Date.now().toString(36)}`,
        deskId: bot.id,
        symbol,
        tf,
        strategyId,
        params: ev?.winningParams || null,
        oosReturn: Number(oos.totalReturnPct ?? summary.finalHoldoutPct) || 0,
        inSampleReturn: null,
        profitFactor: Number(oos.profitFactor ?? summary.finalOosPf) || 0,
        maxDd: Number(oos.maxDrawdownPct ?? audit?.regular?.fullRealistic?.intrabarMaxDrawdownPct) || null,
        trades: Number(oos.trades) || 0,
        robustness: Number(audit?.readinessScore) || null,
        published: !!ev?.graduated,
        aiProvider: 'gann-brain',
      });
    } catch { /* non-fatal */ }

    if (ev?.graduated) {
      out.graduated += 1;
      const entity = uploadEntity
        ? await uploadEntity(state, {
            ev,
            symbol,
            tf,
            brain,
            log,
            source: 'gann_brain',
            reasonPrefix: `🔯 גאן מוכח (${bot.configId})`,
          }).catch(() => null)
        : null;
      let deskId = null;
      if (spawnBot) {
        deskId = `gann_brain_${strategyId}_${symbol}_${tf}`;
        try {
          await spawnBot({
            deskId,
            label: `🔯 גאן · ${cfgRow?.label || strategyId} · ${symbol} ${tf}`,
            symbol,
            tf,
            strategyId,
            params: ev.winningParams || {},
            source: 'gann_brain',
            creator: 'מוח גאן (W.D. Gann / Michael Jenkins)',
            techniqueHe: cfgRow?.label || strategyId,
            title: bp.title,
          });
          out.spawned.push({ deskId, symbol, tf, strategyId });
        } catch (err) {
          log(`[gann-brain] spawn failed ${bot.id}: ${err.message}`);
          deskId = null;
        }
      }
      brain.upsertGannBot({
        ...bot,
        stage: 'entity',
        entityId: entity?.id || null,
        deskId,
        oosReturn: Number(oos.totalReturnPct) || 0,
        profitFactor: Number(oos.profitFactor) || 0,
        holdoutPct: Number(summary.finalHoldoutPct) || 0,
        readiness: Number(audit?.readinessScore) || 0,
        note: `אומת (${ev.status}) · Holdout ${summary.finalHoldoutPct ?? 0}% · Stability ${summary.stabilityPct ?? 0}%`,
        updatedAt: nowIso(),
      });
      pushEvent(state, 'ok', `🔯 מוח גאן: בוט גאן חדש עלה לאוויר — ${bp.name} (${ev.status}, Holdout +${summary.finalHoldoutPct ?? 0}%)`);
    } else {
      out.trashed += 1;
      const reason = (ev?.rejectionReasons || [])[0] || ev?.status || 'נכשל בשער המציאות';
      brain.upsertGannBot({
        ...bot,
        stage: 'trashed',
        oosReturn: Number(oos.totalReturnPct) || 0,
        profitFactor: Number(oos.profitFactor) || 0,
        note: String(reason).slice(0, 220),
        updatedAt: nowIso(),
      });
    }
  }

  // 3c. Retry desk spawn for proven entities that were uploaded in a step without spawnBot.
  if (spawnBot) {
    for (const bot of brain.listGannBots({ limit: 300 })) {
      if (bot.stage !== 'entity' || bot.deskId) continue;
      const deskId = `gann_brain_${bot.strategyId}_${bot.symbol}_${bot.tf}`;
      try {
        await spawnBot({
          deskId,
          label: `🔯 גאן · ${bot.configId || bot.strategyId} · ${bot.symbol} ${bot.tf}`,
          symbol: bot.symbol,
          tf: bot.tf,
          strategyId: bot.strategyId,
          source: 'gann_brain',
          creator: 'מוח גאן (W.D. Gann / Michael Jenkins)',
          techniqueHe: bot.configId || bot.strategyId,
          title: `בוט גאן מוכח: ${bot.configId}`,   
        });
        brain.upsertGannBot({ ...bot, deskId, updatedAt: nowIso() });
        out.spawned.push({ deskId, symbol: bot.symbol, tf: bot.tf, strategyId: bot.strategyId });
      } catch (err) {
        log(`[gann-brain] desk spawn retry failed ${bot.id}: ${err.message}`);
      }
    }
  }

  // 3d. Sync the pipeline with the live/paper state of the desks.
  const desks = Array.isArray(state.desks) ? state.desks : [];
  for (const bot of brain.listGannBots({ limit: 300 })) {
    if (!bot.deskId) continue;
    const desk = desks.find((d) => d && d.id === bot.deskId);
    if (!desk) continue;
    let stage = bot.stage;
    if (desk.status === 'live') { stage = 'live'; out.live += 1; }
    else if (desk.status === 'retired') stage = 'retired';
    else if (['optimizing', 'dry-run', 'research'].includes(desk.status)) stage = 'entity';
    const liveReturn = Number(desk.livePnl) || 0;
    const liveTrades = (desk.liveTrades || []).length;
    if (stage !== bot.stage || round2(liveReturn) !== round2(bot.liveReturn) || liveTrades !== (bot.liveTrades || 0)) {
      brain.upsertGannBot({
        ...bot,
        stage,
        liveReturn: round2(liveReturn),
        liveTrades,
        updatedAt: nowIso(),
      });
    }
  }

  out.ok = true;
  return out;
}

// ---------------------------------------------------------------------------
// Summary for state mirror + API + UI
// ---------------------------------------------------------------------------
export function buildGannBrainSummary(state, brain, digest = null) {
  const proofs = brain.listGannProofs({ limit: 2000 });
  const history = brain.listGannProofHistory({ limit: 600 });
  const events = brain.listGannEvents({ limit: 24 });
  const research = brain.listGannResearch({ limit: 30 });
  const bots = brain.listGannBots({ limit: 24 });
  const stats = brain.getGannBrainStats();
  const meta = brain.brainMetaGet?.('gannBrain') || {};
  const aiDigest = digest || brain.brainMetaGet?.('gannBrainDigest') || null;

  // Per-configuration aggregate across all assets & frames.
  const cfgAgg = new Map();
  for (const p of proofs) {
    const cell = cfgAgg.get(p.configId) || {
      id: p.configId,
      family: p.family,
      assets: new Set(),
      provenAssets: 0,
      testedAssets: 0,
      hitSum: 0,
      liftSum: 0,
      samples: 0,
      maxLift: 0,
    };
    cell.assets.add(`${p.symbol}|${p.tf}`);
    cell.testedAssets += 1;
    if (p.pass) cell.provenAssets += 1;
    cell.hitSum += Number(p.hitRate) || 0;
    cell.liftSum += Number(p.lift) || 0;
    cell.samples += Number(p.samples) || 0;
    cell.maxLift = Math.max(cell.maxLift, Number(p.lift) || 0);
    cfgAgg.set(p.configId, cell);
  }
  const cfgMeta = Object.fromEntries(GANN_LAB_CONFIGS.map((c) => [c.id, c]));
  const topConfigs = [...cfgAgg.values()]
    .map((c) => ({
      id: c.id,
      family: c.family,
      label: cfgMeta[c.id]?.label || c.id,
      origin: cfgMeta[c.id]?.origin || '',
      rule: cfgMeta[c.id]?.rule || '',
      assets: c.assets.size,
      testedAssets: c.testedAssets,
      provenAssets: c.provenAssets,
      avgHitRate: round3(c.hitSum / Math.max(1, c.testedAssets)),
      avgLift: round2(c.liftSum / Math.max(1, c.testedAssets)),
      maxLift: round2(c.maxLift),
      samples: c.samples,
      passRate: round3(c.provenAssets / Math.max(1, c.testedAssets)),
    }))
    .sort((a, b) => (b.provenAssets - a.provenAssets) || (b.avgLift - a.avgLift) || (b.avgHitRate - a.avgHitRate))
    .slice(0, 24);

  // Methods: live proof status of each Gann / Jenkins theory.
  const botsByStrategy = (sid) => bots.filter((b) => b.strategyId === sid).length;
  const methods = GANN_METHODS.map((m) => {
    const rows = (m.configIds || []).map((id) => cfgAgg.get(id)).filter(Boolean);
    const testedAssets = rows.reduce((s, r) => s + r.testedAssets, 0);
    const provenAssets = rows.reduce((s, r) => s + r.provenAssets, 0);
    const hitSum = rows.reduce((s, r) => s + r.hitSum, 0);
    const liftSum = rows.reduce((s, r) => s + r.liftSum, 0);
    const samples = rows.reduce((s, r) => s + r.samples, 0);
    const provenConfigs = rows.filter((r) => r.provenAssets > 0).length;
    const tested = testedAssets > 0;
    return {
      id: m.id,
      icon: m.icon,
      name: m.name,
      heName: m.heName,
      teacher: m.teacher,
      what: m.what,
      how: m.how,
      sourceUrl: m.sourceUrl,
      configIds: m.configIds,
      strategyIds: m.strategyIds,
      tested,
      testedAssets,
      provenAssets,
      provenConfigs,
      totalConfigs: (m.configIds || []).length,
      avgHitRate: tested ? round3(hitSum / testedAssets) : 0,
      avgLift: tested ? round2(liftSum / testedAssets) : 0,
      samples,
      bots: (m.strategyIds || []).reduce((s, sid) => s + botsByStrategy(sid), 0),
      status: !tested ? 'tool' : provenAssets > 0 ? 'proven' : 'testing',
    };
  });

  // Proof evolution: overall average per measurement minute.
  const buckets = new Map();
  for (const h of history) {
    const key = String(h.measuredAt || '').slice(0, 16);
    const cell = buckets.get(key) || { at: key, hitSum: 0, liftSum: 0, n: 0, pass: 0, series: 0 };
    cell.hitSum += h.avgHitRate;
    cell.liftSum += h.avgLift;
    cell.n += 1;
    cell.pass += h.passCount;
    cell.series += h.seriesCount;
    buckets.set(key, cell);
  }
  const evolution = [...buckets.values()]
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
    .map((c) => ({
      at: c.at,
      avgHitRate: round3(c.hitSum / Math.max(1, c.n)),
      avgLift: round2(c.liftSum / Math.max(1, c.n)),
      provenShare: c.series ? round3(c.pass / c.series) : 0,
      configs: c.n,
    }))
    .slice(-30);

  const desks = Array.isArray(state?.desks) ? state.desks : [];
  const gannDesks = desks.filter((d) => d && /^gann_/.test(String(d.strategyId || '')));
  const liveGannDesks = gannDesks.filter((d) => d.status === 'live').length;

  return {
    updatedAt: nowIso(),
    lastProofAt: meta.lastProofAt || null,
    lastResearchAt: meta.lastResearchAt || null,
    lastBotAt: meta.lastBotAt || null,
    totals: {
      seriesTested: stats.series,
      proofs: stats.proofs,
      provenProofs: stats.proven,
      configsProven: stats.configs,
      researchItems: stats.research,
      events: stats.events,
      botsQueued: bots.filter((b) => b.stage === 'queued' || b.stage === 'backtesting').length,
      botsBacktested: bots.filter((b) => b.stage === 'entity' || b.stage === 'live').length,
      botsEntities: (state?.botEntities || []).filter((e) => e.source === 'gann_brain').length,
      botsLive: Math.max(stats.live, liveGannDesks),
      botsTrashed: bots.filter((b) => b.stage === 'trashed' || b.stage === 'retired').length,
      gannDesks: gannDesks.length,
      gannDesksLive: liveGannDesks,
    },
    methods,
    topConfigs,
    history: evolution,
    events,
    research,
    bots,
    digest: aiDigest,
    gates: GANN_LAB_GATES,
  };
}

/**
 * Main Gann Brain step — called from brain_cycle.mjs on every 24/7 firm cycle.
 */
export async function runGannBrainStep(state, {
  spawnBot = null,
  budgetMs = 90000,
  maxProofSeries = 4,
  maxBotTests = 2,
  forceResearch = false,
  log = () => {},
} = {}) {
  const out = { ok: false, skipped: true, proof: null, research: null, bots: null, summary: null };
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { /* ignore */ }
  if (!brain?.isBrainDbAvailable?.()) return out;
  if (!state || typeof state !== 'object') return out;
  out.skipped = false;
  const started = Date.now();
  const remaining = () => Math.max(0, budgetMs - (Date.now() - started));

  // 1) Proof accumulation on real candles
  try {
    out.proof = await runGannProofStep(state, {
      brain,
      maxSeries: maxProofSeries,
      budgetMs: Math.min(35000, Math.max(6000, Math.floor(remaining() * 0.35))),
      log,
    });
  } catch (err) { log(`[gann-brain] proof step failed: ${err.message}`); }

  // 2) Continuous research (web + YouTube, Michael Jenkins first)
  try {
    out.research = await runGannResearchStep(state, {
      brain,
      budgetMs: Math.min(35000, Math.max(5000, Math.floor(remaining() * 0.45))),
      force: forceResearch,
      log,
    });
  } catch (err) { log(`[gann-brain] research step failed: ${err.message}`); }

  // 3) Proven configurations → bots (backtest → entity → desk on air)
  try {
    out.bots = await runGannBotStep(state, {
      brain,
      spawnBot,
      maxTests: maxBotTests,
      budgetMs: Math.min(45000, Math.max(5000, remaining() - 2000)),
      log,
    });
  } catch (err) { log(`[gann-brain] bot step failed: ${err.message}`); }

  // 4) Summary → state mirror + SQLite meta
  try {
    const summary = buildGannBrainSummary(state, brain, out.research?.digest || null);
    const prev = brain.brainMetaGet?.('gannBrain') || {};
    const meta = {
      ...prev,
      updatedAt: summary.updatedAt,
      lastProofAt: out.proof?.skipped ? (prev.lastProofAt || null) : nowIso(),
      lastResearchAt: out.research && !out.research.skipped ? nowIso() : (prev.lastResearchAt || null),
      lastBotAt: out.bots && !out.bots.skipped ? nowIso() : (prev.lastBotAt || null),
    };
    summary.lastProofAt = meta.lastProofAt;
    summary.lastResearchAt = meta.lastResearchAt;
    summary.lastBotAt = meta.lastBotAt;
    state.gannBrain = summary;
    try {
      brain.brainMetaSet('gannBrain', {
        updatedAt: meta.updatedAt,
        lastProofAt: meta.lastProofAt,
        lastResearchAt: meta.lastResearchAt,
        lastBotAt: meta.lastBotAt,
        totals: summary.totals,
      });
    } catch { /* ignore */ }
    out.summary = {
      totals: summary.totals,
      methodsProven: summary.methods.filter((m) => m.status === 'proven').length,
    };
  } catch (err) { log(`[gann-brain] summary failed: ${err.message}`); }

  out.ok = true;
  log(`[gann-brain] proof series+${out.proof?.series || 0} proven+${out.proof?.proven || 0} · research items ${out.research?.items || 0} (yt ${out.research?.youtube || 0}/web ${out.research?.web || 0}) · bots queued+${out.bots?.queued || 0} tested ${out.bots?.tested || 0} graduated ${out.bots?.graduated || 0} live ${out.bots?.live || 0}`);
  return out;
}

/** Full report for GET /api/gann-brain (Base Server). */
export async function getGannBrainReport({ state = null } = {}) {
  let brain = null;
  try { brain = await import('../brain_db.mjs'); } catch { /* ignore */ }
  if (!brain?.isBrainDbAvailable?.()) {
    return { ok: false, error: 'SQLite brain not available on this host' };
  }
  let st = state;
  if (!st) {
    try {
      const { store } = await import('./store.js');
      st = store.state;
    } catch { st = null; }
  }
  const summary = buildGannBrainSummary(st, brain);
  return {
    ok: true,
    provider: 'Local SQLite (data/alta.db)',
    ...summary,
    gates: GANN_LAB_GATES,
  };
}
