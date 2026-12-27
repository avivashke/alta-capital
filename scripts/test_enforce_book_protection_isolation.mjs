// Isolation tests for enforceBookProtection + the open-time protection gate
// (2026-12-25 plan, extended 2026-12-27 per the owner's explicit-SL/TP rule).
// Proves: the restart path (firm-cron.mjs) calls the guard once with the safe flags
// (closeMissing: false, closeHits: true, repairMissing: true) and never passes
// closeMissing: true; report-only calls keep positions open; the guard repairs
// stopDist-only positions by stamping the strategy's explicit levels; openOnBook
// stamps explicit SL/TP at open and BLOCKS an open with no protection basis.
// Uses in-memory state only. No DB, no server, no restart.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { ensureHub, createBook, enforceBookProtection, hubOnDeskOpen, getBook } from '../src/portfolio_hub.js';

const ROOT = new URL('..', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, ROOT), 'utf8');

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

function makeBook(id) {
  const state = {};
  ensureHub(state);
  const book = createBook(state, { id, name: 'Test', kind: 'strategy', initial: 10000 });
  book.pf.cash = 9000;
  return { state, book };
}

t('1. restart path calls the guard once with safe flags after maintainHub, onProgress kept', () => {
  const src = read('netlify/functions/firm-cron.mjs').replace(/\r\n/g, '\n');
  const calls = src.match(/enforceBookProtection\s*\([^)]*\)/g) || [];
  assert.equal(calls.length, 1, 'firm-cron.mjs must have exactly one enforceBookProtection call');
  assert.match(calls[0], /closeMissing\s*:\s*false/, 'call must pass closeMissing: false');
  assert.match(calls[0], /closeHits\s*:\s*true/, 'call must pass closeHits: true');
  assert.match(calls[0], /repairMissing\s*:\s*true/, 'call must pass repairMissing: true');
  assert.ok(!/closeMissing\s*:\s*true/.test(src), 'firm-cron.mjs must never pass closeMissing: true');
  const callAt = src.indexOf('enforceBookProtection(store.state');
  const maintainAt = src.indexOf('await maintainHub(');
  const proofAt = src.indexOf('let proofSweep');
  assert.ok(callAt > maintainAt && callAt < proofAt, 'call must appear after maintainHub and before proofSweep');
  assert.ok(src.includes('onProgress = null'), 'onProgress parameter missing');
  const tickAt = src.indexOf('store.state.lastTickAt = Date.now();');
  const afterTick = src.slice(tickAt, tickAt + 140);
  assert.ok(tickAt > -1 && afterTick.includes('if (typeof onProgress === ' + String.fromCharCode(39) + 'function' + String.fromCharCode(39) + ')'),
    'onProgress call after lastTickAt missing');
});

t('2. the only runtime caller of enforceBookProtection is netlify/functions/firm-cron.mjs', () => {
  const files = [];
  const addDir = (dir, ext) => {
    if (!fs.existsSync(new URL(dir, ROOT))) return;
    for (const f of fs.readdirSync(new URL(dir, ROOT))) {
      if (f.endsWith(ext)) files.push(`${dir}/${f}`);
    }
  };
  addDir('netlify/functions', '.mjs');
  addDir('src', '.js');
  for (const f of ['cron_worker.mjs', 'server.mjs', 'cloudflare/cron.js']) {
    if (fs.existsSync(new URL(f, ROOT))) files.push(f);
  }
  const callers = [];
  for (const rel of files) {
    if (rel === 'src/portfolio_hub.js') continue;
    if (/enforceBookProtection/.test(read(rel))) callers.push(rel);
  }
  assert.deepEqual(callers, ['netlify/functions/firm-cron.mjs'], `unexpected runtime callers: ${callers.join(', ')}`);
});

t('3. protected position inside SL/TP, report-only: stays open, nothing closed', () => {
  const { state, book } = makeBook('iso_book_3');
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
    stopLoss: 1050, takeProfit: 900,
  };
  book.marks.ETHUSDT = 1000;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, rr: 2, stopLoss: 1050, takeProfit: 900, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false });
  assert.equal(report.scanned, 1);
  assert.equal(report.missing.length, 0);
  assert.equal(report.stopped.length, 0);
  assert.equal(report.targeted.length, 0);
  assert.equal(report.closedMissing.length, 0);
  const pos = book.pf.positions.ETHUSDT;
  assert.equal(pos.quantity, 1);
  assert.equal(pos.stopLoss, 1050);
  assert.equal(pos.takeProfit, 900);
});

t('4. missing SL/TP, report-only: reported in missing, stays open', () => {
  const { state, book } = makeBook('iso_book_4');
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
  };
  book.marks.ETHUSDT = 1005;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false });
  assert.equal(report.missing.length, 1);
  const row = report.missing[0];
  for (const k of ['bookId', 'key', 'symbol', 'qty', 'dir', 'entry']) {
    assert.ok(k in row, `missing row lacks ${k}`);
  }
  assert.equal(report.closedMissing.length, 0);
  assert.equal(report.remainingMissing.length, 0);
  assert.equal(book.pf.positions.ETHUSDT.quantity, 1);
  assert.ok(book.track.d1, 'book.track entry must be kept');
});

t('5. protected position with mark past stop, report-only: not stopped, stays open', () => {
  const { state, book } = makeBook('iso_book_5');
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
    stopLoss: 1050, takeProfit: 900,
  };
  book.marks.ETHUSDT = 1100;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, rr: 2, stopLoss: 1050, takeProfit: 900, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false });
  assert.equal(report.stopped.length, 0);
  assert.equal(book.pf.positions.ETHUSDT.quantity, 1);
});

t('6. control: explicit close flags close a missing-protection position', () => {
  const { state, book } = makeBook('iso_book_6');
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
  };
  book.marks.ETHUSDT = 1005;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: true, closeHits: true });
  assert.equal(report.closedMissing.length, 1);
  assert.equal(Object.keys(book.pf.positions).length, 0);
});

t('7. repair: stopDist-only position gets the strategy levels stamped (position + track)', () => {
  const { state, book } = makeBook('iso_book_7');
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
  };
  book.marks.ETHUSDT = 1000;
  book.track.d1 = { symbol: 'ETHUSDT', dir: -1, entry: 1000, qty: 1, at: Date.now(), stopDist: 50, rr: 2, deskId: 'd1' };

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false, repairMissing: true });
  assert.equal(report.missing.length, 0);
  assert.equal(report.repaired.length, 1);
  const pos = book.pf.positions.ETHUSDT;
  assert.equal(pos.stopLoss, 1050);
  assert.equal(pos.takeProfit, 900);
  assert.equal(book.track.d1.stopLoss, 1050);
  assert.equal(book.track.d1.takeProfit, 900);
});

t('8. repair with no basis (no track, no stopDist, strategy book): stays missing, stays open', () => {
  const { state, book } = makeBook('iso_book_8');
  book.pf.positions.ETHUSDT = {
    symbol: 'ETHUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: 1, openedAt: Date.now(), deskId: 'd1',
  };
  book.marks.ETHUSDT = 1000;

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false, repairMissing: true });
  assert.equal(report.repaired.length, 0);
  assert.equal(report.missing.length, 1);
  assert.equal(book.pf.positions.ETHUSDT.quantity, 1);
});

t('9. repair on a mirror book falls back to the mirror protection policy (10% stop, 2R)', () => {
  const state = {};
  ensureHub(state);
  const book = createBook(state, { id: 'iso_book_9', name: 'TestMirror', kind: 'mirror', initial: 10000 });
  book.pf.cash = 9000;
  book.pf.positions.AMD = {
    symbol: 'AMD', quantity: 2, averageEntryPrice: 100, feePaid: 1, dir: 1, openedAt: Date.now(), deskId: 'okx_x',
  };
  book.marks.AMD = 100;

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false, repairMissing: true });
  assert.equal(report.missing.length, 0);
  assert.equal(report.repaired.length, 1);
  assert.equal(book.pf.positions.AMD.stopLoss, 90);
  assert.equal(book.pf.positions.AMD.takeProfit, 120);
});

t('10. open gate: a desk open stamps explicit SL/TP on the position and the track', () => {
  const state = {};
  ensureHub(state);
  const desk = {
    id: 't_gate_1', label: 'Gate Test', symbol: 'ETHUSDT', tf: '1d', status: 'live',
    strategyId: 'macd_swing', params: { rr: 3, atrStop: 2 }, riskPerTrade: 0.01,
    oosMetrics: { returnPct: 10 }, metrics: { profitFactor: 2, trades: 50 }, assessment: { robustness: 90 },
  };
  const res = hubOnDeskOpen(state, desk, { price: 1000, dir: 1, stopDist: 50, rr: 3 });
  assert.equal(res.deskRes.ok, true, `desk open blocked: ${res.deskRes.reason}`);
  const book = getBook(state, 'desk_t_gate_1');
  const tr = book.track.t_gate_1;
  assert.ok(tr, 'track record exists');
  assert.ok(tr.stopLoss > 0 && tr.stopLoss < tr.entry, `track SL below entry: ${tr.stopLoss} vs ${tr.entry}`);
  assert.ok(tr.takeProfit > tr.entry, 'track TP above entry');
  assert.ok(Math.abs((tr.takeProfit - tr.entry) - 3 * (tr.entry - tr.stopLoss)) < 0.01, 'TP distance is 3R');
  const pos = Object.values(book.pf.positions)[0];
  assert.equal(pos.stopLoss, tr.stopLoss);
  assert.equal(pos.takeProfit, tr.takeProfit);
});

t('11. open gate: an open with no protection basis is BLOCKED and creates nothing', () => {
  const state = {};
  ensureHub(state);
  const desk = {
    id: 't_gate_2', label: 'Gate Test 2', symbol: 'ETHUSDT', tf: '1d', status: 'live',
    strategyId: 'macd_swing', params: { rr: 3, atrStop: 2 }, riskPerTrade: 0.01,
    oosMetrics: { returnPct: 10 }, metrics: { profitFactor: 2, trades: 50 }, assessment: { robustness: 90 },
  };
  const res = hubOnDeskOpen(state, desk, { price: 1000, dir: 1, stopDist: 0 });
  assert.equal(res.deskRes.ok, false);
  assert.equal(res.deskRes.reason, 'missing-protection');
  const book = getBook(state, 'desk_t_gate_2');
  assert.equal(Object.keys(book.pf.positions).length, 0);
  assert.equal(Object.keys(book.track).length, 0);
});

t('12. TP_ABSENT_BY_METHOD: SL-only position with the explicit flag is exempt, not missing', () => {
  const { state, book } = makeBook('iso_book_12');
  book.pf.positions.BTCUSDT = {
    symbol: 'BTCUSDT', quantity: 1, averageEntryPrice: 1000, feePaid: 1, dir: 1, openedAt: Date.now(), deskId: 'swing1',
    stopLoss: 900, tpAbsentByMethod: true,
  };
  book.marks.BTCUSDT = 1000;
  book.track.swing1 = { symbol: 'BTCUSDT', dir: 1, entry: 1000, qty: 1, at: Date.now(), stopDist: 100, stopLoss: 900, tpAbsentByMethod: true, deskId: 'swing1' };

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: true, repairMissing: true });
  assert.equal(report.missing.length, 0);
  assert.equal(report.tpExempt.length, 1);
  assert.equal(book.pf.positions.BTCUSDT.quantity, 1);
});

t('13. orphan track records are reported, never deleted by the guard', () => {
  const { state, book } = makeBook('iso_book_13');
  book.track.ghost = { symbol: 'BTCUSDT', dir: -1, entry: 45000, qty: 0.05, at: Date.now(), stopDist: 3000, deskId: 'ghost_desk' };

  const report = enforceBookProtection(state, { closeMissing: false, closeHits: false, repairMissing: true });
  assert.equal(report.orphanTracks.length, 1);
  assert.equal(report.orphanTracks[0].key, 'ghost');
  assert.ok(book.track.ghost, 'guard must not delete track records');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
