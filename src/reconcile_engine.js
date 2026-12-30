// Deterministic Bidirectional Position & Order Reconciliation Engine (PAPER TRADING ONLY)
//
// Invariants enforced:
//  1. NEVER silently drops an open position or a desk's openTrade pointer without accounting for cash & ledger.
//  2. NEVER double-counts an open position or settles an orphan twice.
//  3. NEVER closes or values an orphan on a missing, zero, synthetic, stale, clock-skewed, or implausible price
//     (uses validateMarketPrice fail-safe: flags the orphan `awaiting_valid_price` and preserves cash/lot intact).
//  4. Reconciles BOTH directions:
//       (A) DB / Portfolio Position without matching active desk openTrade or open order -> flagged & deterministically settled at verified price (or held flagged if price invalid)
//       (B) Desk openTrade / SQLite order_log fill (including partial fills & mid-cycle restart unbooked fills) without matching portfolio position -> deterministically reconstructed or closed-pointer synced
//       (C) Hub book (`main_50k`, `strategy`, `mirror`) bare-symbol merged lots vs per-desk `track` lots -> split & reconciled cleanly with exact cash conservation.
//  5. Every detected discrepancy & action is logged into `state.reconcileLog` AND SQLite `reconcile_audit`.

import { PaperPortfolio, positionKey, positionSymbol } from './paper_portfolio.js';
import { canonicalSymbol, validateMarketPrice } from './price_guard.js';
import { protectionFor } from './portfolio_hub.js';

/**
 * Derive explicit SL/TP for a reconstructed position, following protectionFor()
 * (the hub protection policy used by enforceBookProtection). Sources, in order:
 * the order's own levels / stop distance, the book track's recorded levels /
 * stop distance + R multiple, and the owning desk's openTrade stop/target.
 * Returns null when no source yields valid levels — the caller must then fail
 * loudly rather than create an unprotected position. Never returns stopDist 0.
 */
export function deriveReconstructionProtection({ dir, fillPx, ord = {}, priorTrack = null, desk = null } = {}) {
  const ot = desk?.openTrade || null;
  const explicitSl = num(ord.stopLoss, num(priorTrack?.stopLoss, num(ot?.stop, 0))) || null;
  const explicitTp = num(ord.takeProfit, num(priorTrack?.takeProfit, num(ot?.target, 0))) || null;
  let stopDist = num(ord.stopDist, num(priorTrack?.stopDist, num(ot?.stopDist, 0)));
  if (!(stopDist > 0) && ot && num(ot.entry) > 0 && num(ot.stop) > 0) stopDist = Math.abs(num(ot.entry) - num(ot.stop));
  const rr = num(ord.rr, num(priorTrack?.rr, num(ot?.rr, 0)));
  return protectionFor({ dir, ref: fillPx, stopDist, rr, stopLoss: explicitSl, takeProfit: explicitTp });
}

function num(v, d = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function makeAuditId(ts = Date.now()) {
  return `rec_${ts}_${Math.random().toString(36).slice(2, 8)}`;
}

async function persistReconcileRowsToSqlite(rows = []) {
  if (!rows.length || typeof process === 'undefined' || !process.versions?.node) return 0;
  try {
    const { getBrainDb } = await import('../brain_db.mjs');
    const db = getBrainDb();
    if (!db) return 0;
    db.exec(`
      CREATE TABLE IF NOT EXISTS reconcile_audit (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        scope TEXT NOT NULL,
        book_id TEXT NOT NULL,
        symbol TEXT,
        desk_id TEXT,
        position_key TEXT,
        anomaly_type TEXT NOT NULL,
        action_taken TEXT NOT NULL,
        qty_before REAL,
        qty_after REAL,
        cash_before REAL,
        cash_after REAL,
        price_used REAL,
        details_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_reconcile_ts ON reconcile_audit (ts DESC);
    `);
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO reconcile_audit (
        id, ts, scope, book_id, symbol, desk_id, position_key,
        anomaly_type, action_taken, qty_before, qty_after,
        cash_before, cash_after, price_used, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let n = 0;
    for (const r of rows) {
      stmt.run(
        r.id,
        r.ts,
        r.scope,
        r.bookId,
        r.symbol || null,
        r.deskId || null,
        r.positionKey || null,
        r.anomalyType,
        r.actionTaken,
        r.qtyBefore ?? null,
        r.qtyAfter ?? null,
        r.cashBefore ?? null,
        r.cashAfter ?? null,
        r.priceUsed ?? null,
        JSON.stringify(r.details || {}),
      );
      n += 1;
    }
    return n;
  } catch {
    return 0;
  }
}

function appendAuditToState(state, row) {
  if (!state || typeof state !== 'object') return;
  if (!Array.isArray(state.reconcileLog)) state.reconcileLog = [];
  state.reconcileLog.unshift(row);
  if (state.reconcileLog.length > 250) state.reconcileLog.length = 250;
}

/**
 * Split any legacy bare-symbol merged position in a Hub book (`pf.positions[symbol]`)
 * into isolated per-`trackKey` lots matching `book.track`, preserving exact total quantity,
 * direction, weighted average entry price, and feePaid to 1e-9 (zero cash change!).
 * Any residual untracked quantity becomes its own explicit `orphan_<symbol>` lot so it is never hidden.
 */
export function splitMergedHubPositions(book) {
  const actions = [];
  if (!book?.pf?.positions || !book?.track) return actions;
  const positions = book.pf.positions;
  const tracksBySym = {};
  for (const [tKey, tr] of Object.entries(book.track)) {
    if (!tr?.symbol || !(Math.abs(num(tr.qty)) > 0)) continue;
    if (positions[tKey]) continue; // already has isolated lot
    if (!tracksBySym[tr.symbol]) tracksBySym[tr.symbol] = [];
    tracksBySym[tr.symbol].push([tKey, tr]);
  }

  for (const [sym, trackList] of Object.entries(tracksBySym)) {
    const barePos = positions[sym];
    if (!barePos || !(Math.abs(num(barePos.quantity)) > 0)) continue;
    const totalPosQty = Math.abs(num(barePos.quantity));
    const totalFee = num(barePos.feePaid, 0);
    const dir = num(barePos.dir, 1) < 0 ? -1 : 1;
    let remainingQty = totalPosQty;
    let allocatedCost = 0;
    const targetTotalCost = totalPosQty * num(barePos.averageEntryPrice);

    delete positions[sym];

    trackList.forEach(([tKey, tr], idx) => {
      if (!(remainingQty > 1e-12)) return;
      const isLast = idx === trackList.length - 1;
      const lotQty = Math.min(remainingQty, Math.abs(num(tr.qty)));
      if (!(lotQty > 1e-12)) return;
      const share = totalPosQty > 0 ? lotQty / totalPosQty : 0;
      // Preserve exact weighted cost basis so cash + costBasis invariant stays exact to 1e-12!
      let lotEntry = num(tr.entry, num(barePos.averageEntryPrice));
      if (isLast && Math.abs(remainingQty - lotQty) <= 1e-9) {
        const remCost = Math.max(0, targetTotalCost - allocatedCost);
        if (remCost > 0) lotEntry = remCost / lotQty;
      }
      allocatedCost += lotQty * lotEntry;
      remainingQty -= lotQty;
      tr.qty = lotQty;
      tr.entry = lotEntry;
      positions[tKey] = {
        symbol: sym,
        quantity: lotQty,
        averageEntryPrice: lotEntry,
        feePaid: +(totalFee * share).toFixed(8),
        dir,
        openedAt: tr.at || barePos.openedAt || Date.now(),
        deskId: tr.deskId || tKey,
        // Preserve protection: a split lot must not lose the levels the merged
        // position (or its track record) carried.
        ...(num(barePos.stopLoss ?? tr.stopLoss) > 0 ? { stopLoss: num(barePos.stopLoss ?? tr.stopLoss) } : {}),
        ...(num(barePos.takeProfit ?? tr.takeProfit) > 0 ? { takeProfit: num(barePos.takeProfit ?? tr.takeProfit) } : {}),
        ...(barePos.tpAbsentByMethod === true || tr.tpAbsentByMethod === true ? { tpAbsentByMethod: true } : {}),
      };
    });

    if (remainingQty > 1e-9) {
      const remCost = Math.max(0, targetTotalCost - allocatedCost);
      const remEntry = remCost > 0 ? remCost / remainingQty : num(barePos.averageEntryPrice);
      const orphanKey = `orphan_${sym}`;
      const share = totalPosQty > 0 ? remainingQty / totalPosQty : 0;
      positions[orphanKey] = {
        symbol: sym,
        quantity: remainingQty,
        averageEntryPrice: remEntry,
        feePaid: +(totalFee * share).toFixed(8),
        dir,
        openedAt: barePos.openedAt || Date.now(),
        deskId: barePos.deskId || null,
        ...(num(barePos.stopLoss) > 0 ? { stopLoss: num(barePos.stopLoss) } : {}),
        ...(num(barePos.takeProfit) > 0 ? { takeProfit: num(barePos.takeProfit) } : {}),
        ...(barePos.tpAbsentByMethod === true ? { tpAbsentByMethod: true } : {}),
        orphanFlagged: true,
        orphanReason: 'untracked_residual_lot',
      };
    }

    actions.push({
      symbol: sym,
      splitIntoLots: trackList.length + (remainingQty > 1e-9 ? 1 : 0),
      totalQty: totalPosQty,
    });
  }
  return actions;
}

/**
 * Deterministically reconcile a single PaperPortfolio + owning desks / order ledger.
 *
 * Parameters:
 *  - `pf`: PaperPortfolio instance
 *  - `desks`: array of desk objects (`{ id, symbol, tf, status, openTrade }`)
 *  - `orderLedger`: optional array of external/SQLite paper order fills (`[{ id, intentId, deskId, symbol, side, dir, filledQty, qty, price, status, ts, cashBooked }]`)
 *  - `resolvePrice(symbol, tf)`: async/sync function returning `{ price, at, synthetic, candles }`
 *  - `now`: current timestamp (ms)
 *  - `bookId`, `scope`, `state`: audit metadata
 */
export async function reconcileBookDeterministically({
  pf,
  book = null,
  desks = [],
  orderLedger = [],
  resolvePrice,
  now = Date.now(),
  bookId = 'firm_paper',
  scope = 'firm',
  state = null,
  allowMirrorTrackKeys = false,
  activeMirrorKeys = null,
} = {}) {
  const report = {
    bookId,
    scope,
    ts: now,
    closedOrphans: 0,
    flaggedAwaitingPrice: 0,
    reconstructedPositions: 0,
    blockedReconstructions: 0,
    partialFillsAdjusted: 0,
    clearedClosedPointers: 0,
    cancelledUnfilledIntents: 0,
    splitMergedLots: 0,
    anomalies: [],
  };
  if (!pf) return report;

  if (book) {
    const splits = splitMergedHubPositions(book);
    if (splits.length) {
      report.splitMergedLots = splits.length;
      pf.fromJSON(book.pf);
      pf.isActive = true;
    }
  }

  const desksById = new Map((desks || []).filter((d) => d?.id).map((d) => [d.id, d]));

  const recordAnomaly = (entry) => {
    const row = {
      id: makeAuditId(now),
      ts: now,
      scope,
      bookId,
      ...entry,
    };
    report.anomalies.push(row);
    appendAuditToState(state, row);
  };

  // --- PASS 1: Order Ledger / Desk openTrade -> Position (detect missing positions, partial fills, mid-cycle crashes) ---
  // 1A. Reconcile explicit orderLedger fills first (supports partial fills & mid-cycle restart recovery!)
  for (const ord of orderLedger || []) {
    if (!ord || (ord.status !== 'filled' && ord.status !== 'partial')) continue;
    const sym = String(ord.symbol || '').trim();
    const deskId = ord.deskId || null;
    const filledQty = Math.abs(num(ord.filledQty ?? ord.qty));
    const fillPx = num(ord.price);
    if (!sym || !(filledQty > 0) || !(fillPx > 0)) continue;
    const isClose = /^(sell|cover|close)$/i.test(String(ord.side || ''));
    if (isClose) continue;

    // Check if already closed in orderLedger or pf.trades after ord.ts
    const closedLater = (pf.trades || []).some((t) =>
      (t.side === 'SELL' || t.side === 'COVER')
      && canonicalSymbol(t.symbol) === canonicalSymbol(sym)
      && (!deskId || !t.deskId || t.deskId === deskId)
      && num(t.timestamp) >= num(ord.ts, 0)
    );
    if (closedLater) continue;

    const pKey = ord.positionKey || positionKey(sym, deskId);
    const found = pf.findPosition(sym, { deskId, key: pKey });
    const pos = found.pos;
    const dir = num(ord.dir, /^short$/i.test(String(ord.side || '')) ? -1 : 1) < 0 ? -1 : 1;

    if (!pos) {
      // Mid-cycle crash: order filled in ledger, position missing in pf.positions!
      const cashBefore = pf.cash;
      const alreadyDeducted = !!ord.cashBooked || (pf.trades || []).some((t) => t.id === ord.id || (ord.intentId && t.intentId === ord.intentId));
      const desk = deskId ? desksById.get(deskId) : null;
      const priorTrack = book?.track?.[pKey] || null;
      // Protection must be derived BEFORE any position is created: a reconstructed
      // position may never exist unprotected (PaperPortfolio.buy()'s levelsOk gate
      // must not be bypassed by direct assignment).
      const prot = deriveReconstructionProtection({ dir, fillPx, ord, priorTrack, desk });
      if (alreadyDeducted && !prot) {
        // FAIL LOUDLY: no recorded stop distance / R multiple / explicit levels to
        // derive SL/TP from. Do NOT create the position, do NOT invent stopDist 0.
        console.error(`[reconcile] BLOCKED unprotected reconstruction ${bookId} ${pKey} ${sym} desk=${deskId || '-'} order=${ord.id || ord.intentId || '-'}: no SL/TP derivable from order, track or desk openTrade`);
        report.blockedReconstructions += 1;
        if (state && typeof state === 'object') {
          if (!Array.isArray(state.protectionEvents)) state.protectionEvents = [];
          state.protectionEvents.unshift({ ts: now, type: 'reconstruction_blocked_missing_protection', bookId, symbol: sym, deskId, positionKey: pKey, orderId: ord.id || ord.intentId || null });
        }
        recordAnomaly({
          symbol: sym,
          deskId,
          positionKey: pKey,
          anomalyType: 'RECONSTRUCTION_BLOCKED_MISSING_PROTECTION',
          actionTaken: 'blocked_unprotected_reconstruction',
          qtyBefore: 0,
          qtyAfter: 0,
          cashBefore,
          cashAfter: pf.cash,
          priceUsed: fillPx,
          details: { orderId: ord.id || ord.intentId || null, status: ord.status, alreadyDeducted, reason: 'missing-protection' },
        });
        continue;
      }
      if (!pf.isActive) pf.activate({ reason: 'reconcile_reconstruct' });
      // Fallback levels for the non-deducted buy() path only, matching its prior
      // convention (4% stop / 8% target) when no recorded protection exists.
      const fallbackProt = prot || { stopLoss: dir > 0 ? fillPx * 0.96 : fillPx * 1.04, takeProfit: dir > 0 ? fillPx * 1.08 : fillPx * 0.92, stopDist: +(fillPx * 0.04).toFixed(6), rr: 2 };
      if (alreadyDeducted) {
        pf.positions[pKey] = {
          symbol: sym,
          quantity: filledQty,
          averageEntryPrice: fillPx,
          feePaid: num(ord.fee, pf.feeAmount(true, fillPx, filledQty)),
          dir,
          openedAt: num(ord.ts, now),
          deskId,
          reconciledFromOrderId: ord.id || ord.intentId || null,
          stopLoss: prot.stopLoss,
          takeProfit: prot.takeProfit,
        };
      } else {
        const buyRes = pf.buy({
          symbol: sym,
          price: fillPx,
          quantity: filledQty,
          timestamp: num(ord.ts, now),
          isTaker: true,
          dir,
          deskId,
          key: pKey,
          reason: 'reconcile_mid_cycle_fill',
          stopLoss: fallbackProt.stopLoss,
          takeProfit: fallbackProt.takeProfit,
        });
        if (!buyRes?.success) {
          console.error(`[reconcile] BLOCKED reconstruction buy ${bookId} ${pKey} ${sym}: ${buyRes?.error || 'rejected'}`);
          report.blockedReconstructions += 1;
          recordAnomaly({
            symbol: sym,
            deskId,
            positionKey: pKey,
            anomalyType: 'RECONSTRUCTION_BLOCKED_MISSING_PROTECTION',
            actionTaken: 'blocked_unprotected_reconstruction',
            qtyBefore: 0,
            qtyAfter: 0,
            cashBefore,
            cashAfter: pf.cash,
            priceUsed: fillPx,
            details: { orderId: ord.id || ord.intentId || null, status: ord.status, alreadyDeducted, reason: buyRes?.error || 'rejected' },
          });
          continue;
        }
      }
      const effProt = alreadyDeducted ? prot : fallbackProt;
      if (book?.track) {
        book.track[pKey] = { symbol: sym, dir, entry: fillPx, qty: filledQty, at: num(ord.ts, now), stopDist: effProt.stopDist, stopLoss: effProt.stopLoss, takeProfit: effProt.takeProfit, rr: effProt.rr, deskId };
      }
      if (desk && !desk.openTrade) {
        desk.openTrade = {
          dir,
          entry: fillPx,
          stop: effProt.stopLoss,
          target: effProt.takeProfit,
          stopDist: effProt.stopDist,
          at: num(ord.ts, now),
          quantity: filledQty,
          reconciled: true,
        };
      }
      report.reconstructedPositions += 1;
      recordAnomaly({
        symbol: sym,
        deskId,
        positionKey: pKey,
        anomalyType: ord.status === 'partial' ? 'ORPHAN_PARTIAL_FILL_UNBOOKED' : 'ORPHAN_ORDER_FILL_WITHOUT_POSITION',
        actionTaken: alreadyDeducted ? 'reconstructed_position_no_double_debit' : 'booked_missing_fill_into_portfolio',
        qtyBefore: 0,
        qtyAfter: filledQty,
        cashBefore,
        cashAfter: pf.cash,
        priceUsed: fillPx,
        details: { orderId: ord.id || ord.intentId || null, status: ord.status, alreadyDeducted, stopLoss: effProt.stopLoss, takeProfit: effProt.takeProfit, stopDist: effProt.stopDist },
      });
    } else if (Math.abs(Math.abs(num(pos.quantity)) - filledQty) > 1e-7 && ord.authoritativeQty) {
      // Partial fill quantity mismatch between order fill and recorded position!
      const prevQty = Math.abs(num(pos.quantity));
      const cashBefore = pf.cash;
      const deltaQty = filledQty - prevQty;
      const deltaNotional = deltaQty * fillPx;
      const deltaFee = pf.feeAmount(true, fillPx, Math.abs(deltaQty)) * Math.sign(deltaQty);
      if (!ord.cashBooked) {
        pf.cash -= (deltaNotional + deltaFee);
        pf.totalFeesAccumulated = Math.max(0, num(pf.totalFeesAccumulated) + deltaFee);
      }
      pos.quantity = filledQty;
      pos.feePaid = Math.max(0, num(pos.feePaid) + deltaFee);
      if (book?.track?.[found.key]) book.track[found.key].qty = filledQty;
      const desk = deskId ? desksById.get(deskId) : null;
      if (desk?.openTrade) desk.openTrade.quantity = filledQty;
      report.partialFillsAdjusted += 1;
      recordAnomaly({
        symbol: sym,
        deskId,
        positionKey: found.key,
        anomalyType: 'PARTIAL_FILL_QTY_MISMATCH',
        actionTaken: 'adjusted_position_to_filled_qty',
        qtyBefore: prevQty,
        qtyAfter: filledQty,
        cashBefore,
        cashAfter: pf.cash,
        priceUsed: fillPx,
        details: { orderId: ord.id || ord.intentId || null, deltaQty },
      });
    }
  }

  // 1B. Reconcile desks claiming `openTrade` where `pf` has no matching position (only for firm scope or matching strategy book)
  if (scope === 'firm') {
    for (const desk of desks || []) {
      if (!desk?.openTrade) continue;
      const found = pf.findPosition(desk.symbol, { deskId: desk.id });
      const posQty = Math.abs(num(found.pos?.quantity));
      if (posQty > 1e-9) {
        // Sync desk.openTrade.quantity if mismatched against authoritative position quantity!
        const deskQty = Math.abs(num(desk.openTrade.binanceQuantity || desk.openTrade.quantity));
        if (deskQty > 0 && Math.abs(deskQty - posQty) > 1e-6) {
          const cashBefore = pf.cash;
          desk.openTrade.quantity = posQty;
          if (desk.openTrade.binanceQuantity) desk.openTrade.binanceQuantity = posQty;
          report.partialFillsAdjusted += 1;
          recordAnomaly({
            symbol: desk.symbol,
            deskId: desk.id,
            positionKey: found.key,
            anomalyType: 'DESK_POSITION_QTY_DRIFT',
            actionTaken: 'synced_desk_qty_to_portfolio_lot',
            qtyBefore: deskQty,
            qtyAfter: posQty,
            cashBefore,
            cashAfter: pf.cash,
            priceUsed: num(found.pos.averageEntryPrice),
            details: {},
          });
        }
        continue;
      }

      // Desk has openTrade, portfolio has NO position! Check trade history to distinguish:
      //  - Was it opened AND already closed in pf.trades? -> safely clear stale pointer
      //  - Was an intent rejected/never filled? -> safely clear & log cancelled intent
      const openAt = num(desk.openTrade.at, 0);
      const matchingClose = (pf.trades || []).find((t) =>
        (t.side === 'SELL' || t.side === 'COVER')
        && canonicalSymbol(t.symbol) === canonicalSymbol(desk.symbol)
        && (!t.deskId || t.deskId === desk.id)
        && num(t.timestamp) >= openAt - 5000
      );

      desk.openTrade = null;
      if (matchingClose) {
        report.clearedClosedPointers += 1;
        recordAnomaly({
          symbol: desk.symbol,
          deskId: desk.id,
          positionKey: found.key,
          anomalyType: 'STALE_DESK_POINTER_ALREADY_CLOSED',
          actionTaken: 'cleared_stale_openTrade_pointer',
          qtyBefore: deskQtyIfAny(desk),
          qtyAfter: 0,
          cashBefore: pf.cash,
          cashAfter: pf.cash,
          priceUsed: num(matchingClose.price),
          details: { closeTradeId: matchingClose.id },
        });
      } else {
        report.cancelledUnfilledIntents += 1;
        recordAnomaly({
          symbol: desk.symbol,
          deskId: desk.id,
          positionKey: found.key,
          anomalyType: 'UNFILLED_DESK_OPEN_INTENT',
          actionTaken: 'cleared_unfilled_openTrade_pointer',
          qtyBefore: 0,
          qtyAfter: 0,
          cashBefore: pf.cash,
          cashAfter: pf.cash,
          priceUsed: null,
          details: { openAt },
        });
      }
    }
  }

  // --- PASS 2: Portfolio Position -> Owner Desk / Active Order (detect orphan positions!) ---
  for (const [posKey, pos] of Object.entries({ ...(pf.positions || {}) })) {
    const qty = Math.abs(num(pos?.quantity));
    if (!(qty > 0)) {
      delete pf.positions[posKey];
      if (book?.track) delete book.track[posKey];
      continue;
    }
    const rawSym = positionSymbol(posKey, pos);
    const canonSym = canonicalSymbol(rawSym);
    const deskId = pos.deskId || (book?.track?.[posKey]?.deskId) || (posKey.includes('@') ? posKey.split('@')[1] : null);

    // Determine whether this position has a valid live owner
    let hasValidOwner = false;
    if (allowMirrorTrackKeys && (posKey.startsWith('okx_') || posKey.includes('|'))) {
      // Copy-trading mirror lot: owned if in activeMirrorKeys (or in book.track when activeMirrorKeys not supplied)
      hasValidOwner = activeMirrorKeys ? activeMirrorKeys.has(posKey) : !!book?.track?.[posKey];
    } else if (deskId && String(deskId).startsWith('okx_')) {
      hasValidOwner = activeMirrorKeys ? activeMirrorKeys.has(posKey) : !!book?.track?.[posKey];
    } else if (deskId) {
      const d = desksById.get(deskId);
      hasValidOwner = !!(d && d.status === 'live' && d.openTrade && canonicalSymbol(d.symbol) === canonSym);
    } else {
      // Bare position with no deskId: only owned if a live desk holds an openTrade on this symbol AND claims no other separate key
      hasValidOwner = (desks || []).some((d) =>
        d.status === 'live' && d.openTrade && canonicalSymbol(d.symbol) === canonSym && !pf.positions[positionKey(d.symbol, d.id)]
      );
    }

    if (hasValidOwner) {
      if (pos.orphanFlagged) {
        delete pos.orphanFlagged;
        delete pos.orphanReason;
        delete pos.orphanFlaggedAt;
      }
      continue;
    }

    // ORPHAN DETECTED! Never drop silently — validate price through lastPrice fail-safe first.
    const ownerDesk = deskId ? desksById.get(deskId) : null;
    const tf = ownerDesk?.tf || '1d';
    let priceInfo = null;
    try {
      priceInfo = typeof resolvePrice === 'function' ? await resolvePrice(rawSym, tf) : null;
    } catch (err) {
      priceInfo = { price: null, error: err.message };
    }

    const check = validateMarketPrice({
      symbol: rawSym,
      price: priceInfo?.price,
      quoteAt: priceInfo?.at,
      synthetic: !!priceInfo?.synthetic,
      candles: priceInfo?.candles || null,
      tf,
      now,
      fallbackGoodPrice: pos.lastGoodMark || pos.averageEntryPrice,
      requireTimestamp: true,
    });

    if (!check.valid || check.blockExits || !(check.usablePrice > 0)) {
      // FAIL-SAFE TRIGGERED: Keep orphan position intact, flag deterministically, do NOT realise phantom P/L!
      pos.orphanFlagged = true;
      pos.orphanFlaggedAt = pos.orphanFlaggedAt || now;
      pos.orphanReason = `orphan_awaiting_valid_price:${check.code}`;
      pos.priceStale = true;
      pos.priceAlert = check.reason;
      report.flaggedAwaitingPrice += 1;
      recordAnomaly({
        symbol: rawSym,
        deskId,
        positionKey: posKey,
        anomalyType: 'ORPHAN_POSITION_NO_OWNER',
        actionTaken: `flagged_held_open_${check.code}`,
        qtyBefore: qty,
        qtyAfter: qty,
        cashBefore: pf.cash,
        cashAfter: pf.cash,
        priceUsed: check.usablePrice,
        details: { priceCheckCode: check.code, reason: check.reason, fallbackUsed: check.fallbackUsed },
      });
      continue;
    }

    // Valid, fresh, plausible real price -> deterministically settle orphan position and release cash!
    const cashBefore = pf.cash;
    if (!pf.isActive) pf.activate({ reason: 'orphan_reconcile' });
    const sellRes = pf.sell({
      symbol: pos.symbol || rawSym,
      price: check.usablePrice,
      quantity: qty,
      timestamp: now,
      isTaker: true,
      deskId,
      reason: 'orphan_reconcile',
      key: posKey,
    });

    if (sellRes?.success) {
      if (book?.track) delete book.track[posKey];
      if (book) {
        book.marks = book.marks || {};
        book.marks[pos.symbol || rawSym] = check.usablePrice;
        const pnl = num(sellRes.realizedPnL ?? sellRes.trade?.realizedPnL);
        const st = book.stats || (book.stats = {});
        st.closed = num(st.closed) + 1;
        if (pnl > 0) { st.wins = num(st.wins) + 1; st.grossWin = num(st.grossWin) + pnl; }
        else { st.grossLoss = num(st.grossLoss) + (-pnl); }
        st.sumPnl = num(st.sumPnl) + pnl;
        st.fees = num(st.fees) + num(sellRes.trade?.fee);
        const eq = pf.getEquity(book.marks);
        st.equity = Math.round(eq * 100) / 100;
        st.peak = Math.max(num(st.peak, book.initialBalance), eq);
        const dd = st.peak > 0 ? ((st.peak - eq) / st.peak) * 100 : 0;
        st.maxDdPct = Math.max(num(st.maxDdPct), +dd.toFixed(2));
        st.ddPct = +dd.toFixed(2);
      }
      report.closedOrphans += 1;
      recordAnomaly({
        symbol: rawSym,
        deskId,
        positionKey: posKey,
        anomalyType: 'ORPHAN_POSITION_NO_OWNER',
        actionTaken: 'closed_at_verified_price',
        qtyBefore: qty,
        qtyAfter: 0,
        cashBefore,
        cashAfter: pf.cash,
        priceUsed: check.usablePrice,
        details: {
          tradeId: sellRes.trade?.id || null,
          realizedPnL: sellRes.realizedPnL,
          fee: sellRes.trade?.fee || 0,
          tax: sellRes.tax || 0,
        },
      });
    }
  }

  // Clean any leftover book.track keys that have no backing position in pf.positions
  if (book?.track) {
    for (const tKey of Object.keys(book.track)) {
      const tr = book.track[tKey];
      const found = pf.findPosition(tr?.symbol || tKey, { deskId: tr?.deskId || null, key: tKey });
      if (!found.pos || !(Math.abs(num(found.pos.quantity)) > 0)) {
        delete book.track[tKey];
        report.clearedClosedPointers += 1;
        recordAnomaly({
          symbol: tr?.symbol || tKey,
          deskId: tr?.deskId || null,
          positionKey: tKey,
          anomalyType: 'ORPHAN_HUB_TRACK_WITHOUT_POSITION',
          actionTaken: 'removed_unbacked_track_entry',
          qtyBefore: num(tr?.qty),
          qtyAfter: 0,
          cashBefore: pf.cash,
          cashAfter: pf.cash,
          priceUsed: null,
          details: {},
        });
      }
    }
    book.pf = pf.toJSON();
    book.updatedAt = now;
  }

  await persistReconcileRowsToSqlite(report.anomalies);
  return report;
}

function deskQtyIfAny(desk) {
  return Math.abs(num(desk?.openTrade?.binanceQuantity || desk?.openTrade?.quantity));
}
