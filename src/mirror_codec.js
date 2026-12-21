// Shared codec for the Cloudflare D1 state mirror.
// The full state is large (~9 MB JSON), which exceeds the Worker free-plan CPU limit (10 ms)
// and the D1 single-value limit. We gzip it, base64 it, and send it in small text chunks so
// every Worker request stays tiny and cheap: the Worker never parses or merges the state.

const CHUNK_CHARS = 350000;

function bytesToBase64(bytes) {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function gzipTextToBase64(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

export async function base64GzipToText(b64) {
  const bytes = base64ToBytes(b64);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

export function mirrorBaseUrl(endpoint) {
  return String(endpoint || '')
    .replace(/\/api\/db$/i, '')
    .replace(/\/\.netlify\/functions\/db$/i, '')
    .replace(/\/+$/, '');
}

async function fetchT(url, options = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function pushMirrorChunks(endpoint, state, { token = '', timeoutMs = 30000 } = {}) {
  const base = mirrorBaseUrl(endpoint);
  if (!base) throw new Error('Cloud API URL missing');
  const stateText = JSON.stringify(state);
  const b64 = await gzipTextToBase64(stateText);
  const total = Math.max(1, Math.ceil(b64.length / CHUNK_CHARS));
  const gen = `${Date.now()}-${Number(state?.stateRevision) || 0}-${Math.random().toString(36).slice(2, 10)}`;
  const auth = token ? { Authorization: `Bearer ${token}` } : {};

  const uploads = [];
  for (let i = 0; i < total; i++) {
    const part = b64.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
    uploads.push((async () => {
      const res = await fetchT(
        `${base}/api/mirror/chunk?gen=${encodeURIComponent(gen)}&i=${i}&n=${total}`,
        { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8', ...auth }, body: part },
        timeoutMs,
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`Cloud Mirror chunk ${i + 1}/${total} HTTP ${res.status}: ${txt.slice(0, 140)}`);
      }
    })());
  }
  await Promise.all(uploads);

  const commit = await fetchT(`${base}/api/mirror/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({
      gen,
      count: total,
      encoding: 'gzip+b64',
      bytes: stateText.length,
      updatedAt: String(state?.updatedAt || new Date().toISOString()),
      cycles: Number(state?.stats?.cycles) || 0,
      backtests: Number(state?.stats?.backtests) || 0,
      deployments: Number(state?.stats?.deployments) || 0,
      rev: Number(state?.stateRevision) || 0,
      localAi: state?.localAi && typeof state.localAi === 'object' ? state.localAi : null,
    }),
  }, timeoutMs);
  const json = await commit.json().catch(() => null);
  if (!commit.ok || !json?.ok) {
    throw new Error(`Cloud Mirror commit HTTP ${commit.status}: ${json?.error || 'commit failed'}`);
  }
  return json;
}

export async function pullMirrorState(endpoint, { token = '', timeoutMs = 30000 } = {}) {
  const base = mirrorBaseUrl(endpoint);
  if (!base) throw new Error('Cloud API URL missing');
  const res = await fetchT(`${base}/api/mirror/state?t=${Date.now()}`, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  }, timeoutMs);
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Cloud Mirror state HTTP ${res.status}: ${txt.slice(0, 140)}`);
  }
  const ct = res.headers.get('content-type') || '';
  const text = await res.text();
  if (ct.includes('json')) return JSON.parse(text);
  const stateText = await base64GzipToText(text.trim());
  return JSON.parse(stateText);
}
