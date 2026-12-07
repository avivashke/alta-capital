// Direct Prop-Firm Live Execution Bridge (Edge & Node.js Compatible)
// Connects Alta Capital directly to real Prop-Firm accounts:
//   - MetaApi Cloud REST API -> FTMO / The5ers / FundedNext (MetaTrader 5)
//   - TradersPost / PickMyTrade / PineConnector HTTPS Webhooks -> Topstep / Apex / MT5
//   - Tradovate REST API -> Topstep / Apex Futures (Demo & Live)
// Enforces mandatory Stop-Loss, Dry-Run safety gate, and blocks private/SSRF webhook targets.

import { buildApiSecurityHeaders, isSafeExternalHttpsUrl } from './security.js';

function jsonRes(body, status = 200, request = null, env = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildApiSecurityHeaders(request, env, 'POST, OPTIONS'),
    },
  });
}

function isSafeHttpsUrl(raw) {
  return isSafeExternalHttpsUrl(raw);
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function handleMetaApi(payload) {
  const { action, token, accountId, region = 'london', order, dryRun = true } = payload;
  if (!token || !accountId) {
    return { ok: false, status: 400, error: 'חסרים MetaApi Auth Token או Account ID' };
  }
  const safeRegion = /^[a-z0-9-]+$/i.test(region) ? region : 'london';
  const base = `https://mt-client-api-v1.${safeRegion}.agiliumtrade.ai/users/current/accounts/${encodeURIComponent(accountId)}`;
  const headers = { 'auth-token': String(token).trim(), Accept: 'application/json', 'Content-Type': 'application/json' };

  if (action === 'test') {
    const [infoRes, posRes] = await Promise.all([
      fetchWithTimeout(`${base}/account-information`, { headers }),
      fetchWithTimeout(`${base}/positions`, { headers }).catch(() => ({ ok: false, data: [] })),
    ]);
    if (!infoRes.ok) {
      return {
        ok: false,
        status: infoRes.status,
        error: infoRes.data?.message || `MetaApi HTTP ${infoRes.status} — בדוק Token, Account ID ו-Region (${safeRegion})`,
      };
    }
    const info = infoRes.data || {};
    const positions = Array.isArray(posRes.data) ? posRes.data : [];
    return {
      ok: true,
      provider: 'metaapi',
      accountInfo: {
        broker: info.broker || 'MT5 Prop Firm',
        server: info.server || '—',
        name: info.name || accountId,
        currency: info.currency || 'USD',
        balance: Number(info.balance || 0),
        equity: Number(info.equity || 0),
        margin: Number(info.margin || 0),
        freeMargin: Number(info.freeMargin || 0),
        leverage: Number(info.leverage || 0),
        openPositionsCount: positions.length,
        connectedAt: Date.now(),
      },
      positions: positions.slice(0, 20),
    };
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side || !order?.stopLoss) {
      return { ok: false, status: 400, error: 'פקודת נוסטרו חייבת לכלול סימול, כיוון (BUY/SELL) ו-Stop Loss קשיח' };
    }
    const actionType = String(order.side).toUpperCase() === 'SELL' ? 'ORDER_TYPE_SELL' : 'ORDER_TYPE_BUY';
    const tradePayload = {
      actionType,
      symbol: String(order.symbol),
      volume: Math.max(0.01, Number(order.volume) || 0.01),
      stopLoss: Number(order.stopLoss),
      takeProfit: order.takeProfit ? Number(order.takeProfit) : undefined,
      comment: String(order.comment || 'AltaCapital_Nostro').slice(0, 31),
    };
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        provider: 'metaapi',
        message: `בדיקת Dry-Run עברה בהצלחה — הפקודה מוכנה לשליחה ל-MT5 (${actionType} ${tradePayload.volume} ${tradePayload.symbol} · SL ${tradePayload.stopLoss})`,
        payloadPreview: tradePayload,
      };
    }
    const res = await fetchWithTimeout(`${base}/trade`, {
      method: 'POST',
      headers,
      body: JSON.stringify(tradePayload),
    });
    return {
      ok: res.ok,
      status: res.status,
      provider: 'metaapi',
      dryRun: false,
      brokerResponse: res.data,
      error: res.ok ? null : (res.data?.message || `MetaApi order failed HTTP ${res.status}`),
    };
  }

  if (action === 'close_all') {
    if (dryRun) {
      return { ok: true, dryRun: true, message: 'Dry-Run Kill-Switch: לא נסגרו פוזיציות אמיתיות (הפעל מצב חמוש לביצוע חי)' };
    }
    const posRes = await fetchWithTimeout(`${base}/positions`, { headers });
    const positions = Array.isArray(posRes.data) ? posRes.data : [];
    const closed = [];
    for (const p of positions) {
      const r = await fetchWithTimeout(`${base}/trade`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ actionType: 'POSITION_CLOSE_ID', positionId: p.id }),
      });
      closed.push({ id: p.id, symbol: p.symbol, ok: r.ok });
    }
    return { ok: true, provider: 'metaapi', closedCount: closed.length, closed };
  }

  return { ok: false, status: 400, error: 'Unsupported MetaApi action' };
}

async function handleWebhook(payload) {
  const { action, webhookUrl, webhookSecret, order, dryRun = true } = payload;
  if (!isSafeHttpsUrl(webhookUrl)) {
    return { ok: false, status: 400, error: 'כתובת Webhook חייבת להיות HTTPS חיצונית תקינה (TradersPost / PickMyTrade / PineConnector)' };
  }

  if (action === 'test') {
    const parsed = new URL(webhookUrl);
    return {
      ok: true,
      provider: 'webhook',
      accountInfo: {
        broker: parsed.hostname,
        server: 'HTTPS Webhook Bridge',
        currency: 'USD',
        connectedAt: Date.now(),
      },
      message: `כתובת ה-Webhook (${parsed.hostname}) תקינה ומוכנה לשליחת פקודות אוטומטיות.`,
    };
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side || !order?.stopLoss) {
      return { ok: false, status: 400, error: 'חובה לשלוח סימול, כיוון ו-Stop Loss בכל פקודת נוסטרו' };
    }
    const body = {
      ticker: String(order.symbol),
      action: String(order.side).toLowerCase() === 'sell' ? 'sell' : 'buy',
      quantityType: 'risk_dollar',
      riskAmount: Number(order.riskUsd || 500),
      stopLoss: { type: 'stop', price: Number(order.stopLoss) },
      takeProfit: order.takeProfit ? { type: 'limit', price: Number(order.takeProfit) } : undefined,
      source: 'AltaCapital_Nostro',
      timestamp: new Date().toISOString(),
      ...(webhookSecret ? { secret: String(webhookSecret) } : {}),
    };
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        provider: 'webhook',
        message: `Dry-Run Webhook עבר בהצלחה — הפקודה לא נשלחה לביצוע חי (${body.action.toUpperCase()} ${body.ticker})`,
        payloadPreview: body,
      };
    }
    const res = await fetchWithTimeout(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      ok: res.ok,
      status: res.status,
      provider: 'webhook',
      dryRun: false,
      brokerResponse: res.data,
      error: res.ok ? null : `Webhook HTTP ${res.status}`,
    };
  }

  if (action === 'close_all') {
    if (dryRun) {
      return { ok: true, dryRun: true, message: 'Dry-Run Kill-Switch: לא נשלחה פקודת exit ל-Webhook' };
    }
    const res = await fetchWithTimeout(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'exit', ticker: order?.symbol || 'ALL', source: 'AltaCapital_KillSwitch', ...(webhookSecret ? { secret: String(webhookSecret) } : {}) }),
    });
    return { ok: res.ok, status: res.status, provider: 'webhook', brokerResponse: res.data };
  }

  return { ok: false, status: 400, error: 'Unsupported webhook action' };
}

// Direct Tradovate REST API (Demo & Live) -> Topstep / Apex / Bulenox / Take Profit Trader Futures
async function handleTradovate(payload) {
  const { action, username, password, appId = 'AltaCapital', appVersion = '2.1', cid, sec, env = 'demo', accountId, order, dryRun = true } = payload;
  if (!username || !password) {
    return { ok: false, status: 400, error: 'נדרשים Tradovate Username ו-Password (וגם CID + API Secret לחיבור מלא)' };
  }
  const base = String(env).toLowerCase() === 'live'
    ? 'https://live.tradovateapi.com/v1'
    : 'https://demo.tradovateapi.com/v1';

  const authRes = await fetchWithTimeout(`${base}/auth/accesstokenrequest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      name: String(username).trim(),
      password: String(password),
      appId: String(appId),
      appVersion: String(appVersion),
      ...(cid ? { cid: Number(cid) || cid } : {}),
      ...(sec ? { sec: String(sec).trim() } : {}),
    }),
  });
  const token = authRes.data?.accessToken;
  if (!authRes.ok || !token) {
    return {
      ok: false,
      status: authRes.status || 401,
      error: authRes.data?.errorText || authRes.data?.p_ticket || 'התחברות Tradovate נכשלה — בדוק פרטי API והרשאת Demo/Live',
    };
  }
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' };
  const acctsRes = await fetchWithTimeout(`${base}/account/list`, { headers });
  const accts = Array.isArray(acctsRes.data) ? acctsRes.data : [];
  const acct = (accountId && accts.find((a) => String(a.id) === String(accountId) || a.name === accountId)) || accts[0];
  if (!acct) {
    return { ok: false, status: 404, error: 'לא נמצא חשבון Tradovate פעיל תחת המשתמש' };
  }

  if (action === 'test') {
    const snapRes = await fetchWithTimeout(`${base}/cashBalance/getcashbalancesnapshot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ accountId: acct.id }),
    });
    const snap = snapRes.data || {};
    return {
      ok: true,
      provider: 'tradovate',
      accountInfo: {
        broker: `Tradovate (${env === 'live' ? 'Live' : 'Demo'} · Topstep/Apex)`,
        server: base,
        accountId: String(acct.id),
        name: acct.name,
        currency: 'USD',
        balance: Number(snap.totalCashValue || snap.cashBalance || 0),
        equity: Number(snap.netLiq || snap.totalCashValue || 0),
        realizedPnL: Number(snap.realizedPnL || 0),
        openPnL: Number(snap.openPnL || 0),
        connectedAt: Date.now(),
      },
    };
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side || !order?.stopLoss) {
      return { ok: false, status: 400, error: 'פקודת נוסטרו ב-Tradovate חייבת לכלול סימול חוזה (כגון MNQ/MES), כיוון ו-Stop Loss קשיח' };
    }
    const act = String(order.side).toUpperCase() === 'SELL' ? 'Sell' : 'Buy';
    const qty = Math.max(1, Math.round(Number(order.quantity || order.volume) || 1));
    const orderBody = {
      accountSpec: acct.name,
      accountId: acct.id,
      action: act,
      symbol: String(order.symbol).toUpperCase(),
      orderQty: qty,
      orderType: 'Market',
      isAutomated: true,
    };
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        provider: 'tradovate',
        message: `Dry-Run Tradovate עבר בהצלחה — ${act} ${qty} ${orderBody.symbol} בחשבון ${acct.name} (SL ${order.stopLoss})`,
        payloadPreview: { ...orderBody, stopLoss: Number(order.stopLoss), takeProfit: order.takeProfit ? Number(order.takeProfit) : null },
      };
    }
    const res = await fetchWithTimeout(`${base}/order/placeorder`, {
      method: 'POST',
      headers,
      body: JSON.stringify(orderBody),
    });
    if (res.ok && Number(order.stopLoss) > 0) {
      await fetchWithTimeout(`${base}/order/placeorder`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          accountSpec: acct.name,
          accountId: acct.id,
          action: act === 'Buy' ? 'Sell' : 'Buy',
          symbol: orderBody.symbol,
          orderQty: qty,
          orderType: 'Stop',
          stopPrice: Number(order.stopLoss),
          isAutomated: true,
        }),
      }).catch(() => {});
    }
    return {
      ok: res.ok && !res.data?.errorText,
      status: res.status,
      provider: 'tradovate',
      dryRun: false,
      brokerResponse: res.data,
      error: res.data?.errorText || (res.ok ? null : `Tradovate HTTP ${res.status}`),
    };
  }

  if (action === 'close_all') {
    if (dryRun) {
      return { ok: true, dryRun: true, message: 'Dry-Run Kill-Switch: לא נסגרו חוזים חיים ב-Tradovate' };
    }
    const posRes = await fetchWithTimeout(`${base}/position/list`, { headers });
    const positions = (Array.isArray(posRes.data) ? posRes.data : []).filter((p) => p.accountId === acct.id && Number(p.netPos) !== 0);
    const closed = [];
    for (const p of positions) {
      const r = await fetchWithTimeout(`${base}/order/liquidateposition`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ accountId: acct.id, contractId: p.contractId, admin: false }),
      });
      closed.push({ contractId: p.contractId, ok: r.ok });
    }
    return { ok: true, provider: 'tradovate', closedCount: closed.length, closed };
  }

  return { ok: false, status: 400, error: 'Unsupported Tradovate action' };
}

export async function handlePropBridgeRequest(request, env = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: buildApiSecurityHeaders(request, env, 'POST, OPTIONS'),
    });
  }
  if (request.method !== 'POST') {
    return jsonRes({ ok: false, error: 'Method Not Allowed (use POST)' }, 405, request, env);
  }
  try {
    const payload = await request.json();
    const provider = String(payload?.provider || 'metaapi').toLowerCase();
    let result;
    if (provider === 'metaapi') {
      result = await handleMetaApi(payload);
    } else if (provider === 'webhook') {
      result = await handleWebhook(payload);
    } else if (provider === 'tradovate') {
      result = await handleTradovate(payload);
    } else {
      return jsonRes({ ok: false, error: `ספק חיבור לא נתמך: ${provider}` }, 400, request, env);
    }
    return jsonRes(result, result.ok ? 200 : (result.status || 400), request, env);
  } catch (err) {
    return jsonRes({ ok: false, error: err?.message || 'Bridge internal error' }, 500, request, env);
  }
}
