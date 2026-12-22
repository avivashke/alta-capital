// LLM access with a unified rotating pool + Cloudflare Worker proxies + Netlify server proxy:
// - Picks the least recently used entry from the pool (Cloudflare Workers proxies, Groq, Gemini,
//   OpenRouter, Cloudflare Workers AI, Z.ai, Mistral, NVIDIA, DeepSeek, OpenAI, Anthropic, etc.)
// - Automatically falls through the rest of the pool when a provider returns 429 or fails
// - When running in the browser and a provider blocks CORS, automatically routes via /api/llm
//   (Netlify Function proxy) or any active Cloudflare Worker proxy in the pool.

import { LLM_PROVIDERS } from './config.js';
import { POLLINATIONS_MODELS } from './providers.js';
import { store } from './store.js';
import { availableEntries, isFastOllamaEntry, markFailure, markUsed, poolEntries, recordAiPoolTelemetry } from './keypool.js';
import * as webllm from './webllm.js';

// A proxy that answers 400 "Model not allowed" is misconfigured, not dead. Try the
// model the Worker was built for before dropping the entry for this request.
const GATEWAY_FALLBACK_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];

const TIMEOUT_MS = 28_000;
const LOCAL_TIMEOUT_MS = typeof window !== 'undefined' ? 24_000 : 60_000;
// Colibri streams a 35B MoE from disk at about a token a second on this machine, so it
// needs its own budget and a smaller answer cap: it is the brain that never goes offline,
// not a fast chat model.
// Colibri runs ~1-1.5 tok/s on the Intel Arc, so a decision-sized answer needs room:
// 700 tokens can take ~10 minutes. The budget must fit the whole JSON, otherwise the
// reply is cut mid-object and the team silently falls back to rules.
const COLIBRI_TIMEOUT_MS = 900_000;
const COLIBRI_MAX_TOKENS = 700;
// Colibri's window is 4096 tokens. Anything longer than this (in characters, Hebrew
// tokenises densely) plus its answer would overflow, so those requests keep the fast
// local model and the cloud first and Colibri stays the last resort.
const COLIBRI_PROMPT_CHAR_LIMIT = 6000;
const COLIBRI_URL_RE = /(?:127\.0\.0\.1|localhost):8000\b/;
// Colibri also arrives through the base-server local-AI proxy with the same model id,
// so match on the model as well — otherwise the team never recognises its own brain.
const isColibriEntry = (entry) => COLIBRI_URL_RE.test(String(entry?.baseUrl || ''))
  || /colibri/i.test(String(entry?.model || ''));

export class LlmError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
  }
}

async function readError(res) {
  let detail = '';
  try {
    const text = await res.text();
    detail = text.slice(0, 240);
  } catch { /* noop */ }
  return new LlmError(`HTTP ${res.status}${detail ? ' · ' + detail : ''}`, res.status);
}

function historyOf(messages) {
  return (messages || []).slice(-12).map((m) => ({
    role: m.role === 'ai' ? 'assistant' : m.role,
    content: m.content,
  }));
}

export function buildRequest(entry, { system, messages, maxTokens = 1200, temperature = 0.4, image = null } = {}) {
  const base = (entry.baseUrl || '').replace(/\/+$/, '').replace('{account_id}', entry.accountId || '');
  if (!base) throw new LlmError('לא הוגדרה כתובת API');
  if (!entry.model) throw new LlmError('לא הוגדר שם מודל');
  const history = historyOf(messages);
  const shape = entry.shape || 'openai';
  const isPollinationsOpenAi = entry.provider === 'pollinations' || /text\.pollinations\.ai\/openai$/i.test(base);
  const isProxyChat = /\/chat$/i.test(base) || isPollinationsOpenAi || entry.provider === 'gateway';

  if (shape === 'anthropic') {
    const userMessages = history.filter((m) => m.role !== 'system');
    if (image && userMessages.length > 0) {
      const lastUser = userMessages[userMessages.length - 1];
      const b64Data = image.startsWith('data:') ? image.split(',')[1] : image;
      const mimeType = image.startsWith('data:') ? image.split(';')[0].split(':')[1] : 'image/png';
      lastUser.content = [
        { type: 'image', source: { type: 'base64', media_type: mimeType, data: b64Data } },
        { type: 'text', text: typeof lastUser.content === 'string' ? lastUser.content : JSON.stringify(lastUser.content) },
      ];
    }
    return {
      url: base + '/messages',
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': entry.key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: entry.model,
          max_tokens: maxTokens,
          temperature,
          system,
          messages: userMessages,
        }),
      },
    };
  }

  if (shape === 'gemini') {
    const url = `${base}/models/${encodeURIComponent(entry.model)}:generateContent?key=${encodeURIComponent(entry.key)}`;
    const contents = history.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    if (image && contents.length > 0) {
      const lastUser = contents[contents.length - 1];
      const b64Data = image.startsWith('data:') ? image.split(',')[1] : image;
      const mimeType = image.startsWith('data:') ? image.split(';')[0].split(':')[1] : 'image/png';
      lastUser.parts.unshift({
        inline_data: {
          mime_type: mimeType,
          data: b64Data,
        },
      });
    }
    return {
      url,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      },
    };
  }

  if (!entry.key && entry.provider !== 'ollama' && entry.provider !== 'pollinations' && !isProxyChat) throw new LlmError('חסר מפתח API');
  const chatUrl = (/\/chat(\/completions)?$/i.test(base) || isPollinationsOpenAi) ? base : (base + '/chat/completions');

  const reqMessages = [{ role: 'system', content: system }, ...history];
  if (image && reqMessages.length > 1) {
    const lastMsg = reqMessages[reqMessages.length - 1];
    if (lastMsg.role === 'user') {
      const imageUrl = image.startsWith('data:') ? image : `data:image/png;base64,${image}`;
      lastMsg.content = [
        { type: 'text', text: typeof lastMsg.content === 'string' ? lastMsg.content : '' },
        { type: 'image_url', image_url: { url: imageUrl } },
      ];
    }
  }

  return {
    url: chatUrl,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(entry.key ? { Authorization: `Bearer ${entry.key}` } : {}),
      },
      body: JSON.stringify({
        model: entry.model,
        temperature,
        max_tokens: maxTokens,
        messages: reqMessages,
        ...(/nemotron/i.test(entry.model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
      }),
    },
  };
}

function stripThinking(text) {
  return String(text || '').replace(/<\/?think>/gi, '').replace(/<\/?reasoning>/gi, '').trim();
}

function extractText(shape, data) {
  if (typeof data === 'string') return data.trim();
  if (shape === 'anthropic') return (data.content || []).map((c) => c.text || '').join('\n').trim();
  if (shape === 'gemini') return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
  if (typeof data?.reply === 'string') return data.reply.trim();
  if (typeof data?.response === 'string') return data.response.trim();
  if (typeof data?.text === 'string') return data.text.trim();
  if (typeof data?.output === 'string') return data.output.trim();
  if (typeof data?.result?.response === 'string') return data.result.response.trim();
  const message = data?.choices?.[0]?.message || {};
  const content = stripThinking(message.content);
  if (content) return content;
  // Reasoning models (NVIDIA NIM nemotron/qwen, vLLM) put the answer in
  // reasoning_content / reasoning and leave content null; reading only content
  // made a working model look like it returned nothing at all.
  const reasoning = stripThinking(message.reasoning_content || message.reasoning || data?.choices?.[0]?.text);
  return reasoning;
}

function gatewayCandidateUrls(primaryUrl) {
  const list = [primaryUrl];
  try {
    const u = new URL(primaryUrl);
    const origin = u.origin;
    for (const p of ['/v1/chat/completions', '/chat/completions', '/chat', '/']) {
      const candidate = origin + p;
      if (!list.includes(candidate)) list.push(candidate);
    }
  } catch { /* ignore */ }
  return list;
}

async function parseResponsePayload(res, shape) {
  const raw = await res.text();
  try {
    return extractText(shape || 'openai', JSON.parse(raw));
  } catch {
    return raw.trim();
  }
}

async function callViaNetlifyProxy(url, init, shape) {
  if (typeof window === 'undefined') throw new Error('no-browser');
  const res = await fetch('/api/llm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      targetUrl: url,
      method: init.method || 'POST',
      headers: init.headers || {},
      body: init.body,
    }),
  });
  if (!res.ok) throw await readError(res);
  return await parseResponsePayload(res, shape);
}

// Colibri answers at ~1 token/second, so a non-streamed reply can send no headers for
// minutes — and Node's fetch aborts a request that waits 300s for headers. Streaming
// returns headers immediately (SSE) and lets the answer accumulate chunk by chunk in
// both the browser and the 24/7 runner.
async function readColibriStream(res) {
  // The base-server proxy may answer with a plain JSON completion instead of SSE.
  const contentType = String(res.headers?.get?.('content-type') || '');
  if (/application\/json/i.test(contentType)) return parseResponsePayload(res, 'openai');
  if (!res.body?.getReader) return parseResponsePayload(res, 'openai');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const choice = json?.choices?.[0];
        const delta = choice?.delta?.content ?? choice?.message?.content ?? choice?.text;
        if (typeof delta === 'string') text += delta;
      } catch { /* keep reading: a chunk can split a JSON line */ }
    }
  }
  if (!text.trim()) throw new LlmError('Colibri החזיר תשובה ריקה', 502);
  return text;
}

async function callEntry(entry, opts) {
  if (entry?.provider === 'webllm') {
    const text = await webllm.chat({
      system: opts.system,
      messages: opts.messages,
      maxTokens: opts.maxTokens,
      temperature: opts.temperature,
    });
    return text;
  }
  // Same-origin proxy in browser; in Node.js (Base Server / cron worker) run the
  // pool locally via netlify/functions/llm.mjs — the Worker is not in this path.
  if (entry?.provider === 'server-proxy') {
    if (typeof window !== 'undefined') {
      const res = await callServerEnvChat(opts);
      entry._lastServerMeta = { provider: res.provider, model: res.model, label: res.label };
      return res.text;
    }
    const res = await callLocalServerEnvChat(opts);
    entry._lastServerMeta = { provider: res.provider, model: res.model, label: res.label };
    return res.text;
  }
  // Cloudflare Free AI Bridge (works from Node Base Server & 24/7 cron -> unlocks Groq/Gemini/OpenRouter/WorkersAI/Z.ai/NVIDIA)
  if (entry?.provider === 'cloudflare-bridge') {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(entry.baseUrl || 'https://alta-capital.avivashke95.workers.dev/api/llm', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'env_chat',
          system: opts.system,
          messages: historyOf(opts.messages),
          maxTokens: opts.maxTokens || 1000,
          temperature: opts.temperature ?? 0.4,
        }),
      });
      if (!res.ok) throw await readError(res);
      const data = await res.json();
      if (!data?.ok || !data?.text) throw new LlmError(data?.error || 'Cloudflare Bridge failed', res.status || 502);
      entry._lastServerMeta = { provider: data.provider, model: data.model, label: data.label };
      return data.text;
    } catch (err) {
      if (err?.name === 'AbortError') throw new LlmError('Cloudflare Bridge timeout', 408);
      throw err instanceof LlmError ? err : new LlmError(err?.message || 'Cloudflare Bridge error', 0);
    } finally {
      clearTimeout(timer);
    }
  }

  // Loopback Ollama entries go through the Base Server that owns the model: no Ollama
  // CORS dependency in the browser, and a phone or a second computer reaches the same GPU.
  if (entry?.provider === 'ollama' && typeof window !== 'undefined') {
    entry = routeLocalEntryToBaseServer(entry);
  }

  const models = entry.provider === 'gateway'
    ? [...new Set([entry.model, ...GATEWAY_FALLBACK_MODELS].filter(Boolean))]
    : [entry.model];
  let lastErr = null;

  const colibri = isColibriEntry(entry);
  const callOpts = colibri
    ? { ...opts, maxTokens: Math.min(Number(opts.maxTokens) || COLIBRI_MAX_TOKENS, COLIBRI_MAX_TOKENS) }
    : opts;

  modelLoop: for (const model of models) {
    const candidate = model === entry.model ? entry : { ...entry, model };
    const { url, init } = buildRequest(candidate, callOpts);
    const urlsToTry = entry.provider === 'gateway' ? gatewayCandidateUrls(url) : [url];

    for (const targetUrl of urlsToTry) {
      const isLocal = entry.provider === 'ollama' || /\/api\/local-ai|127\.0\.0\.1:11434|localhost:11434|127\.0\.0\.1:11435|localhost:11435|127\.0\.0\.1:8000|localhost:8000/i.test(targetUrl || '');
      const controller = new AbortController();
      const localBudget = colibri ? COLIBRI_TIMEOUT_MS : LOCAL_TIMEOUT_MS;
      const timer = setTimeout(() => controller.abort(), isLocal ? localBudget : TIMEOUT_MS);
      let requestInit = init;
      if (colibri) {
        try {
          requestInit = { ...init, body: JSON.stringify({ ...JSON.parse(init.body || '{}'), stream: true }) };
        } catch { /* keep the request unchanged if the body is not JSON */ }
      }
      try {
        const res = await fetch(targetUrl, { ...requestInit, signal: controller.signal });
        if (!res.ok) {
          const err = await readError(res);
          // If a Cloudflare Worker doesn't mount /v1/chat/completions, try /chat/completions, /chat, or /
          if (entry.provider === 'gateway' && (res.status === 404 || res.status === 405)) {
            lastErr = err;
            continue;
          }
          // Model rejected by the proxy allowlist: retry with the next known model.
          if (entry.provider === 'gateway' && res.status === 400 && /model/i.test(err.message)) {
            lastErr = err;
            continue modelLoop;
          }
          // Public endpoints answer 403 to a localhost/Pages Origin even though they
          // serve the same request server-side. Relay through our own /api/llm.
          if (entry.provider === 'pollinations' && (res.status === 401 || res.status === 403) && typeof window !== 'undefined') {
            return await callViaNetlifyProxy(targetUrl, init, entry.shape || 'openai');
          }
          throw err;
        }
        const text = colibri ? await readColibriStream(res) : await parseResponsePayload(res, entry.shape || 'openai');
        // Remember the route and model that actually answered.
        if (entry.provider === 'gateway') {
          entry.model = model;
          if (targetUrl !== url) entry.baseUrl = targetUrl.replace(/\/chat\/completions$/i, '');
        }
        return text;
      } catch (err) {
        if (err?.name === 'AbortError') throw new LlmError('המודל/פרוקסי לא ענה בזמן (timeout)', 408);
        if (err instanceof LlmError) {
          if (entry.provider === 'gateway' && (err.status === 404 || err.status === 405)) {
            lastErr = err;
            continue;
          }
          throw err;
        }
        // For unreachable local hosts (e.g. phone/remote client), fail fast cleanly so
        // chatDetailed routes immediately to Cloudflare/cloud fallback without hitting /api/llm SSRF rejection.
        if (isLocal) {
          throw new LlmError(err?.message || 'המודל המקומי לא זמין ממכשיר זה', 0);
        }
        // Browser CORS or network error -> try forwarding via Netlify Function /api/llm
        try {
          return await callViaNetlifyProxy(targetUrl, init, entry.shape || 'openai');
        } catch (proxyErr) {
          lastErr = proxyErr instanceof LlmError ? proxyErr : new LlmError(err?.message || 'שגיאת רשת בחיבור למודל/פרוקסי', 0);
          if (entry.provider === 'gateway' && (lastErr.status === 404 || lastErr.status === 405)) {
            continue;
          }
          throw lastErr;
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw lastErr || new LlmError('הפרוקסי לא החזיר תגובה תקינה', 0);
}

export function legacyEntry(state = store.state) {
  const llm = state?.settings?.llm;
  if (!llm) return null;
  const def = LLM_PROVIDERS[llm.provider] || {};
  const key = (llm.apiKey || '').trim();
  const baseUrl = (llm.baseUrl || def.baseUrl || '').trim();
  const model = (llm.model || def.model || '').trim();
  if (!baseUrl || !model) return null;
  if (!key && llm.provider !== 'ollama') return null;
  return {
    id: 'legacy',
    provider: llm.provider || 'openai',
    label: def.label || llm.provider || 'Direct API',
    shape: def.shape || 'openai',
    baseUrl,
    accountId: '',
    model,
    key,
    enabled: true,
    valid: true,
  };
}

export function webllmEntry() {
  if (!webllm.isReady()) return null;
  const st = webllm.state();
  return {
    id: 'webllm',
    provider: 'webllm',
    label: 'WebLLM (מקומי בדפדפן)',
    shape: 'openai',
    baseUrl: 'webllm://local',
    model: st.currentModel || 'local',
    key: '',
    enabled: true,
    valid: true,
  };
}

// Free, keyless AI from the open web plus Alta's own same-origin proxy. These are part
// of the pool, not a last resort, so every AI feature can answer with no keys at all.
export function freeZeroKeyEntries() {
  const list = POLLINATIONS_MODELS.map((model) => ({
    id: `free_pollinations_${model}`,
    provider: 'pollinations',
    label: `Pollinations · ${model} (חינם ללא מפתח)`,
    shape: 'openai',
    baseUrl: 'https://text.pollinations.ai/openai',
    accountId: '',
    model,
    key: '',
    enabled: true,
    valid: true,
  }));
  if (typeof window !== 'undefined') {
    list.unshift({
      id: 'server_proxy_alta',
      provider: 'server-proxy',
      label: 'Alta Proxy (/api/llm · ללא CORS)',
      shape: 'openai',
      baseUrl: '/api/llm',
      accountId: '',
      model: 'auto',
      key: '',
      enabled: true,
      valid: true,
    });
  } else {
    list.unshift({
      id: 'local_server_pool_alta',
      provider: 'server-proxy',
      label: '⚡ בריכת שרת הבסיס (מקומי · ללא Worker)',
      shape: 'openai',
      baseUrl: '/api/llm',
      accountId: '',
      model: 'auto',
      key: '',
      enabled: true,
      valid: true,
    });
  }
  return list;
}

export function candidates(state = store.state) {
  const list = [...availableEntries(state)];
  const seen = new Set(list.map((e) => `${e.provider}|${e.model}|${e.baseUrl}`));
  const free = freeZeroKeyEntries();
  for (const entry of free) {
    const key = `${entry.provider}|${entry.model}|${entry.baseUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(entry);
  }
  const leg = legacyEntry(state);
  if (leg) list.push(leg);
  const w = webllmEntry();
  if (w) list.push(w);
  return list;
}

// Runs the full provider loop on the Base Server itself (no Cloudflare Worker call).
async function callLocalServerEnvChat({ system, messages, maxTokens = 1200, temperature = 0.4, preferLocal, preferWeb } = {}) {
  const { handler } = await import('../netlify/functions/llm.mjs');
  const out = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({
      action: 'env_chat',
      system,
      messages: historyOf(messages),
      maxTokens,
      temperature,
      ...(typeof preferLocal === 'boolean' ? { preferLocal } : {}),
      ...(typeof preferWeb === 'boolean' ? { preferWeb } : {}),
    }),
  });
  let data = {};
  try { data = JSON.parse(out?.body || '{}'); } catch { data = {}; }
  const code = Number(out?.statusCode) || 0;
  if (code >= 400 || !data?.ok || !data?.text) {
    throw new LlmError(data?.error || `Local AI pool HTTP ${code || 502}`, data?.status || code || 502);
  }
  return {
    text: data.text,
    provider: data.provider || 'local-pool',
    model: data.model || 'auto',
    label: data.label || '⚡ בריכת שרת הבסיס (מקומי)',
  };
}

async function callServerEnvChat({ system, messages, maxTokens = 1200, temperature = 0.4, preferLocal, preferWeb } = {}) {
  if (typeof window === 'undefined') throw new LlmError('env_chat browser only', 0);
  const res = await fetch('/api/llm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      action: 'env_chat',
      system,
      messages: historyOf(messages),
      maxTokens,
      temperature,
      ...(typeof preferLocal === 'boolean' ? { preferLocal } : {}),
      ...(typeof preferWeb === 'boolean' ? { preferWeb } : {}),
    }),
  });
  if (!res.ok) throw await readError(res);
  const data = await res.json();
  if (!data?.ok || !data?.text) throw new LlmError(data?.error || 'env_chat failed', res.status);
  return {
    text: data.text,
    entryId: data.provider === 'cloudflare_workers_ai' ? 'cloudflare-ai' : 'server-env',
    provider: data.provider || 'cloud',
    model: data.model || 'default',
    accountId: null,
    label: data.label || (data.provider === 'cloudflare_workers_ai' ? 'Cloudflare Workers AI' : 'Cloud Server AI (Env)'),
    attempts: [],
  };
}

async function callLocalBaseServerAi({ system, messages, maxTokens = 1200, temperature = 0.4 }) {
  if (typeof window === 'undefined') throw new LlmError('local-ai browser only', 0);
  const origins = [];
  if (/^https?:/.test(window.location.origin)) origins.push(window.location.origin);
  const cfgBase = (store.state?.settings?.db?.baseServerUrl || '').trim().replace(/\/+$/, '');
  if (cfgBase && !origins.includes(cfgBase)) origins.push(cfgBase);
  for (const fallbackOrigin of ['http://127.0.0.1:8181', 'http://localhost:8181']) {
    if (!origins.includes(fallbackOrigin)) origins.push(fallbackOrigin);
  }

  let lastErr = null;
  for (const origin of origins) {
    try {
      const stCtrl = new AbortController();
      const stTimer = setTimeout(() => stCtrl.abort(), 3000);
      const stRes = await fetch(`${origin}/api/local-ai/status`, { signal: stCtrl.signal, headers: { Accept: 'application/json' } });
      clearTimeout(stTimer);
      if (!stRes.ok) continue;
      const st = await stRes.json();
      if (!st?.ok || !Array.isArray(st.models) || !st.models.length) continue;

      const preferred = st.models.find((m) => /^qwen3/i.test(m.model))
        || st.models.find((m) => /^qwen2\.5:3b/i.test(m.model))
        || st.models.find((m) => /^llama3\.2:3b/i.test(m.model))
        || st.models.find((m) => /^llama3/i.test(m.model))
        || st.models.find((m) => /^qwen2\.5:7b/i.test(m.model))
        || st.models[0];

      const chatCtrl = new AbortController();
      const chatTimer = setTimeout(() => chatCtrl.abort(), LOCAL_TIMEOUT_MS);
      const res = await fetch(`${origin}/api/local-ai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: chatCtrl.signal,
        body: JSON.stringify({
          model: preferred.model,
          temperature,
          max_tokens: Math.min(Number(maxTokens) || 1200, 1600),
          messages: [
            ...(system ? [{ role: 'system', content: system }] : []),
            ...historyOf(messages),
          ],
        }),
      });
      clearTimeout(chatTimer);
      if (!res.ok) throw await readError(res);
      const text = await parseResponsePayload(res, 'openai');
      if (!text) throw new LlmError('Local AI returned empty text', 502);
      return {
        text,
        entryId: `local-ai:${preferred.model}`,
        provider: 'ollama',
        model: preferred.model,
        accountId: null,
        label: `⚡ Intel Arc Ollama (${preferred.model})`,
        attempts: [],
      };
    } catch (err) {
      lastErr = err instanceof LlmError ? err : new LlmError(err?.message || 'Local AI unavailable', 0);
    }
  }

  // Fallback directly to Intel Arc Ollama daemon if Base Server is restarting
  for (const directHost of ['http://127.0.0.1:11434', 'http://localhost:11434']) {
    try {
      const chatCtrl = new AbortController();
      const chatTimer = setTimeout(() => chatCtrl.abort(), LOCAL_TIMEOUT_MS);
      const res = await fetch(`${directHost}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: chatCtrl.signal,
        body: JSON.stringify({
          model: 'qwen3:4b-instruct-2507-q4_K_M',
          temperature,
          max_tokens: Math.min(Number(maxTokens) || 1200, 1600),
          messages: [
            ...(system ? [{ role: 'system', content: system }] : []),
            ...historyOf(messages),
          ],
        }),
      });
      clearTimeout(chatTimer);
      if (!res.ok) throw await readError(res);
      const text = await parseResponsePayload(res, 'openai');
      if (!text) throw new LlmError('Direct Ollama returned empty text', 502);
      return {
        text,
        entryId: 'direct-ollama:qwen3:4b-instruct-2507-q4_K_M',
        provider: 'ollama',
        model: 'qwen3:4b-instruct-2507-q4_K_M',
        accountId: null,
        label: '⚡ Intel Arc Ollama (qwen3:4b-instruct-2507-q4_K_M)',
        attempts: [],
      };
    } catch (err) {
      lastErr = err instanceof LlmError ? err : new LlmError(err?.message || 'Direct Ollama unavailable', 0);
    }
  }
  throw lastErr || new LlmError('Local AI not reachable', 0);
}

function rankLocalArcEntry(e) {
  const model = String(e?.model || '').toLowerCase();
  const baseUrl = String(e?.baseUrl || '').toLowerCase();
  let score = 50;
  if (/^qwen3/i.test(model)) score = 100;
  else if (/^qwen2\.5:3b/i.test(model)) score = 95;
  else if (/^llama3\.2:3b/i.test(model)) score = 92;
  else if (/(:[1-4]b|3b|mini|small)/i.test(model)) score = 85;
  else if (/^qwen2\.5:7b/i.test(model)) score = 75;
  else if (/deepseek-r1/i.test(model)) score = 70;
  // Prefer direct 127.0.0.1:11434 / localhost:11434 or Base Server proxy ahead of generic hosts
  if (/127\.0\.0\.1:11434/i.test(baseUrl)) score += 4;
  else if (/\/api\/local-ai/i.test(baseUrl)) score += 3;
  else if (/localhost:11434/i.test(baseUrl)) score += 2;
  return score;
}

// A local model entry points at the machine that runs Ollama. On another device (phone,
// published site) "localhost" is the visitor's own computer, so the same model must be
// reached through the Base Server that owns the GPU and holds it in the AI pool.
const LOOPBACK_BASE_RE = /^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i;

function localModelProxyOrigin() {
  if (typeof window === 'undefined') return '';
  const cfg = String(store.state?.settings?.db?.baseServerUrl || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(cfg)) return cfg;
  const origin = String(window.location?.origin || '');
  // The published site is https and is not the Base Server: do not guess an address.
  return /^http:\/\//i.test(origin) ? origin.replace(/\/+$/, '') : '';
}

// A dead or slow local host must not hold the director: a short probe decides in a few
// seconds whether the local model can answer, and the pool falls through to the web model.
const LOCAL_PROBE_TTL_MS = 20_000;
const LOCAL_PROBE_TIMEOUT_MS = 4_000;
const localProbeCache = new Map();

function localProbeUrl(baseUrl) {
  const url = String(baseUrl || '');
  const viaProxy = url.match(/^(.*)\/api\/local-ai\/v1\/?$/i);
  if (viaProxy) return `${viaProxy[1]}/api/local-ai/status`;
  const direct = url.match(/^(.*?)\/v1\/?$/i);
  if (direct) return `${direct[1]}/api/tags`;
  return '';
}

export async function probeLocalEntry(entry, { timeoutMs = LOCAL_PROBE_TIMEOUT_MS } = {}) {
  const probe = localProbeUrl(entry?.baseUrl);
  if (!probe) return true;
  const now = Date.now();
  const hit = localProbeCache.get(probe);
  if (hit && now - hit.at < LOCAL_PROBE_TTL_MS) return hit.ok;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let ok = false;
  try {
    const res = await fetch(probe, { signal: controller.signal, headers: { Accept: 'application/json' } });
    ok = res.ok;
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }
  localProbeCache.set(probe, { at: now, ok });
  return ok;
}

// In a remote HTTPS page the browser blocks calls to the PC's localhost, so the local
// engine can only be used by the Base Server itself. Skip local entries there instead
// of marking them as failed.
function localEngineReachable() {
  if (typeof window === 'undefined') return true;
  if (localModelProxyOrigin()) return true;
  return !/^https:$/i.test(window.location?.protocol || '');
}

function routeLocalEntryToBaseServer(entry) {
  if (!entry || !LOOPBACK_BASE_RE.test(String(entry.baseUrl || ''))) return entry;
  const origin = localModelProxyOrigin();
  if (!origin) return entry;
  return { ...entry, baseUrl: `${origin}/api/local-ai/v1`, viaBaseServerProxy: true };
}

function estimatePromptTokens(system, messages) {
  const s = `${system || ''} ${JSON.stringify(messages || [])}`;
  let nonAscii = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) nonAscii += 1;
  const ascii = s.length - nonAscii;
  return Math.ceil(ascii * 0.28 + nonAscii * 0.72);
}

let hybridTurnSeq = 0;

export async function chatDetailed({
  system,
  messages,
  maxTokens = 1200,
  preferColibri = false,
  preferWeb = true,
  preferLocal = false,
  image = null,
}) {
  const state = store.state;
  const temperature = Number(state.settings?.llm?.temperature ?? 0.4);
  const list = candidates(state);
  const promptChars = String(system || '').length + JSON.stringify(messages || []).length;
  const estPromptTok = estimatePromptTokens(system, messages);

  // Partition pool cleanly into 5 smart tiers:
  // 1. fastCloudKeys: personal API keys, Cloudflare Free AI Bridge & configured proxies
  // 2. localArcFast: unlimited local Intel Arc GPU Ollama models (1 primary model pinned to prevent VRAM thrash)
  // 3. cloudBuiltin: same-origin Cloudflare Workers AI / server env proxy (/api/llm)
  // 4. freePublic: Pollinations (skipped if prompt > 4500 chars to avoid HTTP 413) / WebLLM
  // 5. colibriEntry: local slow 35B MoE brain (last-resort guarantee)
  const localArcAll = list
    .filter((e) => !isColibriEntry(e) && isFastOllamaEntry(e))
    .sort((a, b) => rankLocalArcEntry(b) - rankLocalArcEntry(a))
    .map(routeLocalEntryToBaseServer);
  const localArcFast = localArcAll.slice(0, 1);
  const colibriEntry = list.find((e) => isColibriEntry(e));
  const cloudBuiltin = list.filter((e) => !isColibriEntry(e) && !isFastOllamaEntry(e)
    && (e.provider === 'server-proxy' || e.provider === 'cloudflare_workers_ai' || e.provider === 'cloudflare-bridge'));
  const freePublic = list.filter((e) => !isColibriEntry(e) && !isFastOllamaEntry(e)
    && (e.provider === 'pollinations' || e.provider === 'webllm')
    && !(e.provider === 'pollinations' && promptChars > 4500));
  const fastCloudKeys = list.filter((e) => !isColibriEntry(e)
    && !isFastOllamaEntry(e)
    && !cloudBuiltin.includes(e)
    && !freePublic.includes(e)
    && !!String(e.key || '').trim());
  const freeGateways = list.filter((e) => !isColibriEntry(e)
    && !isFastOllamaEntry(e)
    && !cloudBuiltin.includes(e)
    && !freePublic.includes(e)
    && !fastCloudKeys.includes(e)
    && e.provider === 'gateway');

  const allFreeCloud = [...fastCloudKeys, ...cloudBuiltin, ...freeGateways];
  const isBaseServerEnv = typeof process !== 'undefined' && process.env?.ALTA_BASE_SERVER === '1';

  // Hybrid Interleaving: consistently exercise BOTH free cloud token quotas AND local Intel Arc Ollama!
  // Intel Arc A370M (Vulkan -b 512) completes <=450-token single-batch prompts in 0.15s-3.5s, whereas
  // multi-batch >512-token prompts (especially Hebrew) stall the single GPU slot for 45-70s.
  // Route compact prompts (<=450 est. tokens) in ~2 Free Cloud <-> 1 Local Ollama hybrid rotation,
  // and keep heavy prompts on fast high-context Free Cloud models first!
  hybridTurnSeq += 1;
  const explicitLocalReq = preferLocal || preferWeb === false;
  const takeLocalFirst = (explicitLocalReq && estPromptTok <= 900)
    || (isBaseServerEnv && estPromptTok <= 450 && (hybridTurnSeq % 3 === 0 || !allFreeCloud.length));

  let queue = [];
  if (image != null) {
    queue = [
      ...allFreeCloud,
      ...localArcFast,
      ...freePublic,
      ...(colibriEntry ? [colibriEntry] : []),
    ];
  } else if (preferColibri && colibriEntry) {
    queue = [
      colibriEntry,
      ...localArcFast,
      ...allFreeCloud,
      ...freePublic,
    ];
  } else if (takeLocalFirst) {
    queue = [
      ...localArcFast,
      ...allFreeCloud,
      ...freePublic,
      ...(colibriEntry ? [colibriEntry] : []),
    ];
  } else {
    queue = [
      ...allFreeCloud,
      ...localArcFast,
      ...freePublic,
      ...(colibriEntry ? [colibriEntry] : []),
    ];
  }

  // Deduplicate queue
  const seenQueue = new Set();
  const dedupedQueue = [];
  for (const entry of queue) {
    const k = `${entry.provider}|${entry.model}|${entry.baseUrl}`;
    if (!seenQueue.has(k)) {
      seenQueue.add(k);
      dedupedQueue.push(entry);
    }
  }

  const attempts = [];
  for (const entry of dedupedQueue) {
    const callStarted = Date.now();
    try {
      if ((isFastOllamaEntry(entry) || isColibriEntry(entry)) && !localEngineReachable()) {
        attempts.push({
          provider: entry.label || entry.provider,
          model: entry.model,
          error: 'local engine runs on the Base Server PC and is not reachable from this remote page',
          status: 0,
        });
        continue;
      }
      // Local models are free but not always up. Skip a host that does not answer its
      // health probe so the answer comes from the next model in seconds, not after 90s.
      if (isFastOllamaEntry(entry) && !(await probeLocalEntry(entry))) {
        attempts.push({
          provider: entry.label || entry.provider,
          model: entry.model,
          error: 'local model host did not answer the probe',
          status: 0,
        });
        continue;
      }
      let text = null;
      try {
        text = await callEntry(entry, { system, messages, maxTokens, temperature, image, preferLocal, preferWeb });
      } catch (callErr) {
        // If model failed on vision/image, retry that model with text only
        if (image && (/vision|image|unsupported|not supported|400/i.test(callErr?.message || ''))) {
          text = await callEntry(entry, { system, messages, maxTokens, temperature, image: null, preferLocal, preferWeb });
        } else {
          throw callErr;
        }
      }
      if (entry.id !== 'legacy' && entry.id !== 'webllm') markUsed(state, entry);
      const srvMeta = (entry.provider === 'server-proxy' || entry.provider === 'cloudflare-bridge') ? entry._lastServerMeta : null;
      const resolvedProvider = srvMeta?.provider || entry.provider;
      const resolvedModel = srvMeta?.model || entry.model;
      const resolvedLabel = srvMeta?.label || entry.label || entry.provider;
      const resolvedIsLocal = resolvedProvider === 'ollama' || isFastOllamaEntry(entry) || isColibriEntry(entry);
      recordAiPoolTelemetry(state, {
        provider: resolvedProvider,
        model: resolvedModel,
        label: resolvedLabel,
        isLocal: resolvedIsLocal,
        ok: true,
        promptChars,
        replyChars: String(text || '').length,
        latencyMs: Date.now() - callStarted,
      });
      store.save();
      return {
        text,
        entryId: entry.id,
        provider: resolvedProvider,
        model: resolvedModel,
        accountId: entry.accountId || null,
        label: resolvedLabel,
        isLocal: resolvedIsLocal,
        attempts,
      };
    } catch (err) {
      if (entry.id !== 'legacy' && entry.id !== 'webllm') {
        markFailure(state, entry, { status: err.status || 0, message: err.message });
      }
      recordAiPoolTelemetry(state, {
        provider: entry.provider,
        model: entry.model,
        label: entry.label || entry.provider,
        isLocal: entry.provider === 'ollama' || isFastOllamaEntry(entry) || isColibriEntry(entry),
        ok: false,
        error: err.message,
      });
      attempts.push({ provider: entry.label || entry.provider, model: entry.model, error: err.message, status: err.status || 0 });
    }
  }

  // Fallback 1: server-side Cloudflare / Netlify Env AI (/api/llm env_chat)
  if (typeof window !== 'undefined') {
    const fbStarted = Date.now();
    try {
      const envRes = await callServerEnvChat({ system, messages, maxTokens, temperature, preferLocal, preferWeb });
      recordAiPoolTelemetry(state, {
        provider: envRes.provider,
        model: envRes.model,
        label: envRes.label,
        isLocal: envRes.provider === 'ollama',
        ok: true,
        promptChars,
        replyChars: String(envRes.text || '').length,
        latencyMs: Date.now() - fbStarted,
      });
      store.save();
      return { ...envRes, attempts };
    } catch (err) {
      attempts.push({ provider: 'Server Env / Cloudflare AI', model: 'env_chat', error: err.message, status: err.status || 0 });
    }
  }

  // Fallback 2: Direct Local Base Server AI (Ollama / Intel Arc GPU)
  if (typeof window !== 'undefined' && localEngineReachable()) {
    const fbStarted = Date.now();
    try {
      const localRes = await callLocalBaseServerAi({ system, messages, maxTokens, temperature });
      recordAiPoolTelemetry(state, {
        provider: localRes.provider,
        model: localRes.model,
        label: localRes.label,
        isLocal: true,
        ok: true,
        promptChars,
        replyChars: String(localRes.text || '').length,
        latencyMs: Date.now() - fbStarted,
      });
      store.save();
      return { ...localRes, attempts };
    } catch (err) {
      attempts.push({ provider: 'Local Ollama (Base Server)', model: 'auto', error: err.message, status: err.status || 0 });
    }
  }

  store.save();
  if (!attempts.length) {
    throw new LlmError('אין מודל או פרוקסי זמין בבריכה. הוסף מפתח בהגדרות או הגדר משתני AI ב-Cloudflare.', 0);
  }
  throw new LlmError('כל המודלים והפרוקסים בבריכה נכשלו · ' + attempts.map((a) => `${a.provider}: ${a.error}`).join(' | '));
}

export async function chat(opts) {
  const res = await chatDetailed(opts);
  return res.text;
}

// True whenever some model can answer — including the keyless web/proxy entries, so
// features do not fall back to "no model configured" on a fresh install.
export function hasModelKey() {
  return candidates(store.state).length > 0;
}

// A key we pay for (or a Worker proxy with one): when one exists the cloud answers first
// and Colibri stays the fallback. With none, Colibri is the team's brain.
export function hasCloudKey(state = store.state) {
  return candidates(state).some((e) => !!e.key
    && e.provider !== 'pollinations'
    && e.provider !== 'server-proxy'
    && e.provider !== 'webllm');
}

// True when fast Intel Arc Ollama entries are active in the pool.
export function ollamaPoolSummary(state = store.state) {
  const entries = availableEntries(state).filter(isFastOllamaEntry);
  const models = [...new Set(entries.map((e) => e.model).filter(Boolean))];
  const primary = models.find((m) => /^qwen3/i.test(m))
    || models.find((m) => /^qwen2\.5:3b/i.test(m))
    || models.find((m) => /^llama3\.2:3b/i.test(m))
    || models[0]
    || null;
  return { count: models.length, models, primary };
}

export function ollamaConfigured(state = store.state) {
  return ollamaPoolSummary(state).count > 0;
}

// True when a Colibri entry is in the pool (from COLIBRI_BASE_URL or a saved entry),
// i.e. the team can think on the local brain at all.
export function colibriConfigured(state = store.state) {
  return candidates(state).some(isColibriEntry);
}

export function poolIsEmpty() {
  return candidates(store.state).length === 0;
}

export async function testEntry(entry) {
  const state = store.state;
  const started = Date.now();
  if (entry?.provider === 'ollama' && typeof window !== 'undefined' && !localEngineReachable()) {
    return { ok: false, error: 'מנוע Ollama המקומי רץ על מחשב שרת הבסיס. פתח את הממשק המקומי (localhost:8181) או הגדר כתובת שרת בסיס.' };
  }
  try {
    const reply = await callEntry(entry, {
      system: 'You are a health check. Reply with exactly: OK',
      messages: [{ role: 'user', content: 'ping' }],
      maxTokens: 20,
      temperature: 0,
    });
    const ms = Date.now() - started;
    entry.lastCheckedAt = Date.now();
    entry.lastLatencyMs = ms;
    entry.lastOk = true;
    if (entry.id !== 'legacy' && entry.id !== 'webllm') markUsed(state, entry);
    store.save();
    return { ok: true, ms, reply: (reply || '(ריק)').slice(0, 60) };
  } catch (err) {
    entry.lastCheckedAt = Date.now();
    entry.lastOk = false;
    if (entry.id !== 'legacy' && entry.id !== 'webllm') markFailure(state, entry, { status: err.status || 0, message: err.message });
    store.save();
    return { ok: false, error: err.message };
  }
}

export function testPoolEntry(id) {
  const entry = poolEntries(store.state).find((e) => e.id === id);
  if (!entry) return Promise.resolve({ ok: false, error: 'המפתח לא נמצא בבריכה' });
  return testEntry(entry);
}

export async function testConnection() {
  const res = await chatDetailed({
    system: 'You are a health check. Reply with exactly: OK',
    messages: [{ role: 'user', content: 'ping' }],
    maxTokens: 20,
  });
  return `${(res.text || '(תשובה ריקה)').slice(0, 60)} · ${res.label || res.provider}/${res.model}`;
}
