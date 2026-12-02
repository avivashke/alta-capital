// The optimizer daemon (LaunchAgent com.alta.optimizer) writes data/research/leaderboard.json.
// This module is the app's reader of that file at runtime: research-stage desks take their
// strategy parameters from the winning entry, and the research screen prints the very same
// numbers. Nothing here is a hand-copied snapshot — every call fetches the file the daemon
// just wrote (with a short in-memory TTL so one render does not hammer the server).

export const RESEARCH_BOOK_URL = './data/research/leaderboard.json';
export const RESEARCH_STATE_URL = './data/research/state.json';
export const RESEARCH_GOALS_URL = './data/research/goals.json';
// Earlier books, kept by the research scripts. They are the baseline the current winner
// has to beat, so the screen can show the improvement instead of claiming it.
export const BASELINE_BOOKS = [
  { id: 'v3-regime', label: 'לוח v3 · שער משטרים', url: './data/research/leaderboard-v3-regime.json' },
  { id: 'v2-walkforward', label: 'לוח v2 · walk-forward', url: './data/research/leaderboard-v2-walkforward.json' },
];

const TTL_MS = 20_000;
let cache = null;

async function getJson(url) {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

export async function loadResearchBook({ force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.book;
  const book = await getJson(RESEARCH_BOOK_URL);
  cache = { book, at: Date.now() };
  return book;
}

export const loadResearchState = () => getJson(RESEARCH_STATE_URL);
export const loadResearchGoals = () => getJson(RESEARCH_GOALS_URL);

export async function loadBaselineBooks() {
  const rows = await Promise.all(BASELINE_BOOKS.map(async (b) => {
    try {
      const book = await getJson(b.url);
      return { ...b, book, entry: winningEntry(book) };
    } catch {
      return { ...b, book: null, entry: null };
    }
  }));
  return rows;
}

/** The board is ranked by its weakest walk-forward fold, so the first admissible entry wins. */
export function winningEntry(book) {
  const entries = Array.isArray(book?.entries) ? book.entries : [];
  return entries.find((e) => e.admissible) || entries[0] || null;
}

/**
 * A desk runs one strategy, so the book it has to follow is the best admissible board that
 * actually measured that strategy — ranked the same way the optimizer ranks boards.
 */
export function bestEntryForStrategy(book, strategyId) {
  if (!strategyId) return null;
  const entries = (Array.isArray(book?.entries) ? book.entries : [])
    .filter((e) => e?.cfg?.params?.[strategyId]);
  if (!entries.length) return null;
  const admissible = entries.filter((e) => e.admissible);
  const pool = admissible.length ? admissible : entries;
  const score = (e) => [Number(e.weakestFold ?? -Infinity), Number(e.medianFold ?? -Infinity)];
  return pool.slice().sort((a, b) => {
    const [aw, am] = score(a);
    const [bw, bm] = score(b);
    return (bw - aw) || (bm - am);
  })[0];
}

export function winningParams(book, strategyId) {
  const entry = bestEntryForStrategy(book, strategyId);
  const params = entry?.cfg?.params?.[strategyId];
  return params ? { entry, params } : null;
}

export function bookSummary(entry) {
  if (!entry) return null;
  return {
    id: entry.id,
    weakestFold: entry.weakestFold ?? null,
    medianFold: entry.medianFold ?? null,
    positiveFolds: entry.positiveFolds ?? null,
    admissible: !!entry.admissible,
    strategies: entry.cfg?.strategies || Object.keys(entry.cfg?.params || {}),
    legCount: entry.cfg?.legCount ?? null,
    volTargetPct: entry.cfg?.volTargetPct ?? null,
    weighting: entry.cfg?.weighting || null,
    regimes: Array.isArray(entry.regimes) ? entry.regimes : [],
    folds: Array.isArray(entry.folds) ? entry.folds : [],
  };
}

/**
 * Point a desk at the optimizer's winning book and, for a desk that is still in research,
 * make those parameters the ones it trades with. A live desk keeps the parameters its own
 * proof measured — its evidence must stay bound to the numbers it was proven on — but it
 * still records which book it was compared against.
 */
export async function adoptResearchParams(desk) {
  if (!desk) return null;
  const book = await loadResearchBook();
  const win = winningParams(book, desk.strategyId);
  if (!win) {
    desk.researchBook = null;
    return null;
  }
  const entry = win.entry;
  desk.researchBook = {
    id: entry.id,
    weakestFold: entry.weakestFold ?? null,
    medianFold: entry.medianFold ?? null,
    positiveFolds: entry.positiveFolds ?? null,
    adopted: desk.status !== 'live',
    at: Date.now(),
  };
  if (desk.status !== 'live') {
    desk.params = { ...win.params };
    desk.paramsSource = `leaderboard#${entry.id}`;
  } else if (!desk.paramsSource) {
    desk.paramsSource = 'local-proof';
  }
  return entry;
}

/** True when the desk is running exactly the parameters the winning book publishes. */
export function deskRunsBook(desk, book) {
  if (!desk || !desk.params || !book) return false;
  const win = winningParams(book, desk.strategyId);
  if (!win) return false;
  const a = win.params;
  const b = desk.params;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => String(a[k]) === String(b[k]));
}
