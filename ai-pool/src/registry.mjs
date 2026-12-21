// Provider + model registry. Provider endpoints, model ids and free allowances are
// adapted (copied, not imported) from Alta Capital's src/providers.js + src/keypool.js.
// Keys are discovered from ENV VAR NAMES only (e.g. GROQ_API_KEY, GROQ_API_KEY_2 ...).
import fs from 'node:fs';
import path from 'node:path';

const ollamaRoot = (env) => String(env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim()
  .replace(/\/+$/, '').replace(/\/v1$/, '');

/**
 * limits: rpm / rpd / tpm / tpd free-tier budgets (0/undefined = unlimited)
 * limitScope: 'model' = each model has its own allowance per key, 'key' = shared by all models on a key
 * concurrency: max in-flight requests per provider (per process)
 * priority: tie-breaker, higher first (Alta PROVIDER_PRIORITY)
 */
export const PROVIDERS = {
  groq: {
    label: 'Groq', shape: 'openai', baseUrl: 'https://api.groq.com/openai/v1',
    envKeys: ['GROQ_API_KEY'], limits: { rpm: 30, rpd: 1000 }, limitScope: 'model',
    concurrency: 3, timeoutMs: 60_000, priority: 96, keyUrl: 'https://console.groq.com/keys',
  },
  cerebras: {
    label: 'Cerebras', shape: 'openai', baseUrl: 'https://api.cerebras.ai/v1',
    envKeys: ['CEREBRAS_API_KEY'], limits: { rpm: 30, rpd: 14400 }, limitScope: 'model',
    concurrency: 3, timeoutMs: 60_000, priority: 95, keyUrl: 'https://cloud.cerebras.ai',
  },
  gemini: {
    label: 'Google Gemini', shape: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], limits: { rpm: 15, rpd: 500 }, limitScope: 'model',
    concurrency: 3, timeoutMs: 90_000, priority: 96, keyUrl: 'https://aistudio.google.com/apikey',
  },
  sambanova: {
    label: 'SambaNova', shape: 'openai', baseUrl: 'https://api.sambanova.ai/v1',
    envKeys: ['SAMBANOVA_API_KEY'], limits: { rpm: 20, rpd: 1000 }, limitScope: 'model',
    concurrency: 2, timeoutMs: 90_000, priority: 92, keyUrl: 'https://cloud.sambanova.ai/apis',
  },
  github: {
    label: 'GitHub Models', shape: 'openai', baseUrl: 'https://models.github.ai/inference',
    modelsUrl: () => 'https://models.github.ai/catalog/models',
    envKeys: ['GITHUB_MODELS_TOKEN', 'GITHUB_TOKEN'], limits: { rpm: 15, rpd: 150 }, limitScope: 'model',
    concurrency: 2, timeoutMs: 90_000, priority: 91, keyUrl: 'https://github.com/settings/tokens (scope models:read)',
  },
  nvidia: {
    label: 'NVIDIA NIM', shape: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1',
    envKeys: ['NVIDIA_API_KEY'], limits: { rpm: 40, rpd: 1000 }, limitScope: 'key',
    concurrency: 3, timeoutMs: 120_000, priority: 90, keyUrl: 'https://build.nvidia.com',
  },
  openrouter: {
    label: 'OpenRouter (free models)', shape: 'openai', baseUrl: 'https://openrouter.ai/api/v1',
    envKeys: ['OPENROUTER_API_KEY'], limits: { rpm: 20, rpd: 50 }, limitScope: 'key',
    concurrency: 2, timeoutMs: 120_000, priority: 88, keyUrl: 'https://openrouter.ai/keys',
  },
  mistral: {
    label: 'Mistral (free tier)', shape: 'openai', baseUrl: 'https://api.mistral.ai/v1',
    envKeys: ['MISTRAL_API_KEY'], limits: { rpm: 5, rpd: 300 }, limitScope: 'key',
    concurrency: 1, timeoutMs: 90_000, priority: 74, keyUrl: 'https://console.mistral.ai/api-keys',
  },
  zai: {
    label: 'Z.AI (GLM Flash)', shape: 'openai', baseUrl: 'https://api.z.ai/api/paas/v4',
    envKeys: ['ZAI_API_KEY'], limits: { rpm: 10, rpd: 200 }, limitScope: 'key',
    concurrency: 2, timeoutMs: 90_000, priority: 84, keyUrl: 'https://z.ai/manage-apikey/apikey-list',
  },
  cloudflare: {
    label: 'Cloudflare Workers AI', shape: 'openai',
    baseUrl: (env) => (env.CLOUDFLARE_ACCOUNT_ID ? `https://api.cloudflare.com/client/v4/accounts/${String(env.CLOUDFLARE_ACCOUNT_ID).trim()}/ai/v1` : null),
    envKeys: ['CLOUDFLARE_API_TOKEN'], limits: { rpm: 20, rpd: 200 }, limitScope: 'key',
    concurrency: 2, timeoutMs: 90_000, priority: 82, keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
  },
  cohere: {
    label: 'Cohere (Trial free tier)', shape: 'openai', baseUrl: 'https://api.cohere.ai/compatibility/v1',
    envKeys: ['COHERE_API_KEY'], limits: { rpm: 20, rpd: 33 }, limitScope: 'key',
    concurrency: 1, timeoutMs: 90_000, priority: 68, keyUrl: 'https://dashboard.cohere.com/api-keys',
  },
  huggingface: {
    label: 'Hugging Face Router (BYO/PRO credits)', shape: 'openai', baseUrl: 'https://router.huggingface.co/v1',
    envKeys: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'], limits: { rpm: 15, rpd: 100 }, limitScope: 'key',
    concurrency: 1, timeoutMs: 90_000, priority: 45, keyUrl: 'https://huggingface.co/settings/tokens',
  },
  together: {
    label: 'Together AI (existing credits only)', shape: 'openai', baseUrl: 'https://api.together.xyz/v1',
    envKeys: ['TOGETHER_API_KEY'], limits: { rpm: 20, rpd: 0 }, limitScope: 'key',
    concurrency: 1, timeoutMs: 90_000, priority: 35, keyUrl: 'https://api.together.xyz/settings/api-keys',
  },
  deepseek: {
    label: 'DeepSeek (existing credits only)', shape: 'openai', baseUrl: 'https://api.deepseek.com/v1',
    envKeys: ['DEEPSEEK_API_KEY'], limits: { rpm: 20, rpd: 0 }, limitScope: 'key',
    concurrency: 1, timeoutMs: 90_000, priority: 35, keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  'alta-cloud': {
    // Aviv's own Alta Capital Cloudflare worker (/api/llm): Workers AI + Alta's cloud keypool.
    // Opt-in via ALTA_CLOUD_LLM_URL. Kept to a small budget so Alta's own traffic is never starved.
    label: "Alta Capital cloud pool (Aviv's Cloudflare worker)", shape: 'alta', keyless: true,
    baseUrl: (env) => env.ALTA_CLOUD_LLM_URL || null, modelsUrl: (env, base) => base,
    requiresEnv: ['ALTA_CLOUD_LLM_URL'], limits: { rpm: 6, rpd: 200 }, limitScope: 'key',
    concurrency: 2, timeoutMs: 90_000, priority: 80,
  },
  ollama: {
    label: 'Ollama (local, this laptop)', shape: 'openai', keyless: true, local: true,
    baseUrl: (env) => `${ollamaRoot(env)}/v1`, modelsUrl: (env) => `${ollamaRoot(env)}/api/tags`,
    limits: {}, limitScope: 'model', concurrency: 1, timeoutMs: 300_000, priority: 70,
  },
};
for (const [id, def] of Object.entries(PROVIDERS)) def.id = id;

export const SPEED = { fast: 3, medium: 2, slow: 1 };

/** quality 1..5 (rough coding/reasoning strength), context in tokens (effective free-tier limit). */
export const MODELS = [
  { provider: 'groq', id: 'openai/gpt-oss-120b', context: 131072, tools: true, speed: 'fast', quality: 4, tags: ['code', 'chat', 'reasoning'] },
  { provider: 'groq', id: 'qwen/qwen3.8-27b', context: 131072, tools: true, speed: 'fast', quality: 4, tags: ['code', 'chat'] },
  { provider: 'cerebras', id: 'qwen-3-32b', context: 65536, tools: true, speed: 'fast', quality: 4, tags: ['code', 'chat'] },
  { provider: 'cerebras', id: 'llama-3.3-70b', context: 65536, tools: true, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'cerebras', id: 'llama3.1-8b', context: 8192, tools: true, speed: 'fast', quality: 2, tags: ['chat'] },
  { provider: 'gemini', id: 'gemini-3.5-flash-lite', context: 1048576, tools: true, speed: 'fast', quality: 4, tags: ['code', 'chat', 'long-context'] },
  { provider: 'sambanova', id: 'DeepSeek-V3-0324', context: 32768, tools: true, speed: 'medium', quality: 4, tags: ['code', 'chat'] },
  { provider: 'sambanova', id: 'Meta-Llama-3.3-70B-Instruct', context: 131072, tools: true, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'sambanova', id: 'Qwen3-32B', context: 32768, tools: true, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'github', id: 'openai/gpt-4.1-mini', context: 8000, tools: true, speed: 'medium', quality: 4, tags: ['code', 'chat'] },
  { provider: 'github', id: 'deepseek/DeepSeek-V3-0324', context: 8000, tools: false, speed: 'medium', quality: 4, tags: ['code', 'chat'] },
  { provider: 'github', id: 'meta/Llama-3.3-70B-Instruct', context: 8000, tools: false, speed: 'medium', quality: 3, tags: ['chat'] },
  { provider: 'nvidia', id: 'nvidia/nemotron-3.5-lightning-30b-a3b', context: 131072, tools: true, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'nvidia', id: 'nvidia/nemotron-3-ultra-550b-a55b', context: 131072, tools: true, speed: 'slow', quality: 5, tags: ['code', 'chat', 'reasoning'] },
  { provider: 'openrouter', id: 'openrouter/free', context: 32768, tools: false, speed: 'medium', quality: 3, tags: ['code', 'chat'] },
  { provider: 'mistral', id: 'open-mistral-nemo', context: 131072, tools: true, speed: 'medium', quality: 2, tags: ['chat'] },
  { provider: 'zai', id: 'glm-4.5-flash', context: 131072, tools: true, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'cloudflare', id: '@cf/qwen/qwen2.5-coder-32b-instruct', context: 32768, tools: false, speed: 'fast', quality: 4, tags: ['code', 'chat'] },
  { provider: 'cloudflare', id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', context: 32768, tools: false, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'cohere', id: 'command-r-plus-08-2024', context: 128000, tools: true, speed: 'medium', quality: 3, tags: ['code', 'chat'] },
  { provider: 'huggingface', id: 'Qwen/Qwen2.5-72B-Instruct', context: 32768, tools: false, speed: 'medium', quality: 3, tags: ['code', 'chat'] },
  { provider: 'together', id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', context: 32768, tools: false, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'deepseek', id: 'deepseek-chat', context: 65536, tools: true, speed: 'medium', quality: 4, tags: ['code', 'chat'] },
  { provider: 'alta-cloud', id: 'auto', context: 16384, tools: false, speed: 'fast', quality: 3, tags: ['code', 'chat'] },
  { provider: 'ollama', id: 'qwen3:4b-instruct-2507-q4_K_M', context: 8192, tools: true, speed: 'medium', quality: 3, tags: ['code', 'chat'] },
  { provider: 'ollama', id: 'qwen2.5:7b', context: 8192, tools: true, speed: 'slow', quality: 2, tags: ['code', 'chat'] },
  { provider: 'ollama', id: 'qwen2.5:3b', context: 8192, tools: true, speed: 'fast', quality: 1, tags: ['chat'] },
  { provider: 'ollama', id: 'llama3.2:3b', context: 8192, tools: true, speed: 'fast', quality: 1, tags: ['chat'] },
  { provider: 'ollama', id: 'phi4-mini', context: 8192, tools: false, speed: 'fast', quality: 1, tags: ['chat'] },
  { provider: 'ollama', id: 'deepseek-r1:7b', context: 8192, tools: false, speed: 'slow', quality: 2, tags: ['reasoning'] },
];

/** Built-in registry, optionally extended/overridden by ai-pool/models.local.json ({ "models": [...] }). */
export function loadRegistry(root) {
  const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { ...v }]));
  const models = MODELS.map((m) => ({ ...m }));
  const file = root ? path.join(root, 'models.local.json') : null;
  if (file && fs.existsSync(file)) {
    const extra = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const m of extra.models || []) {
      const i = models.findIndex((x) => x.provider === m.provider && x.id === m.id);
      if (i >= 0) models[i] = { ...models[i], ...m };
      else models.push(m);
    }
  }
  return { providers, models };
}

export const providerEnvKey = (id) => id.toUpperCase().replace(/[^A-Z0-9]/g, '_');

export function isDisabled(def, env) {
  return ['1', 'true', 'yes'].includes(String(env[`AI_POOL_DISABLE_${providerEnvKey(def.id)}`] || '').toLowerCase());
}

export function resolveBaseUrl(def, env) {
  const v = typeof def.baseUrl === 'function' ? def.baseUrl(env) : def.baseUrl;
  return v ? String(v).trim().replace(/\/+$/, '') : null;
}

/** Returns [{keyId, envVar, secret}]. keyId contains the env var NAME, never the value. */
export function discoverKeys(def, env) {
  if (def.keyless) return [{ keyId: `${def.id}:local`, envVar: null, secret: null }];
  const seen = new Set();
  const out = [];
  for (const base of def.envKeys || []) {
    for (const name of [base, ...Array.from({ length: 8 }, (_, i) => `${base}_${i + 2}`)]) {
      const v = String(env[name] || '').trim();
      if (!v || seen.has(v)) continue;
      seen.add(v);
      out.push({ keyId: `${def.id}:${name}`, envVar: name, secret: v });
    }
  }
  return out;
}

/** Which providers are usable and which env var NAMES are missing. */
export function configReport(providers, env) {
  return Object.values(providers).map((def) => {
    const disabled = isDisabled(def, env);
    const baseUrl = resolveBaseUrl(def, env);
    const keys = discoverKeys(def, env);
    const configured = !disabled && !!baseUrl && keys.length > 0;
    return {
      provider: def.id,
      configured,
      disabled,
      keyEnvVars: keys.map((k) => k.envVar).filter(Boolean),
      needs: def.keyless ? (def.requiresEnv || []) : def.envKeys,
      keyUrl: def.keyUrl || '',
    };
  });
}
