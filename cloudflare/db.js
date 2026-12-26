// Cloudflare Database Handler: /api/db
// Supports:
// 1. Cloudflare D1 (internal relational SQLite edge database via env.DB)
// 2. Cloudflare KV (internal edge KV store via env.STATE_KV)
// 3. Supabase PostgreSQL (via env.SUPABASE_URL + env.SUPABASE_ANON_KEY / env.SUPABASE_SERVICE_ROLE_KEY)
// 4. GitHub 24/7 cloud seed fallback
// Conflict-free and monotonic: guarantees no fresh device can wipe trading progress.

import { mergeFirmStates, remoteHasMoreOrNewerData } from '../src/state_merge.js';

const GITHUB_RAW_STATE_URL = 'https://raw.githubusercontent.com/avivashke/alta-capital/main/data/state.json';

// In-memory fallback if neither D1, KV nor Supabase are configured
let memoryDb = {
  provider: 'Cloudflare Worker Memory (Edge)',
  updatedAt: new Date().toISOString(),
  state: null,
  versions: [],
  trades: [],
  cycles: [],
};

let d1Initialized = false;
let mirrorTablesReady = false;

export async function ensureD1Tables(db) {
  if (d1Initialized || !db) return;
  try {
    await db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS firm_state (id TEXT PRIMARY KEY, state TEXT NOT NULL, cycles INTEGER DEFAULT 0, backtests INTEGER DEFAULT 0, deployments INTEGER DEFAULT 0, updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))"),
      db.prepare("CREATE TABLE IF NOT EXISTS firm_versions (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))"),
      db.prepare("CREATE TABLE IF NOT EXISTS firm_trades (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))"),
      db.prepare("CREATE TABLE IF NOT EXISTS firm_cycles (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))"),
    ]);
    d1Initialized = true;
  } catch (err) {
    console.warn('[cloudflare-d1] auto-migration warning:', err.message);
  }
}

// Chunked mirror tables: the full state is gzip+base64 split into ~350 KB text rows so each
// Worker write stays far below the D1 value limit and the 10 ms free-plan CPU limit.
export async function ensureMirrorTables(db) {
  if (mirrorTablesReady || !db) return;
  try {
    await db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS mirror_meta (id TEXT PRIMARY KEY, updated_at TEXT, cycles INTEGER DEFAULT 0, backtests INTEGER DEFAULT 0, deployments INTEGER DEFAULT 0, rev INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0, encoding TEXT DEFAULT 'gzip+b64', chunk_gen TEXT, chunk_count INTEGER DEFAULT 0, local_ai TEXT)"),
      db.prepare("CREATE TABLE IF NOT EXISTS mirror_chunks (gen TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (gen, idx))"),
    ]);
    mirrorTablesReady = true;
  } catch (err) {
    console.warn('[cloudflare-d1] mirror tables warning:', err.message);
  }
}

const MIRROR_GEN_RE = /^[A-Za-z0-9_.:-]{1,96}$/;
const MIRROR_MAX_CHUNK_CHARS = 1000000;

// POST /api/mirror/chunk?gen=..&i=.. — store one base64 text chunk (no JSON parse).
export async function handleCloudflareMirrorChunkRequest(method, rawText, params = {}, env = {}) {
  if (method !== 'POST') return { ok: false, status: 405, error: 'Method not allowed' };
  const gen = String(params.gen || '').trim();
  const idx = Number(params.idx);
  if (!MIRROR_GEN_RE.test(gen) || !Number.isInteger(idx) || idx < 0) {
    return { ok: false, status: 400, error: 'Invalid chunk parameters' };
  }
  const text = typeof rawText === 'string' ? rawText : '';
  if (!text.length) return { ok: false, status: 400, error: 'Empty chunk' };
  if (text.length > MIRROR_MAX_CHUNK_CHARS) return { ok: false, status: 413, error: 'Chunk too large' };
  if (!env.DB) return { ok: false, status: 503, error: 'Cloudflare D1 is not configured' };
  await ensureMirrorTables(env.DB);
  try {
    await env.DB.prepare(
      'INSERT INTO mirror_chunks (gen, idx, data) VALUES (?, ?, ?) ON CONFLICT(gen, idx) DO UPDATE SET data = excluded.data',
    ).bind(gen, idx, text).run();
    return { ok: true, mirror: true, chunk: idx, bytes: text.length };
  } catch (err) {
    return { ok: false, status: 500, error: `D1 chunk write failed: ${err.message}` };
  }
}

// POST /api/mirror/commit — tiny JSON that switches the mirror to the fully uploaded generation.
export async function handleCloudflareMirrorCommitRequest(bodyObj = {}, env = {}) {
  const gen = String(bodyObj.gen || '').trim();
  const count = Number(bodyObj.count);
  if (!MIRROR_GEN_RE.test(gen) || !Number.isInteger(count) || count < 1 || count > 200) {
    return { ok: false, status: 400, error: 'Invalid commit payload' };
  }
  if (!env.DB) return { ok: false, status: 503, error: 'Cloudflare D1 is not configured' };
  await ensureMirrorTables(env.DB);
  const updatedAt = String(bodyObj.updatedAt || new Date().toISOString()).slice(0, 40);
  const cycles = Number(bodyObj.cycles) || 0;
  const backtests = Number(bodyObj.backtests) || 0;
  const deployments = Number(bodyObj.deployments) || 0;
  const rev = Number(bodyObj.rev) || 0;
  const bytes = Number(bodyObj.bytes) || 0;
  const encoding = String(bodyObj.encoding || 'gzip+b64').slice(0, 24);
  let localAiText = null;
  if (bodyObj.localAi && typeof bodyObj.localAi === 'object') {
    try { localAiText = JSON.stringify(bodyObj.localAi); } catch { localAiText = null; }
  }
  try {
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS c FROM mirror_chunks WHERE gen = ?').bind(gen).first();
    const have = Number(cnt?.c) || 0;
    if (have < count) return { ok: false, status: 409, error: `Chunks not ready (${have}/${count})` };
    await env.DB.prepare(`
      INSERT INTO mirror_meta (id, updated_at, cycles, backtests, deployments, rev, bytes, encoding, chunk_gen, chunk_count, local_ai)
      VALUES ('main', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        updated_at = excluded.updated_at,
        cycles = excluded.cycles,
        backtests = excluded.backtests,
        deployments = excluded.deployments,
        rev = excluded.rev,
        bytes = excluded.bytes,
        encoding = excluded.encoding,
        chunk_gen = excluded.chunk_gen,
        chunk_count = excluded.chunk_count,
        local_ai = excluded.local_ai
    `).bind(updatedAt, cycles, backtests, deployments, rev, bytes, encoding, gen, count, localAiText).run();
    // Keep only the current generation to stay small.
    try { await env.DB.prepare('DELETE FROM mirror_chunks WHERE gen <> ?').bind(gen).run(); } catch { /* ignore */ }
    return {
      ok: true,
      mirror: true,
      provider: 'Cloudflare D1 (Mirror)',
      updatedAt,
      cycles,
      backtests,
      deployments,
      revision: rev,
      bytes,
      chunkCount: count,
      encoding,
    };
  } catch (err) {
    return { ok: false, status: 500, error: `D1 mirror commit failed: ${err.message}` };
  }
}

// GET /api/mirror/state — raw base64 gzip state text, or legacy JSON text for the old single row.
export async function handleCloudflareMirrorStateRequest(env = {}) {
  if (!env.DB) return { ok: false, status: 503, error: 'Cloudflare D1 is not configured' };
  await ensureMirrorTables(env.DB);
  try {
    const meta = await env.DB.prepare('SELECT updated_at, rev, chunk_gen, chunk_count, encoding FROM mirror_meta WHERE id = ?').bind('main').first();
    if (meta?.chunk_gen) {
      // Stream chunks one by one so the Worker never joins the ~9 MB state string in memory.
      const count = Number(meta.chunk_count) || 0;
      const gen = meta.chunk_gen;
      const enc = new TextEncoder();
      let nextIdx = 0;
      const stream = new ReadableStream({
        async pull(controller) {
          try {
            if (nextIdx >= count) { controller.close(); return; }
            const idx = nextIdx;
            nextIdx += 1;
            const row = await env.DB.prepare('SELECT data FROM mirror_chunks WHERE gen = ? AND idx = ?').bind(gen, idx).first();
            if (row?.data) controller.enqueue(enc.encode(row.data));
            if (nextIdx >= count) controller.close();
          } catch (err) {
            controller.error(err);
          }
        },
      });
      return {
        ok: true,
        isRaw: true,
        isStream: true,
        stream,
        contentType: 'text/plain; charset=utf-8',
        headers: {
          'X-Mirror-Encoding': meta.encoding || 'gzip+b64',
          'X-Mirror-Updated-At': meta.updated_at || '',
          'X-Mirror-Revision': String(meta.rev || 0),
        },
      };
    }
    const row = await env.DB.prepare('SELECT state, updated_at FROM firm_state WHERE id = ?').bind('main').first();
    if (!row?.state) return { ok: false, status: 404, error: 'Mirror state not found' };
    return {
      ok: true,
      isRaw: true,
      contentType: 'application/json; charset=utf-8',
      text: row.state,
      headers: { 'X-Mirror-Encoding': 'json', 'X-Mirror-Updated-At': row.updated_at || '' },
    };
  } catch (err) {
    return { ok: false, status: 500, error: `D1 mirror read failed: ${err.message}` };
  }
}

async function fetchGitHubCloudSeed() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${GITHUB_RAW_STATE_URL}?t=${Date.now()}`, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json();
    if (json && Array.isArray(json.desks) && json.updatedAt) return json;
  } catch { /* ignore */ }
  return null;
}

function getSupaEnv(env = {}) {
  const processEnv = typeof process !== 'undefined' && process?.env ? process.env : {};
  // Supabase is retired: Cloudflare D1 is the basic mirror and the Base Server SQLite is the real DB.
  if (String(env.DISABLE_SUPABASE ?? 'true').toLowerCase() !== 'false') return { url: '', key: '', configured: false };
  const url = (env.SUPABASE_URL || processEnv.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || processEnv.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || processEnv.SUPABASE_ANON_KEY || '').trim();
  return { url, key, configured: !!(url && key) };
}

/**
 * Raw state mirror write (POST /api/mirror). The body is the state JSON text itself.
 * The Worker stores it in D1 WITHOUT JSON.parse/stringify so the write stays inside the
 * edge CPU limit. The Base Server SQLite is the only merger and the only source of truth.
 */
export async function handleCloudflareMirrorRequest(method, rawText, params = {}, env = {}) {
  if (method !== 'POST') return { ok: false, status: 405, error: 'Method not allowed' };
  const text = typeof rawText === 'string' ? rawText : '';
  if (text.length < 2) return { ok: false, status: 400, error: 'Empty state body' };
  if (!env.DB) return { ok: false, status: 503, error: 'Cloudflare D1 is not configured' };
  await ensureD1Tables(env.DB);
  const cycles = Number(params.cycles) || 0;
  const backtests = Number(params.backtests) || 0;
  const deployments = Number(params.deployments) || 0;
  const updatedAt = String(params.updatedAt || new Date().toISOString()).slice(0, 40);
  try {
    await env.DB.prepare(`
      INSERT INTO firm_state (id, state, cycles, backtests, deployments, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        state = excluded.state,
        cycles = excluded.cycles,
        backtests = excluded.backtests,
        deployments = excluded.deployments,
        updated_at = excluded.updated_at
    `).bind('main', text, cycles, backtests, deployments, updatedAt).run();
    return {
      ok: true,
      mirror: true,
      provider: 'Cloudflare D1 (Mirror)',
      updatedAt,
      cycles,
      revision: Number(params.rev) || 0,
      bytes: text.length,
    };
  } catch (err) {
    return { ok: false, status: 500, error: `D1 mirror write failed: ${err.message}` };
  }
}

async function supaFetch(env, table, { method = 'GET', query = '', body = null, upsert = false } = {}) {
  const { url, key, configured } = getSupaEnv(env);
  if (!configured) return { ok: false, error: 'SUPABASE_ANON_KEY not set in Cloudflare Environment Variables' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(`${url}/rest/v1/${table}${query ? '?' + query : ''}`, {
      method,
      headers: {
        apikey: key,
        ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
        'Content-Type': 'application/json',
        Prefer: upsert ? 'resolution=merge-duplicates,return=minimal' : 'return=representation',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: `HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    const data = method === 'GET' ? await res.json() : null;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function makeCounts(db, state) {
  const pfTrades = Math.max(
    Number(state?.paperPortfolio?.totalTradesCount) || 0,
    state?.paperPortfolio?.trades?.length || 0,
  );
  return {
    versions: Math.max((db?.versions || []).length, Number(state?.stats?.deployments) || 0),
    trades: Math.max((db?.trades || []).length, pfTrades),
    cycles: Math.max((db?.cycles || []).length, Number(state?.stats?.cycles) || 0),
  };
}

export async function handleCloudflareDbRequest(method, bodyObj = {}, env = {}, opts = {}) {
  const metaOnly = !!(opts.metaOnly || bodyObj.metaOnly);
  const hasD1 = !!env.DB;
  const hasKV = !!env.STATE_KV;
  const supaEnv = getSupaEnv(env);

  if (hasD1) {
    await ensureD1Tables(env.DB);
    await ensureMirrorTables(env.DB);
  }

  if (method === 'GET' || bodyObj.action === 'pull') {
    let canonical = null;
    let loadedFromD1 = false;
    let providerName = 'Cloudflare Worker (Edge)';
    let recentVersions = [];
    let recentTrades = [];
    let recentCycles = [];
    let supabaseConnected = false;
    let supabaseError = supaEnv.configured ? null : 'משתנה SUPABASE_ANON_KEY לא הוגדר';

    // 0a. Chunked mirror metadata (gzip+base64 chunks) — never reads the big state.
    if (metaOnly && hasD1) {
      try {
        const mm = await env.DB.prepare('SELECT updated_at, cycles, backtests, deployments, rev, bytes, chunk_gen, chunk_count, encoding, local_ai FROM mirror_meta WHERE id = ?').bind('main').first();
        if (mm?.chunk_gen) {
          let localAi = null;
          if (mm.local_ai) {
            try { localAi = typeof mm.local_ai === 'string' ? JSON.parse(mm.local_ai) : mm.local_ai; } catch { /* ignore */ }
          }
          return {
            ok: true,
            meta: true,
            provider: 'Cloudflare D1 (Internal SQL)',
            cloudflareD1: true,
            updatedAt: mm.updated_at || new Date().toISOString(),
            revision: Number(mm.rev) || 0,
            counts: {
              cycles: Number(mm.cycles) || 0,
              backtests: Number(mm.backtests) || 0,
              deployments: Number(mm.deployments) || 0,
            },
            bytes: Number(mm.bytes) || 0,
            localAi,
            mirrorChunks: true,
            chunkCount: Number(mm.chunk_count) || 0,
            encoding: mm.encoding || 'gzip+b64',
          };
        }
      } catch { /* legacy table only */ }
    }

    // 0. Cheap change probe (?meta=1): no 7MB state read, only the small metadata row.
    if (metaOnly && hasD1) {
      let mRow = null;
      try {
        mRow = await env.DB.prepare("SELECT cycles, backtests, deployments, updated_at, length(state) AS bytes, json_extract(state, '$.localAi') AS local_ai FROM firm_state WHERE id = ?").bind('main').first();
      } catch {
        try {
          mRow = await env.DB.prepare('SELECT cycles, backtests, deployments, updated_at, length(state) AS bytes FROM firm_state WHERE id = ?').bind('main').first();
        } catch (err) {
          console.warn('[cloudflare-d1] meta probe error:', err.message);
        }
      }
      if (mRow) {
        let localAi = null;
        if (mRow.local_ai) {
          try { localAi = typeof mRow.local_ai === 'string' ? JSON.parse(mRow.local_ai) : mRow.local_ai; } catch { /* ignore */ }
        }
        return {
          ok: true,
          meta: true,
          provider: 'Cloudflare D1 (Internal SQL)',
          cloudflareD1: true,
          updatedAt: mRow.updated_at || new Date().toISOString(),
          counts: {
            cycles: Number(mRow.cycles) || 0,
            backtests: Number(mRow.backtests) || 0,
            deployments: Number(mRow.deployments) || 0,
          },
          bytes: Number(mRow.bytes) || 0,
          localAi,
        };
      }
    }

    // 0b. Chunked mirror: full GET returns metadata only; clients read /api/mirror/state.
    if (!metaOnly && hasD1) {
      try {
        const mm = await env.DB.prepare('SELECT updated_at, cycles, backtests, deployments, rev, bytes, chunk_gen, chunk_count, encoding, local_ai FROM mirror_meta WHERE id = ?').bind('main').first();
        if (mm?.chunk_gen) {
          let localAi = null;
          if (mm.local_ai) {
            try { localAi = typeof mm.local_ai === 'string' ? JSON.parse(mm.local_ai) : mm.local_ai; } catch { /* ignore */ }
          }
          return {
            ok: true,
            provider: 'Cloudflare D1 (Internal SQL)',
            cloudflareD1: true,
            cloudflareKV: hasKV,
            supabaseConfigured: false,
            supabaseConnected: false,
            supabaseError,
            updatedAt: mm.updated_at || new Date().toISOString(),
            revision: Number(mm.rev) || 0,
            counts: {
              versions: 0,
              trades: 0,
              cycles: Number(mm.cycles) || 0,
            },
            bytes: Number(mm.bytes) || 0,
            localAi,
            state: null,
            mirrorChunks: true,
            chunkCount: Number(mm.chunk_count) || 0,
            encoding: mm.encoding || 'gzip+b64',
            recentVersions: [],
            recentTrades: [],
            recentCycles: [],
          };
        }
      } catch { /* legacy table only */ }
    }

    // 1. Try Cloudflare D1
    if (hasD1) {
      try {
        let row = null;
        try {
          row = await env.DB.prepare("SELECT state, cycles, backtests, deployments, updated_at, json_extract(state, '$.stateRevision') AS rev FROM firm_state WHERE id = ?").bind('main').first();
        } catch {
          row = await env.DB.prepare('SELECT state, cycles, backtests, deployments, updated_at FROM firm_state WHERE id = ?').bind('main').first();
        }
        const vRows = await env.DB.prepare('SELECT data FROM firm_versions ORDER BY created_at DESC LIMIT 10').all();
        recentVersions = (vRows?.results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);

        const tRows = await env.DB.prepare('SELECT data FROM firm_trades ORDER BY created_at DESC LIMIT 20').all();
        recentTrades = (tRows?.results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);

        const cRows = await env.DB.prepare('SELECT data FROM firm_cycles ORDER BY created_at DESC LIMIT 20').all();
        recentCycles = (cRows?.results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);

        if (row?.state) {
          // Fast zero-parse/zero-write path when Supabase isn't merging: keeps GET well under 10ms edge CPU limit
          if (!supaEnv.configured) {
            // Read stateRevision in SQL: a regex over the ~7MB string blew the Worker CPU limit (503/1102).
            const revision = Number(row.rev) || 0;
            const meta = {
              ok: true,
              provider: 'Cloudflare D1 (Internal SQL)',
              cloudflareD1: true,
              cloudflareKV: hasKV,
              supabaseConfigured: false,
              supabaseConnected: false,
              supabaseError,
              updatedAt: row.updated_at || new Date().toISOString(),
              revision,
              counts: {
                versions: Math.max(recentVersions.length, Number(row.deployments) || 0),
                trades: recentTrades.length,
                cycles: Math.max(recentCycles.length, Number(row.cycles) || 0),
              },
              recentVersions,
              recentTrades,
              recentCycles,
            };
            // Large legacy row: never copy the full state into the Worker response.
            // Return metadata only; clients then read /api/mirror/state.
            if (row.state.length > 1000000) {
              return { ...meta, state: null, mirrorChunks: true, chunkCount: 0 };
            }
            return {
              isRaw: true,
              status: 200,
              text: `${JSON.stringify(meta).slice(0, -1)},"state":${row.state}}`,
            };
          }
          try {
            canonical = JSON.parse(row.state);
            loadedFromD1 = true;
            providerName = 'Cloudflare D1 (Internal SQL)';
          } catch { /* ignore */ }
        }
      } catch (err) {
        console.warn('[cloudflare-d1] pull error:', err.message);
      }
    }

    // 2. Try Cloudflare KV if no D1 or state empty
    if (!canonical && hasKV) {
      try {
        const raw = await env.STATE_KV.get('firm_state');
        if (raw) {
          canonical = JSON.parse(raw);
          providerName = 'Cloudflare KV (Internal)';
        }
      } catch { /* ignore */ }
    }

    // 3. Try Supabase
    if (supaEnv.configured) {
      const supaRes = await supaFetch(env, 'firm_state', { method: 'GET', query: 'id=eq.main&select=state,updated_at' });
      if (supaRes.ok && Array.isArray(supaRes.data) && supaRes.data[0]?.state) {
        supabaseConnected = true;
        const supaState = supaRes.data[0].state;
        canonical = canonical ? mergeFirmStates(canonical, supaState) : supaState;
        providerName = hasD1 ? 'Cloudflare D1 + Supabase' : 'Supabase PostgreSQL (Cloudflare Env)';
      } else if (!supaRes.ok) {
        supabaseError = supaRes.error;
      }
    }

    // 4. Memory or GitHub Seed fallback
    if (!canonical) {
      canonical = memoryDb.state;
      const ghSeed = await fetchGitHubCloudSeed();
      if (ghSeed) {
        canonical = canonical ? mergeFirmStates(ghSeed, canonical) : ghSeed;
        providerName = 'Cloudflare + GitHub Cloud 24/7';
      }
    }

    // If D1 was empty and we have a canonical seed, persist it into D1
    if (hasD1 && canonical && !loadedFromD1) {
      try {
        await env.DB.prepare(`
          INSERT INTO firm_state (id, state, cycles, backtests, deployments, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            state = excluded.state,
            cycles = excluded.cycles,
            backtests = excluded.backtests,
            deployments = excluded.deployments,
            updated_at = excluded.updated_at
        `).bind(
          'main',
          JSON.stringify(canonical),
          canonical.stats?.cycles || 0,
          canonical.stats?.backtests || 0,
          canonical.stats?.deployments || 0,
          canonical.updatedAt || new Date().toISOString(),
        ).run();
      } catch { /* ignore */ }
    }

    return {
      ok: true,
      provider: providerName,
      cloudflareD1: hasD1,
      cloudflareKV: hasKV,
      supabaseConfigured: supaEnv.configured,
      supabaseConnected,
      supabaseError,
      updatedAt: canonical?.updatedAt || new Date().toISOString(),
      revision: canonical?.stateRevision || 0,
      state: canonical,
      counts: makeCounts({ versions: recentVersions, trades: recentTrades, cycles: recentCycles }, canonical),
      recentVersions,
      recentTrades,
      recentCycles,
    };
  }

  const action = bodyObj.action || 'push_state';

  if (action === 'push_state' && bodyObj.state) {
    // Thin edge mirror only: NO read of the existing ~7MB state and NO merge here.
    // The merger is the Base Server SQLite on the PC. It pulls this mirror on its next sync,
    // merges it non-destructively and writes the canonical state back.
    const incoming = bodyObj.state;
    const stateText = JSON.stringify(incoming);
    const updatedAt = String(incoming?.updatedAt || new Date().toISOString()).slice(0, 40);
    const cycles = Number(incoming?.stats?.cycles) || 0;
    const backtests = Number(incoming?.stats?.backtests) || 0;
    const deployments = Number(incoming?.stats?.deployments) || 0;
    memoryDb.state = incoming;

    let writeSucceeded = false;
    let lastError = null;

    // 1. Write to Cloudflare D1
    if (hasD1) {
      try {
        await env.DB.prepare(`
          INSERT INTO firm_state (id, state, cycles, backtests, deployments, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            state = excluded.state,
            cycles = excluded.cycles,
            backtests = excluded.backtests,
            deployments = excluded.deployments,
            updated_at = excluded.updated_at
        `).bind('main', stateText, cycles, backtests, deployments, updatedAt).run();
        writeSucceeded = true;
      } catch (err) {
        lastError = `D1 error: ${err.message}`;
      }
    }

    // 2. Write to Cloudflare KV
    if (hasKV) {
      try {
        await env.STATE_KV.put('firm_state', stateText);
        writeSucceeded = true;
      } catch (err) {
        lastError = `KV error: ${err.message}`;
      }
    }

    // 3. Mirror to Supabase if configured
    let supaWrite = null;
    if (supaEnv.configured) {
      supaWrite = await supaFetch(env, 'firm_state', {
        method: 'POST',
        upsert: true,
        body: {
          id: 'main',
          state: incoming,
          cycles,
          backtests,
          deployments,
          updated_at: updatedAt,
        },
      });
      if (supaWrite.ok) writeSucceeded = true;
      else lastError = supaWrite.error;
    }

    const providerName = hasD1
      ? (supaWrite?.ok ? 'Cloudflare D1 + Supabase' : 'Cloudflare D1 (Mirror)')
      : (supaWrite?.ok ? 'Supabase PostgreSQL (Cloudflare Env)' : (hasKV ? 'Cloudflare KV (Internal)' : 'Cloudflare Worker Memory'));

    return {
      ok: writeSucceeded || !lastError,
      mirror: true,
      provider: providerName,
      cloudflareD1: hasD1,
      cloudflareKV: hasKV,
      supabaseConfigured: supaEnv.configured,
      supabaseConnected: !!supaWrite?.ok,
      supabaseError: lastError,
      updatedAt,
      revision: Number(incoming?.stateRevision) || 0,
      counts: makeCounts(memoryDb, incoming),
      mergeDeferredToBaseServer: true,
    };
  }

  if (action === 'record_version' && bodyObj.record) {
    memoryDb.versions.unshift(bodyObj.record);
    if (memoryDb.versions.length > 100) memoryDb.versions.pop();
    if (hasD1) {
      try {
        await env.DB.prepare('INSERT INTO firm_versions (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
          .bind(String(bodyObj.record.id), JSON.stringify(bodyObj.record))
          .run();
      } catch { /* ignore */ }
    }
    if (supaEnv.configured) {
      await supaFetch(env, 'firm_versions', { method: 'POST', upsert: true, body: bodyObj.record }).catch(() => {});
    }
  } else if (action === 'record_trade' && bodyObj.record) {
    memoryDb.trades.unshift(bodyObj.record);
    if (memoryDb.trades.length > 200) memoryDb.trades.pop();
    if (hasD1) {
      try {
        await env.DB.prepare('INSERT INTO firm_trades (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
          .bind(String(bodyObj.record.id), JSON.stringify(bodyObj.record))
          .run();
      } catch { /* ignore */ }
    }
    if (supaEnv.configured) {
      await supaFetch(env, 'firm_trades', { method: 'POST', upsert: true, body: bodyObj.record }).catch(() => {});
    }
  } else if (action === 'record_cycle' && bodyObj.record) {
    memoryDb.cycles.unshift(bodyObj.record);
    if (memoryDb.cycles.length > 200) memoryDb.cycles.pop();
    if (hasD1) {
      try {
        await env.DB.prepare('INSERT INTO firm_cycles (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
          .bind(String(bodyObj.record.id), JSON.stringify(bodyObj.record))
          .run();
      } catch { /* ignore */ }
    }
    if (supaEnv.configured) {
      await supaFetch(env, 'firm_cycles', { method: 'POST', upsert: true, body: bodyObj.record }).catch(() => {});
    }
  }

  return {
    ok: true,
    provider: hasD1 ? 'Cloudflare D1 (Internal SQL)' : (supaEnv.configured ? 'Supabase PostgreSQL' : 'Cloudflare Worker Memory'),
    cloudflareD1: hasD1,
    cloudflareKV: hasKV,
    supabaseConfigured: supaEnv.configured,
    updatedAt: memoryDb.state?.updatedAt || new Date().toISOString(),
    counts: makeCounts(memoryDb, memoryDb.state),
  };
}
