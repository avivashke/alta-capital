import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import {
  ensureHub, createBook, enforceBookProtection, hubMark,
  refreshStaleHubMarks, rawBarSymbolFor,
} from '../src/portfolio_hub.js';

const MIN = 60 * 1000;

function tempRawBars(rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alta-mark-'));
  const dbPath = path.join(dir, 'raw.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE raw_bars (symbol TEXT, tf TEXT, ts INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL, source TEXT, ingested_at INTEGER)');
  const ins = db.prepare('INSERT INTO raw_bars (symbol, tf, ts, open, high, low, close, volume, source, ingested_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  for (const r of rows) {
    ins.run(r.symbol, r.tf || '15m', r.ts, r.close, r.close, r.close, r.close, 1, 'test', r.ts);
  }
  db.close();
  return { dbPath, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function addShort(book, { symbol = 'BTCUSDT', price = 45717.35, sl = 50562.4187, tp = 34233.16016, qty = 0.0192905, withLevels = true } = {}) {
  book.pf.positions[symbol] = {
    symbol, quantity: qty, averageEntryPrice: price, feePaid: 1, dir: -1, openedAt: Date.now(), deskId: 'd1',
    ...(withLevels ? { stopLoss: sl, takeProfit: tp } : {}),
  };
  book.pf.cash = 9000;
  book.track.d1 = { symbol, dir: -1, entry: price, qty, at: Date.now(), stopDist: 100, rr: 2, deskId: 'd1', ...(withLevels ? { stopLoss: sl, takeProfit: tp } : {}) };
}

test('rawBarSymbolFor maps book symbols to raw_bars symbols', () => {
  assert.equal(rawBarSymbolFor('BTC'), 'BTCUSDT');
  assert.equal(rawBarSymbolFor('BTCUSDT'), 'BTCUSDT');
  assert.equal(rawBarSymbolFor('eth'), 'ETHUSDT');
  assert.equal(rawBarSymbolFor('NVDA'), 'NVDA');
});

test('a stale mark is refreshed from fresh raw_bars and its marksAt is updated', async () => {
  const now = 1_800_000_000_000;
  const raw = tempRawBars([{ symbol: 'BTCUSDT', ts: now - 5 * MIN, close: 49035.1 }]);
  try {
    const state = {};
    ensureHub(state);
    const book = createBook(state, { id: 'gann_pro_bot', name: 'Gann Pro', kind: 'strategy', initial: 10000 });
    addShort(book);
    book.marks = { BTCUSDT: 46674.5 };
    book.updatedAt = now - 43 * 60 * MIN;
    const out = await refreshStaleHubMarks(state, { now, dbPath: raw.dbPath });
    assert.equal(out.ok, true);
    assert.equal(out.refreshed.length, 1);
    assert.equal(out.refreshed[0].oldMark, 46674.5);
    assert.equal(out.refreshed[0].mark, 49035.1);
    assert.equal(book.marks.BTCUSDT, 49035.1);
    assert.equal(book.marksAt.BTCUSDT, now);
    assert.equal(out.prices.BTCUSDT, 49035.1);
  } finally { raw.cleanup(); }
});

test('a fresh mark is not overwritten even when raw price differs', async () => {
  const now = 1_800_000_000_000;
  const raw = tempRawBars([{ symbol: 'BTCUSDT', ts: now - 5 * MIN, close: 49035.1 }]);
  try {
    const state = {};
    ensureHub(state);
    const book = createBook(state, { id: 'gann_pro_bot', name: 'Gann Pro', kind: 'strategy', initial: 10000 });
    addShort(book);
    book.marks = { BTCUSDT: 48800 };
    book.marksAt = { BTCUSDT: now - 10 * MIN };
    const out = await refreshStaleHubMarks(state, { now, dbPath: raw.dbPath });
    assert.equal(out.refreshed.length, 0);
    assert.equal(out.skipped.length, 1);
    assert.equal(book.marks.BTCUSDT, 48800);
    assert.equal(out.prices.BTCUSDT, undefined);
  } finally { raw.cleanup(); }
});

test('a stale mark stays unchanged when no fresh raw_bars close exists', async () => {
  const now = 1_800_000_000_000;
  const raw = tempRawBars([{ symbol: 'BTCUSDT', ts: now - 30 * 60 * MIN, close: 49035.1 }]);
  try {
    const state = {};
    ensureHub(state);
    const book = createBook(state, { id: 'gann_pro_bot', name: 'Gann Pro', kind: 'strategy', initial: 10000 });
    addShort(book);
    book.marks = { BTCUSDT: 46674.5 };
    const out = await refreshStaleHubMarks(state, { now, dbPath: raw.dbPath });
    assert.equal(out.refreshed.length, 0);
    assert.equal(out.staleUnresolved.length, 1);
    assert.equal(book.marks.BTCUSDT, 46674.5);
  } finally { raw.cleanup(); }
});

test('guard with refreshed prices stops a breached short and keeps a missing-SL position open', async () => {
  const now = 1_800_000_000_000;
  const raw = tempRawBars([{ symbol: 'BTCUSDT', ts: now - 5 * MIN, close: 51000 }]);
  try {
    const state = {};
    ensureHub(state);
    const book = createBook(state, { id: 'gann_pro_bot', name: 'Gann Pro', kind: 'strategy', initial: 10000 });
    addShort(book);
    book.pf.positions.SOLUSDT = { symbol: 'SOLUSDT', quantity: 1, averageEntryPrice: 100, feePaid: 0.1, dir: -1, openedAt: Date.now(), deskId: 'd2' };
    book.marks = { BTCUSDT: 46674.5 };
    book.marksAt = { BTCUSDT: now - 43 * 60 * MIN };
    const fresh = await refreshStaleHubMarks(state, { now, dbPath: raw.dbPath });
    assert.equal(fresh.prices.BTCUSDT, 51000);
    const report = enforceBookProtection(state, { prices: fresh.prices, closeMissing: false, closeHits: true });
    assert.equal(report.stopped.length, 1);
    assert.equal(report.stopped[0].symbol, 'BTCUSDT');
    assert.equal(report.missing.length, 1);
    assert.equal(report.closedMissing.length, 0);
    assert.equal(book.pf.positions.BTCUSDT, undefined);
    assert.equal(book.pf.positions.SOLUSDT.quantity, 1);
  } finally { raw.cleanup(); }
});

test('hubMark records marksAt for the marks it writes', () => {
  const state = {};
  ensureHub(state);
  const book = createBook(state, { id: 'gann_pro_bot', name: 'Gann Pro', kind: 'strategy', initial: 10000 });
  addShort(book);
  const ts = 1_800_000_000_000;
  hubMark(state, 'BTCUSDT', 50000, ts);
  assert.equal(book.marks.BTCUSDT, 50000);
  assert.equal(book.marksAt.BTCUSDT, ts);
});

test('firm-cron refreshes stale marks before the guard and passes prices with safe flags', () => {
  const src = fs.readFileSync(new URL('../netlify/functions/firm-cron.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const iRefresh = src.indexOf('refreshStaleHubMarks(store.state)');
  const iGuard = src.indexOf('enforceBookProtection(store.state');
  assert.ok(iRefresh > 0, 'refreshStaleHubMarks(store.state) must be called');
  assert.ok(iGuard > iRefresh, 'refresh must run before the guard');
  const call = (src.slice(iGuard).match(/enforceBookProtection\s*\([^)]*\)/) || [''])[0];
  assert.match(call, /prices\s*:/);
  assert.match(call, /closeMissing\s*:\s*false/);
  assert.match(call, /closeHits\s*:\s*true/);
  assert.ok(!/closeMissing\s*:\s*true/.test(src));
});
