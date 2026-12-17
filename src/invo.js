// Copy-trading rooms: state, subscriptions and mirror bookkeeping.
//
// Live data comes from OKX's public copy-trading API (via src/traders.js):
// real lead traders, their live positions and their closed-trade history.
// Nothing in this module invents performance numbers.

import { store } from './store.js';

const TRADER_CODE_RE = /^[A-Za-z0-9]{6,40}$/;

const DEFAULT_COPY_STATE = {
  source: 'okx',
  mirrorEnabled: true,
  maxRiskPerTradeUsd: 250,
  maxOpenMirrors: 30,
  activeSubscriptions: [],
  mirrors: {},
  replicatedTrades: [],
  lastMirrorAt: null,
  lastMirrorError: null,
  copyBrain: {
    enabled: true,
    minRoiPct: 10,
    minWinRatePct: 55,
    minLeadDays: 30,
    minPnlUsd: 1000,
    maxPromoted: 10,
    promoted: [],
    lastRunAt: null,
    lastSummary: null,
    connectToRealPortfolio: false,
  },
  updatedAt: null,
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function isTraderCode(value) {
  return typeof value === 'string' && TRADER_CODE_RE.test(value);
}

export function getInvoState() {
  let s = store.state.invoState;
  if (!s || typeof s !== 'object') {
    s = clone(DEFAULT_COPY_STATE);
    store.state.invoState = s;
    store.save();
    return s;
  }

  let changed = false;
  for (const [key, value] of Object.entries(DEFAULT_COPY_STATE)) {
    if (!(key in s)) {
      s[key] = clone(value);
      changed = true;
    }
  }

  // Drop subscriptions / mirrored rows left over from the old demo data (fictional ids).
  const subs = (Array.isArray(s.activeSubscriptions) ? s.activeSubscriptions : []).filter(isTraderCode);
  if (subs.length !== (s.activeSubscriptions || []).length) {
    s.activeSubscriptions = subs;
    changed = true;
  }
  const trades = (Array.isArray(s.replicatedTrades) ? s.replicatedTrades : [])
    .filter((t) => t && isTraderCode(t.traderCode) && (t.action === 'OPEN' || t.action === 'CLOSE'));
  if (trades.length !== (s.replicatedTrades || []).length) {
    s.replicatedTrades = trades;
    changed = true;
  }
  if (s.mirrors && typeof s.mirrors === 'object') {
    const clean = {};
    for (const [key, mirror] of Object.entries(s.mirrors)) {
      if (mirror && isTraderCode(mirror.traderCode) && mirror.instId && mirror.symbol) clean[key] = mirror;
    }
    if (Object.keys(clean).length !== Object.keys(s.mirrors).length) {
      s.mirrors = clean;
      changed = true;
    }
  }

  if (changed) store.save();
  return s;
}

export function updateInvoState(patch) {
  const current = getInvoState();
  store.state.invoState = { ...current, ...patch, updatedAt: Date.now() };
  store.save(true);
  return store.state.invoState;
}

export function isCopied(traderId) {
  return (getInvoState().activeSubscriptions || []).includes(traderId);
}

export function toggleCopyTrader(traderId) {
  if (!isTraderCode(traderId)) return false;
  const s = getInvoState();
  const list = new Set(s.activeSubscriptions || []);
  if (list.has(traderId)) list.delete(traderId);
  else list.add(traderId);
  updateInvoState({ activeSubscriptions: Array.from(list) });
  return list.has(traderId);
}

export function mirroredPositions() {
  const mirrors = getInvoState().mirrors || {};
  return Object.values(mirrors);
}
