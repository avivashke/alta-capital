// Regression test: paper-only safety stop on the old Gann auto-queue path.
// Old-lab passers in gann_proofs must NOT auto-queue bots, enter the factory, or
// spawn desks unless the operator explicitly sets GANN_LEGACY_AUTOQUEUE=1.
// Run: DB_MODE=local node --no-warnings scripts/test_gann_safety_stop.mjs

import { runGannBotStep } from '../src/gann_brain.mjs';
import { strategyGate, stampProofEngineVerdict, proofEngineVerified, GANN_PROOF_ENGINE_REQUIRED } from '../src/gann_gate.js';
import { promotionGate } from '../src/promotion_gate.js';
import { EXECUTION_MODEL_STRICT } from '../src/execution_model.js';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed += 1; console.log('PASS:', msg); }
  else { failed += 1; console.error('FAIL:', msg); }
}

function makeFakeBrain() {
  const bots = new Map();
  const calls = { upsert: [], events: [] };
  return {
    calls,
    bots,
    isBrainDbAvailable: () => true,
    listGannProofs: () => [{
      configId: 'sq9_90', family: 'price', symbol: 'BTCUSDT', tf: '1d',
      hitRate: 0.71, lift: 1.9, samples: 420, pass: 1,
    }],
    listGannBots: ({ stage } = {}) => {
      const all = [...bots.values()];
      return stage ? all.filter((b) => b.stage === stage) : all;
    },
    upsertGannBot: (row) => {
      calls.upsert.push(row);
      bots.set(row.id, { ...(bots.get(row.id) || {}), ...row });
    },
    pushGannEvent: (row) => calls.events.push(row),
  };
}

// 1. Default behaviour: safety stop blocks queue, factory, and desk spawn.
{
  const brain = makeFakeBrain();
  const spawned = [];
  const logs = [];
  const state = { desks: [] };
  const out = await runGannBotStep(state, {
    brain,
    spawnBot: async (x) => { spawned.push(x); },
    maxTests: 2,
    log: (m) => logs.push(m),
  });
  assert(out.safetyStop === true && out.paperOnly === true, 'default run reports the paper-only safety stop');
  assert(out.ok === true && out.skipped === false, 'step still completes (not an error)');
  assert(out.queued === 0 && out.tested === 0 && out.graduated === 0, 'no bot is queued, tested or graduated');
  assert(brain.calls.upsert.length === 0, `no gann_bots row is written (writes: ${brain.calls.upsert.length})`);
  assert(spawned.length === 0, 'no desk is spawned');
  assert(logs.some((m) => m.includes('paper-only safety stop')), 'safety stop is logged');
}

// 2. Explicit in-call opt-in restores the old queue path (queue only; no test run).
{
  const brain = makeFakeBrain();
  const spawned = [];
  const out = await runGannBotStep({ desks: [] }, {
    brain,
    spawnBot: async (x) => { spawned.push(x); },
    maxTests: 0,
    allowLegacyAutoQueue: true,
  });
  assert(out.safetyStop === false, 'opt-in run does not report the safety stop');
  assert(out.queued === 1, `opt-in run queues the old-lab passer (${out.queued})`);
  assert(brain.calls.upsert.length === 1 && brain.calls.upsert[0].stage === 'queued', 'queued bot row is written with stage queued');
  assert(spawned.length === 0, 'opt-in with maxTests 0 spawns nothing');
}

// 3. Environment opt-in is explicit and read only when set to 1.
{
  const prev = process.env.GANN_LEGACY_AUTOQUEUE;
  try {
    delete process.env.GANN_LEGACY_AUTOQUEUE;
    let brain = makeFakeBrain();
    let out = await runGannBotStep({ desks: [] }, { brain, maxTests: 0 });
    assert(out.safetyStop === true && out.queued === 0, 'unset env var keeps the safety stop on');

    process.env.GANN_LEGACY_AUTOQUEUE = 'yes';
    brain = makeFakeBrain();
    out = await runGannBotStep({ desks: [] }, { brain, maxTests: 0 });
    assert(out.safetyStop === true && out.queued === 0, 'non-"1" env value keeps the safety stop on');

    process.env.GANN_LEGACY_AUTOQUEUE = '1';
    brain = makeFakeBrain();
    out = await runGannBotStep({ desks: [] }, { brain, maxTests: 0 });
    assert(out.safetyStop === false && out.queued === 1, 'GANN_LEGACY_AUTOQUEUE=1 is the only env opt-in');
  } finally {
    if (prev === undefined) delete process.env.GANN_LEGACY_AUTOQUEUE;
    else process.env.GANN_LEGACY_AUTOQUEUE = prev;
  }
}

// 4. Old-lab gate snapshot (no proof-engine verdict) cannot allow a Gann strategy.
{
  const oldGate = {
    ok: true, tf: '4h', gateOpen: true, passed: 7, tested: 47, label: '🔬 מוכחות 7/47',
    provenDegrees: [45, 90], provenRatios: [1], provenCycles: ['cycle_45'], cycleProven: true,
    levels: [{ price: 100 }], dates: [{ date: '2026-12-30' }], bias: [], watch: [],
  };
  assert(GANN_PROOF_ENGINE_REQUIRED === true, 'proof-engine + FDR requirement is on');
  assert(proofEngineVerified(oldGate) === false, 'old-lab gate has no proof-engine verdict');
  assert(strategyGate('gann_swing_sq9', oldGate).allowed === false, 'old-lab gate cannot allow gann_swing_sq9');
  assert(strategyGate('gann_time_cycle', oldGate).allowed === false, 'old-lab gate cannot allow gann_time_cycle');
  assert(strategyGate('gann_swing_sq9', null).allowed === false, 'null gate cannot allow gann_swing_sq9');
  assert(strategyGate('ema_trend', oldGate).allowed === true, 'non-Gann strategy is not affected');
}

// 5. A Gann strategy is allowed only with BOTH engine pass and BH FDR pass.
{
  const base = {
    ok: true, tf: '4h', gateOpen: true, label: '🔬 מוכח',
    provenDegrees: [45], cycleProven: true,
  };
  const engineOnly = stampProofEngineVerdict(base, { enginePass: true, fdrPass: false, engineVersion: 'gann-proof-1.1.0', ruleId: 'cycle_49_type' });
  assert(proofEngineVerified(engineOnly) === false, 'engine pass without FDR is not verified');
  assert(strategyGate('gann_time_cycle', engineOnly).allowed === false, 'engine pass with FDR fail cannot allow gann_time_cycle');
  assert(strategyGate('gann_swing_sq9', engineOnly).allowed === false, 'engine pass with FDR fail cannot allow gann_swing_sq9');

  const fdrOnly = stampProofEngineVerdict(base, { enginePass: false, fdrPass: true });
  assert(proofEngineVerified(fdrOnly) === false, 'FDR flag without engine pass is not verified');
  assert(strategyGate('gann_swing_sq9', fdrOnly).allowed === false, 'FDR without engine pass cannot allow gann_swing_sq9');

  const passed = stampProofEngineVerdict(base, { enginePass: true, fdrPass: true, engineVersion: 'gann-proof-1.1.0', ruleId: 'cycle_49_type' });
  assert(proofEngineVerified(passed) === true, 'engine + FDR pass is verified');
  assert(strategyGate('gann_swing_sq9', passed).allowed === true, 'verified gate allows gann_swing_sq9 with proven degrees');
  assert(strategyGate('gann_time_cycle', passed).allowed === true, 'verified gate allows gann_time_cycle with proven cycle');
  const noCycle = stampProofEngineVerdict({ ...base, cycleProven: false }, { enginePass: true, fdrPass: true });
  assert(strategyGate('gann_time_cycle', noCycle).allowed === false, 'verified gate still needs cycleProven for gann_time_cycle');
  const closed = stampProofEngineVerdict({ ...base, ok: false }, { enginePass: true, fdrPass: true });
  assert(proofEngineVerified(closed) === false && strategyGate('gann_swing_sq9', closed).allowed === false, 'closed gate stays closed even if stamped');
}

// 6. promoteDryRuns requires the Gann proof-engine + FDR gate (no bypass).
{
  const metrics = { returnPct: 10 };
  const benchmark = { ok: true, returnPct: 2 };
  const okArgs = {
    metrics, benchmark, executionModel: EXECUTION_MODEL_STRICT,
    proofOk: true, auditOk: true, gatesOk: true, backtestGateOk: true,
  };
  const blocked = promotionGate({ ...okArgs, gannGateOk: false, gannGateReason: 'no proof' });
  assert(blocked.ok === false && blocked.blockers.includes('no proof'), 'promotionGate blocks when gannGateOk is false');
  const allowed = promotionGate({ ...okArgs, gannGateOk: true });
  assert(allowed.ok === true, 'promotionGate passes non-Gann / verified Gann when gannGateOk is true');
  const src = fs.readFileSync(new URL('../src/firm.js', import.meta.url), 'utf8');
  assert(/const gannPromo = strategyGate\(desk\.strategyId, gateForDesk\(store\.state, desk\)\);/.test(src), 'promoteDryRuns reads strategyGate with the stored desk gate');
  assert(/gannGateOk: gannPromo\.allowed/.test(src), 'promoteDryRuns passes gannGateOk into promotionGate');
  assert(/promotion\.ok && gannPromo\.allowed/.test(src), 'promoteDryRuns requires gannPromo.allowed for promotion');
}

console.log(`\nGann auto-queue safety-stop checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
