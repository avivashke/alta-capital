// Alta Capital — Cloudflare Worker (Edge Serverless + 24/7 Autonomous Cron)
//
// Unifies the entire trading research desk on Cloudflare:
// - /api/db: Internal SQLite via Cloudflare D1 or KV + Supabase PostgreSQL mirror
// - /api/llm: Native Cloudflare Workers AI (Edge GPU) + multi-provider pool & proxy
// - /api/market: Yahoo Finance, CoinGecko, SEC Edgar, RSS News, Reddit & YouTube Scout
// - /api/firm-cron: On-demand autonomous optimization cycles
// - Scheduled Event (cron): Runs every 15 min 24/7 on Cloudflare's global edge network
// - ASSETS: Serves static frontend SPA

import {
  handleCloudflareDbRequest,
  handleCloudflareMirrorRequest,
  handleCloudflareMirrorChunkRequest,
  handleCloudflareMirrorCommitRequest,
  handleCloudflareMirrorStateRequest,
} from './db.js';
import { handleCloudflareLlmRequest } from './llm.js';
import { handleMarketRequest } from './market.js';
import { handlePredictionsRequest } from './predictions.js';
import { handleTradersRequest } from './traders.js';
import { runFirmCronJob, runHubSyncCf } from './cron.js';
import { runResearchPassCf, getResearchNotesCf, ingestResearchNoteCf } from './research.js';
import { handlePropBridgeRequest } from './prop-bridge.js';
import { handleBrokerBridgeRequest } from './broker-bridge.js';
import { handlePolymarket5mRequest } from './polymarket-5m.js';
import { handleLaunchDeskRequest } from './launch-desk.js';
import { handleTop10TradersRequest } from './top10-traders.js';
import { handleTraderSkillRequest } from './trader-skill.js';
import { handleDayTraderRequest } from './day-trader.js';
import {
  buildApiSecurityHeaders,
  checkRateLimit,
  isSensitiveAssetPath,
  timingSafeEqualStr,
  withPageSecurityHeaders,
} from './security.js';

function jsonResponse(request, env, data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildApiSecurityHeaders(request, env),
      ...extraHeaders,
    },
  });
}

function isWriteAuthorized(request, env) {
  const token = String(env.API_WRITE_TOKEN || env.INGEST_TOKEN || '').trim();
  if (!token) return true;
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return timingSafeEqualStr(bearer, token);
}

export default {
  // 1. HTTP Request Handler
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // CORS Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildApiSecurityHeaders(request, env) });
    }

    // Block sensitive server/config paths even if present in static bundle
    if (isSensitiveAssetPath(pathname)) {
      return new Response('Forbidden', { status: 403, headers: buildApiSecurityHeaders(request, env) });
    }

    const uiOnly = String(env.UI_ONLY_MODE || '').toLowerCase() === 'true';
    const edgeEngine = String(env.WORKER_EDGE_ENGINE || '').toLowerCase() === 'true';

    // Health Check
    if (pathname === '/api/health' || pathname === '/health') {
      return jsonResponse(request, env, {
        ok: true,
        service: uiOnly ? 'Alta Capital Cloudflare UI Host (Mirror Only)' : 'Alta Capital Cloudflare Edge',
        mode: uiOnly ? 'ui-only-host' : 'full-edge',
        engineHost: uiOnly ? 'local-base-server' : 'cloudflare-edge',
        cronEnabled: !uiOnly,
        timestamp: new Date().toISOString(),
        environment: {
          uiOnlyMode: uiOnly,
          cloudflareD1: !!env.DB,
          cloudflareKV: !!env.STATE_KV,
          workersAi: !!env.AI,
          supabaseConfigured: !!(env.SUPABASE_URL && (env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY)),
          hasStaticAssets: !!env.ASSETS,
        },
      });
    }

    // Chunked mirror (gzip+base64 split into ~350 KB text rows): the Worker never parses state.
    if (pathname === '/api/mirror/chunk') {
      if (request.method !== 'POST') return jsonResponse(request, env, { ok: false, error: 'Method not allowed' }, 405);
      if (!isWriteAuthorized(request, env)) return jsonResponse(request, env, { ok: false, error: 'Unauthorized' }, 401);
      const rl = checkRateLimit(request, 'cf_mirror_chunk', 300, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      try {
        const raw = await request.text();
        const result = await handleCloudflareMirrorChunkRequest('POST', raw, {
          gen: url.searchParams.get('gen'),
          idx: url.searchParams.get('i'),
        }, env);
        return jsonResponse(request, env, result, result.status || 200);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    if (pathname === '/api/mirror/commit') {
      if (request.method !== 'POST') return jsonResponse(request, env, { ok: false, error: 'Method not allowed' }, 405);
      if (!isWriteAuthorized(request, env)) return jsonResponse(request, env, { ok: false, error: 'Unauthorized' }, 401);
      const rl = checkRateLimit(request, 'cf_mirror_commit', 120, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      try {
        const bodyObj = await request.json().catch(() => ({}));
        const result = await handleCloudflareMirrorCommitRequest(bodyObj, env);
        return jsonResponse(request, env, result, result.status || 200);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    if (pathname === '/api/mirror/state') {
      if (request.method !== 'GET') return jsonResponse(request, env, { ok: false, error: 'Method not allowed' }, 405);
      try {
        const result = await handleCloudflareMirrorStateRequest(env);
        if (result?.isRaw) {
          return new Response(result.text, {
            status: 200,
            headers: {
              'Content-Type': result.contentType || 'text/plain; charset=utf-8',
              ...(result.headers || {}),
              ...buildApiSecurityHeaders(request, env),
            },
          });
        }
        return jsonResponse(request, env, result, result.status || 200);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    // Raw state mirror: POST /api/mirror?cycles=..&backtests=..&deployments=..&rev=..&updatedAt=..
    // Body = the state JSON text. Kept for small states only; large states use /api/mirror/chunk.
    if (pathname === '/api/mirror' || pathname === '/api/db/mirror') {
      if (request.method !== 'POST') return jsonResponse(request, env, { ok: false, error: 'Method not allowed' }, 405);
      if (!isWriteAuthorized(request, env)) return jsonResponse(request, env, { ok: false, error: 'Unauthorized' }, 401);
      const rl = checkRateLimit(request, 'cf_mirror_post', 60, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      try {
        const raw = await request.text();
        const params = {
          cycles: url.searchParams.get('cycles'),
          backtests: url.searchParams.get('backtests'),
          deployments: url.searchParams.get('deployments'),
          updatedAt: url.searchParams.get('updatedAt'),
          rev: url.searchParams.get('rev'),
        };
        const result = await handleCloudflareMirrorRequest('POST', raw, params, env);
        return jsonResponse(request, env, result, result.status || 200);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    // Thin relay: when the local Base Server is published, forward AI + DB requests to it
    // so the Worker does not parse, merge or call providers itself.
    const baseRelay = String(env.BASE_SERVER_URL || '').trim().replace(/\/+$/, '');
    if (baseRelay && ['/api/llm', '/.netlify/functions/llm', '/api/db', '/.netlify/functions/db'].includes(pathname)) {
      try {
        const relayHeaders = new Headers();
        for (const h of ['content-type', 'authorization', 'accept']) {
          const v = request.headers.get(h);
          if (v) relayHeaders.set(h, v);
        }
        const upstream = await fetch(`${baseRelay}${pathname}${url.search}`, {
          method: request.method,
          headers: relayHeaders,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer(),
        });
        return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: `Base Server relay failed: ${err.message}` }, 502);
      }
    }

    // Database API: /api/db
    if (pathname === '/api/db' || pathname === '/.netlify/functions/db') {
      if (request.method === 'POST' && !isWriteAuthorized(request, env)) {
        return jsonResponse(request, env, { ok: false, error: 'Unauthorized' }, 401);
      }
      if (request.method === 'POST') {
        const rl = checkRateLimit(request, 'cf_db_post', 40, 60_000);
        if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      }
      try {
        const bodyObj = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
        const metaOnly = request.method === 'GET' && url.searchParams.get('meta') === '1';
        const result = await handleCloudflareDbRequest(request.method, bodyObj, env, { metaOnly });
        if (result?.isRaw) {
          return new Response(result.text, {
            status: result.status || 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              ...buildApiSecurityHeaders(request, env),
            },
          });
        }
        return jsonResponse(request, env, result);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    // LLM / AI API: /api/llm
    if (pathname === '/api/llm' || pathname === '/.netlify/functions/llm') {
      const rl = checkRateLimit(request, 'cf_llm', 30, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      try {
        const result = await handleCloudflareLlmRequest(request, env);
        if (result.isRaw) {
          return new Response(result.text, {
            status: result.status,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              ...buildApiSecurityHeaders(request, env),
            },
          });
        }
        return jsonResponse(request, env, result);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 502);
      }
    }

    // Market Proxy API: /api/market
    if (pathname === '/api/market' || pathname === '/.netlify/functions/market') {
      try {
        const query = Object.fromEntries(url.searchParams.entries());
        const result = await handleMarketRequest(query);
        return jsonResponse(request, env, result);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 502);
      }
    }

    // Prediction-Market Intelligence API: /api/predictions
    if (pathname === '/api/predictions' || pathname === '/.netlify/functions/predictions') {
      try {
        const query = Object.fromEntries(url.searchParams.entries());
        const result = await handlePredictionsRequest(query);
        return jsonResponse(request, env, result);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 502);
      }
    }

    // Live Copy-Trading Leaders / Positions / History API: /api/traders
    if (pathname === '/api/traders' || pathname === '/.netlify/functions/traders') {
      try {
        const query = Object.fromEntries(url.searchParams.entries());
        const result = await handleTradersRequest(query);
        return jsonResponse(request, env, result);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 502);
      }
    }

    // Prop-Firm Bridge API: /api/prop-bridge
    if (pathname === '/api/prop-bridge') {
      const rl = checkRateLimit(request, 'cf_prop_bridge', 20, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      return handlePropBridgeRequest(request, env);
    }

    // Regular Broker Bridge API: /api/broker-bridge
    if (pathname === '/api/broker-bridge') {
      const rl = checkRateLimit(request, 'cf_broker_bridge', 20, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      return handleBrokerBridgeRequest(request, env);
    }

    // Live Polymarket 5m BTC Up/Down + CLOB Orderbook API: /api/polymarket-5m
    if (pathname === '/api/polymarket-5m') {
      return handlePolymarket5mRequest(request, env);
    }

    // Free Live Solana 6-Seat Launch Desk API: /api/launch-desk
    if (pathname === '/api/launch-desk') {
      return handleLaunchDeskRequest(request, env);
    }

    // Fast Edge Portfolio Hub Sync API: /api/hub-sync (disabled in UI-only mode; local PC Base Server is authoritative)
    if (pathname === '/api/hub-sync') {
      if (uiOnly || !edgeEngine) {
        return jsonResponse(request, env, {
          ok: false,
          uiOnly: true,
          message: 'המנוע רץ מקומית בלבד על שרת הבסיס במחשב. Cloudflare מארח את הממשק בלבד.',
        }, 200);
      }
      const rl = checkRateLimit(request, 'cf_hub_sync', 6, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      try {
        return jsonResponse(request, env, await runHubSyncCf(env));
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    // Top 10 World Traders SEC 13F-HR + Live Quotes API: /api/top10-traders
    if (pathname === '/api/top10-traders') {
      return handleTop10TradersRequest(request, env);
    }

    // Dedicated jakeschincariol/trader-skill Live API (SEC 13F XML, Congress PTR, Quotes, News): /api/trader-skill
    if (pathname === '/api/trader-skill') {
      return handleTraderSkillRequest(request, env);
    }

    // Dedicated Jakeschincariol/day-trader-skill (Claude Day Trader v2) Live API: /api/day-trader
    if (pathname === '/api/day-trader') {
      return handleDayTraderRequest(request, env);
    }
    // Firm Autonomous Cron API: /api/firm-cron (disabled in UI-only mode; local PC Base Server runs all cycles)
    if (pathname === '/api/firm-cron' || pathname === '/.netlify/functions/firm-cron') {
      if (uiOnly || !edgeEngine) {
        return jsonResponse(request, env, {
          ok: false,
          uiOnly: true,
          message: 'המנוע רץ מקומית בלבד על שרת הבסיס במחשב. Cloudflare מארח את הממשק בלבד.',
        }, 200);
      }
      const rl = checkRateLimit(request, 'cf_firm_cron', 6, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      try {
        const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
        const hubOnly = body.hubOnly === true || url.searchParams.get('hubOnly') === '1' || String(body.cycles ?? url.searchParams.get('cycles')) === '0';
        if (hubOnly) {
          return jsonResponse(request, env, await runHubSyncCf(env));
        }
        const cycles = Math.max(1, Math.min(5, Number(body.cycles || url.searchParams.get('cycles')) || 2));
        const deep = body.deep === true || url.searchParams.get('deep') === 'true';
        const result = await runFirmCronJob({ cycles, deep, env });
        return jsonResponse(request, env, result);
      } catch (err) {
        return jsonResponse(request, env, { ok: false, error: err.message }, 500);
      }
    }

    // AI Research Analyst (Workers AI + D1): /api/ai-research, /api/ai-research/run
    if (pathname === '/api/ai-research') {
      try {
        return jsonResponse(request, env, await getResearchNotesCf(env, Number(url.searchParams.get('limit')) || 10));
      } catch (err) {
        return jsonResponse(request, env, { ok: false, reason: err.message, notes: [] }, 500);
      }
    }
    if (pathname === '/api/ai-research/ingest' && request.method === 'POST') {
      const token = String(env.INGEST_TOKEN || '').trim();
      const auth = request.headers.get('Authorization') || '';
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (token.length < 16 || !timingSafeEqualStr(bearer, token)) {
        return jsonResponse(request, env, { ok: false, error: 'Unauthorized' }, 401);
      }
      const body = await request.json().catch(() => ({}));
      return jsonResponse(request, env, await ingestResearchNoteCf(env, body));
    }
    if (pathname === '/api/ai-research/run' && request.method === 'POST') {
      if (uiOnly || !edgeEngine) {
        return jsonResponse(request, env, {
          ok: false,
          uiOnly: true,
          message: 'מחקר ה-AI רץ מקומית בלבד על המחשב עם Intel Arc Ollama. Cloudflare מארח את הממשק בלבד.',
        }, 200);
      }
      const rl = checkRateLimit(request, 'cf_ai_research', 6, 60_000);
      if (!rl.allowed) return jsonResponse(request, env, { ok: false, error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
      return jsonResponse(request, env, await runResearchPassCf(env));
    }

    // Static Assets (Cloudflare Workers Assets or Pages)
    if (env.ASSETS) {
      try {
        const assetResponse = await env.ASSETS.fetch(request);
        if (assetResponse.status !== 404) {
          return withPageSecurityHeaders(assetResponse);
        }
        // If file not found and client requests HTML, serve index.html (SPA routing)
        const accept = request.headers.get('Accept') || '';
        if (accept.includes('text/html')) {
          const indexUrl = new URL('/index.html', request.url);
          const idxRes = await env.ASSETS.fetch(new Request(indexUrl, request));
          return withPageSecurityHeaders(idxRes);
        }
        return withPageSecurityHeaders(assetResponse);
      } catch {
        // Fallback if ASSETS fetch fails
      }
    }

    return new Response('Not Found', { status: 404, headers: buildApiSecurityHeaders(request, env) });
  },

  // 2. Scheduled Cron Handler (no-op in UI_ONLY_MODE; local PC Base Server runs the 24/7 engine)
  async scheduled(event, env, ctx) {
    const edgeEngine = String(env.WORKER_EDGE_ENGINE || '').toLowerCase() === 'true';
    if (String(env.UI_ONLY_MODE || '').toLowerCase() === 'true' || !edgeEngine) {
      console.log('[cloudflare-cron] Skipped (thin edge relay; local PC Base Server is authoritative)');
      return;
    }
    console.log(`[cloudflare-cron] Triggered at ${new Date().toISOString()}`);
    ctx.waitUntil(
      (async () => {
        try {
          const r = await runHubSyncCf(env);
          console.log(`[cloudflare-hub] books=${r.books} ok=${r.ok} promoted=${r.promoted || 0} open=${r.main?.open || 0} eq=${r.main?.equity || 0}`);
        } catch (err) {
          console.warn('[cloudflare-hub] warn:', err?.message || err);
        }
        try {
          const res = await runFirmCronJob({ cycles: 1, deep: false, env });
          console.log(`[cloudflare-cron] Completed: ${res.summary?.length || 0} cycles in ${res.durationMs}ms`);
        } catch (err) {
          console.error('[cloudflare-cron] Failed:', err);
        }
      })(),
    );
    // The AI research analyst runs once an hour (first trigger of each hour)
    if (new Date(event.scheduledTime || Date.now()).getUTCMinutes() < 15) {
      ctx.waitUntil(runResearchPassCf(env).then((r) => console.log(`[cloudflare-research] `+ (r.ok ? 'ok' : r.reason))).catch(() => {}));
    }
  },
};
