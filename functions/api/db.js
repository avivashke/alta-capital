// Cloudflare Pages Function: /api/db
// Pages has no D1 binding. When env.DB is missing, the request is proxied to the Worker that
// owns the Cloudflare D1 mirror, so alta-capital.pages.dev reflects the same state as the
// Worker site. The raw request body is forwarded as text (no JSON parse on the edge).
import { handleCloudflareDbRequest } from '../../cloudflare/db.js';
import { buildApiSecurityHeaders, checkRateLimit, timingSafeEqualStr } from '../../cloudflare/security.js';

const WORKER_MIRROR = 'https://alta-capital.avivashke95.workers.dev';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildApiSecurityHeaders(request, env),
  };
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (request.method === 'POST') {
    const token = String(env.API_WRITE_TOKEN || env.INGEST_TOKEN || '').trim();
    if (token) {
      const auth = request.headers.get('Authorization') || '';
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!timingSafeEqualStr(bearer, token)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), { status: 401, headers });
      }
    }
    const rl = checkRateLimit(request, 'pages_db_post', 40, 60_000);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }), {
        status: 429,
        headers: { ...headers, 'Retry-After': String(rl.retryAfterSec) },
      });
    }
  }
  try {
    if (!env.DB) {
      // Proxy to the Worker D1 mirror (raw body pass-through, no parse).
      const url = new URL(request.url);
      const raw = request.method === 'POST' ? await request.text() : undefined;
      const auth = request.headers.get('authorization');
      const proxied = await fetch(`${WORKER_MIRROR}/api/db${url.search}`, {
        method: request.method,
        headers: {
          'Content-Type': 'application/json',
          ...(auth ? { Authorization: auth } : {}),
        },
        body: raw,
      });
      const txt = await proxied.text();
      return new Response(txt, { status: proxied.status, headers });
    }
    const bodyObj = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const result = await handleCloudflareDbRequest(request.method, bodyObj, env);
    return new Response(JSON.stringify(result), { status: 200, headers });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 500, headers });
  }
}
