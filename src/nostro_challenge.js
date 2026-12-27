// Nostro FORWARD Challenge Simulation — the real proof, replacing backtest claims.
//
// Every Nostro bot template runs continuously (24/7) in PAPER mode on live market
// data against a faithful simulation of the real prop-firm challenges, and earns a
// real pass/fail verdict per bot x firm. Backtests are screening only; this module
// is the proof Aviv asked for (27 Dec 2026). A verdict can take 1-2 months per bot.
//
// Design notes (deliberate, do not "simplify" away):
//  - Separate from the legacy trading room in src/nostro.js: frozen template configs
//    from NOSTRO_BOT_TEMPLATES, no backtest-optimized params, no profitability-policy
//    gating. Every registered bot runs, good or bad — the sim exists to judge them.
//  - Execution reuses the desk engine (runBacktest) over CLOSED bars only, fed by the
//    same live data path as the main books (getCandles; synthetic fallback data is
//    refused). Entries only ever occur on bars that closed after the account opened,
//    so the record is genuinely forward — the recompute is deterministic bookkeeping,
//    not a replay of pre-start history (startIdx gates trading to post-start bars).
//  - Friction is the firm profile model (commission + slippage + spread) with the
//    strict execution model ON: next-bar-open entries, gap-through stop fills,
//    funding/swap. Every position carries the strategy-built SL (atrStop x ATR) and
//    TP (rr) from the engine — a template without atrStop/rr is refused.
//  - Phases are evaluated per phase with a balance reset between them (FTMO-style):
//    phase 2 starts from a fresh accountSize at the phase-1 pass bar. A position
//    spanning the boundary keeps its post-boundary PnL on the phase-2 curve; its
//    entry counts in phase 1. Documented approximation, chosen for determinism.
//  - Rule breaches are checked on the intrabar worst equity (curve `low`), the way a
//    firm risk engine sees floating equity; targets are checked on bar-close equity.
//    Daily loss is measured from the start-of-day equity (previous bar close).
//    Max loss: static firms anchor to the phase starting balance; trailing firms
//    anchor to the end-of-day closing high-water mark (Lucid/Topstep semantics).
//  - A breach (daily loss, max drawdown, or the consistency cap at the moment the
//    phase target is reached, where the firm defines one) = FAIL, terminal, with the
//    exact reason and timestamp. Passing every phase = CHALLENGE PASS, terminal.
//    Accounts never auto-restart: a restarted clock would falsify the verdict.
//  - Paper only. promotionAllowed=false and queueAllowed=false on every record.
//    No real accounts, no orders leave this process.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  NOSTRO_BOT_TEMPLATES,
  PROP_FIRM_PROFILES,
  DEFAULT_NOSTRO_RULES,
  isSymbolSupportedByFirm,
} from "./nostro.js";
import { defaultsFor } from "./strategies.js";
import { getCandles } from "./market.js";
import { runBacktest } from "./backtest.js";

export const NOSTRO_CHALLENGE_VERSION = "nostro-challenge-1.0.0";
export const CHALLENGE_FIRM_IDS = Object.freeze(["ftmo", "the5ers", "fundednext", "lucidtrading"]);
export const CHALLENGE_ACCOUNT_SIZE = Number(DEFAULT_NOSTRO_RULES.accountSize) || 100000;
export const CHALLENGE_SNAPSHOT_FILE = "data/research/nostro-challenge-status.json";
const TF_MS = { "5m": 300000, "15m": 900000, "1h": 3600000, "4h": 14400000, "1d": 86400000, "1w": 604800000 };

function round2(v) { return +Number(v || 0).toFixed(2); }
function dayKeyOf(ts) { return new Date(ts).toISOString().slice(0, 10); }

/** The bot x firm matrix: every registered template against every modeled firm that
 *  supports the bot's asset kind (the codebase's own support table). */
export function buildChallengeMatrix() {
  const firms = PROP_FIRM_PROFILES.filter((f) => CHALLENGE_FIRM_IDS.includes(f.id));
  const matrix = [];
  for (const bot of NOSTRO_BOT_TEMPLATES) {
    if (!(Number(bot.params?.atrStop) > 0) || !(Number(bot.params?.rr) > 0)) continue; // protection guard: no SL/TP spec, no account
    for (const firm of firms) {
      if (!isSymbolSupportedByFirm(bot.symbol, firm)) continue;
      matrix.push({ bot, firm });
    }
  }
  return matrix;
}

export function challengeAccountId(botId, firmId) { return `nchal_${botId}_${firmId}`; }

export function firmRulesFor(firm) {
  return {
    phase1TargetPct: Number(firm.phase1TargetPct) || 0,
    phase2TargetPct: Number(firm.phase2TargetPct) || 0,
    maxDailyLossPct: Number(firm.maxDailyLossPct) || 0,
    maxTotalDdPct: Number(firm.maxTotalDdPct) || 0,
    minTrades: Number(firm.minTrades) || 0,
    minTradingDays: Number(firm.minTradingDays) || 0,
    trailingDd: !!firm.trailingDd,
    consistencyMaxPct: firm.consistencyMaxPct == null ? null : Number(firm.consistencyMaxPct),
    profitSplitPct: Number(firm.profitSplitPct) || 80,
    payoutCycleDays: Number(firm.payoutCycleDays) || 14,
  };
}

/** Firm friction + strict execution, mirroring the nostro audit cost model. */
export function firmBacktestCfg(firm, template) {
  const fee = ((Number(firm.commissionBps) || 3.5) + (Number(firm.stopSlippageBps) || 4) * 0.5) / 10000;
  return {
    capital: CHALLENGE_ACCOUNT_SIZE,
    riskPerTrade: Number(template.riskPerTrade) || 0.01,
    realisticMode: true, // next-bar-open entries, gap-through stop fills, funding
    feeRate: fee,
    takerFee: fee,
    makerFee: fee,
    spread: (Number(firm.spreadBps) || 5) / 10000,
  };
}

export function nextBarClose(ts, tf) {
  const barMs = TF_MS[tf] || TF_MS["4h"];
  return Math.floor(ts / barMs) * barMs + barMs;
}

export function buildInitialAccount(bot, firm, now = Date.now()) {
  const rules = firmRulesFor(firm);
  return {
    accountId: challengeAccountId(bot.id, firm.id),
    botId: bot.id,
    botName: bot.name,
    strategyId: bot.strategyId,
    symbol: bot.symbol,
    tf: bot.tf,
    firmId: firm.id,
    firmName: firm.name,
    program: firm.program,
    accountSize: CHALLENGE_ACCOUNT_SIZE,
    rules,
    paperOnly: true,
    promotionAllowed: false,
    queueAllowed: false,
    status: "running", // running | phase2 | passed | failed
    phase: 1,
    startedAt: now,
    phaseStartedAt: now,
    phase1PassedAt: null,
    verdictAt: null,
    failReason: null,
    failPhase: null,
    equity: CHALLENGE_ACCOUNT_SIZE,
    equityPct: 0,
    phaseEquityPct: 0,
    targetPct: rules.phase1TargetPct,
    progressToTargetPct: 0,
    peakEquity: CHALLENGE_ACCOUNT_SIZE,
    maxDailyLossPctSeen: 0,
    todayLossPct: 0,
    maxTotalDdPctSeen: 0,
    dailyHeadroomPct: rules.maxDailyLossPct,
    totalHeadroomPct: rules.maxTotalDdPct,
    tradingDays: 0,
    phaseTradingDays: 0,
    tradesCount: 0,
    phaseTradesCount: 0,
    bestTradeSharePct: 0,
    openPosition: null,
    lastBarAt: null,
    lastRunAt: null,
    nextBarCloseAt: nextBarClose(now, bot.tf),
    dataProvider: null,
    dataWarning: null,
    equityHistory: [{ t: now, v: CHALLENGE_ACCOUNT_SIZE }],
    version: NOSTRO_CHALLENGE_VERSION,
  };
}

/**
 * Evaluate ONE challenge phase over rebased equity points.
 * points: [{t, v, low}] ascending, v/low are raw curve equity; v0 is the curve value
 * at phase start (the phase balance is accountSize, rebased from v0).
 * trades: closed trades of the phase [{entryAt, at, pnl}] plus optionally the open
 * position's entry marker {entryAt, open:true} for trading-day counting.
 */
export function evaluatePhase({ points, trades, rules, v0, targetPct, phaseBalance = CHALLENGE_ACCOUNT_SIZE }) {
  const out = {
    status: "running", failReason: null, failedAt: null, passedAt: null, passedIndex: null,
    equity: phaseBalance, equityPct: 0, peakEquity: phaseBalance,
    maxDailyLossPctSeen: 0, todayLossPct: 0, todayKey: null,
    maxTotalDdPctSeen: 0, totalHeadroomPct: rules.maxTotalDdPct, dailyHeadroomPct: rules.maxDailyLossPct,
    tradingDays: 0, tradesCount: 0, bestTradeSharePct: 0,
  };
  if (!Array.isArray(points) || !points.length || !(v0 > 0)) return out;
  const ddAmount = (Number(rules.maxTotalDdPct) || 0) / 100 * phaseBalance;
  const dailyLimit = Number(rules.maxDailyLossPct) || 0;
  const sortedTrades = [...(trades || [])].sort((a, b) => (a.entryAt || 0) - (b.entryAt || 0));
  let ti = 0;
  const tradeDays = new Set();
  const closedSoFar = [];
  let peakCloseEq = phaseBalance; // trailing anchor: EOD closing high-water (rebased $)
  let dayKey = null;
  let dayStartEq = phaseBalance;
  let prevCloseEq = phaseBalance;
  let todayMaxDrop = 0;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const eq = (pt.v / v0) * phaseBalance;
    const lowEq = ((Number.isFinite(pt.low) ? pt.low : pt.v) / v0) * phaseBalance;
    const key = dayKeyOf(pt.t);
    if (key !== dayKey) {
      // New day: the trailing floor is set by closes through the previous day (EOD trail).
      if (dayKey !== null && prevCloseEq > peakCloseEq) peakCloseEq = prevCloseEq;
      dayKey = key;
      dayStartEq = prevCloseEq;
      todayMaxDrop = 0;
      out.todayKey = key;
    }
    while (ti < sortedTrades.length && (sortedTrades[ti].entryAt || 0) <= pt.t) {
      tradeDays.add(dayKeyOf(sortedTrades[ti].entryAt));
      if (!sortedTrades[ti].open) closedSoFar.push(sortedTrades[ti]);
      ti += 1;
    }
    out.tradingDays = tradeDays.size;
    out.equity = round2(eq);
    out.equityPct = round2(((eq - phaseBalance) / phaseBalance) * 100);
    if (eq > out.peakEquity) out.peakEquity = round2(eq);

    // Daily loss from start-of-day equity, on intrabar worst equity.
    const dailyDrop = dayStartEq > 0 ? Math.max(0, ((dayStartEq - lowEq) / dayStartEq) * 100) : 0;
    if (dailyDrop > todayMaxDrop) todayMaxDrop = dailyDrop;
    if (dailyDrop > out.maxDailyLossPctSeen) out.maxDailyLossPctSeen = round2(dailyDrop);
    out.todayLossPct = round2(todayMaxDrop);

    // Max loss: static anchor = phase balance; trailing anchor = EOD closing HWM.
    const anchorEq = rules.trailingDd ? peakCloseEq : phaseBalance;
    const ddUsedPct = ddAmount > 0 ? Math.max(0, ((anchorEq - lowEq) / phaseBalance) * 100) : 0;
    if (ddUsedPct > out.maxTotalDdPctSeen) out.maxTotalDdPctSeen = round2(ddUsedPct);
    out.totalHeadroomPct = round2(Math.max(0, ((eq - (anchorEq - ddAmount)) / phaseBalance) * 100));
    out.dailyHeadroomPct = round2(Math.max(0, dailyLimit - todayMaxDrop));

    if (out.status === "running") {
      if (dailyLimit > 0 && dailyDrop >= dailyLimit) {
        out.status = "failed";
        out.failedAt = pt.t;
        out.failReason = `daily_loss: daily loss ${dailyDrop.toFixed(2)}% >= limit ${dailyLimit}% on ${key}`;
      } else if (ddAmount > 0 && ddUsedPct >= Number(rules.maxTotalDdPct)) {
        out.status = "failed";
        out.failedAt = pt.t;
        out.failReason = `max_drawdown: drawdown ${ddUsedPct.toFixed(2)}% >= limit ${rules.maxTotalDdPct}% (${rules.trailingDd ? "trailing EOD" : "static"}) on ${key}`;
      }
    }

    if (out.status === "running" && targetPct > 0 && eq >= phaseBalance * (1 + targetPct / 100)) {
      const daysOk = out.tradingDays >= (Number(rules.minTradingDays) || 0);
      const tradesOk = closedSoFar.length >= (Number(rules.minTrades) || 0);
      if (daysOk && tradesOk) {
        // Consistency cap, where the firm defines one, is judged at the pass moment
        // on closed trades: best trade share of total positive PnL (codebase definition).
        const pos = closedSoFar.filter((t) => (t.pnl || 0) > 0);
        const sumPos = pos.reduce((s, t) => s + (t.pnl || 0), 0);
        const best = pos.reduce((m, t) => Math.max(m, t.pnl || 0), 0);
        out.bestTradeSharePct = sumPos > 0 ? round2((best / sumPos) * 100) : 0;
        if (rules.consistencyMaxPct != null && out.bestTradeSharePct > Number(rules.consistencyMaxPct)) {
          out.status = "failed";
          out.failedAt = pt.t;
          out.failReason = `consistency: best trade is ${out.bestTradeSharePct}% of positive PnL > cap ${rules.consistencyMaxPct}% at phase pass on ${key}`;
        } else {
          out.status = "passed";
          out.passedAt = pt.t;
          out.passedIndex = i;
        }
      }
    }
    prevCloseEq = eq;
    if (out.status !== "running") break;
  }
  out.tradesCount = closedSoFar.length;
  return out;
}

// ---------------------------------------------------------------------------
// Persistence (SQLite, data/alta.db) + the runner cycle.
// ---------------------------------------------------------------------------

export function openChallengeDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 15000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS nostro_challenge_accounts (
      account_id TEXT PRIMARY KEY, bot_id TEXT, firm_id TEXT, status TEXT,
      updated_at TEXT, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nostro_challenge_trades (
      account_id TEXT NOT NULL, trade_key TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (account_id, trade_key)
    );
    CREATE TABLE IF NOT EXISTS nostro_challenge_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
      at TEXT NOT NULL, kind TEXT NOT NULL, data TEXT
    );
  `);
  return db;
}

function loadAccounts(db) {
  const rows = db.prepare("SELECT data FROM nostro_challenge_accounts").all();
  return rows.map((r) => JSON.parse(r.data));
}

function saveAccount(db, acct) {
  db.prepare(`INSERT INTO nostro_challenge_accounts (account_id, bot_id, firm_id, status, updated_at, data)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data = excluded.data`)
    .run(acct.accountId, acct.botId, acct.firmId, acct.status, new Date().toISOString(), JSON.stringify(acct));
}

function pushEvent(db, accountId, kind, data) {
  db.prepare("INSERT INTO nostro_challenge_events (account_id, at, kind, data) VALUES (?, ?, ?, ?)")
    .run(accountId, new Date().toISOString(), kind, JSON.stringify(data || {}));
}

function appendTrades(db, accountId, trades) {
  const stmt = db.prepare("INSERT OR IGNORE INTO nostro_challenge_trades (account_id, trade_key, data) VALUES (?, ?, ?)");
  let added = 0;
  for (const t of trades) {
    const key = [t.entryAt || "", t.at || "", t.dir || "", t.entry || ""].join("|");
    const res = stmt.run(accountId, key, JSON.stringify(t));
    if (res.changes > 0) added += 1;
  }
  return added;
}

function writeFileAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function downsample(points, max = 500) {
  if (points.length <= max) return points;
  const step = Math.ceil(points.length / max);
  const out = points.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
  return out;
}

/** Run one bot x firm account forward from its stored state. Mutates `acct`. */
async function processAccount(db, acct, matrixEntry, now) {
  const { bot, firm } = matrixEntry;
  const terminal = acct.status === "passed" || acct.status === "failed";
  if (terminal) return { skipped: "terminal" };

  const candles = await getCandles(bot.symbol, bot.tf, { limit: 1100 }).catch(() => null);
  if (!candles || candles.__synthetic || candles.length < 120) {
    acct.dataWarning = candles?.__synthetic ? "synthetic data refused" : "insufficient candles";
    acct.lastRunAt = now;
    return { skipped: "data" };
  }
  acct.dataWarning = null;
  acct.dataProvider = candles.__provider || null;

  const startIdx = candles.findIndex((c) => c.t >= acct.startedAt);
  if (startIdx < 0) { acct.lastRunAt = now; return { skipped: "no-bars-yet" }; }

  const params = { ...defaultsFor(bot.strategyId), ...(bot.params || {}) };
  const cfg = { ...firmBacktestCfg(firm, bot), startIdx };
  const res = runBacktest(candles, bot.strategyId, params, cfg);

  const points = (res.curve || []).filter((p) => p.t >= acct.startedAt);
  const allTrades = (res.trades || []).filter((t) => (t.entryAt || 0) >= acct.startedAt);
  // A trailing 'eod' trade at the final bar is the engine force-closing a position
  // that is in reality still open. It is not a closed trade.
  let openPosition = null;
  const closedTrades = [];
  for (const t of allTrades) {
    if (t.reason === "eod" && t.exitIdx === candles.length - 1) {
      openPosition = {
        dir: t.dir, entry: t.entry, entryAt: t.entryAt, units: t.units,
        markPrice: candles[candles.length - 1].c,
        unrealizedPnl: round2(t.pnl),
      };
    } else {
      closedTrades.push(t);
    }
  }
  acct.openPosition = openPosition;
  acct.lastBarAt = points.length ? points[points.length - 1].t : acct.lastBarAt;
  acct.nextBarCloseAt = nextBarClose(now, bot.tf);

  const rules = acct.rules;
  const tradeFeed = [
    ...closedTrades.map((t) => ({ entryAt: t.entryAt, at: t.at, pnl: t.pnl })),
    ...(openPosition ? [{ entryAt: openPosition.entryAt, open: true, pnl: 0 }] : []),
  ];
  const prevStatus = acct.status;
  const prevPhase = acct.phase;

  const p1 = evaluatePhase({
    points, trades: tradeFeed, rules, v0: acct.accountSize, targetPct: rules.phase1TargetPct,
  });
  let active = p1;
  let phase = 1;
  let displayPoints = points.map((p) => ({ t: p.t, v: round2((p.v / acct.accountSize) * acct.accountSize) }));

  if (p1.status === "passed" && (Number(rules.phase2TargetPct) || 0) > 0) {
    acct.phase1PassedAt = acct.phase1PassedAt || p1.passedAt;
    const passPoint = points[p1.passedIndex];
    const p2Points = points.slice(p1.passedIndex);
    const p2Trades = tradeFeed.filter((t) => (t.entryAt || 0) >= p1.passedAt);
    const p2 = evaluatePhase({
      points: p2Points, trades: p2Trades, rules, v0: passPoint.v, targetPct: rules.phase2TargetPct,
    });
    active = p2;
    phase = 2;
    displayPoints = [
      ...points.slice(0, p1.passedIndex + 1).map((p) => ({ t: p.t, v: round2(p.v) })),
      ...p2Points.slice(1).map((p) => ({ t: p.t, v: round2((p.v / passPoint.v) * acct.accountSize) })),
    ];
    if (p2.status === "passed") {
      acct.status = "passed";
      acct.verdictAt = p2.passedAt;
    } else if (p2.status === "failed") {
      acct.status = "failed";
      acct.failReason = p2.failReason;
      acct.failPhase = 2;
      acct.verdictAt = p2.failedAt;
    } else {
      acct.status = "phase2";
    }
  } else if (p1.status === "passed") {
    acct.phase1PassedAt = acct.phase1PassedAt || p1.passedAt;
    acct.status = "passed";
    acct.verdictAt = p1.passedAt;
  } else if (p1.status === "failed") {
    acct.status = "failed";
    acct.failReason = p1.failReason;
    acct.failPhase = 1;
    acct.verdictAt = p1.failedAt;
  } else {
    acct.status = "running";
  }

  acct.phase = acct.status === "passed" ? phase : (acct.status === "phase2" ? 2 : phase);
  acct.phaseStartedAt = phase === 2 && acct.phase1PassedAt ? acct.phase1PassedAt : acct.startedAt;
  acct.equity = active.equity;
  acct.phaseEquityPct = active.equityPct;
  acct.equityPct = round2(((displayPoints.length ? displayPoints[displayPoints.length - 1].v : acct.accountSize) - acct.accountSize) / acct.accountSize * 100);
  acct.targetPct = phase === 2 ? rules.phase2TargetPct : rules.phase1TargetPct;
  acct.progressToTargetPct = acct.targetPct > 0
    ? round2(Math.max(0, Math.min(100, (active.equityPct / acct.targetPct) * 100)))
    : 100;
  acct.peakEquity = Math.max(acct.peakEquity || acct.accountSize, active.peakEquity);
  acct.maxDailyLossPctSeen = active.maxDailyLossPctSeen;
  acct.todayLossPct = active.todayLossPct;
  acct.maxTotalDdPctSeen = active.maxTotalDdPctSeen;
  acct.dailyHeadroomPct = active.dailyHeadroomPct;
  acct.totalHeadroomPct = active.totalHeadroomPct;
  acct.phaseTradingDays = active.tradingDays;
  acct.phaseTradesCount = active.tradesCount;
  acct.tradingDays = new Set(closedTrades.map((t) => dayKeyOf(t.entryAt || t.at || acct.startedAt))).size;
  acct.tradesCount = closedTrades.length;
  acct.bestTradeSharePct = active.bestTradeSharePct;
  acct.equityHistory = downsample(displayPoints);
  acct.lastRunAt = now;

  const added = appendTrades(db, acct.accountId, closedTrades);
  if (acct.status !== prevStatus || acct.phase !== prevPhase) {
    if (acct.status === "phase2") pushEvent(db, acct.accountId, "phase1_passed", { at: acct.phase1PassedAt, firm: acct.firmId, bot: acct.botId });
    if (acct.status === "passed") pushEvent(db, acct.accountId, "challenge_passed", { at: acct.verdictAt, firm: acct.firmId, bot: acct.botId, trades: acct.tradesCount, tradingDays: acct.tradingDays });
    if (acct.status === "failed") pushEvent(db, acct.accountId, "challenge_failed", { at: acct.verdictAt, firm: acct.firmId, bot: acct.botId, phase: acct.failPhase, reason: acct.failReason });
  }
  return { added, points: points.length, trades: closedTrades.length };
}

/** One full simulation cycle: ensure the matrix exists, advance every live account. */
export async function runChallengeCycle({ rootDir, now = Date.now() } = {}) {
  const dbPath = path.resolve(rootDir, "data/alta.db");
  const db = openChallengeDb(dbPath);
  try {
    const matrix = buildChallengeMatrix();
    const byId = new Map(matrix.map((m) => [challengeAccountId(m.bot.id, m.firm.id), m]));
    let accounts = loadAccounts(db);
    const known = new Set(accounts.map((a) => a.accountId));
    db.exec("BEGIN");
    try {
      for (const m of matrix) {
        const id = challengeAccountId(m.bot.id, m.firm.id);
        if (!known.has(id)) {
          const acct = buildInitialAccount(m.bot, m.firm, now);
          saveAccount(db, acct);
          pushEvent(db, id, "account_opened", { bot: m.bot.id, firm: m.firm.id, accountSize: acct.accountSize, startedAt: now });
          accounts.push(acct);
        }
      }
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }

    const results = [];
    for (const acct of accounts) {
      const m = byId.get(acct.accountId);
      if (!m) continue;
      try {
        const r = await processAccount(db, acct, m, now);
        results.push({ accountId: acct.accountId, status: acct.status, ...r });
      } catch (e) {
        results.push({ accountId: acct.accountId, error: e.message });
      }
    }
    db.exec("BEGIN");
    try {
      for (const acct of accounts) saveAccount(db, acct);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }

    const snapshot = {
      version: NOSTRO_CHALLENGE_VERSION,
      generatedAt: new Date(now).toISOString(),
      paperOnly: true,
      promotionAllowed: false,
      note: "Forward paper challenge simulation on live data. This is the proof surface; backtest results elsewhere on the page are historical screening only.",
      accounts: accounts
        .map((a) => ({ ...a, equityHistory: downsample(a.equityHistory || [], 160) }))
        .sort((x, y) => x.botId.localeCompare(y.botId) || x.firmId.localeCompare(y.firmId)),
      summary: {
        total: accounts.length,
        running: accounts.filter((a) => a.status === "running").length,
        phase2: accounts.filter((a) => a.status === "phase2").length,
        passed: accounts.filter((a) => a.status === "passed").length,
        failed: accounts.filter((a) => a.status === "failed").length,
      },
    };
    const snapPath = path.resolve(rootDir, CHALLENGE_SNAPSHOT_FILE);
    fs.mkdirSync(path.dirname(snapPath), { recursive: true });
    writeFileAtomic(snapPath, JSON.stringify(snapshot, null, 2));
    return { accounts: accounts.length, results, summary: snapshot.summary };
  } finally {
    db.close();
  }
}
