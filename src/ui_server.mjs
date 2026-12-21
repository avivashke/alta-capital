import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ApprovalRequiredError } from './gate.mjs';
import { redact } from './redact.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

async function readJsonBody(req, limitBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function readReviewFile(filePath, maxChars = 60_000) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  const txt = fs.readFileSync(filePath, 'utf8');
  return redact(txt.length > maxChars ? `${txt.slice(0, maxChars)}\n... [truncated]` : txt);
}

export function createUiServer({ pool, host = '127.0.0.1', port = 4173, htmlPath = null } = {}) {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing non-loopback bind host "${host}". Dashboard is localhost-only (127.0.0.1).`);
  }

  const uiFile = htmlPath || path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'ui.html');

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${host}`);
      const p = url.pathname;
      const m = req.method || 'GET';

      if (m === 'GET' && p === '/') {
        const html = fs.readFileSync(uiFile, 'utf8');
        return sendHtml(res, 200, html);
      }

      if (m === 'GET' && p === '/api/overview') {
        const status = pool.status();
        const tasks = pool.listTasks({ limit: 50 });
        const calls = pool.recentCalls(40);
        const audit = pool.recentAudit(30);
        const reviews = pool.gate.listReviews();
        const projects = pool.context.listProjects().map((proj) => pool.context.loadBundle(proj.id));
        return sendJson(res, 200, { ok: true, status, tasks, calls, audit, reviews, projects });
      }

      if (m === 'GET' && p === '/api/status') {
        return sendJson(res, 200, { ok: true, providers: pool.status() });
      }

      if (m === 'POST' && p === '/api/health') {
        const results = await pool.router.healthCheck();
        return sendJson(res, 200, { ok: true, results });
      }

      if (m === 'GET' && p === '/api/tasks') {
        const statusFilter = url.searchParams.get('status') || null;
        return sendJson(res, 200, { ok: true, tasks: pool.listTasks({ status: statusFilter, limit: 100 }) });
      }

      const taskLogsMatch = p.match(/^\/api\/tasks\/([^/]+)\/logs$/);
      if (m === 'GET' && taskLogsMatch) {
        const id = decodeURIComponent(taskLogsMatch[1]);
        return sendJson(res, 200, { ok: true, logs: pool.getTaskLogs(id) });
      }

      if (m === 'GET' && p === '/api/calls') {
        return sendJson(res, 200, { ok: true, calls: pool.recentCalls(50), audit: pool.recentAudit(50) });
      }

      if (m === 'GET' && p === '/api/context') {
        const projects = pool.context.listProjects().map((proj) => pool.context.loadBundle(proj.id));
        return sendJson(res, 200, { ok: true, projects });
      }

      if (m === 'GET' && p === '/api/reviews') {
        return sendJson(res, 200, { ok: true, reviews: pool.gate.listReviews() });
      }

      const diffMatch = p.match(/^\/api\/reviews\/([^/]+)\/diff$/);
      if (m === 'GET' && diffMatch) {
        const id = decodeURIComponent(diffMatch[1]);
        const rev = pool.gate.getReview(id);
        if (!rev) return sendJson(res, 404, { ok: false, error: `Review not found: ${id}` });
        return sendJson(res, 200, {
          ok: true,
          review: rev,
          diff: readReviewFile(rev.diff_path),
          summaryMd: readReviewFile(rev.summary_path),
        });
      }

      const approveMatch = p.match(/^\/api\/reviews\/([^/]+)\/approve$/);
      if (m === 'POST' && approveMatch) {
        const id = decodeURIComponent(approveMatch[1]);
        const body = await readJsonBody(req);
        const approvedBy = String(body.approvedBy || '').trim();
        if (!approvedBy) return sendJson(res, 400, { ok: false, error: 'approvedBy is required' });
        const rev = pool.gate.approve(id, {
          approvedBy,
          allowFailingTests: Boolean(body.allowFailingTests),
          note: String(body.note || ''),
        });
        return sendJson(res, 200, { ok: true, review: rev });
      }

      const rejectMatch = p.match(/^\/api\/reviews\/([^/]+)\/reject$/);
      if (m === 'POST' && rejectMatch) {
        const id = decodeURIComponent(rejectMatch[1]);
        const body = await readJsonBody(req);
        const rejectedBy = String(body.rejectedBy || 'Aviv').trim();
        const rev = pool.gate.reject(id, {
          rejectedBy,
          note: String(body.note || ''),
        });
        return sendJson(res, 200, { ok: true, review: rev });
      }

      const mergeMatch = p.match(/^\/api\/reviews\/([^/]+)\/merge$/);
      if (m === 'POST' && mergeMatch) {
        const id = decodeURIComponent(mergeMatch[1]);
        const body = await readJsonBody(req);
        try {
          const rev = await pool.gate.merge(id, { actor: String(body.actor || 'Aviv') });
          return sendJson(res, 200, { ok: true, review: rev });
        } catch (err) {
          if (err instanceof ApprovalRequiredError) {
            return sendJson(res, 409, { ok: false, error: redact(err.message), code: 'APPROVAL_REQUIRED' });
          }
          throw err;
        }
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: redact(err?.message || String(err)) });
    }
  });

  return {
    server,
    start: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        const addr = server.address();
        resolve({ host, port: addr.port, url: `http://${host}:${addr.port}` });
      });
    }),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
