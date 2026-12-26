// Isolation tests for enforceBookProtection (2026-12-25 plan).
// Proves: the restart path (firm-cron.mjs) calls the guard once with the safe flags
// (closeMissing: false, closeHits: true) and never passes closeMissing: true;
// report-only calls keep positions open; only explicit closeMissing/closeHits close positions.
// Uses in-memory state only. No DB, no server, no restart.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { ensureHub, createBook, enforceBookProtection } from '../src/portfolio_hub.js';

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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
