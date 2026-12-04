// Cloudflare Pages Function: /api/llm
import { handleCloudflareLlmRequest } from '../../cloudflare/llm.js';
import { buildApiSecurityHeaders, checkRateLimit } from '../../cloudflare/security.js';

export async function onRequest(context) {
  const { request, env } = context;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildApiSecurityHeaders(request, env),
  };
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  const rl = checkRateLimit(request, 'pages_llm', 30, 60_000);
  if (!rl.allowed) {
    return new Response(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }), {
      status: 429,
      headers: { ...headers, 'Retry-After': String(rl.retryAfterSec) },
    });
  }
  try {
    const result = await handleCloudflareLlmRequest(request, env);
    if (result.isRaw) {
      return new Response(result.text, {
        status: result.status,
        headers,
      });
    }
    return new Response(JSON.stringify(result), { status: 200, headers });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers });
  }
}
