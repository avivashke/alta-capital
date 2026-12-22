// Key pool: many free keys, one polite client.
//
// Modeled on the rotating-pool idea used by open source gateways such as
// DeepakSilaych/free-api-gateway and HalfEmptyDrum/Key-Carousel, but kept as a
// pure function set so the same code runs in the browser and in the 24/7 runner:
//   * least-recently-used pick, so one key is not hammered into a 429
//   * per-minute and per-day budgets derived from each provider's free tier
//   * cooldown with exponential backoff on 429/5xx, permanent disable on 401/403
//   * fallback: the caller walks the list until a model answers

import { POLLINATIONS_MODELS, PROVIDERS, PROVIDER_ORDER, providerBaseUrl } from './providers.js';

const MINUTE = 60_000;
const MAX_COOLDOWN = 60 * MINUTE;

export const dayKey = (ts = Date.now()) => new Date(ts).toISOString().slice(0, 10);

export function poolEntries(state) {
  const entries = state?.settings?.pool?.entries;
  return Array.isArray(entries) ? entries : [];
}

export function ensurePool(state) {
  if (!state.settings.pool || !Array.isArray(state.settings.pool.entries)) {
    state.settings.pool = { entries: [], updatedAt: null };
  }
  return state.settings.pool;
}

function makeId() {
  return 'k_' + Math.random().toString(36).slice(2, 9);
}

export function addPoolEntry(state, input = {}, now = Date.now()) {
  const pool = ensurePool(state);
  const provider = PROVIDERS[input.provider] ? input.provider : 'custom';
  const def = PROVIDERS[provider];
  const key = String(input.key || '').trim();
  const rawModel = String(input.model || def.models?.[0] || '').trim();
  const model = provider === 'gateway' ? (RETIRED_MODEL_MAP.gateway[rawModel] || rawModel) : rawModel;
  const accountId = String(input.accountId || '').trim();
  const entry = {
    id: makeId(),
    provider,
    // Several Cloudflare accounts can coexist; the label tells them apart.
    label: input.label || (provider === 'cloudflare' && accountId
      ? `Cloudflare · ${accountId.slice(0, 8)}`
      : def.label),
    shape: def.shape || 'openai',
    baseUrl: String(input.baseUrl || providerBaseUrl(provider, input.accountId) || '').trim(),
    accountId,
    model,
    key,
    enabled: input.enabled !== false,
    valid: true,
    weight: Math.max(1, Number(input.weight) || 1),
    addedAt: now,
    lastUsedAt: null,
    uses: 0,
    day: dayKey(now),
    dayCount: 0,
    minuteStart: 0,
    minuteCount: 0,
    cooldownUntil: 0,
    failStreak: 0,
    lastError: '',
  };
  const duplicate = pool.entries.find((e) => e.provider === provider && e.model === model
    && (e.accountId || '') === accountId
    && (e.baseUrl || '').replace(/\/+$/, '') === entry.baseUrl.replace(/\/+$/, '')
    && (e.key || '') === key);
  if (duplicate) return { entry: duplicate, duplicate: true };
  pool.entries.push(entry);
  pool.updatedAt = now;
  return { entry, duplicate: false };
}

function refreshCounter(entry, now) {
  const today = dayKey(now);
  if (entry.day !== today) {
    entry.day = today;
    entry.dayCount = 0;
    entry.failStreak = 0;
    if (entry.cooldownUntil && entry.cooldownUntil - now > MAX_COOLDOWN) entry.cooldownUntil = 0;
  }
  if (!entry.minuteStart || now - entry.minuteStart >= MINUTE) {
    entry.minuteStart = now;
    entry.minuteCount = 0;
  }
  // Keyless free providers never need a multi-hour lockout: a 402 "limit reached,
  // retry in 45s" reply is a short pause, not a dead credential.
  if (entry.cooldownUntil && entry.cooldownUntil - now > MAX_COOLDOWN && keylessProvider(entry)) {
    entry.cooldownUntil = now + MINUTE;
  }
}

export function limitsFor(entry) {
  const def = PROVIDERS[entry.provider] || {};
  return { rpm: def.limits?.rpm || 0, rpd: def.limits?.rpd || 0 };
}

export function entryStatus(entry, now = Date.now()) {
  refreshCounter(entry, now);
  if (!entry.enabled) return 'disabled';
  if (!entry.valid) return 'invalid';
  if (entry.cooldownUntil > now) return 'cooling';
  const lim = limitsFor(entry);
  if (lim.rpd && entry.dayCount >= lim.rpd) return 'exhausted';
  if (lim.rpm && entry.minuteCount >= lim.rpm) return 'throttled';
  return 'ready';
}

export const PROVIDER_PRIORITY = {
  gemini: 96,
  groq: 96,
  ollama: 95,                 // Local Intel Arc GPU (OLLAMA_VULKAN=1) — unlimited, zero-cost, ultra-fast
  cerebras: 95,               // Wafer-scale ultra-fast free tier (~1M tokens/day)
  cloudflare_workers_ai: 94,  // Native Cloudflare Edge GPU Llama 3.3 70B — built-in, zero API key
  'cloudflare-bridge': 30,    // Opt-in fallback only — local base pool answers first
  sambanova: 92,              // Fast RDU free tier (Llama 70B / DeepSeek V3 / Qwen3)
  openrouter: 92,
  github: 91,                 // Free GitHub Models (GPT-4.1-mini / Llama 70B / DeepSeek)
  nvidia: 90,
  zai: 86,
  anthropic: 85,
  chutes: 82,                 // Decentralized GPU free tier
  xai: 80,
  cloudflare: 78,
  fireworks: 76,
  mistral: 74,
  huggingface: 72,            // Free Hugging Face Inference Router
  deepseek: 65,
  together: 55,
  openai: 50,
  pollinations: 45,
  'server-proxy': 45,
  webllm: 5,
};

export function modelStrength(entry) {
  const model = String(entry?.model || '').toLowerCase();
  const provider = String(entry?.provider || '').toLowerCase();
  // Score by parameter count extracted from model name (e.g., 70b, 8b, 4b, 3b)
  const paramMatch = model.match(/(\d+(?:\.\d+)?)\s*b\b/);
  let params = paramMatch ? parseFloat(paramMatch[1]) : 0;
  // Known model overrides for non-standard names
  if (/qwen3.*4b/i.test(model)) params = Math.max(params, 4);
  if (/phi4.*mini/i.test(model)) params = Math.max(params, 3.8);
  if (/qwen2\.5.*7b/i.test(model)) params = Math.max(params, 7);
  if (/qwen2\.5.*3b/i.test(model)) params = Math.max(params, 3);
  if (/llama3\.2.*3b/i.test(model)) params = Math.max(params, 3);
  if (/gpt-oss-120b/i.test(model)) params = Math.max(params, 120);
  if (/deepseek.*v3/i.test(model)) params = Math.max(params, 685);
  if (/llama.*3\.3.*70b/i.test(model)) params = Math.max(params, 70);
  if (/llama.*3\.1.*70b/i.test(model)) params = Math.max(params, 70);
  if (/llama.*3\.1.*8b/i.test(model)) params = Math.max(params, 8);
  if (/gemini.*flash/i.test(model)) params = Math.max(params, 20);
  if (/gemini.*pro/i.test(model)) params = Math.max(params, 100);
  if (/mistral.*large/i.test(model)) params = Math.max(params, 123);
  if (/mistral.*small/i.test(model)) params = Math.max(params, 22);
  if (/colibri/i.test(model)) params = Math.max(params, 4);
  if (/pollinations/i.test(provider)) params = Math.max(params, 7);
  // Provider bonus: local models get a small bonus for zero-cost 24/7 availability
  const isLocal = provider === 'ollama' || /ollama/i.test(provider);
  const localBonus = isLocal ? 2 : 0;
  // Speed bonus: smaller models are faster (inverse of params, capped)
  const speedBonus = params > 0 && params <= 8 ? 3 : (params <= 20 ? 1 : 0);
  return params + localBonus + speedBonus;
}

export function availableEntries(state, now = Date.now()) {
  return poolEntries(state)
    .filter((e) => entryStatus(e, now) === 'ready')
    .sort((a, b) => {
      // Quota-balanced LRU within top tier so ALL free providers rotate evenly instead of
      // burning one key to 429 while others stay at 0% daily utilization.
      const pa = PROVIDER_PRIORITY[a.provider] || 50;
      const pb = PROVIDER_PRIORITY[b.provider] || 50;
      const tierA = pa >= 82 ? 3 : pa >= 60 ? 2 : 1;
      const tierB = pb >= 82 ? 3 : pb >= 60 ? 2 : 1;
      if (tierA !== tierB) return tierB - tierA;

      // Within the same tier, prioritize by model strength (stronger models first for complex tasks).
      // But also balance: if strengths are close (within 10 points), use utilization/LRU to rotate.
      const strengthA = modelStrength(a);
      const strengthB = modelStrength(b);
      if (Math.abs(strengthA - strengthB) > 10) return strengthB - strengthA;

      const limA = limitsFor(a).rpd || 1000;
      const limB = limitsFor(b).rpd || 1000;
      const utilA = (a.dayCount || 0) / limA;
      const utilB = (b.dayCount || 0) / limB;
      if (Math.abs(utilA - utilB) > 0.08) return utilA - utilB;

      const la = a.lastUsedAt || 0;
      const lb = b.lastUsedAt || 0;
      if (la !== lb) return la - lb;
      if (pa !== pb) return pb - pa;
      return (b.weight || 1) - (a.weight || 1);
    });
}

export function markUsed(state, entry, now = Date.now()) {
  refreshCounter(entry, now);
  entry.uses = (entry.uses || 0) + 1;
  entry.dayCount = (entry.dayCount || 0) + 1;
  entry.minuteCount = (entry.minuteCount || 0) + 1;
  entry.lastUsedAt = now;
  entry.failStreak = 0;
  entry.lastError = '';
  // A real answer is proof the entry works. Until now only the manual "test" button
  // set lastOk, so a working key kept showing as "not checked" or stale "failed" in settings.
  entry.lastOk = true;
  entry.lastCheckedAt = now;
  entry.lastStatus = 200;
  entry.cooldownUntil = 0;
  ensurePool(state).updatedAt = now;
}

// A proxy without a key cannot be "invalid": 403 from a Worker means its Origin/model
// allowlist rejected us, which is a policy reply, not a dead credential. Only a real
// key that is rejected may be disabled, and only on 401.
const keylessProvider = (entry) => ['gateway', 'ollama', 'pollinations', 'webllm', 'server-proxy', 'cloudflare-bridge', 'custom'].includes(entry?.provider) || !entry?.key;

export function markFailure(state, entry, { status = 0, message = '' } = {}, now = Date.now()) {
  refreshCounter(entry, now);
  entry.failStreak = (entry.failStreak || 0) + 1;
  entry.lastError = String(message || `HTTP ${status}`).slice(0, 200);
  entry.lastStatus = status;
  const streak = entry.failStreak;

  if (status === 401 && !keylessProvider(entry)) {
    entry.valid = false;
    entry.enabled = false;
  } else if (status === 401 || status === 403) {
    // Proxy/keyless refusal: back off, never bury the entry for good.
    entry.cooldownUntil = now + Math.min(6 * 60 * MINUTE, 10 * MINUTE * Math.pow(2, Math.min(streak - 1, 4)));
  } else if (status === 402 || status === 429) {
    // Paid credits (keyed) may be out for hours; a keyless free tier (Pollinations) says
    // "one reply every 45 seconds", so its 402 is a short pause.
    const base = status === 402 && entry.key ? 6 * 60 * MINUTE : MINUTE;
    entry.cooldownUntil = now + Math.min(MAX_COOLDOWN * 6, base * Math.pow(2, Math.min(streak - 1, 5)));
  } else if ((status === 404 || status === 410) && entry.key
    && /model|not found|no longer available|unavailable|does not exist/i.test(entry.lastError)) {
    // Retired or unavailable model: park for 6h instead of retrying every few seconds.
    entry.cooldownUntil = now + MAX_COOLDOWN * 6;
  } else {
    entry.cooldownUntil = now + Math.min(MAX_COOLDOWN, 15_000 * Math.pow(2, Math.min(streak - 1, 4)));
  }
  ensurePool(state).updatedAt = now;
}

export function resetCooldowns(state, now = Date.now()) {
  for (const entry of poolEntries(state)) {
    entry.cooldownUntil = 0;
    entry.failStreak = 0;
    entry.lastError = '';
    if (keylessProvider(entry)) {
      entry.enabled = true;
      entry.valid = true;
    }
  }
  ensurePool(state).updatedAt = now;
}

// Models retired by their provider (404 / paid-only). Old pool entries keep retrying
// them and stay in cooldown, so map them to a live model once at load.
export const RETIRED_MODEL_MAP = {
  groq: {
    'llama-3.3-70b-versatile': 'qwen/qwen3.8-27b',
    'llama-3.1-8b-instant': 'openai/gpt-oss-120b',
  },
  gemini: {
    'gemini-2.5-flash': 'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  },
  openrouter: {
    'meta-llama/llama-3.3-70b-instruct:free': 'openrouter/free',
    'deepseek/deepseek-chat-v3:free': 'openrouter/free',
  },
  mistral: {
    'mistral-small-latest': 'open-mistral-nemo',
  },
  gateway: {
    'llama-3.3-70b-versatile': 'openai/gpt-oss-120b',
    'llama-3.1-8b-instant': 'openai/gpt-oss-120b',
  },
};

export function migrateRetiredModels(state, now = Date.now()) {
  if (!state?.settings) return 0;
  let changed = 0;
  const pool = state.settings.pool;
  if (pool && Array.isArray(pool.entries)) {
    for (const entry of pool.entries) {
      if (!entry || typeof entry !== 'object') continue;
      const replacement = RETIRED_MODEL_MAP[entry.provider]?.[entry.model];
      if (!replacement) continue;
      entry.model = replacement;
      entry.lastError = '';
      entry.lastStatus = 0;
      delete entry.lastOk;
      entry.cooldownUntil = 0;
      entry.failStreak = 0;
      entry.valid = true;
      changed += 1;
    }
    // Drop entries that became duplicates after the remap.
    if (changed) {
      const seen = new Map();
      const kept = [];
      for (const e of pool.entries) {
        const k = `${e.provider}|${e.accountId || ''}|${(e.baseUrl || '').replace(/\/+$/, '')}|${e.model}|${e.key || ''}`;
        const prev = seen.get(k);
        if (!prev) { seen.set(k, e); kept.push(e); continue; }
        if ((e.uses || 0) > (prev.uses || 0)) {
          kept[kept.indexOf(prev)] = e;
          seen.set(k, e);
        }
        changed += 1;
      }
      if (kept.length !== pool.entries.length) pool.entries = kept;
    }
  }
  const llm = state.settings.llm;
  if (llm?.model && RETIRED_MODEL_MAP[llm.provider]?.[llm.model]) {
    llm.model = RETIRED_MODEL_MAP[llm.provider][llm.model];
    changed += 1;
  }
  if (/^(?:llama-3\.3-70b-versatile|llama-3\.1-8b-instant)$/.test(String(state.settings.cloudflareProxyModel || ''))) {
    state.settings.cloudflareProxyModel = 'openai/gpt-oss-120b';
    changed += 1;
  }
  if (changed && pool) pool.updatedAt = now;
  return changed;
}

// Older builds disabled proxies permanently on any 403. Restore them on load so the
// pool stops carrying entries that can never be picked again.
export function reviveEntries(state, now = Date.now()) {
  let revived = 0;
  for (const entry of poolEntries(state)) {
    if (!entry.enabled || !entry.valid) {
      if (!keylessProvider(entry)) continue;
      entry.enabled = true;
      entry.valid = true;
      entry.cooldownUntil = 0;
      entry.failStreak = 0;
      revived += 1;
    }
  }
  if (revived) ensurePool(state).updatedAt = now;
  return revived;
}

export function poolStats(state, now = Date.now()) {
  const entries = poolEntries(state);
  const counts = { ready: 0, cooling: 0, exhausted: 0, throttled: 0, invalid: 0, disabled: 0 };
  let requestsToday = 0;
  for (const entry of entries) {
    refreshCounter(entry, now);
    counts[entryStatus(entry, now)] = (counts[entryStatus(entry, now)] || 0) + 1;
    requestsToday += entry.dayCount || 0;
  }
  return {
    total: entries.length,
    ...counts,
    requestsToday,
    providers: [...new Set(entries.map((e) => e.provider))].length,
  };
}

export function removePoolEntry(state, id, now = Date.now()) {
  const pool = ensurePool(state);
  const before = pool.entries.length;
  pool.entries = pool.entries.filter((e) => e.id !== id);
  pool.updatedAt = now;
  return pool.entries.length < before;
}

export function movePoolEntry(state, id, delta) {
  const pool = ensurePool(state);
  const idx = pool.entries.findIndex((e) => e.id === id);
  const next = idx + delta;
  if (idx === -1 || next < 0 || next >= pool.entries.length) return false;
  const [item] = pool.entries.splice(idx, 1);
  pool.entries.splice(next, 0, item);
  pool.updatedAt = Date.now();
  return true;
}

// Env → pool. Every key the workflow can see becomes an entry, so free tiers from
// several providers stack instead of one provider being the single point of 429.
const ENV_KEYS = [
  ['GROQ_API_KEY', 'groq'],
  ['GEMINI_API_KEY', 'gemini'],
  ['GOOGLE_API_KEY', 'gemini'],
  ['CEREBRAS_API_KEY', 'cerebras'],
  ['SAMBANOVA_API_KEY', 'sambanova'],
  ['GITHUB_MODELS_TOKEN', 'github'],
  ['GITHUB_TOKEN', 'github'],
  ['HUGGINGFACE_API_KEY', 'huggingface'],
  ['HF_TOKEN', 'huggingface'],
  ['CHUTES_API_KEY', 'chutes'],
  ['FIREWORKS_API_KEY', 'fireworks'],
  ['ZAI_API_KEY', 'zai'],
  ['ZHIPU_API_KEY', 'zai'],
  ['OPENROUTER_API_KEY', 'openrouter'],
  ['MISTRAL_API_KEY', 'mistral'],
  ['NVIDIA_API_KEY', 'nvidia'],
  ['NVIDIA_NIM_API_KEY', 'nvidia'],
  ['COHERE_API_KEY', 'cohere'],
  ['XAI_API_KEY', 'xai'],
  ['DEEPSEEK_API_KEY', 'deepseek'],
  ['TOGETHER_API_KEY', 'together'],
  ['ANTHROPIC_API_KEY', 'anthropic'],
  ['OPENAI_API_KEY', 'openai'],
];

// Keys get pasted under the wrong variable name (an `nvapi-` NVIDIA key in
// OPENAI_API_KEY is a real case). Route on the prefix so the pool does not spend a
// guaranteed 401 on the wrong provider.
export function providerForKey(value, fallback) {
  const key = String(value || '').trim();
  if (/^nvapi-/i.test(key)) return 'nvidia';
  if (/^gsk_/i.test(key)) return 'groq';
  if (/^csk-/i.test(key)) return 'cerebras';
  if (/^hf_/i.test(key)) return 'huggingface';
  if (/^(github_pat_|ghp_)/i.test(key)) return 'github';
  if (/^fw_/i.test(key)) return 'fireworks';
  if (/^sk-ant-/i.test(key)) return 'anthropic';
  if (/^xai-/i.test(key)) return 'xai';
  if (/^(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{20,})/.test(key)) return 'gemini';
  if (/^sk-or-v1-/i.test(key)) return 'openrouter';
  if (/^[A-Za-z0-9]{32}$/.test(key) && ['mistral', 'together', 'deepseek'].includes(fallback)) return fallback;
  return fallback;
}

export function buildPoolFromEnv(env = {}, now = Date.now()) {
  const state = { settings: { pool: { entries: [], updatedAt: now } } };
  const add = (input) => addPoolEntry(state, input, now);

  for (const [name, provider] of ENV_KEYS) {
    const value = String(env[name] || '').trim();
    if (!value) continue;
    const routed = providerForKey(value, provider);
    const modelName = env[`${routed.toUpperCase()}_MODEL`] || '';
    // Unlock independent per-model free daily quotas across multi-model free providers!
    if (['nvidia', 'groq', 'gemini', 'openrouter', 'cerebras', 'sambanova', 'github', 'huggingface', 'chutes', 'fireworks'].includes(routed)) {
      const catalog = PROVIDERS[routed]?.models || [];
      const models = modelName
        ? [...new Set([modelName, ...catalog])]
        : catalog;
      for (const model of models) add({ provider: routed, key: value, model });
      continue;
    }
    add({ provider: routed, key: value, model: modelName });
  }

  // Cloudflare bridge is opt-in only. Normal AI requests on the Base Server run
  // directly through its own pool (local Ollama/Colibri, provider keys, configured
  // thin Worker proxies) so the edge Worker is never in the request path.
  const cfBridgeUrl = String(env.CLOUDFLARE_AI_BRIDGE_URL || '').trim();
  if (cfBridgeUrl && !env.AI) {
    add({
      provider: 'cloudflare-bridge',
      baseUrl: cfBridgeUrl,
      model: 'auto',
      label: '☁️ Cloudflare Free AI Bridge (גיבוי אופציונלי)',
      weight: 1,
      enabled: true,
      key: '',
    });
  }

  // Cloudflare: one free allowance per account, so several accounts are supported.
  // CLOUDFLARE_KEYS='[{"accountId":"abc","token":"cf_..."},{"accountId":"def","token":"cf_..."}]'
  // or plain lines: "abc,cf_...,@cf/meta/llama-3.3-70b-instruct-fp8-fast"
  const cfList = parseCloudflareKeys(env.CLOUDFLARE_KEYS || '');
  for (const item of cfList) {
    add({ provider: 'cloudflare', accountId: item.accountId, key: item.key, model: item.model });
  }
  const cfToken = String(env.CLOUDFLARE_API_TOKEN || env.CF_API_TOKEN || '').trim();
  if (cfToken) {
    add({
      provider: 'cloudflare',
      key: cfToken,
      accountId: env.CLOUDFLARE_ACCOUNT_ID || '',
      model: env.CLOUDFLARE_MODEL || '',
    });
  }

  // Built-in Cloudflare Workers AI (Edge GPU intelligence, zero key needed)
  if (env.CF_AI_BUILTIN === 'true' || env.CLOUDFLARE_WORKERS_AI === 'true' || env.AI) {
    add({
      provider: 'server-proxy',
      baseUrl: '/api/llm',
      model: env.CF_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      label: 'Cloudflare Workers AI (Edge GPU · מובנה)',
      weight: 3,
      enabled: true,
      key: '',
    });
  }

  // A local model has no key and no quota, which is the only way to get a truly
  // unlimited 24/7 loop: point the runner at Ollama (or any local server).
  // OLLAMA_URL is the variable the Base Server probe already reads, so a GPU host on
  // another machine (the ASUS) needs one variable, not two different names.
  const rawOllamaUrl = String(env.OLLAMA_BASE_URL || env.OLLAMA_HOST || env.OLLAMA_URL || '').trim();
  // Being the base server is not proof that a model is installed. Discovery registers the
  // real list, so only an explicit address or model may create an entry here; otherwise a
  // machine without Ollama advertises two models that cannot answer.
  const hasOllamaEnv = !!(rawOllamaUrl
    || String(env.OLLAMA_MODELS || env.OLLAMA_MODEL || '').trim()
    || String(env.OLLAMA_VULKAN || '') === '1');
  if (hasOllamaEnv) {
    const resolvedBase = rawOllamaUrl
      ? (/^https?:\/\//i.test(rawOllamaUrl) ? rawOllamaUrl : `http://${rawOllamaUrl}`)
      : 'http://127.0.0.1:11434';
    const normalizedBase = resolvedBase.replace(/\/+$/, '').replace(/\/v1$/i, '') + '/v1';
    const rawModels = String(env.OLLAMA_MODELS || '').trim();
    const defaultList = env.OLLAMA_MODEL ? [env.OLLAMA_MODEL] : ['qwen3:4b-instruct-2507-q4_K_M', 'phi4-mini', 'qwen2.5:3b'];
    const models = [...new Set(
      (rawModels ? rawModels.split(/[,\s;]+/) : defaultList)
        .map((m) => m.trim())
        .filter(Boolean)
    )];
    for (const model of models) {
      const isFastGpu = /(:[1-4]b|3b|mini|small)/i.test(model);
      add({
        provider: 'ollama',
        key: '',
        baseUrl: normalizedBase,
        model,
        weight: isFastGpu ? 4 : 2,
        label: isFastGpu ? `⚡ Intel Arc Ollama · ${model}` : `🖥️ Ollama מקומי · ${model}`,
      });
    }
  }

  // Colibri: a frontier MoE kept on the local disk, with the Intel Arc holding the hot
  // experts. No key, no quota, no cloud — the brain that is still there when every
  // provider above has failed, so the team never stops thinking.
  const colibriUrl = String(env.COLIBRI_BASE_URL || '').trim();
  if (colibriUrl) {
    add({
      provider: 'ollama',
      key: '',
      baseUrl: colibriUrl.replace(/\/+$/, '') + '/v1',
      model: env.COLIBRI_MODEL || 'qwen3.6-colibri',
      label: 'Colibri מקומי (CPU + Arc)',
      weight: 1,
    });
  }

  const rawEnvGatewayModel = env.LLM_GATEWAY_MODEL || 'openai/gpt-oss-120b';
  const gatewayModel = RETIRED_MODEL_MAP.gateway[rawEnvGatewayModel] || rawEnvGatewayModel;
  if (env.LLM_GATEWAY_URL) {
    add({
      provider: 'gateway',
      key: env.LLM_GATEWAY_KEY || '',
      baseUrl: env.LLM_GATEWAY_URL,
      model: gatewayModel,
      label: 'Cloudflare Worker Proxy',
    });
  }

  // Proxies are configured, never hardcoded: a Worker URL baked into the source dies
  // silently when its allowlist or model list changes, which is how the pool lost
  // tight-cake-d704 and alta-groq.
  for (const item of parseWorkerProxies(env.CLOUDFLARE_WORKER_URLS || env.LLM_GATEWAY_URLS || '')) {
    add({
      provider: 'gateway',
      key: item.key,
      baseUrl: item.url,
      model: RETIRED_MODEL_MAP.gateway[item.model] || item.model || gatewayModel,
      label: item.label || `Proxy · ${new URL(item.url).hostname.split('.')[0]}`,
    });
  }

  // Free public web AI: no key, no signup, always reachable from Netlify and from the
  // local runner, so every AI feature has a model even with zero configured keys.
  if (String(env.DISABLE_FREE_WEB_AI || '') !== '1') {
    for (const model of POLLINATIONS_MODELS) {
      add({
        provider: 'pollinations',
        key: '',
        model,
        label: `Pollinations · ${model} (חינם מהווב)`,
      });
    }
  }

  // Explicit list wins: LLM_KEYS='[{"provider":"groq","key":"gsk_...","model":"..."}]'
  if (env.LLM_KEYS) {
    try {
      const parsed = JSON.parse(env.LLM_KEYS);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || !item.key) continue;
          add({
            provider: item.provider || 'custom',
            key: item.key,
            model: item.model || '',
            baseUrl: item.baseUrl || '',
            accountId: item.accountId || '',
          });
        }
      }
    } catch (err) {
      console.warn('[pool] LLM_KEYS is not valid JSON:', err.message);
    }
  }

  return state.settings.pool.entries;
}

// The published state keeps the pool with blank keys, so the next CI run can inherit
// yesterday's usage: without this every fresh env pool would restart at the first key
// and the Cloudflare accounts would never rotate.
export const poolIdentity = (entry) => `${entry.provider}|${entry.accountId || ''}|${(entry.baseUrl || '').replace(/\/+$/, '')}|${entry.model}`;

export function mergePoolUsage(state, fresh, now = Date.now()) {
  const previous = new Map(poolEntries(state).map((e) => [poolIdentity(e), e]));
  const today = dayKey(now);
  for (const entry of fresh) {
    const old = previous.get(poolIdentity(entry));
    if (!old) continue;
    entry.lastUsedAt = old.lastUsedAt ?? null;
    entry.uses = old.uses || 0;
    entry.day = today;
    entry.dayCount = old.day === today ? (old.dayCount || 0) : 0;
    entry.minuteStart = old.minuteStart || 0;
    entry.minuteCount = old.minuteCount || 0;
    entry.cooldownUntil = (old.cooldownUntil || 0) > now ? old.cooldownUntil : 0;
    entry.failStreak = old.failStreak || 0;
    entry.valid = old.valid !== false;
    entry.enabled = old.enabled !== false;
    entry.lastError = old.lastError || '';
  }
  return fresh;
}

// Accepts both a JSON array and line based input, because pasting two accounts from
// the Cloudflare dashboard should not require hand-writing JSON.
export function parseCloudflareKeys(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return [];
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .map((x) => ({
          accountId: String(x.accountId || x.account || x.id || '').trim(),
          key: String(x.token || x.key || x.apiToken || '').trim(),
          model: String(x.model || '').trim(),
        }))
        .filter((x) => x.accountId && x.key);
    } catch {
      return [];
    }
  }
  const out = [];
  for (const line of raw.split(/[\n;]+/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // Support both "ACCOUNT_ID,TOKEN[,MODEL]" and "ACCOUNT_ID:KEY_ID:SECRET" or "ACCOUNT_ID:TOKEN"
    if (trimmed.includes(':') && !trimmed.includes(',')) {
      const colonParts = trimmed.split(':').map((s) => s.trim()).filter(Boolean);
      if (colonParts.length >= 2) {
        const accountId = colonParts[0];
        const key = colonParts.length >= 3 ? colonParts.slice(2).join(':') : colonParts[1];
        out.push({ accountId, key, model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' });
        continue;
      }
    }
    const parts = trimmed.split(/[,\t]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const [accountId, key, model] = parts;
    if (!accountId || !key) continue;
    out.push({ accountId, key, model: model || '' });
  }
  return out;
}

export function parseWorkerProxies(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const out = [];
  for (const line of raw.split(/[\n;]+/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // Keep positions: dropping empty fields shifted "url,model,,label" so the label
    // ended up as the bearer token.
    const parts = trimmed.split(/[,\t]/).map((s) => s.trim());
    const url = parts[0] || '';
    if (!/^https?:\/\//i.test(url)) continue;
    out.push({
      url,
      model: parts[1] || 'openai/gpt-oss-120b',
      key: parts[2] || '',
      label: parts[3] || '',
    });
  }
  return out;
}

export function isFastOllamaEntry(entry) {
  if (!entry) return false;
  const baseUrl = String(entry.baseUrl || '');
  const model = String(entry.model || '');
  if (/(?:127\.0\.0\.1|localhost):8000\b/i.test(baseUrl) || /colibri/i.test(model)) return false;
  return entry.provider === 'ollama'
    || /\/api\/local-ai|(?:127\.0\.0\.1|localhost):11434/i.test(baseUrl);
}

export function poolProviderOrder() {
  return PROVIDER_ORDER;
}

/**
 * Persistent daily AI Pool & Free-Token utilization telemetry (synced to state & /api/health).
 * Estimates tokens conservatively (~3.5 chars/token for mixed Hebrew/JSON/English).
 */
export function recordAiPoolTelemetry(state, {
  provider = 'unknown',
  model = 'auto',
  label = '',
  isLocal = false,
  ok = true,
  promptChars = 0,
  replyChars = 0,
  latencyMs = 0,
  error = '',
} = {}, now = Date.now()) {
  if (!state || typeof state !== 'object') return null;
  const today = dayKey(now);
  if (!state.aiPoolTelemetry || state.aiPoolTelemetry.day !== today) {
    state.aiPoolTelemetry = {
      day: today,
      totalCalls: 0,
      okCalls: 0,
      failCalls: 0,
      cloudCalls: 0,
      ollamaCalls: 0,
      estTokensTotal: 0,
      estCloudTokens: 0,
      estOllamaTokens: 0,
      lastCallAt: 0,
      lastProvider: null,
      lastModel: null,
      lastIsLocal: false,
      byProvider: {},
    };
  }
  const tel = state.aiPoolTelemetry;
  const estTok = ok ? Math.max(12, Math.round(((Number(promptChars) || 0) + (Number(replyChars) || 0)) / 3.5)) : 0;
  tel.totalCalls += 1;
  if (ok) {
    tel.okCalls += 1;
    tel.estTokensTotal += estTok;
    if (isLocal) {
      tel.ollamaCalls += 1;
      tel.estOllamaTokens += estTok;
    } else {
      tel.cloudCalls += 1;
      tel.estCloudTokens += estTok;
    }
    tel.lastCallAt = now;
    tel.lastProvider = provider;
    tel.lastModel = model;
    tel.lastIsLocal = !!isLocal;
  } else {
    tel.failCalls += 1;
  }
  const pk = String(provider || 'unknown');
  if (!tel.byProvider[pk]) {
    tel.byProvider[pk] = {
      provider: pk,
      label: label || pk,
      isLocal: !!isLocal,
      calls: 0,
      fails: 0,
      estTokens: 0,
      lastModel: model,
      lastUsedAt: 0,
      lastLatencyMs: 0,
      lastError: '',
    };
  }
  const rec = tel.byProvider[pk];
  if (label) rec.label = label;
  rec.isLocal = !!isLocal;
  if (ok) {
    rec.calls += 1;
    rec.estTokens += estTok;
    rec.lastModel = model;
    rec.lastUsedAt = now;
    rec.lastLatencyMs = Math.round(Number(latencyMs) || 0);
    rec.lastError = '';
  } else {
    rec.fails += 1;
    rec.lastError = String(error || '').slice(0, 120);
  }
  return tel;
}
