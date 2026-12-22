// Cloudflare AI / LLM Handler: /api/llm
// Supports:
// 1. Cloudflare Workers AI (native Edge GPU inference via env.AI binding — zero key needed!)
// 2. Multi-provider AI key pool from Cloudflare Environment Variables & Secrets
// 3. Cloudflare Worker Proxies
// 4. Free keyless web AI fallback (Pollinations)
// 5. Browser CORS proxy

import { buildPoolFromEnv, PROVIDER_PRIORITY, limitsFor, dayKey } from '../src/keypool.js';
import { isSafeExternalHttpsUrl, LLM_ALLOWED_HOSTS } from './security.js';

const CF_DEFAULT_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct',
  '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b',
];

// In-worker quota-balanced rotation & smart cooldown state (resets cleanly at UTC midnight)
const workerPoolState = {
  day: '',
  rrSeq: 0,
  byKey: new Map(),
};

function utcNextMidnightMs(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 1, 0);
}

function getHealthRec(key, now = Date.now()) {
  const today = dayKey(now);
  if (workerPoolState.day !== today) {
    workerPoolState.day = today;
    workerPoolState.byKey.clear();
  }
  let rec = workerPoolState.byKey.get(key);
  if (!rec) {
    rec = { usesToday: 0, failsToday: 0, estTokensToday: 0, lastUsedAt: 0, cooldownUntil: 0, failStreak: 0, lastError: '', status: 'ready' };
    workerPoolState.byKey.set(key, rec);
  }
  if (rec.cooldownUntil && rec.cooldownUntil <= now) {
    rec.cooldownUntil = 0;
    rec.status = 'ready';
  }
  return rec;
}

function markWorkerSuccess(key, promptChars = 0, replyChars = 0, now = Date.now()) {
  const rec = getHealthRec(key, now);
  rec.usesToday += 1;
  rec.estTokensToday += Math.max(12, Math.round((promptChars + replyChars) / 3.5));
  rec.lastUsedAt = now;
  rec.failStreak = 0;
  rec.cooldownUntil = 0;
  rec.lastError = '';
  rec.status = 'ready';
}

function markWorkerFailure(key, status, errorMsg = '', now = Date.now()) {
  const rec = getHealthRec(key, now);
  rec.failsToday += 1;
  rec.failStreak += 1;
  rec.lastError = String(errorMsg || `HTTP ${status}`).slice(0, 160);
  const errLower = rec.lastError.toLowerCase();
  if (status === 402 || /subscription|billing|used up your daily free allocation|4006/i.test(errLower)) {
    // Exhausted daily quota or paid-only tier: park cleanly until next UTC midnight so zero latency is wasted
    rec.cooldownUntil = utcNextMidnightMs(now);
    rec.status = 'exhausted';
  } else if (status === 429 || /rate limit|too many requests|quota/i.test(errLower)) {
    if (/free-models-per-day|daily/i.test(errLower)) {
      // Daily free cap hit: park until next UTC midnight instead of short backoff.
      rec.cooldownUntil = utcNextMidnightMs(now);
      rec.status = 'exhausted';
    } else {
      const backoff = Math.min(30 * 60_000, 60_000 * Math.pow(2, Math.min(rec.failStreak - 1, 4)));
      rec.cooldownUntil = now + backoff;
      rec.status = 'cooling';
    }
  } else if (status === 404 || status === 410 || /model.*not found|decommissioned/i.test(errLower)) {
    rec.cooldownUntil = now + 6 * 60 * 60_000;
    rec.status = 'cooling';
  } else {
    rec.cooldownUntil = now + Math.min(5 * 60_000, 20_000 * rec.failStreak);
    rec.status = 'cooling';
  }
}

const entryHealthKey = (e) => `${e.provider}|${e.model || 'default'}`;

function promptCharLen(payload) {
  let len = String(payload?.system || '').length;
  for (const m of payload?.messages || []) {
    len += typeof m?.content === 'string' ? m.content.length : JSON.stringify(m?.content || '').length;
  }
  return len;
}

export async function handleLlmProxy(payload = {}) {
  const { targetUrl, method = 'POST', headers = {}, body } = payload;
  if (!isSafeExternalHttpsUrl(targetUrl, LLM_ALLOWED_HOSTS)) {
    throw new Error('Blocked or unsupported LLM proxy targetUrl (HTTPS allowlist enforced)');
  }
  if (!['POST', 'GET'].includes(String(method).toUpperCase())) {
    throw new Error('Unsupported proxy HTTP method');
  }
  const cleanHeaders = { 'content-type': 'application/json' };
  for (const [k, v] of Object.entries(headers || {})) {
    if (/^(authorization|x-api-key|anthropic-version|content-type)$/i.test(k) && v) {
      cleanHeaders[k] = v;
    }
  }
  const res = await fetch(targetUrl, {
    method: String(method).toUpperCase(),
    headers: cleanHeaders,
    body: String(method).toUpperCase() === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  return { status: res.status, text };
}

export function getCloudflareEnvPool(env = {}) {
  const now = Date.now();
  const entries = [];

  // 1. Native Cloudflare Workers AI (if bound)
  if (env.AI) {
    const m = env.CF_AI_MODEL || CF_DEFAULT_MODELS[0];
    const h = getHealthRec(`cloudflare_workers_ai|${m}`, now);
    entries.push({
      id: 'cf-workers-ai',
      provider: 'cloudflare_workers_ai',
      label: 'Cloudflare Workers AI (Edge GPU · חינם)',
      model: m,
      baseUrl: 'internal://workers-ai',
      hasKey: true,
      free: true,
      native: true,
      status: h.cooldownUntil > now ? h.status : 'ready',
      usesToday: h.usesToday,
      estTokensToday: h.estTokensToday,
      cooldownSec: h.cooldownUntil > now ? Math.round((h.cooldownUntil - now) / 1000) : 0,
      lastError: h.lastError || null,
    });
  }

  // 2. Providers configured via Cloudflare Environment Variables / Secrets (all free models unlocked)
  const fromEnv = getSortedEnvKeyEntries(env);
  for (const e of fromEnv) {
    const h = getHealthRec(entryHealthKey(e), now);
    entries.push({
      id: e.id,
      provider: e.provider,
      label: e.label,
      model: e.model,
      baseUrl: e.baseUrl,
      hasKey: !!e.key,
      free: true,
      native: false,
      status: h.cooldownUntil > now ? h.status : 'ready',
      usesToday: h.usesToday,
      estTokensToday: h.estTokensToday,
      cooldownSec: h.cooldownUntil > now ? Math.round((h.cooldownUntil - now) / 1000) : 0,
      lastError: h.lastError || null,
    });
  }

  // 3. Keyless fallback
  const ph = getHealthRec('pollinations|openai-fast', now);
  entries.push({
    id: 'free-pollinations',
    provider: 'pollinations',
    label: 'Pollinations AI (Web Fallback · חינם)',
    model: 'openai-fast',
    baseUrl: 'https://text.pollinations.ai/openai',
    hasKey: false,
    free: true,
    native: false,
    status: ph.cooldownUntil > now ? ph.status : 'ready',
    usesToday: ph.usesToday,
    estTokensToday: ph.estTokensToday,
    cooldownSec: ph.cooldownUntil > now ? Math.round((ph.cooldownUntil - now) / 1000) : 0,
    lastError: ph.lastError || null,
  });

  return entries;
}

async function callWorkersAi(env, { system, messages, maxTokens = 600, temperature = 0.4, model }) {
  const started = Date.now();
  const targetModel = model || env.CF_AI_MODEL || CF_DEFAULT_MODELS[0];
  const formattedMessages = [
    ...(system ? [{ role: 'system', content: system }] : []),
    ...(messages || []),
  ];

  try {
    const result = await env.AI.run(targetModel, {
      messages: formattedMessages,
      max_tokens: maxTokens,
      temperature,
      stream: false,
    });

    const ms = Date.now() - started;
    const text = (
      result?.response
      || result?.text
      || result?.choices?.[0]?.message?.content
      || ''
    ).replace(/<\/?think>/gi, '').trim();

    if (!text) {
      return { ok: false, status: 502, ms, error: 'Empty response from Cloudflare Workers AI' };
    }

    return {
      ok: true,
      ms,
      text,
      provider: 'cloudflare_workers_ai',
      label: 'Cloudflare Workers AI (Edge GPU)',
      model: targetModel,
    };
  } catch (err) {
    // If large model fails or is unavailable in the region, try fast 8b model
    if (targetModel !== CF_DEFAULT_MODELS[1]) {
      try {
        const fallbackRes = await env.AI.run(CF_DEFAULT_MODELS[1], {
          messages: formattedMessages,
          max_tokens: maxTokens,
          temperature,
          stream: false,
        });
        const ms = Date.now() - started;
        const text = (fallbackRes?.response || fallbackRes?.text || '').replace(/<\/?think>/gi, '').trim();
        if (text) {
          return {
            ok: true,
            ms,
            text,
            provider: 'cloudflare_workers_ai',
            label: 'Cloudflare Workers AI (8B Fallback)',
            model: CF_DEFAULT_MODELS[1],
          };
        }
      } catch { /* proceed to return original error */ }
    }
    return { ok: false, status: 502, ms: Date.now() - started, error: `Workers AI: ${err.message}` };
  }
}

async function callEnvEntry(entry, { system, messages, maxTokens = 400, temperature = 0.4 }) {
  const base = (entry.baseUrl || '').replace(/\/+$/, '').replace('{account_id}', entry.accountId || '');
  const isPollinationsOpenAi = entry.provider === 'pollinations' || /text\.pollinations\.ai\/openai$/i.test(base);
  const primaryUrl = (/\/chat(\/completions)?$/i.test(base) || isPollinationsOpenAi) ? base : `${base}/chat/completions`;
  const urls = [primaryUrl];

  if (entry.provider === 'gateway') {
    try {
      const origin = new URL(primaryUrl).origin;
      for (const p of ['/v1/chat/completions', '/chat/completions', '/chat', '/']) {
        const u = origin + p;
        if (!urls.includes(u)) urls.push(u);
      }
    } catch { /* ignore */ }
  }

  const started = Date.now();
  let lastErr = null;

  for (const chatUrl of urls) {
    const res = await fetch(chatUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(entry.key ? { Authorization: `Bearer ${entry.key}` } : {}),
        ...(entry.provider === 'openrouter' ? { 'HTTP-Referer': 'https://alta-capital.pages.dev', 'X-Title': 'Alta Capital' } : {}),
      },
      body: JSON.stringify({
        model: entry.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          ...(messages || []),
        ],
        ...(/nemotron/i.test(entry.model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
      }),
    });

    const ms = Date.now() - started;
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      lastErr = { ok: false, status: res.status, ms, provider: entry.provider, label: entry.label, model: entry.model, error: `HTTP ${res.status}: ${errTxt.slice(0, 180)}` };
      if (entry.provider === 'gateway' && (res.status === 404 || res.status === 405)) continue;
      return lastErr;
    }

    const raw = await res.text();
    let text = '';
    try {
      const data = JSON.parse(raw);
      const message = data.choices?.[0]?.message || {};
      text = (
        message.content
        || message.reasoning_content
        || message.reasoning
        || data.choices?.[0]?.text
        || data.reply
        || data.response
        || data.text
        || data.output
        || data.result?.response
        || ''
      ).replace(/<\/?think>/gi, '').trim();
    } catch {
      text = raw.trim();
    }

    if (!text) {
      return { ok: false, status: 502, ms, error: 'Empty response from model', provider: entry.provider, label: entry.label, model: entry.model };
    }
    return { ok: true, ms, text, provider: entry.provider, label: entry.label, model: entry.model };
  }

  return lastErr || { ok: false, status: 502, ms: Date.now() - started, error: 'Gateway failed' };
}

function getSortedEnvKeyEntries(env = {}) {
  const now = Date.now();
  return buildPoolFromEnv(env)
    .filter((e) => e.provider !== 'server-proxy' && e.provider !== 'cloudflare-bridge' && e.provider !== 'pollinations' && /^https?:\/\//i.test(e.baseUrl || ''))
    .sort((a, b) => {
      const ha = getHealthRec(entryHealthKey(a), now);
      const hb = getHealthRec(entryHealthKey(b), now);
      const ra = ha.cooldownUntil > now ? 0 : 1;
      const rb = hb.cooldownUntil > now ? 0 : 1;
      if (ra !== rb) return rb - ra;
      // Quota-balanced rotation: lowest daily utilization ratio first, then least-recently-used!
      const capA = limitsFor(a).rpd || 500;
      const capB = limitsFor(b).rpd || 500;
      const utilA = ha.usesToday / capA;
      const utilB = hb.usesToday / capB;
      if (Math.abs(utilA - utilB) > 0.05) return utilA - utilB;
      if (ha.lastUsedAt !== hb.lastUsedAt) return ha.lastUsedAt - hb.lastUsedAt;
      return (PROVIDER_PRIORITY[b.provider] || 50) - (PROVIDER_PRIORITY[a.provider] || 50);
    });
}

export async function handleCloudflareLlmRequest(request, env = {}) {
  const method = request.method;

  if (method === 'GET') {
    const pool = getCloudflareEnvPool(env);
    const readyCount = pool.filter((p) => p.status === 'ready').length;
    const usesToday = pool.reduce((s, p) => s + (p.usesToday || 0), 0);
    const estTokensToday = pool.reduce((s, p) => s + (p.estTokensToday || 0), 0);
    return {
      ok: true,
      envPool: pool,
      workersAiAvailable: !!env.AI,
      summary: { total: pool.length, ready: readyCount, usesToday, estTokensToday, day: dayKey() },
    };
  }

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    payload = {};
  }

  // OpenAI-style callers (Worker proxies / gateways) send {model, messages} without an action.
  // Route them through the same free pool instead of rejecting them as a CORS proxy call.
  if (!payload.action && !payload.targetUrl && Array.isArray(payload.messages)) {
    payload.action = 'env_chat';
  }

  // 1. Test ping (tests ALL models for the requested provider so multi-model quotas are verified!)
  if (payload.action === 'env_test') {
    if (env.AI && (!payload.provider || payload.provider === 'cloudflare_workers_ai')) {
      const m = env.CF_AI_MODEL || CF_DEFAULT_MODELS[0];
      const res = await callWorkersAi(env, {
        system: 'You are a health check. Reply with exactly: OK',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 20,
        temperature: 0,
      });
      if (res.ok) markWorkerSuccess(`cloudflare_workers_ai|${m}`, 30, res.text.length);
      else markWorkerFailure(`cloudflare_workers_ai|${m}`, res.status, res.error);
      return res;
    }

    const entries = getSortedEnvKeyEntries(env);
    const matching = payload.provider
      ? entries.filter((e) => e.provider === payload.provider)
      : entries.slice(0, 3);

    if (!matching.length) {
      if (env.AI) {
        return await callWorkersAi(env, {
          system: 'Reply with OK',
          messages: [{ role: 'user', content: 'ping' }],
          maxTokens: 10,
        });
      }
      return { ok: false, error: 'לא נמצא ספק מוגדר ב-Cloudflare Environment Variables' };
    }

    let lastRes = null;
    for (const target of matching) {
      const res = await callEnvEntry(target, {
        system: 'You are a health check. Reply with exactly: OK',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 60,
        temperature: 0,
      });
      if (res.ok) {
        markWorkerSuccess(entryHealthKey(target), 30, res.text.length);
        return res;
      }
      markWorkerFailure(entryHealthKey(target), res.status, res.error);
      lastRes = res;
    }
    return lastRes || { ok: false, error: 'כל המודלים של הספק נכשלו' };
  }

  // 2. Chat using Quota-Balanced Rotation across ALL Cloudflare Free providers!
  // This thin fallback keeps the remote Cloudflare-hosted page working with AI even when
  // BASE_SERVER_URL is not configured. Local pages use the Base Server pool first.
  if (payload.action === 'env_chat') {
    const now = Date.now();
    const pChars = promptCharLen(payload);
    const entries = getSortedEnvKeyEntries(env);

    // Explicit provider override if requested
    if (payload.provider) {
      if (payload.provider === 'cloudflare_workers_ai' && env.AI) {
        const m = env.CF_AI_MODEL || CF_DEFAULT_MODELS[0];
        const aiRes = await callWorkersAi(env, payload);
        if (aiRes.ok) { markWorkerSuccess(`cloudflare_workers_ai|${m}`, pChars, aiRes.text.length, now); return aiRes; }
        markWorkerFailure(`cloudflare_workers_ai|${m}`, aiRes.status, aiRes.error, now);
      } else {
        for (const entry of entries.filter((e) => e.provider === payload.provider)) {
          const res = await callEnvEntry(entry, payload);
          if (res.ok) { markWorkerSuccess(entryHealthKey(entry), pChars, res.text.length, now); return res; }
          markWorkerFailure(entryHealthKey(entry), res.status, res.error, now);
        }
      }
    }

    // Build unified quota-balanced candidate list (Workers AI + all free-tier API keys rotated evenly!)
    const candidates = [];
    if (env.AI) {
      const cfModel = env.CF_AI_MODEL || CF_DEFAULT_MODELS[0];
      const cfHealth = getHealthRec(`cloudflare_workers_ai|${cfModel}`, now);
      if (!(cfHealth.cooldownUntil > now)) {
        candidates.push({
          isWorkersAi: true,
          key: `cloudflare_workers_ai|${cfModel}`,
          util: cfHealth.usesToday / 180,
          lastUsedAt: cfHealth.lastUsedAt,
          priority: 94,
        });
      }
    }
    for (const entry of entries) {
      const k = entryHealthKey(entry);
      const h = getHealthRec(k, now);
      if (h.cooldownUntil > now) continue;
      const cap = limitsFor(entry).rpd || 500;
      candidates.push({
        isWorkersAi: false,
        entry,
        key: k,
        util: h.usesToday / cap,
        lastUsedAt: h.lastUsedAt,
        priority: PROVIDER_PRIORITY[entry.provider] || 50,
      });
    }

    // Rotate cleanly: lowest daily utilization ratio first, then least-recently-used, then rotate offset
    workerPoolState.rrSeq = (workerPoolState.rrSeq + 1) % 10000;
    candidates.sort((a, b) => {
      if (Math.abs(a.util - b.util) > 0.04) return a.util - b.util;
      if (a.lastUsedAt !== b.lastUsedAt) return a.lastUsedAt - b.lastUsedAt;
      return b.priority - a.priority;
    });

    const attempts = [];
    for (const c of candidates) {
      if (c.isWorkersAi) {
        const aiRes = await callWorkersAi(env, payload);
        if (aiRes.ok) {
          markWorkerSuccess(c.key, pChars, aiRes.text.length, now);
          return { ...aiRes, attempts };
        }
        markWorkerFailure(c.key, aiRes.status, aiRes.error, now);
        attempts.push({ provider: 'cloudflare_workers_ai', error: aiRes.error });
      } else {
        const res = await callEnvEntry(c.entry, payload);
        if (res.ok) {
          markWorkerSuccess(c.key, pChars, res.text.length, now);
          return { ...res, attempts };
        }
        markWorkerFailure(c.key, res.status, res.error, now);
        attempts.push({ provider: `${c.entry.provider}/${c.entry.model}`, error: res.error });
      }
    }

    // Last-resort keyless Pollinations fallback (skip oversized prompts to avoid 413 PAYLOAD_TOO_LARGE)
    if (pChars <= 4500) {
      const freeRes = await callEnvEntry({
        provider: 'pollinations',
        baseUrl: 'https://text.pollinations.ai/openai',
        model: 'openai-fast',
        key: '',
      }, payload);
      if (freeRes.ok) {
        markWorkerSuccess('pollinations|openai-fast', pChars, freeRes.text.length, now);
        return { ...freeRes, attempts };
      }
      markWorkerFailure('pollinations|openai-fast', freeRes.status, freeRes.error, now);
      attempts.push({ provider: 'pollinations', error: freeRes.error });
    }

    return {
      ok: false,
      error: 'כל מודלי ה-AI החינמיים ב-Cloudflare נמצאים כרגע בקירור/מיצוי מכסה',
      attempts,
    };
  }

  // 3. CORS Proxy for browser calls
  const { status, text } = await handleLlmProxy(payload);
  return { status, text, isRaw: true };
}
