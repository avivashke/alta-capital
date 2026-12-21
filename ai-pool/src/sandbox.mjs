import { exec } from 'node:child_process';
import { audit } from './db.mjs';
import { redact, scrubEnv } from './redact.mjs';
import { tail } from './util.mjs';

const DEFAULT_ALLOW = new Set([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun',
  'python', 'python3', 'py', 'pytest', 'pip',
  'git', 'tsc', 'eslint', 'prettier', 'vitest', 'jest',
  'cargo', 'go', 'dotnet',
]);

// Shell metacharacters / dangerous patterns blocked in sandboxed commands
const BLOCKED_PATTERNS = [
  /[|;&`><]/, // no pipes, chaining, or redirection in sandboxed commands
  /\$\(/,
  /\brm\s+-rf\b/i,
  /\bdel\s+\/[sq]/i,
  /\bformat\b/i,
  /\bshutdown\b/i,
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bcurl\b|\bwget\b|\binvoke-webrequest\b/i,
];

export function validateCommand(cmd, { extraAllow = [] } = {}) {
  const s = String(cmd || '').trim();
  if (!s) return { ok: false, reason: 'empty command' };
  for (const pat of BLOCKED_PATTERNS) {
    if (pat.test(s)) return { ok: false, reason: `blocked pattern: ${pat}` };
  }
  const exe = s.split(/\s+/)[0].replace(/\.exe$/i, '').toLowerCase();
  const allowed = new Set([...DEFAULT_ALLOW, ...extraAllow.map((x) => x.toLowerCase())]);
  if (!allowed.has(exe)) {
    return { ok: false, reason: `executable "${exe}" is not in sandbox allowlist` };
  }
  return { ok: true, exe };
}

export function runSandboxed(cmd, {
  cwd, timeoutMs = 60_000, maxOutput = 16_000, extraAllow = [], db = null, actor = 'worker',
} = {}) {
  const check = validateCommand(cmd, { extraAllow });
  if (!check.ok) {
    audit(db, { actor, action: 'sandbox_exec', target: cmd, allowed: false, detail: check.reason });
    return Promise.resolve({
      ok: false, exitCode: -1, stdout: '', stderr: `Sandbox blocked: ${check.reason}`,
      timedOut: false, blocked: true, durationMs: 0,
    });
  }

  audit(db, { actor, action: 'sandbox_exec', target: cmd, allowed: true, detail: `cwd=${cwd}` });
  const started = Date.now();

  return new Promise((resolve) => {
    exec(
      cmd,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: scrubEnv(process.env),
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        const durationMs = Date.now() - started;
        const timedOut = Boolean(err?.killed && err?.signal === 'SIGTERM');
        const exitCode = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        resolve({
          ok: exitCode === 0 && !timedOut,
          exitCode,
          stdout: tail(redact(stdout), maxOutput),
          stderr: tail(redact(stderr), maxOutput),
          timedOut,
          blocked: false,
          durationMs,
        });
      },
    );
  });
}
