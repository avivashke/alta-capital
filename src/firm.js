// The firm: orchestration of desks, agents, optimization cycles, versioning and paper execution.

import { BARS_PER_YEAR, BACKTEST_HISTORY, DESKS, BINANCE_TESTNET, PAPER_TRADING, proofMinBarsFor, scanUniverseFor, safeTf } from './config.js';
import { store } from './store.js';
import { getCandles, realLastPrice, startQuotes, marketState } from './market.js';
import { STRATEGIES } from './strategies.js';
import { buildSignals, resolveFilters } from './signals.js';
import { optimize, detectMarketRegime } from './optimizer.js';
import { auditDeskPromotion, auditSystemTruth } from './auditor.js';
import { runBacktest, passesGates, executionModelOf } from './backtest.js';
import { scanUniverse } from './universe.js';
import { buildArtifact } from './platforms.js';
import { atr, ema, rsi } from './indicators.js';
import { assessStrategy, deepProof, foldsForHistory } from './stats.js';
import { cfgForDesk, reconcileDeskMeasurement, paramsHash, measurementIsCurrent, queuePendingProof } from './measure.js';
import { labelForIdentity } from './identity.js';
import { analyze } from './ta.js';
import { scanIfDue, refreshSentiment } from './research.js';
import { refreshFundamentals } from './fundamentals.js';
import { runAutonomousGannLibraryAuditIfDue } from './gann.js';
import { gateForDesk, strategyGate, gateForSymbol } from './gann_gate.js';
import { runYonatanYouTubeScoutIfDue } from './youtube_scout.js';
import { createBinanceClient } from './binance_testnet.js';
import { createPaperPortfolio, positionSymbol, positionKey } from './paper_portfolio.js';
import { recordVersionInDb, recordTradeInDb, recordCycleInDb, scheduleDatabasePush, pushStateToDatabase } from './db.js';
import { runAiDirector } from './ai.js';
import { migrateRetiredModels, reviveEntries } from './keypool.js';
import { getApplicableAiLessons, isLessonProven, analyzeDeskWithFreeAi, runFullTeamLearningCycle, runUnderperformingBotsAiImprovementLoop } from './ai_learning.js';
import { runBotLifecycle } from './bot_lifecycle.js';
import { adoptResearchParams, syncLiveLabel } from './research_book.js';
import { MAIN_BOOK_ID, bootstrapBooks, getBook, hubOnDeskOpen, hubOnDeskClose, hubMark, riskPortfolioForState } from './portfolio_hub.js';
import { getBacktestGateVerdict, getBacktestGateVerdictSync, strictBacktestGateVerdict } from './layers.js';
import { promotionGate, buyHoldReturn } from './promotion_gate.js';
import { shouldHaltOnExpectancy } from './growth_policy.js';
import { evaluateTradeRisk, applyConsistentLoserRule, applyTimeReviewRule } from './risk_engine.js';
import { syncDeskLiveFromBook, deskBookFor } from './desk_display.js';
import { trainCandlesFor, splitFrozenHoldout, frozenHoldoutVerdict } from './holdout.js';

// Deep history per timeframe (years back on 1d/1w, months on intraday) so the
// backtest is not decided by a few weeks of one market regime.
const LIMITS = BACKTEST_HISTORY;
const ROUNDS = { intraday: { rounds: 26, climb: 12 }, swing: { rounds: 30, climb: 14 } };

// --- risk governor ---------------------------------------------------------
// The live book once ran until it was gone. These are the limits the risk desk
// now enforces by itself on every tick: a bot has to keep earning to stay live,
// and the whole paper book has a hard circuit breaker.
// Stage 4: write signal/risk/order rows to the layered DB tables (data/alta.db).
// Node only, fire-and-forget: logging must never block or break trading.
function layerLog(fn, payload) {
  try {
    if (typeof process === 'undefined' || !process.versions?.node) return;
    import('./layers.js').then((m) => m[fn]?.(payload)).catch(() => {});
  } catch { /* ignore */ }
}

export const LIVE_RISK = {
  deskMaxLossPct: 6,               // live drop from the desk's own high-water mark
  deskVerdictTrades: 8,            // ...or this many live trades with a losing, low-hit-rate run
  deskMinWinRate: 0.35,
  portfolioMaxDdPct: 12,           // the whole paper book, from its peak equity
  maxLiveDesks: 16,                // capital follows the proof: proven bots may trade
  cooldownMs: 12 * 60 * 60 * 1000, // paused desks may re-enter optimisation after this
};

// What a nostro bot must show before the team lets it trade the live book.
const NOSTRO_LIVE_GATES = {
  minTrades: 20,
  minProfitFactor: 1.25,
  maxDrawdownPct: 20,
  minReturnPct: 8,
  minCandles: 600,
  maxPerCycle: 2,
};

export function tfToMs(tf = '1h') {
  const m = String(tf).match(/^(\d+)([mhdwn])$/);
  if (!m) return 3600 * 1000;
  const val = Number(m[1]) || 1;
  const unit = m[2];
  if (unit === 'm') return val * 60 * 1000;
  if (unit === 'h') return val * 3600 * 1000;
  if (unit === 'd') return val * 86400 * 1000;
  if (unit === 'w') return val * 7 * 86400 * 1000;
  return 3600 * 1000;
}

export function cloneParams(params) {
  try { return JSON.parse(JSON.stringify(params || {})); } catch { return { ...(params || {}) }; }
}

let lastEmit = 0;
let ticking = false;

// מנוע תיק דמה גלובלי — מסונכרן אוטומטית עם store._revision כדי שלעולם לא יתאפס אחרי סנכרון ענן
let paperPortfolio = null;
let paperPortfolioRev = -1;
let paperPortfolioRawRef = null;
// לקוח Binance Testnet — מוגדר רק אם יש מפתחות API בהגדרות
let binanceClient = null;

export function rehydratePaperPortfolio() {
  const s = store.state.settings || {};
  const pf = createPaperPortfolio(s);
  if (store.state.paperPortfolio && typeof store.state.paperPortfolio === 'object') {
    pf.fromJSON(store.state.paperPortfolio, { migrateDeskKeys: true });
  }
  paperPortfolio = pf;
  paperPortfolioRev = store._revision;
  paperPortfolioRawRef = store.state.paperPortfolio || null;
  binanceClient = createBinanceClient(s);
  return paperPortfolio;
}

export function ensurePaperPortfolio() {
  if (!paperPortfolio || paperPortfolioRev !== store._revision
    || (store.state.paperPortfolio && store.state.paperPortfolio !== paperPortfolioRawRef)) {
    rehydratePaperPortfolio();
    if (binanceClient?.apiKey && binanceClient?.apiSecret) {
      console.log('[firm] Binance Testnet client initialized');
    }
  }
  return paperPortfolio;
}

export function savePaperPortfolio() {
  const pf = ensurePaperPortfolio();
  if (pf) {
    store.state.paperPortfolio = pf.toJSON();
    paperPortfolioRawRef = store.state.paperPortfolio;
  }
}

export function getPaperPortfolio() {
  return ensurePaperPortfolio();
}

export function getBinanceClient() {
  if (!binanceClient) ensurePaperPortfolio();
  return binanceClient;
}

// מנוע תיק מסחר מרווחי נוסטרו (Vault Trading Portfolio) — תיק נפרד שמקבל הפקדות ממשיכות נוסטרו בלבד וסוחר עצמאית
let vaultPortfolio = null;
let vaultPortfolioRev = -1;

export function rehydrateVaultPortfolio() {
  const s = store.state.settings || {};
  const initialVaultBalance = Math.max(0, Number(store.state.vault?.balance) || 0);
  const pf = createPaperPortfolio({ ...s, initialBalance: initialVaultBalance });
  if (store.state.vaultPortfolio && typeof store.state.vaultPortfolio === 'object') {
    pf.fromJSON(store.state.vaultPortfolio);
  } else {
    pf.cash = initialVaultBalance;
    pf.initialBalance = initialVaultBalance;
    if (initialVaultBalance > 0) pf.activate({ reason: 'הקמת תיק עצמאי מרווחי נוסטרו' });
  }
  vaultPortfolio = pf;
  vaultPortfolioRev = store._revision;
  return vaultPortfolio;
}

export function ensureVaultPortfolio() {
  if (!vaultPortfolio || vaultPortfolioRev !== store._revision) {
    rehydrateVaultPortfolio();
  }
  return vaultPortfolio;
}

export function saveVaultPortfolio() {
  const pf = ensureVaultPortfolio();
  if (pf) {
    store.state.vaultPortfolio = pf.toJSON();
  }
}

export function getVaultPortfolio() {
  return ensureVaultPortfolio();
}

export function stepVaultPortfolio(livePrices = {}) {
  const vpf = ensureVaultPortfolio();
  if (!vpf) return;
  if (!vpf.isActive && vpf.cash > 0) {
    vpf.activate({ reason: 'הפעלת תיק מסחר מרווחי נוסטרו' });
  }
  if (Object.keys(livePrices).length) {
    vpf.recordEquitySnapshot(livePrices);
    saveVaultPortfolio();
  }
}

export function isBacktestProfitableAfterFeesAndTax(metrics, desk = null) {
  if (!metrics) return false;
  const s = store.state.settings;
  const returnPct = Number(metrics.returnPct) || 0;
  const trades = Number(metrics.trades) || 0;

  // `totalFees` is currency spent by THIS backtest (already netted out of the equity
  // curve). It used to be multiplied by 100 as if it were a fraction, which turned
  // every fee into a −100,000% return and blocked every promotion. The fee load is
  // now expressed as a percentage of the desk's own allocation.
  const allocation = Math.max(500, Number(s.capital || PAPER_TRADING.initialBalance) * (desk?.weight || PAPER_TRADING.initialBalance / 10));
  const feePct = allocation > 0 ? ((Number(metrics.totalFees) || 0) / allocation) * 100 : 0;
  const afterFees = returnPct - feePct;
  const estimatedTax = Math.max(0, afterFees) * (PAPER_TRADING.taxRate / 100);
  const netReturnPct = afterFees - estimatedTax;

  return (
    netReturnPct > PAPER_TRADING.minBacktestReturnPct &&
    trades >= PAPER_TRADING.minBacktestTrades &&
    (metrics.profitFactor || 0) >= PAPER_TRADING.minProfitFactor &&
    (metrics.maxDrawdownPct || 100) <= PAPER_TRADING.maxDrawdownPct
  );
}


/**
 * Attach the gate evidence to a desk measurement: execution model, buy-and-hold
 * benchmark of the same symbol, and the frozen holdout read.
 */
function attachGateEvidence(desk, candles, strategyId, params, cfg) {
  const benchmark = buyHoldReturn(candles, {
    startIdx: Math.min(220, Math.max(60, Math.floor(candles.length * 0.2))),
    commissionRate: cfg.takerFee || 0.0005,
  });
  const split = splitFrozenHoldout(candles);
  let frozenHoldout = { ok: false, reasons: [split.ok ? 'טרם נמדד' : 'היסטוריה קצרה מדי'] };
  if (split.ok) {
    const run = runBacktest(candles, strategyId, params, { ...cfg, startIdx: split.holdoutStart });
    frozenHoldout = {
      ...frozenHoldoutVerdict(run.metrics),
      returnPct: run.metrics?.returnPct ?? 0,
      trades: run.metrics?.trades ?? 0,
      bars: split.holdoutBars,
      gapBars: split.gapBars,
    };
  }
  desk.benchmark = benchmark;
  desk.frozenHoldout = frozenHoldout;
  desk.executionModel = desk.metrics?.executionModel || executionModelOf(cfg);
  if (desk.metricsStamp) {
    desk.metricsStamp.executionModel = desk.executionModel;
    desk.metricsStamp.benchmarkReturnPct = benchmark?.returnPct ?? null;
    desk.metricsStamp.frozenHoldoutReturnPct = frozenHoldout?.returnPct ?? null;
  }
  return { benchmark, frozenHoldout };
}

function liveEmit(force = false) {
  const now = Date.now();
  if (force || now - lastEmit > 1800) {
    lastEmit = now;
    store.emit();
  }
}

export function allocationFor(desk, capital = store.state.settings.capital) {
  return Math.max(500, capital * (desk.weight || 1 / DESKS.length));
}

export function gateSettings(desk) {
  const s = store.state.settings;
  const factor = desk.tf === '1w' ? 0.4 : desk.tf === '1d' ? 0.6 : 1;
  return { ...s, minTrades: Math.max(4, Math.round(s.minTrades * factor)) };
}

// The measurement gate and the trading cycle must judge the exact same numbers,
// so both read the config from one place (src/measure.js).
function cfgFor(desk) {
  return cfgForDesk(desk, store.state.settings);
}

function setAgent(id, patch) {
  const agent = store.state.agents.find((a) => a.id === id);
  if (!agent) return;
  Object.assign(agent, patch);
  agent.lastActive = Date.now();
  // keep visible thought/action for UI: if task/progress updated during busy work, reflect as speech when no explicit speech
  if (agent.status === 'busy' && !agent.speech && agent.task) {
    agent.speech = agent.task;
    agent.speechType = 'status';
  }
  if (agent.thinking) agent.speechType = 'think';
}

function idleAgents() {
  const now = Date.now();
  for (const a of store.state.agents) {
    if (a.status === 'busy') {
      a.completed = (a.completed || 0) + 1;
      a.progress = 100;
      a.speech = a.task ? ('סיים: ' + a.task) : 'מחזור הושלם';
      a.speechType = 'speak';
      a.thinking = null;
      a.thoughtUntil = now + 45000; // השארת מחשבה/עדכון גלוי למשך זמן
      a.lastActive = now;
    } else {
      // fade old completed thought after window
      if (a.thoughtUntil && now > a.thoughtUntil) {
        a.speech = null;
        a.thinking = null;
        a.thoughtUntil = 0;
      }
    }
    a.status = 'idle';
    if (!a.task || a.task.indexOf('ממתין') === 0) a.task = 'סורק שוק, מחקר ומיטוב מתמשך';
  }
}
function downsample(values, maxPoints = 160) {
  if (!values || values.length <= maxPoints) return values || [];
  const step = values.length / maxPoints;
  const out = [];
  for (let i = 0; i < maxPoints; i++) out.push(values[Math.floor(i * step)]);
  out.push(values[values.length - 1]);
  return out;
}

// Gann strategies are allowed only where the asset's proof gate verifies them. The gate
// note is kept on the desk so the panel can explain why a Gann bot is not trading.
function gateAllows(desk, strategyId, state = store.state) {
  const verdict = strategyGate(strategyId, gateForDesk(state, desk));
  if (!verdict.allowed) {
    desk.gateNotes = desk.gateNotes || {};
    desk.gateNotes[strategyId] = verdict.reason;
  }
  return verdict.allowed;
}

function filterGannByGate(desk, ids, state = store.state) {
  return (ids || []).filter((id) => !STRATEGIES[id] || gateAllows(desk, id, state));
}

function pickStrategy(desk) {
  const intraday = ['ema_trend', 'supertrend_adx', 'structure_pullback', 'vol_breakout', 'breakout', 'momentum', 'rsi_reversion', 'mean_reversion_z', 'gann_swing_sq9'];
  const swing = ['macd_swing', 'ema_trend', 'structure_pullback', 'supertrend_adx', 'breakout', 'gann_swing_sq9', 'gann_time_cycle', 'vol_breakout'];
  const base = desk.kind === 'intraday' ? intraday : swing;
  const pool = filterGannByGate(desk, base);
  const usable = pool.length ? pool : base.filter((id) => strategyGate(id, null).allowed);
  return usable[Math.floor(Math.random() * usable.length)] || 'structure_pullback';
}

export function ensureDeskFields() {
  for (const desk of store.state.desks) {
    // Never show (or trade) numbers that belong to other parameters: a bot whose
    // setup changed without a new measurement drops its evidence here.
    reconcileDeskMeasurement(desk);
    desk.history = desk.history || [];
    desk.equity = desk.equity || [];
    desk.liveTrades = desk.liveTrades || [];
    desk.dryRunCycles = desk.dryRunCycles || 0;
    desk.openTrade = desk.openTrade || null;
    desk.status = desk.status || 'research';
    desk.ideas = desk.ideas || [];
    desk.livePnl = Number(desk.livePnl) || 0;
    desk.livePeakPnl = Math.max(Number(desk.livePeakPnl) || 0, desk.livePnl);
    desk.cooldownUntil = desk.cooldownUntil || 0;
  }
}

export function nextDesk(state) {
  // Bots retired by the lifecycle engine stay in the archive and never get cycles.
  const desks = (state.desks || []).filter((d) => d.status !== 'retired');
  if (!desks.length) return null;
  const planned = desks.find((d) => d.aiPlan && !d.aiPlan.consumed);
  if (planned) return planned;
  const idx = (state.stats.cycles || 0) % desks.length;
  return desks[idx];
}

// --- one full agent cycle on one desk -------------------------------------

// A desk can arrive from localStorage, a cloud snapshot or a Nostro promotion while
// still carrying a timeframe that failed walk-forward validation. It is moved to a
// validated timeframe before it trades, whatever the source says.
function enforceTradableTf(desk) {
  if (!desk) return false;
  const tf = safeTf(desk.tf || '4h');
  if (tf === desk.tf) return false;
  const from = `${desk.symbol || ''}·${desk.tf}`;
  desk.tf = tf;
  desk.params = null;
  desk.version = null;
  desk.metrics = null;
  desk.oosMetrics = null;
  desk.assessment = null;
  desk.lastAudit = null;
  desk.equity = [];
  desk.dryRunCycles = 0;
  desk.openTrade = null;
  desk.researchTf = desk.researchTf || { from, at: Date.now() };
  desk.status = 'research';
  store.log('warn', 'מחקר · אופטימיזציה', `${desk.label || desk.id}: ${from} נפסל מחוץ לדגימה — עובר ל־${tf} ומאומת מחדש`);
  store.save();
  return true;
}

export async function runDeskCycle(desk, opts = {}) {
  if (!desk) return { ok: false, reason: 'no-desk' };
  if (desk.status === 'retired') return { ok: false, reason: 'retired' };
  enforceTradableTf(desk);
  const state = store.state;
  const s = state.settings;
  const cfg = cfgFor(desk);
  const gates = gateSettings(desk);

  // The optimizer daemon is the one place parameters are searched, and its winning book is
  // read here at cycle time: a desk still in research is seeded with — and trades — those
  // winning parameters (`desk.paramsSource` records the book id), instead of starting from
  // defaults. A live, already-proven desk keeps the parameters its own proof measured.
  try {
    await adoptResearchParams(desk);
  } catch (err) {
    store.log('warn', 'ליה · אופטימיזציה', `${desk.label}: ספר המחקר לא נקרא (${err.message}) — ממשיכים עם הפרמטרים המקומיים`);
  }

  desk.lastRunAt = Date.now();
  if (desk.status !== 'live') desk.status = 'optimizing';
  // The incumbent's evidence is snapshotted so a candidate that is NOT published can
  // never leave its proof/profit numbers attached to the live parameters.
  const incumbentEvidence = { deepProof: desk.deepProof, metricsStamp: desk.metricsStamp };
  setAgent('quant', { status: 'busy', task: `בונה השערת מסחר · ${desk.label}`, progress: 20, speech: `סורקת דפוסים ומבנה שוק ב-${desk.label}`, speechType: 'speak' });
  setAgent('backtest', { status: 'busy', task: `טוען נתונים ${desk.symbol} ${desk.tf} ומריץ walk-forward`, progress: 10, thinking: `מכין חלונות בדיקה, מודד תשואה/Sharpe/DD ובודק יציבות`, speech: `מריץ בקטסט ואימות על ${desk.tf}`, speechType: 'speak' });
  setAgent('optimizer', { status: 'busy', task: 'מיטוב פרמטרים מתמטי', progress: 8, thinking: 'חיפוש פרמטרים (grid/random) + hill-climb, בדיקת רגישות ומניעת התאמת-יתר מול OOS', speech: 'מכייל פרמטרים לשיפור ביצועים', speechType: 'think' });
  setAgent('intel', { status: 'busy', task: 'סורק GitHub/חדשות לאסטרטגיות ומיטוב', progress: 30, thinking: 'מחפש שיפורי אופטימיזציה, Walk-Forward ושיטות גאן ליישום ברובוטים', speech: 'אוסף מודיעין ומחקר מהמקורות', speechType: 'speak' });
  setAgent('gann_time', { status: 'busy', task: `מנתח מחזורי זמן גאן רב-שנתיים · ${desk.symbol}`, progress: 18, thinking: `סורק גרפים היסטוריים ב-${desk.tf}, מזהה מחזורי זמן, תאריכי מפנה ולוח שנה מסחרי`, speech: 'ממפה מחזורי זמן היסטוריים בשיטת גאן', speechType: 'speak' });
  setAgent('gann_geometry', { status: 'busy', task: `ממפה זוויות ורמות גאן · ${desk.symbol}`, progress: 22, thinking: 'מחשב זוויות מחיר/זמן, רמות תמיכה/התנגדות ומבנה גאומטרי רב-שנתי', speech: 'בונה רשת זוויות ורמות גאן', speechType: 'think' });
  setAgent('gann_patterns', { status: 'busy', task: `מזהה תבניות גאן חוזרות · ${desk.symbol}`, progress: 16, thinking: 'משווה דפוסי מחיר ונפח לאורך שנים, מחפש חזרות והרמוניות סטטיסטיות', speech: 'מחפש דפוסים היסטוריים חוזרים', speechType: 'speak' });
  setAgent('gann_square', { status: 'busy', task: `חוקר ריבוע התשע ומחיר-זמן · ${desk.symbol}`, progress: 14, thinking: 'מחשב רמות ריבוע התשע, איזוני מחיר/זמן ואזורי מפנה פוטנציאליים לשיפור אסטרטגיה', speech: 'מיישם חישובי ריבוע התשע במחקר', speechType: 'think' });
  setAgent('gann_master', { status: 'busy', task: `חוקרת מחזורי שוק ומיטוב גאן · ${desk.symbol}`, progress: 12, thinking: 'בוחנת מחזורי שוק היסטוריים ומתרגמת ממצאי גאן לפרמטרים ואופטימיזציה לרובוטים', speech: 'משלבת ממצאי גאן במיטוב האסטרטגיות', speechType: 'speak' });

  store.log('info', 'אוריה · CIO', `פותח מחזור על ${desk.label} (${desk.symbol} · ${desk.tf})`);
  liveEmit(true);

  try {
    const candles = await getCandles(desk.symbol, desk.tf, {
      limit: LIMITS[desk.tf] || 700,
      force: !!opts.focus,
    });
    // A cycle may never write numbers from the demo generator: when every provider is
    // down the desk keeps the evidence it already has and simply does not run now.
    if (candles.__synthetic) {
      desk.lastAttempt = { at: Date.now(), reason: 'no-real-data' };
      store.log('warn', 'איתי · בקטסט', `${desk.label}: אין נתוני אמת כרגע (כל הספקים סגורים/מוגבלים) — המחזור לא כותב מדדים חדשים`);
      return desk;
    }

    // Gann proof gate: a Gann bot may trade only where its technique beat the historical
    // baseline. A dedicated (locked) bot cannot switch strategy, so it skips the cycle and
    // keeps its evidence untouched; a flexible desk moves to an allowed family instead.
    const gateVerdict = strategyGate(desk.strategyId, gateForDesk(store.state, desk));
    if (!gateVerdict.allowed) {
      desk.gateBlocked = { at: Date.now(), strategyId: desk.strategyId, reason: gateVerdict.reason };
      store.log('warn', 'שער גאן', `${desk.label}: ${desk.strategyId} חסום — ${gateVerdict.reason}`);
      if (desk.lockedStrategy) {
        desk.lastAttempt = { at: Date.now(), reason: 'gann-gate-closed' };
        return desk;
      }
      const replacement = filterGannByGate(desk, ['ema_trend', 'structure_pullback', 'supertrend_adx', 'breakout', 'macd_swing'])
        .find((id) => id !== desk.strategyId) || 'structure_pullback';
      desk.strategyId = replacement;
      desk.params = null;
      desk.version = null;
      desk.bestReturn = null;
      desk.baselineReturn = null;
      desk.metrics = null;
      desk.oosMetrics = null;
      desk.assessment = null;
      desk.equity = [];
      desk.dryRunCycles = 0;
      store.log('info', 'שער גאן', `${desk.label}: עברנו ל-${replacement} עד שתהיה הוכחת גאן על הנכס`);
    } else if (desk.gateBlocked) {
      desk.gateBlocked = null;
    }
    desk.dataWindow = candles.length
      ? {
        bars: candles.length,
        from: candles[0]?.t || null,
        to: candles[candles.length - 1]?.t || null,
        years: +((candles[candles.length - 1].t - candles[0].t) / (365.25 * 86400 * 1000)).toFixed(1),
        provider: candles.__provider || null,
        synthetic: !!candles.__synthetic,
        requested: LIMITS[desk.tf] || 700,
        // A proof is only as strong as its history: thin provider data is flagged
        // instead of being silently accepted as a multi-year verdict.
        adequate: candles.length >= proofMinBarsFor(desk.symbol, desk.tf),
      }
      : null;

    // Detect live market regime from real OHLCV candles for continuous adaptive optimization
    const regime = detectMarketRegime(candles);
    const prevRegime = desk.marketRegime?.regime;
    desk.marketRegime = regime;
    if (prevRegime && prevRegime !== regime.regime) {
      store.log('info', 'יעל · משטר שוק', `${desk.label}: זוהה שינוי משטר שוק → ${regime.label} (ER ${regime.er} · Vol×${regime.volRatio})`);
    }

    // AI director decision, consumed once by the next cycle on this desk (grounded against real STRATEGIES).
    const aiPlan = desk.aiPlan && !desk.aiPlan.consumed ? desk.aiPlan : null;
    if (aiPlan?.strategyId && !STRATEGIES[aiPlan.strategyId]) {
      store.log('warn', 'אמיר · ביקורת אמת', `${desk.label}: יורטה המלצת AI לאסטרטגיה לא קיימת (${aiPlan.strategyId}) — נחסמה הזיה`);
      desk.aiPlan = { ...aiPlan, consumed: true, rejectedByAuditor: 'unknown-strategy' };
    } else if (aiPlan?.strategyId && STRATEGIES[aiPlan.strategyId] && !gateAllows(desk, aiPlan.strategyId)) {
      store.log('warn', 'שער גאן', `${desk.label}: נדחתה אסטרטגיית גאן מהסוכן (${aiPlan.strategyId}) — ${strategyGate(aiPlan.strategyId, gateForDesk(store.state, desk)).reason}`);
      desk.aiPlan = { ...aiPlan, consumed: true, rejectedByGate: aiPlan.strategyId };
    } else if (!desk.lockedStrategy && aiPlan?.strategyId && STRATEGIES[aiPlan.strategyId] && aiPlan.strategyId !== desk.strategyId) {
      store.log('info', 'אוריה · CIO',
        `${desk.label}: עוברים למשפחה ${STRATEGIES[aiPlan.strategyId].label} לפי החלטת הסוכן החכם`);
      desk.strategyId = aiPlan.strategyId;
      desk.params = null;
      desk.version = null;
      desk.bestReturn = null;
      desk.baselineReturn = null;
      desk.metrics = null;
      desk.oosMetrics = null;
      desk.assessment = null;
      desk.equity = [];
      desk.dryRunCycles = 0;
    }
    if (!desk.strategyId) {
      const regPool = filterGannByGate(desk, (regime.recommendedFamilies || []).filter((id) => STRATEGIES[id]));
      desk.strategyId = regPool.length ? regPool[0] : pickStrategy(desk);
    }

    // Parameter search never sees the frozen holdout: the last 15% of bars (plus a
    // 20-bar gap) is read once, after the choice, by the measurement below.
    const holdoutSplit = trainCandlesFor(candles);
    const searchCandles = holdoutSplit.candles.length >= 120 ? holdoutSplit.candles : candles;
    desk.searchWindow = holdoutSplit.split?.ok
      ? { trainBars: holdoutSplit.split.trainBars, holdoutBars: holdoutSplit.split.holdoutBars, gapBars: holdoutSplit.split.gapBars }
      : null;

    const baseRounds = ROUNDS[desk.kind] || ROUNDS.intraday;
    const aiLessonsData = getApplicableAiLessons(desk, state);
    const prevOosForLesson = desk.oosMetrics?.returnPct ?? null;
    const appliedLessonIds = aiLessonsData.appliedLessonIds || [];
    // Bootstrap: when no proven lesson exists, run one honest trial so the first
    // outcome row can be measured without claiming a lesson is proven.
    // Trial is measurement-only: never on a live (paper-trading) desk, and it
    // cannot publish parameters or replace desk.params (see trialUsed below).
    const trialLessonIds = appliedLessonIds.length || desk.status === 'live' ? [] : (aiLessonsData.trialLessonIds || []);
    const trialUsed = trialLessonIds.length > 0;
    const measuredLessonIds = appliedLessonIds.length ? appliedLessonIds : trialLessonIds;
    const combinedSpaceOverride = {
      ...(aiLessonsData.paramBias || {}),
      ...(trialLessonIds.length ? (aiLessonsData.trialParamBias || {}) : {}),
      ...(aiPlan?.paramBias || {}),
    };
    const activeSpaceOverride = Object.keys(combinedSpaceOverride).length ? combinedSpaceOverride : null;

    setAgent('optimizer', {
      status: 'busy',
      task: `מיטוב למשטר "${regime.label}" · ${desk.label}`,
      progress: 12,
      thinking: aiLessonsData.latestLessonText
        ? `מיישמת לקח AI מצטבר: "${aiLessonsData.latestLessonText}"`
        : `מכיילת פרמטרים ל-${regime.label} (שיפוע ${regime.slopePct}% · תנודתיות ×${regime.volRatio})`,
    });
    const result = await optimize({
      candles: searchCandles,
      strategyId: desk.strategyId,
      cfg,
      seed: desk.params,
      spaceOverride: activeSpaceOverride,
      regime,
      rounds: opts.deep ? baseRounds.rounds * 2 : baseRounds.rounds,
      climb: opts.deep ? baseRounds.climb * 2 : baseRounds.climb,
      onProgress: ({ done, total }) => {
        const pct = Math.round((done / total) * 100);
        setAgent('optimizer', { progress: pct });
        setAgent('backtest', { progress: pct, task: `בודק ${done}/${total} וריאציות` });
        if (done % 10 === 0) liveEmit();
      },
    });

    state.stats.backtests = (state.stats.backtests || 0) + (result.backtests || 0);

    // Continuous Market-Regime Challenger: skipped for dedicated strategy bots (desk.lockedStrategy)
    // so each dedicated YouTube bot proves profitability strictly on its own target strategy.
    let winner = result.best;
    const regimeMismatch = !(regime.recommendedFamilies || []).includes(desk.strategyId);
    const recentWeak = !winner?.recentMetrics || (winner.recentMetrics.returnPct ?? 0) < 0;
    const deskWeak = !desk.version || (winner?.evaluation?.oos?.returnPct ?? -999) < 1.5 || (desk.assessment?.robustness ?? 0) < 55 || !!desk.lastAudit?.vetoed;
    if (!desk.lockedStrategy && (regimeMismatch || recentWeak || deskWeak || opts.deep || !winner)) {
      const regRecs = filterGannByGate(desk, (regime.recommendedFamilies || []).filter((id) => STRATEGIES[id] && id !== desk.strategyId));
      const orthogonal = deskWeak
        ? [regRecs[0], 'rsi_reversion', 'mean_reversion_z', 'macd_swing', 'gann_swing_sq9', regRecs[1]]
            .filter((id, i, arr) => id && STRATEGIES[id] && id !== desk.strategyId && arr.indexOf(id) === i && gateAllows(desk, id))
            .slice(0, 3)
        : regRecs.slice(0, opts.deep ? 2 : 1);
      for (const challengerId of orthogonal) {
        const chalRes = await optimize({
          candles: searchCandles,
          strategyId: challengerId,
          cfg,
          regime,
          rounds: opts.deep ? 26 : 18,
          climb: opts.deep ? 12 : 8,
        });
        state.stats.backtests = (state.stats.backtests || 0) + (chalRes.backtests || 0);
        const cb = chalRes.best;
        const incWeak = !winner
          || (winner.evaluation?.full?.profitFactor ?? 0) < 1.15
          || (winner.evaluation?.full?.returnPct ?? 0) <= 0;
        const chalPositive = cb && (cb.evaluation?.oos?.returnPct ?? -999) > 0 && (cb.evaluation?.full?.returnPct ?? -999) > 0;
        const beatsInc = cb && (!winner
          || (cb.score > winner.score + 0.8 && (
            (cb.evaluation?.oos?.returnPct ?? -999) > (winner.evaluation?.oos?.returnPct ?? -999) + 0.3
            || (incWeak && chalPositive)
          )));
        if (beatsInc) {
          store.log('info', 'ליה · הסתגלות לשוק',
            `${desk.label}: משטר "${regime.label}" — מתמודדת ${STRATEGIES[challengerId].label} (OOS ${cb.evaluation.oos.returnPct}% · PF ${cb.evaluation.full.profitFactor}) גברה על ${STRATEGIES[winner?.strategyId || desk.strategyId]?.label || desk.strategyId}`);
          winner = cb;
        }
      }
    }

    if (!winner) {
      desk.status = desk.status === 'live' ? 'live' : (desk.metrics ? 'optimizing' : 'research');
      store.log('warn', 'ליה · אופטימיזציה', `${desk.label}: לא נמצאה וריאציה עם מספיק עסקאות בנתונים הקיימים`);
      idleAgents();
      liveEmit(true);
      return { ok: false, reason: 'no-candidate' };
    }

    const candStrategyId = winner.strategyId || desk.strategyId;
    const ev = { ...winner.evaluation, strategyId: candStrategyId, params: winner.params };

    // Statistical hardening before anything is allowed to become a version.
    setAgent('ta', { status: 'busy', task: `קוראת מגמה, מומנטום ומבנה · ${desk.tf}`, progress: 45, thinking: 'מזהה רמות תמיכה והתנגדות, בודקת מומנטום ומבנה מחיר', speechType: 'think' });
    const assessment = assessStrategy({
      candles,
      strategyId: candStrategyId,
      params: winner.params,
      cfg,
      isMetrics: ev.is,
      oosMetrics: ev.oos,
      // Deeper history earns more walk-forward folds: each fold retrains and then
      // trades an unseen slice, so up to 14 folds test the strategy across many regimes.
      folds: foldsForHistory(candles.length),
      mcIterations: desk.kind === 'swing' ? 1500 : 2000,
    });
    desk.assessment = assessment;

    // Deep profitability proof BEFORE anything may be published or promoted.
    // Cached per (strategy, params, data window) so repeated cycles on the same
    // bars reuse the evidence, but a new bar always forces a fresh proof.
    const proofKey = `${candStrategyId}|${JSON.stringify(winner.params)}|${candles.length}|${candles[candles.length - 1]?.t || 0}`;
    if (!desk.deepProof || desk.deepProof.key !== proofKey) {
      setAgent('backtest', {
        status: 'busy',
        task: `הוכחה מעמיקה על ${candles.length} נרות · ${desk.label}`,
        progress: 60,
        thinking: `מריץ walk-forward על כל ההיסטוריה (${foldsForHistory(candles.length)} חלונות) + Monte Carlo על כל העסקאות`,
      });
      desk.deepProof = {
        ...deepProof({
          candles,
          strategyId: candStrategyId,
          params: winner.params,
          cfg,
          tf: desk.tf,
          symbol: desk.symbol,
          folds: foldsForHistory(candles.length),
          mcIterations: 2000,
        }),
        key: proofKey,
      };
      if (!desk.deepProof.pass) {
        store.log('warn', 'אמיר · ביקורת אמת',
          `${desk.label}: ההוכחה המעמיקה לא עברה — ${desk.deepProof.reasons.join(' · ')}`);
      }
    }
    const proofOk = !!desk.deepProof?.pass;
    desk.robustness = assessment.robustness;
    desk.recentMetrics = winner.recentMetrics || null;
    desk.technical = analyze(candles) || desk.technical;

    // Critical Truth & Anti-Hallucination Audit by Amir ("אמיר") BEFORE publication or promotion!
    setAgent('auditor', {
      status: 'busy',
      task: `מאמת נתוני אמת ו-OOS · ${desk.label}`,
      progress: 65,
      thinking: 'בודק שאין נתוני הדגמה, שאין Overfitting, שעמלות משוקללות ושהמדדים ריאליים',
      speech: `מבצע ביקורת אמת קפדנית על ${desk.label}`,
      speechType: 'think',
    });
    const audit = auditDeskPromotion({
      desk: { ...desk, strategyId: candStrategyId, params: winner.params },
      candles,
      evaluation: ev,
      assessment,
      marketState,
      settings: gates,
      recentMetrics: winner.recentMetrics || null,
    });
    desk.lastAudit = audit;
    if (audit.vetoed) {
      if (!state.truthAudit) state.truthAudit = { vetoesTotal: 0 };
      state.truthAudit.vetoesTotal = (state.truthAudit.vetoesTotal || 0) + 1;
      setAgent('auditor', {
        status: 'busy',
        task: `חסם קידום · ${desk.short}`,
        progress: 100,
        speech: audit.summary,
        speechType: 'speak',
      });
      store.log('warn', 'אמיר · ביקורת אמת', `${desk.label}: ${audit.summary}`);
      // Continuous autonomous AI learning from auditor veto:
      if (!opts.dryRun) {
        analyzeDeskWithFreeAi(desk, state).catch(() => {});
      }
    } else {
      setAgent('auditor', {
        status: 'busy',
        task: `אימת אמת (${audit.score}/100) · ${desk.short}`,
        progress: 100,
        speech: audit.summary,
        speechType: 'speak',
      });
    }

    // Multi-Decade Dry-Run Strategy Proof: verify the strategy across all available years/decades
    // of true daily market history (up to 12,000 daily bars = 25-45+ years on stocks/indices, 9+ years on crypto)
    const decadeDue = opts.focus || !desk.decadeProof || Date.now() - (desk.decadeProof.at || 0) > 60 * 60_000;
    if (decadeDue && winner?.params) {
      try {
        const dailyCandles = desk.tf === '1d'
          ? candles
          : await getCandles(desk.symbol, '1d', { limit: LIMITS['1d'] || 12000, force: false });
        if (dailyCandles?.length >= 200 && !dailyCandles.__synthetic) {
          const dCfg = { ...cfg, barsPerYear: BARS_PER_YEAR['1d'] || 252 };
          const dBt = runBacktest(dailyCandles, candStrategyId, winner.params, dCfg);
          const dm = dBt.metrics || {};
          const fromIso = new Date(dailyCandles[0].t).toISOString().slice(0, 10);
          const toIso = new Date(dailyCandles[dailyCandles.length - 1].t).toISOString().slice(0, 10);
          const years = +((dailyCandles[dailyCandles.length - 1].t - dailyCandles[0].t) / (365.25 * 86400 * 1000)).toFixed(1);
          desk.decadeProof = {
            at: Date.now(),
            symbol: desk.symbol,
            tf: '1d',
            provider: dailyCandles.__provider || 'Live',
            bars: dailyCandles.length,
            fromDate: fromIso,
            toDate: toIso,
            years,
            returnPct: +(dm.returnPct || 0).toFixed(2),
            profitFactor: +(dm.profitFactor || 0).toFixed(2),
            maxDrawdownPct: +(dm.maxDrawdownPct || 0).toFixed(2),
            trades: dm.trades || 0,
            winRatePct: +((dm.winRate || 0) * 100).toFixed(1),
            passed: (dm.returnPct || 0) > 0 && (dm.profitFactor || 0) >= 1.05 && (dm.trades || 0) >= 10,
          };
        }
      } catch { /* non-blocking multi-decade proof */ }
    }

    // Cross-market depth: run the winning strategy + parameters over a whole
    // universe, so the team sees which stock (or coin) it actually works best on.
    const scanDue = opts.focus || !desk.universeScan || Date.now() - (desk.universeScan.at || 0) > 20 * 60_000;
    if (scanDue && winner?.params) {
      setAgent('backtest', {
        status: 'busy',
        task: `בודק את האסטרטגיה על פני סל נכסים · ${desk.short}`,
        progress: 75,
        thinking: 'מריץ את אותם פרמטרים על מניות/מטבעות נוספים ומדרג איפה האסטרטגיה עובדת הכי טוב',
      });
      try {
        const uni = await scanUniverse({
          symbols: scanUniverseFor(desk.symbol),
          tf: desk.tf,
          strategyId: candStrategyId,
          params: winner.params,
          cfg,
          limit: LIMITS[desk.tf] || 700,
          minTrades: Math.max(4, Math.round((gates.minTrades || 10) / 2)),
        });
        desk.universeScan = {
          at: Date.now(),
          tf: desk.tf,
          strategyId: candStrategyId,
          baseSymbol: desk.symbol,
          scanned: uni.scanned,
          ok: uni.ok,
          years: uni.years,
          rows: uni.rows,
          best: uni.best,
          worst: uni.worst,
        };
        if (uni.best) {
          store.log('info', 'איתי · בקטסט',
            `${desk.label}: ${uni.ok}/${uni.scanned} נכסים נבדקו לאורך ${uni.years} שנים · הכי טוב ${uni.best.symbol} (${uni.best.returnPct}% · PF ${uni.best.profitFactor} · ${uni.best.trades} עסקאות)`);
        } else {
          store.log('warn', 'איתי · בקטסט', `${desk.label}: סריקת הסל לא נמצאה רווחית באף נכס (${uni.ok}/${uni.scanned} תקפים)`);
        }
      } catch (err) {
        store.log('warn', 'איתי · בקטסט', `${desk.label}: סריקת הסל נכשלה · ${err.message}`);
      }
    }

    const prevReturn = desk.bestReturn;
    const threshold = s.promotionDelta;
    const hasVersion = desk.version != null;
    const robustEnough = assessment.robustness >= (s.minRobustness ?? 50);
    // Unlock stale high-water-mark trap: if the currently deployed version is failing gates or losing on current candles,
    // allow any healthy, Amir-verified OOS-positive replacement immediately.
    let incumbentBroken = false;
    if (hasVersion && desk.params && STRATEGIES[desk.strategyId]) {
      const curCheck = runBacktest(candles, desk.strategyId, desk.params, cfg);
      incumbentBroken = !passesGates(curCheck.metrics, gates).ok || curCheck.metrics.returnPct <= 0;
    }
    const beatsThreshold = desk.version == null
      || incumbentBroken
      || ev.oos.returnPct >= (prevReturn ?? ev.oos.returnPct) + threshold;
    // Trial lessons never publish: the search only measures the trial OOS delta.
    const publish = !trialUsed && !audit.vetoed && ev.oos.returnPct > 0 && robustEnough && beatsThreshold && proofOk;

    setAgent('risk', {
      status: 'busy',
      task: `בודק DD ${ev.full.maxDrawdownPct}% · PF ${ev.full.profitFactor}`,
      progress: 60,
      speech: `מגן על ההון · בודק Drawdown ${ev.full.maxDrawdownPct}% ו-Profit Factor ${ev.full.profitFactor}`, speechType: 'speak' });

    // A bot that already proved its current setup does NOT swap to unmeasured
    // parameters: publishing first is what made proven bots fall to "unproven" between
    // the publish and the next measurement. The candidate waits in the proof queue and
    // only replaces the parameters once its own measurement passes.
    const provenIncumbent = !!desk.params && !!desk.deepProof?.pass && measurementIsCurrent(desk);
    if (publish && provenIncumbent) {
      queuePendingProof(desk, {
        strategyId: candStrategyId,
        params: winner.params,
        version: desk.version ? `v1.${Number(desk.version.split('.')[1]) + 1}` : 'v1.0',
        source: 'cycle',
        oosReturn: ev.oos.returnPct,
        trades: ev.full.trades,
      });
      store.log('info', 'ליה · אופטימיזציה',
        `${desk.label}: מועמד ${candStrategyId} (OOS ${ev.oos.returnPct}%) נכנס לתור הוכחה — הפרמטרים המוכחים נשארים עד שהמדידה של המועמד תעבור`);
    } else if (publish) {
      const improvement = prevReturn == null ? null : +(ev.oos.returnPct - prevReturn).toFixed(2);
      const minor = desk.version ? Number(desk.version.split('.')[1]) + 1 : 0;
      desk.version = `v1.${minor}`;
      desk.params = winner.params;
      // These parameters come from the desk's own search, not from the research book, so the
      // provenance follows the parameters instead of leaving a stale leaderboard#id claim.
      desk.paramsSource = 'local-search';
      desk.strategyId = candStrategyId;
      desk.bestReturn = +ev.oos.returnPct.toFixed(2);
      desk.baselineReturn = desk.baselineReturn ?? +ev.oos.returnPct.toFixed(2);
      desk.metrics = ev.full;
      desk.oosMetrics = ev.oos;
      desk.isMetrics = ev.is;
      desk.equity = downsample(ev.curve.map((p) => p.v));
      desk.fitness = +winner.score.toFixed(2);
      desk.lastCandles = candles.length;
      desk.dataProvider = candles.__provider || null;
      // Parameters and the numbers that prove them are stamped in the same write.
      desk.metricsStamp = {
        at: Date.now(),
        paramsHash: paramsHash(candStrategyId, desk.params),
        strategyId: candStrategyId,
        symbol: desk.symbol,
        tf: desk.tf,
        bars: candles.length,
        from: candles[0].t,
        to: candles[candles.length - 1].t,
        provider: candles.__provider || null,
        trades: ev.full.trades,
        proofPass: !!desk.deepProof?.pass,
        source: 'cycle',
      };
      desk.proofStale = false;
      desk.staleReason = null;

      setAgent('dev', {
        status: 'busy',
        task: `אורז ${desk.version} ל־${s.platform}`,
        progress: 70,
        speech: `מייצא קוד לבוט ${desk.version} לפלטפורמה ${s.platform}`, speechType: 'speak' });
      const artifact = buildArtifact(desk, s.platform);
      desk.generatedCode = artifact.code;
      desk.artifactName = artifact.filename;
      desk.history.unshift({
        version: desk.version,
        at: Date.now(),
        strategyId: desk.strategyId,
        params: { ...desk.params },
        oosReturn: desk.oosMetrics.returnPct,
        isReturn: desk.isMetrics.returnPct,
        fullReturn: ev.full.returnPct,
        profitFactor: ev.full.profitFactor,
        trades: ev.full.trades,
        maxDrawdownPct: ev.full.maxDrawdownPct,
        platform: s.platform,
        filename: artifact.filename,
        bytes: artifact.code.length,
        improvement,
        robustness: assessment.robustness,
        auditScore: audit.score,
        regime: regime.label,
        note: improvement == null
          ? `גרסה ראשונה מאומתת (משטר: ${regime.label})`
          : `שיפור של ${improvement}% ב־OOS (משטר: ${regime.label})`,
      });
      if (desk.history.length > 40) desk.history.length = 40;
      state.stats.deployments = (state.stats.deployments || 0) + 1;

      store.log(
        'ok',
        'גיא · פיתוח',
        `${desk.label}: פורסמה ${desk.version} (${desk.strategyId}) · OOS ${ev.oos.returnPct}% · PF ${ev.full.profitFactor} · אימות אמיר ${audit.score}/100`,
      );
      recordVersionInDb(desk, ev, assessment).catch(() => {});

    } else if (!hasVersion && !trialUsed) {
      // Working hypothesis: keep the best candidate so the desk is measurable, but publish
      // nothing until out-of-sample turns positive AND Amir verifies truth.
      // A trial-lesson search skips this: trial params never become desk.params.
      desk.params = winner.params;
      desk.paramsSource = 'local-search';
      desk.strategyId = candStrategyId;
      desk.metrics = ev.full;
      desk.oosMetrics = ev.oos;
      desk.isMetrics = ev.is;
      desk.fitness = +winner.score.toFixed(2);
      desk.equity = downsample(ev.curve.map((p) => p.v));
      desk.lastCandles = candles.length;
      desk.metricsStamp = {
        at: Date.now(),
        paramsHash: paramsHash(candStrategyId, desk.params),
        strategyId: candStrategyId,
        symbol: desk.symbol,
        tf: desk.tf,
        bars: candles.length,
        from: candles[0].t,
        to: candles[candles.length - 1].t,
        provider: candles.__provider || null,
        trades: ev.full.trades,
        proofPass: !!desk.deepProof?.pass,
        source: 'cycle-hypothesis',
      };
      store.log('info', 'נועה · אנליסטית', `${desk.label}: נשמרת השערת עבודה (${desk.strategyId}) — ממתינים ל-OOS חיובי ולאישור אמיר`);
    } else {
      const current = runBacktest(candles, desk.strategyId, desk.params, cfg);
      // Not publishing: the deployed version keeps the evidence it was published
      // with (one measurement: metrics, curve, proof and stamp together). The fresh
      // check on today's bars is recorded separately instead of overwriting those
      // numbers with a different computation.
      desk.lastCheck = {
        at: Date.now(),
        bars: candles.length,
        to: candles[candles.length - 1].t,
        returnPct: current.metrics.returnPct,
        trades: current.metrics.trades,
        profitFactor: current.metrics.profitFactor,
        maxDrawdownPct: current.metrics.maxDrawdownPct,
        passes: passesGates(current.metrics, gates).ok,
      };
      desk.fitness = +winner.score.toFixed(2);
      desk.lastCandles = candles.length;
      if (desk.deepProof && !measurementIsCurrent(desk)) {
        desk.candidateProof = desk.deepProof;
      }
      desk.deepProof = incumbentEvidence.deepProof;
      desk.metricsStamp = incumbentEvidence.metricsStamp;
      if (!audit.vetoed) {
        store.log(
          'warn',
          'ליה · אופטימיזציה',
          `${desk.label}: המועמד הטוב (${candStrategyId}) השיג OOS ${ev.oos.returnPct}% · חוסן ${assessment.robustness}/100 — לא עומד בסף (שיפור ${threshold}% · חוסן ${s.minRobustness ?? 50})`,
        );
      }
    }

    // Stage 5 — measure the lesson: when a proven or trial lesson's bias shaped
    // this search, compare the new OOS result with the desk's previous one and
    // persist the outcome (state + ai_lessons_db). Only a hardened proven bar
    // (isLessonProven) keeps the bias active. A +0.2 on a negative base does not.
    if (measuredLessonIds.length && prevOosForLesson != null && ev?.oos?.returnPct != null) {
      const afterOos = +Number(ev.oos.returnPct).toFixed(2);
      const beforeOos = +Number(prevOosForLesson).toFixed(2);
      const oosTrades = Number(ev.oos?.trades ?? winner?.evaluation?.oosTrades ?? ev?.oosTrades ?? 0) || 0;
      for (const lessonId of measuredLessonIds) {
        const lesson = (state.aiLessons || []).find((l) => l.id === lessonId);
        if (!lesson) continue;
        const delta = +(afterOos - beforeOos).toFixed(2);
        const measurements = Number(lesson.outcome?.measurements || 0) + 1;
        const next = { oosBefore: beforeOos, oosAfter: afterOos, oosDelta: delta, oosTrades, measurements, at: Date.now() };
        next.improved = isLessonProven(next);
        lesson.outcome = next;
        layerLog('recordLessonOutcome', { lessonId, lesson, oosBefore: beforeOos, oosAfter: afterOos, oosTrades, measurements });
      }
    }

    // Every published or working measurement carries the three numbers the gate
    // reads: the execution model, buy-and-hold of the same asset, and the frozen
    // holdout. Without them a desk is blocked for a missing field, not for a bad edge.
    if (desk.metrics && desk.params) {
      try { attachGateEvidence(desk, candles, desk.strategyId, desk.params, cfg); } catch (err) {
        console.warn('[firm] gate evidence', desk.id, err?.message || err);
      }
    }

    // Promotion ladder, decided from the desk's own frozen parameters AND Amir's truth verification.
    const gateCheck = desk.metrics ? passesGates(desk.metrics, gates) : { ok: false };
    const oosPositive = (desk.oosMetrics?.returnPct ?? 0) > 0;
    const robustOk = (desk.assessment?.robustness ?? 0) >= (s.minRobustness ?? 50);
    const auditOk = !desk.lastAudit?.vetoed;
    // Stage 6 — the large-history gate blocks promotion into live when the tested
    // configuration failed its untouched OOS window. It now also applies to live
    // desks (no live-desk skip): a live desk whose current strategy fails the gate
    // is demoted by the live branch below. The stored verdict names its strategy so
    // a stale verdict can never be read as belonging to a different configuration.
    let historyGate = { ok: true, tested: false };
    try {
      if (typeof process !== 'undefined' && process.versions?.node) {
        historyGate = strictBacktestGateVerdict(await getBacktestGateVerdict({ symbol: desk.symbol, tf: desk.tf, strategyId: desk.strategyId }));
      }
    } catch { /* missing gate evidence never blocks */ }
    const gateRecordedAt = Date.now();
    desk.backtestGate = { ...historyGate, strategyId: desk.strategyId, symbol: desk.symbol, tf: desk.tf, recordedAt: gateRecordedAt };
    // One gate for every promotion: strict next-bar execution, net return above
    // buy-and-hold of the same asset, positive frozen holdout, proof and audit.
    const promotion = promotionGate({
      metrics: desk.metrics,
      benchmark: desk.benchmark,
      frozenHoldout: desk.frozenHoldout,
      executionModel: desk.executionModel || desk.metricsStamp?.executionModel || desk.metrics?.executionModel,
      proofOk,
      auditOk,
      gatesOk: gateCheck.ok,
      backtestGateOk: historyGate.ok,
      backtestGateReason: historyGate.reason || null,
      reasons: gateCheck.reasons || [],
    });
    desk.promotion = { ...promotion, at: Date.now() };
    const canPromote = promotion.ok && oosPositive && robustOk;
    if (desk.status === 'live') {
      if (!canPromote) {
        desk.status = 'optimizing';
        desk.dryRunCycles = 0;
        desk.openTrade = null;
        desk.lastDemotion = { at: gateRecordedAt, reason: `Stage 6 gate failed: ${historyGate.reason || (promotion.blockers || []).join(' · ') || 'gate failed'}`, strategyId: desk.strategyId, gate: { testedAt: historyGate.testedAt, oosReturnPct: historyGate.oosReturnPct, oosPf: historyGate.oosPf, oosTrades: historyGate.oosTrades, oosMaxDdPct: historyGate.oosMaxDdPct, doubleCostReturnPct: historyGate.doubleCostReturnPct, bars: historyGate.bars } };
        store.log('warn', !auditOk ? 'אמיר · ביקורת אמת' : 'דניאל · סיכונים',
          `${desk.label}: ${!auditOk ? 'נחסם בביקורת אמת' : `המדדים ירדו מתחת לשער הקידום (${(promotion.blockers || []).slice(0, 2).join(' · ') || 'לא עבר'})`} — חזרה לכיול וסגירת פוזיציית הנייר`);
      }
    } else if (desk.version && canPromote) {
      // A dry-run cycle is evidence only when NEW market data has arrived. Three
      // identical cycles on the same bars used to count as three proofs and went
      // live within seconds; now each cycle must contain a bar the previous one
      // could not have seen.
      const lastBarT = candles[candles.length - 1]?.t || 0;
      if (desk.dryRunLastBarT && lastBarT <= desk.dryRunLastBarT) {
        desk.status = 'dry-run';
      } else {
        desk.dryRunLastBarT = lastBarT;
        desk.dryRunCycles = (desk.dryRunCycles || 0) + 1;
        desk.status = 'dry-run';
        setAgent('exec', { status: 'busy', task: `dry-run ${desk.dryRunCycles}/3 · ${desk.version}`, progress: 80, speech: `מריצת dry-run למחזור ${desk.dryRunCycles}/3 לפני אישור מסחר חי על נייר`, speechType: 'speak' });
        store.log('info', 'תמר · ביצוע', `${desk.label}: dry-run ${desk.dryRunCycles}/3 · ${desk.version} (נר חדש ${new Date(lastBarT).toISOString().slice(0, 16)})`);
      }
      if (desk.dryRunCycles >= 3) {
        desk.status = 'live';
        desk.liveSince = Date.now();
        syncLiveLabel(desk);
        store.log('ok', 'אוריה · CIO', `${desk.label}: אושרה הרצה חיה על נייר (מאומתת אמיר ${audit.score}/100, הוכחה מעמיקה על ${desk.deepProof?.bars || 0} נרות) · ${desk.version}`);
      }
    } else {
      desk.status = desk.metrics ? 'optimizing' : 'research';
      desk.dryRunCycles = 0;
      desk.dryRunLastBarT = 0;
    }

    setAgent('cio', {
      status: 'busy',
      task: publish ? `מאשר ${desk.version} ומקצה הון` : (audit.vetoed ? 'מכבד וטו של אמיר · ממתין לאימות' : 'מעדיף להמתין לשיפור מובהק'),
      progress: 90,
      speech: publish ? `מאשר ${desk.version} ומקצה הון לשולחן ${desk.label}` : (audit.vetoed ? `אמיר חסם קידום ב-${desk.label} — חוזרים לכיול על נתוני אמת` : 'מעדיף להמתין לשיפור מובהק לפני קידום גרסה'), speechType: 'speak' });
    if (aiPlan) {
      desk.aiPlan = { ...aiPlan, consumed: true, appliedAt: Date.now() };
    }

    // The book owns a research desk's parameters: whatever the cycle's own search published, the
    // desk ends the cycle on the current winning parameters, so "the bots run the book" holds
    // between cycles instead of only for the seconds right after an adoption.
    if (desk.status !== 'live') {
      try { await adoptResearchParams(desk); } catch { /* keep what the cycle produced */ }
    }

    idleAgents();
    liveEmit(true);
    recordCycleInDb({
      deskId: desk.id,
      tf: desk.tf,
      strategyId: desk.strategyId,
      ok: true,
      published: publish,
      version: desk.version,
      oosReturn: ev.oos?.returnPct ?? null,
      robustness: assessment?.robustness ?? null,
      aiProvider: state.aiDirector?.source || null,
      aiModel: state.aiDirector?.model || null,
    }).catch(() => {});
    scheduleDatabasePush();
    return { ok: true, published: publish, evaluation: ev };
  } catch (err) {
    console.error('[firm] cycle failed', err);
    desk.status = desk.status === 'live' ? 'live' : 'research';
    store.log('bad', 'מערך הסוכנים', `${desk.label}: המחזור נכשל — ${err.message}`);
    idleAgents();
    liveEmit(true);
    return { ok: false, error: err.message };
  }
}

// --- live paper execution -------------------------------------------------

// Paper close guard: only a positive real price can settle. Callers pass prices
// derived from realClosePrice/realLastPrice or a fresh real candle; this guard
// is the last defense so no placeholder ever reaches the book.
function guardClosePrice(price) {
  const p = Number(price);
  return Number.isFinite(p) && p > 0 ? p : 0;
}

// Hub closes (main_50k + desk book) are written to firm_trades so the ledger keeps full history.
function recordHubCloses(desk, closes, reason) {
  for (const c of closes || []) {
    if (!c?.ok) continue;
    recordTradeInDb({
      id: `hub_${c.bookId || 'book'}_${desk?.id || 'desk'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      deskId: desk?.id || c.deskId || null,
      symbol: c.symbol || desk?.symbol,
      side: Number(c.dir) > 0 ? 'SELL' : 'COVER',
      dir: Number(c.dir) || 1,
      price: c.fill,
      quantity: c.qty,
      pct: c.pct != null ? +Number(c.pct).toFixed(3) : null,
      fee: c.fee || 0,
      reason: `hub_close:${c.bookId || 'book'}:${reason}`,
      at: Date.now(),
    }).catch(() => {});
  }
}

export async function closePaperTrade(desk, price, reason, marketPrice = price) {
  const guarded = guardClosePrice(price);
  if (!(guarded > 0)) {
    store.log('warn', 'תמר · ביצוע', `${desk.label}: סגירה בוטלה — אין מחיר שוק אמיתי (לא סוגרים ב-placeholder)`);
    return null;
  }
  price = guarded;
  const t = desk.openTrade;
  if (!t) return;
  const pct = t.dir > 0 ? ((price - t.entry) / t.entry) * 100 : ((t.entry - price) / t.entry) * 100;
  const sized = pct * (t.sizeFactor || 1);
  desk.livePnl = +(desk.livePnl + sized).toFixed(3);
  desk.liveTrades.unshift({
    at: Date.now(), dir: t.dir, entry: +t.entry.toFixed(4), exit: +price.toFixed(4),
    pct: +sized.toFixed(3), reason, bars: 0,
  });
  if (desk.liveTrades.length > 100) desk.liveTrades.length = 100;

  // סגירה בתיק הנייר המשותף + Binance Testnet אם הוגדרו מפתחות
  const pf = ensurePaperPortfolio();
  if (!pf.isActive) pf.activate({ reason: 'מסחר נייר פעיל' });
  const qty = t.binanceQuantity || t.quantity || 0;
  let sellRes = null;
  if (qty > 0) {
    // Close only this desk's own position — never another desk's quantity on the same symbol.
    const own = pf.findPosition(desk.symbol, { deskId: desk.id });
    if (own.pos && Math.abs(Number(own.pos.quantity)) > 0) {
      sellRes = pf.sell({
        symbol: desk.symbol,
        price,
        quantity: Math.min(qty, Math.abs(Number(own.pos.quantity))),
        timestamp: Date.now(),
        isTaker: true,
        deskId: desk.id,
        reason,
        key: own.key,
      });
    }
  }
  desk.openTrade = null;
  let hubCloses = [];
  try { hubCloses = hubOnDeskClose(store.state, desk, price, reason, marketPrice) || []; } catch {}
  recordHubCloses(desk, hubCloses, reason);
  savePaperPortfolio();
  store.save(true);

  if (binanceClient && binanceClient.apiKey && binanceClient.apiSecret && t.binanceOrderId) {
    try {
      const side = t.dir > 0 ? 'SELL' : 'BUY';
      await binanceClient.createMarketOrder({
        symbol: desk.symbol,
        side,
        quantity: qty,
      });
      store.log('info', 'תמר · ביצוע',
        `${desk.label}: פקודת סגירה בוצעה ב-Binance Testnet · ${side} ${qty}`);
    } catch (err) {
      console.warn('[firm] binance close failed', desk.id, err.message);
    }
  }

  if (sized < 0 || reason === 'stop') {
    const tfMs = tfToMs(desk.tf);
    desk.cooldownUntil = Date.now() + Math.max(tfMs * 2, 45 * 60 * 1000);
    store.log('warn', 'דניאל · סיכונים',
      `${desk.label}: נכנס לצינון לאחר הפסד (${sized.toFixed(2)}%) למניעת שחיקת עמלות וכניסות כפולות`);
  }

  store.log(sized >= 0 ? 'ok' : 'warn', 'תמר · ביצוע',
    `${desk.label}: סגירת פוזיציית נייר ${t.dir > 0 ? 'לונג' : 'שורט'} · ${sized.toFixed(2)}% (${reason})`);
  recordTradeInDb({
    id: sellRes?.trade?.id,
    deskId: desk.id,
    symbol: desk.symbol,
    side: t.dir > 0 ? 'SELL' : 'COVER',
    dir: t.dir,
    price,
    quantity: qty,
    pct: +sized.toFixed(3),
    fee: sellRes?.trade?.fee || 0,
    tax: sellRes?.tax || 0,
    reason,
    at: Date.now(),
  }).catch(() => {});
  pushStateToDatabase(store.state).catch(() => {});
}

export async function analyzeManualClose(deskId) {
  const desk = store.state.desks.find((d) => d.id === deskId);
  if (!desk || !desk.openTrade) return { ok: false, error: 'אין פוזיציה פתוחה' };
  let price = realLastPrice(desk.symbol);
  try {
    const candles = await getCandles(desk.symbol, desk.tf, { limit: 120 });
    if (!price && candles && !candles.__synthetic && candles.length) price = candles[candles.length - 1].c;
    if (!price) return { ok: false, error: 'אין מחיר שוק אמיתי — לא מוצע מחיר placeholder לניתוח הסגירה' };
    let desired = 0;
    if (desk.strategyId && desk.params && STRATEGIES[desk.strategyId]) {
      const pos = buildSignals(desk.strategyId, candles, desk.params);
      desired = pos[pos.length - 1] || 0;
    }
    const t = desk.openTrade;
    const pnlPct = t.dir > 0 ? ((price - t.entry) / t.entry) * 100 : ((t.entry - price) / t.entry) * 100;
    const contradicts = desired === t.dir && desired !== 0;
    const reasons = [];
    if (contradicts) {
      reasons.push(`לפי האסטרטגיה (${STRATEGIES[desk.strategyId]?.label || desk.strategyId || 'נוכחית'}) האות הנוכחי עדיין תומך בכיוון ${t.dir > 0 ? 'לונג' : 'שורט'}. יציאה מוקדמת עלולה לפספס המשך מהלך שהאסטרטגיה מנסה ללכוד.`);
    }
    if (t.target != null && ((t.dir > 0 && price < t.target) || (t.dir < 0 && price > t.target))) {
      reasons.push(`יעד הרווח (${t.target.toFixed(2)}) עדיין לא הושג — המתנה מאפשרת לאסטרטגיה לממש את יחס סיכון/סיכוי שתוכנן.`);
    }
    if (t.stop != null && ((t.dir > 0 && price > t.stop) || (t.dir < 0 && price < t.stop))) {
      reasons.push(`סטופ ההפסד (${t.stop.toFixed(2)}) לא הופעל — ניהול הסיכון המקורי עדיין מגן על הפוזיציה.`);
    }
    if (pnlPct < 0) {
      reasons.push(`הפוזיציה כרגע בהפסד (${pnlPct.toFixed(2)}%). סגירה עכשיו תקבע הפסד; לפי רוב האסטרטגיות עדיף לתת לסטופ/אות היציאה לנהל את העסקה אלא אם השתנו התנאים.`);
    } else {
      reasons.push(`הפוזיציה כרגע ברווח (${pnlPct.toFixed(2)}%). סגירה מוקדמת עשויה להקטין רווח אם המהלך עוד לא הגיע ליעד או לאות יציאה של האסטרטגיה.`);
    }
    return { ok: true, desk, price, pnlPct, contradicts, desired, reasons };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Real close price only: a fresh non-synthetic quote, or the close of a fresh real candle.
// A placeholder base price (68000 / 3400 / 225 / 100 ...) must never settle a trade.
export async function realClosePrice(symbol, tf = '1h', { fetchCandles = getCandles } = {}) {
  const q = realLastPrice(symbol);
  if (q > 0) return q;
  try {
    const span = tfToMs(tf || '1h');
    const candles = await fetchCandles(symbol, tf || '1h', { limit: 5 });
    if (Array.isArray(candles) && !candles.__synthetic && candles.length) {
      const last = candles[candles.length - 1];
      const px = Number(last?.c);
      const age = Date.now() - Number(last?.t || 0);
      if (px > 0 && age >= 0 && age <= span * 3) return px;
    }
  } catch { /* no real price available */ }
  return 0;
}

export async function manualCloseDesk(deskId, reason = 'manual') {
  const desk = store.state.desks.find((d) => d.id === deskId);
  if (!desk || !desk.openTrade) return { ok: false, error: 'אין פוזיציה פתוחה' };
  const price = await realClosePrice(desk.symbol, desk.tf);
  if (!(price > 0)) return { ok: false, error: 'אין מחיר שוק אמיתי זמין — הסגירה בוטלה (לא סוגרים במחיר placeholder)' };
  await closePaperTrade(desk, price, reason);
  store.save(true);
  store.emit();
  return { ok: true, price };
}

export async function refreshTechnicals({ force = false } = {}) {
  for (const desk of store.state.desks) {
    const age = Date.now() - (desk.technical?.at || 0);
    if (!force && age < 4 * 60 * 1000) continue;
    try {
      const candles = await getCandles(desk.symbol, desk.tf, { limit: 320 });
      const ta = analyze(candles);
      if (ta) desk.technical = ta;
    } catch (err) {
      console.warn('[ta] desk failed', desk.id, err.message);
    }
  }
  store.save();
  store.emit();
}

/**
 * Paper book reconciliation. A position whose desk no longer holds an open trade
 * (paused, demoted, re-measured) used to keep its cash locked forever, so the book
 * filled up and stopped opening trades. This closes those orphan positions at the
 * last real price and releases the cash.
 */
let reconcileRunning = false;

export async function reconcilePaperBook() {
  if (reconcileRunning) return { closed: 0, cleared: 0, skipped: 0, busy: true };
  reconcileRunning = true;
  try {
    const pf = ensurePaperPortfolio();
    if (!pf || !pf.isActive) return { closed: 0, cleared: 0, skipped: 0 };
    // On the server, quotes come from the REST loop started here; without them the
    // quote-gated closes can never run and positions pile up as orphans.
    try {
      if (typeof process !== 'undefined' && process.versions?.node) startMarketFeed();
    } catch { /* non-fatal */ }
    const state = store.state;
    let closed = 0;
    let cleared = 0;
    let skipped = 0;
    let migratedKeys = 0;
    // Legacy bare-symbol keys migrate to symbol@deskId here, not only at rehydrate:
    // state can arrive from the cloud mirror, which may carry the bare form.
    for (const [key, pos] of Object.entries(pf.positions || {})) {
      const sym = pos?.symbol || String(key).split('@')[0];
      if (String(key) === sym && pos?.deskId) {
        const target = positionKey(sym, pos.deskId);
        delete pf.positions[key];
        pf.positions[target] = pos;
        migratedKeys += 1;
      }
    }
    if (migratedKeys) { savePaperPortfolio(); store.save(true); }

    for (const [posKey, pos] of Object.entries(pf.positions || {})) {
      const qty = Math.abs(Number(pos?.quantity) || 0);
      if (!(qty > 0)) continue;
      const symbol = positionSymbol(posKey, pos);
      const deskId = pos.deskId || null;
      const desk = deskId ? (state.desks || []).find((d) => d.id === deskId) : null;
      const owner = deskId
        ? (desk && desk.openTrade && desk.symbol === symbol)
        : (state.desks || []).some((d) => d.openTrade && d.symbol === symbol);
      if (owner) continue;
      // Real price only. With no fresh real quote/candle the position stays open
      // until one exists — a placeholder price is never allowed to realise P&L.
      const price = await realClosePrice(symbol, desk?.tf || '1h');
      if (!(price > 0)) {
        skipped += 1;
        store.log('warn', 'דניאל · סיכונים',
          `${symbol}: פוזיציית נייר ללא דסק מחזיק לא נסגרה — אין מחיר שוק אמיתי ועדכני`);
        continue;
      }
      const dir = (Number(pos.dir) || 1) < 0 ? -1 : 1;
      const res = pf.sell({
        symbol,
        price,
        quantity: qty,
        timestamp: Date.now(),
        isTaker: true,
        deskId,
        reason: 'orphan_reconcile',
        key: posKey,
      });
      if (!res?.success) continue;
      closed += 1;
      if (desk) {
        try { recordHubCloses(desk, hubOnDeskClose(state, desk, price, 'orphan_reconcile', price) || [], 'orphan_reconcile'); } catch {}
      }
      const t = res.trade || {};
      const entryPx = Number(pos.averageEntryPrice) || 0;
      const pct = entryPx > 0 ? +((dir * (price - entryPx) / entryPx) * 100).toFixed(3) : 0;
      recordTradeInDb({
        id: t.id,
        deskId: deskId || desk?.id || null,
        symbol,
        side: dir > 0 ? 'SELL' : 'COVER',
        dir,
        price,
        quantity: qty,
        pct,
        fee: t.fee || 0,
        tax: t.tax || 0,
        reason: 'orphan_reconcile',
        at: Date.now(),
      }).catch(() => {});
      store.log('warn', 'תמר · ביצוע',
        `${symbol}: פוזיציית נייר של ${deskId || 'ללא דסק'} ללא טרייד פתוח נסגרה במחיר אמיתי ${price} (${qty})`);
    }

    for (const desk of state.desks || []) {
      if (!desk.openTrade) continue;
      const own = pf.findPosition(desk.symbol, { deskId: desk.id });
      if (!own.pos || !(Math.abs(Number(own.pos.quantity)) > 0)) {
        desk.openTrade = null;
        cleared += 1;
      }
    }

    if (closed || cleared) {
      savePaperPortfolio();
      store.save(true);
      pushStateToDatabase(store.state).catch(() => {});
    }
    return { closed, cleared, skipped, migratedKeys };
  } finally {
    reconcileRunning = false;
  }
}

/** Hub-open gate: a desk may only carry openTrade when hubOnDeskOpen actually
 * opened a book position (main or desk book). A blocked hub open (e.g.
 * cost-to-risk, missing-protection, ineligible) must leave the desk flat —
 * otherwise the close path fabricates orphan_reconcile closes for trades
 * that never opened. */
export function resolveHubOpen(hubRes) {
  const authRes = hubRes?.mainRes?.ok ? hubRes.mainRes : (hubRes?.deskRes?.ok ? hubRes.deskRes : null);
  return { ok: !!authRes, authRes, reason: authRes ? null : (hubRes?.mainRes?.reason || hubRes?.deskRes?.reason || hubRes?.reason || 'hub-open-failed') };
}

export function setDeskOpenTradeOnHubSuccess(desk, hubRes, trade) {
  const r = resolveHubOpen(hubRes);
  if (!r.ok) {
    if (desk) desk.openTrade = null;
    return { ok: false, reason: r.reason };
  }
  if (desk) desk.openTrade = trade;
  return { ok: true, authRes: r.authRes };
}

export async function tickLive() {
  bootstrapBooks(store.state);
  try { await reconcilePaperBook(); } catch (err) { console.warn('[firm] paper reconcile', err?.message || err); }
  const live = store.state.desks.filter((d) => d.status === 'live');
  const s = store.state.settings;
  const livePrices = {};
  const pf = ensurePaperPortfolio();
  let tradeChanged = false;
  let riskEvaluated = false;

  for (const desk of live) {
    try {
      if (enforceTradableTf(desk)) continue;
      const candles = await getCandles(desk.symbol, desk.tf, { limit: 320 });
      if (candles.__synthetic) continue;
      const candlePrice = Number(candles[candles.length - 1]?.c);
      // A live bench always prices from a fresh real quote first; a candle is used
      // only when it agrees with the quote, otherwise this desk skips for the tick.
      const quote = realLastPrice(desk.symbol, { maxAgeMs: 60 * 1000 });
      const price = quote > 0 ? quote : candlePrice > 0 ? candlePrice : 0;
      if (quote > 0 && candlePrice > 0 && Math.abs(quote / candlePrice - 1) > 0.05) continue;
      if (!(price > 0)) {
        desk.lastSkip = { at: Date.now(), reason: 'no-fresh-price' };
        layerLog('logSignal', { deskId: desk.id, symbol: desk.symbol, tf: desk.tf, strategyId: desk.strategyId, dir: 0, price, ts: 0, context: { source: 'tickLive', skipped: 'no-fresh-price' } });
        continue;
      }
      livePrices[desk.symbol] = price;
      try { hubMark(store.state, desk.symbol, price); } catch {}
      if (!desk.strategyId || !desk.params) continue;
      const desired = buildSignals(desk.strategyId, candles, desk.params);
      const dir = desired[desired.length - 1] || 0;
      const atrSeries = atr(candles, 14).filter((v) => v != null);
      const a = atrSeries[atrSeries.length - 1] || price * 0.01;
      const stopMult = Number(desk.params.atrStop) || 2;
      const rr = Number(desk.params.rr) || 2;

      // Layer log: one signal row per bar/direction for every desk that gets checked
      // (signals layer) — independent of whether an entry branch later runs.
      const sigKey = `${dir}|${candles[candles.length - 1]?.t || 0}`;
      if (desk._lastSignalKey !== sigKey) {
        desk._lastSignalKey = sigKey;
        layerLog('logSignal', { deskId: desk.id, symbol: desk.symbol, tf: desk.tf, strategyId: desk.strategyId, dir, price, ts: candles[candles.length - 1]?.t || Date.now(), context: { source: 'tickLive' } });
      }

      if (desk.openTrade) {
        const t = desk.openTrade;
        const hitStop = t.dir > 0 ? price <= t.stop : price >= t.stop;
        const hitTarget = t.dir > 0 ? price >= t.target : price <= t.target;
        const isReversal = dir !== 0 && dir !== t.dir;
        const tfDuration = tfToMs(desk.tf);
        const timeInTrade = Date.now() - (t.at || 0);
        // Only exit on neutral (dir === 0) if at least 2 full bars elapsed in the trade
        // Prevents premature signal exits on candle ticks right after entry!
        const minHold = Math.max(2, resolveFilters().minHoldBars || 0);
        const canExitOnNeutral = dir === 0 && timeInTrade >= tfDuration * minHold;

        if (hitStop) {
          const stopFill = t.dir > 0 ? Math.min(t.stop, price) : Math.max(t.stop, price);
          await closePaperTrade(desk, stopFill, t.trailed ? 'trail' : 'stop', price);
          tradeChanged = true;
        } else if (hitTarget) {
          await closePaperTrade(desk, t.target, 'target', price);
          tradeChanged = true;
        } else if (isReversal) {
          await closePaperTrade(desk, price, 'reverse_signal', price);
          tradeChanged = true;
        } else if (canExitOnNeutral) {
          await closePaperTrade(desk, price, 'signal', price);
          tradeChanged = true;
        } else {
          // Mirror empirically validated breakeven (1.4R) + Chandelier ATR trailing (2.0R)
          const initDist = t.stopDist || Math.abs(t.entry - t.stop) || a * stopMult;
          t.stopDist = initDist;
          if (t.dir > 0) {
            t.peak = Math.max(t.peak || t.entry, price);
            const gain = t.peak - t.entry;
            if (gain >= initDist * 2.0 && a > 0) {
              const trail = t.peak - Math.max(a * 1.6, initDist * 0.9);
              if (trail > t.stop) { t.stop = trail; t.trailed = true; }
            } else if (gain >= initDist * 1.4) {
              const be = t.entry + initDist * 0.15;
              if (be > t.stop) { t.stop = be; t.trailed = true; }
            }
          } else {
            t.peak = Math.min(t.peak || t.entry, price);
            const gain = t.entry - t.peak;
            if (gain >= initDist * 2.0 && a > 0) {
              const trail = t.peak + Math.max(a * 1.6, initDist * 0.9);
              if (trail < t.stop) { t.stop = trail; t.trailed = true; }
            } else if (gain >= initDist * 1.4) {
              const be = t.entry - initDist * 0.15;
              if (be < t.stop) { t.stop = be; t.trailed = true; }
            }
          }
          const pct = t.dir > 0 ? ((price - t.entry) / t.entry) * 100 : ((t.entry - price) / t.entry) * 100;
          desk.openTrade.markPct = +pct.toFixed(3);
        }
      } else if (dir !== 0 && s.autopilot) {
        // Cooldown check: prevent immediate re-entry after taking a loss
        if (desk.cooldownUntil && Date.now() < desk.cooldownUntil) {
          continue;
        }

        // Institutional Trend Regime Filter:
        // Block deep counter-macro entries while respecting self-gated Gann Pro & mean-reversion engines
        const closes = candles.map((c) => c.c);
        const emaFast = ema(closes, 50);
        const emaSlow = ema(closes, Math.min(200, Math.floor(closes.length * 0.75)));
        const ef = emaFast[emaFast.length - 1];
        const es = emaSlow[emaSlow.length - 1];
        const selfGated = desk.strategyId === 'rsi_reversion' || desk.strategyId === 'mean_reversion_z' || desk.strategyId === 'gann_pro_confluence';

        if (!selfGated && ef != null && es != null) {
          if (dir > 0 && price < es * 0.985 && ef < es) continue;
          if (dir < 0 && price > es * 1.015 && ef > es) continue;
        }

        // Strict Positive Expectancy: Enforce minimum Risk:Reward of at least 1.8 to 2.4
        const rawStopMult = Number(desk.params.atrStop) || 2;
        const rr = Math.max(1.8, Number(desk.params.rr) || 2.4);

        // Volatility-aware Stop Distance Cap (crypto swing needs 5.5%-8.5%, equities 4%-6.5%)
        const isCrypto = /(USDT|USDC|USD-PERP)$/i.test(String(desk.symbol || ''));
        const maxStopPct = isCrypto
          ? (desk.tf === '4h' ? 0.055 : 0.085)
          : (desk.tf === '4h' ? 0.04 : 0.065);
        const maxStopDist = price * maxStopPct;
        const stopDist = Math.min(rawStopMult * a, maxStopDist);

        // Signal already logged above (one row per bar/direction).

        // Central risk engine (stage 3): kill switch, drawdown stop, daily loss,
        // exposure caps and risk-based sizing all run before any paper entry.
        // Baseline is the active main_50k paper book, never the archived $100k book.
        const riskBook = riskPortfolioForState(store.state, livePrices) || { pf, marks: livePrices };
        const riskMarks = { ...(riskBook.marks || {}), ...livePrices };
        const risk = evaluateTradeRisk({
          state: store.state, pf: riskBook.pf, symbol: desk.symbol, dir, price,
          stopDist, riskPerTrade: desk.riskPerTrade || s.riskPerTrade, livePrices: riskMarks,
        });
        riskEvaluated = true;
        if (!risk.allow) {
          if (desk.lastRiskBlock?.code !== risk.code) {
            desk.lastRiskBlock = { at: Date.now(), code: risk.code, reason: risk.reason };
            store.log('info', 'דניאל · סיכונים', `${desk.label}: כניסה נחסמה — ${risk.reason}`);
          }
          layerLog('logRisk', { deskId: desk.id, symbol: desk.symbol, decision: { ...risk, baselineBook: riskBook.bookId || 'main_50k', price } });
          continue;
        }
        desk.lastRiskBlock = null;
        layerLog('logRisk', { deskId: desk.id, symbol: desk.symbol, decision: { ...risk, baselineBook: riskBook.bookId || 'main_50k', price } });

        let binanceOrderId = null;
        let binanceQuantity = Number(risk.quantity.toFixed(6));
        if (!pf.isActive) pf.activate({ reason: `פתיחת עסקת נייר על ${desk.label}` });

        // Execute on the SAME book that evaluateTradeRisk sized against (main_50k via hubOnDeskOpen)
        // so legacy paperPortfolio ($2.3k cash) never rejects a valid main_50k ($31.3k cash) entry.
        let buyRes = null;
        let hubRes = null;
        const barTs = candles[candles.length - 1]?.t || Date.now();
        if (riskBook.bookId === 'main_50k') {
          try { hubRes = hubOnDeskOpen(store.state, desk, { price, dir, stopDist, rr, trendRef: es }); } catch {}
          const authRes = hubRes?.mainRes?.ok ? hubRes.mainRes : (hubRes?.deskRes?.ok ? hubRes.deskRes : null);
          const execQty = Number(authRes?.qty || binanceQuantity || 0);
          const execPrice = Number(authRes?.fill || price);
          const execOk = !!authRes?.ok;
          binanceQuantity = +execQty.toFixed(6);
          if (execOk && pf.cash >= 25 && execPrice > 0) {
            const legacyCapQty = +Math.min(execQty, (pf.cash * 0.95) / (execPrice * (1 + (pf.takerFee || 0.001)))).toFixed(6);
            if (legacyCapQty * execPrice >= 25) {
              buyRes = pf.buy({
                symbol: desk.symbol,
                price: execPrice,
                quantity: legacyCapQty,
                timestamp: Date.now(),
                isTaker: true,
                dir,
                deskId: desk.id,
                reason: 'open_paper',
                // The desk's own strategy-built levels (its stop distance + R multiple).
                stopLoss: dir > 0 ? execPrice - stopDist : execPrice + stopDist,
                takeProfit: dir > 0 ? execPrice + stopDist * rr : execPrice - stopDist * rr,
              });
            }
          }
          savePaperPortfolio();
          tradeChanged = true;
          layerLog('logOrder', {
            intentId: `open:${desk.id}:${barTs}:${dir}`,
            deskId: desk.id,
            symbol: desk.symbol,
            side: dir > 0 ? 'buy' : 'sell',
            qty: binanceQuantity,
            price: execPrice,
            status: execOk ? 'filled' : 'rejected',
            broker: 'paper',
            payload: { dir, strategyId: desk.strategyId, book: hubRes?.mainRes?.ok ? 'main_50k' : 'desk_book', reason: hubRes?.mainRes?.reason || null },
          });
        } else if (binanceQuantity > 0 && price > 0) {
          const paperQty = binanceQuantity;
          if (paperQty > 0) {
            buyRes = pf.buy({
              symbol: desk.symbol,
              price,
              quantity: paperQty,
              timestamp: Date.now(),
              isTaker: true,
              dir,
              deskId: desk.id,
              reason: 'open_paper',
              // The desk's own strategy-built levels (its stop distance + R multiple).
              stopLoss: dir > 0 ? price - stopDist : price + stopDist,
              takeProfit: dir > 0 ? price + stopDist * rr : price - stopDist * rr,
            });
            binanceQuantity = +paperQty.toFixed(6);
            savePaperPortfolio();
            tradeChanged = true;
            layerLog('logOrder', { intentId: `open:${desk.id}:${barTs}:${dir}`, deskId: desk.id, symbol: desk.symbol, side: dir > 0 ? 'buy' : 'sell', qty: paperQty, price, status: buyRes?.success === false ? 'rejected' : 'filled', broker: 'paper', payload: { dir, strategyId: desk.strategyId, book: 'paperPortfolio' } });
          }
          try { hubRes = hubOnDeskOpen(store.state, desk, { price, dir, stopDist, rr, trendRef: es }); } catch (e) { hubRes = { deskRes: { ok: false, reason: e?.message || 'hub-open-error' }, mainRes: null }; }
        }

        // ביצוע פקודה אמת ב-Binance Testnet אם מוגדרו מפתחות API
        if (resolveHubOpen(hubRes).ok && binanceClient && binanceClient.apiKey && binanceClient.apiSecret && binanceQuantity > 0) {
          try {
            const side = dir > 0 ? 'BUY' : 'SELL';
            const order = await binanceClient.createMarketOrder({
              symbol: desk.symbol,
              side,
              quantity: Number(binanceQuantity).toFixed(6),
            });
            binanceOrderId = order.orderId || null;
            binanceQuantity = Number(order.executedQty || binanceQuantity);
            store.log('info', 'תמר · ביצוע',
              `${desk.label}: פקודת קנייה בוצעה ב-Binance Testnet · ${side} ${binanceQuantity} @ ${price.toFixed(2)}`);
          } catch (err) {
            console.warn('[firm] binance open failed', desk.id, err.message);
          }
        }

        // Gate: openTrade is set ONLY when the hub open actually succeeded.
        // On failure the desk stays flat, the block reason is logged, and no
        // trade record is written — so no close can ever be emitted for a
        // trade that never opened (no fabricated orphan_reconcile closes).
        const gate = setDeskOpenTradeOnHubSuccess(desk, hubRes, {
          dir,
          entry: price,
          stop: dir > 0 ? price - stopDist : price + stopDist,
          target: dir > 0 ? price + stopDist * rr : price - stopDist * rr,
          at: Date.now(),
          sizeFactor: Math.min(1, s.riskPerTrade / 0.015),
          markPct: 0,
          quantity: binanceQuantity,
          binanceOrderId,
          binanceQuantity,
        });
        if (!gate.ok) {
          desk.lastHubBlock = { at: Date.now(), reason: gate.reason };
          console.warn('[firm] hub open blocked, desk stays flat', desk.id, gate.reason);
          store.log('warn', 'דניאל · סיכונים', `${desk.label}: פתיחה נחסמה ב-hub — ${gate.reason}`);
          layerLog('logOrder', { intentId: `open:${desk.id}:${barTs}:${dir}`, deskId: desk.id, symbol: desk.symbol, side: dir > 0 ? 'buy' : 'sell', qty: 0, price, status: 'rejected', broker: 'paper', payload: { dir, strategyId: desk.strategyId, reason: gate.reason, hubBlocked: true } });
          savePaperPortfolio();
          store.save(true);
          continue;
        }
        desk.lastHubBlock = null;
        savePaperPortfolio();
        store.save(true);
        recordTradeInDb({
          id: buyRes?.trade?.id,
          deskId: desk.id,
          symbol: desk.symbol,
          side: dir > 0 ? 'BUY' : 'SHORT',
          dir,
          price,
          quantity: binanceQuantity,
          fee: buyRes?.trade?.fee || 0,
          reason: 'open_paper',
          at: Date.now(),
        }).catch(() => {});
        pushStateToDatabase(store.state).catch(() => {});
        store.log('info', 'תמר · ביצוע', `${desk.label}: פתיחת פוזיציית נייר ${dir > 0 ? 'לונג' : 'שורט'} ב־${price.toFixed(2)}`);
      }
    } catch (err) {
      console.warn('[firm] live tick failed', desk.id, err);
    }
  }

  if (Object.keys(livePrices).length) {
    pf.recordEquitySnapshot(livePrices);
    stepVaultPortfolio(livePrices);
  }
  if (!store.state.paperPortfolio || tradeChanged || Object.keys(livePrices).length) {
    savePaperPortfolio();
  }
  if (riskEvaluated) {
    store.save(true);
    pushStateToDatabase(store.state).catch(() => {});
  }
}

/**
 * Risk governor: pauses live bots that bleed and trips a portfolio-wide circuit
 * breaker, so no bot can quietly lose the book again. Also releases desks whose
 * cooldown expired back to optimisation — they must re-earn promotion.
 */
export function enforceLiveRiskControls() {
  ensureDeskFields();
  const state = store.state;
  bootstrapBooks(state);
  const pf = ensurePaperPortfolio();
  const now = Date.now();
  const paused = [];

  for (const desk of state.desks.filter((d) => d.status === 'live')) {
    // No current strict measurement, no live status. A desk that kept trading on
    // evidence from the naive engine (or on no evidence at all) is demoted here.
    if (!measurementIsCurrent(desk)) {
      desk.status = 'optimizing';
      desk.pausedAt = now;
      desk.pauseReason = 'אין מדידה תקפה במילוי נר הבא — חזרה לכיול לפני מסחר';
      desk.openTrade = null;
      paused.push({ id: desk.id, label: desk.label, reason: desk.pauseReason });
      store.log('warn', 'דניאל · סיכונים',
        `${desk.label}: הופסק — ${desk.pauseReason}`);
      continue;
    }
    // Risk reads liveTrades/livePnl: take them from the desk's own hub book first.
    syncDeskLiveFromBook(state, desk);
    desk.livePnl = Number(desk.livePnl) || 0;
    desk.livePeakPnl = Math.max(Number(desk.livePeakPnl) || 0, desk.livePnl);
    const liveDd = desk.livePeakPnl - desk.livePnl;
    const recent = (desk.liveTrades || []).slice(0, LIVE_RISK.deskVerdictTrades);
    const recentSum = recent.reduce((sum, t) => sum + (Number(t.pct) || 0), 0);
    const winRate = recent.length ? recent.filter((t) => (Number(t.pct) || 0) > 0).length / recent.length : null;
    // Fixed rule for consistent losers: shrink risk first, pause if it keeps bleeding.
    const loser = applyConsistentLoserRule(desk, now);
    if (loser.action === 'shrink' && Number(desk.riskPerTrade) !== loser.riskPerTrade) {
      desk.riskPerTrade = loser.riskPerTrade;
      desk.riskShrunkAt = now;
      store.log('warn', 'דניאל · סיכונים', `${desk.label}: ${loser.reason}`);
    }
    const review = applyTimeReviewRule(desk, deskBookFor(state, desk), now);
    let reason = loser.action === 'pause' ? loser.reason : null;
    if (!reason && review.action === 'pause') reason = review.reason;
    if (!reason && liveDd >= LIVE_RISK.deskMaxLossPct) {
      reason = `ירדה ${liveDd.toFixed(1)}% מהשיא החי שלה`;
    } else if (recent.length >= LIVE_RISK.deskVerdictTrades && recentSum < 0 && winRate < LIVE_RISK.deskMinWinRate) {
      reason = `${recent.length} העסקאות האחרונות הפסידו ${recentSum.toFixed(1)}% (${Math.round(winRate * 100)}% הצלחה)`;
    }
    // Live expectancy below the round trip is a stop rule, not a warning. If the
    // measured book still has its costs, the desk is paying the market to trade.
    if (!reason) {
      const allLive = (desk.liveTrades || []).filter((t) => Number.isFinite(Number(t.pct)));
      const m = desk.metrics || {};
      const riskPct = ((Number(desk.riskPerTrade) || Number(state.settings?.riskPerTrade) || 0.015) * 100);
      const costPct = (Number(m.trades) > 0)
        ? (((Number(m.totalFees) || 0) + (Number(m.totalFunding) || 0) + (Number(m.totalSlippage) || 0)) / m.trades / Math.max(1, Number(m.finalEquity) || 1)) * 100
        : null;
      const liveMeanPct = allLive.length
        ? allLive.reduce((sum, t) => sum + Number(t.pct), 0) / allLive.length
        : null;
      if (liveMeanPct != null && costPct != null && riskPct > 0) {
        const halt = shouldHaltOnExpectancy({
          liveExpectancy: liveMeanPct / riskPct,
          roundTripCostR: costPct / riskPct,
          liveTrades: allLive.length,
        });
        if (halt.halt) {
          reason = halt.reason;
          desk.expectancyHalt = { at: now, ...halt };
        }
      }
    }
    if (!reason) continue;
    desk.status = 'paused';
    desk.pausedAt = now;
    desk.pauseReason = reason;
    desk.openTrade = null;
    paused.push({ id: desk.id, label: desk.label, reason });
    store.log('warn', 'דניאל · סיכונים',
      `${desk.label}: הופסק אוטומטית — ${reason}. לא נפתחות פוזיציות חדשות עד לכיול מחדש ולמעבר חוזר בשערים`);
  }

  // Portfolio-wide breaker: govern by the active $50k main book when present so the archived
  // exhausted $100k legacy book no longer traps proven strategies in a permanent breaker loop.
  const mainBook = getBook(state, MAIN_BOOK_ID);
  let peak;
  let equity;
  let bookDd;
  let maxDdLimit = LIVE_RISK.portfolioMaxDdPct;
  if (mainBook) {
    peak = Number(mainBook.stats?.peak) || mainBook.initialBalance || 50000;
    equity = Number(mainBook.stats?.equity ?? mainBook.initialBalance ?? 50000);
    bookDd = Number(mainBook.stats?.ddPct) || (peak > 0 ? ((peak - equity) / peak) * 100 : 0);
    maxDdLimit = 20;
  } else {
    const hist = Array.isArray(pf.equityHistory) ? pf.equityHistory : [];
    peak = Math.max(Number(pf.initialBalance) || 0, ...hist.map((h) => Number(h.equity) || 0));
    equity = hist.length ? Number(hist[hist.length - 1].equity) || peak : peak;
    bookDd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
  }
  if (bookDd >= maxDdLimit) {
    const liveLeft = state.desks.filter((d) => d.status === 'live');
    for (const desk of liveLeft) {
      desk.status = 'paused';
      desk.pausedAt = now;
      desk.pauseReason = `בלם חירום על התיק (${bookDd.toFixed(1)}% ירידה מהשיא)`;
      desk.openTrade = null;
      paused.push({ id: desk.id, label: desk.label, reason: desk.pauseReason });
    }
    state.settings.emergencyStop = {
      at: now,
      drawdownPct: +bookDd.toFixed(2),
      peak: +peak.toFixed(2),
      equity: +equity.toFixed(2),
    };
    if (liveLeft.length && !mainBook) pf.deactivate({ reason: `בלם חירום — ירידה של ${bookDd.toFixed(1)}% מהשיא` });
    store.log('bad', 'דניאל · סיכונים',
      `בלם חירום: התיק בנייר ירד ${bookDd.toFixed(1)}% מהשיא (${equity.toFixed(0)} מתוך ${peak.toFixed(0)}) — כל ${liveLeft.length} הבוטים החיים הופסקו. הצוות ממשיך לכייל ולחפש, אבל לא פותח פוזיציות`);
  } else if (mainBook && state.settings?.emergencyStop && (Number(state.settings.emergencyStop.drawdownPct) >= 50 || Number(state.settings.emergencyStop.peak) >= 90000)) {
    delete state.settings.emergencyStop;
  }

  // Recover proven desks previously trapped by the legacy archive emergencyStop
  let released = 0;
  if (mainBook && bookDd < maxDdLimit) {
    for (const desk of state.desks) {
      if (!/בלם חירום על התיק/.test(desk.pauseReason || '')) continue;
      const tradable = ['4h', '1d', '1w'].includes(desk.tf);
      const healthyProof = !desk.lastAudit?.vetoed && desk.version && (Number(desk.oosMetrics?.returnPct) || 0) > 0 && tradable;
      desk.status = healthyProof ? 'dry-run' : 'optimizing';
      if (healthyProof) desk.dryRunCycles = Math.max(Number(desk.dryRunCycles) || 0, 2);
      desk.pauseReason = null;
      desk.pausedAt = null;
      desk.openTrade = null;
      released++;
    }
  }

  // Cooldown: a paused bot goes back to optimisation and has to pass the ladder again.
  for (const desk of state.desks.filter((d) => d.status === 'paused')) {
    const since = Number(desk.pausedAt) || now;
    if (now - since < LIVE_RISK.cooldownMs) continue;
    desk.status = 'optimizing';
    desk.dryRunCycles = 0;
    desk.openTrade = null;
    desk.pausedAt = null;
    desk.livePnl = 0;
    desk.livePeakPnl = 0;
    desk.liveTrades = [];
    released++;
    store.log('info', 'דניאל · סיכונים',
      `${desk.label}: צינון הסתיים (${desk.pauseReason || 'הפסדים'}) — חזרה לכיול; יקודם חזרה רק אם יעבור בקטסט, OOS וביקורת אמת`);
  }
  if (released && !state.desks.some((d) => d.status === 'paused')) delete state.settings.emergencyStop;

  // Autonomous Nostro Promotion:
  // If any desk is paused or losing (livePnl <= -2%), check if there is an eligible Nostro winner to rescue and upgrade the desk!
  for (const desk of state.desks.filter((d) => d.status === 'paused' || (d.status === 'live' && Number(d.livePnl) <= -2.0))) {
    if (desk.upgradedFromNostro && now - (desk.upgradedFromNostro.at || 0) < 4 * 3600 * 1000) continue;
    checkAndAutoPromoteNostroWinner(desk);
  }

  if (paused.length || released) {
    store.save(true);
    store.emit();
    scheduleDatabasePush(1000);
  }
  return { paused, released, bookDrawdownPct: +bookDd.toFixed(2) };
}

function nostroPromotionBlocker(bot) {
  if (!bot || bot.isSynthetic) return 'נתוני דמה';
  if (!bot.strategyId || !STRATEGIES[bot.strategyId]) return 'אסטרטגיה לא מוכרת';
  if (bot.breached) return `נפסל בפירמה (${bot.breached})`;
  if (!(bot.readyFirms || []).length) return 'לא עבר אף חברת פרופ';
  if ((bot.candlesCount || 0) < NOSTRO_LIVE_GATES.minCandles) return 'היסטוריית בדיקה קצרה';
  // A nosso bot may only move onto the regular book when its net return beats
  // holding the same symbol. Summed strategy returns across assets are not P&L.
  const bh = bot.benchmark?.returnPct;
  if (!(bot.benchmark?.ok) || !(Number.isFinite(Number(bh)))) return 'חסר מדד קנייה והחזקה';
  if (!(Number(bot.totalReturnPct) > Number(bh))) return `תשואה ${bot.totalReturnPct || 0}% לא עברה קנייה והחזקה ${bh}%`;
  const m = bot.metrics || {};
  if ((m.trades || 0) < NOSTRO_LIVE_GATES.minTrades) return `מעט מדי עסקאות (${m.trades || 0})`;
  if ((m.profitFactor || 0) < NOSTRO_LIVE_GATES.minProfitFactor) return `profit factor ${m.profitFactor || 0}`;
  if ((m.maxDrawdownPct || 0) > NOSTRO_LIVE_GATES.maxDrawdownPct) return `drawdown ${m.maxDrawdownPct}%`;
  if ((bot.totalReturnPct || 0) < NOSTRO_LIVE_GATES.minReturnPct) return `תשואה ${bot.totalReturnPct || 0}%`;
  return null;
}

/**
 * Our own promotion decision: a nostro bot that proved itself on real data and
 * passed at least one prop firm is moved into the live paper book as its own desk,
 * with hardened per-trade risk and under the risk governor above.
 */
export async function promoteNostroWinnersToLive() {
  ensureDeskFields();
  const state = store.state;
  // Keep the nostro fleet lean and move proven nostro strategies onto the regular book (see nostro_transfer.js)
  try {
    const { pruneNostroBloat, adoptNostroChampions } = await import('./nostro_transfer.js');
    const log = (k, w, m) => store.log(k, w, m);
    pruneNostroBloat(state, { log });
    const ad = adoptNostroChampions(state, { log });
    if (ad.adopted) { store.save(true); store.emit(); scheduleDatabasePush(800); }
  } catch (err) { console.warn('[nostro-transfer]', err?.message || err); }
  const bots = state.nostro?.bots || [];
  if (!bots.length) return { promoted: 0 };

  let promoted = 0;
  let liveCount = state.desks.filter((d) => d.status === 'live').length;
  for (const bot of bots) {
    if (promoted >= NOSTRO_LIVE_GATES.maxPerCycle) break;
    if (liveCount >= LIVE_RISK.maxLiveDesks) break;
    const deskId = `nostro_live_${String(bot.id).replace(/[^a-z0-9_]/gi, '_')}`;
    if (state.desks.some((d) => d.id === deskId)) continue;
    const blocker = nostroPromotionBlocker(bot);
    if (blocker) continue;

    const m = bot.metrics || {};
    const isCrypto = String(bot.symbol || '').endsWith('USDT');
    const promotedTf = safeTf(bot.tf || '4h');
    const kind = (promotedTf === '1d' || promotedTf === '1w') ? 'swing' : 'intraday';
    const risk = Number(bot.riskPerTrade) > 0 ? Math.min(0.01, Number(bot.riskPerTrade)) : 0.005;
    const desk = {
      id: deskId,
      label: `${bot.name || bot.id} · מסחר שוטף`,
      short: bot.symbol || bot.id,
      tf: promotedTf,
      kind,
      symbol: bot.symbol || 'BTCUSDT',
      venue: isCrypto ? 'Binance / Kraken' : 'Yahoo Finance',
      weight: 0.05,
      horizon: kind === 'swing' ? 'סווינג' : 'תוך־יומי',
      mandate: `קודם מהנוסטרו למסחר השוטף אחרי שעבר ${bot.readyFirms.join(', ')} על נתוני אמת: ${m.trades} עסקאות, PF ${m.profitFactor}, DD ${m.maxDrawdownPct}%, תשואה ${bot.totalReturnPct}%. סיכון ${(risk * 100).toFixed(2)}% לעסקה ובלם הפסד חי של ${LIVE_RISK.deskMaxLossPct}%.`,
      strategyId: bot.strategyId,
      params: cloneParams(bot.params),
      lockedStrategy: true,
      source: 'nostro_promotion',
      nostroBotId: bot.id,
      riskPerTrade: risk,
      status: 'live',
      liveSince: Date.now(),
      dryRunCycles: PAPER_TRADING.dryRunCyclesBeforeLive,
      history: [],
      equity: [],
      liveTrades: [],
      livePnl: 0,
      livePeakPnl: 0,
      openTrade: null,
      ideas: [],
      metrics: { ...m },
      createdAt: Date.now(),
    };
    state.desks.push(desk);
    liveCount++;
    promoted++;
    store.log('ok', 'אוריה · CIO',
      `${bot.name}: קודם מהנוסטרו למסחר השוטף — עבר ${bot.readyFirms.join('/')} · ${m.trades} עסקאות · PF ${m.profitFactor} · DD ${m.maxDrawdownPct}% · תשואה ${bot.totalReturnPct}%`);
    store.log('info', 'דניאל · סיכונים',
      `${bot.name}: רץ במסחר השוטף בסיכון ${(risk * 100).toFixed(2)}% לעסקה; ייעצר אוטומטית ב-${LIVE_RISK.deskMaxLossPct}% ירידה מהשיא החי או ב-${LIVE_RISK.deskVerdictTrades} עסקאות מפסידות`);
  }

  if (promoted) {
    store.save(true);
    store.emit();
    scheduleDatabasePush(800);
  }
  return { promoted, liveCount };
}

/**
 * Replaces a losing desk with a proven Nostro bot that passed prop firm challenges.
 * Upgrades strategy, risk controls, and parameters while resetting live PnL.
 */
export function replaceLosingDeskWithNostroWinner(deskId, nostroBotId = null) {
  ensureDeskFields();
  const state = store.state;
  const desk = state.desks.find((d) => d.id === deskId);
  if (!desk) return { ok: false, error: 'שולחן לא נמצא' };

  const bots = state.nostro?.bots || [];
  // A desk may adopt a proven strategy, never another asset: promoting a bot that
  // trades a different symbol/timeframe used to overwrite desk.symbol/desk.tf and
  // leave desk_1w trading NVDA 4h. Identity is now a hard filter.
  const sameIdentity = (b) => String(b?.symbol || '') === String(desk.symbol)
    && safeTf(b?.tf, desk.tf) === safeTf(desk.tf);
  let candBot = null;
  if (nostroBotId) {
    candBot = bots.find((b) => b.id === nostroBotId && sameIdentity(b)) || null;
  } else {
    const valid = bots.filter((b) => !b.isSynthetic && !b.breached && (b.readyFirms || []).length > 0 && sameIdentity(b));
    valid.sort((a, b) => (b.metrics?.profitFactor || 0) - (a.metrics?.profitFactor || 0));
    candBot = valid[0] || null;
  }

  if (!candBot || !candBot.strategyId || !STRATEGIES[candBot.strategyId]) {
    return { ok: false, error: `לא נמצא בוט נוסטרו מוסמך על ${desk.symbol} ${desk.tf} — זהות הדסק לא משתנה` };
  }
  // The same gate that governs every other promotion: net return must beat
  // buy-and-hold of the same asset, on strict next-bar execution.
  const candBh = Number(candBot.benchmark?.returnPct);
  if (!candBot.benchmark?.ok || !Number.isFinite(candBh) || !(Number(candBot.totalReturnPct) > candBh)) {
    return { ok: false, error: 'הבוט לא הוכיח תשואה נטו גבוהה מקנייה והחזקה של אותו סימבול' };
  }

  const adoptVerdict = strategyGate(candBot.strategyId, gateForDesk(state, desk));
  if (!adoptVerdict.allowed) {
    return { ok: false, error: `שער גאן: ${adoptVerdict.reason}` };
  }
  const adoptGate = strictBacktestGateVerdict(getBacktestGateVerdictSync({ symbol: desk.symbol, tf: desk.tf, strategyId: candBot.strategyId }));
  if (!adoptGate.ok) {
    return { ok: false, error: `שער הבקטסט על היסטוריה ארוכה נכשל: ${adoptGate.reason || 'gate failed'}` };
  }

  const prevStrategy = desk.strategyId;
  const prevLabel = desk.label;
  const risk = Math.min(0.01, Math.max(0.0025, Number(candBot.riskPerTrade) || 0.005));

  desk.strategyId = candBot.strategyId;
  desk.params = cloneParams(candBot.params);
  desk.paramsSource = 'local-search';
  desk.backtestGate = { ...adoptGate, strategyId: desk.strategyId, symbol: desk.symbol, tf: desk.tf, recordedAt: Date.now() };
  desk.label = labelForIdentity(`${desk.short} · ${candBot.name} [מוסמך נוסטרו]`, desk.symbol, desk.tf);
  desk.identity = { id: desk.id, symbol: desk.symbol, tf: desk.tf, ok: true };
  desk.riskPerTrade = risk;
  desk.status = 'live';
  desk.liveSince = Date.now();
  syncLiveLabel(desk);
  desk.pausedAt = null;
  desk.pauseReason = null;
  desk.livePnl = 0;
  desk.livePeakPnl = 0;
  desk.openTrade = null;
  desk.upgradedFromNostro = {
    at: Date.now(),
    botId: candBot.id,
    botName: candBot.name,
    readyFirms: candBot.readyFirms || [],
    prevStrategy,
    reason: 'שדרוג שולחן הפסדי באסטרטגיה מנצחת שעברה מבחני נוסטרו',
  };

  const pf = ensurePaperPortfolio();
  if (!pf.isActive) pf.activate({ reason: `שדרוג שולחן ${desk.label} מבוט נוסטרו מנצח` });

  store.log('ok', 'אוריה · CIO',
    `⚡ שולחן ${prevLabel} שודרג והוחלף בבוט הנוסטרו המנצח "${candBot.name}" (${candBot.strategyId} ב-${desk.symbol} ${desk.tf}). עבר ${candBot.readyFirms?.join('/') || 'פירמות נוסטרו'}, סיכון קשיח ${(risk * 100).toFixed(2)}% לעסקה!`);

  store.save(true);
  store.emit();
  scheduleDatabasePush(1000);
  return { ok: true, desk, bot: candBot };
}

export function checkAndAutoPromoteNostroWinner(desk) {
  const state = store.state;
  const bots = state.nostro?.bots || [];
  const cand = bots.find((b) => !b.isSynthetic && !b.breached && (b.readyFirms || []).length > 0 && b.strategyId !== desk.strategyId);
  if (!cand) return null;
  return replaceLosingDeskWithNostroWinner(desk.id, cand.id);
}

export async function promoteDryRuns() {
  const pf = ensurePaperPortfolio();
  let promoted = false;

  for (const desk of store.state.desks) {
    if (desk.status !== 'dry-run') continue;

    const gatesOk = passesGates(desk.metrics, gateSettings(desk)).ok;
    const profitableAfterFees = isBacktestProfitableAfterFeesAndTax(desk.metrics, desk);
    const auditOk = !desk.lastAudit?.vetoed && !marketState.synthetic;
    const dryGate = strictBacktestGateVerdict(await getBacktestGateVerdict({ symbol: desk.symbol, tf: desk.tf, strategyId: desk.strategyId }));
    // Gann desks need a proof-engine + BH FDR verdict in the stored gate; non-Gann is unaffected.
    const gannPromo = strategyGate(desk.strategyId, gateForDesk(store.state, desk));
    desk.backtestGate = { ...dryGate, strategyId: desk.strategyId, symbol: desk.symbol, tf: desk.tf, recordedAt: Date.now() };
    const promotion = promotionGate({
      metrics: desk.metrics,
      benchmark: desk.benchmark,
      frozenHoldout: desk.frozenHoldout,
      executionModel: desk.executionModel || desk.metricsStamp?.executionModel || desk.metrics?.executionModel,
      proofOk: !!desk.deepProof?.pass,
      auditOk,
      gatesOk,
      backtestGateOk: dryGate.ok,
      backtestGateReason: dryGate.reason || null,
      gannGateOk: gannPromo.allowed,
      gannGateReason: gannPromo.allowed ? null : gannPromo.reason,
      reasons: [],
    });
    desk.promotion = { ...promotion, gannGateOk: gannPromo.allowed, gannGateReason: gannPromo.allowed ? null : gannPromo.reason, at: Date.now() };

    const liveCapReached = store.state.desks.filter((d) => d.status === 'live').length >= LIVE_RISK.maxLiveDesks;
    const emergencyStop = !!store.state.settings?.emergencyStop;
    if (liveCapReached && gatesOk) {
      continue;
    }
    if (emergencyStop) continue;

    if (desk.dryRunCycles >= PAPER_TRADING.dryRunCyclesBeforeLive && gatesOk && profitableAfterFees && auditOk && desk.deepProof?.pass && promotion.ok && gannPromo.allowed) {
      desk.status = 'live';
      desk.liveSince = Date.now();
      syncLiveLabel(desk);
      pf.activate({
        reason: `אסטרטגיה ${desk.strategyId} על ${desk.label} הרוויחה ${desk.metrics.returnPct}% בבקטסט אחרי עמלות (מאומת אמיר)`,
      });
      promoted = true;
      store.log('ok', 'אוריה · CIO',
        `${desk.label}: אושרה למסחר דמה על Binance Testnet — ${desk.version} · ${desk.metrics.returnPct}% נטו בבקטסט`);
    } else if (desk.dryRunCycles >= PAPER_TRADING.dryRunCyclesBeforeLive && gatesOk && !auditOk) {
      store.log('warn', 'אמיר · ביקורת אמת',
        `${desk.label}: קידום לנייר חי נחסם — ממתין לאימות נתוני אמת ותנאי ביקורת מחמירים`);
    } else if (desk.dryRunCycles >= PAPER_TRADING.dryRunCyclesBeforeLive && gatesOk && !profitableAfterFees) {
      store.log('warn', 'אוריה · CIO',
        `${desk.label}: עברה גדרות אך אינה רווחית אחרי עמלות ומס — לא תופעל במסחר דמה`);
    } else if (desk.dryRunCycles >= PAPER_TRADING.dryRunCyclesBeforeLive && gatesOk && desk.deepProof?.pass && !promotion.ok) {
      store.log('warn', 'אוריה · CIO',
        `${desk.label}: שער הקידום האחיד חסם — ${(promotion.blockers || []).join(' · ')}`);
    }
  }
  if (promoted) {
    savePaperPortfolio();
    scheduleDatabasePush(1000);
  }
}

// --- orchestration --------------------------------------------------------

export async function tick({ reason = 'auto' } = {}) {
  if (ticking) return { skipped: true };
  ticking = true;
  try {
    const state = store.state;
    if (reason === 'auto' && !state.settings.autopilot) return { skipped: true };
    // Maintain model continuity: migrate retired models and revive cooled entries on every tick.
    try { migrateRetiredModels(state); reviveEntries(state); } catch { /* non-fatal */ }
    // Safety net: if ALL pool entries are on cooldown, reset cooldowns so the system never stalls.
    try {
      const { poolEntries, entryStatus, resetCooldowns } = await import('./keypool.js');
      const entries = poolEntries(state);
      if (entries.length > 0 && entries.every((e) => entryStatus(e) !== 'ready')) {
        resetCooldowns(state);
        console.warn('[ai-pool] All entries on cooldown — reset cooldowns to maintain 24/7 service');
      }
    } catch { /* non-fatal */ }
    ensureDeskFields();
    if (state.settings.autoOptimize !== false && ((state.stats.cycles || 0) % 3 === 0)) {
      runAiDirector({ useFallback: true }).catch((e) => console.warn('[ai-director]', e));
    }
    // Constant AI research & optimization: run full team learning cycle every 3 cycles
    // to deeply analyze desks, produce lessons, and optimize strategy/bot design.
    if (state.settings.autoOptimize !== false && ((state.stats.cycles || 0) % 3 === 0) && (state.desks || []).length > 0) {
      runFullTeamLearningCycle(state, { maxDesks: 2 }).catch((e) => console.warn('[ai-learning-cycle]', e));
    }
    // Constant AI improvement loop for underperforming bots every 6 cycles.
    if (state.settings.autoOptimize !== false && ((state.stats.cycles || 0) % 6 === 0) && (state.desks || []).length > 0) {
      runUnderperformingBotsAiImprovementLoop(state, { maxBots: 2 }).catch((e) => console.warn('[ai-improvement-loop]', e));
    }
    const desk = nextDesk(state);
    state.stats.cycles = (state.stats.cycles || 0) + 1;
    state.lastTickAt = Date.now();
    const result = desk ? await runDeskCycle(desk, { deep: (state.stats.cycles||0) % 4 === 0 }) : { ok: false, reason: 'all-bots-retired' };
    enforceLiveRiskControls();
    await promoteNostroWinnersToLive();
    await tickLive();
    // Order-to-fill reconciliation runs with the cycle, not in the browser tab.
    try {
      const { reconcileOrderBook } = await import('./broker_router.js');
      reconcileOrderBook(state);
    } catch (err) { console.warn('[orders]', err?.message || err); }
    await promoteDryRuns();
    // Autonomous profit proof: each sweep re-proves bots whose evidence is stale and
    // opens bots for research blueprints nobody clicked yet. Scheduled after this
    // tick releases the cycle lock so its parameter work never runs concurrently.
    setTimeout(() => {
      import('./proof_sweep.js')
        .then(({ runProofSweepIfDue }) => runProofSweepIfDue())
        .catch((e) => console.warn('[proof-sweep]', e.message));
    }, 250);
    // Lifecycle review every cycle: champions stay live, weak bots drop to tuning,
    // repeated failures leave the book. The AI committee is consulted periodically.
    try {
      await runBotLifecycle({ reason: 'auto', useAi: (state.stats.cycles || 0) % 3 === 1 });
    } catch (err) {
      console.warn('[lifecycle]', err.message);
    }
    // Capital follows the proof on every tick too, not only in the proof round.
    try {
      const { applyProofAllocation } = await import('./proof_sweep.js');
      applyProofAllocation(state);
    } catch { /* allocation stays as-is */ }
    savePaperPortfolio();
    import('./nostro.js').then(({ tickNostroTradingRoom }) => tickNostroTradingRoom()).catch((e) => console.warn('[nostro-room]', e));
    state.truthAudit = auditSystemTruth(state, marketState);
    // עבודה רציפה: מחקר, ניתוח טכני, פונדמנטליסטי, סנטימנט ואופטימיזציה בכל מחזור
    refreshTechnicals({ force: true }).catch((e) => console.warn('[ta]', e));
    refreshFundamentals().catch((e) => console.warn('[fundamentals]', e));
    runAutonomousGannLibraryAuditIfDue().catch((e) => console.warn('[gann-audit]', e));
    runYonatanYouTubeScoutIfDue().then((res) => {
      if (res?.ok && res.report?.blueprints?.length) {
        const existingYtBots = (store.state.desks || []).filter((d) => d.source === 'youtube_scout');
        if (existingYtBots.length < 3) {
          const nextBp = res.report.blueprints.find((bp) => !(store.state.desks || []).some((d) => d.id === bp.deskId));
          if (nextBp) {
            spawnDedicatedStrategyBot(nextBp, { runNow: false }).catch(() => {});
          }
        }
      }
    }).catch((e) => console.warn('[youtube-scout]', e));
    scanIfDue().catch((e) => console.warn('[research]', e));
    refreshSentiment().catch((e) => console.warn('[sentiment]', e));
    store.save(true);
    store.emit();
    scheduleDatabasePush(1000);
    return { ok: true, desk: desk.id, ...result };
  } finally {
    ticking = false;
  }
}

export async function catchUp() {
  const state = store.state;
  if (!state.settings.autopilot) return;
  const gap = Date.now() - (state.lastTickAt || Date.now());
  const missed = Math.min(3, Math.floor(gap / (state.settings.tickSeconds * 1000)) - 1);
  for (let i = 0; i < missed; i++) {
    await tick({ reason: 'catchup' });
  }
}

export function switchStrategy(deskId, strategyId) {
  store.mutate((state) => {
    const desk = state.desks.find((d) => d.id === deskId);
    if (!desk) return;
    desk.strategyId = strategyId;
    desk.params = null;
    desk.version = null;
    desk.history = [];
    desk.bestReturn = null;
    desk.baselineReturn = null;
    desk.metrics = null;
    desk.oosMetrics = null;
    desk.equity = [];
    desk.status = 'optimizing';
    desk.dryRunCycles = 0;
    desk.livePnl = 0;
    desk.openTrade = null;
    store.log('info', 'נועה · אנליסטית', `${desk.label}: עוברים למשפחת אסטרטגיות ${STRATEGIES[strategyId]?.label || strategyId}`);
  });
}

export function resetDesk(deskId) {
  store.mutate((state) => {
    const desk = state.desks.find((d) => d.id === deskId);
    if (!desk) return;
    Object.assign(desk, {
      status: 'research', strategyId: null, params: null, version: null, bestReturn: null,
      baselineReturn: null, metrics: null, oosMetrics: null, equity: [], history: [],
      dryRunCycles: 0, livePnl: 0, openTrade: null, liveTrades: [], fitness: null,
    });
    store.log('info', 'אוריה · CIO', `${desk.label}: אופס שולחן המסחר`);
  });
}

export function setDeskStatus(deskId, status) {
  store.mutate((state) => {
    const desk = state.desks.find((d) => d.id === deskId);
    if (!desk) return;
    desk.status = status;
    if (status === 'live') desk.liveSince = Date.now();
    if (status !== 'live') desk.openTrade = null;
    store.log('info', 'אוריה · CIO', `${desk.label}: סטטוס שונה ל־${status}`);
  });
}

export function startMarketFeed() {
  // On the base server the quote loop must come from REST polling (no WebSocket on Node).
  startQuotes([...new Set(store.state.desks.map((d) => d.symbol))]);
}

/**
 * Spawns (or retrieves) a DEDICATED bot desk for a YouTube Strategy Blueprint (e.g. Doug & Silvia Rumer,
 * W.D. Gann Sq9, Michael Jenkins, TradingLab) locked to its target strategy so it iterates through
 * real OHLCV Backtest -> Walk-Forward OOS -> Amir Truth Audit -> Dry-Run -> Live Paper Deployment.
 */
export async function spawnDedicatedStrategyBot(blueprint, { runNow = true, deep = true } = {}) {
  if (!blueprint || !blueprint.deskId) throw new Error('בלופרינט אסטרטגיה לא תקין');
  const state = store.state;
  ensureDeskFields();

  const stratId = STRATEGIES[blueprint.strategyId] ? blueprint.strategyId : 'structure_pullback';
  const symbol = blueprint.symbol || 'BTCUSDT';
  const tf = safeTf(blueprint.tf || '4h');
  const isCrypto = symbol.endsWith('USDT');

  let desk = state.desks.find((d) => d.id === blueprint.deskId);
  if (!desk) {
    desk = {
      id: blueprint.deskId,
      label: blueprint.label || `בוט ייעודי · ${blueprint.creator || 'YouTube'} (${symbol} ${tf})`,
      short: symbol,
      tf,
      kind: (tf === '1d' || tf === '1w') ? 'swing' : 'intraday',
      symbol,
      venue: isCrypto ? 'Binance / Kraken' : 'Yahoo Finance',
      weight: 0.08,
      horizon: (tf === '1d' || tf === '1w') ? 'סווינג' : 'תוך־יומי',
      mandate: `בוט ייעודי ממחקר YouTube (${blueprint.creator || 'Creator'}): ${blueprint.techniqueHe || stratId}. רץ עד הוכחת רווחיות אחרי עמלות ומס ואימות אמיר.`,
      strategyId: stratId,
      lockedStrategy: true,
      source: 'youtube_scout',
      creator: blueprint.creator || '',
      videoTitle: blueprint.videoTitle || '',
      videoUrl: blueprint.videoUrl || '',
      techniqueHe: blueprint.techniqueHe || '',
      status: 'optimizing',
      history: [],
      equity: [],
      liveTrades: [],
      dryRunCycles: 0,
      openTrade: null,
      ideas: [],
      createdAt: Date.now(),
    };
    state.desks.push(desk);
    store.log('ok', 'יונתן · בוט ייעודי', `הוקם בוט ייעודי חדש: ${desk.label} (${STRATEGIES[stratId].label}) — מקור: ${blueprint.creator}`);
  } else {
    desk.strategyId = stratId;
    desk.lockedStrategy = true;
    desk.videoUrl = blueprint.videoUrl || desk.videoUrl;
    desk.videoTitle = blueprint.videoTitle || desk.videoTitle;
  }

  store.save(true);
  store.emit();

  if (!runNow) {
    scheduleDatabasePush(1000);
    return { ok: true, desk, ran: false };
  }

  setAgent('yt_strategy_scout', {
    status: 'busy',
    task: `מריץ הוכחת רווחיות לבוט הייעודי · ${desk.label}`,
    speech: `בוחן את אסטרטגיית ${blueprint.creator || 'YouTube'} בבוט ייעודי על נתוני אמת (${symbol} ${tf})!`,
    progress: 50,
  });
  const res = await runDeskCycle(desk, { focus: true, deep });
  await promoteDryRuns();
  savePaperPortfolio();
  setAgent('yt_strategy_scout', {
    status: 'idle',
    progress: 100,
    task: `הבוט ${desk.label}: ${desk.status === 'live' ? 'אושר ויושם!' : desk.status === 'dry-run' ? 'עבר ל-Dry-Run מאומת!' : 'ממשיך אופטימיזציה'}`,
  });
  store.save(true);
  store.emit();
  scheduleDatabasePush(800);
  return { ok: true, desk, ran: true, result: res };
}

export async function testIdea(ideaId, deskId) {
  const state = store.state;
  const idea = state.ideas.find((i) => i.id === ideaId);
  const desk = state.desks.find((d) => d.id === deskId) || state.desks[0];
  if (!idea || !desk) return;
  idea.tested = true;
  idea.testedAt = Date.now();
  if (idea.suggestedStrategy && idea.suggestedStrategy !== desk.strategyId) {
    switchStrategy(desk.id, idea.suggestedStrategy);
  }
  store.log('info', 'עומר · מודיעין', `שולח את "${idea.title}" לבדיקה על ${desk.label}`);
  const res = await runDeskCycle(desk, { focus: true, deep: false });
  idea.result = res?.evaluation?.oos ? `${res.evaluation.oos.returnPct}% OOS` : 'לא עבר';
  store.save();
  store.emit();
}

/** True while a desk cycle / autopilot tick holds the lock (guards parallel work). */
export function firmBusy() {
  return !!ticking;
}
