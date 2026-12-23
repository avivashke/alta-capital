// Honest WhatsApp feed state (pre-registered 2026-12-23).
// Shows LIVE only when the session is logged in and the last scan read at least 1 message.
import fs from 'node:fs';
import path from 'node:path';

export const FEED_STATE_PATH = path.join(process.cwd(), 'data', 'whatsapp_feed_state.json');

function defaultState() {
  return {
    state: 'UNKNOWN',
    loggedIn: false,
    disconnectedSince: null,
    feedLiveSince: null,
    lastScanAt: null,
    lastMessageCount: null,
    lastMessageAt: null,
    groupName: null,
    updatedAt: null,
  };
}

export function readFeedState(filePath = FEED_STATE_PATH) {
  try {
    if (fs.existsSync(filePath)) {
      return { ...defaultState(), ...JSON.parse(fs.readFileSync(filePath, 'utf8')) };
    }
  } catch { /* fall through */ }
  return defaultState();
}

export function writeFeedState(state, filePath = FEED_STATE_PATH) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  return state;
}

// Pure state transition. prev = current state, input = result of this scan/login check.
export function computeFeedState(prev = {}, { loggedIn = false, messageCount = null, lastMessageAtMs = null, now = Date.now(), loggedInAt = null, groupName = null } = {}) {
  const base = { ...defaultState(), ...prev };
  const iso = (ms) => new Date(ms).toISOString();
  if (!loggedIn) {
    return {
      ...base,
      state: 'DISCONNECTED',
      loggedIn: false,
      disconnectedSince: base.disconnectedSince || (loggedInAt ? new Date(loggedInAt).toISOString() : iso(now)),
      feedLiveSince: null,
      groupName: groupName || base.groupName || null,
      updatedAt: iso(now),
    };
  }
  const count = Number(messageCount) || 0;
  if (count > 0) {
    const wasLive = base.state === 'LIVE' && base.feedLiveSince;
    return {
      ...base,
      state: 'LIVE',
      loggedIn: true,
      disconnectedSince: null,
      feedLiveSince: wasLive ? base.feedLiveSince : iso(now),
      lastScanAt: iso(now),
      lastMessageCount: count,
      lastMessageAt: lastMessageAtMs != null ? iso(lastMessageAtMs) : base.lastMessageAt || null,
      groupName: groupName || base.groupName || null,
      updatedAt: iso(now),
    };
  }
  return {
    ...base,
    state: 'NO_MESSAGES',
    loggedIn: true,
    feedLiveSince: base.feedLiveSince || null,
    lastScanAt: iso(now),
    lastMessageCount: 0,
    groupName: groupName || base.groupName || null,
    updatedAt: iso(now),
  };
}

// Plain words for the scanner output and the Gann UI.
export function feedStateText(fsState = {}) {
  const s = { ...defaultState(), ...fsState };
  const day = (iso) => (iso ? String(iso).slice(0, 10) : 'unknown');
  if (s.state === 'LIVE') return `feed live since ${day(s.feedLiveSince)}`;
  if (s.state === 'DISCONNECTED') return `feed disconnected since ${day(s.disconnectedSince)}`;
  if (s.state === 'NO_MESSAGES') return `scan read 0 messages at ${s.lastScanAt || 'unknown time'}`;
  return 'feed state unknown: no scan yet';
}

export function isFeedLive(fsState = {}) {
  return fsState && fsState.state === 'LIVE' && !!fsState.feedLiveSince;
}
