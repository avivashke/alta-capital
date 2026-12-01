// Walk-forward profitability of the whole bot fleet, written as an executable decision.
//
// For every fleet bot this replays the bot's real engine (`runBacktest`) on its own history with
// chronological folds:
//   fold k — tune on blocks 0..k (level usage → trend filters → trade management → strategy
//            params, each selection itself validated on the last quarter of the block), then
//            measure on block k+1, which the tuning has never seen.
// The configuration adopted for live trading is the one chosen on the *last* training block, so
// every live number is backed by the final unseen block, and the pooled out-of-sample record
// says whether the edge survives at all.
//
// Timeframe is measured too. The same bot is replayed on every candidate frame (4h / 1d / 1w and
// its own), because a configuration that cannot earn on 4h after costs must not be forced to trade
// 4h: the fleet adopts the frame whose out-of-sample record is positive, or the bot is disabled.
//
// The output is not a research note: `liveStatus` drives the fleet.
//   • active-tuned → runtime must load `liveConfig` (timeframe + params + level usage + filters)
//   • disabled     → runtime must not trade the bot (fleet skip, no enrollment, no tick)
//   • info-only    → not enough OOS sample to prove or disprove; never claimed profitable
//
// Usage:
//   node scripts/research/bot_profitability.mjs                 # all fleet bots, 3 folds
//   node scripts/research/bot_profitability.mjs --bots=a,b
//   node scripts/research/bot_profitability.mjs --folds=4
//   node scripts/research/bot_profitability.mjs --frames=4h,1d
//   node scripts/research/bot_profitability.mjs --no-push        # report only

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { installFileStorage } from '../../runner/localstorage.mjs';

const argv = process.argv.slice(2);
const noPush = argv.includes('--no-push');
const argVal = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const onlyBots = (argVal('bots') || '').split(',').map((s) => s.trim()).filter(Boolean);
const frameFilter = (argVal('frames') || '').split(',').map((s) => s.trim()).filter(Boolean);
const foldCount = Math.max(3, Number(argVal('folds')) || 3);

installFileStorage({
  cacheFile: path.join(os.tmpdir(), `alta-bot-profit-${process.pid}.json`),
  seedFile: path.join(process.cwd(), 'data', 'state.json'),
  key: 'alta-capital-firm-v1',
});

const { store } = await import('../../src/store.js');
const { mergeFirmStates } = await import('../../src/state_merge.js');
const { handleDbRequest } = await import('../../netlify/functions/db.mjs');
const { getCandles } = await import('../../src/market.js');
const { gateForSymbol, strategyGate } = await import('../../src/gann_gate.js');
const { NOSTRO_BOT_TEMPLATES, buildNostroBotsFromExistingDesks, enforceBotPolicies } = await import('../../src/nostro.js');
const { defaultsFor } = await import('../../src/strategies.js');
const {
  gateLevelPrices, poolTrades, runLevelBacktest, verdictFor, TUNING_VARIANTS, MIN_TRADES_FOR_VERDICT,
  walkForwardWindows, oosSummary, liveStatusFor, weightedExpectancy, MIN_OOS_TRADES, paramNeighborhood,
} = await import('../../src/bot_profitability.js');

store.load();
const pulled = await handleDbRequest('GET', { action: 'pull' });
if (pulled?.state) {
  const merged = mergeFirmStates(store.state, pulled.state);
  store.state = { ...store.state, ...merged, settings: { ...store.state.settings, ...(pulled.state.settings || {}) } };
}

const stateBots = store.state.nostro?.bots || [];
const deskClones = buildNostroBotsFromExistingDesks(store.state.desks || []);
const fleet = [...NOSTRO_BOT_TEMPLATES, ...deskClones].map((tpl) => {
  const live = stateBots.find((b) => b.id === tpl.id);
  const params = live?.params && Object.keys(live.params).length
    ? { ...live.params }
    : (tpl.params && Object.keys(tpl.params).length ? { ...tpl.params } : defaultsFor(tpl.strategyId));
  return { ...tpl, tf: String(live?.tf || tpl.tf || '4h'), params };
});
const bots = onlyBots.length ? fleet.filter((b) => onlyBots.includes(b.id)) : fleet;

const FRAME_CANDIDATES = frameFilter.length ? frameFilter : ['4h', '1d', '1w'];

const candleCache = new Map();
async function candlesFor(symbol, tf, limit = 2600) {
  const key = `${symbol}|${tf}|${limit}`;
  if (candleCache.has(key)) return candleCache.get(key);
  let candles = null;
  try {
    candles = await getCandles(symbol, tf, { limit, force: false });
  } catch { candles = null; }
  candleCache.set(key, Array.isArray(candles) ? candles : null);
  return candleCache.get(key);
}

const rows = [];
const t0 = Date.now();
console.log(`[profit] בוטים ${bots.length} · מסגרות ${[...new Set([...FRAME_CANDIDATES])].join('/')} · סף in-sample ${MIN_TRADES_FOR_VERDICT} · סף OOS ${MIN_OOS_TRADES} · פולדים ${foldCount}`);

/** Replays one bot on one timeframe with walk-forward folds. Everything here sees the past only. */
function measureFrame({ bot, tf, candles, gate, blockedReason, foldCount }) {
  const baselineParams = { ...bot.params };
  const levels = gateLevelPrices(gate);
  const levels1d = gateLevelPrices(gateForSymbol(store.state, bot.symbol, '1d'));
  const series = [{ symbol: bot.symbol, candles }];
  const bars = candles.length;
  let errors = 0;
  // Level source is part of the configuration and must be causal: gate levels are a *current*
  // snapshot, so they are only adopted where they win out-of-sample. The R-multiple target
  // ("rr") is computed at entry from the bar's own ATR and is the default source.
  const tradesFor = (cfg, params, from, to) => {
    const runCfg = { ...cfg, startIdx: from, endIdx: to };
    const useLevels = (runCfg.noGateLevels || runCfg.levelSource === 'rr') ? [] : levels;
    delete runCfg.noGateLevels;
    try {
      return runLevelBacktest({ candles, strategyId: bot.strategyId, params, levels: useLevels, cfg: runCfg }).trades;
    } catch { errors += 1; return []; }
  };
  const measure = (cfg, params, from, to) => poolTrades(tradesFor(cfg, params, from, to));
  const isProfitable = (s) => s.trades >= MIN_TRADES_FOR_VERDICT && s.expectancyR > 0 && s.profitFactor >= 1.05;

  // In-sample level-source comparison (1d gate levels vs the frame's own levels), whole history.
  const gateBefore = levels1d.length ? measure({ gateLevels: levels1d }, baselineParams, 60, bars) : poolTrades([]);
  const gateAfter = measure({}, baselineParams, 60, bars);
  const gateOutcome = verdictFor(gateBefore, gateAfter, { blockedReason });

  const windows = blockedReason ? [] : walkForwardWindows(candles, { folds: foldCount });
  const folds = [];
  const oosTradesAll = [];
  const oosBaselineTradesAll = [];
  let liveConfig = blockedReason ? null : { variant: 'baseline', label: 'ברירת מחדל', params: baselineParams, cfg: { levelSource: 'rr' } };

  for (const w of windows) {
    const candidates = [
      { id: 'baseline-rr', label: 'ברירת מחדל · יעד R (ללא רמות)', cfg: { noGateLevels: true }, params: baselineParams },
      { id: 'baseline-gate', label: 'ברירת מחדל · יעד מרמת שער', cfg: {}, params: baselineParams },
      ...TUNING_VARIANTS.map((v) => ({ id: v.id, label: v.label, cfg: { ...v.cfg, noGateLevels: true }, params: baselineParams })),
      ...TUNING_VARIANTS.slice(0, 6).map((v) => ({ id: `${v.id}-gate`, label: `${v.label} · יעד מרמת שער`, cfg: { ...v.cfg }, params: baselineParams })),
      ...paramNeighborhood(bot.strategyId, baselineParams, { max: 12 })
        .map((c) => ({ id: `params:${c.id}`, label: `פרמטרים (${c.id}) · יעד R`, cfg: { noGateLevels: true }, params: c.params })),
    ];
    const scored = candidates.map((c) => ({ ...c, train: measure(c.cfg, c.params, w.trainFrom, w.trainTo) }));
    const eligible = scored
      .filter((s) => s.train.trades >= 6)
      .sort((a, b) => (Number(isProfitable(b.train)) - Number(isProfitable(a.train))) || (b.train.expectancyR - a.train.expectancyR))
      .slice(0, 6);

    // Selection is validated on the last quarter of the training block: a candidate is adopted
    // only if it still earns there, otherwise the bot keeps its baseline for that fold.
    const valFrom = w.trainFrom + Math.floor((w.trainTo - w.trainFrom) * 0.75);
    let chosen = null;
    for (const s of eligible) {
      const val = measure(s.cfg, s.params, valFrom, w.trainTo);
      const valScore = val.trades >= 2 ? val.expectancyR : -99;
      const combined = (s.train.expectancyR + valScore) / 2;
      const better = !chosen
        || (Number(valScore > 0) - Number(chosen.valScore > 0)) > 0
        || (Number(valScore > 0) === Number(chosen.valScore > 0) && combined > chosen.combined);
      if (better) chosen = { ...s, val, valScore, combined };
    }
    const baselineCandidate = scored.find((s) => s.id === 'baseline-rr') || scored.find((s) => s.id === 'baseline-gate') || scored[0];
    // The tweak must beat the *baseline* on the validation slice, not only be positive there:
    // otherwise the report would adopt noise and call it a tuning gain.
    const baselineVal = measure({ levelSource: 'rr' }, baselineParams, valFrom, w.trainTo);
    const baselineValScore = baselineVal.trades >= 2 ? baselineVal.expectancyR : -99;
    const adopted = chosen && !['baseline', 'baseline-rr', 'baseline-gate'].includes(chosen.id) && chosen.valScore > baselineValScore + 0.1
      ? chosen
      : baselineCandidate;
    // Store the level source as data (never the internal flag) so the runtime can honour it.
    const normaliseCfg = (cfg) => {
      const { noGateLevels, ...rest } = cfg || {};
      return { ...rest, levelSource: noGateLevels || rest.levelSource === 'rr' ? 'rr' : 'gate' };
    };
    const chosenOut = {
      variant: adopted.id,
      label: adopted.label,
      cfg: normaliseCfg(adopted.cfg),
      params: adopted.params,
      train: adopted.train,
    };

    const testTrades = tradesFor(chosenOut.cfg, chosenOut.params, w.testFrom, w.testTo);
    // "Before" is the fleet's actual pre-report behaviour: current params, causal R target
    // (the room never placed static-snapshot targets). It is the only honest baseline.
    const baseTrades = tradesFor({ levelSource: 'rr' }, baselineParams, w.testFrom, w.testTo);
    const test = poolTrades(testTrades);
    const base = poolTrades(baseTrades);
    oosTradesAll.push(...testTrades);
    oosBaselineTradesAll.push(...baseTrades);
    folds.push({
      fold: w.fold,
      trainBars: w.trainBars,
      testBars: w.testBars,
      trainTrades: chosenOut.train.trades,
      trainExpectancyR: chosenOut.train.expectancyR,
      validationExpectancyR: chosen ? chosen.valScore : null,
      chosen: { variant: chosenOut.variant, label: chosenOut.label, params: chosenOut.params, cfg: chosenOut.cfg },
      test,
      baseline: base,
      positive: test.trades >= 3 && test.expectancyR > 0,
    });
    liveConfig = { variant: chosenOut.variant, label: chosenOut.label, params: chosenOut.params, cfg: chosenOut.cfg };
  }

  const oosPooled = poolTrades(oosTradesAll);
  const oosBaselinePooled = poolTrades(oosBaselineTradesAll);
  const oos = {
    ...oosSummary({ folds, pooled: oosPooled, minTrades: MIN_OOS_TRADES }),
    tf,
    baseline: oosBaselinePooled,
    perFold: folds.map((f) => ({
      fold: f.fold,
      testBars: f.testBars,
      variant: f.chosen.variant,
      trades: f.test.trades,
      winRate: f.test.winRate,
      expectancyR: f.test.expectancyR,
      profitFactor: f.test.profitFactor,
      maxDrawdownPct: f.test.maxDrawdownPct,
      totalReturnPct: f.test.totalReturnPct,
      baselineExpectancyR: f.baseline.expectancyR,
      positive: f.positive,
    })),
  };
  const liveFull = blockedReason ? poolTrades([]) : measure(liveConfig?.cfg || {}, liveConfig?.params || baselineParams, 60, bars);
  return {
    tf,
    bars,
    levelsCount: levels.length,
    levels1dCount: levels1d.length,
    gateBefore,
    gateAfter,
    gateOutcome,
    oos,
    liveConfig,
    liveFull,
    errors,
    isProfitable,
  };
}

for (let bi = 0; bi < bots.length; bi++) {
  const bot = bots[bi];
  const frames = [...new Set([bot.tf, ...FRAME_CANDIDATES])].filter((f) => ['15m', '1h', '4h', '1d', '1w'].includes(f));
  const frameResults = [];
  for (const tf of frames) {
    const gate = gateForSymbol(store.state, bot.symbol, tf);
    const gateV = strategyGate(bot.strategyId, gate);
    const blockedReason = gateV.allowed ? null : gateV.reason;
    if (blockedReason && tf !== bot.tf) {
      // No proven configuration on this frame: it can never be the adopted one.
      frameResults.push({ tf, blockedReason, gate, oos: { ...oosSummary({ folds: [], pooled: poolTrades([]), minTrades: MIN_OOS_TRADES }), tf, baseline: poolTrades([]), perFold: [] }, liveConfig: null, gateBefore: poolTrades([]), gateAfter: poolTrades([]), gateOutcome: { status: 'blocked', verdict: 'חסום', reason: blockedReason }, liveFull: poolTrades([]), bars: 0, levelsCount: 0, levels1dCount: 0, errors: 0, isProfitable: () => false });
      continue;
    }
    const candles = await candlesFor(bot.symbol, tf);
    if (!candles || candles.length < 400) {
      frameResults.push({ tf, blockedReason: 'אין היסטוריית נרות', gate, oos: { ...oosSummary({ folds: [], pooled: poolTrades([]), minTrades: MIN_OOS_TRADES }), tf, baseline: poolTrades([]), perFold: [] }, liveConfig: null, gateBefore: poolTrades([]), gateAfter: poolTrades([]), gateOutcome: { status: 'insufficient', verdict: 'אין נתונים', reason: 'אין היסטוריית נרות' }, liveFull: poolTrades([]), bars: candles?.length || 0, levelsCount: 0, levels1dCount: 0, errors: 0, isProfitable: () => false });
      continue;
    }
    frameResults.push(measureFrame({ bot, tf, candles, gate, blockedReason, foldCount }));
  }

  // Frame selection is made on training evidence only (each fold's train expectancyR, weighted
  // by its own trade count, plus the inner-validation folds). The out-of-sample record of the
  // chosen frame is then reported untouched — no frame is picked because its OOS looked good.
  const frameTrainScore = (f) => {
    const folds = f.folds || [];
    const train = weightedExpectancy(folds.map((x) => ({ trades: x.trainTrades, expectancyR: x.trainExpectancyR })));
    const valPositive = folds.filter((x) => (x.validationExpectancyR ?? -99) > 0).length;
    const enough = folds.length >= 2 && folds.some((x) => (x.trainTrades || 0) > 0);
    return { train, valPositive, enough, ranked: enough ? train : -99 };
  };
  const ranked = frameResults
    .map((f) => ({ f, s: frameTrainScore(f) }))
    .sort((a, b) => (b.s.ranked - a.s.ranked) || (b.s.valPositive - a.s.valPositive));
  const ownFrame = frameResults.find((f) => f.tf === bot.tf) || frameResults[0];
  const chosenFrame = (ranked[0] && ranked[0].s.ranked > -99 ? ranked[0].f : null) || ownFrame;
  const oos = chosenFrame.oos;
  const status = liveStatusFor({ blockedReason: chosenFrame.blockedReason, oos, minTrades: MIN_OOS_TRADES });
  const liveConfig = status.liveStatus === 'active-tuned'
    ? { ...(chosenFrame.liveConfig || {}), tf: chosenFrame.tf }
    : { variant: 'baseline', label: 'ברירת מחדל', tf: bot.tf, params: { ...bot.params }, cfg: { levelSource: 'rr' } };
  const gateOutcome = chosenFrame.gateOutcome || { status: 'insufficient', verdict: '—', reason: '—' };
  const gateBefore = chosenFrame.gateBefore || poolTrades([]);
  const gateAfter = chosenFrame.gateAfter || poolTrades([]);
  const liveFull = chosenFrame.liveFull || poolTrades([]);
  const inSampleOnly = status.liveStatus === 'disabled' && !chosenFrame.blockedReason && gateAfter.expectancyR > 0 && gateAfter.profitFactor >= 1.05;

  let reason = status.reason;
  if (chosenFrame.blockedReason) {
    reason = `${chosenFrame.blockedReason}${gateBefore.trades ? ` · היו ${gateBefore.trades} עסקאות ברמות 1d (expectancy ${gateBefore.expectancyR}R)` : ''}`;
  } else if (status.liveStatus === 'active-tuned') {
    reason = `${oos.reason} · ${chosenFrame.tf} · פולד אחרון: ${oos.perFold[oos.perFold.length - 1]?.trades ?? 0} עסקאות ${oos.perFold[oos.perFold.length - 1]?.expectancyR ?? 0}R · קונפיגורציה: ${liveConfig.label}${chosenFrame.tf !== bot.tf ? ` · מסגרת שהוחלפה מ-${bot.tf}` : ''}`;
  } else if (status.liveStatus === 'disabled') {
    reason = `${oos.reason}${chosenFrame.tf !== bot.tf ? ` · נבדקו גם ${frames.filter((f) => f !== chosenFrame.tf).join('/')}` : ''}${inSampleOnly ? ' · positive only in-sample — not proven' : ''}`;
  }

  const verdictText = status.liveStatus === 'active-tuned'
    ? `✅ כוונן ורווחי מחוץ למדגם ב-${chosenFrame.tf} — פעיל בקונפיגורציה המכווננת`
    : status.liveStatus === 'disabled'
      ? (chosenFrame.blockedReason ? '⛔ חסום בשער מסגרתו — מושבת' : '⛔ לא רווחי מחוץ למדגם — מושבת')
      : 'ℹ️ מידע בלבד — אין מדגם OOS מכריע';

  rows.push({
    botId: bot.id,
    name: bot.name || bot.id,
    symbol: bot.symbol,
    tf: chosenFrame.tf,
    templateTf: bot.tf,
    gateTf: gateForSymbol(store.state, bot.symbol, chosenFrame.tf)?.tf || null,
    strategyId: bot.strategyId,
    gateLabel: gateForSymbol(store.state, bot.symbol, chosenFrame.tf)?.label || 'אין שער',
    gateOpen: !!gateForSymbol(store.state, bot.symbol, chosenFrame.tf)?.gateOpen,
    basis: 'own-symbol',
    bars: chosenFrame.bars,
    beforeLevels: (chosenFrame.levels1dCount || 0),
    afterLevels: (chosenFrame.levelsCount || 0),
    errors: chosenFrame.errors || 0,
    gateStatus: chosenFrame.blockedReason ? 'blocked' : gateOutcome.status === 'improves' ? 'improves' : 'not-improved',
    gateVerdict: { status: gateOutcome.status, verdict: gateOutcome.verdict, reason: gateOutcome.reason, before: gateBefore, after: gateAfter },
    framesTested: frameResults.map((f) => ({
      tf: f.tf,
      trainExpectancyR: frameTrainScore(f).train,
      trainValidationFolds: frameTrainScore(f).valPositive,
      oosTrades: f.oos?.trades ?? 0,
      oosExpectancyR: f.oos?.expectancyR ?? 0,
      oosProfitFactor: f.oos?.profitFactor ?? 0,
      positiveFolds: f.oos?.positiveFolds ?? 0,
      folds: f.oos?.folds ?? 0,
      positive: !!f.oos?.positive,
      blocked: !!f.blockedReason,
      chosen: f.tf === chosenFrame.tf,
    })),
    baselineParams: { ...bot.params },
    liveStatus: status.liveStatus,
    liveStatusLabel: status.liveStatus === 'active-tuned' ? '✅ פעיל-מכוונן' : status.liveStatus === 'disabled' ? '⛔ מושבת' : 'ℹ️ מידע בלבד',
    liveConfig,
    liveFull,
    oos,
    profitable: status.liveStatus === 'active-tuned',
    inSampleOnly,
    disabledReason: status.liveStatus === 'disabled' ? reason : null,
    verdict: verdictText,
    reason,
  });
  const lastFold = oos.perFold[oos.perFold.length - 1] || {};
  console.log(
    `[profit] ${String(bi + 1).padStart(2)}/${bots.length} ${bot.id.padEnd(46)} ${String(status.liveStatus).padEnd(12)} ${chosenFrame.tf.padEnd(3)} ` +
    `OOS ${String(oos.trades).padStart(4)}/${oos.expectancyR}R PF ${oos.profitFactor} · ${oos.positiveFolds}/${oos.folds} פולדים · אחרון ${lastFold.trades ?? 0}/${lastFold.expectancyR ?? 0}R · נבדקו ${frameResults.map((f) => f.tf).join('/')}`,
  );
}

// A filtered run (--bots=) must not erase the verdicts of the bots it did not measure: the
// report is the fleet's operating licence, so unmeasured bots keep their last decision.
const outPath = path.resolve('data/research/bot-profitability.json');
let previousRows = [];
if (onlyBots.length) {
  try { previousRows = JSON.parse(await fs.readFile(outPath, 'utf8')).rows || []; } catch { /* first run */ }
}
const mergedRows = previousRows.length
  ? [...previousRows.filter((p) => !rows.some((n) => n.botId === p.botId)), ...rows]
  : rows;

const active = mergedRows.filter((r) => r.liveStatus === 'active-tuned');
const disabled = mergedRows.filter((r) => r.liveStatus === 'disabled');
const infoOnly = mergedRows.filter((r) => r.liveStatus === 'info-only');

const aggregateSummary = {
  builtAt: new Date().toISOString(),
  durationSec: Math.round((Date.now() - t0) / 1000),
  minTrades: MIN_TRADES_FOR_VERDICT,
  minOosTrades: MIN_OOS_TRADES,
  folds: foldCount,
  frames: FRAME_CANDIDATES,
  bots: mergedRows.length,
  activeTuned: active.length,
  disabled: disabled.length,
  infoOnly: infoOnly.length,
  oosProfitable: active.length,
  frameSwitched: active.filter((r) => r.tf !== r.templateTf).map((r) => `${r.botId}:${r.templateTf}→${r.tf}`),
  oosExpectancy: {
    // Trade-weighted on the same out-of-sample windows: current fleet config vs the config the
    // report says to run.
    before: weightedExpectancy(mergedRows.map((r) => ({ trades: r.oos.baseline?.trades, expectancyR: r.oos.baseline?.expectancyR }))),
    after: weightedExpectancy(mergedRows.map((r) => ({ trades: r.oos.trades, expectancyR: r.oos.expectancyR }))),
    beforeActive: weightedExpectancy(active.map((r) => ({ trades: r.oos.baseline?.trades, expectancyR: r.oos.baseline?.expectancyR }))),
    afterActive: weightedExpectancy(active.map((r) => ({ trades: r.oos.trades, expectancyR: r.oos.expectancyR }))),
    oosTradesBefore: mergedRows.reduce((s, r) => s + (r.oos.baseline?.trades || 0), 0),
    oosTradesAfter: mergedRows.reduce((s, r) => s + (r.oos.trades || 0), 0),
  },
  gateImproves: mergedRows.filter((r) => r.gateVerdict.status === 'improves').length,
  gateNotImproved: mergedRows.filter((r) => r.gateVerdict.status === 'not-improved').length,
  gateInsufficient: mergedRows.filter((r) => r.gateVerdict.status === 'insufficient').length,
  inSampleOnly: mergedRows.filter((r) => r.inSampleOnly).map((r) => r.botId),
};

await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify({ ...aggregateSummary, rows: mergedRows }, null, 2));
console.log(`\n[profit] סיכום: ${JSON.stringify(aggregateSummary)}`);
console.log(`[profit] נכתב ${outPath}`);

// Compact mirror for the app and the runtime policy layer (state.botProfitability).
const botsById = { ...(onlyBots.length ? (store.state.botProfitability?.bots || {}) : {}) };
for (const r of mergedRows) {
  botsById[r.botId] = {
    tf: r.tf,
    templateTf: r.templateTf,
    gateTf: r.gateTf,
    gateLabel: r.gateLabel,
    gateOpen: r.gateOpen,
    gateStatus: r.gateStatus,
    gateVerdict: r.gateVerdict,
    liveStatus: r.liveStatus,
    liveStatusLabel: r.liveStatusLabel,
    profitable: r.profitable,
    verdict: r.verdict,
    reason: r.reason,
    disabledReason: r.disabledReason,
    basis: r.basis,
    framesTested: r.framesTested,
    oos: {
      tf: r.oos.tf,
      folds: r.oos.folds,
      positiveFolds: r.oos.positiveFolds,
      trades: r.oos.trades,
      winRate: r.oos.winRate,
      expectancyR: r.oos.expectancyR,
      profitFactor: r.oos.profitFactor,
      maxDrawdownPct: r.oos.maxDrawdownPct,
      totalReturnPct: r.oos.totalReturnPct,
      positive: r.oos.positive,
      verdict: r.oos.verdict,
      reason: r.oos.reason,
      baselineTrades: r.oos.baseline?.trades || 0,
      baselineExpectancyR: r.oos.baseline?.expectancyR || 0,
      baselineProfitFactor: r.oos.baseline?.profitFactor || 0,
      perFold: r.oos.perFold,
    },
    liveConfig: r.liveConfig,
    liveFull: {
      trades: r.liveFull.trades,
      winRate: r.liveFull.winRate,
      expectancyR: r.liveFull.expectancyR,
      profitFactor: r.liveFull.profitFactor,
      maxDrawdownPct: r.liveFull.maxDrawdownPct,
      totalReturnPct: r.liveFull.totalReturnPct,
    },
    // Legacy fields the first UI generation read.
    trades: r.liveFull.trades,
    winRate: r.liveFull.winRate,
    expectancyR: r.liveFull.expectancyR,
    profitFactor: r.liveFull.profitFactor,
    maxDrawdownPct: r.liveFull.maxDrawdownPct,
    totalReturnPct: r.liveFull.totalReturnPct,
    beforeTrades: r.gateVerdict.before.trades,
    beforeExpectancyR: r.gateVerdict.before.expectancyR,
    beforeProfitFactor: r.gateVerdict.before.profitFactor,
    tuning: r.liveConfig?.label || null,
  };
}

store.state.botProfitability = { ...aggregateSummary, bots: botsById };
for (const b of store.state.nostro?.bots || []) {
  const rec = botsById[b.id];
  if (!rec) continue;
  b.profitability = rec;
  b.liveStatus = rec.liveStatus;
  b.profitStatus = rec.liveStatus;
  b.oos = rec.oos;
  if (rec.liveStatus === 'active-tuned') {
    b.params = { ...rec.liveConfig.params };
    b.tf = rec.liveConfig.tf || b.tf;
    b.filters = rec.liveConfig.cfg;
  }
  if (rec.liveStatus === 'disabled') {
    b.status = 'disabled';
    b.statusLabel = '⛔ מושבת — לא רווחי מחוץ למדגם';
    b.disabledReason = rec.disabledReason || rec.reason;
  }
}

// Close positions of newly disabled bots in the live paper room and stamp the policy on every
// account, so the runtime state on disk already matches the report.
let policyApplied = null;
try {
  policyApplied = enforceBotPolicies(store.state);
  console.log(`[profit] אכיפה בחדר המסחר: ${policyApplied.disabled} חשבונות מושבתים · ${policyApplied.applied} קיבלו קונפיגורציה · ${policyApplied.closed} פוזיציות נסגרו`);
} catch (e) {
  console.warn('[profit] אכיפת מדיניות נכשלה:', e.message);
}

// Explicit runtime configuration artifact (auditable apart from the report).
const livePath = path.resolve('data/research/bot-live-config.json');
await fs.writeFile(livePath, JSON.stringify({
  builtAt: aggregateSummary.builtAt,
  summary: {
    bots: mergedRows.length,
    activeTuned: active.length,
    disabled: disabled.length,
    infoOnly: infoOnly.length,
    oosExpectancy: aggregateSummary.oosExpectancy,
    frameSwitched: aggregateSummary.frameSwitched,
  },
  bots: Object.fromEntries(mergedRows.map((r) => [r.botId, {
    liveStatus: r.liveStatus,
    tf: r.liveConfig.tf,
    params: r.liveConfig.params,
    cfg: r.liveConfig.cfg,
    variant: r.liveConfig.variant,
    reason: r.reason,
    oos: botsById[r.botId].oos,
  }])),
}, null, 2));
console.log(`[profit] נכתב ${livePath}`);

if (!noPush) {
  try {
    store.state.updatedAt = new Date().toISOString();
    store.save(true);
    await handleDbRequest('POST', { action: 'push_state', state: store.state });
    console.log('[profit] נשמר ל-DB (state.botProfitability + state.nostro)');
  } catch (e) {
    console.warn('[profit] שמירה נכשלה:', e.message);
  }
}
process.exit(0);
