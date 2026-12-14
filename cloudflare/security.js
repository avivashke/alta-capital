// Shared Edge Security Utilities for Alta Capital (Cloudflare Workers, Pages Functions & Node)

const DEFAULT_ALLOWED_ORIGINS = [
  'https://alta-capital.pages.dev',
  'https://alta-capital.avivashke95.workers.dev',
  'http://localhost:8181',
  'http://127.0.0.1:8181',
  'http://localhost:8787',
  'http://127.0.0.1:8787',
  'http://localhost:8788',
  'http://127.0.0.1:8788',
];

export const LLM_ALLOWED_HOSTS = new Set([
  'api.openai.com',
  'api.anthropic.com',
  'api.groq.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.together.xyz',
  'api.fireworks.ai',
  'api.cerebras.ai',
  'api.sambanova.ai',
  'models.github.ai',
  'router.huggingface.co',
  'llm.chutes.ai',
  'integrate.api.nvidia.com',
  'api.z.ai',
  'api.cohere.ai',
  'api.x.ai',
  'text.pollinations.ai',
]);

export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: https:",
  "connect-src 'self' https: wss: http://127.0.0.1:11434 http://localhost:11434 http://127.0.0.1:8181 http://localhost:8181 http://127.0.0.1:8000 http://localhost:8000 http://127.0.0.1:1234 http://localhost:1234",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export function resolveAllowedOrigin(request, env = {}) {
  const origin = request?.headers?.get?.('Origin') || '';
  if (!origin) return null;

  const rawConfigured = String(env.ALLOWED_ORIGINS || '').trim();
  const configured = rawConfigured
    ? rawConfigured.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const allowlist = configured.includes('*')
    ? DEFAULT_ALLOWED_ORIGINS
    : [...new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured])];

  // Always allow same-origin requests
  try {
    if (request?.url && new URL(request.url).origin === origin) return origin;
  } catch { /* ignore */ }

  if (allowlist.includes(origin)) return origin;

  // Allow Cloudflare Pages preview subdomains for this project
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.alta-capital.pages.dev')) {
      return origin;
    }
  } catch { /* ignore */ }

  return null;
}

export function buildCorsHeaders(request, env = {}, methods = 'GET, POST, OPTIONS') {
  const allowedOrigin = resolveAllowedOrigin(request, env);
  const headers = {
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key, anthropic-version',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

export function buildApiSecurityHeaders(request, env = {}, methods = 'GET, POST, OPTIONS') {
  return {
    ...SECURITY_HEADERS,
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
    ...buildCorsHeaders(request, env, methods),
  };
}

export function withPageSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const ct = headers.get('Content-Type') || '';
  if (ct.includes('text/html')) {
    headers.set('Content-Security-Policy', PAGE_CSP);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function timingSafeEqualStr(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  const enc = new TextEncoder();
  const bufA = enc.encode(strA);
  const bufB = enc.encode(strB);
  const len = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
  }
  return diff === 0 && bufA.length > 0;
}

export function isPrivateOrUnsafeHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::' ||
    h === '::1' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    /^(fc|fd)[0-9a-f]{2}:/i.test(h) ||
    /^fe80:/i.test(h)
  ) {
    return true;
  }
  return false;
}

export function isSafeExternalHttpsUrl(raw, allowedHosts = null) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    if (isPrivateOrUnsafeHost(u.hostname)) return false;
    if (allowedHosts && !allowedHosts.has(u.hostname.toLowerCase())) return false;
    return true;
  } catch {
    return false;
  }
}

const rateBuckets = new Map();

export function checkRateLimit(request, bucketName, maxReq = 30, windowMs = 60_000) {
  const ip = request?.headers?.get?.('CF-Connecting-IP')
    || request?.headers?.get?.('X-Forwarded-For')?.split(',')[0]?.trim()
    || 'local';
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }
  entry.count += 1;
  if (entry.count > maxReq) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

export function isSensitiveAssetPath(pathname) {
  const p = String(pathname || '').toLowerCase();
  if (p === '/.well-known/security.txt') return false;
  const segments = p.split('/').filter(Boolean);
  if (segments.some((s) => s.startsWith('.'))) return true;
  const blockedPrefixes = [
    '/cloudflare',
    '/netlify',
    '/functions',
    '/runner',
    '/scripts',
    '/workers',
  ];
  if (blockedPrefixes.some((pref) => p === pref || p.startsWith(pref + '/'))) return true;
  const blockedExact = new Set([
    '/server.mjs',
    '/cron_worker.mjs',
    '/ai_research.mjs',
    '/package.json',
    '/package-lock.json',
    '/wrangler.toml',
    '/netlify.toml',
    '/dockerfile',
    '/docker-compose.yml',
    '/data/db.json',
    '/data/alta.db',
  ]);
  if (blockedExact.has(p)) return true;
  if (/\.(db|db-shm|db-wal|sqlite|sqlite3|log|env|mjs)$/i.test(p)) return true;
  return false;
}
