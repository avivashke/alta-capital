// Cloudflare Pages Function: /api/mirror
// Pages has no D1 binding, so the raw state mirror write is proxied to the Worker that owns
// the D1 mirror. The body is passed through as raw text (no JSON parse on the edge).
const WORKER_MIRROR = 'https://alta-capital.avivashke95.workers.dev';

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405, headers });
  }
  try {
    const raw = await request.text();
    const auth = request.headers.get('authorization');
    const proxied = await fetch(`${WORKER_MIRROR}/api/mirror${url.search}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: auth } : {}),
      },
      body: raw,
    });
    const txt = await proxied.text();
    return new Response(txt, { status: proxied.status, headers });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers });
  }
}
