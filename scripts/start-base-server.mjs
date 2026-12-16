#!/usr/bin/env node
// Always-On Base Server Supervisor for Alta Capital.
// Keeps server.mjs running 24/7, automatically restarts on unexpected exit with backoff,
// and appends timestamped logs to data/server.log.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const LOG_FILE = path.join(DATA_DIR, 'server.log');
fs.mkdirSync(DATA_DIR, { recursive: true });

let child = null;
let stopping = false;
let restarts = 0;
let updateBusy = false;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  process.stdout.write(line);
  try {
    // Rotate log if > 5 MB
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
    }
    fs.appendFileSync(LOG_FILE, line);
  } catch { /* ignore */ }
}

function startChild() {
  if (stopping) return;
  const startedAt = Date.now();
  log(`Starting Alta Capital Base Server (attempt #${restarts + 1})...`);
  child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    cwd: ROOT,
    env: { ...process.env, ALTA_BASE_SERVER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    try { fs.appendFileSync(LOG_FILE, chunk); } catch { /* ignore */ }
  });
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    try { fs.appendFileSync(LOG_FILE, chunk); } catch { /* ignore */ }
  });

  child.on('exit', (code, signal) => {
    if (stopping) return;
    const ranMs = Date.now() - startedAt;
    restarts = ranMs > 60_000 ? 0 : restarts + 1;
    const delayMs = Math.min(30_000, 1500 * Math.pow(2, Math.min(restarts, 4)));
    log(`Base Server exited (code=${code}, signal=${signal}). Restarting in ${Math.round(delayMs / 1000)}s...`);
    setTimeout(startChild, delayMs);
  });
}

async function isBaseServerAlreadyRunning() {
  const port = Number(process.env.PORT || 8181);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1800);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.ok && data?.mode === 'base-server' ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function shutdown(sig) {
  stopping = true;
  log(`Supervisor stopping (${sig})...`);
  if (child) child.kill(sig);
  setTimeout(() => process.exit(0), 2500);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Generated artifacts that are safe to reset before a fast-forward pull (truth lives in the DB).
const GENERATED_DATA_FILES = [
  'data/state.json',
  'data/context.json',
  'data/last-run.json',
  'data/research/brain-memory.json',
  'data/research/internal-brain-report.json',
  'data/research/deterministic-factory.json',
  'data/research/strict-qualification.json',
  'data/research/bot-connection-manifest.json',
];

function git(args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

async function checkForUpdates() {
  if (updateBusy || stopping || !child || process.env.AUTO_UPDATE === 'false') return;
  updateBusy = true;
  try {
    if (!fs.existsSync(path.join(ROOT, '.git'))) return;
    const dirty = git(['status', '--porcelain', '--untracked-files=no'])
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.slice(3).trim().replace(/^"|"$/g, ''));
    const nonGenerated = dirty.filter((f) => !GENERATED_DATA_FILES.includes(f));
    if (nonGenerated.length) return; // local code edits: never overwrite
    git(['fetch', '--quiet', 'origin', 'main']);
    const local = git(['rev-parse', 'HEAD']);
    const remote = git(['rev-parse', 'origin/main']);
    if (!remote || local === remote) return;
    try {
      git(['merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
    } catch {
      log('Auto-update skipped: local branch diverged from origin/main. Run the update script manually.');
      return;
    }
    for (const f of GENERATED_DATA_FILES) {
      if (dirty.includes(f)) {
        try { git(['checkout', '--', f]); } catch { /* ignore */ }
      }
    }
    git(['merge', '--ff-only', 'origin/main']);
    log(`Code updated (${local.slice(0, 7)} -> ${remote.slice(0, 7)}). Restarting Base Server...`);
    restarts = 0;
    if (child) child.kill('SIGTERM');
  } catch {
    /* stay on current version and retry on next check */
  } finally {
    updateBusy = false;
  }
}

const existing = await isBaseServerAlreadyRunning();
if (existing) {
  log(`Alta Capital Base Server is ALREADY running on http://localhost:${existing.port} (uptime ${existing.uptimeSec}s).`);
  log('Tip: After git pull on Windows, run "npm run base-server:restart:win" to restart the background service cleanly.');
  process.exit(0);
}

startChild();
// Keep the Asus server on the latest pushed code (opt-out with AUTO_UPDATE=false).
setTimeout(() => { checkForUpdates(); }, 20_000);
setInterval(() => { checkForUpdates(); }, 2 * 60_000);
