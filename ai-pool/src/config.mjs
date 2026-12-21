import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let envLoaded = false;
/**
 * Loads ai-pool/.env into process.env (values are never printed).
 * Existing environment variables win over the file.
 */
export function loadEnv(file = path.join(ROOT, '.env')) {
  if (envLoaded) return;
  envLoaded = true;
  if (!fs.existsSync(file)) return;
  const before = { ...process.env };
  try {
    process.loadEnvFile(file);
  } catch {
    return;
  }
  for (const [k, v] of Object.entries(before)) process.env[k] = v;
}

export function dataDir() {
  const d = process.env.AI_POOL_DATA_DIR || path.join(ROOT, 'data');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function dbPath() {
  return process.env.AI_POOL_DB || path.join(dataDir(), 'pool.db');
}
