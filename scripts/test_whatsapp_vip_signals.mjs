// Tests for WhatsApp VIP signal candidates and honest feed state (pre-registered 2026-12-23).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isVipAuthor,
  detectCryptoSymbol,
  detectDirection,
  extractVipLevels,
  parseMessageTimestamp,
  buildDedupKey,
  buildVipSignalCandidates,
  saveVipSignalCandidates,
  ensureVipSignalsTable,
  listVipSignalCandidates,
} from '../src/whatsapp_vip_signals.js';
import {
  computeFeedState,
  feedStateText,
  isFeedLive,
  readFeedState,
  writeFeedState,
} from '../src/whatsapp_feed_state.js';

let n = 0;
const ok = (msg) => { n += 1; console.log(`ok ${n} - ${msg}`); };

// --- VIP author rule: exact name only ---
assert.equal(isVipAuthor('יגאל'), true);
assert.equal(isVipAuthor(' שמחה '), true);
assert.equal(isVipAuthor('דוד כהן'), false);
assert.equal(isVipAuthor('יגאל לוי'), false);
ok('VIP author matches exactly יגאל and שמחה only');

// --- Symbol, direction, levels ---
assert.equal(detectCryptoSymbol('ביטקוין BTC שובר'), 'BTCUSDT');
assert.equal(detectCryptoSymbol('אתריום ETH'), 'ETHUSDT');
assert.equal(detectCryptoSymbol('NVDA אנבידיה'), null);
assert.equal(detectDirection('לונג מעל 61000'), 'long');
assert.equal(detectDirection('שורט מתחת ל-60000'), 'short');
assert.equal(detectDirection('שורט או לונג'), null);
assert.equal(detectDirection('בוקר טוב לכולם'), null);
const lv = extractVipLevels('כניסה 61000, סטופ 59400, יעד ראשון 68500, יעד שני 70000');
assert.equal(lv.entry, 61000);
assert.equal(lv.stop, 59400);
assert.deepEqual(lv.targets, [68500, 70000]);
ok('symbol, direction and level extraction work');

// --- Timestamp parsing ---
const scanAt = Date.UTC(2026, 11, 23, 6, 30);
assert.equal(parseMessageTimestamp('27/11/2026, 10:10', scanAt), Date.UTC(2026, 10, 27, 10, 10));
assert.equal(parseMessageTimestamp('[14:30, 27/11/2026]', scanAt), Date.UTC(2026, 10, 27, 14, 30));
assert.equal(parseMessageTimestamp('09:15', scanAt), Date.UTC(2026, 11, 23, 9, 15) - 86400000); // later than scan clock -> yesterday
ok('message timestamps parse with and without dates');

// --- Candidate building ---
const valid = {
  author: 'יגאל',
  timestampRaw: '23/12/2026, 05:10',
  text: 'ביטקוין BTC לונג מעל 61000? כניסה 61000, סטופ 59400, יעד ראשון 68500',
};
const rows = buildVipSignalCandidates([
  valid,
  { author: 'שמחה', timestampRaw: '23/12/2026, 05:20', text: 'אתריום ETH שורט, סטופ 3100, יעד 2800' },
  { author: 'דוד כהן', timestampRaw: '23/12/2026, 05:30', text: 'BTC לונג סטופ 59000 יעד 68000' },
  { author: 'דוד', timestampRaw: '23/12/2026, 05:40', text: 'יגאל אמר BTC לונג סטופ 59000 יעד 68000' },
  { author: 'יגאל', timestampRaw: '23/12/2026, 05:45', text: 'BTC לונג, יעד 68500' }, // no stop
  { author: 'שמחה', timestampRaw: '23/12/2026, 05:50', text: 'NVDA לונג סטופ 140 יעד 165' },
  { author: 'יגאל', timestampRaw: '23/12/2026, 06:00', text: 'BTC לונג או שורט, סטופ 59000, יעד 68000' }, // mixed direction
], { scanAt, groupName: 'מסחר בשיטת גאן' });

assert.equal(rows.length, 5, 'non-VIP messages are dropped, including text-name spoof');
assert.equal(rows[0].status, 'candidate');
assert.equal(rows[0].symbol, 'BTCUSDT');
assert.equal(rows[0].direction, 'long');
assert.equal(rows[0].entry, 61000);
assert.equal(rows[0].stop, 59400);
assert.deepEqual(rows[0].targets, [68500]);
assert.equal(rows[0].msgTimeMs, Date.UTC(2026, 11, 23, 5, 10));
assert.equal(rows[0].rawText, valid.text);
assert.equal(rows[1].status, 'candidate');
assert.equal(rows[1].symbol, 'ETHUSDT');
assert.equal(rows[1].direction, 'short');
assert.equal(rows[2].status, 'incomplete');
assert.equal(rows[3].status, 'not_tradable');
assert.equal(rows[4].status, 'incomplete');
ok('candidates follow VIP, direction, stop/target and crypto rules');

// wrong side of entry is incomplete
const wrongSide = buildVipSignalCandidates([
  { author: 'יגאל', timestampRaw: '23/12/2026, 06:10', text: 'BTC לונג, כניסה 61000, סטופ 62000, יעד 68500' },
], { scanAt });
assert.equal(wrongSide[0].status, 'incomplete');
ok('stop on wrong side of stated entry is incomplete');

// --- Dedup + storage ---
const tmpDb = path.join(os.tmpdir(), `wa-vip-test-${process.pid}-${Date.now()}.db`);
const two = buildVipSignalCandidates([valid, valid], { scanAt });
assert.equal(two[0].dedupKey, two[1].dedupKey);
const first = await saveVipSignalCandidates(two, { dbPath: tmpDb });
const second = await saveVipSignalCandidates(buildVipSignalCandidates([valid], { scanAt }), { dbPath: tmpDb });
assert.equal(first.inserted, 1);
assert.equal(second.inserted, 0);
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(tmpDb);
ensureVipSignalsTable(db);
const stored = listVipSignalCandidates(db);
assert.equal(stored.length, 1);
assert.equal(stored[0].symbol, 'BTCUSDT');
assert.equal(stored[0].author, 'יגאל');
assert.deepEqual(stored[0].targets, [68500]);
db.close();
fs.rmSync(tmpDb, { force: true });
ok('candidates store once per dedup key and keep author, levels and text');

// --- Feed state ---
const loggedInAt = '2026-11-27T19:42:12.362Z';
const disc = computeFeedState({}, { loggedIn: false, loggedInAt, now: scanAt });
assert.equal(disc.state, 'DISCONNECTED');
assert.equal(disc.disconnectedSince, loggedInAt);
assert.equal(feedStateText(disc), 'feed disconnected since 2026-11-27');
assert.equal(isFeedLive(disc), false);
ok('logged-out session gives DISCONNECTED with the old login date');

const zero = computeFeedState(disc, { loggedIn: true, messageCount: 0, now: scanAt });
assert.equal(zero.state, 'NO_MESSAGES');
assert.equal(zero.feedLiveSince, null);
assert.equal(isFeedLive(zero), false);
assert.ok(feedStateText(zero).startsWith('scan read 0 messages at 2026-12-23'));
ok('logged-in scan with 0 messages gives NO_MESSAGES, not live');

const firstLive = computeFeedState(zero, { loggedIn: true, messageCount: 5, now: scanAt + 60000 });
assert.equal(firstLive.state, 'LIVE');
assert.equal(firstLive.feedLiveSince, new Date(scanAt + 60000).toISOString());
assert.equal(isFeedLive(firstLive), true);
const secondLive = computeFeedState(firstLive, { loggedIn: true, messageCount: 2, now: scanAt + 120000 });
assert.equal(secondLive.feedLiveSince, firstLive.feedLiveSince, 'live-since does not move while already live');
const afterDisc = computeFeedState(secondLive, { loggedIn: false, now: scanAt + 300000 });
assert.equal(afterDisc.feedLiveSince, null, 'disconnect clears the live window');
const relive = computeFeedState(afterDisc, { loggedIn: true, messageCount: 1, now: scanAt + 600000 });
assert.equal(relive.feedLiveSince, new Date(scanAt + 600000).toISOString(), 'reconnect starts a new live window');
ok('live window starts at the first scan with messages after login and resets on disconnect');

const tmpState = path.join(os.tmpdir(), `wa-feed-test-${process.pid}.json`);
assert.equal(readFeedState(tmpState).state, 'UNKNOWN');
writeFeedState(disc, tmpState);
assert.equal(readFeedState(tmpState).state, 'DISCONNECTED');
fs.rmSync(tmpState, { force: true });
ok('feed state file round-trips');

console.log(`\n${n} checks passed`);
