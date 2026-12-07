// Intel Arc GPU + Local Ollama Acceleration Bridge for Alta Capital
// Works identically in Browser (via /api/local-ai/* proxy OR direct http://127.0.0.1:11434)
// and in Node.js CLI/daemon scripts. Zero API keys, zero cloud cost.
//
// Powers:
//   - 6-Seat Autonomous Launch Desk (VET narrative/rug audit + CHIEF daily Hebrew briefing)
//   - ATSA 24/7 AI Quant Swarm (parallel 6-agent strategy ideation)
//   - Internal Brain reasoning & strategy critique

const MODEL_PRIORITY = [
  /^qwen2\.5:3b/i,
  /^llama3\.2:3b/i,
  /^qwen3:4b/i,
  /^gemma3:4b/i,
  /^qwen2\.5:7b/i,
  /^qwen3:8b/i,
  /^deepseek-r1:7b/i,
  /^deepseek-r1:8b/i,
  /^llama3\.1:8b/i,
  /^qwen2\.5:14b/i,
  /^phi4/i,
  /^mistral/i,
];

export function pickBestArcModel(models = []) {
  const names = models.map((m) => (typeof m === 'string' ? m : (m?.model || m?.name))).filter(Boolean);
  if (!names.length) return null;
  for (const re of MODEL_PRIORITY) {
    const hit = names.find((n) => re.test(n));
    if (hit) return hit;
  }
  return names[0];
}

async function fetchJsonTimeout(url, opts = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Detect local Ollama & Intel Arc GPU offload telemetry (VRAM GB, GPU offload %, available models)
export async function detectIntelArcOllama({ ollamaHost = 'http://127.0.0.1:11434' } = {}) {
  const isBrowser = typeof window !== 'undefined';

  // 1. In browser: prefer Alta Capital Base Server /api/local-ai/status (or localhost:8181 when opened via Cloudflare)
  if (isBrowser) {
    const statusUrls = ['/api/local-ai/status'];
    if (window.location?.port !== '8181') statusUrls.push('http://127.0.0.1:8181/api/local-ai/status');
    for (const sUrl of statusUrls) {
      const st = await fetchJsonTimeout(sUrl, { headers: { Accept: 'application/json' } }, 2500);
      if (st?.ok && Array.isArray(st.models) && st.models.length > 0) {
        const ollamaEng = (st.engines || []).find((e) => e.engine === 'ollama');
        const ollamaModels = st.models.filter((m) => m.engine === 'ollama');
        const list = ollamaModels.length ? ollamaModels : st.models;
        const runningGpu = ollamaEng?.runningGpu || [];
        const maxOffload = runningGpu.reduce((mx, r) => Math.max(mx, Number(r.gpuOffloadPct) || 0), 0);
        const totalVramGB = runningGpu.reduce((s, r) => s + (Number(r.vramGB) || 0), 0);
        return {
          online: true,
          via: sUrl.startsWith('http') ? 'local-base-server' : 'base-server-proxy',
          host: ollamaEng?.host || ollamaHost,
          models: list.map((m) => ({ model: m.model, sizeGB: m.sizeGB, engine: m.engine })),
          preferredModel: pickBestArcModel(list),
          vulkanEnabled: !!ollamaEng?.vulkanEnabled,
          runningGpu,
          gpuOffloadPct: maxOffload,
          vramGB: Math.round(totalVramGB * 100) / 100,
          isArcAccelerated: !!ollamaEng?.vulkanEnabled || maxOffload > 0,
        };
      }
    }
  }

  // 2. Direct Ollama probe (works in Node.js CLI and in browser when OLLAMA_ORIGINS=* is set)
  const cleanHost = ollamaHost.replace(/\/+$/, '');
  const [tags, ps] = await Promise.all([
    fetchJsonTimeout(`${cleanHost}/api/tags`, {}, 3000),
    fetchJsonTimeout(`${cleanHost}/api/ps`, {}, 3000),
  ]);

  if (Array.isArray(tags?.models) && tags.models.length > 0) {
    const runningGpu = (Array.isArray(ps?.models) ? ps.models : []).map((rm) => {
      const total = Number(rm.size) || 0;
      const vram = Number(rm.size_vram) || 0;
      return {
        model: rm.name || rm.model,
        sizeGB: +(total / 1e9).toFixed(2),
        vramGB: +(vram / 1e9).toFixed(2),
        gpuOffloadPct: total > 0 ? Math.round((vram / total) * 100) : 0,
      };
    });
    const maxOffload = runningGpu.reduce((mx, r) => Math.max(mx, r.gpuOffloadPct || 0), 0);
    const totalVramGB = runningGpu.reduce((s, r) => s + (r.vramGB || 0), 0);
    const models = tags.models.map((m) => ({
      model: m.name || m.model,
      sizeGB: m.size ? +(m.size / 1e9).toFixed(1) : null,
      engine: 'ollama',
    }));
    const envVulkan = typeof process !== 'undefined' && (process.env?.OLLAMA_VULKAN === '1' || process.env?.OLLAMA_INTEL_GPU === '1');
    return {
      online: true,
      via: 'direct-ollama',
      host: cleanHost,
      models,
      preferredModel: pickBestArcModel(models),
      vulkanEnabled: envVulkan || maxOffload > 0,
      runningGpu,
      gpuOffloadPct: maxOffload,
      vramGB: Math.round(totalVramGB * 100) / 100,
      isArcAccelerated: envVulkan || maxOffload > 0,
    };
  }

  return {
    online: false,
    via: 'none',
    host: cleanHost,
    models: [],
    preferredModel: null,
    vulkanEnabled: false,
    runningGpu: [],
    gpuOffloadPct: 0,
    vramGB: 0,
    isArcAccelerated: false,
  };
}

// Run zero-cost local inference on the PC's Intel Arc GPU via Ollama
export async function callOllamaArc({
  system = 'You are a disciplined quantitative risk analyst. Respond concisely.',
  prompt,
  model = null,
  temperature = 0.2,
  maxTokens = 450,
  timeoutMs = 28000,
  ollamaHost = 'http://127.0.0.1:11434',
} = {}) {
  const isBrowser = typeof window !== 'undefined';
  const targetModel = model || (await detectIntelArcOllama({ ollamaHost }))?.preferredModel;
  if (!targetModel) {
    return { ok: false, error: 'Ollama מקומי לא זוהה (הפעל npm run setup:intel-arc:win על המחשב)', text: '' };
  }

  const startedAt = Date.now();
  const body = {
    model: targetModel,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
  };

  // Try Alta Capital Base Server proxy first in browser, then localhost:8181, then direct Ollama OpenAI-compatible endpoint
  const isLocalBase = isBrowser && window.location?.port === '8181';
  const endpoints = isBrowser
    ? [
        ...(isLocalBase ? ['/api/local-ai/v1/chat/completions'] : ['http://127.0.0.1:8181/api/local-ai/v1/chat/completions']),
        `${ollamaHost.replace(/\/+$/, '')}/v1/chat/completions`,
      ]
    : [`${ollamaHost.replace(/\/+$/, '')}/v1/chat/completions`];

  let lastErr = 'Ollama request failed';
  for (const ep of endpoints) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!r.ok) {
        lastErr = `HTTP ${r.status}`;
        continue;
      }
      const j = await r.json();
      const text = j?.choices?.[0]?.message?.content || '';
      const latencyMs = Date.now() - startedAt;
      const tokens = Number(j?.usage?.completion_tokens) || Math.max(1, Math.round(text.length / 4));
      const tokPerSec = latencyMs > 0 ? Math.round((tokens / (latencyMs / 1000)) * 10) / 10 : 0;
      return {
        ok: true,
        model: targetModel,
        endpoint: ep,
        text: String(text).trim(),
        latencyMs,
        tokens,
        tokPerSec,
      };
    } catch (err) {
      lastErr = err.message || 'Network error';
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: lastErr, text: '' };
}

// Live Intel Arc GPU Benchmark (measures real tokens/sec + reads /api/ps GPU offload %)
export async function benchmarkIntelArcOllama(model = null, ollamaHost = 'http://127.0.0.1:11434') {
  const res = await callOllamaArc({
    model,
    ollamaHost,
    temperature: 0.1,
    maxTokens: 60,
    system: 'Return strictly compact JSON with keys: verdict, risk_score, reason.',
    prompt: 'Audit Solana launch: liq=$45000, vol24h=$180000, topWallet=2.1%, mintAuth=null, freezeAuth=null, holders=310. Verdict?',
  });
  if (!res.ok) return res;
  const statusAfter = await detectIntelArcOllama({ ollamaHost });
  return {
    ...res,
    gpuOffloadPct: statusAfter.gpuOffloadPct,
    vramGB: statusAfter.vramGB,
    isArcAccelerated: statusAfter.isArcAccelerated,
    runningGpu: statusAfter.runningGpu,
  };
}
