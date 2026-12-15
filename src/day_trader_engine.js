// Alta Capital — Dedicated jakeschincariol/day-trader-skill (Claude Day Trader v2) Engine
// Ports all 11 day-trading skills from https://github.com/Jakeschincariol/day-trader-skill (MIT)
// into pure isomorphic JS (runs in Browser, Cloudflare Workers & Node.js):
//   1. trader-scanner     (Opening Range Breakout + VWAP + daily intraday setup scanner)
//   2. trader-news        (Breaking headlines + SEC 8-K catalyst tagger)
//   3. trader-entry       (Bar-by-bar 5m entry trigger timer: waiting / triggered / expired)
//   4. trader-exit        (Stop-loss & take-profit planner: or-mid, or-low, atr, pct + flat-by 15:55 ET)
//   5. trader-timemachine (10,000 Monte Carlo intraday bar-slot replays + 60-day historical rule replay)
//   6. trader-budget      (Risk-based bracket position sizer: max_loss_per_trade / risk_per_share)
//   7. trader-risk        (11-gate day-trade risk firewall: stop, max loss, daily loss, R:R, window, PDT)
//   8. trader-broker      (Human-in-the-loop order approval ticket: never executes without explicit YES)
//   9. trader-alerts      (Stop, target, entry & 15:55 ET flatten alert evaluator)
//  10. trader-analyst     (SEC EDGAR XBRL quarterly earnings & growth snapshot)
//  11. trader-pelosi      (US House Clerk Congress PTR trade tracker)

export const DAY_TRADER_REPO = {
  owner: 'Jakeschincariol',
  repo: 'day-trader-skill',
  url: 'https://github.com/Jakeschincariol/day-trader-skill',
  license: 'MIT',
  version: 'v2 (Day Trader)',
  skillsCount: 11,
};

export const DAY_TRADER_SKILLS = [
  { id: 'trader-scanner', icon: '🔍', name: 'Scanner (ORB & Intraday)', desc: 'סורק גרפים של 5 דקות לפריצות טווח פתיחה (ORB), VWAP, גאפים ונפח יחסי (RVOL).' },
  { id: 'trader-news', icon: '📰', name: 'News & SEC 8-K', desc: 'עוקב אחרי כותרות חדשותיות ודיווחי SEC 8-K ומתייג קטליסטים (דוחות, מיזוגים, הנפקות).' },
  { id: 'trader-entry', icon: '⏱️', name: 'Entry Timer', desc: 'עוקב נר-אחר-נר (5m) ומסמן במדויק מתי הפריצה מאושרת בסגירת נר (Waiting / Triggered / Expired).' },
  { id: 'trader-exit', icon: '🎯', name: 'Exit Planner', desc: 'מגדיר סטופ (OR Mid / OR Low / ATR / %) ויעד רווח (1R–3R) + סגירה כפויה ב־15:55 שעון ניו יורק.' },
  { id: 'trader-timemachine', icon: '⏳', name: 'Time Machine (10,000x)', desc: 'מריץ 10,000 סימולציות מונטה-קרלו על נרות ה־5 דקות של המניה + בקטסט היסטורי על 60 ימי מסחר.' },
  { id: 'trader-budget', icon: '💵', name: 'Budget Sizer', desc: 'מחשב גודל פוזיציה לפי הפסד מקסימלי לעסקה ($50) ובונה פקודת Bracket עם Stop ו־Take Profit.' },
  { id: 'trader-risk', icon: '🛡️', name: 'Risk Firewall (11 Gates)', desc: 'חומת סיכונים תוך-יומית: חובת סטופ, מגבלת הפסד יומי, יחס סיכוי/סיכון, חלון שעות ו־PDT Guard.' },
  { id: 'trader-broker', icon: '🎟️', name: 'Broker Ticket Gate', desc: 'כרטיס פקודה בשפה פשוטה — אף עסקה לא משוגרת בלי Risk PASS ואישור מפורש שלך (Paper כברירת מחדל).' },
  { id: 'trader-alerts', icon: '🔔', name: 'Price & EOD Alerts', desc: 'התראות בזמן אמת על הגעה לסטופ, ליעד הרווח או לשעת הסגירה התוך-יומית (15:55 ET).' },
  { id: 'trader-analyst', icon: '📊', name: 'Earnings Analyst (XBRL)', desc: 'שולף נתוני רבעונים, צמיחה ו־EPS ישירות מדוחות SEC EDGAR לפני הכניסה לעסקה.' },
  { id: 'trader-pelosi', icon: '🦅', name: 'Pelosi / Congress PTR', desc: 'מציג עסקאות חברי קונגרס אמריקאים (STOCK Act) על המניות שברשימת המעקב שלך.' },
];

export const DEFAULT_SCAN_UNIVERSE = [
  'TSLA', 'NVDA', 'AAPL', 'MSFT', 'AMZN', 'META',
  'AMD', 'PLTR', 'SPY', 'QQQ', 'COIN', 'NFLX',
];

// Exact upstream defaults from trader-budget/config.example.json
export const DEFAULT_DAY_TRADER_CONFIG = {
  budget: 5000,
  cash_buffer_pct: 10,
  max_position_pct: 75,
  max_order_usd: 4000,
  min_order_usd: 5,
  max_loss_per_trade_usd: 50,
  max_daily_loss_usd: 150,
  max_trades_per_day: 3,
  max_orders_per_day: 10,
  min_reward_risk: 1.0,
  require_stop: true,
  no_entries_before: '09:45',
  no_entries_after: '15:30',
  flat_by: '15:55',
  fractional: false,
  paper: true,
  blocked: [],
  allow_options: false,
  allow_margin: false,
  allow_short: false,
  pdt_guard: false,
  slippage_bps: 4,
  commission_usd: 0,
};

const OPEN_MIN = 9 * 60 + 30;     // 09:30 ET
const CLOSE_MIN = 16 * 60;        // 16:00 ET
const SESSION_BARS = 78;          // 390 min / 5 min
const BAND_PATHS = 2000;
const SAMPLE_PATHS = 25;
const BAND_Q = [0.05, 0.25, 0.5, 0.75, 0.95];
const HIST_BINS = 24;
const COIN_FLIP = 0.03;
const STRONG = 0.10;
const OCC_RE = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;
const TICKER_RE = /^[A-Z][A-Z0-9.-]{0,9}$/;

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function round3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
function round4(n) { return Math.round((Number(n) || 0) * 10000) / 10000; }

// Round stop to the cent, away from entry: floor for long, ceil for short (exact upstream cents_away)
export function centsAway(x, isLong = true) {
  const c = Math.round(Number(x) * 100 * 1e4) / 1e4;
  return (isLong ? Math.floor(c) : Math.ceil(c)) / 100;
}

export function clock24(totalMinutes) {
  const m = Math.max(0, Math.round(totalMinutes));
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function clock12(totalMinutes) {
  const m = Math.max(0, Math.round(totalMinutes));
  const h24 = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${mm} ${ampm}`;
}

export function parseClockMinutes(text) {
  if (!text) return null;
  const s = String(text).trim().toUpperCase();
  const m = s.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ap = m[3];
  if (mm < 0 || mm > 59) return null;
  if (ap) {
    if (hh < 1 || hh > 12) return null;
    if (ap === 'AM' && hh === 12) hh = 0;
    if (ap === 'PM' && hh !== 12) hh += 12;
  } else if (hh < 0 || hh > 23) {
    return null;
  }
  return hh * 60 + mm;
}

// Convert Unix timestamp (seconds) to New York (America/New_York) date string & minutes since midnight
export function toEasternParts(unixSec) {
  const d = new Date(Number(unixSec) * 1000);
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
    const hh = Number(parts.hour) === 24 ? 0 : Number(parts.hour);
    const mm = Number(parts.minute) || 0;
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: hh * 60 + mm,
      weekday: parts.weekday,
      hhmm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    };
  } catch {
    // Fallback EST (-5h)
    const est = new Date(d.getTime() - 5 * 3600 * 1000);
    const hh = est.getUTCHours();
    const mm = est.getUTCMinutes();
    return {
      date: est.toISOString().slice(0, 10),
      minutes: hh * 60 + mm,
      weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][est.getUTCDay()],
      hhmm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    };
  }
}

export function getNyMarketStatus(nowMs = Date.now()) {
  const et = toEasternParts(Math.floor(nowMs / 1000));
  const isWeekend = et.weekday === 'Sat' || et.weekday === 'Sun';
  let phase = 'closed';
  let labelHe = 'השוק סגור (ארה״ב)';
  if (!isWeekend) {
    if (et.minutes >= 4 * 60 && et.minutes < OPEN_MIN) {
      phase = 'premarket';
      labelHe = 'טרום מסחר (Pre-Market)';
    } else if (et.minutes >= OPEN_MIN && et.minutes < CLOSE_MIN) {
      phase = 'open';
      labelHe = 'מסחר פעיל (RTH)';
    } else if (et.minutes >= CLOSE_MIN && et.minutes < 20 * 60) {
      phase = 'afterhours';
      labelHe = 'מסחר מאוחר (After-Hours)';
    }
  }
  return { ...et, isWeekend, phase, labelHe };
}

// Group raw 5-minute OHLCV bars into regular NY sessions (slot 0..77)
export function splitIntoNySessions(rawBars = []) {
  const byDate = new Map();
  for (const b of rawBars) {
    if (!b || b.t == null || b.c == null || !(b.c > 0)) continue;
    const et = toEasternParts(b.t);
    if (et.minutes < OPEN_MIN || et.minutes >= CLOSE_MIN) continue;
    const slot = Math.floor((et.minutes - OPEN_MIN) / 5);
    if (slot < 0 || slot >= SESSION_BARS) continue;
    if (!byDate.has(et.date)) byDate.set(et.date, new Map());
    const o = Number(b.o ?? b.c);
    const h = Number(b.h ?? Math.max(o, b.c));
    const l = Number(b.l ?? Math.min(o, b.c));
    const c = Number(b.c);
    const v = Number(b.v || 0);
    byDate.get(et.date).set(slot, { t: b.t, slot, o, h, l, c, v, hhmm: et.hhmm });
  }
  const dates = [...byDate.keys()].sort();
  return dates.map((date) => {
    const slotMap = byDate.get(date);
    const bars = [...slotMap.values()].sort((a, b) => a.slot - b.slot);
    return { date, slotMap, bars, barCount: bars.length };
  });
}

// Compute ATR over intraday bars (exact upstream atr_of)
export function computeIntradayAtr(bars = [], n = 14) {
  if (!bars.length) return 0;
  const trs = [];
  let prevClose = null;
  for (const b of bars) {
    let tr = b.h - b.l;
    if (prevClose != null) {
      tr = Math.max(tr, Math.abs(b.h - prevClose), Math.abs(b.l - prevClose));
    }
    trs.push(tr);
    prevClose = b.c;
  }
  const slice = trs.slice(-n);
  return slice.reduce((s, x) => s + x, 0) / Math.max(1, slice.length);
}

// Compute intraday VWAP from session bars
export function computeSessionVwap(bars = []) {
  let pv = 0;
  let vol = 0;
  for (const b of bars) {
    const tp = (b.h + b.l + b.c) / 3;
    const v = Math.max(1, Number(b.v) || 0);
    pv += tp * v;
    vol += v;
  }
  return vol > 0 ? pv / vol : (bars[bars.length - 1]?.c || 0);
}

// ============================================================================
// SKILL 1 & 3: /trader-scanner & /trader-entry (ORB + VWAP + Entry Timer)
// ============================================================================
export function analyzeOrbSession(symbol, sessions = [], { orMinutes = 15, setup = 'orb', side = 'buy' } = {}) {
  const sym = String(symbol || '').toUpperCase().trim();
  const nOr = Math.max(1, Math.floor(orMinutes / 5));
  if (!sessions.length) {
    return { symbol: sym, ok: false, status: 'no_data', reason: 'אין נרות 5 דקות זמינים' };
  }
  const latest = sessions[sessions.length - 1];
  const prevSession = sessions.length >= 2 ? sessions[sessions.length - 2] : null;
  const bars = latest.bars;
  if (bars.length < nOr) {
    return {
      symbol: sym,
      ok: true,
      date: latest.date,
      status: 'waiting',
      reason: `טווח הפתיחה (${orMinutes} דק׳) עדיין נבנה (${bars.length}/${nOr} נרות)`,
      price: round2(bars[bars.length - 1]?.c || 0),
    };
  }

  const orBars = bars.slice(0, nOr);
  const orHigh = round2(Math.max(...orBars.map((b) => b.h)));
  const orLow = round2(Math.min(...orBars.map((b) => b.l)));
  const orMid = round2((orHigh + orLow) / 2);
  const orWidthPct = orLow > 0 ? round2(((orHigh - orLow) / orLow) * 100) : 0;

  const lastBar = bars[bars.length - 1];
  const prevClose = prevSession?.bars?.[prevSession.bars.length - 1]?.c || bars[0].o;
  const gapPct = prevClose > 0 ? round2(((bars[0].o - prevClose) / prevClose) * 100) : 0;
  const dayChangePct = prevClose > 0 ? round2(((lastBar.c - prevClose) / prevClose) * 100) : 0;
  const vwap = round2(computeSessionVwap(bars));
  const atr = round2(computeIntradayAtr(bars, 14));

  // Relative volume vs prior sessions at same bar count
  const curVol = bars.reduce((s, b) => s + (b.v || 0), 0);
  const histVols = sessions.slice(0, -1).slice(-10)
    .map((s) => s.bars.slice(0, bars.length).reduce((acc, b) => acc + (b.v || 0), 0))
    .filter((v) => v > 0);
  const avgHistVol = histVols.length ? histVols.reduce((s, v) => s + v, 0) / histVols.length : 0;
  const rvol = avgHistVol > 0 ? round2(curVol / avgHistVol) : 1.0;

  // Detect first trigger bar after opening range
  const isLong = side !== 'sell';
  let triggerBar = null;
  if (setup === 'vwap') {
    for (let i = nOr; i < bars.length; i++) {
      const runningVwap = computeSessionVwap(bars.slice(0, i + 1));
      const prevBar = bars[i - 1];
      if (isLong && prevBar.c <= runningVwap && bars[i].c > runningVwap) {
        triggerBar = bars[i];
        break;
      }
    }
  } else {
    // ORB: first 5m bar closing strictly beyond Opening Range
    for (let i = nOr; i < bars.length; i++) {
      if (isLong ? bars[i].c > orHigh : bars[i].c < orLow) {
        triggerBar = bars[i];
        break;
      }
    }
  }

  let status = 'waiting';
  if (triggerBar) status = 'triggered';
  else if (lastBar.slot >= 72) status = 'expired'; // after 15:30 ET

  const planningMode = !triggerBar;
  const entryPrice = round2(triggerBar ? triggerBar.c : (status === 'expired' ? orHigh : lastBar.c));
  const entryBar = triggerBar ? triggerBar.slot : Math.max(nOr, 8); // default 10:15 AM ET when planning ahead
  const entryTimeMin = OPEN_MIN + 5 * (entryBar + 1);
  const overOrPct = orHigh > 0 ? round2(((lastBar.c - orHigh) / orHigh) * 100) : 0;

  return {
    symbol: sym,
    ok: true,
    date: latest.date,
    setup,
    side: isLong ? 'buy' : 'sell',
    status,
    planningMode,
    price: round2(lastBar.c),
    entryPrice,
    entryBar,
    entryTime: clock12(entryTimeMin),
    entryTime24: clock24(entryTimeMin),
    openingRange: { minutes: orMinutes, high: orHigh, low: orLow, mid: orMid, widthPct: orWidthPct },
    overOrPct,
    vwap,
    aboveVwap: lastBar.c >= vwap,
    atr,
    gapPct,
    dayChangePct,
    rvol,
    barCount: bars.length,
    sessionsAvailable: sessions.length,
    lastBarTime: lastBar.hhmm,
  };
}

// ============================================================================
// SKILL 4: /trader-exit (Stop & Target Planner)
// ============================================================================
export function buildExitPlan(entryInfo, {
  stopRule = 'or-mid',
  stopValue = null,
  targetRule = '1.5R',
  flatBy = DEFAULT_DAY_TRADER_CONFIG.flat_by,
} = {}) {
  const symbol = String(entryInfo?.symbol || '').toUpperCase().trim();
  const side = (entryInfo?.side || 'buy').toLowerCase() === 'sell' ? 'sell' : 'buy';
  const isLong = side === 'buy';
  const entry = round2(Number(entryInfo?.entryPrice || entryInfo?.entry || entryInfo?.price));
  if (!(entry > 0)) return { ok: false, error: 'מחיר כניסה לא תקין' };

  const orng = entryInfo?.openingRange || {};
  const orHigh = Number(orng.high) || round2(entry * 1.005);
  const orLow = Number(orng.low) || round2(entry * 0.992);
  const atr = Number(entryInfo?.atr) || round2(entry * 0.008);

  let stop = null;
  let normalizedStopRule = String(stopRule || 'or-mid').toLowerCase();

  if (normalizedStopRule === 'or-mid' || normalizedStopRule === 'or_mid') {
    normalizedStopRule = 'or_mid';
    stop = centsAway((orHigh + orLow) / 2, isLong);
    // Guard: if entry is below or_mid somehow, fall back to or_low / 1%
    if (isLong && stop >= entry) stop = centsAway(Math.min(orLow, entry * 0.99), true);
  } else if (normalizedStopRule === 'or-low' || normalizedStopRule === 'or_low') {
    normalizedStopRule = 'or_low';
    stop = centsAway(isLong ? orLow : orHigh, isLong);
    if (isLong && stop >= entry) stop = centsAway(entry * 0.99, true);
  } else if (normalizedStopRule.startsWith('atr')) {
    const mult = Number(normalizedStopRule.split(':')[1] || stopValue || 1.5);
    normalizedStopRule = `atr:${mult}`;
    stop = centsAway(isLong ? entry - atr * mult : entry + atr * mult, isLong);
  } else if (normalizedStopRule.startsWith('pct')) {
    const p = Number(normalizedStopRule.split(':')[1] || stopValue || 1.5);
    normalizedStopRule = `pct:${p}`;
    stop = centsAway(isLong ? entry * (1 - p / 100) : entry * (1 + p / 100), isLong);
  } else if (normalizedStopRule.startsWith('price') || Number(stopValue) > 0) {
    const customStop = Number(normalizedStopRule.split(':')[1] || stopValue);
    normalizedStopRule = 'price';
    stop = centsAway(customStop, isLong);
  } else {
    normalizedStopRule = 'pct:1.5';
    stop = centsAway(isLong ? entry * 0.985 : entry * 1.015, isLong);
  }

  const riskPerShare = round2(isLong ? entry - stop : stop - entry);
  if (!(riskPerShare > 0.005)) {
    return { ok: false, error: `הסטופ (${stop}) חייב להיות ${isLong ? 'מתחת' : 'מעל'} למחיר הכניסה (${entry})` };
  }

  // Target parsing: "1R", "1.5R", "2R", "pct:2.5", "price:380"
  let target = null;
  let targetR = 1.5;
  const tStr = String(targetRule || '1.5R').trim().toUpperCase();
  if (/^\d+(?:\.\d+)?R$/.test(tStr)) {
    targetR = Number(tStr.slice(0, -1));
    target = round2(isLong ? entry + targetR * riskPerShare : entry - targetR * riskPerShare);
  } else if (tStr.startsWith('PCT:')) {
    const p = Number(tStr.slice(4)) || 2;
    target = round2(isLong ? entry * (1 + p / 100) : entry * (1 - p / 100));
    targetR = round2(Math.abs(target - entry) / riskPerShare);
  } else if (tStr.startsWith('PRICE:')) {
    target = round2(Number(tStr.slice(6)));
    targetR = round2(Math.abs(target - entry) / riskPerShare);
  } else {
    targetR = Number(tStr) || 1.5;
    target = round2(isLong ? entry + targetR * riskPerShare : entry - targetR * riskPerShare);
  }

  const entryBar = Math.max(0, Math.min(SESSION_BARS - 2, Number(entryInfo?.entryBar ?? 8)));
  const entryTimeMin = OPEN_MIN + 5 * (entryBar + 1);

  return {
    ok: true,
    symbol,
    side,
    date: entryInfo?.date || toEasternParts(Math.floor(Date.now() / 1000)).date,
    setup: entryInfo?.setup || 'orb',
    entry,
    stop: round2(stop),
    target: round2(target),
    risk_per_share: riskPerShare,
    risk_pct: round2((riskPerShare / entry) * 100),
    reward_per_share: round2(Math.abs(target - entry)),
    target_r: round2(targetR),
    stop_rule: normalizedStopRule,
    target_rule: tStr,
    opening_range: {
      minutes: Number(orng.minutes) || 15,
      high: round2(orHigh),
      low: round2(orLow),
      mid: round2((orHigh + orLow) / 2),
    },
    entry_bar: entryBar,
    entry_time: clock12(entryTimeMin),
    entry_time_24: clock24(entryTimeMin),
    flat_by: flatBy || DEFAULT_DAY_TRADER_CONFIG.flat_by,
    interval: '5m',
  };
}

// ============================================================================
// SKILL 5: /trader-timemachine (10,000 Monte Carlo Replays + History Replay)
// Exact port of trader-timemachine/timemachine.py
// ============================================================================
function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 19;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[idx];
}

function buildRelativeBarPool(fullSessions) {
  const pool = Array.from({ length: SESSION_BARS }, () => []);
  for (const sess of fullSessions) {
    for (let i = 1; i < SESSION_BARS; i++) {
      const prev = sess.slotMap.get(i - 1);
      const cur = sess.slotMap.get(i);
      if (!prev || !cur || !(prev.c > 0)) continue;
      pool[i].push([cur.o / prev.c, cur.h / prev.c, cur.l / prev.c, cur.c / prev.c]);
    }
  }
  return pool;
}

function ruleStopForHistory(stopRule, stopPct, oh, ol, entry, isLong) {
  if (stopRule === 'or_mid') return centsAway((oh + ol) / 2, isLong);
  if (stopRule === 'or_low' || stopRule === 'or_high') return centsAway(isLong ? ol : oh, isLong);
  const frac = (Number(stopPct) || 1.5) / 100;
  return centsAway(isLong ? entry * (1 - frac) : entry * (1 + frac), isLong);
}

export function runHistoricalReplay(fullSessions, plan, lastSlot) {
  const isLong = plan.side !== 'sell';
  const orMin = Number(plan.opening_range?.minutes) || 15;
  const n = Math.max(1, Math.floor(orMin / 5));
  const stopRule = plan.stop_rule === 'or_mid' || plan.stop_rule === 'or_low' ? plan.stop_rule : 'pct';
  const stopPct = round4((100 * plan.risk_per_share) / plan.entry);
  const targetR = Number(plan.target_r) || 1.5;

  const trades = [];
  for (const sess of fullSessions) {
    const orBars = [];
    let ok = true;
    for (let i = 0; i < n; i++) {
      const b = sess.slotMap.get(i);
      if (!b) { ok = false; break; }
      orBars.push(b);
    }
    if (!ok) continue;
    const oh = Math.max(...orBars.map((b) => b.h));
    const ol = Math.min(...orBars.map((b) => b.l));

    let kk = null;
    for (let i = n; i <= lastSlot; i++) {
      const b = sess.slotMap.get(i);
      if (!b) continue;
      if (isLong ? b.c > oh : b.c < ol) {
        kk = i;
        break;
      }
    }
    if (kk == null) continue;

    const e = round2(sess.slotMap.get(kk).c);
    const s = ruleStopForHistory(stopRule, stopPct, oh, ol, e, isLong);
    const risk = isLong ? e - s : s - e;
    if (!(risk > 0.005)) continue;
    const t = round2(isLong ? e + targetR * risk : e - targetR * risk);

    let outcome = null;
    for (let i = kk + 1; i <= lastSlot; i++) {
      const b = sess.slotMap.get(i);
      if (!b) continue;
      // Conservative stop-first rule (exact upstream timemachine.py)
      if (isLong ? b.l <= s : b.h >= s) {
        outcome = 'stop';
        break;
      }
      if (isLong ? b.h >= t : b.l <= t) {
        outcome = 'target';
        break;
      }
    }
    const lastBar = sess.slotMap.get(lastSlot) || sess.bars[sess.bars.length - 1];
    const cl = lastBar ? lastBar.c : e;
    const R = outcome === 'target'
      ? (isLong ? t - e : e - t) / risk
      : outcome === 'stop'
        ? -1.0
        : (isLong ? cl - e : e - cl) / risk;

    trades.push({
      date: sess.date,
      time: clock12(OPEN_MIN + 5 * (kk + 1)),
      entry: e,
      stop: s,
      target: t,
      closeAtEnd: round2(cl),
      outcome: outcome || 'close',
      R: round2(R),
    });
  }

  const targetCount = trades.filter((x) => x.outcome === 'target').length;
  const stopCount = trades.filter((x) => x.outcome === 'stop').length;
  const closeCount = trades.filter((x) => x.outcome === 'close').length;
  const greenCount = trades.filter((x) => x.R > 0).length;
  const avgR = trades.length ? round3(trades.reduce((s, x) => s + x.R, 0) / trades.length) : null;

  return {
    sessions: fullSessions.length,
    triggered: trades.length,
    target: targetCount,
    stop: stopCount,
    close: closeCount,
    green: greenCount,
    winRate: trades.length ? round4(greenCount / trades.length) : 0,
    avg_R: avgR,
    rule: { setup: 'orb', or_minutes: orMin, stop_rule: stopRule, target_r: targetR, stop_pct: stopPct },
    trades: trades.slice(-30).reverse(),
  };
}

export function computeTimeMachineVerdict(mc) {
  const pt = Number(mc.p_target) || 0;
  const ps = Number(mc.p_stop) || 0;
  const r = Number(mc.r_at_target) || 1.0;
  if (pt + ps <= 0) {
    return {
      tone: 'neutral',
      headline: 'אף סימולציה לא הגיעה ליעד או לסטופ עד הסגירה',
      headlineEn: 'No replay reached target or stop before flat-by',
      edgePct: 0,
      targetShare: 0,
      breakEvenShare: round4(1 / (1 + r)),
      detailHe: `100% מהסימולציות נשארו פתוחות עד שעת הסגירה (${mc.until || '15:55'} ET) · חציון סגירה $${Number(mc.median_close || 0).toFixed(2)}.`,
    };
  }
  const share = pt / (pt + ps);
  const even = 1 / (1 + r);
  const diff = share - even;
  let tone = 'neutral';
  let headline = '';
  let headlineEn = '';

  if (Math.abs(diff) < COIN_FLIP) {
    tone = 'neutral';
    headline = Math.abs(r - 1) < 0.01 ? 'קרוב להטלת מטבע (Coin Flip)' : 'קרוב לנקודת איזון (Break-Even)';
    headlineEn = Math.abs(r - 1) < 0.01 ? 'Close to a coin flip' : 'Close to break-even';
  } else if (Math.abs(diff) < STRONG) {
    tone = diff > 0 ? 'positive' : 'negative';
    headline = diff > 0 ? 'נטייה חיובית לעבר היעד (Leans Target)' : 'נטייה שלילית לעבר הסטופ (Leans Stop)';
    headlineEn = diff > 0 ? 'Leans toward the target' : 'Leans toward the stop';
  } else {
    tone = diff > 0 ? 'strong-positive' : 'strong-negative';
    headline = diff > 0 ? 'יתרון מובהק לעבר היעד (Strong Target Edge)' : 'סיכון גבוה לפגיעה בסטופ (Strong Stop Risk)';
    headlineEn = diff > 0 ? 'Strongly toward the target' : 'Strongly toward the stop';
  }

  return {
    tone,
    headline,
    headlineEn,
    edgePct: round2(diff * 100),
    targetShare: round4(share),
    breakEvenShare: round4(even),
    detailHe: `יעד קודם ${(pt * 100).toFixed(1)}% מול סטופ קודם ${(ps * 100).toFixed(1)}% · פתוח בסגירה ${((mc.p_neither || 0) * 100).toFixed(1)}% · תוחלת ${mc.avg_R >= 0 ? '+' : ''}${mc.avg_R}R (איזון נדרש ${(even * 100).toFixed(1)}%).`,
  };
}

export function runTimeMachine(rawBars, plan, { replays = 10000, seed = 19, window = 2 } = {}) {
  const sessions = splitIntoNySessions(rawBars);
  // Keep sessions with at least 72 bars (near-full sessions, excluding short half-days) prior to plan.date
  const priorFull = sessions.filter((s) => s.date < plan.date && s.barCount >= 72);
  const fullForPool = priorFull.length >= 12 ? priorFull : sessions.filter((s) => s.barCount >= 72);
  if (fullForPool.length < 5) {
    return {
      ok: false,
      error: `נמצאו רק ${fullForPool.length} ימי מסחר מלאים של 5 דקות עבור ${plan.symbol} (נדרש מינימום 5 ימים).`,
    };
  }

  const pool = buildRelativeBarPool(fullForPool);
  // Fallback pool if any slot has 0 samples
  const allRelBars = pool.flat();
  if (!allRelBars.length) {
    return { ok: false, error: 'לא נמצאו נרות תקינים לבניית בריכת הסימולציה' };
  }

  const flatMin = parseClockMinutes(plan.flat_by) || (15 * 60 + 55);
  const lastSlot = Math.max(1, Math.min(SESSION_BARS - 1, Math.floor((flatMin - OPEN_MIN) / 5) - 1));
  const k = Math.max(0, Math.min(lastSlot - 1, Number(plan.entry_bar ?? 8)));
  const isLong = plan.side !== 'sell';
  const entry = Number(plan.entry);
  const stop = Number(plan.stop);
  const target = Number(plan.target);
  const risk = isLong ? entry - stop : stop - entry;
  const rTarget = round4((isLong ? target - entry : entry - target) / risk);

  const N = Math.max(500, Math.min(10000, Math.round(Number(replays) || 10000)));
  const rng = mulberry32(seed);

  function pickRelBar(slotIdx) {
    const jitter = window === 0 ? 0 : (Math.floor(rng() * (2 * window + 1)) - window);
    const s = Math.min(SESSION_BARS - 1, Math.max(1, slotIdx + jitter));
    const bucket = pool[s].length ? pool[s] : allRelBars;
    return bucket[Math.floor(rng() * bucket.length)];
  }

  let targetHits = 0;
  let stopHits = 0;
  let closeHits = 0;
  let greenHits = 0;
  let sumR = 0;
  const closes = new Array(N);
  const samplePaths = [];

  for (let n = 0; n < N; n++) {
    let p = entry;
    let outcome = null;
    const keep = n < SAMPLE_PATHS;
    const path = keep ? [round2(entry)] : null;
    for (let i = k + 1; i <= lastSlot; i++) {
      const bar = pickRelBar(i);
      const hi = p * bar[1];
      const lo = p * bar[2];
      const cl = p * bar[3];
      if (outcome === null) {
        if (isLong) {
          if (lo <= stop) outcome = 'stop';
          else if (hi >= target) outcome = 'target';
        } else {
          if (hi >= stop) outcome = 'stop';
          else if (lo <= target) outcome = 'target';
        }
      }
      p = cl;
      if (keep) path.push(round2(p));
    }
    closes[n] = p;
    if (outcome === 'target') {
      targetHits++;
      greenHits++;
      sumR += rTarget;
    } else if (outcome === 'stop') {
      stopHits++;
      sumR -= 1.0;
    } else {
      closeHits++;
      const rClose = (isLong ? p - entry : entry - p) / risk;
      if (rClose > 0) greenHits++;
      sumR += rClose;
    }
    if (keep) samplePaths.push(path);
  }

  closes.sort((a, b) => a - b);

  // Percentile fan bands (2,000 paths with same seed — exact upstream design)
  const rngBands = mulberry32(seed);
  const bandSteps = lastSlot - k + 1;
  const bandCount = Math.min(BAND_PATHS, N);
  const cols = Array.from({ length: bandSteps }, () => new Float64Array(bandCount));
  for (let n = 0; n < bandCount; n++) {
    let p = entry;
    cols[0][n] = p;
    for (let step = 1; step < bandSteps; step++) {
      const slotIdx = k + step;
      const jitter = window === 0 ? 0 : (Math.floor(rngBands() * (2 * window + 1)) - window);
      const s = Math.min(SESSION_BARS - 1, Math.max(1, slotIdx + jitter));
      const bucket = pool[s].length ? pool[s] : allRelBars;
      const bar = bucket[Math.floor(rngBands() * bucket.length)];
      p = p * bar[3];
      cols[step][n] = p;
    }
  }
  const bands = cols.map((arr) => {
    arr.sort();
    return BAND_Q.map((q) => round2(arr[Math.min(arr.length - 1, Math.floor(q * arr.length))]));
  });

  // Terminal histogram
  const lo = quantile(closes, 0.01);
  const hi = quantile(closes, 0.99);
  const w = (hi - lo) / HIST_BINS;
  const bins = new Array(HIST_BINS).fill(0);
  for (let i = 0; i < closes.length; i++) {
    const b = w > 0 ? Math.floor((closes[i] - lo) / w) : 0;
    if (b >= 0 && b < HIST_BINS) bins[b]++;
  }

  const mc = {
    replays: N,
    seed,
    window,
    bars_left: lastSlot - k,
    until: clock24(OPEN_MIN + 5 * (lastSlot + 1)),
    p_target: round4(targetHits / N),
    p_stop: round4(stopHits / N),
    p_neither: round4(closeHits / N),
    p_green: round4(greenHits / N),
    median_close: round2(quantile(closes, 0.5)),
    p5_close: round2(quantile(closes, 0.05)),
    p95_close: round2(quantile(closes, 0.95)),
    avg_R: round3(sumR / N),
    r_at_target: rTarget,
    bands,
    sample_paths: samplePaths.slice(0, 12),
    hist: { lo: round2(lo), hi: round2(hi), bins },
  };

  const history = runHistoricalReplay(fullForPool, plan, lastSlot);
  const verdict = computeTimeMachineVerdict(mc);

  return {
    ok: true,
    symbol: plan.symbol,
    generatedAt: new Date().toISOString(),
    sessionsUsed: fullForPool.length,
    plan,
    mc,
    history,
    verdict,
  };
}

// ============================================================================
// SKILL 6: /trader-budget (Risk-Based Bracket Sizer)
// ============================================================================
export function sizeDayTradeBracket(plan, cfgInput = {}, accountCash = null) {
  const cfg = { ...DEFAULT_DAY_TRADER_CONFIG, ...(cfgInput || {}) };
  if (!plan?.ok && !(Number(plan?.entry) > 0 && Number(plan?.stop) > 0)) {
    return { ok: false, error: 'נדרשת תכנית יציאה תקינה (Exit Plan) לפני חישוב גודל פוזיציה' };
  }
  const entry = Number(plan.entry);
  const stop = Number(plan.stop);
  const target = Number(plan.target);
  const isLong = plan.side !== 'sell';
  const riskPs = Math.abs(entry - stop);
  if (!(riskPs > 0.005)) return { ok: false, error: 'מרחק הסטופ קטן מדי' };

  const budget = Number(cfg.budget) || 5000;
  const cashAvail = accountCash != null ? Number(accountCash) : budget;
  const bufferUsd = round2((budget * (Number(cfg.cash_buffer_pct) || 0)) / 100);
  const spendableCash = Math.max(0, round2(cashAvail - bufferUsd));
  const maxPosUsd = round2((budget * (Number(cfg.max_position_pct) || 75)) / 100);
  const maxOrderUsd = Number(cfg.max_order_usd) || 4000;
  const capUsd = Math.max(0, Math.min(spendableCash, maxPosUsd, maxOrderUsd));

  const maxLossBudget = Number(cfg.max_loss_per_trade_usd) || 50;
  const rawSharesByRisk = maxLossBudget / riskPs;
  const rawSharesByCap = capUsd / entry;
  const rawShares = Math.min(rawSharesByRisk, rawSharesByCap);

  const qty = cfg.fractional
    ? Math.floor(rawShares * 1000) / 1000
    : Math.floor(rawShares);

  const constrainedBy = rawSharesByCap < rawSharesByRisk
    ? (spendableCash <= maxPosUsd && spendableCash <= maxOrderUsd ? 'cash_buffer' : 'position_cap')
    : 'max_loss_per_trade';

  const notionalUsd = round2(qty * entry);
  const maxLossUsd = round2(qty * riskPs);
  const maxGainUsd = round2(qty * Math.abs(target - entry));
  const rr = round2(Math.abs(target - entry) / riskPs);

  const order = {
    symbol: plan.symbol,
    side: plan.side || 'buy',
    type: 'limit',
    order_class: 'bracket',
    qty,
    limit_price: round2(entry),
    notional_usd: notionalUsd,
    stop_loss_stop_price: round2(stop),
    take_profit_limit_price: round2(target),
    flat_by: plan.flat_by || cfg.flat_by,
    time_in_force: 'day',
    risk_per_share: round2(riskPs),
    max_loss_usd: maxLossUsd,
    max_gain_usd: maxGainUsd,
    reward_risk: rr,
    constrained_by: constrainedBy,
    setup: plan.setup || 'orb',
    plan_date: plan.date,
    fingerprint: orderFingerprint({
      symbol: plan.symbol,
      side: plan.side || 'buy',
      qty,
      entry: round2(entry),
      stop: round2(stop),
      target: round2(target),
    }),
  };

  return {
    ok: qty > 0,
    error: qty <= 0 ? `תקציב/סיכון לא מספיקים ל־1 מניה של ${plan.symbol} (מחיר $${entry}, סיכון למניה $${round2(riskPs)})` : null,
    order,
    sizing: {
      budget,
      cashAvail: round2(cashAvail),
      bufferUsd,
      spendableCash,
      capUsd,
      maxLossBudget,
      qty,
      notionalUsd,
      maxLossUsd,
      maxGainUsd,
      rr,
      constrainedBy,
    },
  };
}

export function orderFingerprint(o) {
  const s = `${String(o.symbol || '').toUpperCase()}|${o.side || 'buy'}|${Number(o.qty || 0)}|${round2(o.entry || o.limit_price || 0)}|${round2(o.stop || o.stop_loss_stop_price || 0)}|${round2(o.target || o.take_profit_limit_price || 0)}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'dt_' + (h >>> 0).toString(16).padStart(8, '0');
}

// ============================================================================
// SKILL 7: /trader-risk (11-Gate Pre-Trade Day-Trading Risk Firewall)
// Exact port of trader-risk/check.py
// ============================================================================
export function checkDayTradeRisk(order, accountState, { ignoreMarketWindow = false, nowMs = Date.now() } = {}) {
  const cfg = { ...DEFAULT_DAY_TRADER_CONFIG, ...(accountState?.config || {}) };
  const gates = [];
  const reasons = [];
  const warnings = [];

  const sym = String(order?.symbol || '').toUpperCase().trim();
  const side = String(order?.side || 'buy').toLowerCase();
  const isLong = side === 'buy';
  const qty = Number(order?.qty) || 0;
  const entry = Number(order?.limit_price || order?.entry) || 0;
  const stop = Number(order?.stop_loss_stop_price) || 0;
  const target = Number(order?.take_profit_limit_price) || 0;
  const value = round2(qty * entry);

  const pushGate = (id, label, pass, detail, isWarning = false) => {
    gates.push({ id, label, status: pass ? 'PASS' : (isWarning ? 'WARN' : 'BLOCK'), detail });
    if (!pass && !isWarning) reasons.push(`${label}: ${detail}`);
    if (!pass && isWarning) warnings.push(`${label}: ${detail}`);
  };

  // Gate 1: Valid equity symbol & no options
  const isOption = OCC_RE.test(sym);
  const symOk = TICKER_RE.test(sym) && (!isOption || cfg.allow_options);
  pushGate('symbol', 'טיקר מניה תקין (ללא אופציות)', symOk, symOk ? `${sym} תקין` : (isOption ? 'אופציות חסומות' : 'טיקר לא תקין'));

  // Gate 2: Blocked list & short selling
  const isBlocked = (cfg.blocked || []).map((x) => String(x).toUpperCase()).includes(sym);
  const shortBlocked = !isLong && !cfg.allow_short;
  pushGate('policy', 'רשימה שחורה ומדיניות שורט', !isBlocked && !shortBlocked,
    isBlocked ? `${sym} ברשימה החסומה` : shortBlocked ? 'מסחר שורט כבוי (allow_short=false)' : 'מותר למסחר');

  // Gate 3: Quantity & Min/Max Order Size
  const sizeOk = qty > 0 && value >= (cfg.min_order_usd || 5) && value <= (cfg.max_order_usd || 4000) + 0.01;
  pushGate('size', 'גודל הזמנה ($5 – $' + cfg.max_order_usd + ')', sizeOk,
    `${qty} מניות ($${value.toLocaleString()})`);

  // Gate 4: Cash & 10% Cash Buffer
  const cash = Number(accountState?.cash ?? cfg.budget);
  const openVal = Object.values(accountState?.positions || {}).reduce((s, p) => s + (p.qty * (p.markPrice || p.entry)), 0);
  const equity = round2(cash + openVal);
  const bufferUsd = round2((equity * (cfg.cash_buffer_pct || 0)) / 100);
  const afterCash = round2(cash - value);
  const cashOk = (afterCash >= -0.01 || cfg.allow_margin) && afterCash >= bufferUsd - 0.01;
  pushGate('cash', `מזומן וכרית ביטחון (${cfg.cash_buffer_pct}%)`, cashOk,
    `מזומן אחרי עסקה $${afterCash.toFixed(2)} (מינימום כרית $${bufferUsd.toFixed(2)})`);

  // Gate 5: Max Position Concentration %
  const existingPos = accountState?.positions?.[sym];
  const existingVal = existingPos ? existingPos.qty * (existingPos.markPrice || existingPos.entry) : 0;
  const posAfter = existingVal + value;
  const posPct = equity > 0 ? round2((posAfter / equity) * 100) : 100;
  const posOk = posPct <= (cfg.max_position_pct || 75) + 0.1;
  pushGate('position', `תקרת חשיפה למניה (עד ${cfg.max_position_pct}%)`, posOk,
    `${posPct}% מהחשבון ($${round2(posAfter)} מתוך $${equity})`);

  // Gate 6: Mandatory Stop-Loss & Valid Direction
  const stopValid = stop > 0 && (isLong ? stop < entry - 0.01 : stop > entry + 0.01);
  pushGate('stop', 'חובת Stop-Loss בפקודת Bracket', cfg.require_stop ? stopValid : true,
    stopValid ? `סטופ ב־$${stop.toFixed(2)} (${isLong ? 'מתחת' : 'מעל'} כניסה $${entry.toFixed(2)})` : 'חסר סטופ תקין');

  // Gate 7: Max Loss Per Trade
  const riskPs = stopValid ? Math.abs(entry - stop) : 0;
  const maxLoss = round2(qty * riskPs);
  const lossCap = Number(cfg.max_loss_per_trade_usd) || 50;
  const lossOk = !cfg.require_stop || (stopValid && maxLoss <= lossCap + 0.01);
  pushGate('max_loss', `הפסד מקסימלי לעסקה (עד $${lossCap})`, lossOk,
    `$${maxLoss.toFixed(2)} סיכון בסטופ (${qty} × $${round2(riskPs)})`);

  // Gate 8: Minimum Reward : Risk
  const targetValid = target > 0 && (isLong ? target > entry + 0.01 : target < entry - 0.01);
  const rr = (stopValid && targetValid) ? round2(Math.abs(target - entry) / riskPs) : 0;
  const minRr = Number(cfg.min_reward_risk) || 1.0;
  const rrOk = targetValid && rr >= minRr - 0.001;
  pushGate('rr', `יחס סיכוי/סיכון (מינימום ${minRr}R)`, rrOk,
    targetValid ? `${rr.toFixed(2)}R (יעד $${target.toFixed(2)})` : 'חסר יעד רווח תקין');

  // Gate 9: Daily Loss Limit (Realized Loss Today + Open Risk + This Trade)
  const today = toEasternParts(Math.floor(nowMs / 1000)).date;
  const tradesToday = (accountState?.trades || []).filter((t) => t.date === today);
  const realizedLossToday = tradesToday.reduce((s, t) => s + (t.pnl < 0 ? Math.abs(t.pnl) : 0), 0);
  const openRiskToday = Object.values(accountState?.positions || {}).reduce((s, p) => s + Math.max(0, p.qty * Math.abs(p.entry - p.stop)), 0);
  const totalRiskToday = round2(realizedLossToday + openRiskToday + maxLoss);
  const dailyCap = Number(cfg.max_daily_loss_usd) || 150;
  const dailyOk = totalRiskToday <= dailyCap + 0.01;
  pushGate('daily_loss', `תקרת הפסד יומי (עד $${dailyCap})`, dailyOk,
    `סיכון יומי מצטבר $${totalRiskToday.toFixed(2)} / $${dailyCap}`);

  // Gate 10: Max Trades Per Day + PDT Guard
  const entriesTodayCount = (accountState?.dailyEntries?.[today] || 0);
  const maxTrades = Number(cfg.max_trades_per_day) || 3;
  const tradesOk = entriesTodayCount < maxTrades;
  const pdtCount = countRecentDayTrades(accountState?.trades || [], today);
  const pdtOk = !cfg.pdt_guard || pdtCount < 3;
  pushGate('frequency', `מכסת עסקאות יומית (${maxTrades}/יום)${cfg.pdt_guard ? ' + PDT' : ''}`, tradesOk && pdtOk,
    `${entriesTodayCount}/${maxTrades} עסקאות היום` + (cfg.pdt_guard ? ` · ${pdtCount}/3 PDT ב־5 ימים` : ''));

  // Gate 11: NY Intraday Entry Window (09:45–15:30 ET)
  const market = getNyMarketStatus(nowMs);
  const startMin = parseClockMinutes(cfg.no_entries_before) ?? (9 * 60 + 45);
  const endMin = parseClockMinutes(cfg.no_entries_after) ?? (15 * 60 + 30);
  const inWindow = !market.isWeekend && market.minutes >= startMin && market.minutes <= endMin;
  pushGate('window', `חלון כניסה ניו יורק (${cfg.no_entries_before}–${cfg.no_entries_after} ET)`,
    ignoreMarketWindow ? true : inWindow,
    inWindow
      ? `בתוך חלון המסחר (${market.hhmm} ET)`
      : `מחוץ לחלון כניסה (${market.hhmm} ET · ${market.labelHe})${ignoreMarketWindow ? ' — מצב תרגול Paper מאפשר בדיקה' : ''}`,
    ignoreMarketWindow && !inWindow);

  const passed = reasons.length === 0;
  return {
    verdict: passed ? 'PASS' : 'BLOCK',
    passed,
    fingerprint: order?.fingerprint || orderFingerprint(order || {}),
    gates,
    reasons,
    warnings,
    summary: {
      equity,
      cash: round2(cash),
      value,
      maxLoss,
      rr,
      totalRiskToday,
      entriesTodayCount,
      pdtCount,
      nyClock: `${market.hhmm} ET`,
    },
  };
}

function countRecentDayTrades(trades = [], todayDate) {
  const cutoff = Date.parse(todayDate + 'T00:00:00Z') - 7 * 86400 * 1000;
  return trades.filter((t) => {
    const ts = Date.parse((t.date || todayDate) + 'T00:00:00Z');
    return ts >= cutoff && t.openedDate === t.date;
  }).length;
}

// ============================================================================
// SKILL 8 & 9: /trader-broker & /trader-alerts (Isolated Paper Day-Trading Book)
// ============================================================================
export function createFreshDayTraderState(budget = DEFAULT_DAY_TRADER_CONFIG.budget) {
  const b = Number(budget) || DEFAULT_DAY_TRADER_CONFIG.budget;
  return {
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    config: { ...DEFAULT_DAY_TRADER_CONFIG, budget: b },
    initialBudget: b,
    cash: b,
    positions: {},       // symbol -> { symbol, side, qty, entry, stop, target, flatBy, markPrice, openedAt, openedDate, fingerprint, setup }
    trades: [],          // closed intraday trades
    alerts: [],          // active price / stop / target / flat_by alerts
    dailyEntries: {},    // YYYY-MM-DD -> count
    ticketsLog: [],      // human approval audit trail (approved / declined)
    lastMarks: {},       // symbol -> price
    equityHistory: [{ t: Date.now(), equity: b, cash: b }],
  };
}

export function ensureDayTraderState(state) {
  if (!state.dayTrader || typeof state.dayTrader !== 'object') {
    state.dayTrader = createFreshDayTraderState();
  }
  const dt = state.dayTrader;
  dt.config = { ...DEFAULT_DAY_TRADER_CONFIG, ...(dt.config || {}) };
  if (!dt.positions || typeof dt.positions !== 'object') dt.positions = {};
  if (!Array.isArray(dt.trades)) dt.trades = [];
  if (!Array.isArray(dt.alerts)) dt.alerts = [];
  if (!dt.dailyEntries || typeof dt.dailyEntries !== 'object') dt.dailyEntries = {};
  if (!Array.isArray(dt.ticketsLog)) dt.ticketsLog = [];
  if (!dt.lastMarks || typeof dt.lastMarks !== 'object') dt.lastMarks = {};
  if (!Array.isArray(dt.equityHistory) || !dt.equityHistory.length) {
    dt.equityHistory = [{ t: Date.now(), equity: Number(dt.initialBudget) || 5000, cash: Number(dt.cash) || 5000 }];
  }
  return dt;
}

export function computeDayTraderValuation(dt, prices = {}) {
  const merged = { ...(dt?.lastMarks || {}), ...(prices || {}) };
  let openValue = 0;
  let unrealizedPnl = 0;
  const openList = [];
  for (const pos of Object.values(dt?.positions || {})) {
    const mark = Number(merged[pos.symbol] || pos.markPrice || pos.entry) || pos.entry;
    const isLong = pos.side !== 'sell';
    const val = round2(pos.qty * mark);
    const pnl = round2(pos.qty * (isLong ? mark - pos.entry : pos.entry - mark));
    const pnlPct = pos.entry > 0 ? round2((pnl / (pos.qty * pos.entry)) * 100) : 0;
    const riskPs = Math.abs(pos.entry - pos.stop) || 1;
    const currentR = round2((isLong ? mark - pos.entry : pos.entry - mark) / riskPs);
    openValue += val;
    unrealizedPnl += pnl;
    openList.push({ ...pos, markPrice: round2(mark), value: val, unrealizedPnl: pnl, unrealizedPnlPct: pnlPct, currentR });
  }
  const cash = round2(Number(dt?.cash) || 0);
  const equity = round2(cash + openValue);
  const initial = Number(dt?.initialBudget || dt?.config?.budget || 5000);
  const totalPnl = round2(equity - initial);
  const totalReturnPct = initial > 0 ? round2((totalPnl / initial) * 100) : 0;
  const realizedPnl = round2((dt?.trades || []).reduce((s, t) => s + (Number(t.pnl) || 0), 0));
  const wins = (dt?.trades || []).filter((t) => Number(t.pnl) > 0).length;
  const winRate = (dt?.trades || []).length ? round2((wins / dt.trades.length) * 100) : 0;
  const avgR = (dt?.trades || []).length
    ? round2(dt.trades.reduce((s, t) => s + (Number(t.R) || 0), 0) / dt.trades.length)
    : 0;

  return {
    initial,
    cash,
    openValue: round2(openValue),
    equity,
    unrealizedPnl: round2(unrealizedPnl),
    realizedPnl,
    totalPnl,
    totalReturnPct,
    openCount: openList.length,
    closedCount: (dt?.trades || []).length,
    winRate,
    avgR,
    openList,
  };
}

export function buildAlertsFromOrder(order) {
  const now = Date.now();
  const sym = order.symbol;
  return [
    { id: `al_stop_${sym}_${now}`, symbol: sym, kind: 'stop', condition: 'below', price: order.stop_loss_stop_price, active: true, triggeredAt: null, label: `סטופ ${sym} @ $${order.stop_loss_stop_price}` },
    { id: `al_tp_${sym}_${now}`, symbol: sym, kind: 'target', condition: 'above', price: order.take_profit_limit_price, active: true, triggeredAt: null, label: `יעד ${sym} @ $${order.take_profit_limit_price}` },
    { id: `al_eod_${sym}_${now}`, symbol: sym, kind: 'flat_by', time: order.flat_by || '15:55', active: true, triggeredAt: null, label: `סגירה תוך-יומית ${sym} ב־${order.flat_by || '15:55'} ET` },
  ];
}

// Human-approved execution on isolated Day Trader paper account (NEVER called without explicit user click)
export function executeApprovedDayTrade(dt, order, riskCheck, nowMs = Date.now()) {
  if (!riskCheck?.passed) {
    return { ok: false, error: `חומת הסיכונים חסמה את הפקודה: ${(riskCheck?.reasons || []).join(' · ')}` };
  }
  const sym = String(order.symbol).toUpperCase();
  if (dt.positions[sym]) {
    return { ok: false, error: `קיימת כבר פוזיציה פתוחה על ${sym} — סגור אותה לפני כניסה חדשה.` };
  }
  const slip = (Number(dt.config?.slippage_bps) || 4) / 10000;
  const fillPrice = round2(Number(order.limit_price) * (1 + slip));
  const cost = round2(order.qty * fillPrice + (Number(dt.config?.commission_usd) || 0));
  if (cost > dt.cash + 0.01) {
    return { ok: false, error: `מזומן לא מספיק ($${dt.cash.toFixed(2)} זמין לעומת $${cost.toFixed(2)})` };
  }

  const et = toEasternParts(Math.floor(nowMs / 1000));
  dt.cash = round2(dt.cash - cost);
  dt.positions[sym] = {
    symbol: sym,
    side: order.side || 'buy',
    qty: order.qty,
    entry: fillPrice,
    stop: round2(order.stop_loss_stop_price),
    target: round2(order.take_profit_limit_price),
    flatBy: order.flat_by || dt.config.flat_by || '15:55',
    markPrice: fillPrice,
    openedAt: nowMs,
    openedDate: et.date,
    setup: order.setup || 'orb',
    fingerprint: order.fingerprint,
    maxLossUsd: round2(order.qty * Math.abs(fillPrice - order.stop_loss_stop_price)),
  };
  dt.lastMarks[sym] = fillPrice;
  dt.dailyEntries[et.date] = (dt.dailyEntries[et.date] || 0) + 1;
  dt.alerts = [
    ...dt.alerts.filter((a) => a.symbol !== sym || !a.active),
    ...buildAlertsFromOrder({ ...order, limit_price: fillPrice }),
  ].slice(-40);
  dt.ticketsLog.unshift({
    at: nowMs,
    date: et.date,
    symbol: sym,
    action: 'APPROVED_PAPER_FILL',
    qty: order.qty,
    price: fillPrice,
    stop: order.stop_loss_stop_price,
    target: order.take_profit_limit_price,
    fingerprint: order.fingerprint,
  });
  dt.ticketsLog = dt.ticketsLog.slice(0, 60);
  dt.updatedAt = nowMs;

  const val = computeDayTraderValuation(dt);
  dt.equityHistory.push({ t: nowMs, equity: val.equity, cash: val.cash });
  dt.equityHistory = dt.equityHistory.slice(-240);

  return { ok: true, fillPrice, cost, position: dt.positions[sym] };
}

export function closeDayTradePosition(dt, symbol, exitPrice, reason = 'manual_close', nowMs = Date.now()) {
  const sym = String(symbol).toUpperCase();
  const pos = dt.positions?.[sym];
  if (!pos) return { ok: false, error: `אין פוזיציה פתוחה על ${sym}` };

  const slip = (Number(dt.config?.slippage_bps) || 4) / 10000;
  const isLong = pos.side !== 'sell';
  const rawPrice = Number(exitPrice || pos.markPrice || pos.entry);
  const fillPrice = round2(isLong ? rawPrice * (1 - slip) : rawPrice * (1 + slip));
  const proceeds = round2(pos.qty * fillPrice - (Number(dt.config?.commission_usd) || 0));
  const pnl = round2(pos.qty * (isLong ? fillPrice - pos.entry : pos.entry - fillPrice));
  const riskPs = Math.abs(pos.entry - pos.stop) || 1;
  const R = round2((isLong ? fillPrice - pos.entry : pos.entry - fillPrice) / riskPs);
  const et = toEasternParts(Math.floor(nowMs / 1000));

  dt.cash = round2(dt.cash + proceeds);
  delete dt.positions[sym];
  dt.lastMarks[sym] = fillPrice;

  // Deactivate open alerts for symbol
  for (const a of dt.alerts || []) {
    if (a.symbol === sym && a.active) {
      a.active = false;
      if (reason === a.kind) a.triggeredAt = nowMs;
    }
  }

  const trade = {
    id: `dt_tr_${sym}_${nowMs}`,
    symbol: sym,
    side: pos.side,
    qty: pos.qty,
    entry: pos.entry,
    exit: fillPrice,
    stop: pos.stop,
    target: pos.target,
    pnl,
    pnlPct: pos.entry > 0 ? round2(((fillPrice - pos.entry) / pos.entry) * 100 * (isLong ? 1 : -1)) : 0,
    R,
    reason,
    openedAt: pos.openedAt,
    openedDate: pos.openedDate,
    closedAt: nowMs,
    date: et.date,
    setup: pos.setup || 'orb',
  };
  dt.trades.unshift(trade);
  dt.trades = dt.trades.slice(0, 200);
  dt.updatedAt = nowMs;

  const val = computeDayTraderValuation(dt);
  dt.equityHistory.push({ t: nowMs, equity: val.equity, cash: val.cash });
  dt.equityHistory = dt.equityHistory.slice(-240);

  return { ok: true, trade };
}

// Mark-to-market & enforce automatic bracket Stop / Target / 15:55 ET Flatten
export function tickDayTraderPositions(dt, liveQuotes = {}, nowMs = Date.now()) {
  if (!dt || !dt.positions) return { checked: 0, closed: [], triggeredAlerts: [] };
  const et = toEasternParts(Math.floor(nowMs / 1000));
  const closed = [];
  const triggeredAlerts = [];
  let checked = 0;

  for (const sym of Object.keys(dt.positions)) {
    const pos = dt.positions[sym];
    const px = Number(liveQuotes[sym]);
    if (px > 0) {
      pos.markPrice = round2(px);
      dt.lastMarks[sym] = round2(px);
    }
    const mark = pos.markPrice || pos.entry;
    const isLong = pos.side !== 'sell';
    checked++;

    // 1. Check Stop first (conservative)
    if (pos.stop > 0 && (isLong ? mark <= pos.stop : mark >= pos.stop)) {
      const r = closeDayTradePosition(dt, sym, pos.stop, 'stop', nowMs);
      if (r.ok) {
        closed.push(r.trade);
        triggeredAlerts.push(`🛑 סטופ הופעל: ${sym} נסגר ב־$${pos.stop}`);
      }
      continue;
    }
    // 2. Check Target
    if (pos.target > 0 && (isLong ? mark >= pos.target : mark <= pos.target)) {
      const r = closeDayTradePosition(dt, sym, pos.target, 'target', nowMs);
      if (r.ok) {
        closed.push(r.trade);
        triggeredAlerts.push(`🎯 יעד רווח הושג: ${sym} נסגר ב־$${pos.target}`);
      }
      continue;
    }
    // 3. Check Flat-by EOD rule (15:55 ET) on trading days
    const flatMin = parseClockMinutes(pos.flatBy || dt.config?.flat_by) ?? (15 * 60 + 55);
    const shouldFlatten = (!et.isWeekend && et.minutes >= flatMin && et.minutes <= CLOSE_MIN + 15)
      || (pos.openedDate && et.date > pos.openedDate);
    if (shouldFlatten) {
      const r = closeDayTradePosition(dt, sym, mark, 'flat_by', nowMs);
      if (r.ok) {
        closed.push(r.trade);
        triggeredAlerts.push(`⏰ סגירה תוך-יומית (${pos.flatBy || '15:55'} ET): ${sym} נסגר ב־$${mark}`);
      }
    }
  }

  if (checked > 0) dt.updatedAt = nowMs;
  return { checked, closed, triggeredAlerts };
}

// ============================================================================
// SVG FAN CHART BUILDER FOR TIME MACHINE (5-95% & 25-75% percentile bands)
// ============================================================================
export function buildTimeMachineFanSvg(tmResult, { width = 760, height = 270 } = {}) {
  const bands = tmResult?.mc?.bands || [];
  const plan = tmResult?.plan;
  if (!bands.length || !plan) return '';

  const padL = 56;
  const padR = 68;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = [plan.entry, plan.stop, plan.target];
  for (const row of bands) allVals.push(row[0], row[4]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const margin = Math.max(0.05, (rawMax - rawMin) * 0.08);
  const yMin = rawMin - margin;
  const yMax = rawMax + margin;

  const xOf = (idx) => padL + (bands.length <= 1 ? 0 : (idx / (bands.length - 1)) * plotW);
  const yOf = (val) => padT + ((yMax - val) / Math.max(1e-6, yMax - yMin)) * plotH;

  const polyArea = (loIdx, hiIdx) => {
    const top = bands.map((b, i) => `${xOf(i).toFixed(1)},${yOf(b[hiIdx]).toFixed(1)}`).join(' ');
    const bot = bands.map((b, i) => `${xOf(i).toFixed(1)},${yOf(b[loIdx]).toFixed(1)}`).reverse().join(' ');
    return `${top} ${bot}`;
  };
  const linePts = (colIdx) => bands.map((b, i) => `${xOf(i).toFixed(1)},${yOf(b[colIdx]).toFixed(1)}`).join(' ');

  const samplePolylines = (tmResult.mc.sample_paths || []).slice(0, 8).map((path) => {
    const pts = path.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="1" points="${pts}" />`;
  }).join('');

  const yTarget = yOf(plan.target);
  const yEntry = yOf(plan.entry);
  const yStop = yOf(plan.stop);
  const lastMed = bands[bands.length - 1][2];

  return `<svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;border-radius:10px;background:rgba(15,23,42,0.55);border:1px solid rgba(148,163,184,0.16)">
    <polygon fill="rgba(56,189,248,0.11)" points="${polyArea(0, 4)}" />
    <polygon fill="rgba(56,189,248,0.22)" points="${polyArea(1, 3)}" />
    ${samplePolylines}
    <line x1="${padL}" y1="${yTarget.toFixed(1)}" x2="${width - padR}" y2="${yTarget.toFixed(1)}" stroke="#22c55e" stroke-width="1.5" stroke-dasharray="5 4" />
    <text x="${width - padR + 5}" y="${(yTarget + 4).toFixed(1)}" fill="#4ade80" font-size="11" font-weight="600">TP $${plan.target.toFixed(2)}</text>
    <line x1="${padL}" y1="${yEntry.toFixed(1)}" x2="${width - padR}" y2="${yEntry.toFixed(1)}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" />
    <text x="${width - padR + 5}" y="${(yEntry + 4).toFixed(1)}" fill="#cbd5e1" font-size="10">IN $${plan.entry.toFixed(2)}</text>
    <line x1="${padL}" y1="${yStop.toFixed(1)}" x2="${width - padR}" y2="${yStop.toFixed(1)}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="5 4" />
    <text x="${width - padR + 5}" y="${(yStop + 4).toFixed(1)}" fill="#f87171" font-size="11" font-weight="600">SL $${plan.stop.toFixed(2)}</text>
    <polyline fill="none" stroke="#38bdf8" stroke-width="2.4" points="${linePts(2)}" />
    <circle cx="${xOf(bands.length - 1).toFixed(1)}" cy="${yOf(lastMed).toFixed(1)}" r="4" fill="#38bdf8" />
    <text x="${padL - 6}" y="${(padT + 10).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">$${yMax.toFixed(2)}</text>
    <text x="${padL - 6}" y="${(height - padB).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">$${yMin.toFixed(2)}</text>
    <text x="${padL}" y="${height - 8}" fill="#94a3b8" font-size="10">כניסה ${plan.entry_time}</text>
    <text x="${(padL + plotW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="#7dd3fc" font-size="10">חציון סגירה $${tmResult.mc.median_close.toFixed(2)} (P5 $${tmResult.mc.p5_close.toFixed(2)} – P95 $${tmResult.mc.p95_close.toFixed(2)})</text>
    <text x="${width - padR}" y="${height - 8}" text-anchor="end" fill="#94a3b8" font-size="10">סגירה ${plan.flat_by} ET</text>
  </svg>`;
}
