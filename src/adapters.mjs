// Wire adapters: OpenAI-compatible chat/completions (all cloud free tiers + Ollama /v1)
// and the Alta cloud pool shape ({system, messages, maxTokens} -> {ok, text, provider, model}).
import { redact } from './redact.mjs';

export class ProviderError extends Error {
  constructor(message, { status = 0, retryAfterMs = null, code = null } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.code = code;
  }
}

/** "30" -> 30000, "1m30.5s" -> 90500, "350ms" -> 350, HTTP date -> delta. */
export function parseDurationMs(v, nowMs = Date.now()) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000);
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = parseFloat(m[1]);
    total += m[2] === 'ms' ? n : m[2] === 's' ? n * 1000 : m[2] === 'm' ? n * 60_000 : n * 3_600_000;
  }
  if (matched) return Math.round(total);
  const d = Date.parse(s);
  return Number.isNaN(d) ? null : Math.max(0, d - nowMs);
}

export function parseRateHeaders(headers) {
  const h = (n) => headers?.get?.(n) ?? null;
  const remaining = h('x-ratelimit-remaining-requests') ?? h('x-ratelimit-remaining');
  return {
    retryAfterMs: parseDurationMs(h('retry-after')),
    remaining: remaining != null && remaining !== '' && !Number.isNaN(Number(remaining)) ? Number(remaining) : null,
    resetMs: parseDurationMs(h('x-ratelimit-reset-requests') ?? h('x-ratelimit-reset')),
  };
}

export function stripThinking(s) {
  let out = String(s || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '');
  const close = out.indexOf('</think>');
  if (close >= 0) out = out.slice(close + 8);
  return out.trim();
}

function headersFor(def, secret) {
  const h = { 'content-type': 'application/json' };
  if (secret) h.authorization = `Bearer ${secret}`;
  if (def.id === 'openrouter') {
    h['HTTP-Referer'] = 'http://localhost/ai-pool';
    h['X-Title'] = 'AI Pool';
  }
  return h;
}

export async function callChat({
  def, baseUrl, model, secret, messages, maxTokens = 1024, temperature = 0.2, tools,
  timeoutMs = 60_000, fetchImpl = fetch, signal, env = process.env,
}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onAbort, { once: true });

  let url;
  let body;
  if (def.shape === 'alta') {
    url = baseUrl;
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    body = {
      ...(system ? { system } : {}),
      messages: messages.filter((m) => m.role !== 'system'),
      maxTokens, max_tokens: maxTokens, temperature,
    };
  } else {
    url = `${baseUrl}/chat/completions`;
    body = { model, messages, max_tokens: maxTokens, temperature, stream: false };
    if (tools?.length) body.tools = tools;
    if (/nemotron/i.test(model)) body.chat_template_kwargs = { enable_thinking: false };
  }

  let res;
  let text;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: headersFor(def, secret), body: JSON.stringify(body), signal: ctrl.signal });
    text = await res.text();
  } catch (e) {
    const timedOut = ctrl.signal.aborted && !signal?.aborted;
    throw new ProviderError(timedOut ? `timeout after ${timeoutMs}ms` : `network error: ${redact(e.message, env)}`,
      { status: 0, code: timedOut ? 'timeout' : 'network' });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }

  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  const rate = parseRateHeaders(res.headers);
  if (!res.ok) {
    const raw = json?.error?.message ?? json?.error ?? json?.message ?? text;
    const msg = typeof raw === 'string' ? raw : JSON.stringify(raw);
    throw new ProviderError(`HTTP ${res.status}: ${redact(msg, env).slice(0, 300)}`, {
      status: res.status,
      retryAfterMs: rate.retryAfterMs ?? (res.status === 429 ? rate.resetMs : null),
    });
  }
  if (!json) throw new ProviderError('invalid JSON from provider', { status: 502, code: 'bad_json' });

  let content;
  let toolCalls = null;
  let usage = json.usage || null;
  let upstream = null;
  if (def.shape === 'alta') {
    if (json.ok === false) throw new ProviderError(`alta pool: ${redact(String(json.error || 'failed'), env).slice(0, 300)}`, { status: Number(json.status) || 502 });
    content = json.text ?? json.choices?.[0]?.message?.content ?? '';
    upstream = json.provider ? `${json.provider}/${json.model || '?'}` : null;
  } else {
    const msg = json.choices?.[0]?.message || {};
    content = msg.content ?? '';
    toolCalls = msg.tool_calls?.length ? msg.tool_calls : null;
  }
  content = stripThinking(content);
  if (!content && !toolCalls) throw new ProviderError('empty completion', { status: 502, code: 'empty' });
  return { content, toolCalls, usage, upstream, rate };
}

export function parseModelList(json) {
  const list = Array.isArray(json) ? json : json?.data || json?.models || [];
  return list.map((m) => String(typeof m === 'string' ? m : m.id || m.name || m.model || ''))
    .filter(Boolean)
    .map((id) => id.replace(/^models\//, '').replace(/:latest$/, ''));
}

/** Cheap health probe: GET /models (does not spend chat quota). */
export async function probe({ def, baseUrl, secret, env = process.env, fetchImpl = fetch, timeoutMs = 10_000 }) {
  const url = def.modelsUrl ? def.modelsUrl(env, baseUrl) : `${baseUrl}/models`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers: headersFor(def, secret), signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    const models = res.ok && def.shape !== 'alta' ? parseModelList(json) : null;
    return { ok: res.ok, status: res.status, models, retryAfterMs: parseRateHeaders(res.headers).retryAfterMs,
      error: res.ok ? null : redact(text, env).slice(0, 200) };
  } catch (e) {
    return { ok: false, status: 0, models: null, error: ctrl.signal.aborted ? 'timeout' : redact(e.message, env) };
  } finally {
    clearTimeout(timer);
  }
}
