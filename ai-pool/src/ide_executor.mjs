import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { redact, scrubEnv } from './redact.mjs';
import { tail } from './util.mjs';

const execFileAsync = promisify(execFile);

const FORBIDDEN_FILE_PATTERNS = [
  /^\.env($|\.)/i, // .env, .env.local, .env.production (allow .env.example)
  /\.(pem|key|pfx|p12)$/i,
  /^pool\.db/i,
  /(^|[\\/])\.git([\\/]|$)/i,
  /(^|[\\/])data[\\/]pool\.db/i,
  /(^|[\\/])\.wrangler([\\/]|$)/i,
];

const BLOCKED_SHELL_PATTERNS = [
  /\brm\s+-rf\s+[\/\\]/i,
  /\bdel\s+\/[sq]/i,
  /\bformat\b/i,
  /\bshutdown\b/i,
  /\bGet-Content\b.*\.env\b/i,
  /\bcat\s+.*\.env\b/i,
  /\btype\s+.*\.env\b/i,
  /\.wrangler[\\/]config/i,
  /\bSet-MpPreference\b/i,
  /\bnetsh\s+advfirewall\b/i,
];

export function resolveWorkspace(workspace, allowedRepos = [], projects = []) {
  if (!workspace) throw new Error('workspace is required');
  const abs = path.resolve(String(workspace));
  const candidates = [
    ...allowedRepos.map((p) => path.resolve(String(p)).toLowerCase()),
    ...projects.map((p) => path.resolve(String(p.repo_path)).toLowerCase()),
  ];
  if (!candidates.includes(abs.toLowerCase())) {
    throw new Error(`Workspace "${abs}" is not in AI_POOL_ALLOWED_REPOS`);
  }
  if (!fs.existsSync(abs)) throw new Error(`Workspace does not exist: ${abs}`);
  return abs;
}

export function resolveSafePath(workspaceRoot, relPath = '', { allowRoot = false } = {}) {
  const raw = String(relPath || '').replace(/\0/g, '').trim();
  if (!raw || raw === '.') {
    if (allowRoot) return { abs: workspaceRoot, rel: '.' };
    throw new Error('path is required');
  }
  if (path.isAbsolute(raw)) throw new Error('Absolute paths are not allowed');
  const norm = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (norm === '..' || norm.startsWith('../') || norm.includes('/../')) {
    throw new Error(`Path traversal blocked: ${relPath}`);
  }
  const abs = path.resolve(workspaceRoot, norm);
  const rootPrefix = path.resolve(workspaceRoot) + path.sep;
  if (abs !== path.resolve(workspaceRoot) && !abs.startsWith(rootPrefix)) {
    throw new Error(`Path escapes workspace: ${relPath}`);
  }
  const base = path.basename(abs);
  if (base !== '.env.example') {
    for (const pat of FORBIDDEN_FILE_PATTERNS) {
      if (pat.test(norm) || pat.test(base)) {
        throw new Error(`Access to protected/secret path blocked: ${norm}`);
      }
    }
  }
  return { abs, rel: norm };
}

function listTree(rootDir, dir, prefix = '', out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', '.wrangler', '.ai-pool', 'dist', '__pycache__'].includes(ent.name)) continue;
    if (ent.name !== '.env.example' && /^\.env($|\.)/i.test(ent.name)) continue;
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    out.push({ path: rel, type: ent.isDirectory() ? 'dir' : 'file' });
    if (out.length >= 400) break;
    if (ent.isDirectory()) listTree(rootDir, path.join(dir, ent.name), rel, out);
    if (out.length >= 400) break;
  }
  return out;
}

function searchFiles(dir, query, prefix = '', matches = []) {
  const q = String(query || '').toLowerCase();
  if (!q) return matches;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', '.wrangler', '.ai-pool', 'dist'].includes(ent.name)) continue;
    if (ent.name !== '.env.example' && /^\.env($|\.)/i.test(ent.name)) continue;
    const full = path.join(dir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      searchFiles(full, query, rel, matches);
    } else {
      try {
        if (fs.statSync(full).size > 200_000) continue;
        const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(q)) {
            matches.push({ file: rel, line: i + 1, text: redact(lines[i]).slice(0, 220) });
            if (matches.length >= 100) return matches;
          }
        }
      } catch { /* ignore binary */ }
    }
    if (matches.length >= 100) break;
  }
  return matches;
}

function lineDiff(before, after, relPath) {
  const a = String(before ?? '').split(/\r?\n/);
  const b = String(after ?? '').split(/\r?\n/);
  const out = [`--- a/${relPath}`, `+++ b/${relPath}`];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (a[i] === b[i]) continue;
    if (a[i] !== undefined) out.push(`-${a[i]}`);
    if (b[i] !== undefined) out.push(`+${b[i]}`);
    if (out.length > 200) { out.push('... [diff truncated]'); break; }
  }
  return redact(out.join('\n'));
}

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function validateBrowserUrl(rawUrl) {
  const u = new URL(String(rawUrl || ''));
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`Blocked URL protocol: ${u.protocol}`);
  const host = u.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error(`Blocked metadata host: ${host}`);
  }
  return u.toString();
}

async function runCdpBrowser({ url, act = null }) {
  const exe = findBrowserExe();
  if (!exe) throw new Error('No headless browser (Edge/Chrome) found on ASUS');
  const safeUrl = validateBrowserUrl(url);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-cdp-'));
  const proc = spawn(exe, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDir}`,
    'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Browser DevTools startup timeout')), 15_000);
      let buf = '';
      const onData = (d) => {
        buf += d.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      proc.stderr.on('data', onData);
      proc.stdout.on('data', onData);
      proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Browser exited (${code})`)); });
    });

    // Attach to first page target via HTTP /json/list
    const port = new URL(wsUrl).port;
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const pageWsUrl = targets.find((t) => t.type === 'page')?.webSocketDebuggerUrl || wsUrl;

    const ws = new WebSocket(pageWsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (e) => reject(new Error(e.message || 'CDP WebSocket error')), { once: true });
    });

    let msgId = 0;
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      const timer = setTimeout(() => reject(new Error(`CDP ${method} timeout`)), 15_000);
      const onMsg = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id !== id) return;
        ws.removeEventListener('message', onMsg);
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Page.navigate', { url: safeUrl });
    await new Promise((r) => setTimeout(r, 1500));

    if (act) {
      const sel = JSON.stringify(String(act.selector || ''));
      const checkRes = await cdp('Runtime.evaluate', {
        expression: `(() => { const el = document.querySelector(${sel}); if (!el) return 'NOT_FOUND'; if (el.type === 'password') return 'PASSWORD_BLOCKED'; return 'OK'; })()`,
        returnByValue: true,
      });
      const status = checkRes.result?.value;
      if (status === 'NOT_FOUND') throw new Error(`Selector not found: ${act.selector}`);
      if (status === 'PASSWORD_BLOCKED') throw new Error('Refusing to interact with password input');

      if (act.type === 'click') {
        await cdp('Runtime.evaluate', { expression: `document.querySelector(${sel}).click()` });
      } else if (act.type === 'type') {
        const val = JSON.stringify(String(act.text || ''));
        await cdp('Runtime.evaluate', {
          expression: `(() => { const el = document.querySelector(${sel}); el.focus(); el.value = ${val}; el.dispatchEvent(new Event('input', {bubbles:true})); })()`,
        });
      }
      await new Promise((r) => setTimeout(r, 800));
    }

    const summaryRes = await cdp('Runtime.evaluate', {
      expression: `({ title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, 3000) })`,
      returnByValue: true,
    });
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    ws.close();
    const val = summaryRes.result?.value || {};
    return {
      title: redact(val.title || ''),
      url: val.url || safeUrl,
      textSummary: redact(val.text || ''),
      screenshotBase64: shot.data || '',
      browser: path.basename(exe),
    };
  } finally {
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export function createIdeExecutor({ allowedRepos = [], pool }) {
  let shellProc = null;
  let shellWorkspace = null;
  let shellBuffer = '';
  let shellExpiresAt = 0;
  const devServers = new Map(); // workspace -> { proc, command, log, url }

  function runSpawned(exe, args, { cwd, timeoutMs = 60_000, useScrubEnv = true, onStream = null } = {}) {
    return new Promise((resolve) => {
      const child = spawn(exe, args, {
        cwd,
        env: useScrubEnv ? scrubEnv(process.env) : process.env,
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }, timeoutMs);

      child.stdout.on('data', (d) => {
        const s = redact(d.toString());
        stdout = tail(stdout + s, 60_000);
        if (onStream) onStream({ stdout: s, stderr: '' });
      });
      child.stderr.on('data', (d) => {
        const s = redact(d.toString());
        stderr = tail(stderr + s, 30_000);
        if (onStream) onStream({ stdout: '', stderr: s });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ ok: code === 0 && !timedOut, exitCode: code ?? (timedOut ? 124 : 1), stdout, stderr, timedOut });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ ok: false, exitCode: 1, stdout, stderr: redact(err.message), timedOut: false });
      });
    });
  }

  async function executeAction(act, { onStream = null } = {}) {
    const projects = pool.context.listProjects();
    const ws = resolveWorkspace(act.workspace, allowedRepos, projects);
    const p = act.payload || {};

    switch (act.action) {
      case 'fs.tree': {
        return { ok: true, result: { entries: listTree(ws, ws) } };
      }
      case 'fs.read': {
        const { abs, rel } = resolveSafePath(ws, p.path);
        const stat = fs.statSync(abs);
        if (stat.size > 200_000) throw new Error('File too large (>200KB)');
        const content = redact(fs.readFileSync(abs, 'utf8'));
        return { ok: true, result: { path: rel, content, size: stat.size } };
      }
      case 'fs.search': {
        return { ok: true, result: { matches: searchFiles(ws, p.query) } };
      }
      case 'fs.write': {
        const { abs, rel } = resolveSafePath(ws, p.path);
        const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
        const after = String(p.content ?? '');
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, after, 'utf8');
        return { ok: true, result: { path: rel, diff: lineDiff(before, after, rel) } };
      }
      case 'fs.rename': {
        const from = resolveSafePath(ws, p.from);
        const to = resolveSafePath(ws, p.to);
        fs.mkdirSync(path.dirname(to.abs), { recursive: true });
        fs.renameSync(from.abs, to.abs);
        return { ok: true, result: { from: from.rel, to: to.rel } };
      }
      case 'fs.delete': {
        const { abs, rel } = resolveSafePath(ws, p.path);
        if (!fs.existsSync(abs)) throw new Error(`File not found: ${rel}`);
        fs.unlinkSync(abs);
        return { ok: true, result: { deleted: rel } };
      }

      // Persistent shell session (non-PTY piped PowerShell)
      case 'term.start': {
        if (shellProc) { try { shellProc.kill(); } catch { /* ignore */ } }
        shellBuffer = '';
        shellWorkspace = ws;
        shellExpiresAt = Date.now() + 15 * 60_000;
        shellProc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', '-'], {
          cwd: ws,
          env: scrubEnv(process.env),
          windowsHide: true,
        });
        const onOut = (d) => { shellBuffer = tail(shellBuffer + redact(d.toString()), 32_000); };
        shellProc.stdout.on('data', onOut);
        shellProc.stderr.on('data', onOut);
        shellProc.on('exit', () => { shellProc = null; });
        return { ok: true, result: { active: true, note: 'Persistent PowerShell pipe (non-PTY)', expiresAt: shellExpiresAt } };
      }
      case 'term.stdin': {
        if (!shellProc || Date.now() > shellExpiresAt) throw new Error('No active shell session (start one first)');
        const line = String(p.input || '');
        for (const pat of BLOCKED_SHELL_PATTERNS) {
          if (pat.test(line)) throw new Error(`Blocked shell command pattern: ${pat}`);
        }
        shellProc.stdin.write(line + '\r\n');
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, result: { output: shellBuffer } };
      }
      case 'term.read': {
        return {
          ok: true,
          result: { active: Boolean(shellProc && Date.now() <= shellExpiresAt), workspace: shellWorkspace, output: shellBuffer },
        };
      }
      case 'term.kill': {
        if (shellProc) { try { shellProc.kill('SIGKILL'); } catch { /* ignore */ } shellProc = null; }
        return { ok: true, result: { active: false } };
      }
      case 'term.exec': {
        const cmd = String(p.command || '').trim();
        if (!cmd) throw new Error('command is required');
        for (const pat of BLOCKED_SHELL_PATTERNS) {
          if (pat.test(cmd)) throw new Error(`Blocked command pattern: ${pat}`);
        }
        const timeoutMs = Math.min(300_000, Math.max(2000, Number(p.timeoutMs) || 60_000));
        const r = await runSpawned('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', cmd], { cwd: ws, timeoutMs, onStream });
        return { ok: r.ok, exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, error: r.ok ? null : (r.stderr || `Exit ${r.exitCode}`) };
      }
      case 'term.dev_start': {
        const cmd = String(p.command || 'npm run ui').trim();
        for (const pat of BLOCKED_SHELL_PATTERNS) {
          if (pat.test(cmd)) throw new Error(`Blocked dev command: ${pat}`);
        }
        const prev = devServers.get(ws);
        if (prev) { try { prev.proc.kill('SIGKILL'); } catch { /* ignore */ } }
        const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', cmd], {
          cwd: ws, env: scrubEnv(process.env), windowsHide: true,
        });
        const entry = { proc: child, command: cmd, log: '' };
        const onOut = (d) => { entry.log = tail(entry.log + redact(d.toString()), 16_000); };
        child.stdout.on('data', onOut);
        child.stderr.on('data', onOut);
        devServers.set(ws, entry);
        await new Promise((r) => setTimeout(r, 1500));
        const urlMatch = entry.log.match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+/i);
        return { ok: true, result: { running: true, command: cmd, url: urlMatch?.[0] || null, log: entry.log } };
      }
      case 'term.dev_stop': {
        const entry = devServers.get(ws);
        if (entry) { try { entry.proc.kill('SIGKILL'); } catch { /* ignore */ } devServers.delete(ws); }
        return { ok: true, result: { stopped: true } };
      }
      case 'term.ports': {
        const r = await runSpawned('powershell.exe', ['-NoProfile', '-Command', 'Get-NetTCPConnection -State Listen | Select-Object -First 25 LocalAddress,LocalPort,OwningProcess | Format-Table -AutoSize'], { cwd: ws, timeoutMs: 10_000 });
        return { ok: r.ok, stdout: r.stdout, stderr: r.stderr, result: { ports: r.stdout } };
      }

      // GitHub / Git operations
      case 'git.status': {
        const st = await execFileAsync('git', ['status', '--short', '--branch'], { cwd: ws, env: scrubEnv(process.env) });
        const lg = await execFileAsync('git', ['log', '-n', '8', '--oneline'], { cwd: ws, env: scrubEnv(process.env) });
        return { ok: true, result: { status: st.stdout.trim(), log: lg.stdout.trim() } };
      }
      case 'git.diff': {
        const args = p.staged ? ['diff', '--cached'] : ['diff'];
        const d = await execFileAsync('git', args, { cwd: ws, env: scrubEnv(process.env), maxBuffer: 2 * 1024 * 1024 });
        return { ok: true, result: { diff: redact(d.stdout).slice(0, 50_000) } };
      }
      case 'git.branches': {
        const b = await execFileAsync('git', ['branch', '-a'], { cwd: ws, env: scrubEnv(process.env) });
        return { ok: true, result: { branches: b.stdout.trim() } };
      }
      case 'git.branch': {
        const name = String(p.branch || '').trim();
        if (!/^[a-zA-Z0-9._/-]+$/.test(name)) throw new Error('Invalid branch name');
        const args = p.create ? ['checkout', '-b', name] : ['checkout', name];
        const r = await runSpawned('git', args, { cwd: ws, onStream });
        return { ok: r.ok, exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr };
      }
      case 'git.commit': {
        const msg = String(p.message || '').trim();
        if (!msg) throw new Error('commit message is required');
        await runSpawned('git', ['add', '-A'], { cwd: ws });
        const r = await runSpawned('git', ['commit', '-m', msg], { cwd: ws, onStream });
        const sha = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: ws })).stdout.trim();
        return { ok: r.ok, exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, result: { commit: sha } };
      }
      case 'git.pull': {
        const r = await runSpawned('git', ['pull', '--ff-only'], { cwd: ws, onStream });
        return { ok: r.ok, exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr };
      }
      case 'git.push': {
        if (p.force && !p.allowForce) throw new Error('Force push is blocked');
        const branch = (await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ws })).stdout.trim();
        const head = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: ws })).stdout.trim();
        if (p.branch && p.branch !== branch) throw new Error(`Branch mismatch: current=${branch}, expected=${p.branch}`);
        if (p.commit && p.commit !== head) throw new Error(`Commit mismatch: HEAD=${head}, expected=${p.commit}`);
        const args = p.force ? ['push', '--force-with-lease', 'origin', branch] : ['push', 'origin', branch];
        const r = await runSpawned('git', args, { cwd: ws, useScrubEnv: false, onStream });
        return { ok: r.ok, exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, result: { branch, commit: head } };
      }

      // Cloudflare Wrangler operations (secret names only, never values)
      case 'cf.status': {
        const cfDir = fs.existsSync(path.join(ws, 'cloudflare')) ? path.join(ws, 'cloudflare') : ws;
        const w = await runSpawned('npx.cmd', ['--yes', 'wrangler', 'whoami'], { cwd: cfDir, useScrubEnv: false, timeoutMs: 30_000 });
        return { ok: w.ok, exitCode: w.exitCode, stdout: redact(w.stdout), stderr: redact(w.stderr), result: { whoami: redact(w.stdout) } };
      }
      case 'cf.d1_list': {
        const cfDir = fs.existsSync(path.join(ws, 'cloudflare')) ? path.join(ws, 'cloudflare') : ws;
        const r = await runSpawned('npx.cmd', ['--yes', 'wrangler', 'd1', 'list'], { cwd: cfDir, useScrubEnv: false, timeoutMs: 30_000 });
        return { ok: r.ok, exitCode: r.exitCode, stdout: redact(r.stdout), stderr: redact(r.stderr) };
      }
      case 'cf.d1_migrate': {
        const cfDir = fs.existsSync(path.join(ws, 'cloudflare')) ? path.join(ws, 'cloudflare') : ws;
        const dbName = String(p.database || 'ai-pool-db');
        const r = await runSpawned('npx.cmd', ['--yes', 'wrangler', 'd1', 'execute', dbName, '--remote', '--file=schema.sql', '--yes'], { cwd: cfDir, useScrubEnv: false, timeoutMs: 60_000, onStream });
        return { ok: r.ok, exitCode: r.exitCode, stdout: redact(r.stdout), stderr: redact(r.stderr) };
      }
      case 'cf.deploy': {
        const cfDir = fs.existsSync(path.join(ws, 'cloudflare')) ? path.join(ws, 'cloudflare') : ws;
        const r = await runSpawned('npx.cmd', ['--yes', 'wrangler', 'deploy'], { cwd: cfDir, useScrubEnv: false, timeoutMs: 120_000, onStream });
        const ver = r.stdout.match(/Current Version ID:\s*([a-f0-9-]+)/i)?.[1] || null;
        const url = r.stdout.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i)?.[0] || null;
        return { ok: r.ok, exitCode: r.exitCode, stdout: redact(r.stdout), stderr: redact(r.stderr), result: { versionId: ver, url } };
      }

      // Headless browser (Edge/Chrome CDP)
      case 'browser.inspect': {
        const res = await runCdpBrowser({ url: p.url });
        return { ok: true, result: res };
      }
      case 'browser.act': {
        const res = await runCdpBrowser({ url: p.url, act: { type: p.type, selector: p.selector, text: p.text } });
        return { ok: true, result: res };
      }

      default:
        throw new Error(`Unsupported action: ${act.action}`);
    }
  }

  return { executeAction };
}
