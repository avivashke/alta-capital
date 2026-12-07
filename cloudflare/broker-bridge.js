// Universal Regular Broker Live Bridge (Cloudflare Workers + Node 22 compatible)
// Handles authenticated connectivity tests & bracket/SL orders for:
//   - Alpaca Markets (Paper & Live REST v2 · US Stocks / ETFs)
//   - Bybit v5 (Testnet & Live HMAC-SHA256 · Crypto Spot/Linear)
//   - Binance (Testnet & Live HMAC-SHA256 · Crypto Spot)
// Never persists user credentials server-side; acts strictly as a stateless CORS-safe proxy.

import { buildApiSecurityHeaders } from './security.js';

function json(data, status = 200, request = null, env = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildApiSecurityHeaders(request, env, 'POST, OPTIONS'),
    },
  });
}

async function hmacSha256Hex(secret, payload) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function handleAlpaca(action, { apiKey, apiSecret, env = 'paper', order }) {
  if (!apiKey || !apiSecret) {
    return json({ ok: false, error: 'נדרש להזין Alpaca API Key ו-Secret Key' }, 400);
  }
  const base = env === 'live' ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets';
  const headers = {
    'APCA-API-KEY-ID': apiKey,
    'APCA-API-SECRET-KEY': apiSecret,
    'Content-Type': 'application/json',
  };

  if (action === 'test') {
    const r = await fetch(`${base}/v2/account`, { headers });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return json({ ok: false, error: data.message || `Alpaca HTTP ${r.status}` }, r.status);
    }
    return json({
      ok: true,
      accountInfo: {
        broker: 'Alpaca Markets',
        env,
        accountNumber: data.account_number,
        status: data.status,
        equity: Number(data.equity) || 0,
        cash: Number(data.cash) || 0,
        buyingPower: Number(data.buying_power) || 0,
        currency: data.currency || 'USD',
        connectedAt: Date.now(),
      },
    });
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side) return json({ ok: false, error: 'חסרים פרטי פקודה (symbol/side)' }, 400);
    const body = {
      symbol: String(order.symbol).toUpperCase(),
      qty: String(order.quantity || 1),
      side: String(order.side).toLowerCase() === 'sell' ? 'sell' : 'buy',
      type: 'market',
      time_in_force: 'day',
    };
    if (Number(order.stopLoss) > 0 && Number(order.takeProfit) > 0) {
      body.order_class = 'bracket';
      body.stop_loss = { stop_price: String(Number(order.stopLoss).toFixed(2)) };
      body.take_profit = { limit_price: String(Number(order.takeProfit).toFixed(2)) };
    }
    const r = await fetch(`${base}/v2/orders`, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return json({ ok: false, error: data.message || `Alpaca order HTTP ${r.status}` }, r.status);
    return json({ ok: true, orderId: data.id, message: `פקודת Alpaca התקבלה (${data.status})` });
  }

  return json({ ok: false, error: `פעולה לא נתמכת: ${action}` }, 400);
}

async function handleBybit(action, { apiKey, apiSecret, env = 'testnet', order }) {
  if (!apiKey || !apiSecret) {
    return json({ ok: false, error: 'נדרש להזין Bybit API Key ו-API Secret' }, 400);
  }
  const base = env === 'live' ? 'https://api.bybit.com' : 'https://api-testnet.bybit.com';
  const recvWindow = '5000';
  const ts = String(Date.now());

  if (action === 'test') {
    const query = 'accountType=UNIFIED';
    const sig = await hmacSha256Hex(apiSecret, `${ts}${apiKey}${recvWindow}${query}`);
    const r = await fetch(`${base}/v5/account/wallet-balance?${query}`, {
      headers: {
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-SIGN': sig,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
      },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.retCode !== 0) {
      return json({ ok: false, error: data.retMsg || `Bybit HTTP ${r.status}` }, 400);
    }
    const acct = data.result?.list?.[0] || {};
    return json({
      ok: true,
      accountInfo: {
        broker: 'Bybit',
        env,
        equity: Number(acct.totalEquity) || 0,
        cash: Number(acct.totalAvailableBalance) || 0,
        currency: 'USDT',
        connectedAt: Date.now(),
      },
    });
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side) return json({ ok: false, error: 'חסרים פרטי פקודה (symbol/side)' }, 400);
    const payload = {
      category: 'linear',
      symbol: String(order.symbol).toUpperCase(),
      side: String(order.side).toUpperCase() === 'SELL' ? 'Sell' : 'Buy',
      orderType: 'Market',
      qty: String(order.quantity || order.volume || '0.001'),
    };
    if (Number(order.stopLoss) > 0) payload.stopLoss = String(order.stopLoss);
    if (Number(order.takeProfit) > 0) payload.takeProfit = String(order.takeProfit);
    const bodyStr = JSON.stringify(payload);
    const sig = await hmacSha256Hex(apiSecret, `${ts}${apiKey}${recvWindow}${bodyStr}`);
    const r = await fetch(`${base}/v5/order/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-SIGN': sig,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
      },
      body: bodyStr,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.retCode !== 0) {
      return json({ ok: false, error: data.retMsg || `Bybit order HTTP ${r.status}` }, 400);
    }
    return json({ ok: true, orderId: data.result?.orderId, message: `פקודת Bybit נשלחה (${data.result?.orderId})` });
  }

  return json({ ok: false, error: `פעולה לא נתמכת: ${action}` }, 400);
}

async function handleBinance(action, { apiKey, apiSecret, env = 'testnet', order }) {
  if (!apiKey || !apiSecret) {
    return json({ ok: false, error: 'נדרש להזין Binance API Key ו-API Secret' }, 400);
  }
  const base = env === 'live' ? 'https://api.binance.com' : 'https://testnet.binance.vision';
  const ts = Date.now();

  if (action === 'test') {
    const query = `timestamp=${ts}&recvWindow=5000`;
    const sig = await hmacSha256Hex(apiSecret, query);
    const r = await fetch(`${base}/api/v3/account?${query}&signature=${sig}`, {
      headers: { 'X-MBX-APIKEY': apiKey },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.code) {
      return json({ ok: false, error: data.msg || `Binance HTTP ${r.status}` }, 400);
    }
    const usdt = (data.balances || []).find((b) => b.asset === 'USDT');
    return json({
      ok: true,
      accountInfo: {
        broker: 'Binance',
        env,
        canTrade: !!data.canTrade,
        cash: Number(usdt?.free) || 0,
        currency: 'USDT',
        connectedAt: Date.now(),
      },
    });
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side) return json({ ok: false, error: 'חסרים פרטי פקודה (symbol/side)' }, 400);
    const params = new URLSearchParams({
      symbol: String(order.symbol).toUpperCase(),
      side: String(order.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
      type: 'MARKET',
      quantity: String(order.quantity || order.volume || '0.001'),
      timestamp: String(ts),
      recvWindow: '5000',
    });
    const sig = await hmacSha256Hex(apiSecret, params.toString());
    const r = await fetch(`${base}/api/v3/order?${params.toString()}&signature=${sig}`, {
      method: 'POST',
      headers: { 'X-MBX-APIKEY': apiKey },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.code) {
      return json({ ok: false, error: data.msg || `Binance order HTTP ${r.status}` }, 400);
    }
    return json({ ok: true, orderId: data.orderId, message: `פקודת Binance בוצעה (${data.status})` });
  }

  return json({ ok: false, error: `פעולה לא נתמכת: ${action}` }, 400);
}

// Interactive Brokers US — Client Portal Gateway Web API v1 (Paper & Live)
// Connects to local Client Portal Gateway (https://127.0.0.1:5000 via Base Server)
// or a user-hosted HTTPS tunnel URL (e.g. Cloudflare Tunnel -> local IBKR Gateway).
async function handleInteractiveBrokers(action, { gatewayUrl, ibHost, ibPort, accountId = '', order, dryRun = true }) {
  const rawBase = String(gatewayUrl || '').trim()
    || `https://${String(ibHost || '127.0.0.1').trim()}:${Number(ibPort) || 5000}`;
  const base = rawBase.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) {
    return json({ ok: false, error: 'כתובת IBKR Client Portal Gateway אינה תקינה (לדוגמה https://127.0.0.1:5000)' }, 400);
  }
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'AltaCapital/2.1' };

  const ibFetch = async (path, opts = {}) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const r = await fetch(`${base}${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) }, signal: ctrl.signal });
      const data = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, data };
    } finally {
      clearTimeout(timer);
    }
  };

  if (action === 'test') {
    const authRes = await ibFetch('/v1/api/iserver/auth/status', { method: 'POST', body: '{}' });
    if (!authRes.ok || !authRes.data?.authenticated) {
      return json({
        ok: false,
        error: `IBKR Client Portal Gateway לא מאומת ב-${base} (הפעל Client Portal Gateway והתחבר ב-https://localhost:5000)`,
      }, 400);
    }
    const acctsRes = await ibFetch('/v1/api/portfolio/accounts');
    const list = Array.isArray(acctsRes.data) ? acctsRes.data : [];
    const chosen = (accountId && list.find((a) => (a.accountId || a.id) === accountId)) || list[0] || {};
    const acctId = chosen.accountId || chosen.id || accountId || '';
    let summary = {};
    if (acctId) {
      const sumRes = await ibFetch(`/v1/api/portfolio/${encodeURIComponent(acctId)}/summary`);
      if (sumRes.ok && sumRes.data) summary = sumRes.data;
    }
    return json({
      ok: true,
      accountInfo: {
        broker: 'Interactive Brokers US',
        env: /^DU/i.test(acctId) ? 'paper' : 'live',
        accountId: acctId,
        server: base,
        equity: Number(summary?.netliquidation?.amount) || 0,
        cash: Number(summary?.totalcashvalue?.amount) || 0,
        buyingPower: Number(summary?.buyingpower?.amount) || 0,
        currency: summary?.netliquidation?.currency || chosen.currency || 'USD',
        connectedAt: Date.now(),
      },
    });
  }

  if (action === 'order') {
    if (!order?.symbol || !order?.side) {
      return json({ ok: false, error: 'חסרים פרטי פקודה ל-IBKR (symbol/side)' }, 400);
    }
    if (!accountId) {
      return json({ ok: false, error: 'חסר IBKR Account ID (לדוגמה DU1234567 לחשבון Paper או U... לחשבון אמיתי)' }, 400);
    }
    const sym = String(order.symbol).toUpperCase().replace(/USDT$/, '');
    const side = String(order.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
    const quantity = Math.max(1, Number(order.quantity) || 1);

    if (dryRun) {
      return json({
        ok: true,
        dryRun: true,
        message: `Dry-Run IBKR US עבר בהצלחה — ${side} ${quantity} ${sym} בחשבון ${accountId} (SL: ${order.stopLoss ?? '—'})`,
        payloadPreview: { accountId, symbol: sym, side, quantity, orderType: order.price ? 'LMT' : 'MKT', stopLoss: order.stopLoss || null, takeProfit: order.takeProfit || null },
      });
    }

    let conid = Number(order.conid) || 0;
    if (!conid) {
      const searchRes = await ibFetch(`/v1/api/iserver/secdef/search?symbol=${encodeURIComponent(sym)}&name=false&secType=STK`);
      const first = Array.isArray(searchRes.data) ? searchRes.data[0] : null;
      conid = Number(first?.conid) || 0;
      if (!conid) return json({ ok: false, error: `לא נמצא conid ב-IBKR עבור ${sym}` }, 400);
    }

    const cOID = `alta_${Date.now()}`;
    const orders = [{
      acctId: accountId,
      conid,
      cOID,
      orderType: Number(order.price) > 0 ? 'LMT' : 'MKT',
      price: Number(order.price) > 0 ? Number(order.price) : undefined,
      side,
      tif: 'DAY',
      quantity,
    }];
    if (Number(order.stopLoss) > 0) {
      orders.push({
        acctId: accountId,
        conid,
        parentId: cOID,
        orderType: 'STP',
        price: Number(order.stopLoss),
        side: side === 'BUY' ? 'SELL' : 'BUY',
        tif: 'GTC',
        quantity,
      });
    }
    const placeRes = await ibFetch(`/v1/api/iserver/account/${encodeURIComponent(accountId)}/orders`, {
      method: 'POST',
      body: JSON.stringify({ orders }),
    });
    if (!placeRes.ok) {
      return json({ ok: false, error: placeRes.data?.error || `IBKR order HTTP ${placeRes.status}` }, placeRes.status);
    }
    const firstReply = Array.isArray(placeRes.data) ? placeRes.data[0] : placeRes.data;
    if (firstReply?.id && firstReply?.message) {
      const confirmRes = await ibFetch(`/v1/api/iserver/reply/${encodeURIComponent(firstReply.id)}`, {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      });
      const confirmed = Array.isArray(confirmRes.data) ? confirmRes.data[0] : confirmRes.data;
      return json({ ok: confirmRes.ok, orderId: confirmed?.order_id || firstReply.id, message: `פקודת IBKR US אושרה (${confirmed?.order_status || 'Submitted'})` });
    }
    return json({ ok: true, orderId: firstReply?.order_id || cOID, message: `פקודת IBKR US נשלחה (${firstReply?.order_status || 'Submitted'})` });
  }

  return json({ ok: false, error: `פעולת IBKR לא נתמכת: ${action}` }, 400);
}

export async function handleBrokerBridgeRequest(request, env = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildApiSecurityHeaders(request, env, 'POST, OPTIONS') });
  }
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405, request, env);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'גוף JSON לא תקין' }, 400, request, env);
  }

  const { action = 'test', brokerId } = body || {};
  try {
    let resp;
    if (brokerId === 'alpaca') resp = await handleAlpaca(action, body);
    else if (brokerId === 'bybit') resp = await handleBybit(action, body);
    else if (brokerId === 'binance') resp = await handleBinance(action, body);
    else if (brokerId === 'interactivebrokers') resp = await handleInteractiveBrokers(action, body);
    else return json({ ok: false, error: `ברוקר לא נתמך בגשר זה: ${brokerId}` }, 400, request, env);

    const headers = new Headers(resp.headers);
    for (const [k, v] of Object.entries(buildApiSecurityHeaders(request, env, 'POST, OPTIONS'))) {
      headers.set(k, v);
    }
    return new Response(resp.body, { status: resp.status, headers });
  } catch (err) {
    return json({ ok: false, error: err?.message || 'שגיאת רשת מול הברוקר' }, 502, request, env);
  }
}
