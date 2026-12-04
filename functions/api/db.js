// Cloudflare Pages Function: /api/db
import { handleCloudflareDbRequest } from '../../cloudflare/db.js';
import { buildApiSecurityHeaders, checkRateLimit, timingSafeEqualStr } from '../../cloudflare/security.js';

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
    const bodyObj = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const result = await handleCloudflareDbRequest(request.method, bodyObj, env);
    return new Response(JSON.stringify(result), { status: 200, headers });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 500, headers });
  }
}
