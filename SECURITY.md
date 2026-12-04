# Security Policy · מדיניות אבטחת מידע — Alta Capital

## Supported Versions
Only the latest `main` branch and active Cloudflare Workers / Pages deployments are actively maintained with security updates.

## Reporting a Vulnerability
If you discover a security vulnerability, exposed credential, SSRF vector, or privacy risk, please report it privately rather than opening a public issue:
- **Email:** `avivashke95@gmail.com`
- **Target Response SLA:** Initial acknowledgment within 72 hours.

Please include reproduction steps, affected endpoint/file, and potential impact.

## Security Controls Implemented
- Strict static-asset allowlist in `server.mjs` and Cloudflare Worker (`cloudflare/worker.js`) preventing exposure of `.env`, local databases, or server-side scripts.
- SSRF allowlist & private/loopback IP blocking on LLM and webhook bridges (`cloudflare/security.js`, `cloudflare/llm.js`, `cloudflare/prop-bridge.js`).
- Origin-checked CORS (`ALLOWED_ORIGINS`), constant-time token verification (`timingSafeEqualStr`), request payload caps, and per-IP rate limiting.
- Full HTTP security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`).
- Aligned with OWASP ASVS guidelines and the Israeli Protection of Privacy Regulations (Data Security), 5777-2017.
