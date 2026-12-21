// Stage 6 — serious walk-forward gate backtest with friction + random audit.
// For every (symbol, tf, strategy): optimize on the first 70% of history with a
// realistic execution model, then measure the chosen params on the untouched last
// 30% (OOS). A configuration passes the gate only if OOS meets all of:
//   returnPct > 0, profitFactor >= 1.25, trades >= 12, maxDrawdownPct <= 20.
// Passers are stored in experiments_history (published=1) and reports/backtest-gate.json.
// Random audit: a random sample of tested rows is re-run from the frozen params on a
// fresh copy of the candles and must reproduce the OOS numbers exactly; it also
// checks the OOS window with doubled costs (2x friction) so fragile edges show up.
// Usage: DB_MODE=local node scripts/layers/gate_backtest.mjs [--tfs=4h,1d] [--symbols=...]
//        [--strategies=all] [--rounds=14] [--climb=6] [--audit=8] [--tag=stage6-gate]
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureLayerSchema, logReport, recordBacktestGateRows } from '../../src/layers.js';
import { BACKTEST_GATE, evaluateBacktestGate } from '../../src/backtest_gate.js';
import { runBacktest, evaluate as evaluateRaw } from '../../src/backtest.js';
import { optimize, sampleParams, repairParams } from '../../src/optimizer.js';
import { STRATEGY_IDS } from '../../src/strategies.js';
import { recordExperiment } from '../../brain_db.mjs';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const TFS = arg('tfs', '4h,1d').split(',');
const SYMBOLS = arg('symbols', 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,LINKUSDT,AVAXUSDT').split(',');
const STRATS = arg('strategies', 'all') === 'all' ? STRATEGY_IDS : arg('strategies', '').split(',');
const ROUNDS = Number(arg('rounds', 14));
const CLIMB = Number(arg('climb', 6));
const AUDIT = Math.max(1, Number(arg('audit', 8)));
const TAG = arg('tag', 'stage6-gate');
const CFG = { realisticMode: true, costMultiplier: 1.0 };

const GATE = BACKTEST_GATE;

function loadDataset(db, symbol, tf) {
  const rows = db.prepare('SELECT ts, open, high, low, close, volume FROM raw_bars WHERE symbol=? AND tf=? ORDER BY ts ASC').all(symbol, tf);
  return rows.map((r) => ({ t: r.ts, o: r.open, h: r.high, l: r.low, c: r.close, v: r.volume }));
}
const r2 = (v) => +Number(v || 0).toFixed(2);
function passesGate(m) {
  return evaluateBacktestGate(m, GATE).pass;
}

async function main() {
  const started = Date.now();
  const db = await ensureLayerSchema();
  const rows = [];
  let tested = 0;
  const t0 = Date.now();
  for (const symbol of SYMBOLS) {
    for (const tf of TFS) {
      const candles = loadDataset(db, symbol, tf);
      if (candles.length < 300) { console.log(`skip ${symbol} ${tf}: ${candles.length} bars`); continue; }
      const split = Math.floor(candles.length * 0.7);
      const train = candles.slice(0, split);
      for (const strategyId of STRATS) {
        let best = null;
        try {
          const res = await optimize({ candles: train, strategyId, cfg: CFG, rounds: ROUNDS, climb: CLIMB });
          best = res?.best?.params || null;
        } catch { best = null; }
        // Fallback for slow-trading markets (e.g. 1d) where the optimizer's nested holdout
        // has too few trades: still select on the training window only, never on OOS.
        if (!best) {
          let bestScore = -Infinity;
          for (let i = 0; i < 16; i++) {
            const p = repairParams(strategyId, sampleParams(strategyId));
            const ev = evaluateRaw(train, strategyId, p, CFG);
            const full = ev.full, isM = ev.is, val = ev.isVal;
            if (!full || full.trades < 6 || !isM || isM.trades < 4) continue;
            const valRet = Math.max(-40, Math.min(120, val?.returnPct || 0));
            const isRet = Math.max(-40, Math.min(180, isM.returnPct || 0));
            const s = 0.6 * valRet + 0.4 * isRet + Math.min(Math.max(val?.profitFactor || 0, 0), 3.5) * 3 - (val?.maxDrawdownPct || 0) * 0.6 - (isM.maxDrawdownPct || 0) * 0.35;
            if (s > bestScore) { bestScore = s; best = p; }
          }
        }
        if (!best) { rows.push({ symbol, tf, strategyId, params: null, gate: false, reason: 'no_train_fit' }); tested++; continue; }
        const oos = runBacktest(candles, strategyId, best, { startIdx: split, ...CFG }).metrics;
        const verdict = evaluateBacktestGate(oos, GATE);
        let gate = verdict.pass;
        const row = {
          symbol, tf, strategyId, params: best, bars: candles.length, split,
          oosReturnPct: r2(oos.returnPct), oosPf: r2(oos.profitFactor), oosTrades: oos.trades,
          oosMaxDdPct: r2(oos.maxDrawdownPct), gate, gateReasons: [...(verdict.reasons || [])],
        };
        // Every passer gets its own 2x-cost check so promotion can require it.
        if (gate) {
          const oos2x = runBacktest(candles, strategyId, best, { startIdx: split, ...CFG, costMultiplier: 2 }).metrics;
          row.doubleCostReturnPct = r2(oos2x.returnPct);
          if (!(row.doubleCostReturnPct > 0)) {
            gate = false;
            row.gate = false;
            row.gateReasons.push(`2x-cost OOS ${row.doubleCostReturnPct.toFixed(2)}% <= 0`);
          }
        }
        rows.push(row);
        tested++;
        try {
          if (gate) {
            recordExperiment({
              id: `${TAG}_${symbol}_${tf}_${strategyId}`, deskId: `${TAG}:${symbol}:${tf}`, symbol, tf, strategyId,
              params: best, oosReturn: row.oosReturnPct, profitFactor: row.oosPf, maxDd: row.oosMaxDdPct,
              trades: row.oosTrades, published: true, aiProvider: 'stage6_gate',
            });
          }
        } catch { /* keep the gate running even if one history row fails */ }
      }
      const g = rows.filter((r) => r.symbol === symbol && r.tf === tf && r.gate).length;
      console.log(`[gate] ${symbol} ${tf}: ${candles.length} bars, split@${split}, tested=${STRATS.length}, passers=${g} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
      await fs.writeFile(path.join('reports', `backtest-gate.partial.json`), JSON.stringify(rows, null, 1));
    }
  }

  // Random audit of tested rows with frozen params: exact reproducibility + 2x friction.
  const withParams = rows.filter((r) => r.params);
  const audit = [];
  const seedRand = (() => { let s = 1234567; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  const pool = [...withParams];
  for (let i = 0; i < Math.min(AUDIT, pool.length); i++) {
    const idx = Math.floor(seedRand() * pool.length);
    const row = pool.splice(idx, 1)[0];
    const candles = loadDataset(db, row.symbol, row.tf);
    const split = Math.floor(candles.length * 0.7);
    const re = runBacktest(candles, row.strategyId, row.params, { startIdx: split, ...CFG }).metrics;
    const re2x = runBacktest(candles, row.strategyId, row.params, { startIdx: split, ...CFG, costMultiplier: 2 }).metrics;
    const exact = r2(re.returnPct) === row.oosReturnPct && re.trades === row.oosTrades && r2(re.profitFactor) === row.oosPf;
    audit.push({
      symbol: row.symbol, tf: row.tf, strategyId: row.strategyId, gate: row.gate,
      oosReturnPct: row.oosReturnPct, recheckReturnPct: r2(re.returnPct), reproducible: exact,
      doubleCostReturnPct: r2(re2x.returnPct), doubleCostTrades: re2x.trades,
    });
    row.doubleCostReturnPct = r2(re2x.returnPct);
  }

  // Gate verdict computed from audited rows only.
  const auditedPassers = withParams.filter((r) => r.gate && audit.some((a) => a.symbol === r.symbol && a.tf === r.tf && a.strategyId === r.strategyId && a.reproducible && a.doubleCostReturnPct > 0));
  const perTf = {};
  for (const r of withParams) {
    const t = perTf[r.tf] || (perTf[r.tf] = { n: 0, pass: 0, returns: [] });
    t.n++; if (r.gate) t.pass++; t.returns.push(r.oosReturnPct);
  }
  const summary = {
    tag: TAG, cfg: CFG, gate: GATE, generatedAt: new Date().toISOString(), seconds: ((Date.now() - started) / 1000).toFixed(0),
    tested, withParams: withParams.length, passers: withParams.filter((r) => r.gate).length,
    auditedPassers: auditedPassers.length,
    perTf: Object.fromEntries(Object.entries(perTf).map(([tf, t]) => [tf, { n: t.n, pass: t.pass, meanOosReturnPct: r2(t.returns.reduce((a, b) => a + b, 0) / t.n) }])),
    passersList: withParams.filter((r) => r.gate).map((r) => ({ symbol: r.symbol, tf: r.tf, strategyId: r.strategyId, oosReturnPct: r.oosReturnPct, oosPf: r.oosPf, oosTrades: r.oosTrades, oosMaxDdPct: r.oosMaxDdPct })),
    audit,
  };
  // Persist every tested row (pass and fail) so promotion can read the gate.
  const testedAt = Date.now();
  const persisted = await recordBacktestGateRows(rows.map((r) => ({
    ...r,
    gate: !!r.gate,
    reason: r.reason || (Array.isArray(r.gateReasons) && r.gateReasons.length ? r.gateReasons.join('; ') : null),
  })), { tag: TAG, testedAt });
  summary.persistedGateRows = persisted;
  const outPath = path.join('reports', `backtest-gate-${TAG}.json`);
  await fs.writeFile(outPath, JSON.stringify({ summary, rows }, null, 1));
  await fs.rm(path.join('reports', 'backtest-gate.partial.json'), { force: true });
  logReport('backtest_gate', summary);
  console.log(`\n=== GATE ${TAG} ===`);
  console.log(`tested=${tested} withParams=${withParams.length} passers=${summary.passers} auditedPassers=${summary.auditedPassers} (${summary.seconds}s)`);
  console.log(`per tf: ${JSON.stringify(summary.perTf)}`);
  console.log(`audit reproducible=${audit.filter((a) => a.reproducible).length}/${audit.length}, survive 2x costs=${audit.filter((a) => a.gate && a.reproducible && a.doubleCostReturnPct > 0).length}/${audit.filter((a) => a.gate).length} passers sampled`);
  console.log(`persisted gate rows (pass+fail): ${persisted}`);
  console.log(`report: ${outPath}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
