// Regression test: paper-only safety stop on the old Gann auto-queue path.
// Old-lab passers in gann_proofs must NOT auto-queue bots, enter the factory, or
// spawn desks unless the operator explicitly sets GANN_LEGACY_AUTOQUEUE=1.
// Run: DB_MODE=local node --no-warnings scripts/test_gann_safety_stop.mjs

import { runGannBotStep } from '../src/gann_brain.mjs';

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

console.log(`\nGann auto-queue safety-stop checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
