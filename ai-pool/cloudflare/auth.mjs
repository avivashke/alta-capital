// Web Crypto auth helpers for Cloudflare Worker (and Node 24 tests).
// Supports PBKDF2-SHA256 password hashes (`pbkdf2$<iters>$<saltHex>$<hashHex>`),
// plain fallback `AI_POOL_ADMIN_PASSWORD`, and separate `AI_POOL_WORKER_TOKEN`.

const enc = new TextEncoder();

export function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const clean = String(hex || '').trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function timingSafeEqualStr(a, b) {
  const ba = enc.encode(String(a ?? ''));
  const bb = enc.encode(String(b ?? ''));
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(text)));
  return toHex(digest);
}

export async function hashPasswordPbkdf2(password, iterations = 100_000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return `pbkdf2$${iterations}$${toHex(salt)}$${toHex(bits)}`;
}

export async function verifyAdminPassword(password, env) {
  const candidate = String(password || '');
  if (!candidate) return false;
  const hashSpec = String(env.AI_POOL_ADMIN_PASSWORD_HASH || '').trim();
  if (hashSpec.startsWith('pbkdf2$')) {
    const [, iterStr, saltHex, expectedHex] = hashSpec.split('$');
    const iterations = Math.min(300_000, Math.max(10_000, Number(iterStr) || 100_000));
    const salt = fromHex(saltHex);
    const key = await crypto.subtle.importKey('raw', enc.encode(candidate), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      key,
      256,
    );
    return timingSafeEqualStr(toHex(bits), expectedHex);
  }
  const plain = String(env.AI_POOL_ADMIN_PASSWORD || '');
  if (!plain) return false;
  return timingSafeEqualStr(candidate, plain);
}

export async function verifyWorkerToken(request, env, db = null) {
  const auth = request.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return { ok: false };
  const token = m[1].trim();
  const expected = String(env.AI_POOL_WORKER_TOKEN || '').trim();
  if (expected && timingSafeEqualStr(token, expected)) {
    return { ok: true, scope: 'global' };
  }
  if (db) {
    const tokenHash = await sha256Hex(token);
    const row = await db.prepare('SELECT worker_id, name FROM worker_tokens WHERE token_hash=? AND revoked=0')
      .bind(tokenHash)
      .first();
    if (row) return { ok: true, scope: 'worker', workerId: row.worker_id, name: row.name };
  }
  return { ok: false };
}

export function parseCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export async function createSession(db, userLabel = 'Aviv', ttlMs = 7 * 24 * 3600_000, now = Date.now()) {
  const rawBytes = crypto.getRandomValues(new Uint8Array(32));
  const rawToken = toHex(rawBytes);
  const csrfToken = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = now + ttlMs;
  await db.prepare('INSERT INTO sessions(token_hash, user_label, csrf_token, created_at, expires_at) VALUES (?,?,?,?,?)')
    .bind(tokenHash, userLabel, csrfToken, now, expiresAt)
    .run();
  return { rawToken, csrfToken, expiresAt };
}

export async function verifySession(request, db, env, now = Date.now()) {
  // Optional Cloudflare Access header if configured on the zone
  const cfEmail = request.headers.get('cf-access-authenticated-user-email');
  if (cfEmail && env.CF_ACCESS_ALLOWED_EMAIL) {
    if (timingSafeEqualStr(cfEmail.toLowerCase(), String(env.CF_ACCESS_ALLOWED_EMAIL).toLowerCase())) {
      return { ok: true, user: cfEmail, csrfToken: '' };
    }
  }
  const rawToken = parseCookie(request, 'ai_pool_session');
  if (!rawToken) return { ok: false };
  const tokenHash = await sha256Hex(rawToken);
  const row = await db.prepare('SELECT user_label, csrf_token, expires_at FROM sessions WHERE token_hash=?')
    .bind(tokenHash)
    .first();
  if (!row || row.expires_at <= now) return { ok: false };
  return { ok: true, user: row.user_label || 'Aviv', csrfToken: row.csrf_token || '', tokenHash };
}

export function verifyCsrf(request, session) {
  if (!session?.csrfToken) return true; // CF Access header mode
  const hdr = request.headers.get('x-csrf-token') || '';
  return timingSafeEqualStr(hdr, session.csrfToken);
}

export function canonicalJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

export async function hashActionPayload(action, workspace, payload) {
  return sha256Hex(canonicalJson({ action, workspace: workspace || '', payload: payload || {} }));
}
