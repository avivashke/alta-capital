// Secret hygiene: secrets are referenced by env var NAME only. Anything that might be
// logged, stored or diffed passes through redact() first.

export const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|_AUTH|AUTH_)/i;

const PATTERNS = [
  /gsk_[A-Za-z0-9]{20,}/g, // Groq
  /sk-(?:or-v1-|or-|proj-|ant-)?[A-Za-z0-9_-]{20,}/g, // OpenAI / OpenRouter / Anthropic style
  /AIza[0-9A-Za-z_-]{30,}/g, // Google
  /gh[pousr]_[A-Za-z0-9]{30,}/g, // GitHub classic
  /github_pat_[A-Za-z0-9_]{30,}/g, // GitHub fine-grained
  /nvapi-[A-Za-z0-9_-]{30,}/g, // NVIDIA
  /csk-[A-Za-z0-9]{20,}/g, // Cerebras
  /hf_[A-Za-z0-9]{30,}/g, // Hugging Face
  /xai-[A-Za-z0-9]{30,}/g, // xAI
];
const BEARER = /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi;

export function secretValues(env = process.env) {
  const out = [];
  for (const [name, value] of Object.entries(env)) {
    if (!value || !SECRET_NAME.test(name)) continue;
    const v = String(value).trim();
    if (v.length >= 8) out.push([name, v]);
  }
  // longest first so overlapping values are fully masked
  return out.sort((a, b) => b[1].length - a[1].length);
}

export function redact(text, env = process.env) {
  let s = String(text ?? '');
  if (!s) return s;
  for (const [name, value] of secretValues(env)) {
    if (s.includes(value)) s = s.split(value).join(`[REDACTED:${name}]`);
  }
  for (const p of PATTERNS) s = s.replace(p, '[REDACTED]');
  s = s.replace(BEARER, '$1[REDACTED]');
  return s;
}

export const containsSecret = (text, env = process.env) => redact(text, env) !== String(text ?? '');

/** Child-process environment without any secret-looking variables. */
export function scrubEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (SECRET_NAME.test(k)) continue;
    if (/^(NODE_OPTIONS|NODE_TEST_CONTEXT|AI_POOL_DB)$/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}
