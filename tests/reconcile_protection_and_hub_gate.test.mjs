import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PaperPortfolio } from '../src/paper_portfolio.js';
import { reconcileBookDeterministically, deriveReconstructionProtection } from '../src/reconcile_engine.js';
import { resolveHubOpen, setDeskOpenTradeOnHubSuccess } from '../src/firm.js';

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

function activePf() {
  const pf = new PaperPortfolio({ initialBalance: 10000 });
  pf.activate({ reason: 'test' });
  return pf;
}

// --- HOLE 1: reconcile bypass of the SL/TP gate ---

test('reconstructed (alreadyDeducted) position gets SL/TP derived from track stopDist/rr', async () => {
  const pf = activePf();
  pf.cash = 9000; // cash already deducted for this fill
  const book = { pf, track: { 'BTCUSDT@d1': { symbol: 'BTCUSDT', dir: 1, entry: 100, qty: 10, at: NOW - 1000, stopDist: 5, rr: 2, deskId: 'd1' } }, marks: {}, stats: {} };
  const state = {};
  const rep = await reconcileBookDeterministically({
    pf, book, desks: [{ id: 'd1', status: 'live', symbol: 'BTCUSDT', tf: '1d', openTrade: null }],
    orderLedger: [{ id: 'ord1', deskId: 'd1', symbol: 'BTCUSDT', side: 'buy', dir: 1, filledQty: 10, price: 100, status: 'filled', ts: NOW - 1000, cashBooked: true }],
    resolvePrice: async () => ({ price: 100, at: NOW }), now: NOW, bookId: 'test', scope: 'hub', state,
  });
  assert.equal(rep.reconstructedPositions, 1);
  assert.equal(rep.blockedReconstructions, 0);
  const pos = pf.positions['BTCUSDT@d1'];
  assert.ok(pos, 'position reconstructed');
  assert.equal(pos.stopLoss, 95);
  assert.equal(pos.takeProfit, 110);
  const tr = book.track['BTCUSDT@d1'];
  assert.equal(tr.stopDist, 5, 'track stopDist must be the recorded distance, never 0');
  assert.equal(tr.stopLoss, 95);
  assert.equal(tr.takeProfit, 110);
});

test('reconstructed position gets SL/TP from explicit order levels', async () => {
  const pf = activePf();
  const state = {};
  const rep = await reconcileBookDeterministically({
    pf, desks: [{ id: 'd2', status: 'live', symbol: 'ETHUSDT', tf: '1d', openTrade: null }],
    orderLedger: [{ id: 'ord2', deskId: 'd2', symbol: 'ETHUSDT', side: 'buy', dir: -1, filledQty: 2, price: 1000, status: 'filled', ts: NOW - 1000, cashBooked: true, stopLoss: 1050, takeProfit: 900 }],
    resolvePrice: async () => ({ price: 1000, at: NOW }), now: NOW, bookId: 'test', scope: 'hub', state,
  });
  assert.equal(rep.reconstructedPositions, 1);
  const pos = Object.values(pf.positions)[0];
  assert.equal(pos.stopLoss, 1050);
  assert.equal(pos.takeProfit, 900);
});

test('reconstruction with no derivable protection fails loudly and creates no position', async () => {
  const pf = activePf();
  const cash0 = pf.cash;
  const state = {};
  const rep = await reconcileBookDeterministically({
    pf, desks: [],
    orderLedger: [{ id: 'ord3', deskId: 'd3', symbol: 'SOLUSDT', side: 'buy', dir: 1, filledQty: 5, price: 100, status: 'filled', ts: NOW - 1000, cashBooked: true }],
    resolvePrice: async () => ({ price: 100, at: NOW }), now: NOW, bookId: 'test', scope: 'hub', state,
  });
  assert.equal(rep.reconstructedPositions, 0);
  assert.equal(rep.blockedReconstructions, 1);
  assert.equal(Object.keys(pf.positions).length, 0, 'no unprotected position may be created');
  assert.equal(pf.cash, cash0, 'cash untouched on blocked reconstruction');
  // Loud failure must be visible in state: reconcileLog anomaly + protection event.
  assert.ok((state.reconcileLog || []).some((r) => r.anomalyType === 'RECONSTRUCTION_BLOCKED_MISSING_PROTECTION'));
  assert.ok((state.protectionEvents || []).some((e) => e.type === 'reconstruction_blocked_missing_protection'));
});

test('deriveReconstructionProtection never invents stopDist 0', () => {
  assert.equal(deriveReconstructionProtection({ dir: 1, fillPx: 100, ord: {}, priorTrack: null, desk: null }), null);
  const p = deriveReconstructionProtection({ dir: 1, fillPx: 100, ord: {}, priorTrack: { stopDist: 4, rr: 2 }, desk: null });
  assert.equal(p.stopDist, 4);
  assert.equal(p.stopLoss, 96);
  assert.equal(p.takeProfit, 108);
});

// --- HOLE 2: orphan openTrade plumbing ---

test('failed hub open (cost-to-risk) leaves openTrade unset', () => {
  const desk = { id: 'd1', openTrade: null };
  const hubRes = { deskRes: { ok: false, reason: 'cost-to-risk' }, mainRes: { ok: false, reason: 'cost-to-risk' } };
  const r = setDeskOpenTradeOnHubSuccess(desk, hubRes, { dir: 1, entry: 100, stop: 95, target: 110, at: NOW, quantity: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'cost-to-risk');
  assert.equal(desk.openTrade, null);
});

test('failed hub open clears a stale openTrade and resolveHubOpen reports the reason', () => {
  const desk = { id: 'd1', openTrade: { dir: 1, entry: 1 } };
  const r = setDeskOpenTradeOnHubSuccess(desk, null, { dir: 1 });
  assert.equal(r.ok, false);
  assert.equal(desk.openTrade, null);
  assert.equal(resolveHubOpen({ mainRes: { ok: false, reason: 'missing-protection' }, deskRes: null }).reason, 'missing-protection');
});

test('successful hub open sets openTrade', () => {
  const desk = { id: 'd1', openTrade: null };
  const trade = { dir: 1, entry: 100, stop: 95, target: 110, at: NOW, quantity: 3 };
  const r = setDeskOpenTradeOnHubSuccess(desk, { deskRes: { ok: false, reason: 'ineligible' }, mainRes: { ok: true, qty: 3, fill: 100 } }, trade);
  assert.equal(r.ok, true);
  assert.deepEqual(desk.openTrade, trade);
});

test('firm.js tickLive sets openTrade only through the hub-success gate', () => {
  const src = fs.readFileSync(new URL('../src/firm.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.includes('setDeskOpenTradeOnHubSuccess(desk, hubRes'), 'tickLive must gate openTrade on hub success');
  // The hub result in the non-main branch must be captured, not discarded.
  assert.ok(/hubRes = hubOnDeskOpen\(store\.state, desk/.test(src), 'non-main branch must capture hubOnDeskOpen result');
  assert.ok(src.includes('lastHubBlock'), 'block reason must be logged on the desk');
});
