// Venue executor: executes the gate-passed strategies' bridge signals on the
// non-MT5 demo venues approved by Aviv on 2026-12-28 (see
// reports/platform-decision-demo-execution-2026-12-28.md):
//
//   HM1_Rsi2AltSwing_BNB_1d -> Binance Spot Testnet (BNBUSDT, fake funds,
//                              real market data). MT5 has no BNB at all.
//   BOX_A_QQQ_1h            -> Alpaca paper trading (QQQ, fake funds, real
//                              US market data). QQQ is server-disabled on
//                              MetaQuotes-Demo.
//
// It consumes the SAME signal contract as the MT5 bridge
// (mt-bridge/outbox/strategy-signals.json, written by signal_mirror.mjs from
// the frozen forward ledgers — strategy rules are never re-implemented here)
// and emits fills in the SAME deal shape as the EA's AltaFills.txt into
// mt-bridge/state/venue-fills.jsonl, which collect_fills.mjs books into the
// ledgers' demoExecution sections. Proof counters advance only from those
// booked fills.
//
// Contract enforcement (identical to generate_signals.mjs / the EA):
//   - demoOnly venues only (testnet / paper base URLs are hard-coded).
//   - Every OPEN requires a numeric stopLoss; the stop is attached at entry
//     (Binance STOP_LOSS_LIMIT / Alpaca oto stop_loss leg).
//   - exitMode=METHOD_EXIT carries takeProfit=null (TP_ABSENT_BY_METHOD);
//     the position is closed by an explicit CLOSE_ALL signal.
//   - Expired signals are journaled and never executed, never retried.
//
// Credentials: read ONLY from ~/.secrets (mode 600 files, KEY=VALUE lines):
//   alta-binance-testnet.env : BINANCE_TESTNET_API_KEY / BINANCE_TESTNET_API_SECRET
//   alta-alpaca-paper.env    : ALPACA_PAPER_API_KEY_ID / ALPACA_PAPER_API_SECRET_KEY
// Values are never printed, logged, journaled or committed. A strategy whose
// venue is still "pending" in venue-config.json, or whose secret file is
// missing, is skipped cleanly — run mt-bridge/venue_activate.mjs once the
// accounts exist.
//
// Plumbing mode (NOT strategy execution; fills carry magic 770999 and book to
// mt-bridge/pipeline-proof-ledger.json, never to a strategy ledger):
//   node mt-bridge/venue_executor.mjs --plumbing binance-testnet
//   node mt-bridge/venue_executor.mjs --plumbing alpaca-paper
// Run: /opt/node26/bin/node mt-bridge/venue_executor.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'mt-bridge');
const OUTBOX = path.join(BRIDGE, 'outbox');
const STATE_DIR = path.join(BRIDGE, 'state');
const JOURNAL_DIR = path.join(BRIDGE, 'journal');
const SECRETS_DIR = path.join(os.homedir(), '.secrets');
for (const d of [STATE_DIR, JOURNAL_DIR]) fs.mkdirSync(d, { recursive: true });

const now = new Date();
const nowIso = now.toISOString();
const journalPath = path.join(JOURNAL_DIR, `venue-${nowIso.slice(0, 10).replaceAll('-', '')}.jsonl`);
const journal = (entry) => fs.appendFileSync(journalPath, JSON.stringify({ ts: nowIso, ...entry }) + '\n');

function readJson(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } }
function writeJsonAtomic(p, v) { const t = `${p}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); fs.renameSync(t, p); }
function loadSecretEnv(file) {
  const p = path.join(SECRETS_DIR, file);
  if (!fs.existsSync(p)) return null;
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
const fillsPath = path.join(STATE_DIR, 'venue-fills.jsonl');
function emitDeal(deal) { fs.appendFileSync(fillsPath, JSON.stringify(deal) + '\n'); }

const cfg = JSON.parse(fs.readFileSync(path.join(BRIDGE, 'venue-config.json'), 'utf8'));
const stratSignals = readJson(path.join(OUTBOX, 'strategy-signals.json'), []);

// ---------------------------------------------------------------- Binance ---
const BN_BASE = 'https://testnet.binance.vision';
function bnCreds() {
  const e = loadSecretEnv('alta-binance-testnet.env');
  if (!e || !e.BINANCE_TESTNET_API_KEY || !e.BINANCE_TESTNET_API_SECRET) return null;
  return { key: e.BINANCE_TESTNET_API_KEY, secret: e.BINANCE_TESTNET_API_SECRET };
}
async function bnPublic(pathName, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${BN_BASE}${pathName}${qs ? `?${qs}` : ''}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`binance public ${pathName} -> ${res.status} ${body.msg || ''}`.trim());
  return body;
}
async function bnSigned(method, pathName, params = {}, creds) {
  const qs = new URLSearchParams({ ...params, timestamp: Date.now(), recvWindow: 10000 }).toString();
  const sig = crypto.createHmac('sha256', creds.secret).update(qs).digest('hex');
  const res = await fetch(`${BN_BASE}${pathName}?${qs}&signature=${sig}`, {
    method, headers: { 'X-MBX-APIKEY': creds.key },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`binance ${method} ${pathName} -> ${res.status} ${body.msg || ''}`.trim());
  return body;
}
async function bnOrderFills(symbol, orderId, creds) {
  const trades = await bnSigned('GET', '/api/v3/myTrades', { symbol, orderId }, creds);
  const qty = trades.reduce((s, t) => s + Number(t.qty), 0);
  const quote = trades.reduce((s, t) => s + Number(t.quoteQty), 0);
  const price = qty > 0 ? quote / qty : 0;
  let feesQuote = 0;
  for (const t of trades) {
    const c = Number(t.commission || 0);
    if (!c) continue;
    if (t.commissionAsset === 'USDT') feesQuote += c;
    else if (t.commissionAsset === 'BNB') feesQuote += c * price;
    // other assets: ignore (testnet faucets pay in BNB/USDT in practice)
  }
  return { qty, price, feesQuote };
}
function bnFloorStep(qty, step) {
  if (!step || step <= 0) return qty;
  const steps = Math.floor(qty / step + 1e-9);
  return Number((steps * step).toFixed(8));
}

// ----------------------------------------------------------------- Alpaca ---
const ALP_BASE = 'https://paper-api.alpaca.markets';
const ALP_DATA = 'https://data.alpaca.markets';
function alpCreds() {
  const e = loadSecretEnv('alta-alpaca-paper.env');
  if (!e || !e.ALPACA_PAPER_API_KEY_ID || !e.ALPACA_PAPER_API_SECRET_KEY) return null;
  return { key: e.ALPACA_PAPER_API_KEY_ID, secret: e.ALPACA_PAPER_API_SECRET_KEY };
}
async function alp(method, pathName, body, creds, base = ALP_BASE) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      'APCA-API-KEY-ID': creds.key, 'APCA-API-SECRET-KEY': creds.secret,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`alpaca ${method} ${pathName} -> ${res.status} ${data.message || ''}`.trim());
  return data;
}

// ------------------------------------------------------- shared execution ---
function stateFor(strategyId) {
  const p = path.join(STATE_DIR, `executor-${strategyId}.json`);
  return { path: p, state: readJson(p, { processedSignals: [], position: null, pendingEntry: null, plumbing: null }) };
}
function freshSignalsFor(strategyId) {
  return stratSignals
    .filter((s) => s.strategyId === strategyId)
    .sort((a, b) => String(a.signalId).localeCompare(String(b.signalId)));
}

// --- Binance execution for one strategy ---
async function runBinance(strategyId, scfg, plumbingOnly) {
  const creds = bnCreds();
  if (!creds) { journal({ kind: 'SKIP', strategyId, venue: 'binance-testnet', reason: 'secret file ~/.secrets/alta-binance-testnet.env missing or incomplete' }); return { skipped: 'no-credentials' }; }
  const symbol = scfg.venueSymbol; // BNBUSDT
  const { path: statePath, state } = stateFor(strategyId);
  const result = { actions: [] };

  // finalize plumbing left pending by an earlier run (testnet fills instantly,
  // so this is only a safety net)
  if (state.plumbing && state.plumbing.venue === 'binance-testnet' && !state.plumbing.done) {
    await bnFinishPlumbing(state, creds, symbol);
    writeJsonAtomic(statePath, state);
  }
  if (plumbingOnly) {
    const r = await bnStartPlumbing(state, creds, symbol, scfg);
    writeJsonAtomic(statePath, state);
    return r;
  }

  // sync: protective stop filled?
  if (state.position && state.position.stopOrderId) {
    const so = await bnSigned('GET', '/api/v3/order', { symbol, orderId: state.position.stopOrderId }, creds);
    if (so.status === 'FILLED') {
      const f = await bnOrderFills(symbol, so.orderId, creds);
      emitDeal({ position: state.position.positionKey, entry: 1, magic: scfg.magic, symbol, type: 1, volume: f.qty || state.position.qty, price: f.price, profit: +(((f.price || state.position.entryPrice) - state.position.entryPrice) * (f.qty || state.position.qty)).toFixed(2), commission: -Math.abs(f.feesQuote || 0), swap: 0, tsServer: nowIso, source: 'binance-testnet (stop-loss fill)' });
      journal({ kind: 'STOP_FILLED', strategyId, position: state.position.positionKey, price: f.price });
      result.actions.push('stop-filled');
      state.position = null;
    }
  }

  for (const sig of freshSignalsFor(strategyId)) {
    if (state.processedSignals.includes(sig.signalId)) continue;
    if (new Date(sig.expiresAt).getTime() <= Date.now()) {
      journal({ kind: 'EXPIRED', strategyId, signalId: sig.signalId });
      state.processedSignals.push(sig.signalId);
      continue;
    }
    if (sig.action === 'OPEN_LONG') {
      if (state.position) { journal({ kind: 'SKIP', strategyId, signalId: sig.signalId, reason: 'position already open on venue' }); state.processedSignals.push(sig.signalId); continue; }
      if (typeof sig.stopLoss !== 'number') { journal({ kind: 'ERROR', strategyId, signalId: sig.signalId, reason: 'OPEN without numeric SL refused (protection guard)' }); state.processedSignals.push(sig.signalId); continue; }
      const info = await bnPublic('/api/v3/exchangeInfo', { symbol });
      const filters = Object.fromEntries((info.symbols?.[0]?.filters || []).map((f) => [f.filterType, f]));
      const lot = filters.LOT_SIZE || {};
      const notional = filters.NOTIONAL || filters.MIN_NOTIONAL || {};
      const price = Number((await bnPublic('/api/v3/ticker/price', { symbol })).price);
      const acct = await bnSigned('GET', '/api/v3/account', {}, creds);
      const bal = Object.fromEntries((acct.balances || []).map((b) => [b.asset, Number(b.free) + Number(b.locked)]));
      const equity = (bal.USDT || 0) + (bal.BNB || 0) * price;
      const riskCash = equity * (Number(sig.riskPct) || 1) / 100;
      const stopDist = price - sig.stopLoss;
      if (!(stopDist > 0)) { journal({ kind: 'ERROR', strategyId, signalId: sig.signalId, reason: `stop ${sig.stopLoss} not below market ${price}` }); state.processedSignals.push(sig.signalId); continue; }
      let qty = bnFloorStep(riskCash / stopDist, Number(lot.stepSize || 0));
      const maxAffordable = bnFloorStep(((bal.USDT || 0) * 0.95) / price, Number(lot.stepSize || 0));
      if (qty > maxAffordable) qty = maxAffordable;
      if (qty < Number(lot.minQty || 0) || qty * price < Number(notional.minNotional || 0)) {
        journal({ kind: 'ERROR', strategyId, signalId: sig.signalId, reason: `sized qty ${qty} below venue minimums (minQty ${lot.minQty}, minNotional ${notional.minNotional})` });
        state.processedSignals.push(sig.signalId);
        continue;
      }
      const entryClientId = `alta-${sig.signalId}`.slice(0, 36);
      // adopt-or-place: a previous run may have filled the entry and then
      // failed before saving state — never place a duplicate
      let order = await bnSigned('GET', '/api/v3/order', { symbol, origClientOrderId: entryClientId }, creds).catch(() => null);
      if (!order || !(Number(order.executedQty) > 0)) {
        order = await bnSigned('POST', '/api/v3/order', { symbol, side: 'BUY', type: 'MARKET', quantity: qty, newClientOrderId: entryClientId }, creds);
      }
      const f = await bnOrderFills(symbol, order.orderId, creds);
      const entryPx = f.price || price;
      const positionKey = `BN-${order.orderId}`;
      emitDeal({ position: positionKey, entry: 0, magic: scfg.magic, symbol, type: 0, volume: f.qty || qty, price: entryPx, profit: 0, commission: -Math.abs(f.feesQuote || 0), swap: 0, tsServer: nowIso, source: 'binance-testnet' });
      // protective stop: STOP_LOSS_LIMIT slightly through the stop (adopt-or-place)
      const stopClientId = `altaSL-${sig.signalId}`.slice(0, 36);
      let stopOrder = await bnSigned('GET', '/api/v3/order', { symbol, origClientOrderId: stopClientId }, creds).catch(() => null);
      if (!stopOrder) {
        stopOrder = await bnSigned('POST', '/api/v3/order', {
          symbol, side: 'SELL', type: 'STOP_LOSS_LIMIT', timeInForce: 'GTC',
          quantity: f.qty || qty, stopPrice: sig.stopLoss, price: +(sig.stopLoss * 0.999).toFixed(2),
          newClientOrderId: stopClientId,
        }, creds);
      }
      state.position = { positionKey, signalId: sig.signalId, qty: f.qty || qty, entryPrice: entryPx, stopLoss: sig.stopLoss, entryOrderId: order.orderId, stopOrderId: stopOrder.orderId, openedAt: nowIso };
      journal({ kind: 'OPEN', strategyId, signalId: sig.signalId, position: positionKey, qty: state.position.qty, entryPrice: entryPx, stopLoss: sig.stopLoss });
      result.actions.push('opened');
      state.processedSignals.push(sig.signalId);
    } else if (sig.action === 'CLOSE_ALL') {
      if (!state.position) { journal({ kind: 'SKIP', strategyId, signalId: sig.signalId, reason: 'CLOSE_ALL with no open venue position' }); state.processedSignals.push(sig.signalId); continue; }
      const pos = state.position;
      await bnSigned('DELETE', '/api/v3/openOrders', { symbol }, creds).catch(() => {});
      const order = await bnSigned('POST', '/api/v3/order', { symbol, side: 'SELL', type: 'MARKET', quantity: pos.qty, newClientOrderId: `altaCL-${sig.signalId}`.slice(0, 36) }, creds);
      const f = await bnOrderFills(symbol, order.orderId, creds);
      emitDeal({ position: pos.positionKey, entry: 1, magic: scfg.magic, symbol, type: 1, volume: f.qty || pos.qty, price: f.price, profit: +(((f.price || pos.entryPrice) - pos.entryPrice) * (f.qty || pos.qty)).toFixed(2), commission: -Math.abs(f.feesQuote || 0), swap: 0, tsServer: nowIso, source: 'binance-testnet (method-exit CLOSE_ALL)' });
      journal({ kind: 'CLOSE', strategyId, signalId: sig.signalId, position: pos.positionKey, price: f.price });
      result.actions.push('closed');
      state.position = null;
      state.processedSignals.push(sig.signalId);
    }
  }
  writeJsonAtomic(statePath, state);
  return result;
}

async function bnStartPlumbing(state, creds, symbol, scfg) {
  const info = await bnPublic('/api/v3/exchangeInfo', { symbol });
  const filters = Object.fromEntries((info.symbols?.[0]?.filters || []).map((f) => [f.filterType, f]));
  const lot = filters.LOT_SIZE || {};
  const notional = filters.NOTIONAL || filters.MIN_NOTIONAL || {};
  const price = Number((await bnPublic('/api/v3/ticker/price', { symbol })).price);
  let qty = bnFloorStep(Math.max(Number(notional.minNotional || 10) * 1.3, 11) / price, Number(lot.stepSize || 0));
  if (qty < Number(lot.minQty || 0)) qty = Number(lot.minQty);
  const stamp = Date.now();
  const buy = await bnSigned('POST', '/api/v3/order', { symbol, side: 'BUY', type: 'MARKET', quantity: qty, newClientOrderId: `altaPLB-${stamp}`.slice(0, 36) }, creds);
  const bf = await bnOrderFills(symbol, buy.orderId, creds);
  const positionKey = `BN-PLUMB-${stamp}`;
  emitDeal({ position: positionKey, entry: 0, magic: 770999, symbol, type: 0, volume: bf.qty || qty, price: bf.price || price, profit: 0, commission: -Math.abs(bf.feesQuote || 0), swap: 0, tsServer: nowIso, source: 'binance-testnet (PLUMBING round-trip)' });
  // prove the protective-stop path, then cancel it before the market close
  const stopPx = +((bf.price || price) * 0.98).toFixed(2);
  const stop = await bnSigned('POST', '/api/v3/order', { symbol, side: 'SELL', type: 'STOP_LOSS_LIMIT', timeInForce: 'GTC', quantity: bf.qty || qty, stopPrice: stopPx, price: +(stopPx * 0.999).toFixed(2), newClientOrderId: `altaPLS-${stamp}`.slice(0, 36) }, creds);
  await bnSigned('DELETE', '/api/v3/order', { symbol, orderId: stop.orderId }, creds);
  const sell = await bnSigned('POST', '/api/v3/order', { symbol, side: 'SELL', type: 'MARKET', quantity: bf.qty || qty, newClientOrderId: `altaPLC-${stamp}`.slice(0, 36) }, creds);
  const sf = await bnOrderFills(symbol, sell.orderId, creds);
  emitDeal({ position: positionKey, entry: 1, magic: 770999, symbol, type: 1, volume: sf.qty || bf.qty || qty, price: sf.price, profit: +(((sf.price || 0) - (bf.price || price)) * (sf.qty || qty)).toFixed(2), commission: -Math.abs(sf.feesQuote || 0), swap: 0, tsServer: nowIso, source: 'binance-testnet (PLUMBING round-trip)' });
  state.plumbing = { venue: 'binance-testnet', done: true, positionKey, at: nowIso };
  journal({ kind: 'PLUMBING', venue: 'binance-testnet', position: positionKey, qty: bf.qty || qty, entryPrice: bf.price, exitPrice: sf.price, stopOrderProven: stop.orderId });
  return { plumbing: 'completed', positionKey, entryPrice: bf.price, exitPrice: sf.price };
}
async function bnFinishPlumbing() { /* testnet fills are instant; nothing to finalize */ }

// --- Alpaca execution for one strategy ---
async function runAlpaca(strategyId, scfg, plumbingOnly) {
  const creds = alpCreds();
  if (!creds) { journal({ kind: 'SKIP', strategyId, venue: 'alpaca-paper', reason: 'secret file ~/.secrets/alta-alpaca-paper.env missing or incomplete' }); return { skipped: 'no-credentials' }; }
  const symbol = scfg.venueSymbol; // QQQ
  const { path: statePath, state } = stateFor(strategyId);
  const result = { actions: [] };

  if (state.plumbing && state.plumbing.venue === 'alpaca-paper' && !state.plumbing.done) {
    const done = await alpFinishPlumbing(state, creds, symbol);
    writeJsonAtomic(statePath, state);
    if (plumbingOnly) return done;
  }
  if (plumbingOnly) {
    const r = await alpStartPlumbing(state, creds, symbol);
    writeJsonAtomic(statePath, state);
    return r;
  }

  // sync pending entry
  if (state.pendingEntry) {
    const o = await alp('GET', `/v2/orders/${state.pendingEntry.orderId}`, null, creds);
    if (o.status === 'filled') {
      state.position = { positionKey: `ALP-${o.id}`, signalId: state.pendingEntry.signalId, qty: Number(o.filled_qty), entryPrice: Number(o.filled_avg_price), stopLoss: state.pendingEntry.stopLoss, entryOrderId: o.id, openedAt: nowIso };
      emitDeal({ position: state.position.positionKey, entry: 0, magic: scfg.magic, symbol, type: 0, volume: state.position.qty, price: state.position.entryPrice, profit: 0, commission: 0, swap: 0, tsServer: nowIso, source: 'alpaca-paper' });
      journal({ kind: 'OPEN', strategyId, position: state.position.positionKey, qty: state.position.qty, entryPrice: state.position.entryPrice, stopLoss: state.position.stopLoss });
      result.actions.push('opened');
      state.pendingEntry = null;
    } else if (['canceled', 'expired', 'rejected', 'suspended'].includes(o.status)) {
      journal({ kind: 'ERROR', strategyId, signalId: state.pendingEntry.signalId, reason: `entry order ended ${o.status} without a fill` });
      state.pendingEntry = null;
    }
  }
  // sync: protective stop leg filled?
  if (state.position) {
    const parent = await alp('GET', `/v2/orders/${state.position.entryOrderId}`, null, creds).catch(() => null);
    const leg = (parent?.legs || []).find((l) => l.order_type === 'stop' || l.type === 'stop');
    if (leg && leg.status === 'filled') {
      const exitPx = Number(leg.filled_avg_price);
      emitDeal({ position: state.position.positionKey, entry: 1, magic: scfg.magic, symbol, type: 1, volume: state.position.qty, price: exitPx, profit: +((exitPx - state.position.entryPrice) * state.position.qty).toFixed(2), commission: 0, swap: 0, tsServer: nowIso, source: 'alpaca-paper (stop-loss fill)' });
      journal({ kind: 'STOP_FILLED', strategyId, position: state.position.positionKey, price: exitPx });
      result.actions.push('stop-filled');
      state.position = null;
    }
  }

  for (const sig of freshSignalsFor(strategyId)) {
    if (state.processedSignals.includes(sig.signalId)) continue;
    if (state.pendingEntry && state.pendingEntry.signalId === sig.signalId) continue; // awaiting fill
    if (new Date(sig.expiresAt).getTime() <= Date.now()) {
      journal({ kind: 'EXPIRED', strategyId, signalId: sig.signalId });
      state.processedSignals.push(sig.signalId);
      continue;
    }
    if (sig.action !== 'OPEN_LONG' && sig.action !== 'CLOSE_ALL') {
      // e.g. OPEN_SHORT from a both-sides spec (R3_MR_SPY_1d): the Alpaca
      // executor executes long entries and CLOSE_ALL only. Journal the skip
      // and consume the signal so it is never silently retried forever; the
      // position keeps proving on Alta's paper engine.
      journal({ kind: 'SKIP', strategyId, signalId: sig.signalId, reason: `action ${sig.action} is not supported by the alpaca-paper executor (long entries + CLOSE_ALL only)` });
      state.processedSignals.push(sig.signalId);
      continue;
    }
    if (sig.action === 'OPEN_LONG') {
      if (state.position || state.pendingEntry) { journal({ kind: 'SKIP', strategyId, signalId: sig.signalId, reason: 'position already open/pending on venue' }); state.processedSignals.push(sig.signalId); continue; }
      if (typeof sig.stopLoss !== 'number') { journal({ kind: 'ERROR', strategyId, signalId: sig.signalId, reason: 'OPEN without numeric SL refused (protection guard)' }); state.processedSignals.push(sig.signalId); continue; }
      const acct = await alp('GET', '/v2/account', null, creds);
      const equity = Number(acct.equity || acct.portfolio_value || 0);
      let refPx = sig.entryPrice;
      if (!refPx) {
        const q = await alp('GET', `/v2/stocks/${symbol}/quotes/latest?feed=iex`, null, creds, ALP_DATA).catch(() => null);
        refPx = Number(q?.quote?.ap || q?.quote?.bp || 0);
      }
      if (!(refPx > 0)) { journal({ kind: 'ERROR', strategyId, signalId: sig.signalId, reason: 'no reference price available for sizing' }); continue; }
      const stopDist = refPx - sig.stopLoss;
      if (!(stopDist > 0)) { journal({ kind: 'ERROR', strategyId, signalId: sig.signalId, reason: `stop ${sig.stopLoss} not below reference ${refPx}` }); state.processedSignals.push(sig.signalId); continue; }
      const riskCash = equity * (Number(sig.riskPct) || 1) / 100;
      let qty = Math.floor(riskCash / stopDist);
      if (qty < 1) { qty = 1; journal({ kind: 'NOTE', strategyId, signalId: sig.signalId, reason: 'sized qty < 1 share; using 1 share (risk below the 1% budget at this stop distance)' }); }
      const clientId = `alta-${sig.signalId}`.slice(0, 48);
      // adopt-or-place (a prior run may have placed the entry already)
      let order = await alp('GET', `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`, null, creds).catch(() => null);
      if (!order || !order.id) {
        order = await alp('POST', '/v2/orders', {
          symbol, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day',
          order_class: 'oto', stop_loss: { stop_price: String(sig.stopLoss) },
          client_order_id: clientId,
        }, creds);
      }
      state.pendingEntry = { signalId: sig.signalId, orderId: order.id, qty, stopLoss: sig.stopLoss, placedAt: nowIso };
      journal({ kind: 'ENTRY_PLACED', strategyId, signalId: sig.signalId, orderId: order.id, qty, stopLoss: sig.stopLoss, note: 'oto order with attached stop_loss leg; fill may wait for the US session' });
      result.actions.push('entry-placed');
      // processed is marked when the entry resolves (fill -> position, or terminal no-fill)
      state.processedSignals.push(sig.signalId);
    } else if (sig.action === 'CLOSE_ALL') {
      if (!state.position) { journal({ kind: 'SKIP', strategyId, signalId: sig.signalId, reason: 'CLOSE_ALL with no open venue position' }); state.processedSignals.push(sig.signalId); continue; }
      const pos = state.position;
      const open = await alp('GET', `/v2/orders?status=open&symbols=${symbol}&limit=50`, null, creds).catch(() => []);
      for (const o of open) await alp('DELETE', `/v2/orders/${o.id}`, null, creds).catch(() => {});
      const closeOrder = await alp('DELETE', `/v2/positions/${symbol}`, null, creds);
      // poll briefly for the close fill; if the session is closed the order
      // stays open and the next runs finalize via position disappearance
      let exitPx = null;
      for (let i = 0; i < 6 && !exitPx; i++) {
        const o = await alp('GET', `/v2/orders/${closeOrder.id}`, null, creds).catch(() => null);
        if (o && o.status === 'filled') exitPx = Number(o.filled_avg_price);
        else if (i < 5) await new Promise((r) => setTimeout(r, 2000));
      }
      if (exitPx) {
        emitDeal({ position: pos.positionKey, entry: 1, magic: scfg.magic, symbol, type: 1, volume: pos.qty, price: exitPx, profit: +((exitPx - pos.entryPrice) * pos.qty).toFixed(2), commission: 0, swap: 0, tsServer: nowIso, source: 'alpaca-paper (method-exit CLOSE_ALL)' });
        journal({ kind: 'CLOSE', strategyId, signalId: sig.signalId, position: pos.positionKey, price: exitPx });
        result.actions.push('closed');
        state.position = null;
      } else {
        state.closingPosition = { ...pos, closeOrderId: closeOrder.id, closeSignalId: sig.signalId };
        state.position = null;
        journal({ kind: 'CLOSE_PLACED', strategyId, signalId: sig.signalId, position: pos.positionKey, note: 'close order resting (session closed?); will finalize when filled' });
        result.actions.push('close-placed');
      }
      state.processedSignals.push(sig.signalId);
    }
  }
  // finalize a resting close
  if (state.closingPosition) {
    const o = await alp('GET', `/v2/orders/${state.closingPosition.closeOrderId}`, null, creds).catch(() => null);
    if (o && o.status === 'filled') {
      const pos = state.closingPosition;
      const exitPx = Number(o.filled_avg_price);
      emitDeal({ position: pos.positionKey, entry: 1, magic: scfg.magic, symbol, type: 1, volume: pos.qty, price: exitPx, profit: +((exitPx - pos.entryPrice) * pos.qty).toFixed(2), commission: 0, swap: 0, tsServer: nowIso, source: 'alpaca-paper (method-exit CLOSE_ALL)' });
      journal({ kind: 'CLOSE', strategyId, position: pos.positionKey, price: exitPx });
      state.closingPosition = null;
    }
  }
  writeJsonAtomic(statePath, state);
  return result;
}

async function alpStartPlumbing(state, creds, symbol) {
  const q = await alp('GET', `/v2/stocks/${symbol}/quotes/latest?feed=iex`, null, creds, ALP_DATA).catch(() => null);
  const refPx = Number(q?.quote?.ap || q?.quote?.bp || 0);
  if (!(refPx > 0)) return { plumbing: 'aborted', reason: 'no reference quote for the plumbing stop price' };
  const stopPx = +(refPx * 0.98).toFixed(2);
  const order = await alp('POST', '/v2/orders', {
    symbol, qty: '1', side: 'buy', type: 'market', time_in_force: 'day',
    order_class: 'oto', stop_loss: { stop_price: String(stopPx) },
    client_order_id: `altaPLB-${Date.now()}`,
  }, creds);
  state.plumbing = { venue: 'alpaca-paper', done: false, orderId: order.id, stopPx, placedAt: nowIso };
  journal({ kind: 'PLUMBING_PLACED', venue: 'alpaca-paper', orderId: order.id, stopPx, note: 'entry may rest until the US session opens; executor sync finalizes it' });
  return { plumbing: 'placed', orderId: order.id, note: 'finalizes via executor sync once filled (US session)' };
}
async function alpFinishPlumbing(state, creds, symbol) {
  const o = await alp('GET', `/v2/orders/${state.plumbing.orderId}`, null, creds).catch(() => null);
  if (!o) return { plumbing: 'unknown' };
  if (o.status !== 'filled') return { plumbing: 'pending', status: o.status };
  const entryPx = Number(o.filled_avg_price);
  const positionKey = `ALP-PLUMB-${o.id}`;
  emitDeal({ position: positionKey, entry: 0, magic: 770999, symbol, type: 0, volume: 1, price: entryPx, profit: 0, commission: 0, swap: 0, tsServer: nowIso, source: 'alpaca-paper (PLUMBING round-trip)' });
  const open = await alp('GET', `/v2/orders?status=open&symbols=${symbol}&limit=50`, null, creds).catch(() => []);
  for (const oo of open) await alp('DELETE', `/v2/orders/${oo.id}`, null, creds).catch(() => {});
  const closeOrder = await alp('DELETE', `/v2/positions/${symbol}`, null, creds);
  let exitPx = null;
  for (let i = 0; i < 15 && !exitPx; i++) {
    const co = await alp('GET', `/v2/orders/${closeOrder.id}`, null, creds).catch(() => null);
    if (co && co.status === 'filled') exitPx = Number(co.filled_avg_price);
    else await new Promise((r) => setTimeout(r, 2000));
  }
  if (!exitPx) return { plumbing: 'close-pending', note: 'entry filled and booked; close order resting' };
  emitDeal({ position: positionKey, entry: 1, magic: 770999, symbol, type: 1, volume: 1, price: exitPx, profit: +((exitPx - entryPx) * 1).toFixed(2), commission: 0, swap: 0, tsServer: nowIso, source: 'alpaca-paper (PLUMBING round-trip)' });
  state.plumbing = { venue: 'alpaca-paper', done: true, positionKey, at: nowIso };
  journal({ kind: 'PLUMBING', venue: 'alpaca-paper', position: positionKey, entryPrice: entryPx, exitPrice: exitPx });
  return { plumbing: 'completed', positionKey, entryPrice: entryPx, exitPrice: exitPx };
}

// ------------------------------------------------------------------- main ---
const plumbingArg = process.argv.includes('--plumbing') ? process.argv[process.argv.indexOf('--plumbing') + 1] : null;
const out = { ok: true, venues: {} };
if (plumbingArg === 'binance-testnet' || plumbingArg === 'alpaca-paper') {
  // plumbing is a pre-activation proof: it runs as soon as credentials exist,
  // even while venue-config still says "pending"
  const prefix = plumbingArg === 'binance-testnet' ? 'HM1' : 'BOX';
  const id = Object.keys(cfg.strategies || {}).find((k) => k.startsWith(prefix));
  if (id) {
    out.venues[id] = plumbingArg === 'binance-testnet'
      ? await runBinance(id, cfg.strategies[id], true).catch((e) => ({ error: String(e.message || e) }))
      : await runAlpaca(id, cfg.strategies[id], true).catch((e) => ({ error: String(e.message || e) }));
  }
} else {
  for (const [strategyId, scfg] of Object.entries(cfg.strategies || {})) {
    if (scfg.venue === 'binance-testnet') {
      out.venues[strategyId] = await runBinance(strategyId, scfg, false).catch((e) => ({ error: String(e.message || e) }));
    } else if (scfg.venue === 'alpaca-paper') {
      out.venues[strategyId] = await runAlpaca(strategyId, scfg, false).catch((e) => ({ error: String(e.message || e) }));
    }
  }
}
console.log(JSON.stringify(out));
