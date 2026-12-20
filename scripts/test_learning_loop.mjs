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

const { getApplicableAiLessons } = await imp('src/ai_learning.js');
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

// 3. A lesson proven by positive OOS delta applies its bias and is recorded as applied.
state.aiLessons = [{ ...baseLesson, outcome: { oosBefore: 1.0, oosAfter: 2.4, oosDelta: 1.4, improved: true } }];
const proven = getApplicableAiLessons(desk, state);
check('proven lesson applies paramBias', proven.paramBias.atrStop?.[0] === 2.0 && proven.paramBias.rr?.[1] === 2.8, JSON.stringify(proven.paramBias));
check('proven lesson id recorded as applied', proven.appliedLessonIds.includes('__test_lesson__'));

// 4. Persistence: sync saves paramBias as suggested params; outcome is stored in ai_lessons_db.
const db = await layers.ensureLayerSchema();
const syncId = '__test_lesson_sync__';
const saved = brain.syncAiLessonsToBrain([{ ...baseLesson, id: syncId }]);
check('syncAiLessonsToBrain stores a lesson', saved >= 1);
let row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('suggested params persisted from paramBias', !!row && JSON.stringify(JSON.parse(row.suggested_params_json)) === JSON.stringify(baseLesson.paramBias), row?.suggested_params_json || 'null');
check('unproven lesson starts with improved=0', row?.improved === 0);
const rec = await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: 1.0, oosAfter: 2.4 });
row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('recordLessonOutcome writes oos_before/after/delta/improved', rec && row.oos_before === 1 && row.oos_after === 2.4 && row.oos_delta === 1.4 && row.improved === 1, `delta=${row?.oos_delta} improved=${row?.improved}`);
const neg = await layers.recordLessonOutcome({ lessonId: syncId, oosBefore: 2.4, oosAfter: 1.9 });
row = db.prepare('SELECT * FROM ai_lessons_db WHERE id = ?').get(syncId);
check('negative outcome clears improved', neg && row.improved === 0 && row.oos_delta === -0.5);

// 5. Learning is read back from the brain for decisions/context.
const provenList = brain.getProvenAiLessons({ symbol: 'BTCUSDT', limit: 5 });
check('getProvenAiLessons returns rows', Array.isArray(provenList));

db.prepare('DELETE FROM ai_lessons_db WHERE id = ?').run(syncId);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
