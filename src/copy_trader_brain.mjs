// Copy-Trader Brain — learns from the most successful real lead traders (OKX copy trading)
// and builds a mimic bot for each of them.
//
// Runs inside the local 24/7 brain step (brain_cycle.mjs) on the Base Server, on the same
// SQLite warehouse as the rest of the firm:
//
//   1. SPLIT    — every real lead trader is classified as DAY (most trades closed within
//                 24h) or SWING (most trades held longer than 24h), from their real closed
//                 trade history (OKX public API: no key, no demo data).
//   2. STORE    — each trader gets a separate data store in SQLite: profile row
//                 (copy_traders) + every real closed trade (copy_trader_trades).
//   3. DISCOVER — deterministic pattern mining on each trader's own trades: symbol, side,
//                 entry-hour bucket, leverage class and combinations. Every pattern is
//                 learned on the first 65% of the history (train) and tested on the last
//                 35% (out-of-sample). Verdicts go to copy_trader_patterns.
//   4. MIMIC    — the best out-of-sample pattern (or a pair of conditions) becomes the
//                 trader's bot rule. The rule is replayed on the trader's full history and
//                 compared with the trader's own win rate, profit factor and average PnL.
//                 Only a rule that keeps up with the trader (within tolerance) and is
//                 profitable on history reaches stage `live_testing`.
//   5. LIVE     — a live_testing / proven bot follows the trader's real-time positions.
//                 Matching positions are recorded as paper follows (copy_trader_follows)
//                 and settled with the trader's real closed trade when it appears in the
//                 OKX history. After 5 closed follows: consistent profit → `proven`,
//                 losing → `rejected`. Nothing here sends real orders.

import * as brainDb from '../brain_db.mjs';
import { handleTradersRequest } from '../netlify/functions/traders.mjs';

export const COPY_STYLES = {
  day: { id: 'day', label: 'סוחר יומי (Day Trader)', note: 'רוב העסקאות נסגרות בתוך פחות מ-24 שעות' },
  swing: { id: 'swing', label: 'סוחר סווינג (Swing Trader)', note: 'רוב העסקאות מוחזקות יותר מ-24 שעות' },
};

const MIN_TOTAL_TRADES = 20;
const MIN_BOT_TRADES = 10;
const MIN_LIVE_CLOSED_FOR_VERDICT = 5;

function round(n, d = 2) {
  const p = 10 ** d;
  return Math.round((Number(n) || 0) * p) / p;
}

function median(values) {
  const arr = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function fmtHold(minutes) {
  const m = Number(minutes) || 0;
  if (m < 60) return `${Math.round(m)} דק׳`;
  if (m < 1440) return `${(m / 60).toFixed(1)} שע׳`;
  return `${(m / 1440).toFixed(1)} ימים`;
}

/** Same composite profitability score used by the copy brain. */
export function scoreTrader(trader) {
  const roi = Number(trader?.roiPct) || 0;
  const wr = Number(trader?.winRatePct) || 0;
  const pnl = Number(trader?.pnlUsd) || 0;
  const days = Number(trader?.leadDays) || 0;
  const aum = Number(trader?.aumUsd) || 0;
  let score = 0;
  score += Math.min(40, roi * 0.8);
  score += Math.min(20, wr * 0.2);
  score += Math.min(15, Math.log10(Math.max(1, pnl)) * 3);
  score += Math.min(15, days / 12);
  score += Math.min(10, aum / 50000);
  return Math.round(Math.max(0, Math.min(100, score)));
}

/** Classify a trader as day or swing from the real hold times of their closed trades. */
export function classifyStyle(trades = []) {
  const n = trades.length;
  if (!n) {
    return { style: 'unknown', daySharePct: 0, medianHoldMinutes: 0, reason: 'אין היסטוריית עסקאות סגורות' };
  }
  const holds = trades.map((t) => Math.max(0, Number(t.holdMinutes) || 0));
  const medianHold = median(holds);
  const intraday = holds.filter((h) => h < 1440).length;
  const daySharePct = (intraday / n) * 100;
  const isDay = daySharePct >= 50 || medianHold < 1440;
  return {
    style: isDay ? 'day' : 'swing',
    daySharePct: round(daySharePct, 1),
    medianHoldMinutes: Math.round(medianHold),
    reason: isDay
      ? `${Math.round(daySharePct)}% מהעסקאות נסגרות תוך פחות מ-24 שעות · חציון החזקה ${fmtHold(medianHold)} → סוחר יומי`
      : `${Math.round(100 - daySharePct)}% מהעסקאות מוחזקות יותר מ-24 שעות · חציון החזקה ${fmtHold(medianHold)} → סוחר סווינג`,
  };
}

/** Win rate, average PnL % and profit factor on a list of trades (pnlPct = realized % on margin). */
export function computeMetrics(trades = []) {
  const n = trades.length;
  if (!n) {
    return {
      samples: 0, wins: 0, losses: 0, winRatePct: 0, avgPnlPct: 0, medianPnlPct: 0,
      avgWinPct: 0, avgLossPct: 0, profitFactor: 0, expectancyPct: 0, totalPnlPct: 0,
      avgLever: 0, avgHoldMinutes: 0, longBiasPct: 0,
    };
  }
  const pnls = trades.map((t) => Number(t.pnlPct) || 0);
  const wins = trades.filter((t) => (Number(t.pnlPct) || 0) > 0);
  const losses = trades.filter((t) => (Number(t.pnlPct) || 0) <= 0);
  const grossWin = pnls.filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const grossLoss = Math.abs(pnls.filter((v) => v < 0).reduce((s, v) => s + v, 0));
  const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0);
  return {
    samples: n,
    wins: wins.length,
    losses: losses.length,
    winRatePct: round((wins.length / n) * 100, 2),
    avgPnlPct: round(avg(pnls), 2),
    medianPnlPct: round(median(pnls), 2),
    avgWinPct: round(avg(wins.map((t) => Number(t.pnlPct) || 0)), 2),
    avgLossPct: round(avg(losses.map((t) => Number(t.pnlPct) || 0)), 2),
    profitFactor: round(grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0), 3),
    expectancyPct: round(avg(pnls), 2),
    totalPnlPct: round(pnls.reduce((s, v) => s + v, 0), 2),
    avgLever: round(avg(trades.map((t) => Number(t.lever) || 0)), 2),
    avgHoldMinutes: Math.round(avg(trades.map((t) => Number(t.holdMinutes) || 0))),
    longBiasPct: round((trades.filter((t) => t.side === 'long').length / n) * 100, 1),
  };
}

// ---------------------------------------------------------------------------
// Feature extraction & conditions (all entry-time known → usable for live follows)
// ---------------------------------------------------------------------------

function hourBucketOf(ts) {
  const d = new Date(Number(ts) || 0);
  const h = d.getUTCHours();
  const start = Math.floor(h / 6) * 6;
  const label = `${String(start).padStart(2, '0')}-${String(start + 6).padStart(2, '0')} UTC`;
  return label;
}

function buildFeature(trade, medianLever) {
  const closeTs = Number(trade.closeTs ?? trade.closedAt) || 0;
  const openTs = Number(trade.openTs ?? trade.openTime) || (closeTs - (Number(trade.holdMinutes) || 0) * 60000);
  const lever = Number(trade.lever) || 0;
  return {
    symbol: String(trade.symbol || '').toUpperCase(),
    instId: trade.instId || '',
    side: trade.side === 'short' ? 'short' : 'long',
    pnlPct: Number(trade.pnlPct) || 0,
    pnlUsd: Number(trade.pnlUsd) || 0,
    lever,
    holdMinutes: Number(trade.holdMinutes) || 0,
    openTs,
    closeTs,
    hourBucket: hourBucketOf(openTs),
    leverClass: lever > (Number(medianLever) || 0) ? 'lever_high' : 'lever_low',
  };
}

function conditionLabel(key, value) {
  if (key === 'symbol') return `נכס ${value}`;
  if (key === 'side') return value === 'long' ? 'רק לונג' : 'רק שורט';
  if (key === 'hourBucket') return `כניסה בשעות ${value}`;
  if (key === 'leverClass') return value === 'lever_high' ? 'מינוף מעל החציון של הסוחר' : 'מינוף מתחת לחציון של הסוחר';
  return `${key}=${value}`;
}

function conditionsText(conditions = {}) {
  return Object.entries(conditions).map(([k, v]) => conditionLabel(k, v)).join(' + ');
}

function matchConditions(conditions = {}, feat) {
  for (const [k, v] of Object.entries(conditions || {})) {
    if (feat[k] !== v) return false;
  }
  return true;
}

function candidateConditions(feats) {
  const list = [];
  const countBy = (key) => {
    const map = new Map();
    for (const f of feats) map.set(f[key], (map.get(f[key]) || 0) + 1);
    return map;
  };
  const add = (kind, conditions) => list.push({
    kind,
    conditions,
    key: `${kind}|${Object.values(conditions).join('|')}`,
    label: conditionsText(conditions),
  });

  for (const [sym, c] of countBy('symbol')) if (sym && c >= 6) add('symbol', { symbol: sym });
  for (const [side, c] of countBy('side')) if (c >= 6) add('side', { side });
  for (const [hb, c] of countBy('hourBucket')) if (c >= 6) add('hour_bucket', { hourBucket: hb });
  for (const [lc, c] of countBy('leverClass')) if (c >= 6) add('lever_class', { leverClass: lc });

  const pairs = [
    ['symbol_side', 'symbol', 'side', 6],
    ['side_hour', 'side', 'hourBucket', 8],
    ['symbol_hour', 'symbol', 'hourBucket', 6],
    ['side_lever', 'side', 'leverClass', 8],
  ];
  for (const [kind, a, b, min] of pairs) {
    const seen = new Set();
    for (const f of feats) {
      const conditions = { [a]: f[a], [b]: f[b] };
      if (!conditions[a] || !conditions[b]) continue;
      const k = `${kind}|${conditions[a]}|${conditions[b]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const c = feats.filter((x) => matchConditions(conditions, x)).length;
      if (c >= min) add(kind, conditions);
    }
  }
  return list;
}

function evaluatePattern(cond, trainFeats, testFeats, baseTrain, baseTest) {
  const train = trainFeats.filter((f) => matchConditions(cond.conditions, f));
  const test = testFeats.filter((f) => matchConditions(cond.conditions, f));
  const trM = computeMetrics(train);
  const teM = computeMetrics(test);
  let verdict = 'failed';
  if (trM.samples >= 6 && teM.samples >= 3) {
    const trainOk = trM.avgPnlPct > 0 && trM.winRatePct >= baseTrain.winRatePct - 0.5 && trM.profitFactor >= 1.05;
    const testOk = teM.avgPnlPct > 0 && teM.winRatePct >= baseTest.winRatePct - 2 && teM.profitFactor >= Math.max(1, baseTest.profitFactor * 0.85);
    verdict = trainOk && testOk ? 'proven' : 'failed';
  } else {
    verdict = 'thin';
  }
  return {
    patternKey: `${cond.kind}:${Object.values(cond.conditions).join(':')}`,
    kind: cond.kind,
    label: cond.label,
    conditions: cond.conditions,
    samplesTrain: trM.samples,
    winRateTrain: trM.winRatePct,
    avgPnlTrain: trM.avgPnlPct,
    pfTrain: trM.profitFactor,
    samplesTest: teM.samples,
    winRateTest: teM.winRatePct,
    avgPnlTest: teM.avgPnlPct,
    pfTest: teM.profitFactor,
    lift: round(teM.winRatePct - baseTest.winRatePct, 2),
    verdict,
  };
}

/** Learn + out-of-sample test all patterns for one trader. */
export function discoverPatterns(trades = []) {
  const medianLever = median(trades.map((t) => Number(t.lever) || 0).filter((v) => v > 0));
  const feats = trades
    .map((t) => buildFeature(t, medianLever))
    .filter((f) => f.symbol && f.closeTs > 0)
    .sort((a, b) => a.closeTs - b.closeTs);
  const n = feats.length;
  const cut = Math.max(1, Math.floor(n * 0.65));
  const trainFeats = feats.slice(0, cut);
  const testFeats = feats.slice(cut);
  const baseTrain = computeMetrics(trainFeats);
  const baseTest = computeMetrics(testFeats);

  const patterns = candidateConditions(feats)
    .map((c) => evaluatePattern(c, trainFeats, testFeats, baseTrain, baseTest))
    .sort((a, b) => (b.verdict === 'proven' ? 1 : 0) - (a.verdict === 'proven' ? 1 : 0)
      || (b.pfTest * Math.log(2 + b.samplesTest)) - (a.pfTest * Math.log(2 + a.samplesTest))
      || b.lift - a.lift);

  return { feats, trainFeats, testFeats, baseTrain, baseTest, medianLever, patterns };
}

/** Pick the bot rule and judge how closely it mimics the trader on real history. */
export function buildMimicBot(trader, trades, styleInfo) {
  const traderName = trader.name || trader.id;
  const code = trader.id;
  const base = {
    id: `cb_${code}`,
    traderCode: code,
    traderName,
    style: styleInfo.style,
    liveFollows: 0, liveOpen: 0, liveClosed: 0, liveWins: 0, liveWinRate: 0, liveAvgPnl: 0, livePnlSum: 0,
  };

  if (trades.length < MIN_TOTAL_TRADES) {
    const traderMetrics = computeMetrics(trades);
    return {
      ...base,
      stage: 'collecting',
      rules: { conditions: {}, text: '', medianLever: 0 },
      backtest: { ruleText: '', coveragePct: 0, note: `need ${MIN_TOTAL_TRADES} closed trades` },
      traderMetrics,
      botMetrics: traderMetrics,
      fidelity: 0,
      coverage: 0,
      note: `אוסף נתונים: ${trades.length} עסקאות אמת מתוך ${MIN_TOTAL_TRADES} נדרשות לבניית בוט`,
    };
  }

  const { feats, trainFeats, testFeats, baseTrain, baseTest, medianLever, patterns } = discoverPatterns(trades);
  const traderMetrics = computeMetrics(feats);
  // A rule must actually filter: keep proven patterns that select 15%–90% of the trader's trades.
  const proven = patterns.filter((p) => p.verdict === 'proven').filter((p) => {
    const cov = feats.filter((f) => matchConditions(p.conditions, f)).length / Math.max(1, feats.length);
    return cov >= 0.15 && cov <= 0.9;
  });

  let ruleConditions = {};
  let rulePattern = null;
  let ruleText = '';

  if (proven.length) {
    // Primary: best proven pattern by out-of-sample profit factor × sample size.
    rulePattern = proven[0];
    ruleConditions = { ...rulePattern.conditions };

    // Try one extra condition from a different dimension (max 2 conditions, never more).
    let best = { conditions: ruleConditions, test: evaluateConditions(ruleConditions, trainFeats, testFeats, baseTrain, baseTest).test, lifted: false };
    if (Object.keys(ruleConditions).length === 1) {
      for (const cand of proven.slice(1)) {
        const keys = Object.keys(cand.conditions);
        if (keys.length !== 1 || keys[0] in ruleConditions) continue;
        const merged = { ...ruleConditions, ...cand.conditions };
        const ev = evaluateConditions(merged, trainFeats, testFeats, baseTrain, baseTest);
        const cov = ev.train.samples / Math.max(1, trainFeats.length);
        if (cov < 0.3 || ev.test.samples < 3) continue;
        const better = ev.test.profitFactor > best.test.profitFactor * 1.02
          || (ev.test.profitFactor >= best.test.profitFactor * 0.98 && ev.test.avgPnlPct > best.test.avgPnlPct);
        if (ev.test.avgPnlPct > 0 && ev.test.winRatePct >= baseTest.winRatePct && better) {
          best = { conditions: merged, test: ev.test, lifted: true };
        }
      }
      if (best.lifted) ruleConditions = best.conditions;
    }
    ruleText = conditionsText(ruleConditions);
  }

  const evalAll = evaluateConditions(ruleConditions, trainFeats, testFeats, baseTrain, baseTest);
  const matched = Object.keys(ruleConditions).length ? feats.filter((f) => matchConditions(ruleConditions, f)) : [];
  const botMetrics = computeMetrics(matched);
  const coverage = feats.length ? matched.length / feats.length : 0;

  const profitable = botMetrics.avgPnlPct > 0 && botMetrics.profitFactor >= 1.05;
  const winGapPp = round(traderMetrics.winRatePct - botMetrics.winRatePct, 2);
  const matchesTrader = !!rulePattern
    && winGapPp <= 5
    && botMetrics.avgPnlPct >= traderMetrics.avgPnlPct * 0.9
    && botMetrics.profitFactor >= traderMetrics.profitFactor * 0.9;
  const testOk = !!rulePattern
    && evalAll.test.samples >= 3
    && evalAll.test.avgPnlPct > 0
    && evalAll.test.profitFactor >= 1.0
    && evalAll.test.winRatePct >= baseTest.winRatePct - 5;

  let stage = 'researching';
  let note = '';
  if (matched.length < MIN_BOT_TRADES) {
    stage = 'researching';
    note = rulePattern
      ? `נמצא דפוס (${ruleText}) אבל הוא מתאים רק ל-${matched.length} עסקאות — מעט מדי לבוט`
      : `אין עדיין דפוס שעבר בדיקת OOS מתוך ${patterns.length} דפוסים שנבדקו`;
  } else if (profitable && matchesTrader && testOk && coverage >= 0.25) {
    stage = 'live_testing';
    note = `הבוט משחזר את הסוחר: ${ruleText} · כיסוי ${round(coverage * 100, 0)}% · פער Win-rate ${winGapPp >= 0 ? '+' : ''}${winGapPp} נק׳ · מוכן לבדיקה חיה על פוזיציות אמת`;
  } else if (profitable && testOk) {
    stage = 'backtested';
    note = `הדפוס רווחי ויציב ב-OOS (${ruleText}) אבל הדמיון לסוחר חלקי: פער Win-rate ${winGapPp} נק׳ · כיסוי ${round(coverage * 100, 0)}%`;
  } else {
    stage = 'researching';
    note = rulePattern
      ? `הדפוס ${ruleText} לא שמר על היתרון ב-OOS (${round(evalAll.test.avgPnlPct, 1)}% לעסקה) — ממשיך לחפש`
      : `אין עדיין דפוס שעבר בדיקת OOS מתוך ${patterns.length} דפוסים שנבדקו`;
  }

  const pfRatio = traderMetrics.profitFactor > 0 ? botMetrics.profitFactor / traderMetrics.profitFactor : 0;
  const pnlRatio = traderMetrics.avgPnlPct > 0 ? botMetrics.avgPnlPct / traderMetrics.avgPnlPct : 0;
  const fidelity = matched.length
    ? Math.max(0, Math.min(100, Math.round(100 - Math.max(0, winGapPp) * 4 - Math.max(0, 1 - pnlRatio) * 35 - Math.max(0, 1 - pfRatio) * 35)))
    : 0;

  return {
    ...base,
    stage,
    rules: {
      conditions: ruleConditions,
      text: ruleText,
      medianLever,
      primaryKind: rulePattern?.kind || null,
      provenPatterns: proven.length,
      patternsTested: patterns.length,
    },
    backtest: {
      ruleText,
      conditions: ruleConditions,
      coveragePct: round(coverage * 100, 1),
      train: evalAll.train,
      test: evalAll.test,
      traderTest: baseTest,
      traderFull: traderMetrics,
      traderTrain: baseTrain,
      winGapPp,
      matchesTrader,
      profitable,
      testOk,
    },
    traderMetrics,
    botMetrics,
    fidelity,
    coverage: round(coverage * 100, 1),
    note,
  };
}

function evaluateConditions(conditions, trainFeats, testFeats, baseTrain, baseTest) {
  const tr = trainFeats.filter((f) => matchConditions(conditions, f));
  const te = testFeats.filter((f) => matchConditions(conditions, f));
  return {
    train: computeMetrics(tr),
    test: computeMetrics(te),
    baseTrain,
    baseTest,
  };
}

// ---------------------------------------------------------------------------
// Sync one real trader: history → profile → separate trade store → patterns → bot
// ---------------------------------------------------------------------------

function normalizeForStore(t) {
  const openTime = Number(t.openTime) || 0;
  const closedAt = Number(t.closedAt) || 0;
  const holdMinutes = Number(t.holdMinutes) || (openTime && closedAt > openTime ? Math.round((closedAt - openTime) / 60000) : 0);
  return {
    subPosId: t.subPosId || '',
    instId: t.instId,
    symbol: t.symbol,
    side: t.side === 'short' ? 'short' : 'long',
    entry: Number(t.entry) || 0,
    exit: Number(t.exit) || 0,
    pnlUsd: Number(t.pnlUsd) || 0,
    pnlPct: Number(t.pnlPct) || 0,
    lever: Number(t.lever) || 0,
    marginUsd: Number(t.marginUsd) || 0,
    holdMinutes,
    openTime: openTime || (closedAt ? closedAt - holdMinutes * 60000 : 0),
    openTs: openTime || (closedAt ? closedAt - holdMinutes * 60000 : 0),
    closedAt,
    closeTs: closedAt,
  };
}

export async function syncTrader(leader) {
  const code = String(leader.id || leader.code || '');
  if (!code) return { ok: false, error: 'missing trader code' };
  const hist = await handleTradersRequest({ action: 'history', uniqueCode: code });
  const trades = (hist.trades || []).map(normalizeForStore).filter((t) => t.instId && t.closedAt > 0);
  const styleInfo = classifyStyle(trades);
  const metrics = computeMetrics(trades);
  const leverValues = trades.map((t) => Number(t.lever) || 0).filter((v) => v > 0);
  const medianLever = median(leverValues);

  const okStore = brainDb.replaceCopyTraderTrades(code, trades);
  const bot = buildMimicBot(leader, trades, styleInfo);
  const dataset = discoverPatterns(trades);
  brainDb.replaceCopyPatterns(code, dataset.patterns);
  brainDb.upsertCopyBot(bot);

  const firstTradeTs = trades.length ? Math.min(...trades.map((t) => t.openTs || t.closedAt)) : null;
  const lastTradeTs = trades.length ? Math.max(...trades.map((t) => t.closedAt)) : null;
  brainDb.upsertCopyTrader({
    code,
    name: leader.name || code,
    style: styleInfo.style,
    styleReason: styleInfo.reason,
    score: scoreTrader(leader),
    roiPct: leader.roiPct,
    winRatePct: leader.winRatePct,
    pnlUsd: leader.pnlUsd,
    aumUsd: leader.aumUsd,
    copiers: leader.copiers,
    leadDays: leader.leadDays,
    tradesAnalyzed: trades.length,
    histWinRate: metrics.winRatePct,
    histAvgPnlPct: metrics.avgPnlPct,
    histProfitFactor: metrics.profitFactor,
    histAvgHoldMinutes: metrics.avgHoldMinutes,
    histMedianHoldMinutes: styleInfo.medianHoldMinutes,
    daySharePct: styleInfo.daySharePct,
    histAvgLever: metrics.avgLever,
    histMedianLever: medianLever,
    histLongBiasPct: metrics.longBiasPct,
    firstTradeTs,
    lastTradeTs,
    meta: {
      styleReason: styleInfo.reason,
      patternsTested: dataset.patterns.length,
      provenPatterns: dataset.patterns.filter((p) => p.verdict === 'proven').length,
      exchange: 'OKX public copy trading',
    },
  });

  return {
    ok: true,
    code,
    name: leader.name,
    style: styleInfo.style,
    trades: trades.length,
    stored: okStore,
    patterns: dataset.patterns.length,
    provenPatterns: dataset.patterns.filter((p) => p.verdict === 'proven').length,
    stage: bot.stage,
    fidelity: bot.fidelity,
  };
}

// ---------------------------------------------------------------------------
// Live testing: follow the trader's real-time positions when they match the bot rule
// ---------------------------------------------------------------------------

function followId(code, instId, openedAt, side) {
  return `cf_${code}_${instId}_${openedAt || 0}_${side}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
}

function findClosedTradeForFollow(historyTrades, follow) {
  const instId = follow.instId;
  const side = follow.side;
  const opened = Number(follow.openedAt) || 0;
  let best = null;
  let bestDiff = Infinity;
  for (const t of historyTrades || []) {
    if (t.instId !== instId || t.side !== side) continue;
    const open = Number(t.openTime) || 0;
    const close = Number(t.closedAt) || 0;
    if (open > opened + 300000 || close < opened - 60000) continue;
    const diff = Math.abs(open - opened);
    if (diff < bestDiff) { bestDiff = diff; best = t; }
  }
  return best;
}

export async function followLive(bot, { log = () => {} } = {}) {
  const code = bot.traderCode;
  const conditions = bot.rules?.conditions || {};
  if (!Object.keys(conditions).length) return { ok: false, reason: 'no-rule' };

  let posRes;
  try {
    posRes = await handleTradersRequest({ action: 'positions', uniqueCode: code });
  } catch (err) {
    return { ok: false, error: err.message };
  }
  const positions = posRes.positions || [];
  const openFollows = brainDb.listOpenCopyFollows(code);
  const priorRows = brainDb.listCopyFollows({ traderCode: code, limit: 1000 });
  const firstSight = priorRows.length === 0;
  const liveIds = new Set();

  for (const pos of positions) {
    const feat = buildFeature({
      symbol: pos.symbol,
      instId: pos.instId,
      side: pos.side,
      lever: pos.lever,
      openTime: pos.openedAt,
      closedAt: pos.openedAt,
    }, bot.rules?.medianLever || 0);
    if (!matchConditions(conditions, feat)) continue;
    const id = followId(code, pos.instId, pos.openedAt, pos.side);
    liveIds.add(id);
    const existing = openFollows.find((f) => f.id === id);
    if (!existing && firstSight) {
      // Positions that were already open when the bot went live are only marked as seen:
      // live-testing counts only trades the bot actually saw open after it started.
      brainDb.upsertCopyFollow({
        id,
        traderCode: code,
        botId: bot.id,
        instId: pos.instId,
        symbol: pos.symbol,
        side: pos.side,
        entry: pos.entry || pos.mark,
        mark: pos.mark || pos.entry,
        openedAt: pos.openedAt,
        status: 'seen',
        traderPnlPct: pos.pnlPct,
        ruleNote: bot.rules?.text || '',
        note: 'פוזיציה שכבר היתה פתוחה כשהבוט עלה לבדיקה חיה — לא נספרת',
      });
      continue;
    }
    brainDb.upsertCopyFollow({
      id,
      traderCode: code,
      botId: bot.id,
      instId: pos.instId,
      symbol: pos.symbol,
      side: pos.side,
      entry: existing?.entry || pos.entry || pos.mark,
      mark: pos.mark || existing?.mark || pos.entry,
      openedAt: pos.openedAt,
      status: 'open',
      traderPnlPct: pos.pnlPct,
      ruleNote: bot.rules?.text || '',
    });
  }

  const stillOpen = brainDb.listOpenCopyFollows(code);
  const toClose = stillOpen.filter((f) => !liveIds.has(f.id));
  let historyTrades = null;
  if (toClose.length) {
    try {
      const hist = await handleTradersRequest({ action: 'history', uniqueCode: code });
      historyTrades = hist.trades || [];
    } catch { /* settle by mark below */ }
  }
  let closedNow = 0;
  for (const f of toClose) {
    const t = historyTrades ? findClosedTradeForFollow(historyTrades, f) : null;
    if (t) {
      brainDb.closeCopyFollow(f.id, {
        exit: t.exit,
        pnlPct: t.pnlPct,
        closedAt: t.closedAt || Date.now(),
        note: 'נסגר יחד עם הסוחר · היסטוריית OKX',
      });
    } else {
      const dir = f.side === 'short' ? -1 : 1;
      const entry = Number(f.entry) || 0;
      const mark = Number(f.mark) || entry;
      const pnlPct = entry > 0 && mark > 0 ? ((mark - entry) / entry) * 100 * dir : 0;
      brainDb.closeCopyFollow(f.id, {
        exit: mark,
        pnlPct: round(pnlPct, 2),
        closedAt: Date.now(),
        note: 'נסגר לפי מחיר סימון (העסקה לא נמצאה בהיסטוריה)',
      });
    }
    closedNow += 1;
  }

  // Refresh live statistics and stage transitions from all follows of this trader.
  const all = brainDb.listCopyFollows({ traderCode: code, limit: 1000 }).filter((f) => f.status !== 'seen');
  const closed = all.filter((f) => f.status === 'closed' && f.pnlPct != null);
  const wins = closed.filter((f) => Number(f.pnlPct) > 0);
  const pnlSum = closed.reduce((s, f) => s + (Number(f.pnlPct) || 0), 0);
  const liveAvg = closed.length ? pnlSum / closed.length : 0;
  const liveWinRate = closed.length ? (wins.length / closed.length) * 100 : 0;
  const openCount = all.filter((f) => f.status === 'open').length;

  let stage = bot.stage;
  let note = bot.note || '';
  let moved = false;
  if (closed.length >= MIN_LIVE_CLOSED_FOR_VERDICT && (stage === 'live_testing' || stage === 'proven')) {
    const btWin = Number(bot.botMetrics?.winRatePct) || 0;
    const btAvg = Number(bot.botMetrics?.avgPnlPct) || 0;
    if (liveAvg > 0 && liveWinRate >= Math.max(0, btWin - 10)) {
      if (stage !== 'proven') { stage = 'proven'; moved = true; }
      note = `מוכח בבדיקה חיה: ${closed.length} עסקאות עוקבות · Win-rate ${round(liveWinRate, 1)}% (בקטסט ${round(btWin, 1)}%) · תשואה ממוצעת ${round(liveAvg, 2)}% לעסקה`;
    } else if (liveAvg <= 0) {
      stage = 'rejected';
      moved = true;
      note = `נדחה בבדיקה חיה: ${closed.length} עסקאות עוקבות · Win-rate ${round(liveWinRate, 1)}% · תשואה ממוצעת ${round(liveAvg, 2)}% לעסקה (בקטסט ${round(btAvg, 2)}%)`;
    }
  } else if (closed.length && (stage === 'live_testing' || stage === 'proven')) {
    note = `בבדיקה חיה: ${closed.length}/${MIN_LIVE_CLOSED_FOR_VERDICT} עסקאות נסגרו · Win-rate ${round(liveWinRate, 1)}% · תשואה ממוצעת ${round(liveAvg, 2)}%`;
  }

  brainDb.upsertCopyBot({
    ...bot,
    stage,
    note,
    liveFollows: all.length,
    liveOpen: openCount,
    liveClosed: closed.length,
    liveWins: wins.length,
    liveWinRate: round(liveWinRate, 2),
    liveAvgPnl: round(liveAvg, 2),
    livePnlSum: round(pnlSum, 2),
  });

  if (closedNow) log(`[copy-brain] ${code}: closed ${closedNow} live follows (total ${closed.length})`);
  return { ok: true, open: openCount, closedNow, closed: closed.length, stage, moved };
}

// ---------------------------------------------------------------------------
// Main brain step (called from brain_cycle.mjs and /api/copy-brain)
// ---------------------------------------------------------------------------

export async function runCopyTraderBrainStep(state, {
  log = () => {},
  maxTraders = Number(process.env.COPY_BRAIN_MAX_TRADERS) || 12,
  budgetMs = Number(process.env.COPY_BRAIN_BUDGET_MS) || 120000,
} = {}) {
  const started = Date.now();
  if (!brainDb.isBrainDbAvailable()) return { ok: false, reason: 'sqlite-unavailable' };

  let leaders = [];
  try {
    const res = await handleTradersRequest({ action: 'leaders', limit: '24' });
    leaders = (res.traders || [])
      .map((t) => ({ ...t, score: scoreTrader(t) }))
      .sort((a, b) => (b.score - a.score) || (b.roiPct - a.roiPct))
      .slice(0, Math.max(1, Math.min(24, maxTraders)));
  } catch (err) {
    return { ok: false, reason: `leaders-fetch-failed: ${err.message}` };
  }

  const summaries = [];
  for (const leader of leaders) {
    if (Date.now() - started > budgetMs) break;
    try {
      const s = await syncTrader(leader);
      summaries.push(s);
    } catch (err) {
      log(`[copy-brain] ${leader.id} sync failed: ${err.message}`);
      summaries.push({ ok: false, code: leader.id, name: leader.name, error: err.message });
    }
  }

  // Live-testing and proven bots follow the trader's real-time positions.
  const liveBots = brainDb.listCopyBots({ limit: 20 })
    .filter((b) => b.stage === 'live_testing' || b.stage === 'proven');
  const followResults = [];
  for (const bot of liveBots) {
    if (Date.now() - started > budgetMs * 1.6) break;
    try {
      const r = await followLive(bot, { log });
      followResults.push({ code: bot.traderCode, ...r });
    } catch (err) {
      log(`[copy-brain] follow ${bot.traderCode} failed: ${err.message}`);
    }
  }

  const stats = brainDb.getCopyBrainStats();
  const bots = brainDb.listCopyBots({ limit: 60 });
  const prev = (state && typeof state === 'object' && state.copyTraderBrain) || {};
  const prevStages = prev.stages || {};
  const summary = {
    scanned: leaders.length,
    synced: summaries.filter((s) => s.ok).length,
    day: stats.day,
    swing: stats.swing,
    tradesStored: stats.trades,
    patterns: stats.patterns,
    provenPatterns: stats.provenPatterns,
    liveTesting: stats.liveTesting,
    proven: stats.proven,
    followsOpen: stats.followsOpen,
    follows: stats.follows,
    durationMs: Date.now() - started,
    lastRunAt: Date.now(),
  };

  if (state && typeof state === 'object') {
    state.events = Array.isArray(state.events) ? state.events : [];
    for (const b of bots) {
      const old = prevStages[b.traderCode];
      if (old && old !== b.stage && (b.stage === 'live_testing' || b.stage === 'proven' || b.stage === 'rejected')) {
        const label = b.stage === 'proven' ? 'הוכח בבדיקה חיה' : b.stage === 'rejected' ? 'נדחה בבדיקה חיה' : 'עבר לבדיקה חיה';
        state.events.unshift({
          at: Date.now(),
          level: b.stage === 'rejected' ? 'warn' : 'ok',
          actor: '🧠 מוח חיקוי סוחרים',
          text: `בוט חיקוי ${b.stage === 'proven' ? '✅' : b.stage === 'rejected' ? '❌' : '🚀'} ${label}: ${b.traderName || b.traderCode} (${b.style === 'day' ? 'יומי' : 'סווינג'}) · ${b.note || ''}`,
        });
      }
    }
    if (state.events.length > 350) state.events.length = 350;
    state.copyTraderBrain = {
      ...summary,
      styles: {
        day: { label: COPY_STYLES.day.label, count: stats.day },
        swing: { label: COPY_STYLES.swing.label, count: stats.swing },
      },
      stages: Object.fromEntries(bots.map((b) => [b.traderCode, b.stage])),
      updatedAt: new Date().toISOString(),
    };
  }

  log(`[copy-brain] traders ${stats.traders} (day ${stats.day} / swing ${stats.swing}) · trades ${stats.trades} · patterns ${stats.provenPatterns}/${stats.patterns} proven · bots live_testing ${stats.liveTesting} proven ${stats.proven} · follows open ${stats.followsOpen}/${stats.follows}`);
  return { ok: true, summary, summaries, follows: followResults, stats };
}

// ---------------------------------------------------------------------------
// Report for /api/copy-brain and the UI
// ---------------------------------------------------------------------------

export function getCopyBrainReport({ limitTraders = 30, limitBots = 30, limitPatterns = 80, limitFollows = 60 } = {}) {
  const stats = brainDb.getCopyBrainStats();
  const bots = brainDb.listCopyBots({ limit: limitBots });
  const botByTrader = new Map(bots.map((b) => [b.traderCode, b]));
  const patterns = brainDb.listCopyPatterns({ limit: limitPatterns });
  const follows = brainDb.listCopyFollows({ limit: limitFollows });
  const traders = brainDb.listCopyTraders({ limit: limitTraders }).map((t) => ({
    ...t,
    bot: botByTrader.get(t.code) || null,
    provenPatternsCount: patterns.filter((p) => p.traderCode === t.code && p.verdict === 'proven').length,
  }));
  const day = traders.filter((t) => t.style === 'day');
  const swing = traders.filter((t) => t.style === 'swing');
  return {
    ok: true,
    source: 'OKX Copy Trading · public lead traders (real closed-trade history + live sub-positions)',
    styles: {
      day: { ...COPY_STYLES.day, count: day.length },
      swing: { ...COPY_STYLES.swing, count: swing.length },
    },
    stats,
    groups: { day, swing },
    traders,
    bots,
    patterns,
    follows,
    generatedAt: new Date().toISOString(),
  };
}
