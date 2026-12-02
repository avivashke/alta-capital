// The optimizer daemon (LaunchAgent com.alta.optimizer) writes data/research/leaderboard.json.
// This module is the app's reader of that file at runtime: research-stage desks take their
// strategy parameters from the winning entry, and the research screen prints the very same
// numbers. Nothing here is a hand-copied snapshot — every call fetches the file the daemon
// just wrote (with a short in-memory TTL so one render does not hammer the server).

export const RESEARCH_BOOK_URL = './data/research/leaderboard.json';
// Best measured book per strategy family. The top-40 board drops families that never land in a
// top book, which left desks like gann_time_cycle with no record to follow; this file keeps one.
export const RESEARCH_BY_STRATEGY_URL = './data/research/by-strategy.json';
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
  // The optimizer daemon rewrites these files every few seconds (atomically, via rename), and a
  // single failed parse must not freeze the screen on an old snapshot: retry briefly, then give up.
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 60 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function loadResearchBook({ force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.book;
  const book = await getJson(RESEARCH_BOOK_URL);
  cache = { book, at: Date.now() };
  return book;
}

let boardCache = null;
const BOARD_TTL_MS = 5_000;

export async function loadStrategyBoard() {
  // The card adopts parameters once per desk, so without a cache a single pass fetched this file
  // 21 times. The daemon rewrites it every couple of seconds, so 5s is fresh enough to label with.
  if (boardCache && Date.now() - boardCache.at < BOARD_TTL_MS) return boardCache.board;
  try {
    const board = await getJson(RESEARCH_BY_STRATEGY_URL);
    boardCache = { board, at: Date.now() };
    return board;
  } catch {
    return { entries: [] };
  }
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

function bestFromStrategyBoard(strategyBoard, strategyId) {
  const rows = (Array.isArray(strategyBoard?.entries) ? strategyBoard.entries : [])
    .filter((e) => e?.strategy === strategyId || e?.cfg?.params?.[strategyId]);
  if (!rows.length) return null;
  const score = (e) => [Number(e.admissible), Number(e.weakestFold ?? -Infinity), Number(e.medianFold ?? -Infinity)];
  return rows.slice().sort((a, b) => {
    const [aa, aw, am] = score(a);
    const [ba, bw, bm] = score(b);
    return (ba - aa) || (bw - aw) || (bm - am);
  })[0];
}

export function winningParams(book, strategyId, strategyBoard = null) {
  const entry = bestEntryForStrategy(book, strategyId);
  if (entry?.cfg?.params?.[strategyId]) return { entry, params: entry.cfg.params[strategyId], source: 'leaderboard' };
  const alt = bestFromStrategyBoard(strategyBoard, strategyId);
  const altParams = alt?.params?.[strategyId] || alt?.cfg?.params?.[strategyId];
  return altParams ? { entry: alt, params: altParams, source: 'by-strategy' } : null;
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
/**
 * Repair every research desk against the book on disk. Any state merge, cloud pull or local
 * measurement can leave a desk labelled with a book it no longer matches; this is the one place
 * that puts it back, so the invariant does not depend on which screen happens to be open.
 * Returns how many desks it moved.
 */
/**
 * A live desk is live only because its own proof passed, so its label describes that evidence.
 * When the parameters it proved came from the book, the label must say local-proof and the book id
 * survives in researchBook for provenance. Called from every promotion path, so no window exists
 * where a just-promoted desk still advertises a book id as its proof.
 */
export function syncLiveLabel(desk) {
  if (!desk || desk.status !== 'live') return desk;
  const src = String(desk.paramsSource || '');
  if (!src || src === 'local-proof') return desk;
  // Whatever produced them, a live desk is live on its own proof, so its label is local-proof. The
  // origin (a book id, or local-search) is kept in paramsOrigin for provenance.
  desk.paramsOrigin = src;
  desk.paramsSource = 'local-proof';
  return desk;
}

export async function alignResearchDesks(desks) {
  const list = (desks || []).filter((d) => d && d.status !== 'live' && d.status !== 'retired');
  if (!list.length) return 0;
  let book;
  let strategyBoard;
  try {
    [book, strategyBoard] = await Promise.all([loadResearchBook({ force: true }), loadStrategyBoard()]);
  } catch {
    return 0;
  }
  let changed = 0;
  for (const desk of list) {
    if (deskRunsBook(desk, book, strategyBoard)) continue;
    try {
      const entry = await adoptResearchParams(desk);
      if (entry) changed += 1;
    } catch { /* a desk keeps its local parameters if the book cannot be read */ }
  }
  // A live desk is live because its own proof passed, so its label must say local-proof even when
  // the parameters it proved came from the book (the book id stays in researchBook for provenance).
  for (const desk of desks || []) {
    if (!desk || desk.status !== 'live') continue;
    const before = String(desk.paramsSource || '');
    syncLiveLabel(desk);
    if (desk.paramsSource !== before) changed += 1;
  }
  return changed;
}

export async function adoptResearchParams(desk) {
  if (!desk) return null;
  const [book, strategyBoard] = await Promise.all([loadResearchBook(), loadStrategyBoard()]);
  const win = winningParams(book, desk.strategyId, strategyBoard);
  if (!win) {
    desk.researchBook = null;
    return null;
  }
  const entry = win.entry;
  desk.researchBook = {
    id: entry.id,
    source: win.source,
    admissible: Boolean(entry.admissible),
    weakestFold: entry.weakestFold ?? null,
    medianFold: entry.medianFold ?? null,
    positiveFolds: entry.positiveFolds ?? null,
    adopted: desk.status !== 'live',
    at: Date.now(),
  };
  if (desk.status !== 'live') {
    desk.params = { ...win.params };
    desk.paramsSource = `${win.source}#${entry.id}`;
  } else if (!desk.paramsSource) {
    desk.paramsSource = 'local-proof';
  }
  return entry;
}

/** True when the desk is running exactly the parameters the winning book publishes. */
export function deskRunsBook(desk, book, strategyBoard = null) {
  if (!desk || !desk.params || !book) return false;
  const win = winningParams(book, desk.strategyId, strategyBoard);
  if (!win) return false;
  const a = win.params;
  const b = desk.params;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => String(a[k]) === String(b[k]));
}
