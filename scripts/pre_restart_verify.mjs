// Read-only pre-restart verification for the crash-fix apply plan (2026-12-25).
// PAPER ONLY. No restart, no deploy, no commit, no DB write, no server change.
// Opens data/alta.db with { readOnly: true }. Runs local tests that use temp DBs only.
// Fails closed: any FAIL check gives exit code 1.
// Run: node --no-warnings scripts/pre_restart_verify.mjs [--no-tests]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
process.chdir(ROOT);

const EXPECT_HEAD = '0e02377'; // base commit; HEAD must be this commit or a descendant (crash-fix commit allowed)
const MAX_CRASH_EXITS = 5;           // 5 lines in data/server.log at 2026-12-25T07:30Z
const MAX_STATE_BYTES = 9_800_000;   // fail if state grows near the 9.62 MB peak
const MAX_LABEL_CHARS = 1000;        // live labels now 109 / 107; >1000 means bloat is back
const runTests = !process.argv.includes('--no-tests');

const results = [];
const rec = (id, pass, detail) => {
  results.push({ id, pass, detail });
  console.log(`  ${pass ? 'PASS' : 'FAIL'} [${id}] ${detail}`);
};

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', env: process.env, ...opts });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

// 1. git state (read-only)
const head = sh('git', ['rev-parse', '--short', 'HEAD']).out.trim();
const statusLines = sh('git', ['status', '--porcelain']).out.split(/\r?\n/).filter(Boolean);
const headOk = sh('git', ['merge-base', '--is-ancestor', EXPECT_HEAD, 'HEAD']).code === 0;
rec('head', headOk, `HEAD ${head} (base ${EXPECT_HEAD} is an ancestor: ${headOk})`);
rec('dirty-count', statusLines.length > 0, `uncommitted entries ${statusLines.length}`);

// 2. required files and marker checks
const need = {
  'src/identity.js': /do \{[\s\S]*IDENTITY_SUFFIX[\s\S]*\} while/,
  'src/sqlite_lock.js': /export function withSqliteLock/,
  'netlify/functions/db.mjs': /export function guardSqlDb/,
  'cron_worker.mjs': /setSqliteLockBuffer\(SQLITE_LOCK\)/,
  'netlify/functions/firm-cron.mjs': /onProgress/,
  'src/store.js': /migrateDeskIdentities\(this\.state\)/,
};
for (const [f, re] of Object.entries(need)) {
  const ok = fs.existsSync(f) && re.test(fs.readFileSync(f, 'utf8'));
  rec(`file:${f}`, ok, ok ? 'present and marker found' : 'missing or marker not found');
}

// 3. safety gate: enforceBookProtection must be called ONLY with the safe flags
//    (closeMissing: false, closeHits: true). Any closeMissing: true is still blocked.
const firmCron = fs.readFileSync('netlify/functions/firm-cron.mjs', 'utf8');
const ebpCalls = firmCron.match(/enforceBookProtection\s*\([^)]*\)/g) || [];
const safeGuard = ebpCalls.length > 0
  && ebpCalls.every((c) => /closeMissing\s*:\s*false/.test(c) && /closeHits\s*:\s*true/.test(c))
  && !/closeMissing\s*:\s*true/.test(firmCron);
rec('gate:enforceBookProtection', safeGuard,
  safeGuard
    ? `guard called ${ebpCalls.length}x with closeMissing:false, closeHits:true`
    : 'BLOCKED: guard must be called with closeMissing:false, closeHits:true only (and never closeMissing:true)');

// 3b. mark-freshness gate: stale book marks must refresh from raw_bars before the guard,
//     and the guard must receive the refreshed prices (still never closeMissing:true).
const hubSrc = fs.existsSync('src/portfolio_hub.js') ? fs.readFileSync('src/portfolio_hub.js', 'utf8') : '';
const markGate = /export async function refreshStaleHubMarks\s*\(/.test(hubSrc)
  && /marksAt/.test(hubSrc)
  && /refreshStaleHubMarks\s*\(/.test(firmCron)
  && ebpCalls.length > 0 && ebpCalls.every((c) => /prices\s*:/.test(c))
  && firmCron.indexOf('refreshStaleHubMarks(') < firmCron.indexOf('enforceBookProtection(');
rec('gate:mark-freshness', markGate,
  markGate
    ? 'stale book marks refresh from raw_bars before the guard; guard receives prices'
    : 'BLOCKED: refreshStaleHubMarks must run before enforceBookProtection and pass prices');

// 4. syntax checks
for (const f of ['cron_worker.mjs', 'netlify/functions/db.mjs', 'src/identity.js', 'src/sqlite_lock.js', 'netlify/functions/firm-cron.mjs']) {
  const r = sh(process.execPath, ['--check', f]);
  rec(`syntax:${f}`, r.code === 0, r.code === 0 ? 'ok' : r.out.split('\n')[0]);
}

// 5. server log crash lines
const logText = fs.existsSync('data/server.log') ? fs.readFileSync('data/server.log', 'utf8') : '';
const exits = (logText.match(/Base Server exited \(code=3221226505/g) || []).length;
rec('log:crash-exits', exits <= MAX_CRASH_EXITS, `exit-3221226505 lines ${exits} (allowed <= ${MAX_CRASH_EXITS})`);

// 6. health (GET only, 3 tries; the main thread can pause while the worker runs a cycle)
let healthOk = false;
let healthErr = '';
for (let i = 0; i < 3 && !healthOk; i++) {
  try {
    const res = await fetch('http://127.0.0.1:8181/api/health', { signal: AbortSignal.timeout(10000) });
    const h = await res.json();
    healthOk = h?.ok === true && h?.mode === 'base-server';
    if (healthOk) {
      rec('health', true, `ok=${h?.ok} mode=${h?.mode} rev=${h?.revision} cycles=${h?.stats?.cycles} firms=${h?.firm?.cycles} cronRunning=${h?.sync?.cronRunning}`);
    } else {
      healthErr = `ok=${h?.ok} mode=${h?.mode}`;
    }
  } catch (e) {
    healthErr = `health request failed: ${e.message}`;
  }
}
if (!healthOk) rec('health', false, healthErr);

// 7. DB, read-only
try {
  const db = new DatabaseSync(path.join(ROOT, 'data', 'alta.db'), { readOnly: true });
  const row = db.prepare('SELECT state, updated_at FROM firm_state WHERE id = ?').get('main');
  const stateText = row.state;
  const s = JSON.parse(stateText);
  rec('state:size', stateText.length > 0 && stateText.length < MAX_STATE_BYTES,
    `state text ${stateText.length} bytes, updated_at ${row.updated_at} (limit < ${MAX_STATE_BYTES})`);

  const desks = Array.isArray(s.desks) ? s.desks : Object.values(s.desks || {});
  const find = (sym) => desks.find((d) => d && (d.symbol === sym || new RegExp(`${sym.replace('^', '\\^')} \\(`).test(d.label || '')));
  for (const sym of ['^RUT', '^GSPC']) {
    const d = find(sym);
    const len = d?.label ? d.label.length : -1;
    rec(`label:${sym}`, len > 0 && len <= MAX_LABEL_CHARS,
      d ? `len=${len} label=...${JSON.stringify(d.label.slice(-30))}` : 'desk not found');
  }

  const rb = db.prepare('SELECT count(*) c, count(DISTINCT symbol || tf) ds, max(ts) mx FROM raw_bars').get();
  rec('raw_bars', rb.c > 0 && rb.ds > 0,
    `rows=${rb.c} datasets=${rb.ds} newest=${rb.mx ? new Date(rb.mx).toISOString() : 'none'}`);

  const book = s.portfolioHub?.books?.main_50k;
  const pos = book?.pf?.positions?.BTCUSDT || null;
  const protOk = !pos || (Number.isFinite(Number(pos.stopLoss)) && Number.isFinite(Number(pos.takeProfit)));
  rec('main_50k:BTC-protection', protOk,
    pos ? `BTCUSDT dir=${pos.dir} qty=${pos.quantity} entry=${pos.averageEntryPrice} SL=${pos.stopLoss} TP=${pos.takeProfit}` : 'no open BTCUSDT position');

  let eth = 0;
  for (const k of Object.keys(s.portfolioHub?.books || {})) {
    for (const t of (s.portfolioHub.books[k]?.pf?.trades || [])) {
      if (/ETH/i.test(t.symbol || '') || /eth/i.test(k)) {
        const v = t.realizedPnL ?? t.realizedPnl ?? t.pnl ?? t.netPnl;
        if (Number.isFinite(Number(v))) eth += Number(v);
      }
    }
  }
  rec('eth:realized', true, `ETH realised all-time ${eth.toFixed(2)} USD (report only)`);
  db.close();
} catch (e) {
  rec('db', false, `read-only DB check failed: ${e.message}`);
}

// 8. ledgers stay closed
for (const [f, id] of [
  ['reports/gann-forward-ledger-btcusdt-4h-cycle-49-type.json', 'cycle_49'],
  ['reports/gann-time-cycle-forward-ledger.json', 'gann_voltarget'],
]) {
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const pa = j?.verdict?.promotionAllowed ?? j?.spec?.promotionAllowed;
    const qa = j?.verdict?.queueAllowed ?? j?.spec?.queueAllowed;
    const closed = j?.verdict?.metrics?.closedTrades;
    rec(`ledger:${id}`, pa === false && qa === false,
      `closedTrades=${closed} promotionAllowed=${pa} queueAllowed=${qa} status=${j?.verdict?.status}`);
  } catch (e) {
    rec(`ledger:${id}`, false, `unreadable: ${e.message}`);
  }
}

// 9. required tests
if (runTests) {
  const suites = [
    ['scripts/test_sqlite_lock.mjs', 5],
    ['scripts/test_identity_label_bloat.mjs', 4],
    ['scripts/test_cron_progress_fix.mjs', 4],
    ['scripts/test_enforce_book_protection_isolation.mjs', 13],
    ['scripts/crash_fix_verification.mjs', 12],
  ];
  for (const [script, expect] of suites) {
    const r = sh(process.execPath, ['--no-warnings', script], { timeout: 180000 });
    const m = r.out.match(/(\d+) passed, (\d+) failed/);
    const ok = r.code === 0 && m && Number(m[2]) === 0 && Number(m[1]) === expect;
    rec(`test:${path.basename(script)}`, !!ok,
      m ? `${m[1]} passed, ${m[2]} failed (expected ${expect} passed), exit=${r.code}` : `no summary, exit=${r.code}`);
  }
} else {
  console.log('  SKIP tests (--no-tests)');
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} checks passed, ${failed.length} failed`);
if (failed.length) {
  console.log('FAILED: ' + failed.map((f) => f.id).join(', '));
  process.exit(1);
}
process.exit(0);
