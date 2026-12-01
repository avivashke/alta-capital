// Multi-Broker Router & Connection Manager
// Routes different parts of the Alta Capital system to their designated broker accounts:
//   1. Nostro (Prop-Firm) → Lucid Trading (via MetaApi)
//   2. Regular Trading Bots (Swing) → Interactive Brokers (via TWS API)
//   3. Long-Term Portfolio Manager → Dedicated long-term investment account
//
// Each broker connection is isolated with its own credentials, risk rules, and order routing.

import { store } from './store.js';
import { scheduleDatabasePush } from './db.js';

// Broker type definitions
export const BROKER_TYPES = {
  lucidtrading: {
    id: 'lucidtrading',
    name: 'Lucid Trading',
    category: 'nostro',
    description: 'Prop-Firm challenge account (2-Step evaluation)',
    connector: 'metaapi',
    supportedKinds: ['crypto', 'etf', 'commodity', 'forex', 'stock'],
    riskProfile: 'prop-firm',
    maxRiskPerTrade: 0.0055,
    maxDailyLossPct: 5,
    maxTotalDdPct: 10,
    profitSplitPct: 90,
    payoutCycleDays: 14,
  },
  interactivebrokers: {
    id: 'interactivebrokers',
    name: 'Interactive Brokers',
    category: 'swing-trading',
    description: 'Live swing trading account for regular trading bots',
    connector: 'tws-api',
    supportedKinds: ['etf', 'stock', 'commodity', 'forex'],
    riskProfile: 'swing',
    maxRiskPerTrade: 0.01,
    maxDailyLossPct: 3,
    maxTotalDdPct: 8,
    profitSplitPct: 100,
    payoutCycleDays: 0,
  },
  longterm: {
    id: 'longterm',
    name: 'Long-Term Portfolio',
    category: 'portfolio',
    description: 'Long-term investment portfolio management',
    connector: 'paper',
    supportedKinds: ['etf', 'stock'],
    riskProfile: 'long-term',
    maxRiskPerTrade: 0.02,
    maxDailyLossPct: 5,
    maxTotalDdPct: 15,
    profitSplitPct: 100,
    payoutCycleDays: 0,
  },
};

// Broker connection state
export function ensureBrokerRouterState(state = store.state) {
  if (!state.brokerRouter || typeof state.brokerRouter !== 'object') {
    state.brokerRouter = {
      connections: {
        lucidtrading: { connected: false, armed: false, dryRun: true, lastConnectedAt: null, lastError: null, accountInfo: null, orderLog: [] },
        interactivebrokers: { connected: false, armed: false, dryRun: true, lastConnectedAt: null, lastError: null, accountInfo: null, orderLog: [] },
        longterm: { connected: false, armed: false, dryRun: true, lastConnectedAt: null, lastError: null, accountInfo: null, orderLog: [] },
      },
      routing: {
        // Maps bot ID prefix → broker type
        nostro: 'lucidtrading',
        swing: 'interactivebrokers',
        portfolio: 'longterm',
      },
      updatedAt: Date.now(),
    };
  }
  // Ensure all connection keys exist
  for (const key of Object.keys(BROKER_TYPES)) {
    if (!state.brokerRouter.connections[key]) {
      state.brokerRouter.connections[key] = { connected: false, armed: false, dryRun: true, lastConnectedAt: null, lastError: null, accountInfo: null, orderLog: [] };
    }
    if (!Array.isArray(state.brokerRouter.connections[key].orderLog)) {
      state.brokerRouter.connections[key].orderLog = [];
    }
  }
  return state.brokerRouter;
}

// Get broker profile by ID
export function getBrokerProfile(brokerId) {
  return BROKER_TYPES[brokerId] || null;
}

// Get all broker profiles
export function getAllBrokerProfiles() {
  return Object.values(BROKER_TYPES);
}

// Route a bot to its designated broker
export function routeBotToBroker(bot, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const botId = String(bot?.id || '').toLowerCase();
  let brokerId = null;

  // Routing logic based on bot type
  if (botId.includes('nostro') || botId.includes('prop')) {
    brokerId = router.routing.nostro;
  } else if (botId.includes('swing') || bot.kind === 'swing') {
    brokerId = router.routing.swing;
  } else if (botId.includes('portfolio') || botId.includes('longterm') || botId.includes('invest')) {
    brokerId = router.routing.portfolio;
  } else {
    // Default: swing trading for regular bots
    brokerId = router.routing.swing;
  }

  return {
    brokerId,
    broker: BROKER_TYPES[brokerId] || null,
    connection: router.connections[brokerId] || null,
  };
}

// Connect to a broker
export async function connectBroker(brokerId, credentials = {}, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  const profile = BROKER_TYPES[brokerId];
  if (!conn || !profile) {
    return { ok: false, error: `Unknown broker: ${brokerId}` };
  }

  try {
    // For Lucid Trading: use MetaApi
    if (brokerId === 'lucidtrading') {
      const res = await fetch('/api/prop-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          provider: 'metaapi',
          token: credentials.token || conn.metaApiToken || '',
          accountId: credentials.accountId || conn.metaApiAccountId || '',
          region: credentials.region || conn.metaApiRegion || 'london',
        }),
      }).then(r => r.json()).catch(e => ({ ok: false, error: e.message }));

      if (res.ok) {
        conn.connected = true;
        conn.lastConnectedAt = Date.now();
        conn.lastError = null;
        conn.accountInfo = res.accountInfo || conn.accountInfo;
        store.log('ok', `ברוקר ${profile.name}`, `חיבור אומת בהצלחה (${profile.connector})`);
      } else {
        conn.connected = false;
        conn.lastError = res.error || 'החיבור נכשל';
        store.log('warn', `ברוקר ${profile.name}`, `בדיקת חיבור נכשלה: ${conn.lastError}`);
      }
    }
    // For Interactive Brokers: use TWS API (paper/live)
    else if (brokerId === 'interactivebrokers') {
      // IB connection is typically via TWS/Gateway on localhost
      const host = credentials.host || '127.0.0.1';
      const port = credentials.port || 7497; // 7497 = paper, 7496 = live
      try {
        const res = await fetch(`http://${host}:${port}/v1/api/iserver/auth/status`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        }).then(r => r.json()).catch(() => ({ authenticated: false }));

        if (res.authenticated) {
          conn.connected = true;
          conn.lastConnectedAt = Date.now();
          conn.lastError = null;
          conn.accountInfo = {
            broker: 'Interactive Brokers',
            server: `${host}:${port}`,
            currency: 'USD',
            connectedAt: Date.now(),
          };
          store.log('ok', `ברוקר ${profile.name}`, `חובר בהצלחה ל-TWS (${host}:${port})`);
        } else {
          conn.connected = false;
          conn.lastError = 'TWS לא מחובר או לא מאומת — ודא ש-TWS/Gateway פועל';
          store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
        }
      } catch (e) {
        conn.connected = false;
        conn.lastError = `שגיאת חיבור ל-TWS: ${e.message}`;
        store.log('warn', `ברוקר ${profile.name}`, conn.lastError);
      }
    }
    // For Long-Term Portfolio: paper trading (no external broker)
    else if (brokerId === 'longterm') {
      conn.connected = true;
      conn.lastConnectedAt = Date.now();
      conn.lastError = null;
      conn.accountInfo = {
        broker: 'Internal Paper Portfolio',
        server: 'Local',
        currency: 'USD',
        connectedAt: Date.now(),
      };
      store.log('ok', `ברוקר ${profile.name}`, 'תיק ארוך-טווח אופ svensk פועל');
    }

    store.save(true);
    scheduleDatabasePush(1000);
    return { ok: conn.connected, connection: conn };
  } catch (err) {
    conn.connected = false;
    conn.lastError = err.message;
    store.save(true);
    return { ok: false, error: err.message };
  }
}

// Dispatch order to the appropriate broker
export async function dispatchOrderToBroker(brokerId, order, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  const profile = BROKER_TYPES[brokerId];
  if (!conn || !profile) {
    return { ok: false, error: `Unknown broker: ${brokerId}` };
  }

  if (!conn.connected) {
    return { ok: false, error: `${profile.name} לא מחובר — חבר תחילה` };
  }

  const isDryRun = !conn.armed;
  const entry = {
    id: `ord_${Date.now().toString(36)}`,
    at: Date.now(),
    brokerId,
    brokerName: profile.name,
    symbol: order.symbol,
    side: order.side,
    dryRun: isDryRun,
  };

  try {
    if (brokerId === 'lucidtrading') {
      // Route through prop-bridge MetaApi
      const res = await fetch('/api/prop-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'order',
          provider: 'metaapi',
          token: conn.metaApiToken || '',
          accountId: conn.metaApiAccountId || '',
          region: conn.metaApiRegion || 'london',
          dryRun: isDryRun,
          order: {
            symbol: order.symbol,
            side: order.side,
            volume: order.volume || 0.01,
            stopLoss: order.stopLoss,
            takeProfit: order.takeProfit,
            comment: `Alta_${order.botId || 'Bot'}`,
          },
        }),
      }).then(r => r.json()).catch(e => ({ ok: false, error: e.message }));

      entry.ok = !!res.ok;
      entry.message = res.message || res.error || (res.ok ? 'נשלח' : 'נכשל');
      conn.orderLog.unshift(entry);
      if (conn.orderLog.length > 40) conn.orderLog.length = 40;
      store.save(true);
      scheduleDatabasePush(1000);
      return { ...res, logEntry: entry };
    }

    if (brokerId === 'interactivebrokers') {
      // IB order via TWS API
      const host = conn.ibHost || '127.0.0.1';
      const port = conn.ibPort || 7497;
      if (isDryRun) {
        entry.ok = true;
        entry.message = `Dry-Run: פקודה מוכנה לשליחה ל-IB (${order.side} ${order.symbol})`;
        conn.orderLog.unshift(entry);
        store.save(true);
        return { ok: true, dryRun: true, message: entry.message, logEntry: entry };
      }
      // Live order (requires armed state)
      try {
        const res = await fetch(`http://${host}:${port}/v1/api/iserver/account/${conn.accountInfo?.accountId || ''}/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orders: [{
              conid: order.conid,
              orderType: 'LMT',
              side: order.side === 'BUY' ? 'BUY' : 'SELL',
              quantity: order.quantity || 1,
              price: order.price,
              tif: 'DAY',
            }],
          }),
        }).then(r => r.json()).catch(e => ({ ok: false, error: e.message }));

        entry.ok = !!res?.order_id;
        entry.message = res?.order_id ? 'פקודה נשלחה ל-IB' : (res?.error || 'נכשל');
        conn.orderLog.unshift(entry);
        if (conn.orderLog.length > 40) conn.orderLog.length = 40;
        store.save(true);
        scheduleDatabasePush(1000);
        return { ok: entry.ok, message: entry.message, logEntry: entry };
      } catch (e) {
        entry.ok = false;
        entry.message = `שגיאת IB: ${e.message}`;
        conn.orderLog.unshift(entry);
        store.save(true);
        return { ok: false, error: e.message, logEntry: entry };
      }
    }

    if (brokerId === 'longterm') {
      // Long-term portfolio: paper trading only, no external broker
      entry.ok = true;
      entry.message = isDryRun
        ? `Dry-Run: פקודה ארוכת-טווח מוכנה (${order.side} ${order.symbol})`
        : `פקודת רכישה ארוכת-טווח בוצעה (${order.side} ${order.symbol})`;
      conn.orderLog.unshift(entry);
      if (conn.orderLog.length > 40) conn.orderLog.length = 40;
      store.save(true);
      scheduleDatabasePush(1000);
      return { ok: true, dryRun: isDryRun, message: entry.message, logEntry: entry };
    }

    return { ok: false, error: `Broker ${brokerId} not implemented` };
  } catch (err) {
    entry.ok = false;
    entry.message = err.message;
    conn.orderLog.unshift(entry);
    store.save(true);
    return { ok: false, error: err.message, logEntry: entry };
  }
}

// Get broker connection status
export function getBrokerStatus(brokerId, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  const profile = BROKER_TYPES[brokerId];
  if (!conn || !profile) return null;
  return {
    ...profile,
    ...conn,
    orderCount: conn.orderLog.length,
  };
}

// Get all broker statuses
export function getAllBrokerStatuses(state = store.state) {
  const router = ensureBrokerRouterState(state);
  return Object.keys(BROKER_TYPES).map(id => ({
    id,
    ...BROKER_TYPES[id],
    ...router.connections[id],
    orderCount: router.connections[id]?.orderLog?.length || 0,
  }));
}

// Arm/disarm a broker connection
export function setBrokerArmed(brokerId, armed, state = store.state) {
  const router = ensureBrokerRouterState(state);
  const conn = router.connections[brokerId];
  if (!conn) return false;
  conn.armed = !!armed;
  conn.dryRun = !armed;
  store.save(true);
  scheduleDatabasePush(1000);
  store.log(armed ? 'warn' : 'info', 'ברוקר', `${BROKER_TYPES[brokerId]?.name || brokerId} ${armed ? 'חמוש (LIVE)' : 'Dry-Run'}`);
  return true;
}
