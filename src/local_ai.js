// Local Machine AI Compute Discovery & Pool Registration.
// Auto-discovers free open-source models running on the user's machine (Ollama, LM Studio,
// llama.cpp, or Alta Capital Base Server /api/local-ai proxy) and registers them into
// the firm's rotating AI pool with zero API keys and zero rate limits.

import { addPoolEntry, ensurePool, poolEntries } from './keypool.js';

export const RECOMMENDED_LOCAL_MODELS = [
  {
    id: 'qwen3:4b-instruct-2507-q4_K_M',
    label: 'Qwen 3 4B (Instruct)',
    size: '~2.5 GB',
    ram: '6+ GB RAM',
    role: 'מודל עיקרי לניתוח מתמטי, אופטימיזציה ומחoufl למידה 24/7 (Intel Arc GPU)',
  },
  {
    id: 'phi4-mini',
    label: 'Phi-4 Mini 3.8B (Microsoft)',
    size: '~2.5 GB',
    ram: '6+ GB RAM',
    role: 'reasoning ו-math/code חזק (MIT), 25%/75% GPU על Intel Arc, 12 tok/s',
  },
  {
    id: 'qwen2.5:3b',
    label: 'Qwen 2.5 3B',
    size: '~1.9 GB',
    ram: '6+ GB RAM',
    role: 'עברית מצוינת, JSON מדויק ומהיר מאוד גם על CPU',
  },
  {
    id: 'llama3.2:3b',
    label: 'Llama 3.2 3B',
    size: '~2.0 GB',
    ram: '6+ GB RAM',
    role: 'מודל Meta מהיר לגיבוי מקבילי והסברים חינוכיים',
  },
  {
    id: 'qwen2.5:7b',
    label: 'Qwen 2.5 7B',
    size: '~4.7 GB',
    ram: '12+ GB RAM',
    role: 'עברית חזקה במיוחד, ניתוח אסטרטגיות קוונט ו-AI Director',
  },
  {
    id: 'deepseek-r1:7b',
    label: 'DeepSeek R1 7B',
    size: '~4.7 GB',
    ram: '12+ GB RAM',
    role: 'חשיבה מעמיקה (Reasoning) לאופטימיזציה וביקורת אמת',
  },
];

async function fetchJsonFast(url, timeoutMs = 2500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discover installed free local models across:
 * 1. Alta Capital Base Server proxy (/api/local-ai/status) — works even from phone/LAN & Cloudflare on this PC!
 * 2. Direct Ollama (http://127.0.0.1:11434 & http://localhost:11434) + GPU offload (/api/ps)
 * 3. Direct LM Studio (http://localhost:1234/v1/models) — skipped on HTTPS origins (Base Server proxies it)
 * 4. Colibri (http://localhost:8000/v1/models) — skipped on HTTPS origins (Base Server proxies it)
 */
export async function discoverLocalAiModels({ baseServerUrl = '' } = {}) {
  const found = [];
  const engines = [];
  const seen = new Set();
  const isHttpsBrowser = typeof window !== 'undefined' && window.location?.protocol === 'https:';

  const pushModel = (m) => {
    // Deduplicate per engine+model so the same local Ollama model isn't added 3x across localhost/127.0.0.1/proxy
    const k = `${m.engine}|${m.model}`;
    if (seen.has(k) || !m.model) return;
    seen.add(k);
    found.push(m);
  };

  // 1. Check Base Server /api/local-ai/status (same-origin, configured baseServerUrl, and local 127.0.0.1:8181)
  const serverBases = [];
  if (typeof window !== 'undefined' && /^https?:/.test(window.location.origin)) {
    serverBases.push(window.location.origin);
  }
  if (baseServerUrl) {
    const norm = baseServerUrl.trim().replace(/\/+$/, '');
    if (norm && !serverBases.includes(norm)) serverBases.push(norm);
  }
  if (typeof window !== 'undefined') {
    const port = window.location?.port || '';
    if (isHttpsBrowser || port !== '8181') {
      for (const localBase of ['http://127.0.0.1:8181', 'http://localhost:8181']) {
        if (!serverBases.includes(localBase)) serverBases.push(localBase);
      }
    }
  }

  let baseServerGpu = false;
  for (const origin of serverBases) {
    try {
      const timeout = origin === window?.location?.origin ? 2500 : 1800;
      const data = await fetchJsonFast(`${origin}/api/local-ai/status`, timeout);
      if (data?.ok && Array.isArray(data.models) && data.models.length) {
        const ollamaEng = Array.isArray(data.engines) ? data.engines.find((e) => e.engine === 'ollama') : null;
        const gpuOn = !!(ollamaEng?.vulkanEnabled || (ollamaEng?.runningGpu || []).some((g) => g.gpuOffloadPct > 0));
        if (gpuOn) baseServerGpu = true;
        engines.push({
          engine: 'base-server-local-ai',
          label: `שרת בסיס (${data.hostname || 'מקומי'})`,
          url: `${origin}/api/local-ai/v1`,
          count: data.models.length,
          gpuAccelerated: gpuOn,
        });
        for (const m of data.models) {
          const modelName = m.model || m.name;
          const isColibri = m.engine === 'colibri' || /colibri/i.test(modelName || '');
          const isFastGpu = !isColibri && gpuOn && /(:[1-4]b|3b|mini|small)/i.test(modelName || '');
          pushModel({
            engine: m.engine || 'ollama',
            model: modelName,
            label: isColibri
              ? `🐦 Colibri · ${modelName}`
              : isFastGpu
                ? `⚡ Intel Arc Ollama (שרת בסיס) · ${modelName}`
                : `🖥️ מקומי (שרת בסיס) · ${modelName}`,
            baseUrl: `${origin}/api/local-ai/v1`,
            sizeGB: m.sizeGB || null,
            viaBaseServer: true,
            gpuAccelerated: !isColibri && gpuOn,
          });
        }
        break;
      }
    } catch { /* base server not reachable or not running local AI */ }
  }

  // 2. Direct Ollama on 127.0.0.1:11434 / localhost:11434 (works in Node and browser when OLLAMA_ORIGINS=*)
  const ollamaHosts = ['http://127.0.0.1:11434', 'http://localhost:11434'];
  for (const host of ollamaHosts) {
    try {
      const data = await fetchJsonFast(`${host}/api/tags`, 3500);
      const list = Array.isArray(data?.models) ? data.models : [];
      if (list.length) {
        let gpuOffload = baseServerGpu;
        try {
          const ps = await fetchJsonFast(`${host}/api/ps`, 2000);
          if (Array.isArray(ps?.models) && ps.models.some((rm) => (Number(rm.size_vram) || 0) > 0)) {
            gpuOffload = true;
          }
        } catch { /* ignore /api/ps errors */ }

        engines.push({
          engine: 'ollama',
          label: gpuOffload ? 'Ollama (Intel Arc GPU)' : 'Ollama (מקומי)',
          url: `${host}/v1`,
          count: list.length,
          gpuAccelerated: gpuOffload,
        });
        for (const m of list) {
          const name = m.name || m.model;
          if (!name) continue;
          const isFastGpu = gpuOffload || /(:[1-4]b|3b|mini|small)/i.test(name);
          pushModel({
            engine: 'ollama',
            model: name,
            label: isFastGpu ? `⚡ Intel Arc Ollama · ${name}` : `🖥️ Ollama מקומי · ${name}`,
            baseUrl: `${host}/v1`,
            sizeGB: m.size ? +(m.size / 1e9).toFixed(1) : null,
            viaBaseServer: false,
            gpuAccelerated: gpuOffload,
          });
        }
        break;
      }
    } catch { /* Ollama not running on this host */ }
  }

  // 3. Direct LM Studio & 4. Colibri: only probe directly from Node (browsers hit CORS on unproxied
  //    localhost:1234 / localhost:8000, while Base Server /api/local-ai/status already proxies them cleanly).
  if (typeof window === 'undefined') {
    const lmHost = typeof window === 'undefined' ? 'http://127.0.0.1:1234' : 'http://localhost:1234';
    try {
      const data = await fetchJsonFast(`${lmHost}/v1/models`, 1500);
      const list = Array.isArray(data?.data) ? data.data : [];
      if (list.length) {
        engines.push({ engine: 'lmstudio', label: 'LM Studio (מקומי)', url: `${lmHost}/v1`, count: list.length });
        for (const m of list) {
          if (!m?.id) continue;
          pushModel({
            engine: 'lmstudio',
            model: m.id,
            label: `🖥️ LM Studio · ${m.id}`,
            baseUrl: `${lmHost}/v1`,
            sizeGB: null,
            viaBaseServer: false,
            gpuAccelerated: false,
          });
        }
      }
    } catch { /* LM Studio not running */ }

    const colibriHost = typeof window === 'undefined' ? 'http://127.0.0.1:8000' : 'http://localhost:8000';
    try {
      const data = await fetchJsonFast(`${colibriHost}/v1/models`, 1500);
      const list = Array.isArray(data?.data) ? data.data : [];
      if (list.length) {
        engines.push({ engine: 'colibri', label: 'Colibri (מקומי)', url: `${colibriHost}/v1`, count: list.length });
        for (const m of list) {
          if (!m?.id) continue;
          pushModel({
            engine: 'colibri',
            model: m.id,
            label: `🐦 Colibri · ${m.id}`,
            baseUrl: `${colibriHost}/v1`,
            sizeGB: null,
            viaBaseServer: false,
            gpuAccelerated: false,
          });
        }
      }
    } catch { /* Colibri not running */ }
  }

  return {
    ok: found.length > 0,
    engines,
    models: found,
    checkedAt: Date.now(),
  };
}

/**
 * Add discovered free local machine models into the firm's AI Pool (no API key, unlimited usage).
 * Returns { addedCount, updatedCount, totalLocal }.
 */
export function syncLocalModelsToPool(state, models = []) {
  if (!state || !Array.isArray(models) || !models.length) {
    return { addedCount: 0, updatedCount: 0, totalLocal: 0 };
  }
  ensurePool(state);
  let addedCount = 0;
  let updatedCount = 0;

  for (const m of models) {
    const isColibri = m.engine === 'colibri' || /colibri/i.test(m.model || '');
    const isFastSmall = !isColibri && /(:[1-4]b|3b|mini|small)/i.test(m.model || '');
    const isHeavyLocal = !isColibri && !isFastSmall && (/(:[7-9]b|:1[0-9]b|7b|8b|14b|32b)/i.test(m.model || '') || (Number(m.sizeGB) || 0) > 3.5);
    const targetWeight = isColibri ? 1 : (isFastSmall ? 4 : 1);
    const targetLabel = m.label || (isFastSmall ? `⚡ Intel Arc Ollama · ${m.model}` : `🖥️ מקומי · ${m.model}`);
    // Keep 4 GB Intel Arc VRAM pinned to fast 3B models (100% GPU) instead of thrashing 5+ GB 7B models on CPU
    const autoEnable = !isHeavyLocal;

    const res = addPoolEntry(state, {
      provider: 'ollama',
      label: targetLabel,
      baseUrl: m.baseUrl,
      model: m.model,
      key: '',
      weight: targetWeight,
      enabled: autoEnable,
    });
    if (!res.duplicate) {
      addedCount++;
    } else if (res.entry) {
      const existing = res.entry;
      let changed = false;
      if (existing.weight !== targetWeight) {
        existing.weight = targetWeight;
        changed = true;
      }
      if (isHeavyLocal && existing.enabled !== false && !existing.userPinned) {
        existing.enabled = false;
        changed = true;
      }
      if (/^🖥️ (Ollama מקומי|מקומי)/.test(existing.label || '') && targetLabel.startsWith('⚡')) {
        existing.label = targetLabel;
        changed = true;
      }
      if (!existing.valid && existing.enabled !== false) {
        // Re-validate local entries on fresh discovery in case local server just restarted
        existing.valid = true;
        existing.cooldownUntil = 0;
        existing.failStreak = 0;
        existing.lastError = '';
        changed = true;
      }
      if (changed) updatedCount++;
    }
  }

  if (addedCount > 0 || updatedCount > 0) {
    if (state.settings?.pool) state.settings.pool.updatedAt = Date.now();
  }

  // Deduplicate legacy duplicate Ollama entries for the same model across localhost/127.0.0.1/proxy
  if (state.settings?.pool && Array.isArray(state.settings.pool.entries)) {
    const bestByModel = new Map();
    const scoreUrl = (u) => (/\/api\/local-ai/i.test(u) ? 3 : /127\.0\.0\.1:11434/i.test(u) ? 2 : 1);
    for (const e of state.settings.pool.entries) {
      if (e.provider !== 'ollama') continue;
      const k = String(e.model || '').toLowerCase();
      const prev = bestByModel.get(k);
      if (!prev || scoreUrl(e.baseUrl || '') > scoreUrl(prev.baseUrl || '') || (scoreUrl(e.baseUrl || '') === scoreUrl(prev.baseUrl || '') && (e.uses || 0) > (prev.uses || 0))) {
        bestByModel.set(k, e);
      }
    }
    const keepSet = new Set(bestByModel.values());
    const beforeLen = state.settings.pool.entries.length;
    state.settings.pool.entries = state.settings.pool.entries.filter((e) => e.provider !== 'ollama' || keepSet.has(e));
    if (state.settings.pool.entries.length !== beforeLen) {
      state.settings.pool.updatedAt = Date.now();
    }
  }

  return { addedCount, updatedCount, totalLocal: models.length };
}

const CLOUD_LLM_POOL_URL = 'https://alta-capital.avivashke95.workers.dev/api/llm';

const PROVIDER_DISPLAY = {
  groq: 'Groq',
  gemini: 'Gemini',
  nvidia: 'NVIDIA NIM',
  openrouter: 'OpenRouter',
  cerebras: 'Cerebras',
  sambanova: 'SambaNova',
  github: 'GitHub Models',
  huggingface: 'Hugging Face',
  chutes: 'Chutes',
  fireworks: 'Fireworks',
  zai: 'Z.ai',
  mistral: 'Mistral',
  cohere: 'Cohere',
  cloudflare_workers_ai: 'Cloudflare 70B',
  pollinations: 'Pollinations',
  ollama: 'Intel Arc Ollama',
};

/**
 * Zero-click automatic AI account discovery & pool connection.
 * Runs automatically on app boot, after cloud sync, and periodically — connecting:
 *  1. Local Intel Arc Ollama / LM Studio models
 *  2. Local Base Server /api/llm env pool
 *  3. Live Cloudflare Free AI Pool (Groq, Gemini, OpenRouter, NVIDIA, Z.ai, Mistral, Workers AI)
 *  4. Keyless web fallback (Pollinations)
 */
export async function autoConnectAiAccounts(state, { baseServerUrl = '' } = {}) {
  if (!state || typeof state !== 'object') return { ok: false, totalModels: 0, providers: [] };
  ensurePool(state);

  const [localRes, localEnvRes] = await Promise.all([
    discoverLocalAiModels({ baseServerUrl }).catch(() => ({ ok: false, models: [] })),
    (typeof window !== 'undefined' ? fetchJsonFast('/api/llm', 2800).catch(() => null) : Promise.resolve(null)),
  ]);
  // The local Base Server pool is authoritative. Only fall back to Cloudflare
  // discovery when there is no local pool (for example a remote hosted page).
  const haveLocalPool = !!(localEnvRes?.ok && Array.isArray(localEnvRes.envPool) && localEnvRes.envPool.length);
  const cloudEnvRes = haveLocalPool
    ? null
    : await fetchJsonFast(CLOUD_LLM_POOL_URL, 3500).catch(() => null);

  let addedCount = 0;
  let updatedCount = 0;

  // 1. Register discovered local Intel Arc Ollama / LM Studio models
  if (localRes?.ok && Array.isArray(localRes.models) && localRes.models.length) {
    const syncRes = syncLocalModelsToPool(state, localRes.models);
    addedCount += syncRes.addedCount || 0;
    updatedCount += syncRes.updatedCount || 0;
  }

  // 2. Ensure same-origin /api/llm proxy + Cloudflare Free AI Pool bridge are enabled and valid
  const pool = ensurePool(state);
  const ensureBridge = ({ id, provider, baseUrl, model, label, weight }) => {
    const existing = pool.entries.find((e) => e.id === id || (e.provider === provider && e.baseUrl === baseUrl));
    if (existing) {
      let changed = false;
      if (existing.enabled === false && !existing.userDisabled) { existing.enabled = true; changed = true; }
      if (!existing.valid) { existing.valid = true; existing.cooldownUntil = 0; existing.failStreak = 0; existing.lastError = ''; changed = true; }
      if (changed) updatedCount += 1;
      return;
    }
    const res = addPoolEntry(state, { id, provider, baseUrl, model, label, key: '', weight, enabled: true });
    if (!res.duplicate) addedCount += 1;
  };

  if (typeof window !== 'undefined' && localEnvRes?.ok) {
    ensureBridge({
      id: 'builtin_server_proxy_llm',
      provider: 'server-proxy',
      baseUrl: '/api/llm',
      model: 'auto',
      label: '⚡ בריכת שרת הבסיס (/api/llm · אוטומטי)',
      weight: 4,
    });
  }
  if (cloudEnvRes?.ok && Array.isArray(cloudEnvRes.envPool) && cloudEnvRes.envPool.length) {
    ensureBridge({
      id: 'builtin_cloudflare_free_bridge',
      provider: 'cloudflare-bridge',
      baseUrl: CLOUD_LLM_POOL_URL,
      model: 'auto',
      label: '☁️ בריכת הענן החינמית (Groq · Gemini · NVIDIA · OpenRouter)',
      weight: 4,
    });
  }

  // 3. Build unified live auto-connected roster for zero-click UI status badges
  const providerSet = new Set();
  const localModels = [];
  const cloudModels = [];

  for (const m of (localRes?.models || [])) {
    if (m?.model && !localModels.includes(m.model)) localModels.push(m.model);
    providerSet.add('ollama');
  }
  for (const src of [localEnvRes?.envPool || [], cloudEnvRes?.envPool || []]) {
    for (const item of src) {
      if (!item?.provider) continue;
      if (item.provider === 'cloudflare-bridge' || item.provider === 'server-proxy') continue;
      providerSet.add(item.provider);
      const mk = `${item.provider}:${item.model || 'auto'}`;
      if (item.provider === 'ollama') {
        if (item.model && !localModels.includes(item.model)) localModels.push(item.model);
      } else if (!cloudModels.includes(mk)) {
        cloudModels.push(mk);
      }
    }
  }
  for (const e of poolEntries(state)) {
    if (e.enabled !== false && e.valid !== false && e.key && e.provider) {
      providerSet.add(e.provider);
      const mk = `${e.provider}:${e.model || 'auto'}`;
      if (!cloudModels.includes(mk)) cloudModels.push(mk);
    }
  }

  const providers = [...providerSet];
  const providerNames = providers.map((p) => PROVIDER_DISPLAY[p] || p);
  const summary = {
    ok: true,
    at: Date.now(),
    providers,
    providerNames,
    localModels,
    cloudModels,
    totalModels: localModels.length + cloudModels.length,
    addedCount,
    updatedCount,
  };
  state.aiAutoConnect = summary;

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('alta:page-state-changed'));
  }
  return summary;
}

export function getAutoConnectedAiSummary(state) {
  const ac = state?.aiAutoConnect || null;
  if (ac && Array.isArray(ac.providerNames) && ac.providerNames.length) {
    const shortList = ac.providerNames.slice(0, 4).join(' · ') + (ac.providerNames.length > 4 ? ` +${ac.providerNames.length - 4}` : '');
    return {
      connected: true,
      totalModels: ac.totalModels || ac.providerNames.length,
      providerCount: ac.providerNames.length,
      shortList,
      badgeText: `✅ AI מחובר אוטומטית (${ac.totalModels || ac.providerNames.length} מודלים)`,
      detailText: `✅ מחובר אוטומטית: ${shortList}`,
    };
  }
  const active = poolEntries(state || {}).filter((e) => e.enabled !== false && e.valid !== false);
  return {
    connected: active.length > 0,
    totalModels: active.length,
    providerCount: new Set(active.map((e) => e.provider)).size,
    shortList: 'בריכת AI פעילה',
    badgeText: active.length ? `✅ AI מחובר אוטומטית (${active.length} ערוצים)` : '⏳ מתחבר אוטומטית ל-AI…',
    detailText: active.length ? `✅ בריכת AI מחוברת אוטומטית (${active.length} ערוצים)` : '⏳ מחבר חשבונות AI אוטומטית…',
  };
}
