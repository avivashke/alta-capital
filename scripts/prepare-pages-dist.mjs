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

console.log(`[prepare-pages-dist] Built clean bundle at ${OUT} (functions=${includeFunctions})`);
