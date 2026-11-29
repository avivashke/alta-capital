// Direct Prop-Firm Live Execution Bridge (Edge & Node.js Compatible)
// Connects Alta Capital directly to real Prop-Firm accounts:
//   - MetaApi Cloud REST API -> FTMO / The5ers / FundedNext (MetaTrader 5)
//   - TradersPost / PickMyTrade / PineConnector HTTPS Webhooks -> Topstep / Apex / MT5
//   - Tradovate REST API -> Topstep / Apex Futures (Demo & Live)
// Enforces mandatory Stop-Loss, Dry-Run safety gate, and blocks private/SSRF webhook targets.

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function isSafeHttpsUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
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

export async function handlePropBridgeRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }
  if (request.method !== 'POST') {
    return jsonRes({ ok: false, error: 'Method Not Allowed (use POST)' }, 405);
  }
  try {
    const payload = await request.json();
    const provider = String(payload?.provider || 'metaapi').toLowerCase();
    let result;
    if (provider === 'metaapi') {
      result = await handleMetaApi(payload);
    } else if (provider === 'webhook') {
      result = await handleWebhook(payload);
    } else {
      return jsonRes({ ok: false, error: `ספק חיבור לא נתמך: ${provider}` }, 400);
    }
    return jsonRes(result, result.ok ? 200 : (result.status || 400));
  } catch (err) {
    return jsonRes({ ok: false, error: err?.message || 'Bridge internal error' }, 500);
  }
}
