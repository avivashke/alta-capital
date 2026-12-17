#!/usr/bin/env node
// Prepares a clean static bundle for Cloudflare Pages (.pages-dist) or Capacitor mobile (dist-mobile)
// Excludes node_modules, .git, .wrangler, runner, scripts, etc. so uploads are ultra-fast and clean.

import fs from 'node:fs';
import path from 'node:path';

const targetArg = process.argv[2] || '.pages-dist';
const includeFunctions = !process.argv.includes('--no-functions');
const ROOT = process.cwd();
const OUT = path.resolve(ROOT, targetArg);

const FILES = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  '_headers',
  '.assetsignore',
  '_routes.json',
  '.nojekyll',
];

const DIRS = [
  '.well-known',
  'assets',
  'src',
  'data',
  'strategies',
];

if (includeFunctions) {
  DIRS.push('functions', 'cloudflare');
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const file of FILES) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(OUT, file));
  }
}

for (const dir of DIRS) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(OUT, dir), { recursive: true });
  }
}

// Drop oversized research artifacts that exceed Cloudflare Pages' 25 MiB file limit.
const bigFile = path.join(OUT, 'data', 'research', 'results.jsonl');
if (fs.existsSync(bigFile)) fs.rmSync(bigFile, { force: true });

// Local-only runtime data must never be uploaded to Cloudflare Pages: the SQLite warehouse
// (data/alta.db) and the JSON mirror live on the Base Server PC only, and they exceed the
// 25 MiB Pages file limit. Cloudflare serves the UI and the D1 mirror, not these files.
const dataOut = path.join(OUT, 'data');
const LOCAL_ONLY = [
  'alta.db', 'alta.db-shm', 'alta.db-wal', 'db.json', 'db.json.tmp',
  'backups', 'x-browser-profile', 'whatsapp-browser-profile',
  'whatsapp-agent-config.json', 'x-agent-config.json',
  'server.log', 'server.log.old',
];
for (const name of LOCAL_ONLY) {
  const p = path.join(dataOut, name);
  try { if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ }
}
try {
  for (const f of fs.readdirSync(dataOut)) {
    if (/\.(db|db-shm|db-wal|sqlite|sqlite3|log|old)$/i.test(f)) {
      try { fs.rmSync(path.join(dataOut, f), { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
} catch { /* ignore */ }

console.log(`[prepare-pages-dist] Built clean bundle at ${OUT} (functions=${includeFunctions})`);
