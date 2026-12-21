import { createSession, sha256Hex, verifyAdminPassword, verifySession, verifyWorkerToken, parseCookie } from './auth.mjs';
import { renderRemoteHtml } from './ui.mjs';

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function newTaskId(prefix = 'rt') {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}${hex}`;
}

async function auditLog(db, { actor, action, target = '', allowed = true, detail = '' }, now = Date.now()) {
  await db.prepare('INSERT INTO audit(ts, actor, action, target, allowed, detail) VALUES (?,?,?,?,?,?)')
    .bind(now, actor, action, String(target).slice(0, 500), allowed ? 1 : 0, String(detail).slice(0, 1000))
    .run();
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const p = url.pathname;
  const m = request.method;
  const db = env.DB;

  if (m === 'GET' && p === '/api/healthz') {
    return json({ ok: true, service: 'ai-pool-remote' });
  }

  // Auth routes
  if (m === 'POST' && p === '/api/auth/login') {
    const body = await request.json().catch(() => ({}));
    const valid = await verifyAdminPassword(body.password, env);
    if (!valid) {
      await auditLog(db, { actor: 'anonymous', action: 'login', allowed: false, detail: 'invalid password' });
      return json({ ok: false, error: 'Invalid password' }, 401);
    }
    const { rawToken } = await createSession(db, 'Aviv');
    await auditLog(db, { actor: 'Aviv', action: 'login', allowed: true, detail: 'session created' });
    const isHttps = url.protocol === 'https:';
    const cookie = `ai_pool_session=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${isHttps ? '; Secure' : ''}`;
    return json({ ok: true, user: 'Aviv' }, 200, { 'Set-Cookie': cookie });
  }

  if (m === 'POST' && p === '/api/auth/logout') {
    const raw = parseCookie(request, 'ai_pool_session');
    if (raw) {
      const h = await sha256Hex(raw);
      await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(h).run();
    }
    return json({ ok: true }, 200, { 'Set-Cookie': 'ai_pool_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
  }

  // Root UI: serves Sign-In screen when unauthenticated, IDE app when authenticated
  if (m === 'GET' && p === '/') {
    const sess = await verifySession(request, db, env);
    return html(renderRemoteHtml({
      authenticated: sess.ok,
      user: sess.user || 'Aviv',
      title: env.AI_POOL_TITLE || 'AI Pool Remote',
    }));
  }

  // Worker-only routes (authenticated via AI_POOL_WORKER_TOKEN or per-worker token in worker_tokens)
  if (p.startsWith('/api/worker/')) {
    const wAuth = await verifyWorkerToken(request, env, db);
    if (!wAuth.ok) {
      return json({ ok: false, error: 'Unauthorized worker' }, 401);
    }

    if (m === 'POST' && p === '/api/worker/heartbeat') {
      const b = await request.json().catch(() => ({}));
      const now = Date.now();
      const workerId = wAuth.workerId || String(b.workerId || 'asus-worker');
      await db.prepare(
        `INSERT INTO workers(worker_id, name, host, capabilities_json, providers_json, projects_json, status, last_seen_at)
         VALUES (?,?,?,?,?,?,'online',?)
         ON CONFLICT(worker_id) DO UPDATE SET
           name=excluded.name, host=excluded.host, capabilities_json=excluded.capabilities_json,
           providers_json=excluded.providers_json, projects_json=excluded.projects_json,
           status='online', last_seen_at=excluded.last_seen_at`,
      ).bind(
        workerId,
        String(wAuth.name || b.name || workerId),
        String(b.host || ''),
        JSON.stringify(b.capabilities || {}),
        JSON.stringify(b.providers || []),
        JSON.stringify(b.projects || []),
        now,
      ).run();

      for (const proj of b.projects || []) {
        if (!proj?.name || !proj?.repo_path) continue;
        await db.prepare(
          `INSERT INTO projects(name, repo_path, summary, decisions_json, history_json, updated_at)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(name) DO UPDATE SET
             repo_path=excluded.repo_path, summary=excluded.summary,
             decisions_json=excluded.decisions_json, history_json=excluded.history_json, updated_at=excluded.updated_at`,
        ).bind(
          proj.name, proj.repo_path, proj.summary || '',
          JSON.stringify(proj.decisions || []), JSON.stringify(proj.history || []), now,
        ).run();
      }
      return json({ ok: true, now });
    }

    if (m === 'POST' && p === '/api/worker/claim') {
      const b = await request.json().catch(() => ({}));
      const workerId = String(b.workerId || 'asus-worker');
      const now = Date.now();
      const row = await db.prepare(
        `SELECT * FROM tasks WHERE status='queued' ORDER BY created_at ASC LIMIT 1`,
      ).first();
      if (!row) return json({ ok: true, task: null });

      const upd = await db.prepare(
        `UPDATE tasks SET status='running', worker_id=?, claimed_at=?, updated_at=? WHERE id=? AND status='queued'`,
      ).bind(workerId, now, now, row.id).run();

      if (upd?.meta?.changes === 0) return json({ ok: true, task: null });
      return json({ ok: true, task: { ...row, status: 'running', worker_id: workerId } });
    }

    const wLogMatch = p.match(/^\/api\/worker\/tasks\/([^/]+)\/log$/);
    if (m === 'POST' && wLogMatch) {
      const taskId = decodeURIComponent(wLogMatch[1]);
      const b = await request.json().catch(() => ({}));
      const entries = Array.isArray(b.entries) ? b.entries : [{ level: b.level || 'info', message: b.message || '' }];
      const now = Date.now();
      for (const e of entries) {
        await db.prepare('INSERT INTO task_logs(task_id, ts, level, message) VALUES (?,?,?,?)')
          .bind(taskId, e.ts || now, String(e.level || 'info'), String(e.message || '').slice(0, 4000))
          .run();
      }
      return json({ ok: true });
    }

    const wCompleteMatch = p.match(/^\/api\/worker\/tasks\/([^/]+)\/complete$/);
    if (m === 'POST' && wCompleteMatch) {
      const taskId = decodeURIComponent(wCompleteMatch[1]);
      const b = await request.json().catch(() => ({}));
      const now = Date.now();
      const status = b.ok ? 'done' : 'failed';
      await db.prepare(
        `UPDATE tasks SET status=?, provider_used=?, model_used=?, result_summary=?, error=?, finished_at=?, updated_at=? WHERE id=?`,
      ).bind(
        status, b.provider || null, b.model || null,
        b.resultSummary || null, b.error || null, now, now, taskId,
      ).run();

      if (b.review) {
        const r = b.review;
        await db.prepare(
          `INSERT INTO reviews(task_id, project_name, repo_path, branch, base_branch, tests_passed, iterations, diff_text, summary_md, state, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(task_id) DO UPDATE SET
             tests_passed=excluded.tests_passed, iterations=excluded.iterations,
             diff_text=excluded.diff_text, summary_md=excluded.summary_md, state=excluded.state`,
        ).bind(
          taskId, r.projectName || null, r.repoPath || null, r.branch || null, r.baseBranch || 'main',
          r.testsPassed ? 1 : 0, r.iterations || 1, String(r.diffText || ''), String(r.summaryMd || ''),
          r.state || 'ready_for_review', now,
        ).run();
      }

      if (b.mergedReviewTaskId) {
        await db.prepare(`UPDATE reviews SET state='merged', merged_at=? WHERE task_id=?`)
          .bind(now, b.mergedReviewTaskId).run();
      }
      return json({ ok: true });
    }

    if (m === 'POST' && p === '/api/worker/locks/acquire') {
      const b = await request.json().catch(() => ({}));
      const lockKey = String(b.lockKey || '').trim();
      const workerId = wAuth.workerId || String(b.workerId || 'asus-worker');
      if (!lockKey) return json({ ok: false, error: 'lockKey is required' }, 400);
      const now = Date.now();
      const leaseMs = Math.max(5_000, Math.min(600_000, Number(b.leaseMs) || 60_000));
      const files = Array.isArray(b.files) ? b.files : [];

      const cur = await db.prepare('SELECT * FROM locks WHERE lock_key=?').bind(lockKey).first();
      const active = cur && cur.released_at == null && cur.expires_at > now;
      if (active && cur.owner_worker_id !== workerId && !(b.forceTakeover && b.approvedBy)) {
        return json({
          ok: false,
          code: 'LOCK_CONFLICT',
          error: `Lock "${lockKey}" held by ${cur.owner_worker_id} until ${cur.expires_at}`,
          conflict: cur,
        }, 409);
      }

      if (files.length) {
        const others = (await db.prepare('SELECT * FROM locks WHERE released_at IS NULL AND expires_at > ? AND lock_key != ?').bind(now, lockKey).all()).results || [];
        for (const o of others) {
          if (o.owner_worker_id === workerId) continue;
          const oFiles = JSON.parse(o.files_json || '[]');
          if (oFiles.some((f) => files.includes(f))) {
            return json({ ok: false, code: 'LOCK_CONFLICT', error: `File lock conflict with ${o.owner_worker_id}`, conflict: o }, 409);
          }
        }
      }

      const token = (cur?.fencing_token || 0) + 1;
      const expiresAt = now + leaseMs;
      await db.prepare(
        `INSERT INTO locks(lock_key, scope, project_name, task_id, files_json, owner_worker_id, fencing_token, acquired_at, heartbeat_at, expires_at, released_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,NULL)
         ON CONFLICT(lock_key) DO UPDATE SET
           owner_worker_id=excluded.owner_worker_id, fencing_token=excluded.fencing_token,
           files_json=excluded.files_json, acquired_at=excluded.acquired_at,
           heartbeat_at=excluded.heartbeat_at, expires_at=excluded.expires_at, released_at=NULL`,
      ).bind(
        lockKey, String(b.scope || 'task'), b.projectName || null, b.taskId || null,
        JSON.stringify(files), workerId, token, now, now, expiresAt,
      ).run();

      // Always return latest handoff bundle on lock acquisition/takeover
      const latestHo = b.taskId
        ? await db.prepare('SELECT * FROM handoffs WHERE task_id=? ORDER BY version DESC LIMIT 1').bind(b.taskId).first()
        : (b.projectName ? await db.prepare('SELECT * FROM handoffs WHERE project_name=? ORDER BY created_at DESC LIMIT 1').bind(b.projectName).first() : null);

      return json({
        ok: true,
        lock: await db.prepare('SELECT * FROM locks WHERE lock_key=?').bind(lockKey).first(),
        handoff: latestHo ? { ...latestHo, bundle: JSON.parse(latestHo.bundle_json) } : null,
      });
    }

    if (m === 'POST' && p === '/api/worker/locks/heartbeat') {
      const b = await request.json().catch(() => ({}));
      const workerId = wAuth.workerId || String(b.workerId || '');
      const now = Date.now();
      const leaseMs = Math.max(5_000, Math.min(600_000, Number(b.leaseMs) || 60_000));
      const upd = await db.prepare(
        'UPDATE locks SET heartbeat_at=?, expires_at=? WHERE lock_key=? AND owner_worker_id=? AND fencing_token=? AND released_at IS NULL',
      ).bind(now, now + leaseMs, String(b.lockKey || ''), workerId, Number(b.fencingToken || 0)).run();
      if (!upd?.meta?.changes) return json({ ok: false, error: 'Stale or invalid lock/fencing token' }, 409);
      return json({ ok: true, expiresAt: now + leaseMs });
    }

    if (m === 'POST' && p === '/api/worker/locks/release') {
      const b = await request.json().catch(() => ({}));
      const workerId = wAuth.workerId || String(b.workerId || '');
      const now = Date.now();
      await db.prepare(
        'UPDATE locks SET released_at=? WHERE lock_key=? AND owner_worker_id=? AND fencing_token=?',
      ).bind(now, String(b.lockKey || ''), workerId, Number(b.fencingToken || 0)).run();
      return json({ ok: true });
    }

    if (m === 'POST' && p === '/api/worker/handoffs') {
      const b = await request.json().catch(() => ({}));
      const taskId = String(b.taskId || '').trim();
      if (!taskId) return json({ ok: false, error: 'taskId is required' }, 400);
      const workerId = wAuth.workerId || String(b.workerId || 'asus-worker');
      const now = Date.now();
      const prev = await db.prepare('SELECT MAX(version) v FROM handoffs WHERE task_id=?').bind(taskId).first();
      const version = (prev?.v || 0) + 1;
      const id = newTaskId('ho');
      const bundle = { ...(b.bundle || {}), version, timestamp: now, workerId };
      await db.prepare(
        'INSERT INTO handoffs(id, project_name, task_id, version, worker_id, bundle_json, created_at) VALUES (?,?,?,?,?,?,?)',
      ).bind(id, b.projectName || null, taskId, version, workerId, JSON.stringify(bundle), now).run();
      return json({ ok: true, id, version, bundle }, 201);
    }

    if (m === 'GET' && p === '/api/worker/handoffs/latest') {
      const taskId = url.searchParams.get('taskId');
      const projectName = url.searchParams.get('projectName');
      const row = taskId
        ? await db.prepare('SELECT * FROM handoffs WHERE task_id=? ORDER BY version DESC LIMIT 1').bind(taskId).first()
        : await db.prepare('SELECT * FROM handoffs WHERE project_name=? ORDER BY created_at DESC LIMIT 1').bind(projectName || '').first();
      return json({ ok: true, handoff: row ? { ...row, bundle: JSON.parse(row.bundle_json) } : null });
    }

    return json({ ok: false, error: 'Unknown worker route' }, 404);
  }

  // All other /api/* routes require authenticated user session
  const sess = await verifySession(request, db, env);
  if (!sess.ok) {
    return json({ ok: false, error: 'Authentication required' }, 401);
  }

  if (m === 'GET' && p === '/api/overview') {
    const workers = (await db.prepare('SELECT * FROM workers ORDER BY last_seen_at DESC').all()).results || [];
    const registeredWorkers = (await db.prepare('SELECT worker_id, name, capabilities_json, created_at, revoked FROM worker_tokens ORDER BY created_at DESC').all()).results || [];
    const tasks = (await db.prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT 50').all()).results || [];
    const reviews = (await db.prepare('SELECT * FROM reviews ORDER BY created_at DESC LIMIT 30').all()).results || [];
    const projects = (await db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all()).results || [];
    const locks = (await db.prepare('SELECT * FROM locks WHERE released_at IS NULL ORDER BY expires_at DESC').all()).results || [];
    const handoffs = (await db.prepare('SELECT id, project_name, task_id, version, worker_id, bundle_json, created_at FROM handoffs ORDER BY created_at DESC LIMIT 20').all()).results || [];
    return json({ ok: true, workers, registeredWorkers, tasks, reviews, projects, locks, handoffs });
  }

  const forceUnlockMatch = p.match(/^\/api\/locks\/([^/]+)\/force-release$/);
  if (m === 'POST' && forceUnlockMatch) {
    const lockKey = decodeURIComponent(forceUnlockMatch[1]);
    const now = Date.now();
    await db.prepare('UPDATE locks SET released_at=? WHERE lock_key=?').bind(now, lockKey).run();
    await auditLog(db, { actor: sess.user, action: 'force_release_lock', target: lockKey, allowed: true, detail: 'explicit approval' }, now);
    return json({ ok: true, lockKey });
  }

  if (m === 'POST' && p === '/api/workers/register') {
    const b = await request.json().catch(() => ({}));
    const name = String(b.name || '').trim();
    if (!name) return json({ ok: false, error: 'name is required' }, 400);
    const workerId = String(b.workerId || name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32) || newTaskId('w'));
    const rawBytes = crypto.getRandomValues(new Uint8Array(24));
    const rawToken = 'wrk_' + Array.from(rawBytes).map((x) => x.toString(16).padStart(2, '0')).join('');
    const tokenHash = await sha256Hex(rawToken);
    const now = Date.now();
    await db.prepare(
      `INSERT INTO worker_tokens(worker_id, name, token_hash, capabilities_json, created_at, revoked)
       VALUES (?,?,?,?,?,0)
       ON CONFLICT(worker_id) DO UPDATE SET name=excluded.name, token_hash=excluded.token_hash, revoked=0, created_at=excluded.created_at`,
    ).bind(workerId, name, tokenHash, JSON.stringify(b.capabilities || {}), now).run();
    await auditLog(db, { actor: sess.user, action: 'register_worker', target: workerId, allowed: true, detail: name }, now);
    return json({ ok: true, workerId, name, token: rawToken }, 201);
  }

  const revokeMatch = p.match(/^\/api\/workers\/([^/]+)\/revoke$/);
  if (m === 'POST' && revokeMatch) {
    const wid = decodeURIComponent(revokeMatch[1]);
    await db.prepare('UPDATE worker_tokens SET revoked=1 WHERE worker_id=?').bind(wid).run();
    await auditLog(db, { actor: sess.user, action: 'revoke_worker', target: wid, allowed: true, detail: 'revoked' });
    return json({ ok: true, workerId: wid });
  }

  if (m === 'POST' && p === '/api/tasks') {
    const b = await request.json().catch(() => ({}));
    const prompt = String(b.prompt || '').trim();
    if (!prompt) return json({ ok: false, error: 'prompt is required' }, 400);
    const id = newTaskId('rt');
    const now = Date.now();
    const kind = b.kind === 'chat' ? 'chat' : b.kind === 'merge' ? 'merge' : 'dev';
    const title = String(b.title || prompt).slice(0, 80);
    await db.prepare(
      `INSERT INTO tasks(id, kind, title, prompt, project_name, repo_path, provider_pref, model_pref, test_command, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,'queued',?,?)`,
    ).bind(
      id, kind, title, prompt, b.projectName || null, b.repoPath || null,
      b.providerPref || null, b.modelPref || null, b.testCommand || null, now, now,
    ).run();
    await auditLog(db, { actor: sess.user, action: 'queue_task', target: id, allowed: true, detail: `${kind}: ${title}` }, now);
    return json({ ok: true, task: { id, kind, title, status: 'queued' } }, 201);
  }

  const logsMatch = p.match(/^\/api\/tasks\/([^/]+)\/logs$/);
  if (m === 'GET' && logsMatch) {
    const id = decodeURIComponent(logsMatch[1]);
    const logs = (await db.prepare('SELECT ts, level, message FROM task_logs WHERE task_id=? ORDER BY id ASC').bind(id).all()).results || [];
    return json({ ok: true, logs });
  }

  const browserCompleteMatch = p.match(/^\/api\/tasks\/([^/]+)\/browser-complete$/);
  if (m === 'POST' && browserCompleteMatch) {
    const taskId = decodeURIComponent(browserCompleteMatch[1]);
    const b = await request.json().catch(() => ({}));
    const now = Date.now();
    const model = String(b.model || 'webllm');
    const resultText = String(b.resultSummary || '').slice(0, 8000);
    await db.prepare(
      `UPDATE tasks SET status='done', worker_id=?, provider_used='webllm', model_used=?, result_summary=?, finished_at=?, updated_at=? WHERE id=?`,
    ).bind(String(b.workerId || 'browser-webllm'), model, resultText, now, now, taskId).run();
    await db.prepare('INSERT INTO task_logs(task_id, ts, level, message) VALUES (?,?,?,?)')
      .bind(taskId, now, 'info', `Completed in-browser via WebLLM (${model})`).run();
    if (b.handoff) {
      const prev = await db.prepare('SELECT MAX(version) v FROM handoffs WHERE task_id=?').bind(taskId).first();
      const version = (prev?.v || 0) + 1;
      const id = newTaskId('ho');
      await db.prepare(
        'INSERT INTO handoffs(id, project_name, task_id, version, worker_id, bundle_json, created_at) VALUES (?,?,?,?,?,?,?)',
      ).bind(id, b.projectName || null, taskId, version, String(b.workerId || 'browser-webllm'), JSON.stringify({ ...b.handoff, version, timestamp: now }), now).run();
    }
    await auditLog(db, { actor: sess.user, action: 'browser_webllm_complete', target: taskId, allowed: true, detail: model }, now);
    return json({ ok: true, taskId });
  }

  const diffMatch = p.match(/^\/api\/reviews\/([^/]+)\/diff$/);
  if (m === 'GET' && diffMatch) {
    const id = decodeURIComponent(diffMatch[1]);
    const rev = await db.prepare('SELECT * FROM reviews WHERE task_id=?').bind(id).first();
    if (!rev) return json({ ok: false, error: 'Review not found' }, 404);
    return json({ ok: true, review: rev });
  }

  const approveMatch = p.match(/^\/api\/reviews\/([^/]+)\/approve$/);
  if (m === 'POST' && approveMatch) {
    const id = decodeURIComponent(approveMatch[1]);
    const b = await request.json().catch(() => ({}));
    const approvedBy = String(b.approvedBy || '').trim();
    if (!approvedBy) return json({ ok: false, error: 'approvedBy is required' }, 400);
    const rev = await db.prepare('SELECT * FROM reviews WHERE task_id=?').bind(id).first();
    if (!rev) return json({ ok: false, error: 'Review not found' }, 404);
    const now = Date.now();
    await db.prepare(`UPDATE reviews SET state='approved', approved_by=?, approved_at=?, decision_note=? WHERE task_id=?`)
      .bind(approvedBy, now, String(b.note || ''), id).run();
    await auditLog(db, { actor: approvedBy, action: 'approve_review', target: id, allowed: true, detail: b.note || 'approved' }, now);
    return json({ ok: true, review: await db.prepare('SELECT * FROM reviews WHERE task_id=?').bind(id).first() });
  }

  const rejectMatch = p.match(/^\/api\/reviews\/([^/]+)\/reject$/);
  if (m === 'POST' && rejectMatch) {
    const id = decodeURIComponent(rejectMatch[1]);
    const b = await request.json().catch(() => ({}));
    const rev = await db.prepare('SELECT * FROM reviews WHERE task_id=?').bind(id).first();
    if (!rev) return json({ ok: false, error: 'Review not found' }, 404);
    const now = Date.now();
    await db.prepare(`UPDATE reviews SET state='rejected', approved_by=NULL, approved_at=NULL, decision_note=? WHERE task_id=?`)
      .bind(String(b.note || ''), id).run();
    await auditLog(db, { actor: b.rejectedBy || sess.user, action: 'reject_review', target: id, allowed: true, detail: b.note || 'rejected' }, now);
    return json({ ok: true, review: await db.prepare('SELECT * FROM reviews WHERE task_id=?').bind(id).first() });
  }

  const mergeMatch = p.match(/^\/api\/reviews\/([^/]+)\/merge$/);
  if (m === 'POST' && mergeMatch) {
    const id = decodeURIComponent(mergeMatch[1]);
    const rev = await db.prepare('SELECT * FROM reviews WHERE task_id=?').bind(id).first();
    if (!rev) return json({ ok: false, error: 'Review not found' }, 404);
    const now = Date.now();
    if (rev.state !== 'approved' || !rev.approved_by) {
      await auditLog(db, { actor: sess.user, action: 'merge_review', target: id, allowed: false, detail: `Blocked: state=${rev.state}` }, now);
      return json({
        ok: false,
        code: 'APPROVAL_REQUIRED',
        error: `Merge blocked for ${id}: explicit approval required (current state: ${rev.state}).`,
      }, 409);
    }
    // Enqueue a merge task for the ASUS worker to execute locally
    const mergeTaskId = newTaskId('mg');
    await db.prepare(
      `INSERT INTO tasks(id, kind, title, prompt, repo_path, status, created_at, updated_at)
       VALUES (?,?,?,?,?,'queued',?,?)`,
    ).bind(mergeTaskId, 'merge', `Merge ${rev.branch}`, id, rev.repo_path, now, now).run();
    await auditLog(db, { actor: sess.user, action: 'merge_review', target: id, allowed: true, detail: `Queued merge task ${mergeTaskId}` }, now);
    return json({ ok: true, mergeTaskId });
  }

  return json({ ok: false, error: 'Not found' }, 404);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
