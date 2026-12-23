// WhatsApp VIP signal candidates (paper only, pre-registered 2026-12-23).
// Rules live in reports/gann-whatsapp-vip-preregistration-2026-12-23.md.
// A candidate is a stored message from יגאל or שמחה. A candidate is not a trade.
import crypto from 'node:crypto';
import path from 'node:path';

export const VIP_AUTHORS = Object.freeze(['יגאל', 'שמחה']);
export const TRADABLE_SYMBOLS = Object.freeze(['BTCUSDT', 'ETHUSDT']);
export const VIP_SIGNALS_TABLE = 'whatsapp_vip_signals';

// Exact author match only. A VIP name inside the message text does not count.
export function isVipAuthor(author) {
  const norm = String(author || '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufe0f]/g, '')
    .trim();
  return VIP_AUTHORS.includes(norm);
}

const SYMBOL_PATTERNS = [
  { symbol: 'BTCUSDT', re: /(?:\$?BTC(?:USDT|USD)?\b|\bBITCOIN\b|ביטקוין|\bביט\b)/i },
  { symbol: 'ETHUSDT', re: /(?:\$?ETH(?:USDT|USD)?\b|\bETHEREUM\b|אתריום|איתריום)/i },
];

export function detectCryptoSymbol(text) {
  const src = String(text || '');
  for (const { symbol, re } of SYMBOL_PATTERNS) {
    if (re.test(src)) return symbol;
  }
  return null;
}

const LONG_RE = /(?:לונג|\blong\b|קנייה|לקנות|\bbuy\b)/i;
const SHORT_RE = /(?:שורט|\bshort\b|מכירה|למכור|\bsell\b)/i;

export function detectDirection(text) {
  const src = String(text || '');
  const isLong = LONG_RE.test(src);
  const isShort = SHORT_RE.test(src);
  if (isLong && isShort) return null;
  if (isLong) return 'long';
  if (isShort) return 'short';
  return null;
}

const NUM = '(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)(k)?';
const LEVEL_RES = [
  { role: 'stop', re: new RegExp(`(?:סטופ(?:\\s*לוס)?|\\bsl\\b|stop(?:\\s*loss)?|ביטול|invalidation)\\s*[:=\\-–@]?\\s*\\$?${NUM}(?![\\d°])`, 'gi') },
  { role: 'target', re: new RegExp(`(?:יעד(?:\\s*ראשון|\\s*שני|\\s*שלישי|\\s*\\d)?|\\btp\\s*\\d?|target(?:\\s*\\d)?)\\s*[:=\\-–@]?\\s*\\$?${NUM}(?![\\d°])`, 'gi') },
  { role: 'entry', re: new RegExp(`(?:כניסה|\\bentry\\b|(?:קנייה|שורט|לונג)\\s*ב-?)\\s*[:=\\-–@]?\\s*\\$?${NUM}(?![\\d°])`, 'gi') },
];

export function extractVipLevels(text) {
  const src = String(text || '');
  const out = { entry: null, stop: null, targets: [] };
  const seenTargets = new Set();
  for (const { role, re } of LEVEL_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      const raw = String(m[1] || '').replace(/,/g, '');
      let price = Number(raw);
      if (/^k$/i.test(m[2] || '')) price *= 1000;
      if (!Number.isFinite(price) || price <= 0 || price > 10_000_000) continue;
      if (role === 'stop' && out.stop == null) out.stop = price;
      if (role === 'entry' && out.entry == null) out.entry = price;
      if (role === 'target' && !seenTargets.has(price)) {
        seenTargets.add(price);
        out.targets.push(price);
      }
    }
  }
  return out;
}

// Parse the message time as the group shows it. Falls back to the scan date for time-only stamps.
export function parseMessageTimestamp(raw, refMs = Date.now()) {
  const s = String(raw || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!s) return null;
  const dateM = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (dateM) {
    let day = Number(dateM[1]);
    let month = Number(dateM[2]);
    let year = Number(dateM[3]);
    if (year < 100) year += 2000;
    const timeM = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    let hour = 0;
    let minute = 0;
    if (timeM) {
      hour = Number(timeM[1]);
      minute = Number(timeM[2]);
      const ampm = String(timeM[4] || '').toUpperCase();
      if (ampm === 'PM' && hour < 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const ms = Date.UTC(year, month - 1, day, hour, minute);
    return Number.isFinite(ms) ? ms : null;
  }
  const timeOnly = s.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (timeOnly) {
    let hour = Number(timeOnly[1]);
    const minute = Number(timeOnly[2]);
    const ampm = String(timeOnly[3] || '').toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) return null;
    const ref = new Date(refMs);
    let ms = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate(), hour, minute);
    // A time later than the scan clock means the message came the day before.
    if (ms > refMs + 60 * 60 * 1000) ms -= 24 * 60 * 60 * 1000;
    return ms;
  }
  return null;
}

export function buildDedupKey({ author, timestampRaw, text }) {
  const sig = `${String(author || '').trim()}|${String(timestampRaw || '').trim()}|${String(text || '').trim().slice(0, 80)}`;
  return crypto.createHash('sha1').update(sig).digest('hex').slice(0, 32);
}

// Turn parsed group messages into candidate rows. Messages that are not from a VIP author are dropped.
export function buildVipSignalCandidates(messages = [], { scanAt = Date.now(), groupName = '' } = {}) {
  const rows = [];
  for (const msg of Array.isArray(messages) ? messages : []) {
    const author = String(msg.author || '').trim();
    if (!isVipAuthor(author)) continue;
    const text = String(msg.text || '').trim();
    if (!text) continue;
    const timestampRaw = String(msg.timestampRaw || '').trim();
    const symbol = detectCryptoSymbol(text);
    const direction = detectDirection(text);
    const levels = extractVipLevels(text);

    let status = 'candidate';
    let reason = '';
    if (!symbol) {
      status = 'not_tradable';
      reason = 'no BTC/ETH symbol';
    } else if (!direction) {
      status = 'incomplete';
      reason = 'missing or mixed direction';
    } else if (levels.stop == null) {
      status = 'incomplete';
      reason = 'missing stop';
    } else if (!levels.targets.length) {
      status = 'incomplete';
      reason = 'missing target';
    } else if (levels.entry != null) {
      const badStop = direction === 'long' ? levels.stop >= levels.entry : levels.stop <= levels.entry;
      const badTarget = direction === 'long' ? levels.targets[0] <= levels.entry : levels.targets[0] >= levels.entry;
      if (badStop || badTarget) {
        status = 'incomplete';
        reason = 'stop or target on wrong side';
      }
    }

    rows.push({
      dedupKey: buildDedupKey({ author, timestampRaw, text }),
      author,
      groupName: groupName || '',
      symbol: symbol || '',
      direction: direction || '',
      entry: levels.entry,
      stop: levels.stop,
      targets: levels.targets,
      msgTimeRaw: timestampRaw,
      msgTimeMs: parseMessageTimestamp(timestampRaw, scanAt),
      capturedAt: scanAt,
      rawText: text.slice(0, 2000),
      messageId: msg.id || null,
      status,
      reason,
    });
  }
  return rows;
}

export function ensureVipSignalsTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${VIP_SIGNALS_TABLE} (
      dedup_key TEXT PRIMARY KEY,
      author TEXT NOT NULL,
      group_name TEXT,
      symbol TEXT,
      direction TEXT,
      entry REAL,
      stop REAL,
      targets_json TEXT,
      msg_time_raw TEXT,
      msg_time_ms INTEGER,
      captured_at INTEGER NOT NULL,
      raw_text TEXT,
      message_id TEXT,
      status TEXT NOT NULL,
      reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_whatsapp_vip_signals_status ON ${VIP_SIGNALS_TABLE} (status, captured_at DESC);
  `);
}

export function openSignalsDb(dbPath = path.join(process.cwd(), 'data', 'alta.db')) {
  return import('node:sqlite').then(({ DatabaseSync }) => {
    const db = new DatabaseSync(dbPath);
    ensureVipSignalsTable(db);
    return db;
  });
}

// Insert new candidates only. Existing rows are never changed or deleted.
export function saveVipSignalCandidates(rows = [], { dbPath } = {}) {
  return openSignalsDb(dbPath).then((db) => {
    try {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO ${VIP_SIGNALS_TABLE}
          (dedup_key, author, group_name, symbol, direction, entry, stop, targets_json,
           msg_time_raw, msg_time_ms, captured_at, raw_text, message_id, status, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      let inserted = 0;
      for (const r of rows) {
        const res = stmt.run(
          r.dedupKey, r.author, r.groupName || null, r.symbol || null, r.direction || null,
          r.entry ?? null, r.stop ?? null, JSON.stringify(r.targets || []),
          r.msgTimeRaw || null, r.msgTimeMs ?? null, r.capturedAt || Date.now(),
          r.rawText || '', r.messageId || null, r.status || 'incomplete', r.reason || null,
        );
        if (Number(res.changes) > 0) inserted += 1;
      }
      return { total: rows.length, inserted, skipped: rows.length - inserted };
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  });
}

export function listVipSignalCandidates(db) {
  const rows = db.prepare(`SELECT * FROM ${VIP_SIGNALS_TABLE} ORDER BY captured_at ASC`).all();
  return rows.map((r) => ({
    dedupKey: r.dedup_key,
    author: r.author,
    groupName: r.group_name || '',
    symbol: r.symbol || '',
    direction: r.direction || '',
    entry: r.entry,
    stop: r.stop,
    targets: (() => { try { return JSON.parse(r.targets_json || '[]'); } catch { return []; } })(),
    msgTimeRaw: r.msg_time_raw || '',
    msgTimeMs: r.msg_time_ms,
    capturedAt: Number(r.captured_at),
    rawText: r.raw_text || '',
    messageId: r.message_id || null,
    status: r.status,
    reason: r.reason || '',
  }));
}
