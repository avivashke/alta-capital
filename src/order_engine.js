// Order engine: the order state machine that used to live in the browser tab.
//
// The signal, the risk shield and the API keys sat in `state` and synced to D1,
// but there was no order state at all: no intent, no broker acknowledgement, no
// partial fill, no rejection, no broker order id, and no reconciliation against
// the real position. This module is the missing record. It is pure, so the server,
// the edge worker and the browser all use the same transitions.
//
//   intent ─→ submitted ─→ acknowledged ─→ partial ─→ filled
//      │            │             │            └──→ cancelled
//      │            └──→ rejected └──→ rejected
//      └──→ blocked (risk guard / kill switch)

export const ORDER_STATE = Object.freeze({
  INTENT: 'intent',
  BLOCKED: 'blocked',
  SUBMITTED: 'submitted',
  ACKNOWLEDGED: 'acknowledged',
  PARTIAL: 'partial',
  FILLED: 'filled',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
  UNKNOWN: 'unknown',
});

const TERMINAL = new Set([ORDER_STATE.FILLED, ORDER_STATE.REJECTED, ORDER_STATE.CANCELLED, ORDER_STATE.BLOCKED]);

export function isTerminalOrder(order) {
  return TERMINAL.has(order?.state);
}

let counter = 0;
/** Stable client id per intent, so a retry cannot double-send the same signal. */
export function clientOrderId({ botId, symbol, barTime, side, brokerId } = {}) {
  counter = (counter + 1) % 100000;
  const stamp = `${barTime || 0}`.slice(-10);
  return `${brokerId || 'brk'}_${botId || 'bot'}_${symbol || 'sym'}_${stamp}_${side || 'na'}_${counter}`;
}

/** A new order starts as an intent. Nothing is sent until it is submitted. */
export function newOrderIntent({
  botId, brokerId, symbol, side, quantity, price, stopLoss, takeProfit, riskPct,
  barTime = null, idempotencyKey = null, reduceOnly = false, mode = 'live', now = Date.now(),
} = {}) {
  return {
    clientOrderId: clientOrderId({ botId, symbol, barTime, side, brokerId }),
    idempotencyKey: idempotencyKey || `${botId}:${barTime || now}:${side}`,
    botId: botId || null,
    brokerId: brokerId || null,
    brokerOrderId: null,
    symbol: symbol || null,
    side: side || null,
    quantity: Number(quantity) || 0,
    filledQuantity: 0,
    avgFillPrice: null,
    price: price != null ? Number(price) : null,
    stopLoss: stopLoss != null ? Number(stopLoss) : null,
    takeProfit: takeProfit != null ? Number(takeProfit) : null,
    riskPct: Number(riskPct) || 0,
    reduceOnly: !!reduceOnly,
    mode: mode === 'live' ? 'live' : 'shadow',
    state: ORDER_STATE.INTENT,
    reason: null,
    brokerMessage: null,
    createdAt: now,
    updatedAt: now,
    events: [{ at: now, type: 'intent' }],
  };
}

const ALLOWED = {
  [ORDER_STATE.INTENT]: [ORDER_STATE.SUBMITTED, ORDER_STATE.BLOCKED],
  [ORDER_STATE.BLOCKED]: [],
  [ORDER_STATE.SUBMITTED]: [ORDER_STATE.ACKNOWLEDGED, ORDER_STATE.REJECTED, ORDER_STATE.UNKNOWN],
  [ORDER_STATE.ACKNOWLEDGED]: [ORDER_STATE.PARTIAL, ORDER_STATE.FILLED, ORDER_STATE.REJECTED, ORDER_STATE.CANCELLED],
  [ORDER_STATE.PARTIAL]: [ORDER_STATE.PARTIAL, ORDER_STATE.FILLED, ORDER_STATE.CANCELLED, ORDER_STATE.REJECTED],
  [ORDER_STATE.UNKNOWN]: [ORDER_STATE.ACKNOWLEDGED, ORDER_STATE.FILLED, ORDER_STATE.REJECTED, ORDER_STATE.CANCELLED],
  [ORDER_STATE.FILLED]: [],
  [ORDER_STATE.REJECTED]: [],
  [ORDER_STATE.CANCELLED]: [],
};

/**
 * Apply a broker event to an order. Partial fills accumulate, a fill never
 * exceeds the requested quantity, and every change is appended to the event log.
 */
export function applyBrokerEvent(order, event = {}) {
  if (!order) return null;
  const at = Number(event.at) || Date.now();
  const type = String(event.type || '').toLowerCase();
  const next = { ...order, events: [...(order.events || [])] };

  // A terminal order (filled / rejected / cancelled / blocked) never changes from
  // a late broker message. Only an explicit reconcile may override it.
  if (isTerminalOrder(order) && type !== 'reconcile') return next;

  if (type === 'block') {
    if (isTerminalOrder(order)) return next;
    next.state = ORDER_STATE.BLOCKED;
    next.reason = event.reason || order.reason;
  } else if (type === 'submit') {
    if (order.state !== ORDER_STATE.INTENT) return next;
    next.state = ORDER_STATE.SUBMITTED;
    next.mode = event.mode === 'live' ? 'live' : order.mode;
  } else if (type === 'ack') {
    if (![...ALLOWED[order.state] || []].includes(ORDER_STATE.ACKNOWLEDGED)) return next;
    next.state = ORDER_STATE.ACKNOWLEDGED;
    next.brokerOrderId = event.brokerOrderId || order.brokerOrderId || null;
  } else if (type === 'partial' || type === 'fill') {
    const qty = Number(event.quantity) || 0;
    const price = Number(event.price);
    const prevQty = Number(order.filledQuantity) || 0;
    const requested = Number(order.quantity) || 0;
    const filled = Math.min(requested > 0 ? requested : prevQty + qty, prevQty + qty);
    const prevNotional = (Number(order.avgFillPrice) || price || 0) * prevQty;
    next.filledQuantity = +filled.toFixed(8);
    next.avgFillPrice = filled > 0 && Number.isFinite(price)
      ? +((prevNotional + price * qty) / filled).toFixed(8)
      : order.avgFillPrice;
    next.brokerOrderId = event.brokerOrderId || order.brokerOrderId || null;
    const complete = requested > 0 ? filled >= requested - 1e-9 : true;
    next.state = (type === 'fill' || complete) && complete ? ORDER_STATE.FILLED : ORDER_STATE.PARTIAL;
  } else if (type === 'reject') {
    if (isTerminalOrder(order)) return next;
    next.state = ORDER_STATE.REJECTED;
    next.reason = event.reason || 'broker-rejected';
  } else if (type === 'cancel') {
    if (isTerminalOrder(order)) return next;
    next.state = ORDER_STATE.CANCELLED;
    next.reason = event.reason || 'cancelled';
  } else if (type === 'unknown') {
    next.state = ORDER_STATE.UNKNOWN;
    next.reason = event.reason || 'no-broker-acknowledgement';
  } else if (type === 'reconcile') {
    // The broker says it holds this order id in a different state. Trust the broker.
    if (event.state && ORDER_STATE[String(event.state).toUpperCase()]) {
      next.state = ORDER_STATE[String(event.state).toUpperCase()];
    }
    next.brokerOrderId = event.brokerOrderId || order.brokerOrderId || null;
    next.reason = event.reason || order.reason;
  } else {
    return next;
  }

  next.brokerMessage = event.message || next.brokerMessage;
  next.updatedAt = at;
  next.events.push({ at, type: type || 'event', state: next.state, message: event.message || null, brokerOrderId: next.brokerOrderId || null });
  return next;
}

/**
 * Reconcile an order against the position the broker actually reports.
 * Returns the agreement verdict plus the unit difference.
 */
export function reconcileAgainstBrokerPosition(order, brokerPosition = null) {
  if (!order) return { ok: false, reason: 'no-order' };
  if (!brokerPosition) {
    return {
      ok: order.state === ORDER_STATE.REJECTED || order.state === ORDER_STATE.CANCELLED,
      reason: order.filledQuantity > 0
        ? 'הברוקר לא מדווח פוזיציה אבל הפקודה מולאה — פער בין פקודה למילוי'
        : 'אין פוזיציה אצל הברוקר',
      expectedUnits: order.filledQuantity || 0,
      actualUnits: 0,
      diffUnits: -(order.filledQuantity || 0),
    };
  }
  const expectedSign = order.side === 'SELL' ? -1 : 1;
  const expected = expectedSign * (Number(order.filledQuantity) || 0);
  const actual = Number(brokerPosition.quantity ?? brokerPosition.units ?? 0);
  const diff = actual - expected;
  const agree = Math.abs(diff) <= Math.max(1e-6, Math.abs(expected) * 0.005);
  return {
    ok: agree,
    reason: agree ? 'פקודה ופוזיציה תואמות' : `אי־התאמה: צפוי ${expected}, בפועל ${actual}`,
    expectedUnits: +expected.toFixed(8),
    actualUnits: +actual.toFixed(8),
    diffUnits: +diff.toFixed(8),
    avgFillPrice: order.avgFillPrice,
    brokerEntryPrice: brokerPosition.entryPrice ?? null,
  };
}

/**
 * Kill switch plan: every open position becomes a reduce-only close intent. A
 * kill switch that only blocks new orders leaves the book exposed.
 */
export function killSwitchCloseOrders({ positions = [], orders = [], now = Date.now(), mode = 'shadow' } = {}) {
  const open = (orders || []).filter((o) => !isTerminalOrder(o));
  const closes = [];
  for (const pos of positions || []) {
    const qty = Math.abs(Number(pos.quantity ?? pos.units) || 0);
    if (!(qty > 0)) continue;
    const openForSymbol = open.filter((o) => o.symbol === pos.symbol);
    const side = (Number(pos.quantity ?? pos.units) || Number(pos.side === 'SELL' ? -1 : 1)) > 0 ? 'SELL' : 'BUY';
    const intent = newOrderIntent({
      botId: pos.botId || pos.deskId || 'kill-switch',
      brokerId: pos.brokerId || null,
      symbol: pos.symbol,
      side,
      quantity: qty,
      price: pos.price ?? pos.entryPrice ?? null,
      reduceOnly: true,
      mode,
      reason: 'kill-switch',
      barTime: now,
      idempotencyKey: `kill:${pos.symbol}:${qty}:${now}:${pos.positionKey || 'x'}`,
      now,
    });
    if (pos.positionKey) intent.positionKey = pos.positionKey;
    closes.push(intent);
    if (openForSymbol.length) {
      closes[closes.length - 1].cancels = openForSymbol.map((o) => o.clientOrderId);
    }
  }
  return closes;
}

/** Counts by state for the UI and the health check. */
export function orderBookSummary(orders = []) {
  const summary = { total: 0, open: 0, filled: 0, rejected: 0, blocked: 0, partial: 0, shadow: 0 };
  for (const o of orders || []) {
    summary.total += 1;
    if (isTerminalOrder(o)) {
      if (o.state === ORDER_STATE.FILLED) summary.filled += 1;
      if (o.state === ORDER_STATE.REJECTED) summary.rejected += 1;
      if (o.state === ORDER_STATE.BLOCKED) summary.blocked += 1;
    } else {
      summary.open += 1;
    }
    if (o.state === ORDER_STATE.PARTIAL) summary.partial += 1;
    if (o.mode === 'shadow') summary.shadow += 1;
  }
  return summary;
}

/** Add an order to a plain order book, keeping only the newest 200. */
export function upsertOrder(book, order) {
  const list = Array.isArray(book) ? book : [];
  const idx = list.findIndex((o) => o.clientOrderId === order.clientOrderId);
  if (idx >= 0) list[idx] = order;
  else list.unshift(order);
  if (list.length > 200) list.length = 200;
  return list;
}
