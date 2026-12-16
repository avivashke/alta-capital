// Netlify Serverless Function: /api/llm (/.netlify/functions/llm)
// 1. GET /api/llm -> returns sanitized list of AI providers configured in Netlify Environment Variables
// 2. POST /api/llm { action: 'env_chat' | 'env_test', ... } -> runs inference using Netlify Env Vars
// 3. POST /api/llm { targetUrl, method, headers, body } -> CORS proxy for browser pool calls

import { buildPoolFromEnv, isFastOllamaEntry } from '../../src/keypool.js';

function estimatePromptTokens(system, messages) {
  const s = `${system || ''} ${JSON.stringify(messages || [])}`;
  let nonAscii = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) nonAscii += 1;
  const ascii = s.length - nonAscii;
  return Math.ceil(ascii * 0.28 + nonAscii * 0.72);
}

let localHybridSeq = 0;
const localCooldownUntil = new Map();

function localEntryKey(e) {
  return `${e?.provider || ''}|${e?.model || ''}|${e?.baseUrl || ''}`;
}

function isLocalEntryCooling(e, now = Date.now()) {
  return (localCooldownUntil.get(localEntryKey(e)) || 0) > now;
}

function markLocalEntryFailure(e, status = 0, now = Date.now()) {
  const ttl = (status === 402 || status === 404)
    ? 60 * 60_000
    : (status === 429 || status === 408)
      ? 5 * 60_000
      : 2 * 60_000;
  localCooldownUntil.set(localEntryKey(e), now + ttl);
}

async function callCloudflareBridge(entry, payload) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 28_000);
  try {
    const res = await fetch(entry.baseUrl, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'env_chat',
        system: payload.system,
        messages: payload.messages,
        maxTokens: payload.maxTokens || 900,
        temperature: payload.temperature ?? 0.4,
        ...(payload.provider ? { provider: payload.provider } : {}),
      }),
    });
    const ms = Date.now() - started;
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { ok: false, status: res.status, ms, error: `Bridge HTTP ${res.status}: ${t.slice(0, 140)}` };
    }
    const data = await res.json();
    if (!data?.ok || !data?.text) {
      return { ok: false, status: 502, ms, error: data?.error || 'Bridge returned empty response' };
    }
    return {
      ok: true,
      ms,
      text: data.text,
      provider: data.provider || 'cloudflare-bridge',
      label: data.label || '☁️ Cloudflare Free AI Pool',
      model: data.model || 'auto',
    };
  } catch (err) {
    return { ok: false, status: err?.name === 'AbortError' ? 408 : 502, ms: Date.now() - started, error: err?.message || 'Bridge fetch failed' };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleLlmProxy(payload = {}) {
  const { targetUrl, method = 'POST', headers = {}, body } = payload;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    throw new Error('Missing or invalid targetUrl');
  }
  const cleanHeaders = { 'content-type': 'application/json' };
  for (const [k, v] of Object.entries(headers || {})) {
    if (/^(authorization|x-api-key|anthropic-version|content-type)$/i.test(k) && v) {
      cleanHeaders[k] = v;
    }
  }
  const res = await fetch(targetUrl, {
    method,
    headers: cleanHeaders,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text };
}

function getEnvPoolSafe() {
  const entries = buildPoolFromEnv(process.env);
  return entries.map((e) => ({
    id: e.id,
    provider: e.provider,
    label: e.label,
    model: e.model,
    baseUrl: e.baseUrl,
    hasKey: !!e.key,
    free: !e.key,
  }));
}

async function callEnvEntry(entry, { system, messages, maxTokens = 800, temperature = 0.4 }) {
  const base = (entry.baseUrl || '').replace(/\/+$/, '').replace('{account_id}', entry.accountId || '');
  // Pollinations and Worker proxies already serve the full chat endpoint.
  const primaryUrl = /\/chat(\/completions)?$|\/openai$/i.test(base) ? base : `${base}/chat/completions`;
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
  const timeoutMs = entry.provider === 'ollama' ? 45_000 : 18_000;
  for (const chatUrl of urls) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(chatUrl, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'content-type': 'application/json',
          ...(entry.key ? { Authorization: `Bearer ${entry.key}` } : {}),
        },
        body: JSON.stringify({
          model: entry.model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            ...(system ? [{ role: 'system', content: system }] : []),
            ...(messages || []),
          ],
          // Nemotron burns max_tokens on reasoning and returns content:null; without
          // this the app received a thinking trace or an empty reply.
          ...(/nemotron/i.test(entry.model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
      });
    } catch (err) {
      const ms = Date.now() - started;
      lastErr = {
        ok: false,
        status: err?.name === 'AbortError' ? 408 : 502,
        ms,
        error: err?.name === 'AbortError' ? `Timeout after ${Math.round(timeoutMs / 1000)}s` : (err?.message || 'Fetch failed'),
      };
      return lastErr;
    } finally {
      clearTimeout(timer);
    }
    const ms = Date.now() - started;
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      lastErr = { ok: false, status: res.status, ms, error: `HTTP ${res.status}: ${errTxt.slice(0, 180)}` };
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
        // NVIDIA NIM reasoning models answer in reasoning_content / reasoning and
        // leave content null; without this the call looked successful but empty.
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

export const handler = async (event) => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
  };
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  if (event.httpMethod === 'GET') {
    const envPool = getEnvPoolSafe();
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ ok: true, envPool }),
    };
  }

  try {
    const payload = event.body ? JSON.parse(event.body) : {};

    if (payload.action === 'env_test') {
      const entries = buildPoolFromEnv(process.env);
      const target = payload.provider
        ? entries.find((e) => e.provider === payload.provider)
        : entries[0];
      if (!target) {
        return {
          statusCode: 404,
          headers: corsHeaders,
          body: JSON.stringify({ ok: false, error: 'לא נמצא מפתח מוגדר ב-Netlify Environment Variables' }),
        };
      }
      const payloadTest = {
        system: 'You are a health check. Reply with exactly: OK',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 20,
        temperature: 0,
      };
      const res = target.provider === 'cloudflare-bridge'
        ? await callCloudflareBridge(target, payloadTest)
        : await callEnvEntry(target, payloadTest);
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(res) };
    }

    if (payload.action === 'env_chat') {
      let entries = buildPoolFromEnv(process.env);
      const promptLen = String(payload.system || '').length + JSON.stringify(payload.messages || []).length;
      const estPromptTok = estimatePromptTokens(payload.system, payload.messages);
      if (process.env.ALTA_BASE_SERVER === '1') {
        const fastLocal = entries.filter((e) => isFastOllamaEntry(e));
        const cloudBridge = entries.filter((e) => e.provider === 'cloudflare-bridge');
        const cloudKeys = entries.filter((e) => !isFastOllamaEntry(e) && e.provider !== 'cloudflare-bridge' && e.provider !== 'pollinations' && !!e.key);
        const rest = entries.filter((e) => !fastLocal.includes(e) && !cloudBridge.includes(e) && !cloudKeys.includes(e));

        // Warm Hybrid Rotation: consistently combine ALL free cloud tokens (Groq, Gemini, OpenRouter,
        // Workers AI, NVIDIA, Z.ai via cloudflare-bridge + local cloud keys) with Local Intel Arc
        // Ollama (~2 cloud turns <-> 1 local Ollama turn on <=450-token single-batch prompts that
        // complete in 0.15-3.5s on Intel Arc A370M), routing heavier prompts to high-context cloud first.
        localHybridSeq += 1;
        const explicitLocal = payload.preferLocal === true || payload.preferWeb === false || payload.provider === 'ollama';
        const explicitCloudOnly = payload.preferLocal === false;
        const preferLocalTurn = !explicitCloudOnly && (
          (explicitLocal && estPromptTok <= 900)
          || (!payload.provider && estPromptTok <= 450 && localHybridSeq % 3 === 0)
        );
        // Rotate cloudBridge (all 16 CF free models) ahead of local NVIDIA keys most turns,
        // and periodically give local NVIDIA keys the lead so every free quota stays active.
        const cloudTier = (localHybridSeq % 4 === 2 && cloudKeys.length)
          ? [...cloudKeys, ...cloudBridge]
          : [...cloudBridge, ...cloudKeys];

        if (payload.provider) {
          const matching = entries.filter((e) => e.provider === payload.provider);
          entries = matching.length
            ? [...matching, ...(explicitCloudOnly ? cloudTier : [...cloudTier, ...fastLocal]), ...rest]
            : [...cloudTier, ...fastLocal, ...rest];
        } else if (explicitCloudOnly) {
          entries = [...cloudTier, ...rest, ...fastLocal];
        } else {
          entries = preferLocalTurn
            ? [...fastLocal, ...cloudTier, ...rest]
            : [...cloudTier, ...fastLocal, ...rest];
        }
      }
      const now = Date.now();
      const readyFirst = [
        ...entries.filter((e) => !isLocalEntryCooling(e, now)),
        ...entries.filter((e) => isLocalEntryCooling(e, now)),
      ];
      for (const entry of readyFirst) {
        if (entry.provider === 'pollinations' && promptLen > 4500) continue;
        const res = entry.provider === 'cloudflare-bridge'
          ? await callCloudflareBridge(entry, payload)
          : await callEnvEntry(entry, payload);
        if (res.ok) {
          localCooldownUntil.delete(localEntryKey(entry));
          return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(res) };
        }
        markLocalEntryFailure(entry, res.status || 0);
      }
      return {
        statusCode: 502,
        headers: corsHeaders,
        body: JSON.stringify({ ok: false, error: 'כל המודלים בבריכת השרת (ענן + Ollama) נכשלו או נמצאים בקירור' }),
      };
    }

    const { status, text } = await handleLlmProxy(payload);
    return { statusCode: status, headers: corsHeaders, body: text };
  } catch (err) {
    return {
      statusCode: 502,
      headers: corsHeaders,
      body: JSON.stringify({ error: { message: err.message } }),
    };
  }
};
