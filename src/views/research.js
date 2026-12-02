import { mount, clear } from '../ui.js';
import { store } from '../store.js';
import { RESEARCH_SOURCES } from '../config.js';
import { h, pct, num, money, section, tag, notice, empty, toast, timeAgo, downloadFile, openModal } from '../ui.js';
import { budgetSnapshot, scanGitHub, scanFearGreed, scanTrending, scanReddit, scanNews, scanYouTube, scanArxivQuant, scanHackerNews, refreshSentiment, saveContextToGitHub, buildContextDocument, scoreText, CURATED_GITHUB_INTEL, runNadavGitHubScout } from '../research.js';
import { testIdea, spawnDedicatedStrategyBot } from '../firm.js';
import { getCandles } from '../market.js';
import { testAllFeeds } from '../conncheck.js';
import { runYonatanYouTubeScout } from '../youtube_scout.js';
import { renderYonatanYouTubeScoutCard } from '../youtube_scout_ui.js';
import { autoProofSweep, runFullProofRound, proofLedger, sweepRuntime, proofSweepDue, proofPlan, proofDriftCheck, fullRoundDue } from '../proof_sweep.js';
import { loadResearchBook, loadResearchState, loadStrategyBoard, loadBaselineBooks, winningEntry, winningParams, bookSummary, deskRunsBook, adoptResearchParams, RESEARCH_BOOK_URL } from '../research_book.js';
import { describeParams } from '../strategies.js';
import { loadDeterministicFactoryReport, setCachedFactoryReport, evolveBotToProfitability, buildAutonomousBlueprints } from '../deterministic_research_factory.js';
import { loadBrainMemory } from '../internal_brain.js';

let connResults = null;
let factoryReportCache = null;
let factoryLoading = false;
let factoryRunningLive = false;
import { strategyName } from './shared.js';

/** Why a measured book did not clear the admission gate, in the gate's own numbers. */
function gapReason(entry, gate) {
  const g = gate || {};
  const folds = entry?.positiveFolds || '0/0';
  switch (entry?.reason) {
    case 'weak-fold': return `weakest fold ${money(entry.weakestFold)} מתחת לסף ${money(g.minWeakestFold ?? 0)}`;
    case 'unstable': return `רק ${folds} חלונות חיוביים (נדרש ${Math.round((g.positiveShare ?? 1) * 100)}%)`;
    case 'thin-fold': return `פחות מ-${g.minTradesPerFold ?? 5} עסקאות בחלון`;
    case 'folds': return 'אין מספיק חלונות walk-forward';
    case 'train': return `שער האימון לא עבר (pass ${entry.trainPass}% · breach ${entry.trainBreach}%)`;
    case 'regime-loss': return `אינו חיובי בכל משטר — weakest משטר ${money(entry.regimeWeakest)}`;
    case 'weak-regime': return `weakest משטר ${money(entry.regimeWeakest)} מתחת לסף ${money(g.minWeakestRegime ?? 0)}`;
    default: return `לא עבר את השער (${entry?.reason || 'gate'})`;
  }
}


/** One row of the proof table: evidence, verdict, and where the bot trades (or why not). */
const renderProofRow = (row, desk, fmtDay) => h('tr', {},
  h('td', { class: 'small' },
    h('div', { style: { fontWeight: 600 }, text: row.label }),
    h('div', { class: 'tiny muted', text: row.status }),
  ),
  h('td', { class: 'tiny mono', text: `${row.symbol} · ${row.tf}` }),
  h('td', { class: 'tiny ' + (row.adequate ? 'muted' : 'red') },
    h('div', { text: `${Number(row.bars || 0).toLocaleString('en-US')} נרות · ${row.years} שנים` }),
    h('div', { class: 'tiny muted', text: `${fmtDay(row.from)}→${fmtDay(row.to)}${row.provider ? ' · ' + row.provider : ''}${row.assetLimited ? ' · מקסימום לנכס' : ''}` }),
  ),
  h('td', { class: 'num mono tiny' },
    h('div', { class: row.returnPct >= 0 ? 'green' : 'red', text: row.returnPct == null ? '—' : pct(row.returnPct) }),
    h('div', { class: 'muted', text: row.cagr == null ? '' : `${row.cagr}%/שנה` }),
  ),
  h('td', { class: 'num mono tiny', text: `${row.trades} · ${row.profitFactor ?? '—'} · ${row.maxDrawdownPct ?? '—'}%` }),
  h('td', {
    class: 'num mono tiny',
    text: row.foldsRun ? `${row.positiveFolds}/${row.foldsRun} · ${row.mcProb == null ? '—' : Math.round(row.mcProb * 100) + '%'}` : '—',
  }),
  h('td', {},
    tag(row.pass ? '✓ רווחית מוכחת' : row.current ? '✗ לא עברה הוכחה' : '⏳ ממתין להוכחה', row.pass ? 'live' : row.current ? 'paused' : 'opt'),
    h('div', { class: 'tiny muted', style: { maxWidth: '300px' }, text: (row.reasons || [])[0] || '' }),
  ),
  h('td', { class: 'tiny' },
    desk.status === 'live'
      ? tag(`נייר חי · משקל ${Math.round((desk.weight || 0) * 1000) / 10}%`, 'live')
      : row.pass
        ? tag('מוכח · מחוץ לנייר החי', 'opt')
        : tag(row.current ? 'לא מוכח — חסום' : 'ממתין', 'paused'),
    desk.liveDecision?.reason && desk.status !== 'live'
      ? h('div', { class: 'tiny muted', style: { maxWidth: '320px' }, text: desk.liveDecision.reason })
      : null,
    desk.pendingProof
      ? h('div', { class: 'tiny', style: { color: '#fbbf24' }, text: `⏳ מועמד בתור הוכחה: ${desk.pendingProof.strategyId}` })
      : null,
  ),
);

// --- the winning research book, and what the bots actually run ---------------
// Every number here comes from data/research at render time: the same file the optimizer
// daemon writes and the firm reads when it seeds a desk's parameters.
let bookSnapshot = null;   // { book, rs, strategyBoard, baselines, at }
let bookError = null;
let aligning = false;      // guards the one-shot desk alignment loop

/**
 * The daemon writes state.json every few experiments; it is under a kilobyte, so read it the moment a
 * ping says it changed and repaint just the counters. Routing this through the throttled full book
 * read left the five numbers one write (about 1.5s) behind disk.
 */
let statePolling = false;
function pollResearchState(ui) {
  if (statePolling || !bookSnapshot) return;
  statePolling = true;
  Promise.resolve()
    .then(() => loadResearchState())
    .then((rs) => {
      const prev = bookSnapshot.rs || {};
      const moved = COUNTED_STATE_FIELDS.some((k) => rs[k] !== prev[k]);
      if (!moved) return;
      bookSnapshot = { ...bookSnapshot, rs, at: Date.now() };
      bookSnapshotKey = '';      // let the next full read repaint once with the merged snapshot
      repaintBookCard(ui);
    })
    .catch(() => {})
    .then(() => { statePolling = false; });
}

const COUNTED_STATE_FIELDS = ['experiments', 'regimePassCount', 'bearPassCount', 'sidePassCount', 'admissibleCount'];

let bookFetching = false;
let bookFetchStartedAt = 0;
let bookSnapshotKey = '';

/**
 * Read every file the card prints in ONE batch and store it as a single snapshot, so the screen can
 * never mix a fresh book with an old state counter. A forced read keeps the previous snapshot on
 * screen until the new one lands (no flicker), and concurrent calls collapse into the running one.
 */
function ensureBook(ui, { force = false } = {}) {
  // A fetch that never settles must not freeze the card on an old snapshot: after 8s, take over.
  if (bookFetching && Date.now() - bookFetchStartedAt < 8000) return;
  if (!force && (bookSnapshot || bookError)) return;
  bookFetching = true;
  bookFetchStartedAt = Date.now();
  Promise.all([loadResearchBook({ force: true }), loadResearchState(), loadStrategyBoard(), loadBaselineBooks()])
    .then(async ([book, rs, strategyBoard, baselines]) => {
      // The card claims these bots run the book, so it makes that true for the research desks
      // first. The daemon rewrites the boards every few seconds; without this the screen would
      // report a gap that is only the last write landing after the last adoption.
      let changed = 0;
      for (const desk of store.state.desks || []) {
        if (desk.status === 'live' || desk.status === 'retired') continue;
        if (deskRunsBook(desk, book, strategyBoard)) continue;
        const before = JSON.stringify(desk.params || null);
        try {
          if (await adoptResearchParams(desk) && JSON.stringify(desk.params || null) !== before) changed += 1;
        } catch { /* keep local parameters */ }
      }
      // Persisting is a synchronous write of the whole state (about 5MB), so only do it when a
      // desk's parameters actually moved rather than on every book rewrite.
      if (changed) store.save();
      // Repaint only when the numbers actually moved. The daemon writes state.json every few
      // experiments, so a 1s read with an unconditional repaint would rebuild this heavy screen
      // dozens of times for no visible change and leave the main thread too busy to keep up.
      // Only values the card actually prints: the daemon rewrites updatedAt every couple of seconds
      // and a repaint keyed on it rebuilt this whole screen on every write.
      const win = winningEntry(book);
      const key = [
        win?.id || '', win?.weakestFold, win?.medianFold, win?.positiveFolds, win?.legs,
        (win?.cfg?.strategies || []).join(','), win?.cfg?.volTargetPct,
        JSON.stringify(win?.cfg?.params?.gann_time_cycle || {}),
        rs.experiments, rs.regimePassCount, rs.bearPassCount, rs.sidePassCount, rs.admissibleCount,
        Array.isArray(baselines) ? baselines.length : '', changed,
      ].join('|');
      const moved = key !== bookSnapshotKey;
      bookSnapshotKey = key;
      bookSnapshot = { book, rs, strategyBoard, baselines, at: Date.now() };
      bookError = null;
      if (moved) repaintBookCard(ui);
    })
    .catch((err) => { bookError = err; ui.rerender(); })
    .then(() => {
      bookFetching = false;
      if (pendingBookRefresh) {
        pendingBookRefresh = false;
        bookLastRunAt = Date.now();
        ensureBook(ui, { force: true });
      }
    });
}

const bookCell = (label, value, sub) => h('div', { class: 'metric' },
  h('span', { text: label }),
  h('b', { class: 'mono', text: value }),
  sub ? h('div', { class: 'tiny muted', text: sub }) : null,
);

/** Live health of the card's refresh path, used by the soak test. */
export function researchCardHealth() {
  return {
    vis: document.visibilityState,
    stream: bookStream ? bookStream.readyState : null,
    fetching: bookFetching,
    fetchAge: bookFetching ? Date.now() - bookFetchStartedAt : 0,
    lastRunAgo: bookLastRunAt ? Date.now() - bookLastRunAt : null,
    pending: pendingBookRefresh,
    snapshotAge: bookSnapshot ? Date.now() - bookSnapshot.at : null,
    error: bookError ? String(bookError.message || bookError) : null,
    host: Boolean(bookCardHost && bookCardHost.isConnected),
  };
}

/** Repaint only the winning-book card when its numbers moved. */
function repaintBookCard(ui) {
  // Look the host up by id: a full page render replaces the element, and a cached reference then
  // pointed at a detached node, which silently sent every refresh back through the heavy path.
  const host = document.getElementById('winning-book-card') || (bookCardHost?.isConnected ? bookCardHost : null);
  if (host) {
    bookCardHost = host;
    clear(host);
    mount(host, renderWinningBookCard(ui));
    return;
  }
  ui.rerender();
}

function renderWinningBookCard(ui) {
  // Numbers must describe the file as it is now: if the snapshot is older than a second, read the
  // disk again before the next paint instead of showing a stale counter beside a fresh book.
  const age = bookSnapshot ? Date.now() - bookSnapshot.at : Infinity;
  ensureBook(ui, { force: age > 1200 });
  const head = h('div', { class: 'card-head' },
    h('div', {},
      h('h2', { text: '🏁 ספר המחקר הזוכה · הפרמטרים שהבוטים מריצים' }),
      h('div', { class: 'card-sub', text: 'מקור אמת אחד: data/research/leaderboard.json — נכתב על ידי דימון האופטימיזציה ונקרא בזמן ריצה. בוט שנמצא במחקר מקבל את הפרמטרים הזוכים של האסטרטגיה שלו (paramsSource = leaderboard#id); בוט חי שומר את הפרמטרים שהוכחו אצלו.' }),
    ),
    h('div', { class: 'row wrap', style: { gap: '6px' } },
      h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: async () => {
          const list = (store.state.desks || []).filter((d) => d.status !== 'retired');
          let n = 0;
          for (const d of list) {
            try {
              if (await adoptResearchParams(d)) n += 1;
            } catch { /* a desk keeps its local parameters if the book cannot be read */ }
          }
          store.save();
          toast(`הפרמטרים הזוכים מהספר הוחלו על ${n} בוטים`, 'ok');
          ui.rerender();
        },
      }, '⤓ החל את הספר על הבוטים'),
      h('button', {
        class: 'btn btn-sm',
        onclick: () => { ensureBook(ui, { force: true }); ui.rerender(); },
      }, '⟳ רענן מהקובץ'),
    ),
  );

  if (bookError) {
    return h('div', { class: 'card', style: { marginTop: '14px' } }, head,
      h('div', { class: 'small red', text: `טעינת הספר נכשלה: ${bookError.message}` }));
  }
  if (!bookSnapshot) {
    return h('div', { class: 'card', style: { marginTop: '14px' } }, head,
      h('div', { class: 'small muted', text: `טוען ${RESEARCH_BOOK_URL}…` }));
  }

  const { book, rs, strategyBoard, baselines } = bookSnapshot;
  // Desks arrive after the first render (the store hydrates async), so the alignment in ensureBook
  // can run before there is any desk to align. Re-check here, once per stale batch, and re-render.
  if (!aligning) {
    const stale = (store.state.desks || []).filter((d) => d.status !== 'live' && d.status !== 'retired'
      && !deskRunsBook(d, book, strategyBoard));
    if (stale.length) {
      aligning = true;
      (async () => {
        for (const desk of stale) {
          try { await adoptResearchParams(desk); } catch { /* keep local parameters */ }
        }
        store.save();
        aligning = false;
        ui.rerender();
      })();
    }
  }
  const entry = winningEntry(book);
  const sum = bookSummary(entry);
  if (!sum) {
    return h('div', { class: 'card', style: { marginTop: '14px' } }, head,
      h('div', { class: 'small', text: 'הספר ריק — הדימון עדיין לא כתב זוכה.' }));
  }
  const params = entry.cfg?.params || {};
  const desks = store.state.desks || [];
  const strategyBoardGate = strategyBoard?.gate || null;
  const used = [...new Set(desks.map((d) => d.strategyId))];
  const booksByStrategy = new Map(used.map((id) => [id, winningParams(book, id, strategyBoard)]));
  // "Runs the book" counts only a book that passed the admission gate: a desk wired to a record
  // that failed the gate is running real numbers, but not a proven book, and is reported apart.
  const proven = (id) => Boolean(booksByStrategy.get(id)?.entry?.admissible);
  const matches = (d) => deskRunsBook(d, book, strategyBoard);
  const runsBook = desks.filter((d) => matches(d) && proven(d.strategyId)).length;
  const nonLive = desks.filter((d) => d.status !== 'live' && d.status !== 'retired');
  const nonLiveRunning = nonLive.filter((d) => matches(d) && proven(d.strategyId)).length;
  const unprovenRuns = desks.filter((d) => matches(d) && !proven(d.strategyId)).length;
  // A strategy with no board at all, or with a board that fails the gate, is a real gap in the
  // research pipeline: it is listed with its measured numbers and the failing reason.
  const noRecord = used.filter((id) => !booksByStrategy.get(id));
  const unproven = used.filter((id) => booksByStrategy.get(id) && !proven(id));
  const fmt$ = (v) => (v == null ? '—' : money(v));

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(0, 229, 255, 0.4)' } },
    head,
    h('div', { class: 'grid cols-4' },
      bookCell('weakest fold (החלון החלש)', fmt$(sum.weakestFold), `מתוך ${sum.folds.length} חלונות walk-forward`),
      bookCell('median fold', fmt$(sum.medianFold), `${sum.positiveFolds} חלונות חיוביים`),
      bookCell('ספר זוכה', `#${sum.id}`, `${sum.strategies.length} אסטרטגיות · ${sum.legCount} רגליים · vol ${sum.volTargetPct}%`),
      bookCell('בוטים שמריצים את הספר', `${runsBook}/${desks.length}`, `לא־Live: ${nonLiveRunning}/${nonLive.length} · ספרים מוכחים בלבד · לא־מוכח: ${unprovenRuns} בוטים`),
    ),
    h('div', { class: 'tiny muted', style: { marginTop: '8px' },
      text: `state.json · ניסויים ${num(rs.experiments)} · regime pass ${num(rs.regimePassCount)} · bear pass ${num(rs.bearPassCount)} · side pass ${num(rs.sidePassCount)} · admissible ${num(rs.admissibleCount)}` }),
    h('div', { class: 'table-wrap', style: { marginTop: '10px' } }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', { text: 'אסטרטגיה בספר הזוכה' }), h('th', { text: 'פרמטרים (מהקובץ)' }))),
      h('tbody', {}, Object.entries(params).map(([id, p]) => h('tr', {},
        h('td', { class: 'small', text: strategyName(id) }),
        h('td', { class: 'tiny mono', text: describeParams(id, p) }),
      ))),
    )),
    h('div', { class: 'grid cols-2', style: { marginTop: '12px' } },
      h('div', {},
        h('div', { class: 'tiny muted', text: 'ביצועים לפי משטר (payout לכל חלון)' }),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {}, h('th', { text: 'משטר' }), h('th', { class: 'num', text: 'pass %' }), h('th', { class: 'num', text: 'עסקאות' }), h('th', { class: 'num', text: 'payout' }))),
          h('tbody', {}, sum.regimes.map((r) => h('tr', {},
            h('td', { class: 'small', text: r.label }),
            h('td', { class: 'num mono', text: `${r.pass}%` }),
            h('td', { class: 'num mono', text: num(r.trades) }),
            h('td', { class: r.payout >= 0 ? 'num mono green' : 'num mono red', text: fmt$(r.payout) }),
          ))),
        )),
      ),
      h('div', {},
        h('div', { class: 'tiny muted', text: 'מול לוחות קודמים (אותם קבצים, לפני השיפור)' }),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {}, h('th', { text: 'לוח' }), h('th', { class: 'num', text: 'weakest' }), h('th', { class: 'num', text: 'median' }), h('th', { class: 'num', text: 'Δ weakest' }))),
          h('tbody', {}, baselines.map((b) => {
            const e = b.entry;
            const d = e?.weakestFold != null && sum.weakestFold != null ? sum.weakestFold - e.weakestFold : null;
            return h('tr', {},
              h('td', { class: 'small', text: b.label }),
              h('td', { class: 'num mono', text: fmt$(e?.weakestFold ?? null) }),
              h('td', { class: 'num mono', text: fmt$(e?.medianFold ?? null) }),
              h('td', { class: d == null ? 'num mono' : d >= 0 ? 'num mono green' : 'num mono red', text: d == null ? '—' : `${d >= 0 ? '+' : ''}${money(d)}` }),
            );
          })),
        )),
      ),
    ),
    desks.length
      ? h('div', { class: 'table-wrap', style: { marginTop: '12px' } }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'בוט' }), h('th', { text: 'נכס · טווח' }), h('th', { text: 'אסטרטגיה' }), h('th', { text: 'פרמטרים פעילים' }), h('th', { text: 'מקור' }), h('th', { text: 'רץ עם הספר?' }))),
        h('tbody', {}, desks.map((d) => h('tr', {},
          h('td', { class: 'small', text: d.label || d.id }),
          h('td', { class: 'tiny mono', text: `${d.symbol || '—'} · ${d.tf || '—'}` }),
          h('td', { class: 'small', text: strategyName(d.strategyId) }),
          h('td', { class: 'tiny mono', text: describeParams(d.strategyId, d.params) }),
          h('td', { class: 'tiny mono', text: d.paramsSource || 'ברירת מחדל / חיפוש מקומי' }),
          h('td', {}, matches(d)
        ? (proven(d.strategyId) ? tag('✓ הספר', 'live') : tag('ספר לא־מוכח', 'opt'))
        : tag('מקומי', 'opt')),
        ))),
      ))
      : null,
    h('div', { class: 'small', style: { marginTop: '10px' } },
      noRecord.length
        ? h('div', { class: 'red',
          text: `פער פתוח · אין רשומת ספר לאסטרטגיה: ${noRecord.map((id) => strategyName(id)).join(', ')} — בוטים: ${desks.filter((d) => noRecord.includes(d.strategyId)).slice(0, 5).map((d) => d.label || d.id).join(' · ')}` })
        : null,
      unproven.map((id) => {
        const e = booksByStrategy.get(id).entry;
        const holders = desks.filter((d) => d.strategyId === id);
        return h('div', { class: 'red',
          text: `פער פתוח · ${strategyName(id)} — ספר #${e.id} weakest ${fmt$(e.weakestFold)} · median ${fmt$(e.medianFold)} · ${e.positiveFolds} חלונות · משטרים ${e.regimePositive || '—'} חיוביים · ${gapReason(e, strategyBoardGate)} · ${holders.length} בוטים (${holders.map((d) => d.status).join('/')})` });
      }),
      !noRecord.length && !unproven.length
        ? h('div', { class: 'green', text: `לכל ${used.length} האסטרטגיות שהבוטים מריצים יש ספר שעבר את שער האדמיסיביליות.` })
        : null,
      h('div', { class: 'tiny muted',
        text: `בוטים live שומרים את הפרמטרים המוכחים שלהם (${desks.filter((d) => d.status === 'live').length}) · בוטים במחקר/dry-run על ספר מוכח (${nonLiveRunning}/${nonLive.length})` }),
    ),
    notice('הבוטים קוראים את הספר בכל מחזור (firm.js → adoptResearchParams), ולכן שינוי זוכה אצל הדימון מחייב מדידה חדשה של הבוטים שהוא נוגע בהם — אין מספרים שמשויכים לפרמטרים אחרים.', 'blue'),
  );
}

// The daemon rewrites data/research every few seconds, so a snapshot taken when the card mounted
// goes stale within a minute. While this view is open, re-read the file on a timer and re-render,
// so every number on the screen is the number on disk right now.
/** Push channel: the server pings when a data/research file is replaced (see server.mjs). */
let bookStream = null;
let bookLastRunAt = 0;
let pendingBookRefresh = false;
let bookCardHost = null;
function openBookStream(ui) {
  if (bookStream) return;
  try {
    bookStream = new EventSource('/api/research/stream');
    // The daemon writes several files a second; coalesce the pings so one read covers the burst.
    // No timer is used for that: a timer is exactly what the browser clamps in a hidden tab. A ping
    // that arrives during a read sets pendingBookRefresh, and the read's completion flushes it.
    bookStream.onmessage = (ev) => {
      if (!String(location.hash || '').startsWith('#/research')) return;
      let file = '';
      try { file = JSON.parse(ev.data || '{}').file || ''; } catch { /* heartbeat */ }
      // state.json is tiny and drives five of the card's numbers: read it now, cheaply.
      if (file === 'state.json' || !file) { pollResearchState(ui); return; }
      // The boards are rewritten every couple of seconds even when the winner is unchanged, so the
      // full batch read is throttled; a ping during a read is flushed when that read finishes.
      if (file !== 'leaderboard.json' && file !== 'by-strategy.json') return;
      if (Date.now() - bookLastRunAt < 4_000) { pendingBookRefresh = true; return; }
      bookLastRunAt = Date.now();
      pendingBookRefresh = false;
      ensureBook(ui, { force: true });
    };
    bookStream.onerror = () => { /* the browser reconnects on its own (retry: 3000) */ };
  } catch {
    bookStream = null;
  }
}

let bookRefreshTimer = null;
let bookWakeHooked = false;
function keepBookFresh(ui) {
  // A hidden tab has its timers clamped (Chrome runs them about once a minute), so returning to
  // this screen would otherwise show numbers the daemon passed a while ago. Coming back to the tab
  // is exactly when the card must be right, so re-read the files on that event.
  if (!bookWakeHooked) {
    bookWakeHooked = true;
    const wake = () => {
      if (!String(location.hash || '').startsWith('#/research')) return;
      if (document.visibilityState === 'hidden') return;
      bookSnapshot = null;            // force a full batch even though a snapshot exists
      ensureBook(ui, { force: true });
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
  }
  if (bookRefreshTimer) return;
  openBookStream(ui);
  bookRefreshTimer = setInterval(() => {
    if (!String(location.hash || '').startsWith('#/research')) {
      clearInterval(bookRefreshTimer);
      bookRefreshTimer = null;
      return;
    }
    // Cheap fallback only: while the push channel is open the server tells us the moment the file
    // changed, and a timer here would just be throttled anyway. If the stream is down, poll.
    if (bookStream && bookStream.readyState === 1) return;
    pollResearchState(ui);
  }, 1_000);
}

export function renderResearch(root, ui) {
  keepBookFresh(ui);
  const state = store.state;
  const budgets = budgetSnapshot();
  const targetDesk = state.desks.find((d) => d.id === ui.selectedDesk) || state.desks[0];

  const act = async (fn, okMessage) => {
    try {
      const res = await fn();
      toast(okMessage, 'ok');
      ui.rerender();
      return res;
    } catch (err) {
      toast(err.message || 'הפעולה נכשלה', 'bad');
    }
  };

  const queryInput = h('input', { type: 'text', value: 'freqtrade strategy', placeholder: 'חיפוש GitHub, למשל: "backtesting crypto strategies"' });

  mount(root, 
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Research radar · YouTube Gann & Creators · RSS · Reddit · arXiv · Hacker News' }),
        h('h1', { text: 'מחקר וסריקה' }),
        h('p', { text: 'הסוכנים שואבים אוטומטית מיוטיוב (יונתן: גאן, Doug & Silvia, TradingLab ובוטים ייעודיים), News RSS, Reddit, ערוצי YouTube פיננסיים, arXiv q-fin, Hacker News ו-GitHub.' }),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => act(() => runYonatanYouTubeScout({ force: true }), 'יונתן סרק סרטוני יוטיוב (גאן + Doug & Silvia) והכין בלופרינטים לבוטים!') }, '▶ סריקת יונתן (יוטיוב גאן + אסטרטגיות)'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => runNadavGitHubScout(), 'נדב סרק ריפואים ב-GitHub לגאן וייעול המערכת') }, '⌘ סריקת נדב (GitHub)'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => refreshSentiment(), 'כל 7 מקורות המחקר והחדשות נסרקו!') }, '⟳ סרוק את כל המקורות'),
      ),
    ),
  );

  // --- Zero-Hallucination Deterministic Research & Autonomous Bot Evolution Factory ---
  if (!factoryReportCache && !factoryLoading) {
    factoryLoading = true;
    loadDeterministicFactoryReport()
      .then((rep) => {
        if (rep) factoryReportCache = rep;
        factoryLoading = false;
        ui.rerender();
      })
      .catch(() => { factoryLoading = false; });
  }

  const runLiveBrowserFactoryCycle = async () => {
    if (factoryRunningLive) return;
    factoryRunningLive = true;
    ui.rerender();
    try {
      toast('מתחיל סבב איסוף + אבולוציה מונחית-מוח + הוכחה מתמטית טהורה (ללא AI)…', '');
      const brainMem = await loadBrainMemory().catch(() => null);
      const bps = buildAutonomousBlueprints({
        collectedIdeas: state.ideas || [],
        existingAudits: [],
        availableMarkets: ['BTCUSDT_1d', 'ETHUSDT_1d', 'SOLUSDT_1d', 'NVDA_1d', 'SPY_1d', 'AAPL_1d', 'QQQ_1d', 'MSFT_1d'],
        maxBlueprints: 4,
        brainMemory: brainMem,
      });
      const newGrad = [];
      const newRej = [];
      let evals = 0;
      for (const bp of bps) {
        const candles = await getCandles(bp.symbol, bp.tf, { limit: 2500, force: false }).catch(() => null);
        if (!candles?.length || candles.__synthetic || candles.length < 300) continue;
        const ev = evolveBotToProfitability({ blueprint: bp, candles, holdoutFrac: 0.25, brainMemory: brainMem });
        evals += ev.evaluationsRun || 0;
        if (ev.graduated) {
          newGrad.push({
            ...ev,
            readinessScore: ev.strictAudit?.readinessScore ?? 0,
            oosMetrics: ev.strictAudit?.regular?.oos || null,
            stress2x: ev.strictAudit?.regular?.stress2x || null,
            antiHallucination: ev.strictAudit?.antiHallucination || null,
            regularBroker: ev.strictAudit?.regularBroker || null,
          });
        } else {
          newRej.push({ ...ev, readinessScore: ev.strictAudit?.readinessScore ?? 0 });
        }
      }
      if (factoryReportCache) {
        const mergedGrad = [...newGrad, ...(factoryReportCache.graduatedBots || []).filter((g) => !newGrad.some((n) => n.botId === g.botId))];
        const mergedRej = [...newRej, ...(factoryReportCache.rejectedGraveyard || []).filter((r) => !newRej.some((n) => n.botId === r.botId))];
        factoryReportCache = {
          ...factoryReportCache,
          generatedAt: new Date().toISOString(),
          summary: {
            ...(factoryReportCache.summary || {}),
            blueprintsEvolved: (factoryReportCache.summary?.blueprintsEvolved || 0) + bps.length,
            evaluationsRun: (factoryReportCache.summary?.evaluationsRun || 0) + evals,
            graduatedTotal: mergedGrad.length,
            rejectedCount: mergedRej.length,
          },
          graduatedBots: mergedGrad,
          rejectedGraveyard: mergedRej.slice(0, 25),
        };
        setCachedFactoryReport(factoryReportCache);
      }
      toast(`סבב אבולוציה הושלם (ללא AI): ${newGrad.length} בוטים עברו את כל שערי המציאות · ${newRej.length} נפסלו`, newGrad.length ? 'ok' : '');
    } catch (err) {
      toast('שגיאה במפעל הדטרמיניסטי: ' + err.message, 'bad');
    } finally {
      factoryRunningLive = false;
      ui.rerender();
    }
  };

  const fac = factoryReportCache;
  const facSum = fac?.summary || null;
  const facGrad = fac?.graduatedBots || [];
  const facRej = fac?.rejectedGraveyard || [];

  mount(root, h('div', {
    class: 'card',
    style: {
      marginTop: '14px',
      borderColor: 'rgba(56, 189, 248, 0.55)',
      background: 'linear-gradient(180deg, rgba(10, 22, 38, 0.96), rgba(8, 12, 24, 0.98))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🏭 מפעל מחקר והפקת בוטים אוטונומי (מתמטי טהור · ללא הזיות AI)' }),
        h('div', { class: 'card-sub', text: 'אוסף רעיונות מ-GitHub / arXiv / יוטיוב, מריץ אבולוציה ב-3 דורות על 75% אימון בלבד, ובוחן פעם אחת על 25% Holdout נעול + יציבות פרמטרים ±15% + עומס ×2 עלויות אמת.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
        tag('🛡️ ZERO AI HALLUCINATION', 'live'),
        h('button', {
          class: 'btn btn-primary btn-sm',
          disabled: factoryRunningLive,
          onclick: runLiveBrowserFactoryCycle,
        }, factoryRunningLive ? '⏳ מריץ אבולוציה והוכחה…' : '⚡ הרץ סבב אבולוציה והוכחה (ללא AI)'),
        h('button', { class: 'btn btn-sm btn-ghost', onclick: () => ui.go('bots') }, '🚦 חבר בוטים מוכחים ←'),
      ),
    ),

    fac?.zeroAiHallucinationGuardrails?.length ? h('div', { class: 'row wrap', style: { gap: '5px', marginBottom: '10px' } },
      ...fac.zeroAiHallucinationGuardrails.map((g) => tag(`✓ ${g}`, 'opt')),
    ) : null,

    facSum ? h('div', { class: 'grid cols-5', style: { gap: '8px', marginBottom: '12px' } },
      h('div', { class: 'metric' }, h('span', { text: 'בלופרינטים שעברו אבולוציה' }), h('b', { class: 'mono', text: `${facSum.blueprintsEvolved}` })),
      h('div', { class: 'metric' }, h('span', { text: 'בקטסטים ריאליסטיים שרצו' }), h('b', { class: 'mono', text: num(facSum.evaluationsRun) })),
      h('div', { class: 'metric' }, h('span', { text: '🏆 הושבחו ועברו את כל השערים' }), h('b', { class: 'mono green', text: `${facSum.graduatedEvolved}` })),
      h('div', { class: 'metric' }, h('span', { text: '✅ בסיס נקי שעבר הוכחה' }), h('b', { class: 'mono green', text: `${facSum.graduatedBaseline}` })),
      h('div', { class: 'metric' }, h('span', { text: '⛔ נפסלו (Holdout / Overfit)' }), h('b', { class: 'mono red', text: `${facSum.rejectedCount}` })),
    ) : h('div', { class: 'small muted', text: 'טוען דוח מפעל המחקר הדטרמיניסטי…' }),

    facGrad.length ? h('div', { class: 'table-wrap', style: { marginBottom: '10px' } },
      h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '5px' }, text: `🏆 בוטים שהופקו והוכחו מתמטית (${facGrad.length}) — מוכנים לקידום ולחיבור` }),
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'בוט / מקור' }),
          h('th', { text: 'שוק' }),
          h('th', { text: 'שיפור שנמצא (75% Train)' }),
          h('th', { class: 'num', text: 'ציון לפני→אחרי' }),
          h('th', { class: 'num', text: '🔒 Holdout 25%' }),
          h('th', { class: 'num', text: '📐 יציבות ±15%' }),
          h('th', { class: 'num', text: '💪 2x PF' }),
          h('th', { text: 'חתימה / פעולה' }),
        )),
        h('tbody', {}, facGrad.map((g) => {
          const ev = g.evolutionSummary || {};
          const existsAsDesk = (state.desks || []).some((d) => d.id === g.botId);
          return h('tr', {},
            h('td', { class: 'small' },
              h('div', { style: { fontWeight: 600 }, text: `${g.status === 'GRADUATED_EVOLVED' ? '🏆' : '✅'} ${g.strategyLabel || g.strategyId}` }),
              h('div', { class: 'tiny muted', text: g.source || 'Factory' }),
            ),
            h('td', { class: 'mono tiny', dir: 'ltr', text: `${g.symbol} ${g.tf}` }),
            h('td', { class: 'tiny muted', style: { maxWidth: '210px' }, text: ev.mutationApplied || 'בסיס נקי' }),
            h('td', { class: 'num mono tiny', dir: 'ltr', style: { fontWeight: 700, color: '#34d399' }, text: `${ev.baselineReadiness}→${ev.finalReadiness}` }),
            h('td', { class: 'num mono tiny green', dir: 'ltr', text: pct(ev.finalHoldoutPct) }),
            h('td', { class: 'num mono tiny', dir: 'ltr', style: { color: (ev.stabilityPct || 0) >= 80 ? '#34d399' : '#fbbf24' }, text: `${ev.stabilityPct}%` }),
            h('td', { class: 'num mono tiny', dir: 'ltr', text: String(ev.finalStress2xPf ?? '—') }),
            h('td', {},
              h('div', { class: 'row wrap', style: { gap: '4px', alignItems: 'center' } },
                h('span', { class: 'tiny mono muted', dir: 'ltr', text: ev.evidenceHash || '' }),
                h('button', {
                  class: `btn btn-sm ${existsAsDesk ? 'btn-ghost' : 'btn-primary'}`,
                  disabled: existsAsDesk,
                  onclick: async () => {
                    await spawnDedicatedStrategyBot({
                      deskId: g.botId,
                      label: g.name,
                      symbol: g.symbol,
                      tf: g.tf,
                      strategyId: g.strategyId,
                      params: g.winningParams,
                      source: 'deterministic_factory',
                    }, { runNow: false });
                    toast(`הבוט ${g.name} נוסף לשולחנות המערכת!`, 'ok');
                    ui.rerender();
                  },
                }, existsAsDesk ? '✓ במערכת' : '➕ הוסף כבוט'),
              ),
            ),
          );
        })),
      ),
    ) : null,

    facRej.length ? h('details', { style: { marginTop: '6px' } },
      h('summary', { class: 'tiny muted', style: { cursor: 'pointer' }, text: `🪦 בית קברות לבוטים שנפסלו ע״י שער המציאות (${facRej.length}) — מונע הזיות ו-Overfitting` }),
      h('div', { class: 'stack', style: { gap: '4px', marginTop: '6px' } },
        ...facRej.slice(0, 12).map((r) => {
          const ev = r.evolutionSummary || {};
          return h('div', {
            class: 'tiny',
            style: { padding: '6px 8px', borderRadius: '6px', background: 'rgba(239,68,68,0.08)', borderRight: '3px solid #f87171' },
          },
            h('strong', { text: `⛔ ${r.symbol} ${r.tf} · ${r.strategyLabel || r.strategyId} (${r.source})` }),
            h('span', { class: 'muted', text: ` — Holdout25%: ${pct(ev.finalHoldoutPct)} · יציבות ±15%: ${ev.stabilityPct}% · סיבה: ${(r.rejectionReasons || []).join(' · ')}` }),
          );
        }),
      ),
    ) : null,
  ));

  // --- Autonomous profit-proof lab: every bot, proven without a click --------
  const ledger = proofLedger(state);
  const pendingPlan = proofPlan(state);
  const drift = proofDriftCheck(state);
  const roundNote = state.proofSweep?.progress?.note || '';
  const fmtDay = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : '—');

  mount(root, h('div', {
    class: 'card',
    style: { marginTop: '14px', borderColor: 'rgba(16, 185, 129, 0.45)', background: 'linear-gradient(180deg, rgba(8, 26, 22, 0.94), rgba(9, 14, 24, 0.97))' },
  },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🎯 מעבדת הוכחת רווחיות אוטומטית · כל הבוטים' }),
        h('div', {
          class: 'card-sub',
          text: 'כל בוט נבדק לבד על ההיסטוריה האמיתית והעמוקה ביותר של הנכס והטווח שלו: walk-forward על כל החלונות + Monte Carlo על כל העסקאות, באותה מדידה שמזינה את שער הקידום. בוט שלא הוכח לא נשאר במסחר, ובוט שהוכח עולה לנייר החי — בלי שתלחץ על כלום.',
        }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
        tag(
          sweepRuntime.running ? 'רץ עכשיו' : pendingPlan.pending.length || pendingPlan.openable.length ? `ממתין · ${pendingPlan.pending.length} בוטים` : 'הכל מוכח ומעודכן',
          sweepRuntime.running ? 'warn' : pendingPlan.pending.length ? 'opt' : 'live',
        ),
        tag(drift.ok ? `drift: none · ${drift.checked} בוטים` : `drift: ${drift.issues.length}`, drift.ok ? 'live' : 'paused'),
        h('label', { class: 'check', style: { fontSize: '12px' } },
          h('input', {
            type: 'checkbox',
            checked: state.settings.autoProof !== false,
            onchange: (e) => { state.settings.autoProof = e.target.checked; store.save(); ui.rerender(); },
          }),
          ' בדיקות אוטומטיות',
        ),
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: sweepRuntime.running,
          onclick: () => act(() => runFullProofRound({ budgetMs: 10 * 60_000, force: true }), 'סבב הוכחה הושלם'),
        }, sweepRuntime.running ? '⏳ בודק…' : '▶ הרץ סבב עכשיו'),
      ),
    ),
    h('div', { class: 'grid cols-4' },
      h('div', { class: 'metric' },
        h('span', { text: 'בוטים שהוכיחו רווחיות' }),
        h('b', { class: ledger.proven ? 'green mono' : 'mono', text: `${ledger.proven}/${ledger.total}` }),
        h('div', { class: 'tiny muted', text: `${ledger.unmeasured} ממתינים · ${ledger.vetoed} נפסלו` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'הון מאחורי קצה מוכח' }),
        h('b', { class: 'mono', text: money(ledger.provenCapital) }),
        h('div', { class: 'tiny muted', text: `מתוך ${money(ledger.capital)} · ${Math.round(ledger.provenWeight * 100)}% מהתיק` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'CAGR משוקלל מוערך (מוכחים)' }),
        h('b', { class: ledger.portfolioCagr > 0 ? 'green mono' : 'mono', text: ledger.portfolioCagr == null ? '—' : `${ledger.portfolioCagr}%/שנה` }),
        h('div', { class: 'tiny muted', text: `ממוצע ${ledger.provenYears} שנות נתונים לבוט` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'עסקאות מאחורי ההוכחה' }),
        h('b', { class: 'mono', text: num(ledger.provenTrades) }),
        h('div', { class: 'tiny muted', text: 'אחרי עמלות, פריסה והחלקה' }),
      ),
    ),
    sweepRuntime.running
      ? h('div', { class: 'small', style: { marginTop: '10px', color: '#fbbf24' }, text: `⏳ ${sweepRuntime.index}/${sweepRuntime.total || '…'} · ${sweepRuntime.current} · ${sweepRuntime.note}` })
      : roundNote
        ? h('div', { class: 'tiny muted', style: { marginTop: '10px' }, text: `סבב אחרון: ${roundNote}${state.proofSweep?.roundAt ? ' · ' + new Date(state.proofSweep.roundAt).toLocaleString('he-IL') : ''}` })
        : null,
    ledger.rows.length
      ? h('div', { class: 'table-wrap', style: { marginTop: '10px' } }, h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'בוט' }),
          h('th', { text: 'נכס · טווח' }),
          h('th', { text: 'היסטוריית אמת' }),
          h('th', { class: 'num', text: 'תשואה · CAGR' }),
          h('th', { class: 'num', text: 'עסקאות · PF · DD' }),
          h('th', { class: 'num', text: 'חלונות · MC' }),
          h('th', { text: 'פסק דין' }),
          h('th', { text: 'נייר חי · סיבת אי־קידום' }),
        )),
        h('tbody', {}, [...ledger.rows]
          .sort((a, b) => Number(b.pass) - Number(a.pass) || b.trades - a.trades)
          .map((row) => renderProofRow(row, state.desks.find((d) => d.id === row.id) || {}, fmtDay)),
        )),
      )
      : empty('אין עדיין בוטים בספר — פתח בוט מהמחקר וההוכחה תרוץ לבד.'),
    notice(
      'הבדיקות רצות מעצמן בפתיחת העמוד, בכל מחזור אוטופיילוט ובשרת הבסיס. כל שינוי פרמטרים/נכס/טווח של בוט מבטל את המדדים הישנים שלו עד שיימדד מחדש, כך שלא מוצגים מספרים שאינם שייכים לבוט הנוכחי.',
      'blue',
    ),
  ));

  // Runs by itself: no bot needs to be opened by hand for the proof to happen.
  autoProofSweep(ui);

  // The winning book from data/research, next to the bots that run it. It gets its own host so a
  // fresh read can repaint just this card instead of rebuilding the whole research screen (which
  // is large enough that doing it every few seconds kept the main thread busy).
  const bookHost = h('div', { id: 'winning-book-card' });
  bookCardHost = bookHost;
  mount(bookHost, renderWinningBookCard(ui));
  mount(root, bookHost);

  // Yonatan YouTube Gann & Strategy Creator Scout + Dedicated Bots Proof-of-Profitability Lab
  mount(root, renderYonatanYouTubeScoutCard(ui, { compact: false }));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'מכסת שאילתות חינמיות ומקורות פעילים' }), h('div', { class: 'card-sub', text: 'הסוכנים שואבים אוטומטית בכל מחזור ומכבדים את מגבלות הקצב של כל מקור' })),
    ),
    h('div', { class: 'grid cols-4' },
      budgets.map((b) => h('div', { class: 'metric' },
        h('span', { text: b.label }),
        h('b', { class: b.used >= b.total ? 'red' : 'green', text: `${b.used}/${b.total}` }),
        h('div', { class: 'tiny muted', text: b.used >= b.total ? `יתאפס ${timeAgo(b.resetAt + 3600000)}` : `נשארו ${b.total - b.used} · קריאות: ${b.calls || 0}` }),
      )),
    ),
    notice('כל המקורות (YouTube Gann & Creators, News RSS, Reddit דרך פרוקסי שרת, YouTube Atom, arXiv q-fin, Hacker News, Fear & Greed, CoinGecko) חינמיים לגמרי ללא צורך במפתחות API ומופעלים אוטומטית בכל סבב מחקר.', 'blue'),
  ));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '⌘ נדב · חוקר GitHub וחדשנות קוד (גאן, אינדיקטורים וייעול מערכת)' }),
        h('div', { class: 'card-sub', text: 'מאגר ריפואים שנבדקו להעשרת מודול גאן, אפקטיביות אינדיקטורים ומהירות בקטסט + סריקת GitHub חיה' }),
      ),
      tag(state.githubScout?.updatedAt ? `עודכן ${timeAgo(state.githubScout.updatedAt)}` : 'מאגר ליבה פעיל', 'live'),
    ),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'ריפוזיטורי (GitHub)' }), h('th', { text: 'תחום' }), h('th', { text: 'תרומה למערכת ולאסטרטגיות' }))),
        h('tbody', {}, (state.githubScout?.curated || CURATED_GITHUB_INTEL).map((r) => h('tr', {},
          h('td', { class: 'small' }, h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', style: { color: '#7dd3fc', fontWeight: '600' } }, r.name)),
          h('td', {}, tag(r.category, 'opt')),
          h('td', { class: 'small muted', text: r.benefit }),
        ))),
      ),
    ),
  ));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { text: 'בדיקת חיבורים חיים' }), h('div', { class: 'card-sub', text: 'נרות היסטוריים · מחיר זמן אמת · News RSS · Reddit · YouTube · arXiv · Hacker News' })),
      h('button', {
        class: 'btn btn-sm',
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'בודק…';
          connResults = await testAllFeeds();
          btn.disabled = false;
          btn.textContent = 'בדוק חיבורים';
          ui.rerender();
        },
      }, 'בדוק חיבורים'),
    ),
    connResults
      ? h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'מקור' }), h('th', { text: 'סוג' }), h('th', { text: 'מצב' }), h('th', { class: 'num', text: 'זמן תגובה' }))),
        h('tbody', {}, connResults.map((r) => h('tr', {},
          h('td', { text: r.label }),
          h('td', { class: 'tiny muted', text: r.kind }),
          h('td', { class: r.ok ? 'green' : 'red' }, r.ok ? '✔ עובד' : `✕ ${r.error || 'HTTP ' + r.status}`),
          h('td', { class: 'num', text: r.ms + 'ms' }),
        ))),
      ))
      : h('div', { class: 'small muted', text: 'לחץ כדי לבדוק בפועל את כל מקורות השוק, החדשות, Reddit, YouTube ו-arXiv.' }),
  ));

  mount(root, h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
    section('סריקת GitHub', 'ריפואים של אסטרטגיות, בקטסטים ובוטים',
      h('div', { class: 'row', style: { gap: '6px' } },
        queryInput,
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => act(() => scanGitHub(queryInput.value || 'freqtrade strategy'), 'סריקת GitHub הושלמה') }, 'סרוק'),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '8px' } },
        ['freqtrade strategy', 'trading bot open source', 'backtesting framework', 'quant strategy crypto'].map((q) =>
          h('button', { class: 'btn btn-sm btn-ghost', onclick: () => { queryInput.value = q; act(() => scanGitHub(q), 'נסרק'); } }, q)),
      ),
    ),
    section('חדשות RSS, Reddit, YouTube ו-arXiv', 'סריקה מיידית לפי מקור (רצים גם אוטומטית בכל סבב)',
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', { class: 'btn btn-sm btn-primary', onclick: () => act(() => scanNews(), 'חדשות RSS נשאבו בהצלחה') }, '📰 News RSS'),
        h('button', { class: 'btn btn-sm btn-primary', onclick: () => act(() => scanReddit(), 'פוסטים מ-Reddit נשאבו בהצלחה') }, '🤖 Reddit'),
        h('button', { class: 'btn btn-sm btn-primary', onclick: () => act(() => scanYouTube(), 'סרטוני YouTube נשאבו בהצלחה') }, '📺 YouTube'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => scanArxivQuant(), 'מאמרי arXiv q-fin נאספו') }, '📚 arXiv q-fin'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => scanHackerNews(), 'דיוני Hacker News נאספו') }, '🟠 Hacker News'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => scanFearGreed(), 'מדד פחד/חמדנות עודכן') }, 'Fear & Greed'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => scanTrending(), 'מגמות CoinGecko עודכנו') }, 'CoinGecko'),
      ),
      h('div', { class: 'small muted', style: { marginTop: '10px' } },
        `עודכן: ${state.sentiment.updatedAt ? timeAgo(state.sentiment.updatedAt) : 'טרם'} · ` +
        `כותרות: ${state.sentiment.headlines?.length || 0} · ` +
        `סרטוני YouTube: ${state.sentiment.youtubeVideos?.length || 0} · ` +
        `מאמרי arXiv: ${state.sentiment.arxivPapers?.length || 0}`,
      ),
      h('button', { class: 'btn btn-sm btn-ghost', style: { marginTop: '8px' }, onclick: () => ui.go('sentiment') }, 'לפיד החדשות והסנטימנט המלא →'),
    ),
  ));

  // YouTube Research & Market News Videos Card
  const ytVideos = state.sentiment.youtubeVideos || [];
  mount(root, h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(239, 68, 68, 0.35)' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '📺 YouTube · מחקר, מאקרו וחדשות שוק בזמן אמת' }),
        h('div', { class: 'card-sub', text: 'CNBC · Bloomberg · Yahoo Finance · Coin Bureau · Benjamin Cowen · Patrick Boyle (פיד Atom רשמי חינמי)' }),
      ),
      h('div', { class: 'row', style: { gap: '6px' } },
        tag(ytVideos.length ? `${ytVideos.length} סרטונים` : 'טרם נסרק', ytVideos.length ? 'live' : 'opt'),
        h('button', { class: 'btn btn-sm', onclick: () => act(() => scanYouTube(), 'ערוצי YouTube עודכנו') }, '⟳ רענן YouTube'),
      ),
    ),
    ytVideos.length
      ? h('div', { class: 'grid cols-3', style: { gap: '10px' } },
        ytVideos.slice(0, 9).map((v) => h('a', {
          href: v.url,
          target: '_blank',
          rel: 'noopener noreferrer',
          class: 'card',
          style: { padding: '8px', textDecoration: 'none', display: 'flex', flexDirection: 'column', gap: '6px', background: 'rgba(10, 16, 28, 0.9)' },
        },
          v.thumbnail
            ? h('img', { src: v.thumbnail, alt: v.title, loading: 'lazy', style: { width: '100%', height: '112px', objectFit: 'cover', borderRadius: '6px' } })
            : null,
          h('div', { class: 'row between', style: { gap: '4px' } },
            tag(v.channel, 'opt'),
            h('span', { class: 'tiny muted', text: v.at ? timeAgo(v.at) : '' }),
          ),
          h('div', { class: 'small', style: { color: '#f1f5f9', fontWeight: '600', lineHeight: '1.35' }, text: v.title }),
          h('div', { class: 'tiny muted', text: v.category }),
        )),
      )
      : empty('לחץ על "📺 YouTube" או "⟳ סרוק את כל המקורות" למשיכת סרטוני חדשות ומחקר חיים.'),
  ));

  // arXiv Quant Papers Card
  const arxivPapers = state.sentiment.arxivPapers || [];
  mount(root, h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(167, 139, 250, 0.35)' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '📚 arXiv Quantitative Finance (q-fin) — מחקר אקדמי עדכני' }),
        h('div', { class: 'card-sub', text: 'מאמרים חדשים באלגוטריידינג, ניהול סיכונים ומימון כמותי המוזנים ישירות לרשימת הרעיונות של הצוות' }),
      ),
      h('button', { class: 'btn btn-sm', onclick: () => act(() => scanArxivQuant(), 'מאמרי arXiv q-fin עודכנו') }, '⟳ רענן arXiv'),
    ),
    arxivPapers.length
      ? h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'כותרת המחקר' }), h('th', { text: 'אסטרטגיה קשורה' }))),
        h('tbody', {}, arxivPapers.slice(0, 8).map((p) => h('tr', {},
          h('td', {},
            h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer', style: { color: '#c4b5fd', fontWeight: '600' }, text: p.title }),
            h('div', { class: 'tiny muted', text: (p.summary || '').slice(0, 140) }),
          ),
          h('td', { class: 'tiny' }, p.strategy ? tag(strategyName(p.strategy), 'live') : tag('Quant Research', 'opt')),
        ))),
      ))
      : empty('לחץ על "📚 arXiv q-fin" למשיכת מאמרי מחקר קוונט חדשים.'),
  ));

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'רעיונות שנאספו' }),
        h('div', { class: 'card-sub', text: `${state.ideas.length} רעיונות · ${state.ideas.filter((i) => i.tested).length} נבדקו` }),
      ),
      h('div', { class: 'row', style: { gap: '6px' } },
        h('span', { class: 'tiny muted', text: 'שלח לבדיקה על:' }),
        h('select', {
          onchange: (e) => ui.setDesk(e.target.value),
          style: { width: '210px' },
        }, state.desks.map((d) => h('option', { value: d.id, selected: d.id === targetDesk.id }, `${d.label} · ${d.symbol}`))),
      ),
    ),
    state.ideas.length
      ? h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'רעיון' }), h('th', { text: 'מקור / איכות' }), h('th', { text: 'משפחה ונכס' }),
          h('th', { text: 'טווח' }), h('th', { text: 'סטטוס' }), h('th', { text: 'פעולה' }),
        )),
        h('tbody', {}, state.ideas.slice(0, 30).map((idea) => h('tr', {},
          h('td', {},
            h('a', { href: idea.url, target: '_blank', rel: 'noreferrer', style: { fontWeight: 600 }, text: idea.title }),
            h('div', { class: 'tiny muted', text: (idea.desc || '').slice(0, 90) }),
          ),
          h('td', { class: 'tiny muted' },
            h('div', { text: `${idea.source}${idea.stars ? ' · ★' + idea.stars : ''}` }),
            idea.qualityScore ? tag(`ציון ${idea.qualityScore}/100`, idea.qualityScore >= 75 ? 'live' : 'opt') : null,
          ),
          h('td', { class: 'tiny', text: `${idea.strategy ? strategyName(idea.strategy) : '—'}${idea.symbol ? ' · ' + idea.symbol : ''}` }),
          h('td', { class: 'tiny mono', dir: 'ltr', text: idea.timeframe || '1d' }),
          h('td', {},
            idea.tested ? tag(idea.result || 'נבדק', 'dry') : tag('ממתין', ''),
          ),
          h('td', {},
            h('div', { class: 'row', style: { gap: '4px', flexWrap: 'nowrap' } },
              h('button', {
                class: 'btn btn-sm',
                onclick: async () => {
                  toast('שולח לבדיקה...', '');
                  await testIdea(idea.id, targetDesk.id);
                  ui.rerender();
                },
              }, 'בדוק'),
              h('button', {
                class: 'btn btn-sm btn-primary',
                onclick: async (e) => {
                  const btn = e.currentTarget;
                  btn.disabled = true;
                  btn.textContent = 'מוכיח…';
                  try {
                    const sym = idea.symbol || targetDesk.symbol || 'BTCUSDT';
                    const tf = idea.timeframe || '1d';
                    const stratId = idea.strategy || idea.suggestedStrategy || 'horizon_alignment';
                    const candles = await getCandles(sym, tf, { limit: 2500, force: false });
                    const ev = evolveBotToProfitability({
                      blueprint: { symbol: sym, tf, strategyId: stratId, filterHints: idea.filterHints || {}, source: `Idea: ${idea.source}`, title: idea.title, url: idea.url },
                      candles,
                      holdoutFrac: 0.25,
                    });
                    idea.tested = true;
                    idea.result = ev.graduated
                      ? `🏆 עבר הוכחה (Holdout +${ev.evolutionSummary.finalHoldoutPct}%, Stab ${ev.evolutionSummary.stabilityPct}%)`
                      : `⛔ נפסל: ${(ev.rejectionReasons || [])[0] || 'שער מציאות'}`;
                    store.save();
                    toast(idea.result, ev.graduated ? 'ok' : 'bad');
                  } catch (err) {
                    toast('שגיאה: ' + err.message, 'bad');
                  } finally {
                    btn.disabled = false;
                    btn.textContent = '🏭 הפק והוכח';
                    ui.rerender();
                  }
                },
              }, '🏭 הפק והוכח'),
            ),
          ),
        ))),
      ))
      : empty('עוד לא נאספו רעיונות — התחל בסריקת GitHub, Reddit או arXiv'),
  ));

  mount(root, h('div', { class: 'grid cols-2', style: { marginTop: '14px' } },
    section('זיכרון החברה', 'הקונטקסט נשמר מקומית ואפשר לדחוף אותו לריפו GitHub',
      h('div', { class: 'grid cols-2' },
        h('button', { class: 'btn btn-sm', onclick: () => { downloadFile('firm-context.json', buildContextDocument() && JSON.stringify(buildContextDocument(), null, 2), 'application/json'); toast('הקונטקסט הורד', 'ok'); } }, '⬇ ייצוא קונטקסט'),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => openModal('תצוגת קונטקסט', h('pre', { class: 'code', text: JSON.stringify(buildContextDocument(), null, 2) }), { wide: true }),
        }, '👁 תצוגה'),
        h('button', {
          class: 'btn btn-sm',
          onclick: async () => {
            try {
              const url = await saveContextToGitHub();
              toast(url ? 'נשמר לקומיט ב-GitHub' : 'הקונטקסט נשמר', 'ok');
            } catch (err) { toast(err.message, 'bad'); }
          },
        }, '☁ שמור ל-GitHub'),
        h('button', { class: 'btn btn-sm btn-ghost', onclick: () => ui.go('settings') }, 'הגדר טוקן וריפו →'),
      ),
      h('div', { class: 'small muted', style: { marginTop: '10px' } },
        'השמירה משתמשת ב-Contents API עם טוקן fine-grained (הרשאת contents:write). הטוקן נשאר בדפדפן שלך בלבד.',
      ),
      notice('הקונטקסט כולל פרמטרים, מדדים, רעיונות וסטטיסטיקות — לא מפתחות API.', 'blue'),
    ),
    section('מקורות מוגדרים', 'כל מקורות המידע הפעילים במערכת',
      h('ul', { class: 'list-clean' },
        Object.entries(RESEARCH_SOURCES).map(([k, src]) => h('li', {},
          h('span', { class: 'bul', text: '•' }),
          h('div', { class: 'grow' },
            h('div', { style: { fontWeight: 600 }, text: src.label }),
            h('div', { class: 'tiny muted', text: src.note }),
          ),
        )),
      ),
    ),
  ));
}
