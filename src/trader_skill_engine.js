// Alta Capital — Dedicated jakeschincariol/trader-skill Integration & $1,000 Paper Evaluation Engine
// Ports all 11 skills from https://github.com/jakeschincariol/trader-skill (MIT License) into
// pure isomorphic JS (runs in Browser, Cloudflare Workers, Base Server & Node.js):
//   1. trader-copycat   (23 verified SEC EDGAR 13F-HR filers + target weights)
//   2. trader-pelosi    (US House PTR Congress trade feed integration)
//   3. trader-analyst   (SEC EDGAR XBRL CompanyFacts metrics)
//   4. trader-screener  (rules-based fundamental filter + weighted ranker)
//   5. trader-news      (SEC 8-K + Yahoo RSS news signals)
//   6. trader-budget    (iterative cap-redistribution & cash-buffer position sizer)
//   7. trader-risk      (9-gate sequential pre-trade risk firewall with order fingerprints)
//   8. trader-rebalance (drift-band portfolio rebalancer, sells-first, buffer-preserving)
//   9. trader-tax       (FIFO/HIFO tax lots, 30-day wash-sale audit, TLH + 25% Israeli CGT)
//  10. trader-alerts    (price & drawdown alert evaluator)
//  11. trader-broker    (human-in-the-loop approval ticket queue: never trades without yes)

export const TRADER_SKILL_REPO = {
  owner: 'jakeschincariol',
  repo: 'trader-skill',
  url: 'https://github.com/jakeschincariol/trader-skill',
  license: 'MIT',
  skillsCount: 11,
};

export const TRADER_SKILL_SKILLS = [
  { id: 'trader-copycat', icon: '🏛️', name: 'Copycat (13F-HR)', desc: 'שואב תיקים מוסדיים ישירות מ־SEC EDGAR 13F-HR XML ומחשב משקלים ושינויים רבעוניים.' },
  { id: 'trader-pelosi', icon: '🦅', name: 'Pelosi / Congress PTR', desc: 'קורא דיווחי עסקאות חברי קונגרס (STOCK Act) מ־House Clerk.' },
  { id: 'trader-analyst', icon: '📊', name: 'Analyst (XBRL)', desc: 'מנתח דוחות SEC XBRL: צמיחת הכנסות, שולי רווח תפעולי, EPS ומכפיל.' },
  { id: 'trader-screener', icon: '🎯', name: 'Screener', desc: 'מסנן ומדרג מניות לפי כללים פונדמנטליים (Rev≥10%, Margin≥25%, P/E≤35).' },
  { id: 'trader-news', icon: '📰', name: 'News & SEC 8-K', desc: 'סורק דיווחי 8-K מיידיים וחדשות Yahoo RSS על האחזקות שלך.' },
  { id: 'trader-budget', icon: '💵', name: 'Budget Sizer', desc: 'מחלק תקציב ($1,000) עם כרית מזומן 10%, תקרת 25% למניה ומינימום הזמנה $5.' },
  { id: 'trader-risk', icon: '🛡️', name: 'Risk Firewall', desc: 'חומת סיכונים בת 9 שערים: חוסמת אופציות, שורטים, חריגת כרית מזומן, כפילויות וחריגת גודל.' },
  { id: 'trader-rebalance', icon: '⚖️', name: 'Rebalance', desc: 'מאתר סטיית משקל מעל 5% ומציע מכירות-קודם וקניות תוך שמירת כרית המזומן.' },
  { id: 'trader-tax', icon: '🧾', name: 'Tax & Lots', desc: 'ניהול שכבות מס FIFO/HIFO, זיהוי Wash-Sale ל־30 יום, קצירת הפסדי מס ומס רווחי הון 25%.' },
  { id: 'trader-alerts', icon: '🔔', name: 'Alerts', desc: 'מעקב מחירי אמת והתראות על חריגות מחיר או ירידה מהשיא.' },
  { id: 'trader-broker', icon: '🎟️', name: 'Broker Tickets', desc: 'תור אישור אנושי — שום פקודה לא מבוצעת בלי אישור מפורש שלך וחותמת Risk PASS.' },
];

// All 23 verified institutional 13F-HR filers from jakeschincariol/trader-skill/trader-copycat/filers.json
export const TRADER_SKILL_FILERS = [
  { cik: '0001067983', id: 'berkshire', name: 'Berkshire Hathaway Inc', person: 'Warren Buffett & Greg Abel', heLabel: 'ברקשייר האת׳וויי (באפט)', defaultHoldings: [{ symbol: 'AAPL', weight: 0.24 }, { symbol: 'AXP', weight: 0.17 }, { symbol: 'BAC', weight: 0.13 }, { symbol: 'KO', weight: 0.12 }, { symbol: 'CVX', weight: 0.10 }, { symbol: 'OXY', weight: 0.09 }, { symbol: 'MCO', weight: 0.08 }, { symbol: 'CB', weight: 0.07 }] },
  { cik: '0001536411', id: 'duquesne', name: 'Duquesne Family Office LLC', person: 'Stanley Druckenmiller', heLabel: 'דוקיין (סטנלי דרוקנמילר)', defaultHoldings: [{ symbol: 'NVDA', weight: 0.19 }, { symbol: 'MSFT', weight: 0.17 }, { symbol: 'NTRA', weight: 0.15 }, { symbol: 'CPNG', weight: 0.13 }, { symbol: 'COHR', weight: 0.12 }, { symbol: 'PM', weight: 0.12 }, { symbol: 'GLD', weight: 0.12 }] },
  { cik: '0001656456', id: 'appaloosa', name: 'Appaloosa LP', person: 'David Tepper', heLabel: 'אפלוסה (דיוויד טפר)', defaultHoldings: [{ symbol: 'BABA', weight: 0.17 }, { symbol: 'AMZN', weight: 0.16 }, { symbol: 'MSFT', weight: 0.15 }, { symbol: 'META', weight: 0.14 }, { symbol: 'NVDA', weight: 0.14 }, { symbol: 'PDD', weight: 0.12 }, { symbol: 'VST', weight: 0.12 }] },
  { cik: '0001167483', id: 'tiger_global', name: 'Tiger Global Management LLC', person: 'Chase Coleman', heLabel: 'טייגר גלובל (צ׳ייס קולמן)', defaultHoldings: [{ symbol: 'META', weight: 0.20 }, { symbol: 'MSFT', weight: 0.18 }, { symbol: 'AMZN', weight: 0.16 }, { symbol: 'NVDA', weight: 0.15 }, { symbol: 'TSM', weight: 0.12 }, { symbol: 'GOOGL', weight: 0.10 }, { symbol: 'SPOT', weight: 0.09 }] },
  { cik: '0001336528', id: 'pershing', name: 'Pershing Square Capital', person: 'Bill Ackman', heLabel: 'פרשינג סקוור (ביל אקמן)', defaultHoldings: [{ symbol: 'UBER', weight: 0.19 }, { symbol: 'BN', weight: 0.16 }, { symbol: 'HLT', weight: 0.15 }, { symbol: 'CMG', weight: 0.14 }, { symbol: 'QSR', weight: 0.13 }, { symbol: 'GOOGL', weight: 0.13 }, { symbol: 'CP', weight: 0.10 }] },
  { cik: '0001350694', id: 'bridgewater', name: 'Bridgewater Associates, LP', person: 'Ray Dalio (Founder)', heLabel: 'ברידג׳ווטר (ריי דליו)', defaultHoldings: [{ symbol: 'SPY', weight: 0.22 }, { symbol: 'IEMG', weight: 0.16 }, { symbol: 'GOOGL', weight: 0.14 }, { symbol: 'NVDA', weight: 0.13 }, { symbol: 'META', weight: 0.12 }, { symbol: 'MSFT', weight: 0.12 }, { symbol: 'GLD', weight: 0.11 }] },
  { cik: '0001037389', id: 'renaissance', name: 'Renaissance Technologies LLC', person: 'Jim Simons (Founder)', heLabel: 'רנסנס טכנולוגיות (סימונס)', defaultHoldings: [{ symbol: 'PLTR', weight: 0.16 }, { symbol: 'NVDA', weight: 0.16 }, { symbol: 'VRTX', weight: 0.14 }, { symbol: 'GILD', weight: 0.14 }, { symbol: 'META', weight: 0.14 }, { symbol: 'GOOGL', weight: 0.13 }, { symbol: 'COST', weight: 0.13 }] },
  { cik: '0001649339', id: 'scion', name: 'Scion Asset Management, LLC', person: 'Michael Burry', heLabel: 'סאיון (מייקל בארי)', defaultHoldings: [{ symbol: 'BABA', weight: 0.22 }, { symbol: 'JD', weight: 0.18 }, { symbol: 'BIDU', weight: 0.16 }, { symbol: 'EL', weight: 0.15 }, { symbol: 'MOH', weight: 0.15 }, { symbol: 'GLD', weight: 0.14 }] },
  { cik: '0001697748', id: 'ark', name: 'ARK Investment Management LLC', person: 'Cathie Wood', heLabel: 'ARK Invest (קתי ווד)', defaultHoldings: [{ symbol: 'TSLA', weight: 0.22 }, { symbol: 'COIN', weight: 0.18 }, { symbol: 'ROKU', weight: 0.16 }, { symbol: 'PLTR', weight: 0.15 }, { symbol: 'SHOP', weight: 0.15 }, { symbol: 'HOOD', weight: 0.14 }] },
  { cik: '0001061768', id: 'baupost', name: 'Baupost Group LLC', person: 'Seth Klarman', heLabel: 'באופוסט (סת׳ קלרמן)' },
  { cik: '0001040273', id: 'third_point', name: 'Third Point LLC', person: 'Dan Loeb', heLabel: 'ת׳ירד פוינט (דן לואב)' },
  { cik: '0001709323', id: 'himalaya', name: 'Himalaya Capital Management', person: 'Li Lu', heLabel: 'הימלאיה קפיטל (לי לו)' },
  { cik: '0000921669', id: 'icahn', name: 'Icahn Capital', person: 'Carl Icahn', heLabel: 'קארל אייקן' },
  { cik: '0001029160', id: 'soros', name: 'Soros Fund Management LLC', person: 'George Soros (Family Office)', heLabel: 'סורוס פאנד' },
  { cik: '0001135730', id: 'coatue', name: 'Coatue Management LLC', person: 'Philippe Laffont', heLabel: 'קואטו (פיליפ לפונט)' },
  { cik: '0001061165', id: 'lone_pine', name: 'Lone Pine Capital LLC', person: 'Stephen Mandel (Founder)', heLabel: 'לון פיין קפיטל' },
  { cik: '0001791786', id: 'elliott', name: 'Elliott Investment Management', person: 'Paul Singer', heLabel: 'אליוט (פול סינגר)' },
  { cik: '0001569205', id: 'fundsmith', name: 'Fundsmith LLP', person: 'Terry Smith', heLabel: 'פאנדסמית׳ (טרי סמית׳)' },
  { cik: '0001096343', id: 'markel', name: 'Markel Group Inc.', person: 'Tom Gayner', heLabel: 'מרקל (טום גיינר)' },
  { cik: '0001166559', id: 'gates', name: 'Gates Foundation Trust', person: 'Bill Gates Trust', heLabel: 'קרן גייטס' },
  { cik: '0001549575', id: 'pabrai', name: 'Dalal Street, LLC', person: 'Mohnish Pabrai', heLabel: 'דלאל סטריט (מוניש פבראי)' },
  { cik: '0001112520', id: 'akre', name: 'Akre Capital Management', person: 'Chuck Akre', heLabel: 'אקרה קפיטל' },
  { cik: '0000949509', id: 'oaktree', name: 'Oaktree Capital Management', person: 'Howard Marks', heLabel: 'אוקטרי (הווארד מרקס)' },
];

// Default $1,000 paper account config faithfully matching trader-budget / trader-risk / trader-rebalance defaults
export const DEFAULT_TRADER_SKILL_CONFIG = {
  budget: 1000,
  cash_buffer_pct: 10,       // $100 kept in cash buffer
  max_position_pct: 25,      // max $250 per single stock
  max_order_usd: 500,        // max single order
  min_order_usd: 5,          // skip tiny sub-$5 orders
  max_orders_per_day: 10,    // daily order cap
  rebalance_band_pct: 5,     // only rebalance when weight drifts > 5pp
  fractional: true,
  paper: true,
  blocked: [],
  allow_options: false,
  allow_margin: false,
  allow_short: false,
  lot_method: 'fifo',        // 'fifo' | 'hifo'
  israel_cgt_rate: 0.25,     // 25% Israeli Capital Gains Tax on realized gains (with loss offset)
  slippage_bps: 8,           // realistic market slippage (0.08%)
  commission_bps: 5,         // realistic broker spread/fee (0.05%)
};

export const DEFAULT_SCREENER_RULES = {
  name: 'Growing, profitable, not priced for perfection (trader-screener default)',
  rules: [
    { metric: 'revenue_growth_yoy', op: '>=', value: 10 },
    { metric: 'operating_margin', op: '>=', value: 25 },
    { metric: 'eps_ttm', op: '>', value: 0 },
    { metric: 'pe', op: '<=', value: 35 },
  ],
  rank: [
    { metric: 'revenue_growth_yoy', order: 'desc', weight: 2 },
    { metric: 'pe', order: 'asc', weight: 1 },
    { metric: 'operating_margin', order: 'desc', weight: 1 },
  ],
  top: 8,
};

const WASH_SALE_FAMILIES = [
  ['GOOGL', 'GOOG'],
  ['BRK.A', 'BRK.B', 'BRK-A', 'BRK-B'],
  ['FOXA', 'FOX'],
  ['NWSA', 'NWS'],
];

const OCC_RE = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;
const TICKER_RE = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function round4(n) { return Math.round((Number(n) || 0) * 10000) / 10000; }
function round6(n) { return Math.round((Number(n) || 0) * 1000000) / 1000000; }

function washFamilyKey(sym) {
  const s = String(sym || '').toUpperCase().trim();
  for (const fam of WASH_SALE_FAMILIES) {
    if (fam.includes(s)) return fam[0];
  }
  return s;
}

export function fingerprintOrder(order) {
  const canonical = `${order.symbol}|${order.side}|${round2(order.notional || 0)}|${round4(order.qty || 0)}|${order.type || 'market'}`;
  let h = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'fp_' + (h >>> 0).toString(16).padStart(8, '0');
}

// ============================================================================
// SKILL 4: TRADER-SCREENER (rules filter + weighted multi-metric ranker)
// ============================================================================
export function runTraderScreener(candidates = [], ruleSet = DEFAULT_SCREENER_RULES) {
  const cmp = (val, op, target) => {
    if (!Number.isFinite(val)) return false;
    if (op === '>=') return val >= target;
    if (op === '>') return val > target;
    if (op === '<=') return val <= target;
    if (op === '<') return val < target;
    if (op === '==') return val === target;
    return false;
  };

  const passed = [];
  const rejected = [];
  for (const c of candidates) {
    const failed = [];
    for (const r of ruleSet.rules || []) {
      const v = Number(c[r.metric]);
      if (!cmp(v, r.op, r.value)) {
        failed.push(`${r.metric} (${Number.isFinite(v) ? round2(v) : 'n/a'} !${r.op} ${r.value})`);
      }
    }
    if (failed.length === 0) passed.push({ ...c, score: 0 });
    else rejected.push({ ...c, failedReasons: failed });
  }

  // Rank passed candidates using weighted percentile ranks (exact screen.py logic)
  const rankDefs = ruleSet.rank || [];
  if (passed.length > 0 && rankDefs.length > 0) {
    const totalW = rankDefs.reduce((s, r) => s + (Number(r.weight) || 1), 0) || 1;
    for (const r of rankDefs) {
      const vals = passed.map((c) => Number(c[r.metric])).filter(Number.isFinite);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const span = Math.max(1e-9, maxV - minV);
      for (const c of passed) {
        const v = Number(c[r.metric]);
        if (!Number.isFinite(v)) continue;
        const norm = r.order === 'asc' ? (maxV - v) / span : (v - minV) / span;
        c.score += norm * ((Number(r.weight) || 1) / totalW) * 100;
      }
    }
    passed.sort((a, b) => b.score - a.score);
  }

  const top = passed.slice(0, ruleSet.top || 10).map((c) => ({ ...c, score: round2(c.score) }));
  return { passed: top, allPassedCount: passed.length, rejected };
}

// ============================================================================
// SKILL 6: TRADER-BUDGET (exact iterative cap-redistribution & cash-buffer sizer)
// ============================================================================
export function sizeBudgetOrders(targets = [], config = DEFAULT_TRADER_SKILL_CONFIG, prices = {}) {
  const cfg = { ...DEFAULT_TRADER_SKILL_CONFIG, ...config };
  const budget = Math.max(50, Number(cfg.budget) || 1000);
  const bufferUsd = round2(budget * (Number(cfg.cash_buffer_pct) || 0) / 100);
  const investableUsd = Math.max(0, round2(budget - bufferUsd));
  const capUsd = round2(budget * (Number(cfg.max_position_pct) || 25) / 100);
  const minOrder = Math.max(1, Number(cfg.min_order_usd) || 5);
  const blocked = new Set((cfg.blocked || []).map((b) => String(b).toUpperCase().trim()));

  let active = (targets || [])
    .map((t) => ({ symbol: String(t.symbol || t.ticker || '').toUpperCase().trim(), weight: Number(t.weight) || 0 }))
    .filter((t) => t.symbol && t.weight > 0 && !blocked.has(t.symbol));

  if (!active.length || investableUsd < minOrder) {
    return { budget, bufferUsd, investableUsd, leftIdleUsd: investableUsd, allocations: [], orders: [] };
  }

  // Iterative cap redistribution + min_order_usd pruning (exact trader-budget/size.py algorithm)
  let allocations = [];
  for (let pass = 0; pass < 12; pass++) {
    const sumW = active.reduce((s, x) => s + x.weight, 0);
    if (sumW <= 0) break;

    const locked = new Map();
    let free = active.map((x) => ({ ...x }));
    let remaining = investableUsd;

    for (let iter = 0; iter < 12 && free.length > 0; iter++) {
      const fSum = free.reduce((s, x) => s + x.weight, 0) || 1;
      const over = [];
      const under = [];
      for (const item of free) {
        const slice = remaining * (item.weight / fSum);
        if (slice > capUsd + 1e-6) over.push(item);
        else under.push({ ...item, dollars: slice });
      }
      if (!over.length) {
        for (const u of under) locked.set(u.symbol, u.dollars);
        remaining = 0;
        break;
      }
      for (const o of over) {
        locked.set(o.symbol, capUsd);
        remaining = Math.max(0, remaining - capUsd);
      }
      free = under;
    }

    const tooSmall = [];
    allocations = [];
    for (const item of active) {
      const dollars = round2(locked.get(item.symbol) || 0);
      if (dollars < minOrder) tooSmall.push(item.symbol);
      else allocations.push({ symbol: item.symbol, rawWeight: item.weight, dollars, targetPct: round2((dollars / budget) * 100) });
    }
    if (!tooSmall.length) break;
    active = active.filter((x) => !tooSmall.includes(x.symbol));
  }

  const orders = [];
  let spent = 0;
  for (const a of allocations) {
    const px = Number(prices[a.symbol]) || 0;
    let notional = a.dollars;
    let qty = px > 0 ? round6(notional / px) : null;
    if (!cfg.fractional && px > 0) {
      const whole = Math.floor(notional / px);
      if (whole <= 0) continue;
      qty = whole;
      notional = round2(whole * px);
    }
    if (notional < minOrder) continue;
    spent += notional;
    orders.push({
      symbol: a.symbol,
      side: 'buy',
      notional: round2(notional),
      qty,
      type: 'market',
      time_in_force: 'day',
      targetPct: a.targetPct,
      reason: 'trader-budget initial allocation',
    });
  }

  const leftIdleUsd = Math.max(0, round2(investableUsd - spent));
  return { budget, bufferUsd, investableUsd, allocatedUsd: round2(spent), leftIdleUsd, allocations, orders };
}

// ============================================================================
// SKILL 7: TRADER-RISK (exact 9-gate sequential pre-trade risk firewall)
// ============================================================================
export function checkRiskFirewall(orders = [], portfolio = { cash: 1000, positions: [] }, prices = {}, config = DEFAULT_TRADER_SKILL_CONFIG, placedToday = []) {
  const cfg = { ...DEFAULT_TRADER_SKILL_CONFIG, ...config };
  const blocked = new Set((cfg.blocked || []).map((b) => String(b).toUpperCase().trim()));
  const todayStr = new Date().toISOString().slice(0, 10);

  // Clone running account state so sequential orders are verified cumulatively (exact check.py rule)
  let cash = Number(portfolio.cash) || 0;
  const heldShares = new Map();
  for (const p of portfolio.positions || []) {
    heldShares.set(String(p.symbol || p.ticker).toUpperCase(), Number(p.shares) || 0);
  }
  const accountValue = () => {
    let val = cash;
    for (const [sym, sh] of heldShares.entries()) {
      const px = Number(prices[sym]) || 0;
      val += sh * px;
    }
    return Math.max(1, val);
  };

  const seenInBatch = new Set();
  const todayCountBase = (placedToday || []).filter((x) => String(x.date || '').startsWith(todayStr)).length;
  let passedCount = 0;

  const verdicts = [];
  for (const order of orders || []) {
    const reasons = [];
    const sym = String(order.symbol || '').toUpperCase().trim();
    const side = String(order.side || '').toLowerCase().trim();
    const type = String(order.type || 'market').toLowerCase().trim();
    const px = Number(prices[sym]) || Number(order.limit_price) || 0;
    const notional = Number(order.notional) > 0 ? Number(order.notional) : (Number(order.qty) > 0 && px > 0 ? Number(order.qty) * px : 0);
    const qty = Number(order.qty) > 0 ? Number(order.qty) : (notional > 0 && px > 0 ? notional / px : 0);

    // Gate 1: format
    if (!sym || (side !== 'buy' && side !== 'sell')) reasons.push('format: חסר סמל או כיוון תקין');
    if (!(notional > 0)) reasons.push('format: סכום או כמות חייבים להיות חיוביים');

    // Gate 2: asset (no options / crypto)
    if (OCC_RE.test(sym) && !cfg.allow_options) reasons.push('asset: אופציות חסומות (allow_options=false)');
    if (/(USDT|USDC|PERP|-USD)$/i.test(sym) || !TICKER_RE.test(sym)) reasons.push('asset: מניות ו-ETF אמריקאיים בלבד');

    // Gate 3: blocked ticker
    if (blocked.has(sym)) reasons.push(`blocked: ${sym} ברשימת החסומים`);

    // Gate 4: size
    if (notional > 0 && notional < (cfg.min_order_usd || 5)) reasons.push(`size: מתחת למינימום $${cfg.min_order_usd}`);
    if (notional > (cfg.max_order_usd || 500)) reasons.push(`size: מעל מקסימום הזמנה $${cfg.max_order_usd}`);

    // Gate 5: position cap
    const nav = accountValue();
    const curVal = (heldShares.get(sym) || 0) * px;
    if (side === 'buy' && nav > 0) {
      const afterPct = ((curVal + notional) / nav) * 100;
      if (afterPct > (cfg.max_position_pct || 25) + 0.5) {
        reasons.push(`position: משקל ${sym} יגיע ל-${afterPct.toFixed(1)}% (תקרה ${cfg.max_position_pct}%)`);
      }
    }

    // Gate 6: cash buffer (no margin)
    const bufPct = cfg.cash_buffer_pct != null ? Number(cfg.cash_buffer_pct) : 10;
    const minCash = nav * (bufPct / 100);
    if (side === 'buy' && !cfg.allow_margin) {
      if (cash - notional < minCash - 0.5) {
        reasons.push(`cash: קניית $${round2(notional)} פוגעת בכרית המזומן ($${round2(minCash)})`);
      }
    }

    // Gate 7: short selling
    if (side === 'sell' && !cfg.allow_short) {
      const held = heldShares.get(sym) || 0;
      if (qty > held + 1e-5) {
        reasons.push(`short: ניסיון למכור ${round4(qty)} כשמוחזק רק ${round4(held)}`);
      }
    }

    // Gate 8: duplicate
    const batchKey = `${sym}:${side}`;
    if (seenInBatch.has(batchKey)) reasons.push('duplicate: פקודה כפולה באותה אצווה');

    // Gate 9: daily limit
    if (todayCountBase + passedCount >= (cfg.max_orders_per_day || 10)) {
      reasons.push(`daily_limit: הגעת למכסת ${cfg.max_orders_per_day} פקודות ליום`);
    }

    const pass = reasons.length === 0;
    const fp = fingerprintOrder({ symbol: sym, side, notional, qty, type });
    if (pass) {
      seenInBatch.add(batchKey);
      passedCount += 1;
      if (side === 'buy') {
        cash -= notional;
        heldShares.set(sym, (heldShares.get(sym) || 0) + qty);
      } else {
        cash += notional;
        heldShares.set(sym, Math.max(0, (heldShares.get(sym) || 0) - qty));
      }
    }
    verdicts.push({
      order: { ...order, symbol: sym, side, notional: round2(notional), qty: round6(qty) },
      verdict: pass ? 'PASS' : 'BLOCK',
      fingerprint: fp,
      reasons,
    });
  }

  const allPassed = verdicts.every((v) => v.verdict === 'PASS');
  return {
    checkedAt: Date.now(),
    allPassed,
    passedCount: verdicts.filter((v) => v.verdict === 'PASS').length,
    blockedCount: verdicts.filter((v) => v.verdict === 'BLOCK').length,
    verdicts,
  };
}

// ============================================================================
// SKILL 8: TRADER-REBALANCE (exact drift-band rebalancer, sells-first)
// ============================================================================
export function proposeRebalanceOrders(portfolio, targets = [], prices = {}, config = DEFAULT_TRADER_SKILL_CONFIG, { sellUntracked = true } = {}) {
  const cfg = { ...DEFAULT_TRADER_SKILL_CONFIG, ...config };
  const band = Number(cfg.rebalance_band_pct) || 5;
  const minOrder = Number(cfg.min_order_usd) || 5;
  const maxOrder = Number(cfg.max_order_usd) || 500;

  let nav = Number(portfolio.cash) || 0;
  const curValBySym = new Map();
  const heldBySym = new Map();
  for (const p of portfolio.positions || []) {
    const sym = String(p.symbol || p.ticker).toUpperCase();
    const px = Number(prices[sym]) || Number(p.avgCost) || 0;
    const v = (Number(p.shares) || 0) * px;
    curValBySym.set(sym, v);
    heldBySym.set(sym, Number(p.shares) || 0);
    nav += v;
  }
  if (nav <= 0) return { nav: 0, drifts: [], orders: [] };

  // Use sizeBudgetOrders on current NAV to get exact capped target dollars
  const sized = sizeBudgetOrders(targets, { ...cfg, budget: nav }, prices);
  const targetDollars = new Map(sized.allocations.map((a) => [a.symbol, a.dollars]));
  const allSyms = new Set([...curValBySym.keys(), ...targetDollars.keys()]);

  const drifts = [];
  const sells = [];
  const rawBuys = [];

  for (const sym of allSyms) {
    const px = Number(prices[sym]) || 0;
    if (!(px > 0)) continue;
    const curV = curValBySym.get(sym) || 0;
    const tgtV = targetDollars.get(sym) || 0;
    const curPct = (curV / nav) * 100;
    const tgtPct = (tgtV / nav) * 100;
    const driftPct = round2(curPct - tgtPct);
    const untracked = tgtV === 0 && curV > 0;
    drifts.push({ symbol: sym, curPct: round2(curPct), tgtPct: round2(tgtPct), driftPct, untracked });

    if (untracked && !sellUntracked) continue;
    if (Math.abs(driftPct) <= band && !(untracked && sellUntracked)) continue;

    const delta = tgtV - curV;
    if (delta < -minOrder) {
      const sellUsd = Math.min(Math.abs(delta), maxOrder, curV);
      const sellQty = Math.min(heldBySym.get(sym) || 0, sellUsd / px);
      if (sellQty * px >= minOrder) {
        sells.push({
          symbol: sym,
          side: 'sell',
          notional: round2(sellQty * px),
          qty: round6(sellQty),
          type: 'market',
          time_in_force: 'day',
          reason: untracked ? 'rebalance: יציאה ממניה שאינה ביעד' : `rebalance: סטייה +${driftPct}% מעל היעד`,
        });
      }
    } else if (delta > minOrder) {
      const buyUsd = Math.min(delta, maxOrder);
      rawBuys.push({ symbol: sym, buyUsd, px, driftPct });
    }
  }

  // Cash available for buys = current cash + sell proceeds - cash buffer
  const sellProceeds = sells.reduce((s, o) => s + o.notional, 0);
  const bufPct = cfg.cash_buffer_pct != null ? Number(cfg.cash_buffer_pct) : 10;
  const bufferUsd = nav * (bufPct / 100);
  const availCash = Math.max(0, (Number(portfolio.cash) || 0) + sellProceeds - bufferUsd);
  const totalBuyReq = rawBuys.reduce((s, b) => s + b.buyUsd, 0);
  const scale = totalBuyReq > availCash && totalBuyReq > 0 ? availCash / totalBuyReq : 1;

  const buys = [];
  for (const b of rawBuys) {
    const notional = round2(b.buyUsd * scale);
    if (notional < minOrder) continue;
    buys.push({
      symbol: b.symbol,
      side: 'buy',
      notional,
      qty: round6(notional / b.px),
      type: 'market',
      time_in_force: 'day',
      reason: `rebalance: סטייה ${b.driftPct}% מתחת ליעד`,
    });
  }

  return {
    nav: round2(nav),
    drifts: drifts.sort((a, b) => Math.abs(b.driftPct) - Math.abs(a.driftPct)),
    orders: [...sells, ...buys], // Sells strictly first (exact trader-rebalance rule)
  };
}

// ============================================================================
// SKILL 9: TRADER-TAX + ISOLATED $1,000 PAPER ACCOUNT EXECUTION ENGINE
// ============================================================================
export function createFreshTraderSkillAccount(configOverrides = {}) {
  const cfg = { ...DEFAULT_TRADER_SKILL_CONFIG, ...configOverrides };
  const now = Date.now();
  return {
    version: 1,
    createdAt: now,
    updatedAt: now,
    activeFilerId: 'berkshire',
    activeFilerName: 'Berkshire Hathaway Inc (Buffett & Abel)',
    activeFilerCik: '0001067983',
    config: cfg,
    initialBalance: cfg.budget,
    cash: cfg.budget,
    positions: [],          // [{ symbol, shares, avgCost, lots: [{ id, date, shares, cost }] }]
    realizedLog: [],        // [{ id, date, symbol, shares, proceeds, costBasis, gainUsd, washSale, taxUsd }]
    lossCarryForwardUsd: 0,
    totalTaxPaidUsd: 0,
    totalFeesUsd: 0,
    totalSlippageUsd: 0,
    washSalesCount: 0,
    orderHistory: [],       // executed fills
    pendingTickets: [],     // trader-broker human-approval queue
    lastRiskReport: null,
    lastMarks: {},          // symbol -> live price
    equityHistory: [{ t: now, eq: cfg.budget, cash: cfg.budget }],
    alerts: [
      { id: 'al_dd5', type: 'drawdown', thresholdPct: 5, label: 'התראת ירידה של 5% מהשיא בתיק $1,000', active: true },
      { id: 'al_gain10', type: 'return', thresholdPct: 10, label: 'התראת יעד רווח +10% על התיק', active: true },
    ],
  };
}

export function ensureTraderSkillAccount(state) {
  if (!state.traderSkillAccount || typeof state.traderSkillAccount !== 'object') {
    state.traderSkillAccount = createFreshTraderSkillAccount();
  }
  const acc = state.traderSkillAccount;
  acc.config = { ...DEFAULT_TRADER_SKILL_CONFIG, ...(acc.config || {}) };
  if (!Array.isArray(acc.positions)) acc.positions = [];
  if (!Array.isArray(acc.realizedLog)) acc.realizedLog = [];
  if (!Array.isArray(acc.orderHistory)) acc.orderHistory = [];
  if (!Array.isArray(acc.pendingTickets)) acc.pendingTickets = [];
  if (!Array.isArray(acc.equityHistory)) acc.equityHistory = [{ t: acc.createdAt || Date.now(), eq: acc.initialBalance || 1000, cash: acc.cash || 1000 }];
  if (!acc.lastMarks) acc.lastMarks = {};
  return acc;
}

export function computeTraderSkillValuation(acc, priceMap = {}) {
  const mergedPx = { ...(acc?.lastMarks || {}), ...(priceMap || {}) };
  let holdingsVal = 0;
  let totalCostBasis = 0;
  const rows = (acc?.positions || []).map((p) => {
    const px = Number(mergedPx[p.symbol]) || Number(p.avgCost) || 0;
    const val = (Number(p.shares) || 0) * px;
    const cost = (p.lots || []).reduce((s, l) => s + (Number(l.cost) || 0), 0) || ((Number(p.shares) || 0) * (Number(p.avgCost) || px));
    const unr = val - cost;
    const unrPct = cost > 0 ? (unr / cost) * 100 : 0;
    holdingsVal += val;
    totalCostBasis += cost;
    return {
      symbol: p.symbol,
      shares: round6(p.shares),
      avgCost: round2(p.shares > 0 ? cost / p.shares : p.avgCost),
      livePrice: round2(px),
      marketValue: round2(val),
      costBasis: round2(cost),
      unrealizedUsd: round2(unr),
      unrealizedPct: round2(unrPct),
      lotsCount: (p.lots || []).length,
      lots: p.lots || [],
    };
  });

  const cash = Number(acc?.cash) || 0;
  const equity = round2(cash + holdingsVal);
  const initial = Number(acc?.initialBalance) || 1000;
  const preTaxPnlUsd = round2(equity - initial);
  const preTaxReturnPct = round2((preTaxPnlUsd / initial) * 100);
  const unrealizedTotal = round2(holdingsVal - totalCostBasis);
  const taxRate = Number(acc?.config?.israel_cgt_rate ?? 0.25);
  const estUnrealizedTax = Math.max(0, unrealizedTotal - (Number(acc?.lossCarryForwardUsd) || 0)) * taxRate;
  const afterTaxEquity = round2(equity - estUnrealizedTax);
  const afterTaxPnlUsd = round2(afterTaxEquity - initial);
  const afterTaxReturnPct = round2((afterTaxPnlUsd / initial) * 100);
  const cashPct = equity > 0 ? round2((cash / equity) * 100) : 100;

  let peak = initial;
  let maxDdPct = 0;
  for (const pt of acc?.equityHistory || []) {
    const e = Number(pt.eq) || initial;
    if (e > peak) peak = e;
    const dd = peak > 0 ? ((peak - e) / peak) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;
  }
  if (equity > peak) peak = equity;
  const currentDdPct = peak > 0 ? round2(((peak - equity) / peak) * 100) : 0;
  if (currentDdPct > maxDdPct) maxDdPct = currentDdPct;

  // Tax-loss harvesting candidates (unrealized loss >= $10)
  const tlhCandidates = rows.filter((r) => r.unrealizedUsd <= -10);

  return {
    initial,
    cash: round2(cash),
    cashPct,
    holdingsValue: round2(holdingsVal),
    equity,
    preTaxPnlUsd,
    preTaxReturnPct,
    realizedPnlUsd: round2((acc?.realizedLog || []).reduce((s, r) => s + (Number(r.gainUsd) || 0), 0)),
    unrealizedPnlUsd: unrealizedTotal,
    totalTaxPaidUsd: round2(acc?.totalTaxPaidUsd || 0),
    estUnrealizedTaxUsd: round2(estUnrealizedTax),
    afterTaxEquity,
    afterTaxPnlUsd,
    afterTaxReturnPct,
    totalFeesUsd: round2(acc?.totalFeesUsd || 0),
    totalSlippageUsd: round2(acc?.totalSlippageUsd || 0),
    washSalesCount: Number(acc?.washSalesCount) || 0,
    currentDdPct,
    maxDdPct: round2(maxDdPct),
    positions: rows,
    tlhCandidates,
  };
}

export function executeApprovedOrdersOnAccount(acc, approvedVerdicts = [], prices = {}, dateStr = new Date().toISOString().slice(0, 10)) {
  const cfg = { ...DEFAULT_TRADER_SKILL_CONFIG, ...(acc.config || {}) };
  const slipRate = (Number(cfg.slippage_bps) || 8) / 10000;
  const commRate = (Number(cfg.commission_bps) || 5) / 10000;
  const taxRate = Number(cfg.israel_cgt_rate ?? 0.25);
  const dateMs = Date.parse(dateStr) || Date.now();
  const fills = [];

  for (const v of approvedVerdicts) {
    if (v.verdict !== 'PASS') continue;
    const o = v.order;
    const sym = String(o.symbol).toUpperCase();
    const rawPx = Number(prices[sym]) || Number(acc.lastMarks?.[sym]) || 0;
    if (!(rawPx > 0)) continue;
    acc.lastMarks[sym] = rawPx;

    if (o.side === 'buy') {
      const fillPx = rawPx * (1 + slipRate);
      const grossNotional = Math.min(Number(o.notional) || 0, Math.max(0, acc.cash / (1 + commRate)));
      if (grossNotional < 1) continue;
      const fee = grossNotional * commRate;
      const slipCost = grossNotional * slipRate;
      const shares = grossNotional / fillPx;

      acc.cash = round2(acc.cash - grossNotional - fee);
      acc.totalFeesUsd = round2((acc.totalFeesUsd || 0) + fee);
      acc.totalSlippageUsd = round2((acc.totalSlippageUsd || 0) + slipCost);

      let pos = acc.positions.find((p) => p.symbol === sym);
      if (!pos) {
        pos = { symbol: sym, shares: 0, avgCost: 0, lots: [] };
        acc.positions.push(pos);
      }
      const lotId = `${sym}-${pos.lots.length + 1}`;
      pos.lots.push({ id: lotId, date: dateStr, shares: round6(shares), cost: round2(grossNotional + fee) });
      const totalSh = pos.lots.reduce((s, l) => s + l.shares, 0);
      const totalCost = pos.lots.reduce((s, l) => s + l.cost, 0);
      pos.shares = round6(totalSh);
      pos.avgCost = round2(totalSh > 0 ? totalCost / totalSh : fillPx);

      const fill = { id: `fill_${Date.now()}_${sym}`, date: dateStr, symbol: sym, side: 'buy', shares: round6(shares), price: round2(fillPx), notional: round2(grossNotional), fee: round2(fee), fingerprint: v.fingerprint, reason: o.reason || '' };
      acc.orderHistory.unshift(fill);
      fills.push(fill);
    } else if (o.side === 'sell') {
      const pos = acc.positions.find((p) => p.symbol === sym);
      if (!pos || !(pos.shares > 0)) continue;
      const fillPx = rawPx * (1 - slipRate);
      const targetShares = Number(o.qty) > 0 ? Number(o.qty) : ((Number(o.notional) || 0) / fillPx);
      const sellShares = Math.min(pos.shares, targetShares);
      if (!(sellShares > 1e-6)) continue;

      const grossProceeds = sellShares * fillPx;
      const fee = grossProceeds * commRate;
      const slipCost = sellShares * rawPx * slipRate;
      const netProceeds = grossProceeds - fee;

      // Consume lots by FIFO or HIFO (exact trader-tax/lots.py method)
      const lotsOrdered = [...pos.lots].sort((a, b) => (
        cfg.lot_method === 'hifo'
          ? ((b.cost / Math.max(1e-9, b.shares)) - (a.cost / Math.max(1e-9, a.shares)))
          : String(a.date).localeCompare(String(b.date))
      ));
      let rem = sellShares;
      let costBasis = 0;
      const surviving = [];
      for (const lot of lotsOrdered) {
        if (rem <= 1e-9) { surviving.push(lot); continue; }
        if (lot.shares <= rem + 1e-9) {
          costBasis += lot.cost;
          rem -= lot.shares;
        } else {
          const frac = rem / lot.shares;
          costBasis += lot.cost * frac;
          surviving.push({ ...lot, shares: round6(lot.shares - rem), cost: round2(lot.cost * (1 - frac)) });
          rem = 0;
        }
      }
      pos.lots = surviving;
      const newSh = pos.lots.reduce((s, l) => s + l.shares, 0);
      const newCost = pos.lots.reduce((s, l) => s + l.cost, 0);
      pos.shares = round6(newSh);
      pos.avgCost = round2(newSh > 0 ? newCost / newSh : 0);
      if (pos.shares <= 1e-5) {
        acc.positions = acc.positions.filter((p) => p.symbol !== sym);
      }

      const gainUsd = round2(netProceeds - costBasis);

      // 30-day Wash-Sale check (exact trader-tax rule across share-class families)
      let washSale = false;
      if (gainUsd < 0) {
        const fam = washFamilyKey(sym);
        const thirtyDays = 30 * 24 * 3600 * 1000;
        washSale = (acc.orderHistory || []).some((h) => (
          h.side === 'buy'
          && washFamilyKey(h.symbol) === fam
          && Math.abs(dateMs - (Date.parse(h.date) || 0)) <= thirtyDays
        ));
        if (washSale) acc.washSalesCount = (acc.washSalesCount || 0) + 1;
      }

      let taxUsd = 0;
      if (gainUsd > 0) {
        const taxable = Math.max(0, gainUsd - (acc.lossCarryForwardUsd || 0));
        taxUsd = round2(taxable * taxRate);
        acc.lossCarryForwardUsd = round2(Math.max(0, (acc.lossCarryForwardUsd || 0) - gainUsd));
        acc.totalTaxPaidUsd = round2((acc.totalTaxPaidUsd || 0) + taxUsd);
      } else if (gainUsd < 0 && !washSale) {
        acc.lossCarryForwardUsd = round2((acc.lossCarryForwardUsd || 0) + Math.abs(gainUsd));
      }

      acc.cash = round2(acc.cash + netProceeds - taxUsd);
      acc.totalFeesUsd = round2((acc.totalFeesUsd || 0) + fee);
      acc.totalSlippageUsd = round2((acc.totalSlippageUsd || 0) + slipCost);

      acc.realizedLog.unshift({
        id: `real_${Date.now()}_${sym}`,
        date: dateStr,
        symbol: sym,
        shares: round6(sellShares),
        proceeds: round2(netProceeds),
        costBasis: round2(costBasis),
        gainUsd,
        washSale,
        taxUsd,
      });
      if (acc.realizedLog.length > 200) acc.realizedLog.length = 200;

      const fill = { id: `fill_${Date.now()}_${sym}`, date: dateStr, symbol: sym, side: 'sell', shares: round6(sellShares), price: round2(fillPx), notional: round2(grossProceeds), fee: round2(fee), gainUsd, taxUsd, washSale, fingerprint: v.fingerprint, reason: o.reason || '' };
      acc.orderHistory.unshift(fill);
      fills.push(fill);
    }
  }

  if (acc.orderHistory.length > 250) acc.orderHistory.length = 250;
  const val = computeTraderSkillValuation(acc, prices);
  acc.equityHistory.push({ t: dateMs, eq: val.equity, cash: val.cash });
  if (acc.equityHistory.length > 180) acc.equityHistory = acc.equityHistory.slice(-180);
  acc.updatedAt = Date.now();
  return { fills, valuation: val };
}

// Manual full close of one holding in the $1,000 paper account. It reuses the normal
// sell path (FIFO/HIFO lots, wash-sale check, 25% Israeli tax, fees and slippage).
export function closeTraderSkillPosition(acc, symbol, prices = {}, dateStr = new Date().toISOString().slice(0, 10)) {
  const sym = String(symbol || '').toUpperCase();
  const pos = (acc?.positions || []).find((p) => p.symbol === sym);
  if (!pos || !(Number(pos.shares) > 0)) return { ok: false, error: 'אין פוזיציה פתוחה' };
  const px = Number(prices?.[sym]) || Number(acc?.lastMarks?.[sym]) || Number(pos.avgCost) || 0;
  if (!(px > 0)) return { ok: false, error: 'אין מחיר שוק לפוזיציה הזו' };
  const verdict = {
    verdict: 'PASS',
    fingerprint: `manual-close-${Date.now()}`,
    order: { side: 'sell', symbol: sym, qty: Math.abs(Number(pos.shares)), notional: Math.abs(Number(pos.shares)) * px, reason: 'סגירה ידנית' },
  };
  const res = executeApprovedOrdersOnAccount(acc, [verdict], { ...(acc?.lastMarks || {}), [sym]: px }, dateStr);
  if (!res.fills.length) return { ok: false, error: 'המכירה לא בוצעה' };
  return { ok: true, fill: res.fills[0], valuation: res.valuation };
}

export function evaluateTraderSkillAlerts(acc, priceMap = {}) {
  const val = computeTraderSkillValuation(acc, priceMap);
  const triggered = [];
  for (const al of acc.alerts || []) {
    if (!al.active) continue;
    if (al.type === 'drawdown' && val.currentDdPct >= al.thresholdPct) {
      triggered.push({ ...al, currentValue: `${val.currentDdPct}%`, severity: 'bad' });
    } else if (al.type === 'return' && val.preTaxReturnPct >= al.thresholdPct) {
      triggered.push({ ...al, currentValue: `+${val.preTaxReturnPct}%`, severity: 'ok' });
    }
  }
  return triggered;
}

// ============================================================================
// REAL-MARKET MULTI-YEAR EFFECTIVENESS BACKTESTER ON $1,000 PAPER ACCOUNT
// Runs the EXACT trader-budget + trader-risk + trader-rebalance + trader-tax pipeline
// day-by-day on real historical Yahoo Finance OHLCV prices!
// ============================================================================
export function backtestTraderSkillOn1000(strategySpec, priceSeriesBySymbol, configOverrides = {}) {
  const cfg = { ...DEFAULT_TRADER_SKILL_CONFIG, budget: 1000, ...configOverrides };
  const targets = (strategySpec.holdings || []).filter((h) => priceSeriesBySymbol[h.symbol]?.length >= 60);
  if (!targets.length) return null;

  const dateMaps = {};
  let maxStart = 0;
  let minEnd = Infinity;
  for (const h of targets) {
    const arr = priceSeriesBySymbol[h.symbol];
    const m = new Map();
    for (const bar of arr) {
      m.set(new Date(bar.t).toISOString().slice(0, 10), Number(bar.c));
    }
    dateMaps[h.symbol] = m;
    if (arr[0].t > maxStart) maxStart = arr[0].t;
    if (arr[arr.length - 1].t < minEnd) minEnd = arr[arr.length - 1].t;
  }

  const ref = priceSeriesBySymbol.SPY || priceSeriesBySymbol[targets[0].symbol];
  const dates = [];
  for (const bar of ref) {
    if (bar.t < maxStart || bar.t > minEnd) continue;
    dates.push(new Date(bar.t).toISOString().slice(0, 10));
  }
  if (dates.length < 60) return null;

  const lastPx = {};
  for (const h of targets) {
    const first = priceSeriesBySymbol[h.symbol].find((b) => b.t >= maxStart) || priceSeriesBySymbol[h.symbol][0];
    lastPx[h.symbol] = Number(first.c);
  }

  const acc = createFreshTraderSkillAccount(cfg);
  acc.equityHistory = [];
  let totalOrdersExecuted = 0;
  let totalRiskBlocked = 0;
  let rebalanceEvents = 0;
  const dailyReturns = [];
  let prevEq = cfg.budget;
  const curve = [];

  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    for (const h of targets) {
      const px = dateMaps[h.symbol].get(d);
      if (px > 0) lastPx[h.symbol] = px;
    }

    if (i === 0) {
      // Day 0: Run trader-budget -> trader-risk -> trader-broker (paper) -> trader-tax
      const sized = sizeBudgetOrders(targets, cfg, lastPx);
      const risk = checkRiskFirewall(sized.orders, acc, lastPx, cfg, []);
      totalRiskBlocked += risk.blockedCount;
      const exec = executeApprovedOrdersOnAccount(acc, risk.verdicts, lastPx, d);
      totalOrdersExecuted += exec.fills.length;
      prevEq = exec.valuation.equity;
      curve.push({ d, eq: prevEq });
      continue;
    }

    // Check drift-band rebalancing weekly (every 5 trading days) using exact trader-rebalance
    if (cfg.rebalance_band_pct > 0 && i % 5 === 0) {
      const reb = proposeRebalanceOrders(acc, targets, lastPx, cfg, { sellUntracked: true });
      if (reb.orders.length > 0) {
        const risk = checkRiskFirewall(reb.orders, acc, lastPx, cfg, []);
        totalRiskBlocked += risk.blockedCount;
        if (risk.passedCount > 0) {
          const exec = executeApprovedOrdersOnAccount(acc, risk.verdicts, lastPx, d);
          totalOrdersExecuted += exec.fills.length;
          if (exec.fills.length > 0) rebalanceEvents += 1;
        }
      }
    }

    const val = computeTraderSkillValuation(acc, lastPx);
    const eq = val.equity;
    const r = prevEq > 0 ? (eq - prevEq) / prevEq : 0;
    dailyReturns.push(r);
    prevEq = eq;

    if (i % 5 === 0 || i === dates.length - 1) {
      curve.push({ d, eq });
    }
  }

  const finalVal = computeTraderSkillValuation(acc, lastPx);
  const years = Math.max(0.25, dates.length / 252);
  const cagrPct = round2((Math.pow(Math.max(0.01, finalVal.equity / cfg.budget), 1 / years) - 1) * 100);
  const mean = dailyReturns.reduce((a, b) => a + b, 0) / Math.max(1, dailyReturns.length);
  const variance = dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, dailyReturns.length - 1);
  const std = Math.sqrt(variance);
  const sharpe = std > 1e-9 ? round2((mean / std) * Math.sqrt(252)) : 0;

  let peak = cfg.budget;
  let maxDdPct = 0;
  for (const pt of curve) {
    if (pt.eq > peak) peak = pt.eq;
    const dd = peak > 0 ? ((peak - pt.eq) / peak) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;
  }

  return {
    id: strategySpec.id,
    name: strategySpec.name,
    heName: strategySpec.heName || strategySpec.name,
    category: strategySpec.category || 'copycat',
    from: dates[0],
    to: dates[dates.length - 1],
    tradingDays: dates.length,
    spanYears: round2(years),
    initialBudgetUsd: cfg.budget,
    finalPreTaxUsd: finalVal.equity,
    preTaxReturnPct: finalVal.preTaxReturnPct,
    finalAfterTaxUsd: finalVal.afterTaxEquity,
    afterTaxReturnPct: finalVal.afterTaxReturnPct,
    cagrPct,
    sharpe,
    maxDrawdownPct: round2(maxDdPct),
    totalFeesUsd: finalVal.totalFeesUsd,
    totalSlippageUsd: finalVal.totalSlippageUsd,
    totalTaxPaidUsd: finalVal.totalTaxPaidUsd,
    estUnrealizedTaxUsd: finalVal.estUnrealizedTaxUsd,
    ordersExecuted: totalOrdersExecuted,
    riskBlocked: totalRiskBlocked,
    rebalanceEvents,
    washSalesCount: finalVal.washSalesCount,
    endingCashUsd: finalVal.cash,
    curve: downsampleCurve(curve, 95),
  };
}

export function buildTraderSkillEquitySvg(evalReport, { width = 760, height = 225 } = {}) {
  if (!evalReport?.strategies?.length) return '';
  const palette = ['#34d399', '#60a5fa', '#fbbf24', '#c084fc', '#f472b6'];
  const top4 = [...evalReport.strategies]
    .filter((s) => s.curve?.length >= 2)
    .sort((a, b) => (b.afterTaxReturnPct || 0) - (a.afterTaxReturnPct || 0))
    .slice(0, 4);

  const series = top4.map((s, idx) => ({
    label: `${s.heName} ($${Math.round(s.finalAfterTaxUsd)})`,
    color: palette[idx % palette.length],
    pts: s.curve,
  }));
  if (evalReport.benchmarkSpy?.curve?.length >= 2) {
    series.push({
      label: `S&P 500 SPY ($${Math.round(evalReport.benchmarkSpy.finalAfterTaxUsd)})`,
      color: '#94a3b8',
      pts: evalReport.benchmarkSpy.curve,
      dashed: true,
    });
  }
  if (!series.length) return '';

  const allEq = series.flatMap((s) => s.pts.map((p) => Number(p.eq))).filter(Number.isFinite);
  if (!allEq.length) return '';
  const minEq = Math.min(...allEq, 1000);
  const maxEq = Math.max(...allEq, 1000);
  const span = Math.max(50, maxEq - minEq);

  const padL = 54;
  const padR = 16;
  const padT = 26;
  const padB = 22;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const mapX = (i, len) => padL + (len > 1 ? (i / (len - 1)) * innerW : 0);
  const mapY = (eq) => padT + innerH - ((eq - minEq) / span) * innerH;

  const yTicks = [minEq, minEq + span * 0.5, maxEq].map((v) => {
    const y = mapY(v);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.15)" stroke-dasharray="3,3"/>
            <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10" font-family="monospace">$${Math.round(v).toLocaleString('en-US')}</text>`;
  }).join('');

  const paths = series.map((s) => {
    const d = s.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(i, s.pts.length).toFixed(1)},${mapY(Number(p.eq)).toFixed(1)}`).join(' ');
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.dashed ? '1.6' : '2.2'}" ${s.dashed ? 'stroke-dasharray="5,4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');

  const legend = series.map((s, idx) => {
    const lx = padL + (idx % 3) * 230;
    const ly = idx < 3 ? 6 : 18;
    return `<rect x="${lx}" y="${ly}" width="9" height="4" rx="2" fill="${s.color}"/><text x="${lx + 13}" y="${ly + 4.5}" fill="#cbd5e1" font-size="9.6">${s.label}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" dir="ltr" style="display:block;max-width:100%;overflow:visible;">
    ${yTicks}
    ${paths}
    ${legend}
  </svg>`;
}

function downsampleCurve(curve, maxPts = 95) {
  if (curve.length <= maxPts) return curve;
  const step = (curve.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts; i++) out.push(curve[Math.round(i * step)]);
  return out;
}
