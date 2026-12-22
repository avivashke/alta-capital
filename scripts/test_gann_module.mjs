// Comprehensive tests for the unified src/gann/ module:
// - Claim provenance audit (0 unlabelled rules)
// - Causal point-in-time truncation invariance
// - Per-fold control baselines + joint BH FDR batch proof
// - Causal FOMC event study vs matched non-event placebo dates (synthetic + read-only BTCUSDT/SPY 1d)
// - Append-only SQLite gann_forecast_ledger (UPDATE/DELETE blocked by triggers, lookahead rejected, OOS scored in temp DB)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  auditAllGannClaims,
  confirmedPivotsAt,
  causalSq9LevelsAt,
  verifyTruncationInvariance,
  makeRng,
  timeCycleRule,
  runProof,
  runGannProofBatch,
  runGannEventStudy,
  runBatchEventStudies,
  LOCAL_FOMC_EVENT_DATES,
  appendGannForecast,
  scoreResolvedGannForecasts,
} from '../src/gann/index.js';

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('  PASS', name);
  } catch (err) {
    fail++;
    console.log('  FAIL', name, '-', err.message);
  }
};

function makeRandomWalk(n = 500, seed = 42) {
  const rng = makeRng(seed);
  const out = [];
  let px = 1000;
  const start = Date.UTC(2023, 0, 1);
  for (let i = 0; i < n; i++) {
    const ret = (rng() - 0.5) * 0.03;
    const o = px;
    const c = Math.max(10, px * (1 + ret));
    const h = Math.max(o, c) * (1 + rng() * 0.008);
    const l = Math.min(o, c) * (1 - rng() * 0.008);
    out.push({ t: start + i * 86400_000, o, h, l, c, v: 1000 });
    px = c;
  }
  return out;
}

t('claim registry: every Gann lab claim has valid sourceId, claimLevel, sourceRef and claim text', () => {
  const audit = auditAllGannClaims();
  assert.ok(audit.total >= 47, `expected >= 47 claims, got ${audit.total}`);
  assert.equal(audit.invalid.length, 0, `invalid claims: ${JSON.stringify(audit.invalid)}`);
});

t('causal primitives: confirmedPivotsAt and causalSq9LevelsAt are strictly truncation-invariant', () => {
  const bars = makeRandomWalk(400, 101);
  const cut = 260;
  const pivInv = verifyTruncationInvariance((c, idx) => confirmedPivotsAt(c, idx, { lookback: 10, confirmBars: 10 }), bars, cut);
  assert.equal(pivInv.invariant, true, 'confirmedPivotsAt leaked future bars');

  const sq9Inv = verifyTruncationInvariance((c, idx) => causalSq9LevelsAt(c, idx, { lookback: 10, confirmBars: 10 }), bars, cut);
  assert.equal(sq9Inv.invariant, true, 'causalSq9LevelsAt leaked future bars');

  const pivs = confirmedPivotsAt(bars, cut, { lookback: 10, confirmBars: 10 });
  assert.ok(pivs.every((p) => p.knownIdx <= cut && p.idx + 10 <= cut));
});

t('proof engine: stores per-fold control means and rejects random-walk noise under joint BH FDR', () => {
  const bars = makeRandomWalk(480, 2026);
  const rule30 = timeCycleRule({ days: 30, typeMatch: true });
  const rule45 = timeCycleRule({ days: 45, typeMatch: true });
  const res = runProof(bars, { rule: rule30, trials: 40, seed: 7 });
  assert.ok(res.folds.length >= 3);
  for (const f of res.folds) {
    assert.ok(Number.isFinite(f.shiftedControlMean), 'missing shiftedControlMean on fold');
    assert.ok(Number.isFinite(f.anchorControlMean), 'missing anchorControlMean on fold');
    assert.ok(Number.isFinite(f.foldControlBaseline), 'missing foldControlBaseline on fold');
  }
  assert.ok(Number.isFinite(res.perFoldPositiveShare));

  const batch = runGannProofBatch([
    { symbol: 'RW', tf: '1d', candles: bars, opts: { rule: rule30, trials: 40, seed: 7 } },
    { symbol: 'RW', tf: '1d', candles: bars, opts: { rule: rule45, trials: 40, seed: 8 } },
  ]);
  assert.equal(batch.totalClaims, 2);
  assert.equal(batch.fdrPassCount, 0, 'random-walk must fail joint BH FDR');
});

t('event study: random-walk placebo events fail BH FDR, while real read-only BTCUSDT/SPY FOMC study runs cleanly', () => {
  const rwBatch = runBatchEventStudies([11, 22, 33, 44].map((sd) => {
    const bars = makeRandomWalk(900, sd);
    const evIdx = [130, 197, 251, 319, 388, 441, 517, 593, 661, 729, 791, 843];
    return runGannEventStudy(bars, { id: `rw_events_${sd}`, eventIndices: evIdx, trials: 120, seed: sd });
  }), 0.05);
  assert.equal(rwBatch.filter((s) => s.passWithFdr).length, 0, 'random-walk event studies must fail BH FDR');

  if (fs.existsSync('data/alta.db')) {
    const db = new DatabaseSync('data/alta.db', { readOnly: true });
    const studies = [];
    for (const sym of ['BTCUSDT', 'SPY']) {
      const rows = db.prepare(`SELECT t, o, h, l, c, v FROM candles_cache WHERE symbol = ? AND tf = '1d' ORDER BY t ASC`).all(sym);
      if (rows.length >= 400) {
        studies.push({
          symbol: sym,
          ...runGannEventStudy(rows, { id: `fomc_${sym}_1d`, eventDates: LOCAL_FOMC_EVENT_DATES, trials: 150, seed: 20261222 }),
        });
      }
    }
    db.close();
    const withFdr = runBatchEventStudies(studies, 0.05);
    assert.ok(withFdr.length >= 1);
    for (const s of withFdr) {
      assert.ok(s.samples >= 8, `${s.symbol} FOMC events mapped: ${s.samples}`);
      assert.ok(Number.isFinite(s.qValue));
    }
  }
});

t('append-only SQLite gann_forecast_ledger: blocks lookahead, blocks UPDATE/DELETE, scores OOS in temp DB', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-gann-ledger-'));
  const dbPath = path.join(tmpDir, 'forecast.db');
  const db = new DatabaseSync(dbPath);
  try {
    // 1. Reject retroactive lookahead (targetStartTs <= decisionBarTs)
    const bad = appendGannForecast(db, {
      claimId: 'cycle_49_type', claimHash: 'abc123', symbol: 'BTCUSDT', tf: '4h',
      decisionBarTs: 1000, targetStartTs: 1000, targetEndTs: 2000,
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'lookahead_rejected');

    // 2. Append valid causal forecast + future unresolved forecast
    const ok1 = appendGannForecast(db, {
      claimId: 'cycle_49_type', claimHash: 'abc123', symbol: 'BTCUSDT', tf: '4h',
      decisionBarTs: 1000, targetStartTs: 2000, targetEndTs: 3000,
      predictionType: 'directional', direction: 1,
    });
    assert.equal(ok1.ok, true);

    const dup = appendGannForecast(db, {
      forecastId: ok1.forecastId,
      claimId: 'cycle_49_type', claimHash: 'abc123', symbol: 'BTCUSDT', tf: '4h',
      decisionBarTs: 1000, targetStartTs: 2000, targetEndTs: 3000,
      predictionType: 'directional', direction: 1,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.code, 'duplicate_forecast');

    const okFuture = appendGannForecast(db, {
      claimId: 'cycle_49_type', claimHash: 'abc123', symbol: 'BTCUSDT', tf: '4h',
      decisionBarTs: 3000, targetStartTs: 5000, targetEndTs: 6000,
      predictionType: 'directional', direction: -1,
    });
    assert.equal(okFuture.ok, true);

    // 3. Enforce strict append-only immutability triggers
    assert.throws(() => {
      db.prepare(`UPDATE gann_forecast_ledger SET direction = -1 WHERE forecast_id = ?`).run(ok1.forecastId);
    }, /append-only: UPDATE prohibited/);
    assert.throws(() => {
      db.prepare(`DELETE FROM gann_forecast_ledger WHERE forecast_id = ?`).run(ok1.forecastId);
    }, /append-only: DELETE prohibited/);

    // 4. Score only resolved forecasts (latest candle ts = 4000 -> ok1 scored, okFuture stays pending)
    const candles = [
      { t: 1000, o: 45000, h: 45200, l: 44900, c: 45100 },
      { t: 2000, o: 45100, h: 46200, l: 45000, c: 46000 },
      { t: 3000, o: 46000, h: 46600, l: 45900, c: 46400 },
      { t: 4000, o: 46400, h: 46500, l: 46100, c: 46300 },
    ];
    const sc = scoreResolvedGannForecasts(db, { symbol: 'BTCUSDT', tf: '4h', candles, costBps: 20 });
    assert.equal(sc.scored, 1);
    assert.equal(sc.pending, 1);

    const row = db.prepare(`SELECT hit, realized_return_pct, net_return_pct FROM gann_forecast_scores WHERE forecast_id = ?`).get(ok1.forecastId);
    assert.equal(row.hit, 1);
    assert.ok(row.realized_return_pct > 2.5);
    assert.ok(Math.abs(row.net_return_pct - (row.realized_return_pct - 0.2)) < 1e-3);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
