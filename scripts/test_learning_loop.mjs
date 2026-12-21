// Stage 5 tests — learning is saved and only proven learning changes decisions.
// Run: DB_MODE=local node scripts/test_learning_loop.mjs
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const imp = (rel) => import(pathToFileURL(path.join(root, rel)).href);
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

const { getApplicableAiLessons, isLessonProven } = await imp('src/ai_learning.js');
const brain = await imp('brain_db.mjs');
const layers = await imp('src/layers.js');

const desk = { id: '__test_desk__', symbol: 'BTCUSDT', tf: '4h', strategyId: 'ema_trend' };
const baseLesson = {
  id: '__test_lesson__', deskId: desk.id, symbol: desk.symbol, tf: desk.tf, strategyId: desk.strategyId,
  lessonLearned: 'test lesson', paramBias: { atrStop: [2.0, 2.6], rr: [2.0, 2.8] }, at: Date.now(),
};
const state = { aiLessons: [{ ...baseLesson }], aiLearningMetrics: {} };

// 1. Unproven lesson: text context only, no parameter bias.
const unproven = getApplicableAiLessons(desk, state);
check('unproven lesson gives no paramBias', Object.keys(unproven.paramBias).length === 0 && unproven.appliedLessonIds.length === 0);
check('unproven lesson still gives text context', unproven.latestLessonText === 'test lesson');

// 2. A lesson whose measured OOS delta is negative keeps no bias.
state.aiLessons = [{ ...baseLesson, outcome: { oosBefore: 1.0, oosAfter: 0.2, oosDelta: -0.8, improved: false } }];
const worse = getApplicableAiLessons(desk, state);
check('lesson with negative delta gives no paramBias', Object.keys(worse.paramBias).length === 0);

// 3. Hardened proven bar: after>=1.5, delta>=1.0, trades>=12, measurements>=2.
const proveOutcome = { oosBefore: 1.0, oosAfter: 2.4, oosDelta: 1.4, oosTrades: 20, measurements: 2, improved: true };
state.aiLessons = [{ ...baseLesson, outcome: proveOutcome }];
const proven = getApplicableAiLessons(desk, state);
check('proven lesson applies paramBias', proven.paramBias.atrStop?.[0] === 2.0 && proven.paramBias.rr?.[1] === 2.8, JSON.stringify(proven.paramBias));
check('proven lesson id recorded as applied', proven.appliedLessonIds.includes('__test_lesson__'));

// 3b. The exact desk_spy lesson (OOS -10.72 -> -10.52, delta +0.2, improved=1 from old rule)
// must stay unproven and trial-only after the hardened bar.
const spyLesson = {
  ...baseLesson, id: '__spy_lesson__', deskId: 'desk_spy', symbol: 'SPY', tf: '1d', strategyId: 'vol_breakout',
  outcome: { oosBefore: -10.72, oosAfter: -10.52, oosDelta: 0.2, improved: true, at: Date.now() },
};
check('desk_spy lesson is not proven', isLessonProven(spyLesson.outcome) === false);
state.aiLessons = [spyLesson];
const spyCase = getApplicableAiLessons({ id: 'desk_spy', symbol: 'SPY', tf: '1d', strategyId: 'vol_breakout' }, state);
check('desk_spy lesson gives no paramBias', Object.keys(spyCase.paramBias).length === 0 && spyCase.appliedLessonIds.length === 0);
check('desk_spy lesson gives no provenLessons', spyCase.provenLessons.length === 0);
check('desk_spy lesson stays trial-only', spyCase.trialLessonIds.includes('__spy_lesson__'));
// A weak-looking positive delta with no trades/measurements also fails.
check('delta 5 on -2 base fails after>=1.5', isLessonProven({ oosBefore: -7, oosAfter: -2, oosDelta: 5, oosTrades: 20, measurements: 2 }) === false);
check('good after+delta with 0 trades fails', isLessonProven({ oosBefore: 1, oosAfter: 4, oosDelta: 3, oosTrades: 0, measurements: 2 }) === false);
check('good after+delta with 1 measurement fails', isLessonProven({ oosBefore: 1, oosAfter: 4, oosDelta: 3, oosTrades: 20, measurements: 1 }) === false);
check('all four thresholds met is proven', isLessonProven({ oosBefore: 1, oosAfter: 4, oosDelta: 3, oosTrades: 20, measurements: 2 }) === true);
check('delta 0.99 fails min delta 1.0', isLessonProven({ oosBefore: 3, oosAfter: 3.99, oosDelta: 0.99, oosTrades: 20, measurements: 2 }) === false);

// 4. Persistence: sync saves paramBias as suggested params; outcome is stored in ai_lessons_db.
const db = await layers.ensureLayerSchema();
const syncId = '__test_lesson_sync__';
const saved = brain.syncAiLessonsToBrain([{ ...baseLesson, id: syncId }]);
check('syncAiLessonsToBrain stores a lesson', saved >= 1);
let row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('suggested params persisted from paramBias', !!row && JSON.stringify(JSON.parse(row.suggested_params_json)) === JSON.stringify(baseLesson.paramBias), row?.suggested_params_json || 'null');
check('unproven lesson starts with improved=0', row?.improved === 0);
const rec = await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: 1.0, oosAfter: 2.4, oosTrades: 20, measurements: 2 });
row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('recordLessonOutcome writes oos_before/after/delta/improved', rec && row.oos_before === 1 && row.oos_after === 2.4 && row.oos_delta === 1.4 && row.improved === 1, `delta=${row?.oos_delta} improved=${row?.improved}`);
const recWeak = await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: -10.72, oosAfter: -10.52, oosTrades: 27, measurements: 2 });
row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('desk_spy-style +0.2 on negative base stays improved=0', recWeak && row.improved === 0 && row.oos_delta === 0.2, `improved=${row?.improved}`);
const recNoSample = await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: 1.0, oosAfter: 4.0, oosTrades: 5, measurements: 3 });
row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('recordLessonOutcome with <12 trades stays improved=0', recNoSample && row.improved === 0, `improved=${row?.improved}`);
await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: 1.0, oosAfter: 2.4, oosTrades: 20, measurements: 2 });
const neg = await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: 2.4, oosAfter: 1.9, oosTrades: 20, measurements: 2 });
row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('negative outcome clears improved', neg && row.improved === 0 && row.oos_delta === -0.5);

// 5. Learning is read back from the brain for decisions/context.
const provenList = brain.getProvenAiLessons({ symbol: 'BTCUSDT', limit: 5 });
check('getProvenAiLessons returns rows', Array.isArray(provenList));
// The stale desk_spy row (improved=1 from the old rule, delta 0.2) must not be listed as proven.
const spyRow = brain.getProvenAiLessons({ symbol: 'SPY', limit: 50 }).find((r) => r.lesson && r.lesson.includes('atrP=20'));
check('getProvenAiLessons excludes weak desk_spy +0.2 row', !spyRow, JSON.stringify(spyRow || null));

// 6. Trial-bias leak trace: trial data is separate from paramBias, and trials are
// blocked from live desks and from publishing/params writes in src/firm.js.
const trialState = { aiLessons: [{ ...baseLesson, outcome: { oosBefore: -10.72, oosAfter: -10.52, oosDelta: 0.2, improved: true } }], aiLearningMetrics: {} };
const trialView = getApplicableAiLessons(desk, trialState);
check('trial bias is not in paramBias', Object.keys(trialView.paramBias).length === 0 && trialView.appliedLessonIds.length === 0);
check('trial bias is reported only under trialParamBias/trialLessonIds', trialView.trialLessonIds.includes('__test_lesson__') && Object.keys(trialView.trialParamBias).length > 0);
const fsMod = await import('node:fs');
const firmSrc = fsMod.readFileSync(path.join(root, 'src/firm.js'), 'utf8');
check('trace: trial disabled on live desks', /desk\.status === 'live' \? \[\] : \(aiLessonsData\.trialLessonIds/.test(firmSrc));
check('trace: trial cannot publish', /const publish = !trialUsed &&/.test(firmSrc));
check('trace: trial cannot write desk.params as working hypothesis', /else if \(!hasVersion && !trialUsed\)/.test(firmSrc));
const trialBiasUses = (firmSrc.match(/trialParamBias/g) || []).length;
check('trace: trialParamBias used only in the optimizer search override', trialBiasUses === 1, `uses=${trialBiasUses}`);

// 7. Signal dedup: the cycle signal key includes bar time, so the same bar never logs twice.
const tickSrc = firmSrc.slice(firmSrc.indexOf('export async function tickLive'), firmSrc.indexOf('export async function tickLive') + 8000);
check('trace: signal dedup key includes direction and bar time', /const sigKey = `\$\{dir\}\|\$\{candles\[candles\.length - 1\]\?\.t \|\| 0\}`/.test(tickSrc) && /desk\._lastSignalKey = sigKey/.test(tickSrc));
check('trace: trial state not used in tickLive (signal/sizing/demotion)', !/trialLesson|trialParamBias|aiLessons/.test(tickSrc));

// 8. One shared gate: ai_learning, layers and brain all use lesson_gate.js.
const gate = await imp('src/lesson_gate.js');
const gateConstants = ['LESSON_PROVEN_MIN_OOS_AFTER', 'LESSON_PROVEN_MIN_DELTA', 'LESSON_PROVEN_MIN_TRADES', 'LESSON_PROVEN_MIN_MEASUREMENTS'];
const aiLearningSrc = fsMod.readFileSync(path.join(root, 'src/ai_learning.js'), 'utf8');
const layersSrc = fsMod.readFileSync(path.join(root, 'src/layers.js'), 'utf8');
const brainSrc = fsMod.readFileSync(path.join(root, 'brain_db.mjs'), 'utf8');
const { LESSON_PROVEN_MIN_OOS_AFTER: aiMinAfter, LESSON_PROVEN_MIN_DELTA: aiMinDelta, LESSON_PROVEN_MIN_TRADES: aiMinTrades, LESSON_PROVEN_MIN_MEASUREMENTS: aiMinMeas, isLessonProven: aiIsProven } = await imp('src/ai_learning.js');
check('shared gate: ai_learning re-exports lesson_gate constants', aiMinAfter === gate.LESSON_PROVEN_MIN_OOS_AFTER && aiMinDelta === gate.LESSON_PROVEN_MIN_DELTA && aiMinTrades === gate.LESSON_PROVEN_MIN_TRADES && aiMinMeas === gate.LESSON_PROVEN_MIN_MEASUREMENTS);
check('shared gate: ai_learning isLessonProven is lesson_gate isLessonProven', aiIsProven === gate.isLessonProven);
check('shared gate: layers uses shared isLessonProven', /from '\.\/lesson_gate\.js'/.test(layersSrc) && /isLessonProven\(\{ oosAfter: after/.test(layersSrc));
check('shared gate: brain uses shared isLessonProven + shared SQL thresholds', /from '\.\/src\/lesson_gate\.js'/.test(brainSrc) && /isLessonProven\(\{ oosAfter: after/.test(brainSrc) && /LESSON_PROVEN_MIN_OOS_AFTER/.test(brainSrc));
check('shared gate: no hardcoded threshold copies left in writers', !/after >= 1\.5|oos_after >= 1\.5|tradesNum >= 12/.test(aiLearningSrc + layersSrc + brainSrc));
const syncWeakId = '__test_lesson_sync_weak__';
brain.syncAiLessonsToBrain([{ ...baseLesson, id: syncWeakId, outcome: { oosBefore: -10.72, oosAfter: -10.52, oosDelta: 0.2, oosTrades: 27, measurements: 2 } }]);
const weakRow = db.prepare('SELECT improved, oos_trades, measurements FROM ai_lessons_db WHERE id = ?').get(syncWeakId);
check('shared gate: brain sync writes improved=0 for desk_spy-style row', weakRow?.improved === 0, `improved=${weakRow?.improved}`);
check('shared gate: brain sync stores oos_trades and measurements', weakRow?.oos_trades === 27 && weakRow?.measurements === 2, `trades=${weakRow?.oos_trades} meas=${weakRow?.measurements}`);
db.prepare('DELETE FROM ai_lessons_db WHERE id = ?').run(syncWeakId);

// 9. SQL gap closed: getProvenAiLessons enforces all four thresholds in SQL,
// so a weak row written directly (legacy or a bug) cannot leak as proven.
const insRaw = db.prepare(`INSERT INTO ai_lessons_db (id, desk_id, symbol, tf, strategy_id, lesson_text, oos_before, oos_after, oos_delta, oos_trades, measurements, improved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const rawIds = ['__t_sql_ok__', '__t_sql_notrades__', '__t_sql_lowtrades__', '__t_sql_lowmeas__'];
const stamp = new Date().toISOString();
insRaw.run('__t_sql_ok__', 'desk_sql', 'TESTSYM', '1d', 'ema_trend', 'sql ok lesson', 1, 4, 3, 20, 2, 1, stamp);
insRaw.run('__t_sql_notrades__', 'desk_sql', 'TESTSYM', '1d', 'ema_trend', 'sql legacy null lesson', 1, 4, 3, null, null, 1, stamp);
insRaw.run('__t_sql_lowtrades__', 'desk_sql', 'TESTSYM', '1d', 'ema_trend', 'sql low trades lesson', 1, 4, 3, 5, 2, 1, stamp);
insRaw.run('__t_sql_lowmeas__', 'desk_sql', 'TESTSYM', '1d', 'ema_trend', 'sql low meas lesson', 1, 4, 3, 20, 1, 1, stamp);
const sqlProven = brain.getProvenAiLessons({ symbol: 'TESTSYM', limit: 50 }).map((r) => r.id);
check('SQL gate: strong row with all four thresholds is returned', sqlProven.includes('__t_sql_ok__'), JSON.stringify(sqlProven));
check('SQL gate: improved=1 row with NULL trades/measurements cannot leak', !sqlProven.includes('__t_sql_notrades__'), JSON.stringify(sqlProven));
check('SQL gate: improved=1 row with 5 trades cannot leak', !sqlProven.includes('__t_sql_lowtrades__'), JSON.stringify(sqlProven));
check('SQL gate: improved=1 row with 1 measurement cannot leak', !sqlProven.includes('__t_sql_lowmeas__'), JSON.stringify(sqlProven));
check('shared gate: brain SQL filters all four shared constants', /oos_after >= \$\{LESSON_PROVEN_MIN_OOS_AFTER\}[\s\S]*oos_delta >= \$\{LESSON_PROVEN_MIN_DELTA\}[\s\S]*oos_trades >= \$\{LESSON_PROVEN_MIN_TRADES\}[\s\S]*measurements >= \$\{LESSON_PROVEN_MIN_MEASUREMENTS\}/.test(brainSrc));
for (const id of rawIds) db.prepare('DELETE FROM ai_lessons_db WHERE id = ?').run(id);

// 10. Retention: a stale state sync (lesson without outcome) must not erase a stored outcome.
const keepId = '__t_keep_outcome__';
brain.syncAiLessonsToBrain([{ ...baseLesson, id: keepId, outcome: { oosBefore: -10.72, oosAfter: -9.97, oosDelta: 0.75, oosTrades: 15, measurements: 1 } }]);
brain.syncAiLessonsToBrain([{ ...baseLesson, id: keepId }]);
const keptRow = db.prepare('SELECT oos_after, oos_delta, oos_trades, measurements, improved FROM ai_lessons_db WHERE id = ?').get(keepId);
check('retention: sync without outcome keeps stored measurement', keptRow?.oos_after === -9.97 && keptRow?.oos_delta === 0.75 && keptRow?.oos_trades === 15 && keptRow?.measurements === 1, JSON.stringify(keptRow));
check('retention: weak kept row still stays unproven', keptRow?.improved === 0);
brain.syncAiLessonsToBrain([{ ...baseLesson, id: keepId, outcome: { oosBefore: -4.5, oosAfter: -4.0, oosDelta: 0.5, oosTrades: 15, measurements: 1 } }]);
const updatedRow = db.prepare('SELECT oos_after, oos_delta, improved FROM ai_lessons_db WHERE id = ?').get(keepId);
check('retention: sync with a real outcome still updates it', updatedRow?.oos_after === -4 && updatedRow?.oos_delta === 0.5 && updatedRow?.improved === 0, JSON.stringify(updatedRow));
db.prepare('DELETE FROM ai_lessons_db WHERE id = ?').run(keepId);

db.prepare('DELETE FROM ai_lessons_db WHERE id = ?').run(syncId);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
