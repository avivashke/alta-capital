#!/usr/bin/env node
// Alta Capital — Always-On Base Server + Cloud Two-Way Sync Node.
//
// Features:
//  - Serves the full dashboard + /api/db, /api/llm, /api/market, /api/firm-cron, /api/health, /api/sync
//  - Auto-loads .env / .env.local so credentials persist across reboots
//  - Listens on 0.0.0.0:8181 (accessible on localhost AND LAN devices like phone/tablet)
//  - Persistent atomic local database (data/db.json + data/state.json + rolling hourly backups)
//  - Continuous two-way sync with Cloud (Supabase PostgreSQL and/or Netlify CLOUD_API_URL)
//  - Built-in 24/7 autonomous scheduler (every 15 min) that keeps desks & paper portfolio running
//    even if the cloud is temporarily unreachable, then reconciles automatically when back online.

import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handlePropBridgeRequest } from './cloudflare/prop-bridge.js';
import { handleBrokerBridgeRequest } from './cloudflare/broker-bridge.js';
import { handlePolymarket5mRequest } from './cloudflare/polymarket-5m.js';
import { handleLaunchDeskRequest } from './cloudflare/launch-desk.js';
import { handleTop10TradersRequest } from './cloudflare/top10-traders.js';
import { handleTraderSkillRequest } from './cloudflare/trader-skill.js';
import { createRawIngestScheduler } from './src/raw_ingest.js';
import { FORWARD_LEDGERS_ENV, forwardLedgersAutoEnabled, shouldRunForwardLedgers } from './src/forward_ledgers_timer.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
process.chdir(ROOT);
process.env.ALTA_BASE_SERVER = '1';

// Zero-dependency .env loader (loads .env then .env.local without overwriting real env vars)
function loadEnvFile(filename) {
  const full = path.join(ROOT, filename);
  if (!fs.existsSync(full)) return;
  try {
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  } catch (err) {
    console.warn(`[Base Server] Failed reading ${filename}:`, err.message);
  }
}

loadEnvFile('.env');
loadEnvFile('.env.local');

const { handleDbRequest, readDbFile, writeDbFile, readCanonicalLocalState, getSupaEnv, isLocalSql, getSqlDb } = await import('./netlify/functions/db.mjs');
const {
  backfillExperimentsFromHistory,
  brainMetaGet,
  checkpointBrainDb,
  getBrainStats,
  getDbCapacity,
  getProvenAiLessons,
  listBotEntities,
  queryBrainPriors,
  syncAiLessonsToBrain,
} = await import('./brain_db.mjs');
const { runFirmCronJob: runFirmCronJobInline } = await import('./netlify/functions/firm-cron.mjs');
const { runFirmCronInWorker, mergeCronProgress } = await import('./cron_worker.mjs');
// Heavy cycles run off the main thread; fall back to inline only if the worker cannot start.
async function runFirmCronJob(opts) {
  try {
    return await runFirmCronInWorker(opts);
  } catch (err) {
    console.warn('[Base Server] cron worker failed, running inline:', err.message);
    return runFirmCronJobInline(opts);
  }
}
const { startResearchWorker, getResearchNotes, runResearchPass } = await import('./ai_research.mjs');
const { handleMarketRequest } = await import('./netlify/functions/market.mjs');
const { handlePredictionsRequest } = await import('./netlify/functions/predictions.mjs');
const { handleTradersRequest } = await import('./netlify/functions/traders.mjs');
const { mergeFirmStates, remoteHasMoreOrNewerData } = await import('./src/state_merge.js');
const {
  getXAgentStatus,
  loadXAgentConfig,
  saveXAgentConfig,
  launchXLogin,
  runXFundamentalScan,
  readLatestXResearch,
  sanitizeXResearchForSync,
} = await import('./scripts/x-browser-agent.mjs');
const {
  getWhatsAppAgentStatus,
  loadWhatsAppConfig,
  saveWhatsAppConfig,
  launchWhatsAppLogin,
  runWhatsAppGroupScan,
  readLatestWhatsAppReport,
  sanitizeWhatsAppReportForSync,
  WA_QR_PATH,
} = await import('./scripts/whatsapp-browser-agent.mjs');

const xAgentJob = {
  busy: false,
  mode: null, // 'login' | 'scan' | null
  startedAt: null,
  lastResult: null,
  lastError: null,
};

const waAgentJob = {
  busy: false,
  mode: null, // 'login' | 'scan' | null
  startedAt: null,
  lastResult: null,
  lastError: null,
};

function persistXResearchToBaseDb(report) {
  const clean = sanitizeXResearchForSync(report);
  if (!clean) return;
  try {
    const db = readDbFile();
    if (!db.state || typeof db.state !== 'object') db.state = {};
    db.state.xResearch = clean;
    if (Array.isArray(db.state.agents)) {
      const roni = db.state.agents.find((a) => a.id === 'x_fundamental');
      if (roni) {
        roni.status = 'idle';
        roni.lastActive = Date.now();
        roni.completed = (Number(roni.completed) || 0) + 1;
        roni.task = `סריקת X הושלמה: ${clean.totalPosts} ציוצים (${clean.overallBias})`;
        roni.speech = `סרקתי ${clean.totalPosts} ציוצי אמת ב-X (${clean.loggedInHandle || ''}) · הטיה: ${clean.overallBias}`;
      }
    }
    db.state.events = db.state.events || [];
    db.state.events.unshift({
      id: `ev_x_${Date.now()}`,
      at: Date.now(),
      kind: 'ok',
      who: 'רוני · חוקר X',
      text: `סריקת מחקר פונדמנטלי ב-X הושלמה (${clean.totalPosts} ציוצי אמת · ${clean.overallBias})`,
    });
    if (db.state.events.length > 240) db.state.events.length = 240;
    db.state.stateRevision = (Number(db.state.stateRevision) || 0) + 1;
    db.state.updatedAt = new Date().toISOString();
    writeDbFile(db);
  } catch (err) {
    console.warn('[Base Server] Failed persisting X research to DB:', err.message);
  }
}

function persistWhatsAppReportToBaseDb(report) {
  const clean = sanitizeWhatsAppReportForSync(report);
  if (!clean) return;
  try {
    const db = readDbFile();
    if (!db.state || typeof db.state !== 'object') db.state = {};
    db.state.whatsappGann = clean;
    db.state.events = db.state.events || [];
    db.state.events.unshift({
      id: `ev_wa_${Date.now()}`,
      at: Date.now(),
      kind: 'ok',
      who: 'וואטסאפ · גאן',
      text: `סריקת קבוצת "${clean.groupName}" הושלמה (${clean.relevantInsightsCount} תובנות מתוך ${clean.totalMessagesRead} הודעות · ${clean.overallBias})`,
    });
    if (db.state.events.length > 240) db.state.events.length = 240;
    db.state.stateRevision = (Number(db.state.stateRevision) || 0) + 1;
    db.state.updatedAt = new Date().toISOString();
    writeDbFile(db);
  } catch (err) {
    console.warn('[Base Server] Failed persisting WhatsApp Gann report to DB:', err.message);
  }
}

const HOST = process.env.HOST || '0.0.0.0';
// `|| 8181` matters: a PORT of "0" in the parent environment would otherwise bind an
// ephemeral port and the app would silently stop answering on 8181.
const PORT = Number(process.env.PORT) || 8181;
const SYNC_INTERVAL_MS = Math.max(5, Number(process.env.SYNC_INTERVAL_SEC || 20)) * 1000;
// Fast poll of the Cloudflare mirror (cheap ?meta=1 probe, full pull only on change).
const CLOUD_POLL_MS = Math.max(5, Number(process.env.CLOUD_POLL_SEC || 12)) * 1000;
// Background pushes (timer/probe) are throttled so constant local updates do not hammer the mirror.
// Explicit user actions and cron completions pass forcePush and skip this limit.
const CLOUD_PUSH_MIN_MS = Math.max(5, Number(process.env.CLOUD_PUSH_MIN_SEC || 30)) * 1000;
let lastCloudMirrorPushAt = 0;
let lastCloudPushAttemptAt = 0;
let lastCloudMirrorRevision = null;
let lastCloudSeenKey = null;
let lastMirrorEchoRevision = null;
let cloudSyncQueued = false;
let cloudSyncDebounceTimer = null;
let cloudPollTimer = null;
const ENABLE_LOCAL_CRON = process.env.ENABLE_LOCAL_CRON !== 'false';
const CRON_INTERVAL_MS = Math.max(5, Number(process.env.CRON_INTERVAL_MIN || 15)) * 60 * 1000;
const CRON_CYCLES = Math.max(1, Math.min(5, Number(process.env.CRON_CYCLES || 2)));
const CLOUD_API_URL = (() => {
  const raw = (process.env.CLOUD_API_URL || process.env.ALTA_CLOUD_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  return raw.endsWith('/api/db') || raw.endsWith('/.netlify/functions/db') ? raw : `${raw}/api/db`;
})();
const CLOUD_API_TOKEN = (process.env.ALTA_CLOUD_INGEST_TOKEN || process.env.CLOUD_API_TOKEN || '').trim();
const LOCAL_MASTER_MODE = process.env.LOCAL_MASTER_MODE !== 'false';
const BASE_SERVER_TOKEN = (process.env.BASE_SERVER_TOKEN || '').trim();

const startedAt = Date.now();
const syncStatus = {
  syncing: false,
  lastCloudSyncAt: null,
  lastCloudSyncProvider: null,
  lastCloudSyncError: null,
  cloudApiError: null,
  lastCloudSeenAt: null,
  supabaseConnected: false,
  cloudApiConnected: false,
  cronRunning: false,
  lastCronAt: null,
  lastCronError: null,
  nextCronAt: ENABLE_LOCAL_CRON ? Date.now() + CRON_INTERVAL_MS : null,
};

function getLanUrls() {
  const urls = [`http://localhost:${PORT}`];
  try {
    const nets = os.networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      for (const iface of ifaces || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          urls.push(`http://${iface.address}:${PORT}`);
        }
      }
    }
  } catch { /* ignore */ }
  return urls;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

import {
  SECURITY_HEADERS,
  PAGE_CSP,
  timingSafeEqualStr,
  isSensitiveAssetPath,
} from './cloudflare/security.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ALLOWED_ORIGIN_LIST = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function getCorsHeaders(req) {
  const origin = req?.headers?.origin || '';
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin) {
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      || /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)\d+(\.\d+)?(:\d+)?$/i.test(origin);
    const isPages = origin === 'https://alta-capital.pages.dev' || origin === 'https://alta-capital.avivashke95.workers.dev';
    if (isLocal || isPages || ALLOWED_ORIGIN_LIST.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      if (req?.headers?.['access-control-request-private-network'] === 'true') {
        headers['Access-Control-Allow-Private-Network'] = 'true';
      }
    }
  }
  return headers;
}

const serverRateBuckets = new Map();
function allowServerRate(req, bucket, maxReq = 30, windowMs = 60_000) {
  const ip = req.socket?.remoteAddress || 'local';
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  if (serverRateBuckets.size > 500) {
    for (const [k, v] of serverRateBuckets.entries()) {
      if (v.resetAt <= now) serverRateBuckets.delete(k);
    }
  }
  const entry = serverRateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    serverRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxReq;
}

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (c) => {
      if (settled) return;
      total += c.length;
      if (total > maxBytes) {
        settled = true;
        req.destroy();
        const err = new Error('Payload Too Large');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function isAuthorized(req) {
  if (!BASE_SERVER_TOKEN) return true;
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (timingSafeEqualStr(bearer, BASE_SERVER_TOKEN)) return true;
  const addr = req.socket?.remoteAddress || '';
  if (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1') return true;
  return false;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 140)}`);
    }
    return await res.json();
  } catch (err) {
    if (timedOut) throw new Error(`timeout after ${Math.round(timeoutMs / 1000)}s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function cloudMetaKey(updatedAt, cycles) {
  return `${updatedAt || ''}|${Number(cycles) || 0}`;
}

// Strip local API keys/secrets before anything leaves the PC toward the Cloudflare mirror.
function scrubLocalForMirror(state) {
  const out = JSON.parse(JSON.stringify(state));
  if (out.settings?.llm) out.settings.llm.apiKey = '';
  if (out.settings?.github) out.settings.github.token = '';
  if (out.settings?.news) out.settings.news.apiKey = '';
  if (out.settings?.binance) {
    out.settings.binance.apiKey = '';
    out.settings.binance.apiSecret = '';
  }
  if (out.settings?.db) {
    out.settings.db.supabaseKey = '';
    out.settings.db.workerDbKey = '';
    out.settings.db.baseServerToken = '';
    out.settings.db.netlifyToken = '';
  }
  for (const entry of out.settings?.pool?.entries || []) {
    if (entry && entry.provider !== 'gateway') entry.key = '';
  }
  return out;
}

// Chunked Cloudflare mirror push: gzip+base64 the state JSON, upload it sequentially in
// ~350 KB text chunks to /api/mirror/chunk, then /api/mirror/commit flips the mirror to the
// new generation. Same protocol as src/mirror_codec.js (browser UI); the Worker never parses
// the state, so each request stays far below the edge CPU and D1 value limits.
const MIRROR_CHUNK_CHARS = 350000;
async function pushMirrorChunked(mirrorBase, mirrorPayload, authHeaders) {
  const startedAt = Date.now();
  const stateText = JSON.stringify(mirrorPayload);
  const b64 = zlib.gzipSync(Buffer.from(stateText, 'utf8')).toString('base64');
  const total = Math.max(1, Math.ceil(b64.length / MIRROR_CHUNK_CHARS));
  if (total > 200) throw new Error(`chunked mirror: state too large (${total} chunks > 200 commit limit)`);
  const gen = `${Date.now()}-${Number(mirrorPayload.stateRevision) || 0}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    for (let i = 0; i < total; i++) {
      const part = b64.slice(i * MIRROR_CHUNK_CHARS, (i + 1) * MIRROR_CHUNK_CHARS);
      const chunkRes = await fetchJsonWithTimeout(
        `${mirrorBase}/api/mirror/chunk?gen=${encodeURIComponent(gen)}&i=${i}&n=${total}`,
        { method: 'POST', headers: { ...authHeaders, 'Content-Type': 'text/plain; charset=utf-8' }, body: part },
        30000,
      );
      if (!chunkRes?.ok) throw new Error(`chunked mirror: chunk ${i + 1}/${total} rejected: ${chunkRes?.error || 'unknown error'}`);
    }
    const commit = await fetchJsonWithTimeout(`${mirrorBase}/api/mirror/commit`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        gen,
        count: total,
        encoding: 'gzip+b64',
        bytes: stateText.length,
        updatedAt: String(mirrorPayload.updatedAt || new Date().toISOString()),
        cycles: Number(mirrorPayload.stats?.cycles) || 0,
        backtests: Number(mirrorPayload.stats?.backtests) || 0,
        deployments: Number(mirrorPayload.stats?.deployments) || 0,
        rev: Number(mirrorPayload.stateRevision) || 0,
        localAi: mirrorPayload.localAi && typeof mirrorPayload.localAi === 'object' ? mirrorPayload.localAi : null,
      }),
    }, 30000);
    if (!commit?.ok) throw new Error(`chunked mirror commit failed: ${commit?.error || 'unknown error'}`);
    console.log(`[Mirror] chunked push ok gen=${gen} chunks=${total} bytes=${stateText.length} b64=${b64.length} rev=${commit.revision} updatedAt=${commit.updatedAt} durMs=${Date.now() - startedAt}`);
    return commit;
  } catch (err) {
    console.warn(`[Mirror] chunked push FAILED gen=${gen} chunks=${total} bytes=${stateText.length} durMs=${Date.now() - startedAt}: ${err.message}`);
    throw err;
  }
}

// Debounced cloud sync trigger: call after every local write (/api/db POST, cron, agents).
function scheduleCloudSync(delayMs = 1000) {
  if (!CLOUD_API_URL) return;
  clearTimeout(cloudSyncDebounceTimer);
  cloudSyncDebounceTimer = setTimeout(() => {
    syncBaseServerWithCloud({ forcePush: true }).catch(() => {});
  }, Math.max(0, delayMs));
}

export async function syncBaseServerWithCloud({ forcePush = false } = {}) {
  if (syncStatus.syncing) {
    cloudSyncQueued = true;
    return { ok: true, skipped: true, queued: true };
  }
  syncStatus.syncing = true;
  try {
    const providers = [];
    let lastErr = null;
    let cloudErr = null;

    // 1. Reconcile local disk <-> Supabase (handled atomically inside handleDbRequest)
    const pullRes = await handleDbRequest('GET', { action: 'pull' });
    syncStatus.supabaseConnected = !!pullRes?.supabaseConnected;
    if (isLocalSql()) providers.push('Local SQLite (data/alta.db)');
    else if (pullRes?.supabaseConnected) providers.push('Supabase PostgreSQL');
    else if (pullRes?.supabaseError && getSupaEnv().configured) lastErr = pullRes.supabaseError;

    // 2. TRUE two-way sync with the Cloudflare UI host (/api/db): pull remote clicks → merge local →
    //    push local changes back with merge (never clobbering concurrent remote edits).
    if (CLOUD_API_URL) {
      try {
        const authHeaders = {
          'Content-Type': 'application/json',
          ...(CLOUD_API_TOKEN ? { Authorization: `Bearer ${CLOUD_API_TOKEN}` } : {}),
        };
        let cloudState = null;
        let probeKey = null;
        let workerSupportsMeta = false;

        // 2a. Cheap probe: new Worker returns { meta:true }; old Worker returns the full state.
        try {
          const probe = await fetchJsonWithTimeout(`${CLOUD_API_URL}?meta=1&t=${Date.now()}`, { method: 'GET' }, 15000);
          if (probe?.meta) {
            workerSupportsMeta = true;
            probeKey = cloudMetaKey(probe.updatedAt, probe.counts?.cycles);
            if (lastCloudSeenKey !== probeKey) {
              const full = await fetchJsonWithTimeout(`${CLOUD_API_URL}?t=${Date.now()}`, { method: 'GET' }, 30000);
              cloudState = full?.state || null;
            }
          } else if (probe?.state) {
            cloudState = probe.state;
            probeKey = cloudMetaKey(cloudState.updatedAt, cloudState.stats?.cycles);
          }
          syncStatus.cloudApiConnected = true;
          syncStatus.lastCloudSeenAt = new Date().toISOString();
        } catch (probeErr) {
          cloudErr = `Cloudflare Mirror probe: ${probeErr.message}`;
          syncStatus.cloudApiConnected = false;
        }

        let localState = readCanonicalLocalState();

        // 2b. Merge remote changes (clicks made on the Cloudflare UI from phone/PC) into local FIRST.
        if (cloudState && Array.isArray(cloudState.desks)) {
          const echo = lastMirrorEchoRevision != null
            && Number(cloudState.stateRevision) === Number(lastMirrorEchoRevision);
          if (echo) lastMirrorEchoRevision = null;
          if (!echo && (!localState || remoteHasMoreOrNewerData(localState, cloudState))) {
            // Remote-control edit from the Cloudflare UI: adopt its shell (settings/desks/entities
            // still merge non-destructively) so the click is not lost to a newer local timestamp.
            const mergedRes = await handleDbRequest('POST', { action: 'push_state', state: cloudState, preferIncoming: true });
            if (mergedRes?.ok && mergedRes.state) {
              localState = mergedRes.state;
              providers.push('Cloudflare UI → Local merged');
            }
          }
        }
        if (cloudState) {
          lastCloudSeenKey = cloudMetaKey(cloudState.updatedAt, cloudState.stats?.cycles) || probeKey;
        } else if (probeKey && lastCloudSeenKey == null) {
          lastCloudSeenKey = probeKey;
        }

        // 2c. Push local changes to the mirror (Worker merges; bumpRevision:false avoids ping-pong).
        if (localState) {
          const curRev = `${Number(localState.stateRevision) || 0}|${Number(localState.stats?.cycles) || 0}|${Number(localState.nostro?.updatedAt) || 0}|${localState.updatedAt || ''}`;
          const throttled = !forcePush && lastCloudPushAttemptAt > 0 && (Date.now() - lastCloudPushAttemptAt) < CLOUD_PUSH_MIN_MS;
          if (curRev !== lastCloudMirrorRevision && throttled) {
            providers.push('Cloudflare UI Mirror (push throttled)');
          } else if (curRev !== lastCloudMirrorRevision) {
            lastCloudPushAttemptAt = Date.now();
            const mirrorPayload = scrubLocalForMirror({
              ...localState,
              brainDb: getBrainStats(),
            });
            // Mirror the live local-engine probe so the remote UI shows the real engine
            // status even before the next 15-minute cron cycle writes state.localAi.
            const probe = localAiCache.data;
            if (probe) {
              const ollamaModels = (probe.models || []).filter((m) => m.engine === 'ollama').map((m) => m.model);
              const ollamaEng = (probe.engines || []).find((e) => e.engine === 'ollama');
              const gpuOn = !!(ollamaEng?.gpuAccelerated || ollamaEng?.vulkanEnabled
                || (ollamaEng?.runningGpu || []).some((g) => g.gpuOffloadPct > 0) || ollamaGpuSeen);
              mirrorPayload.localAi = {
                ok: !!probe.ok && ollamaModels.length > 0,
                gpu: gpuOn,
                models: ollamaModels,
                engines: (probe.engines || []).map((e) => ({
                  engine: e.engine,
                  label: e.engine,
                  gpuAccelerated: !!(e.gpuAccelerated || e.vulkanEnabled),
                  count: e.count || 0,
                })),
                checkedAt: probe.checkedAt || Date.now(),
              };
            }
            if (LOCAL_MASTER_MODE) {
              mirrorPayload.remote = {
                ...(localState.remote || {}),
                source: 'local-pc-master',
                mode: 'local-master',
                uiHost: 'cloudflare-ui-only',
                host: os.hostname(),
                port: PORT,
                updatedAt: new Date().toISOString(),
              };
            }
            // Chunked mirror push to Cloudflare D1 (gzip+base64, ~350 KB text chunks via
            // /api/mirror/chunk + /api/mirror/commit). The old single-row /api/mirror push
            // always fails with SQLITE_TOOBIG at this state size (~9-11 MB), which left the
            // D1 mirror stale; the chunked protocol is the only writer now. SQLite on this
            // PC stays the only source of truth and the only merger.
            const mirrorBase = CLOUD_API_URL.replace(/\/api\/db$/i, '').replace(/\/\.netlify\/functions\/db$/i, '');
            const pushRes = await pushMirrorChunked(mirrorBase, mirrorPayload, authHeaders);
            lastCloudMirrorPushAt = Date.now();
            lastCloudMirrorRevision = curRev;
            syncStatus.cloudApiConnected = true;
            cloudErr = null;
            providers.push('Cloudflare D1 Mirror (chunked)');
            lastCloudSeenKey = cloudMetaKey(pushRes?.updatedAt || mirrorPayload.updatedAt, pushRes?.cycles ?? mirrorPayload.stats?.cycles);
          } else {
            providers.push('Cloudflare UI Mirror (in sync)');
          }
        }
      } catch (err) {
        syncStatus.cloudApiConnected = false;
        cloudErr = `Cloudflare Mirror: ${err.message}`;
      }
    }

    syncStatus.lastCloudSyncAt = new Date().toISOString();
    syncStatus.lastCloudSyncProvider = providers.join(' + ') || 'Local Base DB';
    syncStatus.cloudApiError = cloudErr;
    syncStatus.lastCloudSyncError = cloudErr || (providers.length ? null : lastErr);
    return {
      ok: true,
      providers,
      supabaseConnected: syncStatus.supabaseConnected,
      cloudApiConnected: syncStatus.cloudApiConnected,
      error: syncStatus.lastCloudSyncError,
    };
  } catch (err) {
    syncStatus.lastCloudSyncError = err.message;
    return { ok: false, error: err.message };
  } finally {
    syncStatus.syncing = false;
    if (cloudSyncQueued) {
      cloudSyncQueued = false;
      setTimeout(() => { syncBaseServerWithCloud().catch(() => {}); }, 250);
    }
  }
}

const rawIngestScheduler = createRawIngestScheduler();
// Keep raw_bars fresh on an independent light timer: ingestion must not wait for a long firm cycle.
setInterval(() => {
  rawIngestScheduler.maybeRun().then((r) => {
    if (r && !r.skipped) console.log(`[Base Server] raw_bars timer ingest: datasets=${r.datasets || 0} bars=${r.bars || 0} errors=${r.errors?.length || 0}`);
  }).catch(() => {});
}, 5 * 60_000);

async function runScheduledBaseCron() {
  if (syncStatus.cronRunning) return;
  syncStatus.cronRunning = true;
  try {
    console.log(`[Base Server] Running autonomous 24/7 firm cycle (${CRON_CYCLES} desks)...`);
    const res = await runFirmCronJob({
      cycles: CRON_CYCLES,
      deep: false,
      onProgress: (p) => {
        const cycles = Number(p?.cycles) || 0;
        const lastTickAt = Number(p?.lastTickAt) || 0;
        if (!cycles && !lastTickAt) return;
        cronProgress = { cycles, lastTickAt };
      },
    });
    syncStatus.lastCronAt = new Date().toISOString();
    syncStatus.lastCronError = null;
    console.log(`[Base Server] Cycle finished in ${res.durationMs}ms · total cycles=${res.stats?.cycles || 0}`);
    const rawRes = await rawIngestScheduler.maybeRun().catch((e) => ({ ok: false, error: e.message }));
    if (rawRes && !rawRes.skipped) {
      console.log(`[Base Server] raw_bars incremental ingest: datasets=${rawRes.datasets || 0} bars=${rawRes.bars || 0} errors=${rawRes.errors?.length || 0}`);
    }
    await syncBaseServerWithCloud({ forcePush: true });
  } catch (err) {
    syncStatus.lastCronError = err.message;
    console.warn('[Base Server] Autonomous cycle error:', err.message);
  } finally {
    syncStatus.cronRunning = false;
    syncStatus.nextCronAt = Date.now() + CRON_INTERVAL_MS;
    cronProgress = null;
  }
}

// Latest in-memory worker progress (cycles, lastTickAt). No DB write: health merges newer-of.
let cronProgress = null;

let localAiCache = { at: 0, data: null };
let localAiProbeInFlight = false;

// Remember that Ollama has already been seen running on GPU in this process, so the UI
// keeps showing the GPU badge when the model is briefly idle between cycles.
let ollamaGpuSeen = false;

async function probeLocalAiEngines({ force = false } = {}) {
  if (!force && localAiCache.data && Date.now() - localAiCache.at < 15000) {
    return localAiCache.data;
  }
  if (localAiProbeInFlight) return localAiCache.data;
  localAiProbeInFlight = true;
  try {
    return await probeLocalAiEnginesUnlocked(force);
  } finally {
    localAiProbeInFlight = false;
  }
}

async function probeLocalAiEnginesUnlocked(force = false) {
  const models = [];
  const engines = [];
  const tryJson = async (url) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };

  // 1. Ollama (default 11434) + live GPU/VRAM offload check via /api/ps
  const ollamaHost = (process.env.OLLAMA_BASE_URL || process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const [ollamaTags, ollamaPs] = await Promise.all([
    tryJson(`${ollamaHost}/api/tags`),
    tryJson(`${ollamaHost}/api/ps`),
  ]);
  const runningGpu = (Array.isArray(ollamaPs?.models) ? ollamaPs.models : []).map((rm) => {
    const total = Number(rm.size) || 0;
    const vram = Number(rm.size_vram) || 0;
    return {
      model: rm.name || rm.model,
      sizeGB: +(total / 1e9).toFixed(2),
      vramGB: +(vram / 1e9).toFixed(2),
      gpuOffloadPct: total > 0 ? Math.round((vram / total) * 100) : 0,
    };
  });
  if (runningGpu.some((g) => g.gpuOffloadPct > 0)) ollamaGpuSeen = true;
  if (Array.isArray(ollamaTags?.models) && ollamaTags.models.length) {
    engines.push({
      engine: 'ollama',
      host: ollamaHost,
      count: ollamaTags.models.length,
      vulkanEnabled: process.env.OLLAMA_VULKAN === '1' || process.env.OLLAMA_INTEL_GPU === '1' || ollamaGpuSeen || runningGpu.some((g) => g.gpuOffloadPct > 0),
      runningGpu,
    });
    const rankModel = (m) => {
      const n = String(m?.name || m?.model || '').toLowerCase();
      if (/^qwen2\.5:3b/i.test(n)) return 100;
      if (/^llama3\.2:3b/i.test(n)) return 90;
      if (/(:[1-4]b|3b|mini)/i.test(n)) return 80;
      if (/^qwen2\.5:7b/i.test(n)) return 40;
      return 20;
    };
    const sortedOllama = [...ollamaTags.models].sort((a, b) => rankModel(b) - rankModel(a));
    for (const m of sortedOllama) {
      const name = m.name || m.model;
      if (!name) continue;
      models.push({
        engine: 'ollama',
        model: name,
        sizeGB: m.size ? +(m.size / 1e9).toFixed(1) : null,
        upstreamBase: `${ollamaHost}/v1`,
      });
    }
  }

  // 2. LM Studio (default 1234)
  const lmHost = (process.env.LMSTUDIO_URL || 'http://127.0.0.1:1234').replace(/\/+$/, '');
  const lmModels = await tryJson(`${lmHost}/v1/models`);
  if (Array.isArray(lmModels?.data) && lmModels.data.length) {
    engines.push({ engine: 'lmstudio', host: lmHost, count: lmModels.data.length });
    for (const m of lmModels.data) {
      if (!m?.id) continue;
      models.push({
        engine: 'lmstudio',
        model: m.id,
        sizeGB: null,
        upstreamBase: `${lmHost}/v1`,
      });
    }
  }

  // 3. llama.cpp / LocalAI (default 8080)
  const llamaHost = (process.env.LLAMACPP_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const llamaModels = await tryJson(`${llamaHost}/v1/models`);
  if (Array.isArray(llamaModels?.data) && llamaModels.data.length) {
    engines.push({ engine: 'llamacpp', host: llamaHost, count: llamaModels.data.length });
    for (const m of llamaModels.data) {
      if (!m?.id) continue;
      models.push({
        engine: 'llamacpp',
        model: m.id,
        sizeGB: null,
        upstreamBase: `${llamaHost}/v1`,
      });
    }
  }

  // 4. Colibri (JustVugg/colibri) — OpenAI-compatible, default port 8000
  const colibriHost = (process.env.COLIBRI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
  const colibriModels = await tryJson(`${colibriHost}/v1/models`);
  if (Array.isArray(colibriModels?.data) && colibriModels.data.length) {
    engines.push({ engine: 'colibri', host: colibriHost, count: colibriModels.data.length });
    for (const m of colibriModels.data) {
      if (!m?.id) continue;
      models.push({
        engine: 'colibri',
        model: m.id,
        sizeGB: null,
        upstreamBase: `${colibriHost}/v1`,
      });
    }
  }
  const data = {
    ok: models.length > 0,
    hostname: os.hostname(),
    cpus: os.cpus()?.length || 0,
    ramGB: +(os.totalmem() / 1e9).toFixed(1),
    engines,
    models,
    checkedAt: Date.now(),
  };
  localAiCache = { at: Date.now(), data };
  return data;
}

const ollamaWatchdog = {
  ok: false,
  lastOkAt: null,
  lastCheckAt: null,
  gpuOffloadPct: 0,
  loadedModels: [],
  consecutiveFails: 0,
  restarts: 0,
  lastRestartAt: null,
  lastWarmAt: null,
  warmModel: (process.env.OLLAMA_MODEL || 'qwen2.5:3b').trim(),
};

let healthDbCache = {
  at: 0,
  revision: 0,
  updatedAt: null,
  portfolio: null,
  stats: { cycles: 0, backtests: 0, deployments: 0 },
  ai: null,
  firm: null,
};

function refreshHealthDbCache() {
  try {
    let st = {};
    let updatedAt = null;
    if (isLocalSql()) {
      // Read the canonical SQLite row directly; parsing the 20MB JSON mirror here blocks health.
      const sql = getSqlDb();
      const row = sql.prepare('SELECT state, updated_at FROM firm_state WHERE id = ?').get('main');
      st = row?.state ? JSON.parse(row.state) : {};
      updatedAt = st.updatedAt || row?.updated_at || null;
    } else {
      const db = readDbFile();
      st = db.state || {};
      updatedAt = st.updatedAt || db.updatedAt || null;
    }
    const pf = st.paperPortfolio || null;
    const pool = st.settings?.pool?.entries || [];
    const dir = st.aiDirector || null;
    healthDbCache = {
      at: Date.now(),
      revision: st.stateRevision || 0,
      updatedAt,
      portfolio: pf
        ? {
          initialBalance: pf.initialBalance ?? 100000,
          cash: Math.round((pf.cash ?? 0) * 100) / 100,
          openPositions: Object.keys(pf.positions || {}).length,
          tradesCount: Math.max(Number(pf.totalTradesCount) || 0, (pf.trades || []).length),
          isActive: !!pf.isActive,
        }
        : null,
      stats: st.stats || { cycles: 0, backtests: 0, deployments: 0 },
      ai: {
        localModels: [...new Set(pool.filter((e) => e.provider === 'ollama').map((e) => e.model).filter(Boolean))],
        localEndpoints: [...new Set(pool.filter((e) => e.provider === 'ollama').map((e) => e.baseUrl || '').filter(Boolean))],
        poolCount: pool.length,
        lastAnswerAt: dir?.at || null,
        lastAnswerModel: dir?.model || null,
        lastAnswerSource: dir?.source || null,
        servedByLocalModel: /^ollama\//i.test(String(dir?.model || '')),
        telemetry: st.aiPoolTelemetry || null,
      },
      firm: {
        lastTickAt: st.lastTickAt || null,
        cycles: st.stats?.cycles || 0,
        liveDesks: (st.desks || []).filter((d) => d.status === 'live').length,
        desks: (st.desks || []).length,
        nostroBots: (st.nostro?.bots || []).filter((b) => b && b.status !== 'disabled' && b.status !== 'gate-closed').length,
        nostroBotsTotal: (st.nostro?.bots || []).length,
        nostroReady: (st.nostro?.bots || []).filter((b) => b && b.status !== 'disabled' && (b.readyFirms || []).length > 0).length,
        nostroAccounts: (st.nostro?.tradingRoom?.accounts || []).filter((a) => a && !a.policyDisabled && a.phase !== 'blown').length,
        orderBook: (st.orderBook || []).length,
        promotionBlocked: (st.desks || []).filter((d) => d.promotion && !d.promotion.ok).length,
        botEntitiesActive: (st.botEntities || []).filter((e) => e && e.status === 'active').length,
        botEntitiesAtGoal: (st.botEntities || []).filter((e) => e && e.status === 'graduated').length,
        innerBrainLab: st.innerBrainLab || null,
      },
    };
  } catch { /* keep last cached health metadata */ }
}

async function warmOllamaModel() {
  const host = (process.env.OLLAMA_BASE_URL || process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = ollamaWatchdog.warmModel || 'qwen2.5:3b';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 45_000);
  try {
    const r = await fetch(`${host}/api/generate`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: 'hi', options: { num_predict: 1 }, keep_alive: '30m', stream: false }),
    });
    if (r.ok) ollamaWatchdog.lastWarmAt = Date.now();
  } catch { /* non-fatal */ } finally {
    clearTimeout(t);
  }
}

async function runOllamaWatchdog() {
  const host = (process.env.OLLAMA_BASE_URL || process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  ollamaWatchdog.lastCheckAt = Date.now();
  const tryJson = async (url, ms = 3500) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      return r.ok ? await r.json() : null;
    } catch { return null; } finally { clearTimeout(t); }
  };
  const [tags, ps] = await Promise.all([tryJson(`${host}/api/tags`), tryJson(`${host}/api/ps`)]);
  if (Array.isArray(tags?.models) && tags.models.length > 0) {
    ollamaWatchdog.ok = true;
    ollamaWatchdog.lastOkAt = Date.now();
    ollamaWatchdog.consecutiveFails = 0;
    const loaded = Array.isArray(ps?.models) ? ps.models : [];
    ollamaWatchdog.loadedModels = loaded.map((m) => ({
      model: m.name || m.model,
      vramGB: +((Number(m.size_vram) || 0) / 1e9).toFixed(2),
      gpuOffloadPct: Number(m.size) > 0 ? Math.round(((Number(m.size_vram) || 0) / Number(m.size)) * 100) : 0,
    }));
    ollamaWatchdog.gpuOffloadPct = ollamaWatchdog.loadedModels.reduce((acc, m) => Math.max(acc, m.gpuOffloadPct), 0);
    return;
  }
  ollamaWatchdog.ok = false;
  ollamaWatchdog.consecutiveFails += 1;
  if (ollamaWatchdog.consecutiveFails >= 3 && process.platform === 'win32') {
    const bat = path.join(ROOT, 'scripts', 'start-ollama.bat');
    if (!ollamaWatchdog.lastRestartAt || Date.now() - ollamaWatchdog.lastRestartAt > 120_000) {
      ollamaWatchdog.restarts += 1;
      ollamaWatchdog.lastRestartAt = Date.now();
      ollamaWatchdog.consecutiveFails = 0;
      console.warn('[Ollama Watchdog] 3 consecutive failures — triggering AltaOllamaServe task / Intel Arc launcher');
      try {
        // Trigger Windows Scheduled Task first (clean session management); fallback to headless-safe start-ollama.bat
        const tsChild = spawn('schtasks.exe', ['/run', '/tn', 'AltaOllamaServe'], { detached: true, stdio: 'ignore', windowsHide: true });
        tsChild.unref();
        tsChild.on('error', () => {
          if (fs.existsSync(bat)) {
            const child = spawn('cmd.exe', ['/c', bat], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true });
            child.unref();
          }
        });
      } catch (err) {
        console.warn('[Ollama Watchdog] Failed to restart Ollama:', err.message);
      }
    }
  }
}

function buildHealthPayload() {
  if (!healthDbCache.at) refreshHealthDbCache();
  const mergedFirm = healthDbCache.firm ? mergeCronProgress(healthDbCache.firm, cronProgress) : null;
  const supaEnv = getSupaEnv();
  return {
    ok: true,
    mode: 'base-server',
    hostname: os.hostname(),
    platform: process.platform,
    node: process.version,
    port: PORT,
    lanUrls: getLanUrls(),
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    localAi: localAiCache.data
      ? {
        ok: localAiCache.data.ok,
        modelsCount: localAiCache.data.models.length,
        models: localAiCache.data.models.map((m) => m.model),
        probedAt: localAiCache.at ? new Date(localAiCache.at).toISOString() : null,
        stale: Date.now() - localAiCache.at > 120000,
      }
      : { ok: false, modelsCount: 0, models: [], probedAt: null, stale: true },
    ollama: {
      ok: ollamaWatchdog.ok,
      gpuOffloadPct: ollamaWatchdog.gpuOffloadPct,
      loadedModels: ollamaWatchdog.loadedModels,
      lastOkAt: ollamaWatchdog.lastOkAt,
      lastWarmAt: ollamaWatchdog.lastWarmAt,
      restarts: ollamaWatchdog.restarts,
    },
    ai: {
      ...(healthDbCache.ai || { localModels: [], localEndpoints: [], poolCount: 0, lastAnswerAt: null, lastAnswerModel: null, lastAnswerSource: null, servedByLocalModel: false }),
      hostLocalModels: (localAiCache.data?.models || []).map((m) => m.model),
      localAiOk: !!(localAiCache.data?.ok),
    },
    revision: healthDbCache.revision,
    updatedAt: healthDbCache.updatedAt,
    sync: {
      supabaseConfigured: isLocalSql() ? false : supaEnv.configured,
      supabaseConnected: isLocalSql() ? false : syncStatus.supabaseConnected,
      localSqlite: isLocalSql(),
      cloudApiConfigured: !!CLOUD_API_URL,
      cloudApiConnected: syncStatus.cloudApiConnected,
      lastCloudSyncAt: syncStatus.lastCloudSyncAt,
      lastCloudSyncProvider: syncStatus.lastCloudSyncProvider,
      lastCloudSyncError: syncStatus.lastCloudSyncError,
      cloudApiError: syncStatus.cloudApiError,
      localCronEnabled: ENABLE_LOCAL_CRON,
      cronRunning: !!syncStatus.cronRunning,
      cronIntervalMin: Math.round(CRON_INTERVAL_MS / 60000),
      lastCronAt: syncStatus.lastCronAt,
      lastCronError: syncStatus.lastCronError,
      nextCronInSec: syncStatus.nextCronAt ? Math.max(0, Math.round((syncStatus.nextCronAt - Date.now()) / 1000)) : null,
    },
    portfolio: healthDbCache.portfolio,
    stats: cronProgress && (Number(cronProgress.cycles) || 0) > (Number(healthDbCache.stats?.cycles) || 0)
      ? { ...healthDbCache.stats, cycles: Number(cronProgress.cycles) }
      : healthDbCache.stats,
    firm: healthDbCache.firm
      ? {
        ...mergedFirm,
        lastTickAgeMin: mergedFirm?.lastTickAt ? Math.round((Date.now() - mergedFirm.lastTickAt) / 60000) : null,
      }
      : null,
  };
}

// Optional site-wide login for remote access (phone over a tunnel / Docker). Loopback stays open.
const BASIC_AUTH = (process.env.ALTA_BASIC_AUTH || '').trim();
function isLoopbackReq(req) {
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}
function basicAuthOk(req) {
  if (!BASIC_AUTH || isLoopbackReq(req)) return true;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Basic ')) {
    const given = Buffer.from(auth.slice(6), 'base64');
    const want = Buffer.from(BASIC_AUTH);
    if (given.length === want.length && crypto.timingSafeEqual(given, want)) return true;
  }
  return auth === `Bearer ${BASE_SERVER_TOKEN}` && !!BASE_SERVER_TOKEN;
}
const server = http.createServer(async (req, res) => {
  const CORS_HEADERS = getCorsHeaders(req);
  if (!basicAuthOk(req)) {
    res.writeHead(401, { ...CORS_HEADERS, 'WWW-Authenticate': 'Basic realm=\"Alta Capital\", charset=\"UTF-8\"', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Authentication required');
    return;
  }
  const urlObj = new URL(req.url || '/', `http://localhost:${PORT}`);
  let pathname = '/';
  try {
    pathname = decodeURIComponent(urlObj.pathname);
  } catch {
    res.writeHead(400, { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  if (pathname === '/api/ai-research') {
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(getResearchNotes(Number(new URL(req.url, 'http://x').searchParams.get('limit')) || 10)));
    return;
  }

  if (pathname === '/api/ai-research/run' && req.method === 'POST') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (!allowServerRate(req, 'ai_research_run', 6, 60_000)) {
      res.writeHead(429, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
      return;
    }
    const out = await runResearchPass();
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out));
    return;
  }
  if (pathname === '/api/health') {
    // Never block health on engine probes (each probe has its own timeout and may be slow).
    // Return the cached probe immediately and refresh it in the background when it is old.
    if (!localAiCache.data || Date.now() - localAiCache.at > 15000) {
      probeLocalAiEngines({ force: true }).catch(() => {});
    }
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(buildHealthPayload()));
    return;
  }

  // Server-sent events for data/research. A browser tab is throttled to roughly one timer tick a
  // minute while it is hidden or unfocused, so any polling loop inside the page falls minutes behind
  // the optimizer daemon. Network events are not throttled: the server watches the directory and
  // pushes a ping the moment a file is replaced, and the open screen re-reads the files then.
  if (pathname === '/api/research/stream') {
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: hello\ndata: {"at":${Date.now()}}\n\n`);
    const researchDir = path.join(ROOT, 'data', 'research');
    let pending = null;
    const push = (file) => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => {
        pending = null;
        try { res.write(`data: {"at":${Date.now()},"file":${JSON.stringify(file)}}\n\n`); } catch { /* client gone */ }
      }, 250);
    };
    let watcher = null;
    try {
      watcher = fs.watch(researchDir, (_event, file) => {
        if (file && !String(file).endsWith('.json')) return;
        push(String(file || ''));
      });
    } catch { /* directory missing: the heartbeat below still keeps the stream open */ }
    const beat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 20_000);
    const close = () => {
      clearInterval(beat);
      if (pending) clearTimeout(pending);
      if (watcher) { try { watcher.close(); } catch { /* already closed */ } }
    };
    req.on('close', close);
    res.on('close', close);
    return;
  }

  if (pathname === '/api/sync') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    const out = await syncBaseServerWithCloud({ forcePush: true });
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ...out, health: buildHealthPayload() }));
    return;
  }

  if (pathname === '/api/db' || pathname === '/.netlify/functions/db') {
    if (req.method === 'POST' && !isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    try {
      const raw = req.method === 'POST' ? await readBody(req, 16 * 1024 * 1024) : '';
      const bodyObj = raw ? JSON.parse(raw) : {};
      const out = await handleDbRequest(req.method, bodyObj);
      // Every local action (click in the UI) merged into the Base DB → push to the Cloudflare mirror
      // immediately (debounced), so remote devices see it right away.
      if (req.method === 'POST' && out?.ok && out?.state) {
        scheduleCloudSync(600);
      }
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // Run the real AI director once and report which model in the pool answered. This is the
  // same call the 24/7 cycle makes, so a phone can prove the ASUS model without waiting
  // for a full cron round.
  if ((pathname === '/api/ai-director' || pathname === '/.netlify/functions/ai-director') && req.method === 'POST') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (!allowServerRate(req, 'ai_director', 6, 60_000)) {
      res.writeHead(429, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
      return;
    }
    const started = Date.now();
    try {
      const { store } = await import('./src/store.js');
      const pulled = await handleDbRequest('GET', { action: 'pull' }).catch(() => null);
      if (pulled?.state) store.state = pulled.state;
      const ai = await import('./src/ai.js');
      const out = await ai.runAiDirector({ useFallback: false });
      let pushed = false;
      try {
        pushed = !!(await handleDbRequest('POST', { action: 'push_state', state: store.state }))?.ok;
      } catch { /* the answer still counts; the cycle pushes later */ }
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: !!out.ok,
        provider: out.provider || null,
        model: out.model || null,
        source: out.source || null,
        focusDesk: out.plan?.focusDesk || null,
        strategyId: out.plan?.strategyId || null,
        attempts: (out.attempts || []).map((a) => ({ provider: a.provider, model: a.model, error: a.error })),
        durationMs: Date.now() - started,
        pushedToState: pushed,
        localServed: /^ollama$/i.test(String(out.provider || '')),
      }));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message, durationMs: Date.now() - started }));
    }
    return;
  }

  if (pathname === '/api/brain-db') {
    const sym = urlObj.searchParams.get('symbol');
    const tf = urlObj.searchParams.get('tf') || '1d';
    const payload = {
      ...getBrainStats(),
      ...(sym ? {
        priors: queryBrainPriors(sym, tf),
        lessons: getProvenAiLessons({ symbol: sym, limit: 10 }),
      } : {
        recentLessons: getProvenAiLessons({ limit: 8 }),
      }),
    };
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return;
  }

  if (pathname === '/api/bot-entities') {
    const entities = listBotEntities({ statuses: ['active', 'graduated'], limit: 40 });
    const trashed = listBotEntities({ statuses: ['trashed'], limit: 12 });
    const payload = {
      ok: true,
      engine: 'Node 24 Native SQLite (WAL)',
      initialCapital: 10000,
      goalCapital: 100000,
      entities,
      trashedEntities: trashed,
      activeCount: entities.filter((e) => e.status === 'active').length,
      goalReachedCount: entities.filter((e) => e.status === 'graduated').length,
      lab: brainMetaGet('innerBrainLab'),
      capacity: getDbCapacity(),
      brain: getBrainStats(),
    };
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return;
  }

  if (pathname === '/api/gann-brain') {
    if (req.method === 'POST') {
      // Manual trigger from the Gann module (research now / proof now / full step).
      try {
        const raw = await readBody(req);
        const body = raw ? JSON.parse(raw) : {};
        const action = String(body.action || 'research');
        const st = readCanonicalLocalState() || {};
        const mod = await import('./src/gann_brain.mjs');
        const brain = await import('./brain_db.mjs');
        let result = null;
        if (action === 'research') {
          result = await mod.runGannResearchStep(st, { brain, force: true, budgetMs: 40000, log: (m) => console.log(m) });
        } else if (action === 'proof') {
          result = await mod.runGannProofStep(st, { brain, maxSeries: 6, budgetMs: 40000, log: (m) => console.log(m) });
        } else {
          result = await mod.runGannBrainStep(st, { budgetMs: 60000, forceResearch: action === 'all', log: (m) => console.log(m) });
        }
        if (st.gannBrain) {
          try { await handleDbRequest('POST', { action: 'push_state', state: st }); } catch { /* sync loop will carry it */ }
        }
        const report = await mod.getGannBrainReport({ state: st });
        res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, action, result, report }));
      } catch (err) {
        res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }
    try {
      const { getGannBrainReport } = await import('./src/gann_brain.mjs');
      const st = readCanonicalLocalState() || {};
      const report = await getGannBrainReport({ state: st });
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(report));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/gann-academy' || pathname.startsWith('/api/gann-academy/lesson/')) {
    try {
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      const rootDir = pathMod.resolve('.');
      const acDir = pathMod.join(rootDir, 'data', 'gann', 'academy');
      const curPath = pathMod.join(acDir, 'curriculum.json');
      if (!fsMod.existsSync(curPath)) throw new Error('Academy curriculum not found');
      const curriculum = JSON.parse(fsMod.readFileSync(curPath, 'utf8'));
      const list = Array.isArray(curriculum.lessons) ? curriculum.lessons : [];
      const onlyLesson = pathname.startsWith('/api/gann-academy/lesson/')
        ? decodeURIComponent(pathname.slice('/api/gann-academy/lesson/'.length))
        : null;
      const lessons = [];
      for (const entry of list) {
        if (onlyLesson && entry.id !== onlyLesson) continue;
        try {
          const rel = String(entry.file || `lessons/${entry.id}.json`).replace(/\\/g, '/');
          const file = pathMod.join(acDir, rel);
          if (!file.startsWith(acDir + pathMod.sep)) continue;
          const lesson = JSON.parse(fsMod.readFileSync(file, 'utf8'));
          lessons.push({ ...lesson, order: entry.order ?? lesson.order ?? lessons.length + 1 });
        } catch { /* skip broken or missing lesson file */ }
      }
      lessons.sort((a, b) => (a.order || 0) - (b.order || 0));
      let proofs = null;
      try { proofs = JSON.parse(fsMod.readFileSync(pathMod.join(rootDir, 'data', 'gann', 'technique_proofs.json'), 'utf8')); } catch { /* ignore */ }
      let ledger = null;
      try {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(pathMod.join(rootDir, 'data', 'alta.db'), { readOnly: true });
        try {
          const entries = Number(db.prepare('SELECT COUNT(*) AS n FROM gann_forecast_ledger').get()?.n ?? 0);
          const scored = Number(db.prepare('SELECT COUNT(*) AS n FROM gann_forecast_scores').get()?.n ?? 0);
          const latest = Number(db.prepare('SELECT MAX(issued_at_ts) AS t FROM gann_forecast_ledger').get()?.t ?? 0);
          ledger = { entries, scored, latestIssuedAt: latest || null };
        } finally { try { db.close(); } catch { /* ignore */ } }
      } catch { /* ledger unavailable */ }
      let lastRunAt = null;
      try { lastRunAt = JSON.parse(fsMod.readFileSync(pathMod.join(rootDir, 'data', 'gann', 'daily_run_last.json'), 'utf8'))?.startedAt || null; } catch { /* ignore */ }
      const out = onlyLesson
        ? { ok: true, lesson: lessons[0] || null, proofs, ledger }
        : { ok: true, curriculum: { schema: curriculum.schema, title: curriculum.title, subtitle: curriculum.subtitle, updatedAt: curriculum.updatedAt }, lessons, proofs, ledger, lastRunAt };
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(404, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/gann-daily') {
    try {
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      const rootDir = pathMod.resolve('.');
      const dailyDir = pathMod.join(rootDir, 'data', 'gann', 'daily');
      const htmlDir = pathMod.join(rootDir, 'reports', 'gann-daily');
      const syms = fsMod.existsSync(dailyDir) ? fsMod.readdirSync(dailyDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort() : [];
      const items = [];
      for (const sym of syms) {
        try {
          const a = JSON.parse(fsMod.readFileSync(pathMod.join(dailyDir, `${sym}.json`), 'utf8'));
          items.push({
            symbol: a.symbol, asOfDate: a.asOfDate, lastClose: a.lastBar?.close, anchor: a.anchor,
            completedCounts: a.completedCounts, squareLevel: a.squareLevel, reactionTable: a.reactionTable,
            levels: a.levels, squaring: a.squaring, nearestLevel: a.nearestLevel, distanceToNearestLevelPct: a.distanceToNearestLevelPct,
            weeklyClosesAbove: a.weeklyClosesAbove?.length ?? 0, lastClosedWeeklyClose: a.lastClosedWeeklyClose,
            touchDayCount: a.touchDayCount, touchEpisodeCount: a.touchEpisodeCount, touches: a.touches,
            outlook: a.outlook, cardId: a.cardId, cardName: a.cardName, cardVersion: a.cardVersion,
            cardProofLabel: a.cardProofLabel, generatedAt: a.generatedAt,
            pageUrl: `/api/gann-daily/page/${encodeURIComponent(sym)}`,
          });
        } catch { /* skip broken file */ }
      }
      const lastRunPath = pathMod.join(rootDir, 'data', 'gann', 'daily_run_last.json');
      let lastRun = null;
      try { lastRun = JSON.parse(fsMod.readFileSync(lastRunPath, 'utf8')); } catch { /* ignore */ }
      let proof = null;
      try { proof = JSON.parse(fsMod.readFileSync(pathMod.join(rootDir, 'data', 'gann', 'technique_proofs.json'), 'utf8')); } catch { /* ignore */ }
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        watchlist: ['PLTR', 'SPY', 'NVDA', 'MSFT', 'COIN', 'GLD'],
        items,
        lastRunAt: lastRun?.startedAt || null,
        proof: proof ? { cardId: proof.cardId, verdict: proof.verdict, verdictReason: proof.verdictReason, totalSamples: proof.totalSamples, generatedAt: proof.generatedAt } : null,
        pageCount: fsMod.existsSync(htmlDir) ? fsMod.readdirSync(htmlDir).filter((f) => f.endsWith('.html')).length : 0,
      }));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname.startsWith('/api/gann-daily/page/')) {
    try {
      const sym = decodeURIComponent(pathname.slice('/api/gann-daily/page/'.length)).toUpperCase();
      if (!/^[A-Z0-9.^-]{1,12}$/.test(sym)) throw new Error('invalid symbol');
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      const file = pathMod.join(pathMod.resolve('.'), 'reports', 'gann-daily', `${sym}.html`);
      if (!fsMod.existsSync(file)) {
        res.writeHead(404, { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Daily page not found');
        return;
      }
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fsMod.readFileSync(file));
    } catch (err) {
      res.writeHead(400, { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Bad request: ${err.message}`);
    }
    return;
  }

  if (pathname === '/api/copy-brain') {
    if (req.method === 'POST') {
      // Manual trigger from the Copy-Trading screen: sync real lead traders, learn their
      // patterns, build mimic bots and follow live positions now.
      try {
        const raw = await readBody(req);
        const body = raw ? JSON.parse(raw) : {};
        const st = readCanonicalLocalState() || {};
        const mod = await import('./src/copy_trader_brain.mjs');
        const result = await mod.runCopyTraderBrainStep(st, {
          budgetMs: 120000,
          maxTraders: Math.max(1, Math.min(24, Number(body.maxTraders) || 12)),
          log: (m) => console.log(m),
        });
        if (st.copyTraderBrain) {
          try { await handleDbRequest('POST', { action: 'push_state', state: st }); } catch { /* sync loop will carry it */ }
        }
        const report = mod.getCopyBrainReport();
        res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: !!result.ok, result, report }));
      } catch (err) {
        res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }
    try {
      const { getCopyBrainReport } = await import('./src/copy_trader_brain.mjs');
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(getCopyBrainReport()));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/local-ai/status') {
    const info = await probeLocalAiEngines();
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(info));
    return;
  }

  if (pathname === '/api/local-ai/v1/chat/completions' || pathname === '/api/local-ai/chat') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: 'Method not allowed' } }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: 'Unauthorized' } }));
      return;
    }
    try {
      const raw = await readBody(req);
      const parsed = raw ? JSON.parse(raw) : {};
      const info = await probeLocalAiEngines();
      const targetModel = parsed.model || info.models[0]?.model;
      const matched = info.models.find((m) => m.model === targetModel) || info.models[0];
      if (!matched) {
        res.writeHead(503, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: 'אין מנוע AI מקומי פעיל על שרת הבסיס (הפעל Ollama או הרץ scripts/install-local-ai-windows.ps1)' } }));
        return;
      }
      const upstreamUrl = `${matched.upstreamBase}/chat/completions`;
      // Colibri (the local MoE brain) generates at ~1 tok/s: it needs a decision-sized
      // token budget and a long timeout, while the small Ollama models stay snappy.
      const isColibri = matched.engine === 'colibri';
      const upstreamCtrl = new AbortController();
      const upstreamTimer = setTimeout(() => upstreamCtrl.abort(), isColibri ? 900_000 : 90_000);
      req.on('close', () => {
        if (!res.writableEnded) upstreamCtrl.abort();
      });
      const safeMaxTokens = Math.max(32, Math.min(Number(parsed.max_tokens) || 400, isColibri ? 700 : 600));
      let upstreamRes;
      try {
        upstreamRes = await fetch(upstreamUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: upstreamCtrl.signal,
          body: JSON.stringify({
            ...parsed,
            model: matched.model,
            max_tokens: safeMaxTokens,
            stream: false,
          }),
        });
      } finally {
        clearTimeout(upstreamTimer);
      }
      const txt = await upstreamRes.text();
      res.writeHead(upstreamRes.status, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(502, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: `Local AI proxy error: ${err.message}` } }));
    }
    return;
  }

  if (pathname === '/api/llm' || pathname === '/.netlify/functions/llm') {
    if (!allowServerRate(req, 'llm', 30, 60_000)) {
      res.writeHead(429, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
      return;
    }
    try {
      const { handler: llmHandler } = await import('./netlify/functions/llm.mjs');
      const raw = req.method === 'POST' ? await readBody(req, 16 * 1024 * 1024) : '';
      const out = await llmHandler({ httpMethod: req.method, body: raw });
      res.writeHead(out.statusCode || 200, { ...CORS_HEADERS, ...(out.headers || { 'Content-Type': 'application/json; charset=utf-8' }) });
      res.end(out.body);
    } catch (err) {
      res.writeHead(err.statusCode || 502, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: err.message } }));
    }
    return;
  }

  async function handleIndicatorsRequest(q) {
    // Standard indicator series for one symbol/timeframe, computed from
    // raw_bars (closed bars only) by the shared library src/indicators.js —
    // the same code path the strategies and both chart UIs use.
    const TF_MS = { '15m': 15 * 60e3, '1h': 3600e3, '4h': 4 * 3600e3, '1d': 24 * 3600e3 };
    const symbol = String(q.symbol || 'BTCUSDT').toUpperCase();
    const tf = TF_MS[q.tf] ? q.tf : '1d';
    const limit = Math.min(2000, Math.max(50, Number(q.limit) || 500));
    const { DatabaseSync } = await import('node:sqlite');
    const ind = await import('./src/indicators.js');
    const root = path.dirname(fileURLToPath(import.meta.url));
    const db = new DatabaseSync(path.join(root, 'data', 'alta.db'), { readOnly: true });
    let rows;
    try {
      rows = db.prepare('SELECT ts, open o, high h, low l, close c, volume v FROM raw_bars WHERE symbol = ? AND tf = ? ORDER BY ts DESC LIMIT ?')
        .all(symbol, tf, limit).reverse();
    } finally { db.close(); }
    const now = Date.now();
    const candles = rows.filter((r) => r.ts + TF_MS[tf] <= now);
    if (candles.length < 30) return { ok: false, error: `not enough closed bars for ${symbol} ${tf}`, bars: candles.length };
    const closes = candles.map((c) => c.c);
    const pts = (arr) => candles
      .map((c, i) => (arr[i] == null || !Number.isFinite(arr[i]) ? null : { time: Math.floor(c.ts / 1000), value: +arr[i].toFixed(4) }))
      .filter(Boolean);
    const lastOf = (arr) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null && Number.isFinite(arr[i])) return +arr[i].toFixed(4); return null; };
    const rsiS = ind.rsi(closes, 14);
    const adxS = ind.adx(candles, 14);
    const atrS = ind.atr(candles, 14);
    const bb = ind.bollinger(closes, 20, 2);
    const m = ind.macd(closes, 12, 26, 9);
    const st = ind.stochastic(candles, 14, 3, 3);
    return {
      ok: true, symbol, tf, bars: candles.length,
      source: 'raw_bars (closed bars only) · shared library src/indicators.js',
      series: {
        sma20: pts(ind.sma(closes, 20)), sma50: pts(ind.sma(closes, 50)),
        ema20: pts(ind.ema(closes, 20)), ema50: pts(ind.ema(closes, 50)), ema200: pts(ind.ema(closes, 200)),
        vwap: pts(ind.vwap(candles)),
        bollingerUpper: pts(bb.upper), bollingerMid: pts(bb.mid), bollingerLower: pts(bb.lower),
        rsi14: pts(rsiS),
        macdLine: pts(m.line), macdSignal: pts(m.signal), macdHist: pts(m.hist),
        stochK: pts(st.k), stochD: pts(st.d),
        adx14: pts(adxS), atr14: pts(atrS),
      },
      last: {
        close: closes[closes.length - 1],
        ema20: lastOf(ind.ema(closes, 20)), ema50: lastOf(ind.ema(closes, 50)), ema200: lastOf(ind.ema(closes, 200)),
        rsi14: lastOf(rsiS), adx14: lastOf(adxS), atr14: lastOf(atrS),
        macdHist: lastOf(m.hist), stochK: lastOf(st.k), stochD: lastOf(st.d),
      },
    };
  }

  if (pathname === '/api/indicators') {
    try {
      const q = Object.fromEntries(urlObj.searchParams.entries());
      const out = await handleIndicatorsRequest(q);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(502, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/market' || pathname === '/.netlify/functions/market') {
    try {
      const q = Object.fromEntries(urlObj.searchParams.entries());
      const out = await handleMarketRequest(q);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(502, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/traders' || pathname === '/.netlify/functions/traders') {
    try {
      const q = Object.fromEntries(urlObj.searchParams.entries());
      const out = await handleTradersRequest(q);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(502, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/predictions' || pathname === '/.netlify/functions/predictions') {
    try {
      const q = Object.fromEntries(urlObj.searchParams.entries());
      const out = await handlePredictionsRequest(q);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(502, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/prop-bridge') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (!allowServerRate(req, 'prop_bridge', 20, 60_000)) {
      res.writeHead(429, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
      return;
    }
    try {
      const rawBody = await readBody(req);
      const webReq = new Request(`http://localhost:${PORT}/api/prop-bridge`, {
        method: req.method || 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: req.method === 'POST' ? rawBody : undefined,
      });
      const resp = await handlePropBridgeRequest(webReq);
      const txt = await resp.text();
      res.writeHead(resp.status || 200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(err.statusCode || 500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/broker-bridge') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (!allowServerRate(req, 'broker_bridge', 20, 60_000)) {
      res.writeHead(429, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
      return;
    }
    try {
      const rawBody = await readBody(req);
      const webReq = new Request(`http://localhost:${PORT}/api/broker-bridge`, {
        method: req.method || 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: req.method === 'POST' ? rawBody : undefined,
      });
      const resp = await handleBrokerBridgeRequest(webReq);
      const txt = await resp.text();
      res.writeHead(resp.status || 200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(err.statusCode || 500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/polymarket-5m') {
    try {
      const rawBody = req.method === 'POST' ? await readBody(req) : undefined;
      const webReq = new Request(`http://localhost:${PORT}${req.url || '/api/polymarket-5m'}`, {
        method: req.method || 'GET',
        headers: { 'Content-Type': 'application/json' },
        body: rawBody,
      });
      const resp = await handlePolymarket5mRequest(webReq);
      const txt = await resp.text();
      res.writeHead(resp.status || 200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/launch-desk') {
    try {
      const rawBody = req.method === 'POST' ? await readBody(req) : undefined;
      const webReq = new Request(`http://localhost:${PORT}${req.url || '/api/launch-desk'}`, {
        method: req.method || 'GET',
        headers: { 'Content-Type': 'application/json' },
        body: rawBody,
      });
      const resp = await handleLaunchDeskRequest(webReq);
      const txt = await resp.text();
      res.writeHead(resp.status || 200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/top10-traders') {
    try {
      const webReq = new Request(`http://localhost:${PORT}${req.url || '/api/top10-traders'}`, {
        method: req.method || 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      const resp = await handleTop10TradersRequest(webReq);
      const txt = await resp.text();
      res.writeHead(resp.status || 200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/trader-skill') {
    try {
      const webReq = new Request(`http://localhost:${PORT}${req.url || '/api/trader-skill'}`, {
        method: req.method || 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      const resp = await handleTraderSkillRequest(webReq);
      const txt = await resp.text();
      res.writeHead(resp.status || 200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(txt);
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/x-agent/status') {
    try {
      const st = await getXAgentStatus();
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ...st,
        job: {
          busy: xAgentJob.busy,
          mode: xAgentJob.mode,
          startedAt: xAgentJob.startedAt,
          lastError: xAgentJob.lastError,
        },
      }));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/x-agent/config') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    try {
      const raw = await readBody(req);
      const patch = raw ? JSON.parse(raw) : {};
      const next = saveXAgentConfig(patch);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, config: next }));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/x-agent/login') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (xAgentJob.busy) {
      res.writeHead(409, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: `סוכן X כבר פעיל כרגע (${xAgentJob.mode})` }));
      return;
    }
    xAgentJob.busy = true;
    xAgentJob.mode = 'login';
    xAgentJob.startedAt = Date.now();
    xAgentJob.lastError = null;
    // Launch visible browser asynchronously so user has time to enter credentials & 2FA
    launchXLogin().then((result) => {
      xAgentJob.lastResult = result;
      xAgentJob.lastError = result.ok ? null : (result.error || 'התחברות לא הושלמה');
    }).catch((err) => {
      xAgentJob.lastError = err.message;
    }).finally(() => {
      xAgentJob.busy = false;
      xAgentJob.mode = null;
      xAgentJob.startedAt = null;
    });
    res.writeHead(202, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      started: true,
      message: 'חלון דפדפן גלוי נפתח במחשב שלך — התחבר לחשבון X שיצרת לרוני. לאחר ההתחברות החלון ייסגר אוטומטית והסשן יישמר.',
    }));
    return;
  }

  if (pathname === '/api/x-agent/scan') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (xAgentJob.busy) {
      res.writeHead(409, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: `סוכן X כבר עסוק במשימה (${xAgentJob.mode})` }));
      return;
    }
    xAgentJob.busy = true;
    xAgentJob.mode = 'scan';
    xAgentJob.startedAt = Date.now();
    xAgentJob.lastError = null;
    try {
      const raw = await readBody(req);
      const opts = raw ? JSON.parse(raw) : {};
      const out = await runXFundamentalScan(opts);
      xAgentJob.lastResult = out;
      xAgentJob.lastError = out.ok ? null : (out.error || out.reason || 'סריקה נכשלה');
      if (out.ok && out.report) {
        persistXResearchToBaseDb(out.report);
        syncBaseServerWithCloud({ forcePush: true }).catch(() => {});
      }
      res.writeHead(out.ok ? 200 : 400, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      xAgentJob.lastError = err.message;
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    } finally {
      xAgentJob.busy = false;
      xAgentJob.mode = null;
      xAgentJob.startedAt = null;
    }
    return;
  }

  if (pathname === '/api/whatsapp-agent/qr') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    try {
      if (!fs.existsSync(WA_QR_PATH)) {
        res.writeHead(404, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'QR not ready yet' }));
        return;
      }
      const png = fs.readFileSync(WA_QR_PATH);
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      res.end(png);
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/whatsapp-agent/status') {
    try {
      const st = await getWhatsAppAgentStatus();
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ...st,
        job: {
          busy: waAgentJob.busy,
          mode: waAgentJob.mode,
          startedAt: waAgentJob.startedAt,
          lastError: waAgentJob.lastError,
        },
      }));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/whatsapp-agent/config') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    try {
      const raw = await readBody(req);
      const patch = raw ? JSON.parse(raw) : {};
      const next = saveWhatsAppConfig(patch);
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, config: next }));
    } catch (err) {
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (pathname === '/api/whatsapp-agent/login') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (waAgentJob.busy) {
      res.writeHead(409, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: `סוכן וואטסאפ כבר פעיל כרגע (${waAgentJob.mode})` }));
      return;
    }
    waAgentJob.busy = true;
    waAgentJob.mode = 'login';
    waAgentJob.startedAt = Date.now();
    waAgentJob.lastError = null;
    console.log('[WhatsApp Agent] Launching visible Chrome for WhatsApp Web QR login...');
    launchWhatsAppLogin().then((result) => {
      waAgentJob.lastResult = result;
      waAgentJob.lastError = result.ok ? null : (result.error || 'התחברות וואטסאפ לא הושלמה');
      if (result.ok) {
        console.log(`[WhatsApp Agent] Login succeeded (${result.discoveredGroups?.length || 0} chats detected).`);
      } else {
        console.error(`[WhatsApp Agent] Login failed: ${waAgentJob.lastError}`);
      }
    }).catch((err) => {
      waAgentJob.lastError = err.message;
      console.error(`[WhatsApp Agent] Login exception: ${err.message}`);
    }).finally(() => {
      waAgentJob.busy = false;
      waAgentJob.mode = null;
      waAgentJob.startedAt = null;
    });
    res.writeHead(202, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      started: true,
      message: 'חלון Chrome גלוי נפתח ל-WhatsApp Web במחשב שלך — סרוק את קוד ה-QR מהטלפון (מכשירים מקושרים). לאחר הטעינה החלון ייסגר והחיבור יישמר.',
    }));
    return;
  }

  if (pathname === '/api/whatsapp-agent/scan') {
    if (req.method !== 'POST') {
      res.writeHead(405, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (waAgentJob.busy) {
      res.writeHead(409, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: `סוכן וואטסאפ כבר עסוק במשימה (${waAgentJob.mode})` }));
      return;
    }
    waAgentJob.busy = true;
    waAgentJob.mode = 'scan';
    waAgentJob.startedAt = Date.now();
    waAgentJob.lastError = null;
    try {
      const raw = await readBody(req);
      const opts = raw ? JSON.parse(raw) : {};
      const out = await runWhatsAppGroupScan(opts);
      waAgentJob.lastResult = out;
      waAgentJob.lastError = out.ok ? null : (out.error || 'סריקת וואטסאפ נכשלה');
      if (out.ok && out.report) {
        persistWhatsAppReportToBaseDb(out.report);
        syncBaseServerWithCloud({ forcePush: true }).catch(() => {});
      }
      res.writeHead(out.ok ? 200 : 400, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      waAgentJob.lastError = err.message;
      res.writeHead(500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    } finally {
      waAgentJob.busy = false;
      waAgentJob.mode = null;
      waAgentJob.startedAt = null;
    }
    return;
  }

  if (pathname === '/api/firm-cron' || pathname === '/.netlify/functions/firm-cron') {
    if (!isAuthorized(req)) {
      res.writeHead(401, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
      return;
    }
    if (!allowServerRate(req, 'firm_cron', 6, 60_000)) {
      res.writeHead(429, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
      return;
    }
    try {
      const raw = req.method === 'POST' ? await readBody(req, 16 * 1024 * 1024) : '';
      const bodyObj = raw ? JSON.parse(raw) : {};
      const out = await runFirmCronJob({ cycles: Number(bodyObj.cycles) || 2, deep: !!bodyObj.deep });
      syncStatus.lastCronAt = new Date().toISOString();
      syncBaseServerWithCloud({ forcePush: true }).catch(() => {});
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(err.statusCode || 500, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // Strict static-asset allowlist (never serve .env, .git, databases, or server-side scripts)
  const relPath = pathname === '/' ? '/index.html' : pathname.replace(/\\/g, '/');
  const isAllowedStatic = (
    relPath === '/index.html' ||
    relPath === '/manifest.webmanifest' ||
    relPath === '/sw.js' ||
    relPath === '/.well-known/security.txt' ||
    relPath === '/data/state.json' ||
    relPath.startsWith('/assets/') ||
    relPath.startsWith('/src/') ||
    relPath.startsWith('/strategies/') ||
    (relPath.startsWith('/data/research/') && relPath.endsWith('.json'))
  );
  if (!isAllowedStatic || isSensitiveAssetPath(relPath)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const normalizedRel = path.posix.normalize(relPath).replace(/^\/+/, '');
  let filePath = path.resolve(ROOT, normalizedRel);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  try {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const data = fs.readFileSync(filePath);
    const mime = MIME[ext] || (ext === '.txt' ? 'text/plain; charset=utf-8' : 'application/octet-stream');
    const secHeaders = {
      ...SECURITY_HEADERS,
      ...(ext === '.html' ? { 'Content-Security-Policy': PAGE_CSP } : {}),
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
    };
    res.writeHead(200, secHeaders);
    res.end(data);
  } catch {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(PORT, HOST, () => {
  const urls = getLanUrls();
  console.log('==============================================================');
  console.log('[Alta Capital] Always-On Base Server + Cloud Sync ACTIVE');
  console.log(`  Local URLs: ${urls.join('  |  ')}`);
  console.log(`  Local DB: ${isLocalSql() ? 'SQLite data/alta.db (source of truth)' : 'JSON file (data/db.json)'} · Supabase: DISABLED`);
  if (CLOUD_API_URL) console.log(`  Cloud API Mirror: ${CLOUD_API_URL}`);
  console.log(`  Cloud Sync Loop: every ${Math.round(SYNC_INTERVAL_MS / 1000)}s${CLOUD_API_URL ? ` (Cloudflare poll every ${Math.round(CLOUD_POLL_MS / 1000)}s)` : ''}`);
  console.log(`  Local 24/7 Cron: ${ENABLE_LOCAL_CRON ? `ENABLED (every ${Math.round(CRON_INTERVAL_MS / 60000)}m)` : 'DISABLED'}`);
  console.log('==============================================================');

  // Immediate startup sync with cloud
  syncBaseServerWithCloud({ forcePush: true })
    .then((r) => console.log(`[Base Server] Startup sync: ${r.providers?.join(' + ') || 'Local DB only'}${r.error ? ' (' + r.error + ')' : ''}`))
    .catch(() => {});
});

// Catalogue-wide Gann proof gate: built on boot when the snapshot is stale (12h TTL).
// Bots, the Gann panel and the forecast feed all read state.gannGate — without it every
// Gann level/date is treated as unproven instead of being presented as a forecast.
setTimeout(() => {
  import('./src/gann_gate_service.js')
    .then(async (svc) => {
      const { store: st } = await import('./src/store.js');
      // A restart should not rebuild 123 assets: hydrate the saved gate from the DB first.
      if (!st.state.gannGate || svc.gannGateDue(st.state)) {
        try {
          const { handleDbRequest } = await import('./netlify/functions/db.mjs');
          const pulled = await handleDbRequest('GET', { action: 'pull' });
          const remote = pulled?.state?.gannGate;
          const local = st.state.gannGate;
          if (remote?.bySymbol && (!local || String(remote.builtAt || '') > String(local.builtAt || ''))) {
            st.state.gannGate = remote;
            try { st.save?.(true); } catch {}
            console.log(`[gann-gate] snapshot hydrated from DB · ${Object.keys(remote.bySymbol).length} נכסים · builtAt ${remote.builtAt}`);
          }
        } catch (e) {
          console.warn('[gann-gate] hydrate:', e.message);
        }
      }
      if (!svc.gannGateDue(st.state)) {
        const covs = svc.gateCoverages(st.state);
        const line = Object.entries(covs).map(([tf, c]) => `${tf} ${c.built}/${c.catalogue} פתוח ${c.open}`).join(' · ');
        console.log(`[gann-gate] snapshot fresh · ${line}`);
        return null;
      }
      const res = await svc.refreshGannGateIfDue({
        onProgress: ({ tf, done, total, symbol, passed, gateOpen }) => {
          if (done % 20 === 0 || done === total) {
            console.log(`[gann-gate] ${tf} ${done}/${total} ${symbol} · ${passed} מוכחות · ${gateOpen ? 'פתוח' : 'סגור'}`);
          }
        },
      });
      if (res?.coverages) {
        for (const [tf, c] of Object.entries(res.coverages)) {
          console.log(`[gann-gate] ${tf}: כיסוי ${c.built}/${c.catalogue} · פתוח ${c.open} · סגור ${c.closed}`);
        }
      } else if (res?.coverage) {
        console.log(`[gann-gate] כיסוי ${res.coverage.built}/${res.coverage.catalogue} · פתוח ${res.coverage.open} · סגור ${res.coverage.closed}`);
      }
      return res;
    })
    .catch((e) => console.warn('[gann-gate]', e.message));
}, 8000);

// Fleet live policy: the walk-forward profitability report decides which bots may trade. It lives
// in the DB (state.botProfitability), so hydrate it on boot and enforce it on the trading room
// before any tick can open an order.
setTimeout(() => {
  import('./src/nostro.js')
    .then(async (mod) => {
      const { store: st } = await import('./src/store.js');
      try {
        const { handleDbRequest } = await import('./netlify/functions/db.mjs');
        const pulled = await handleDbRequest('GET', { action: 'pull' });
        const remote = pulled?.state?.botProfitability;
        const local = st.state.botProfitability;
        if (remote?.bots && (!local || String(remote.builtAt || '') > String(local.builtAt || ''))) {
          st.state.botProfitability = remote;
          try { st.save?.(true); } catch {}
          console.log(`[profit-policy] הידרציה מה-DB · ${Object.keys(remote.bots).length} בוטים · builtAt ${remote.builtAt}`);
        }
      } catch (e) {
        console.warn('[profit-policy] hydrate:', e.message);
      }
      const res = mod.enforceBotPolicies(st.state);
      const summary = st.state.botProfitability || {};
      console.log(`[profit-policy] פעילים-מכווננים ${summary.activeTuned ?? 0} · מושבתים ${summary.disabled ?? 0} · מידע בלבד ${summary.infoOnly ?? 0} · חשבונות מושבתים ${res.disabled} · פוזיציות שנסגרו ${res.closed}`);
    })
    .catch((e) => console.warn('[profit-policy]', e.message));
}, 9000);

startResearchWorker();
// Initialize & backfill Local SQLite Brain Warehouse (data/alta.db) + periodic WAL checkpoint
try {
  const expCount = backfillExperimentsFromHistory();
  const curDb = readDbFile();
  if (Array.isArray(curDb?.state?.aiLessons) && curDb.state.aiLessons.length) {
    syncAiLessonsToBrain(curDb.state.aiLessons);
  }
  console.log(`[Brain DB] Local SQLite warehouse ready (experiments=${expCount})`);
} catch (err) {
  console.warn('[Brain DB] init warning:', err.message);
}
setInterval(() => { checkpointBrainDb(); }, 30 * 60_000);
// Keep health DB metadata cached asynchronously so /api/health always responds in <5ms
setTimeout(() => refreshHealthDbCache(), 1500);
setInterval(() => refreshHealthDbCache(), 20_000);
// Keep the local-AI status fresh + 24/7 Intel Arc Ollama watchdog & keep-warm
probeLocalAiEngines({ force: true }).catch(() => {});
setInterval(() => { probeLocalAiEngines({ force: true }).catch(() => {}); }, 30_000);
runOllamaWatchdog().catch(() => {});
setInterval(() => { runOllamaWatchdog().catch(() => {}); }, 60_000);
setTimeout(() => { warmOllamaModel().then(() => runOllamaWatchdog()).catch(() => {}); }, 10_000);
setInterval(() => { warmOllamaModel().then(() => runOllamaWatchdog()).catch(() => {}); }, 20 * 60_000);

const syncTimer = setInterval(() => {
  syncBaseServerWithCloud().catch(() => {});
}, SYNC_INTERVAL_MS);
if (CLOUD_API_URL) {
  cloudPollTimer = setInterval(() => {
    syncBaseServerWithCloud().catch(() => {});
  }, CLOUD_POLL_MS);
}

let cronTimer = null;
if (ENABLE_LOCAL_CRON) {
  cronTimer = setInterval(() => {
    runScheduledBaseCron().catch(() => {});
  }, CRON_INTERVAL_MS);
}

const xAgentTimer = setInterval(async () => {
  if (xAgentJob.busy) return;
  try {
    const cfg = loadXAgentConfig();
    const intervalMin = Number(cfg.autoScanMinutes) || 0;
    if (intervalMin <= 0 || !cfg.loggedInHandle) return;
    const latest = readLatestXResearch();
    const lastAt = latest?.scannedAt || 0;
    if (Date.now() - lastAt < intervalMin * 60_000) return;
    xAgentJob.busy = true;
    xAgentJob.mode = 'scan';
    xAgentJob.startedAt = Date.now();
    console.log(`[Base Server] Running scheduled X Fundamental Research scan (${cfg.loggedInHandle})...`);
    const out = await runXFundamentalScan();
    if (out.ok && out.report) {
      persistXResearchToBaseDb(out.report);
      await syncBaseServerWithCloud({ forcePush: true }).catch(() => {});
    } else {
      xAgentJob.lastError = out.error || out.reason || 'Scheduled scan skipped';
    }
  } catch (err) {
    xAgentJob.lastError = err.message;
  } finally {
    if (xAgentJob.mode === 'scan') {
      xAgentJob.busy = false;
      xAgentJob.mode = null;
      xAgentJob.startedAt = null;
    }
  }
}, 60_000);

const waAgentTimer = setInterval(async () => {
  if (waAgentJob.busy) return;
  try {
    const cfg = loadWhatsAppConfig();
    const intervalMin = Number(cfg.autoScanMinutes) || 0;
    if (intervalMin <= 0 || !cfg.loggedIn || !cfg.groupName) return;
    const latest = readLatestWhatsAppReport();
    const lastAt = latest?.scannedAt || 0;
    if (Date.now() - lastAt < intervalMin * 60_000) return;
    waAgentJob.busy = true;
    waAgentJob.mode = 'scan';
    waAgentJob.startedAt = Date.now();
    console.log(`[Base Server] Running scheduled WhatsApp group scan ("${cfg.groupName}")...`);
    const out = await runWhatsAppGroupScan();
    if (out.ok && out.report) {
      persistWhatsAppReportToBaseDb(out.report);
      await syncBaseServerWithCloud({ forcePush: true }).catch(() => {});
    } else {
      waAgentJob.lastError = out.error || 'Scheduled WhatsApp scan skipped';
    }
  } catch (err) {
    waAgentJob.lastError = err.message;
  } finally {
    if (waAgentJob.mode === 'scan') {
      waAgentJob.busy = false;
      waAgentJob.mode = null;
      waAgentJob.startedAt = null;
    }
  }
}, 60_000);

// Daily Gann analysis after the US close: run once per UTC weekday at/after 22:00 UTC
// (after the 16:00 New York close, winter or summer). Paper only; no live orders.
let gannDailyJob = { lastUtcDate: null, running: false };
const gannDailyTimer = setInterval(async () => {
  if (gannDailyJob.running) return;
  try {
    const now = new Date();
    const wd = now.getUTCDay();
    if (wd === 0 || wd === 6 || now.getUTCHours() < 22) return;
    const today = now.toISOString().slice(0, 10);
    if (gannDailyJob.lastUtcDate === today) return;
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const lastPath = pathMod.join(pathMod.resolve('.'), 'data', 'gann', 'daily_run_last.json');
    let lastStarted = null;
    try { lastStarted = JSON.parse(fsMod.readFileSync(lastPath, 'utf8'))?.startedAt || null; } catch { /* ignore */ }
    if (lastStarted && lastStarted.slice(0, 10) === today) { gannDailyJob.lastUtcDate = today; return; }
    gannDailyJob.running = true;
    console.log('[Base Server] Running scheduled daily Gann analysis...');
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, [pathMod.join(pathMod.resolve('.'), 'scripts', 'gann_daily_run.mjs')], {
      cwd: pathMod.resolve('.'), stdio: 'ignore', windowsHide: true, env: { ...process.env },
    });
    child.on('exit', (code) => {
      gannDailyJob.running = false;
      if (code === 0) gannDailyJob.lastUtcDate = today;
      console.log(`[Base Server] Daily Gann analysis finished (code=${code})`);
    });
    child.on('error', (err) => {
      gannDailyJob.running = false;
      console.log(`[Base Server] Daily Gann analysis failed: ${err.message}`);
    });
  } catch (err) {
    gannDailyJob.running = false;
    console.log(`[Base Server] Daily Gann scheduler error: ${err.message}`);
  }
}, 60_000);

// Forward-ledgers scheduler (paper only): opt-in via FORWARD_LEDGERS_AUTO=1.
// Runs the 5 asset-TA + 2 Gann paper ledgers once per UTC weekday at/after 22:00 UTC.
const FORWARD_LEDGERS_AUTO = forwardLedgersAutoEnabled(process.env);
let forwardLedgersJob = { lastUtcDate: null, running: false };
const forwardLedgersTimer = FORWARD_LEDGERS_AUTO ? setInterval(async () => {
  if (forwardLedgersJob.running) return;
  try {
    const decision = shouldRunForwardLedgers({
      now: Date.now(), lastUtcDate: forwardLedgersJob.lastUtcDate,
      running: forwardLedgersJob.running, env: process.env,
    });
    if (!decision.run) return;
    forwardLedgersJob.running = true;
    console.log(`[Base Server] Running scheduled forward-ledgers run (${FORWARD_LEDGERS_ENV}=1)...`);
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'asset_ta_forward_ledgers_run.mjs')], {
      cwd: ROOT, stdio: 'ignore', windowsHide: true, env: { ...process.env },
    });
    child.on('exit', (code) => {
      forwardLedgersJob.running = false;
      if (code === 0) forwardLedgersJob.lastUtcDate = decision.today;
      console.log(`[Base Server] Forward-ledgers run finished (code=${code})`);
    });
    child.on('error', (err) => {
      forwardLedgersJob.running = false;
      console.log(`[Base Server] Forward-ledgers run failed: ${err.message}`);
    });
  } catch (err) {
    forwardLedgersJob.running = false;
    console.log(`[Base Server] Forward-ledgers scheduler error: ${err.message}`);
  }
}, 60_000) : null;

function shutdown(sig) {
  console.log(`[Base Server] Received ${sig}, shutting down cleanly...`);
  clearInterval(syncTimer);
  clearInterval(gannDailyTimer);
  if (forwardLedgersTimer) clearInterval(forwardLedgersTimer);
  if (cloudPollTimer) clearInterval(cloudPollTimer);
  if (cloudSyncDebounceTimer) clearTimeout(cloudSyncDebounceTimer);
  if (cronTimer) clearInterval(cronTimer);
  clearInterval(xAgentTimer);
  clearInterval(waAgentTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
