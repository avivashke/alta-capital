import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audit } from './db.mjs';
import { runDevTask } from './dev_agent.mjs';
import { buildHandoffBundle, saveLocalHandoff, writeWorktreeHandoff } from './handoff.mjs';
import { createIdeExecutor } from './ide_executor.mjs';
import { redact } from './redact.mjs';
import { sleep } from './util.mjs';

export function isRepoAllowed(repoPath, { allowedRepos = [], projects = [] } = {}) {
  if (!repoPath) return false;
  const target = path.resolve(String(repoPath)).toLowerCase();
  const candidates = [
    ...allowedRepos.map((p) => path.resolve(String(p)).toLowerCase()),
    ...projects.map((p) => path.resolve(String(p.repo_path)).toLowerCase()),
  ];
  return candidates.some((allowed) => target === allowed);
}

export function createWorkerAgent({
  pool,
  remoteUrl,
  workerToken,
  workerId = process.env.AI_POOL_WORKER_ID || `asus-${os.hostname().toLowerCase()}`,
  allowedRepos = [],
  pollMs = 3000,
  heartbeatMs = 15_000,
  fetchImpl = fetch,
} = {}) {
  const baseUrl = String(remoteUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('AI_POOL_REMOTE_URL is required');
  if (!workerToken) throw new Error('AI_POOL_WORKER_TOKEN is required');

  const ide = createIdeExecutor({ allowedRepos, pool });

  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${workerToken}`,
  };

  async function postJson(p, body) {
    const res = await fetchImpl(`${baseUrl}${p}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { /* ignore */ }
    if (!res.ok) throw new Error(`Remote ${p} HTTP ${res.status}: ${redact(data.error || text).slice(0, 200)}`);
    return data;
  }

  async function sendHeartbeat() {
    const providers = pool.status().filter((p) => p.configured).map((p) => p.provider);
    const projects = pool.context.listProjects().map((proj) => {
      const b = pool.context.loadBundle(proj.id, { maxDecisions: 8, maxHistory: 8 });
      return {
        name: proj.name,
        repo_path: proj.repo_path,
        summary: proj.summary || '',
        decisions: b?.decisions || [],
        history: b?.history || [],
      };
    });
    return postJson('/api/worker/heartbeat', {
      workerId,
      name: workerId,
      host: os.hostname(),
      capabilities: {
        os: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        sandbox: true,
        worktrees: true,
      },
      providers: [...new Set(providers)],
      projects,
    });
  }

  async function pushLog(taskId, level, message) {
    try {
      await postJson(`/api/worker/tasks/${encodeURIComponent(taskId)}/log`, {
        entries: [{ ts: Date.now(), level, message: redact(String(message)).slice(0, 3000) }],
      });
    } catch { /* best-effort log streaming */ }
  }

  async function executeClaimedTask(task) {
    const log = (level, msg) => pushLog(task.id, level, msg);
    await log('info', `Claimed by ${workerId} on ${os.hostname()}`);

    try {
      if (task.kind === 'chat') {
        const res = await pool.router.chat({
          messages: [{ role: 'user', content: task.prompt }],
          provider: task.provider_pref || null,
          model: task.model_pref || null,
          taskId: task.id,
          purpose: 'remote_chat',
        });
        await log('info', `Completed via ${res.provider}/${res.model} (${res.latencyMs}ms)`);
        await postJson(`/api/worker/tasks/${encodeURIComponent(task.id)}/complete`, {
          ok: true,
          provider: res.provider,
          model: res.model,
          resultSummary: redact(res.content).slice(0, 4000),
        });
        return { ok: true, kind: 'chat' };
      }

      if (task.kind === 'dev') {
        const projects = pool.context.listProjects();
        const resolvedRepo = task.repo_path
          || projects.find((p) => p.name === task.project_name)?.repo_path
          || null;
        if (!isRepoAllowed(resolvedRepo, { allowedRepos, projects })) {
          audit(pool.db, {
            actor: workerId, action: 'worker_dev_repo', target: String(resolvedRepo || ''),
            allowed: false, detail: 'Repo not in AI_POOL_ALLOWED_REPOS or registered projects',
          });
          throw new Error(`Repo path not allowlisted on ASUS: ${resolvedRepo || '(none)'}`);
        }

        const lockKey = `task:${task.id}`;
        const lockRes = await postJson('/api/worker/locks/acquire', {
          lockKey,
          scope: 'task',
          projectName: task.project_name || path.basename(resolvedRepo),
          taskId: task.id,
          workerId,
          leaseMs: 180_000,
        });
        const lock = lockRes.lock;
        const handoffGoal = lockRes.handoff?.bundle?.nextStep
          ? `${task.prompt}\n\n[Resuming from handoff v${lockRes.handoff.version}: ${lockRes.handoff.bundle.nextStep}]`
          : task.prompt;

        try {
          const devRes = await runDevTask({
            db: pool.db,
            router: pool.router,
            taskId: task.id,
            repoPath: resolvedRepo,
            goal: handoffGoal,
            testCommand: task.test_command || null,
            provider: task.provider_pref || null,
            model: task.model_pref || null,
            log: (lvl, msg) => { void log(lvl, msg); },
          });

          const diffText = devRes.diffPath && fs.existsSync(devRes.diffPath)
            ? redact(fs.readFileSync(devRes.diffPath, 'utf8')).slice(0, 50_000)
            : '';
          const summaryMd = devRes.summaryPath && fs.existsSync(devRes.summaryPath)
            ? redact(fs.readFileSync(devRes.summaryPath, 'utf8')).slice(0, 20_000)
            : devRes.summary || '';

          const bundle = buildHandoffBundle({
            taskId: task.id,
            projectName: task.project_name || path.basename(resolvedRepo),
            goal: task.prompt,
            state: devRes.state,
            diffText,
            testsResult: { passed: devRes.testsPassed, iterations: devRes.iterations },
            nextStep: devRes.testsPassed ? 'Await Aviv review & approval' : 'Fix failing tests in worktree',
            branch: devRes.branch,
            worktree: devRes.worktree,
            provider: devRes.provider,
            model: devRes.model,
            quotaState: pool.status().filter((p) => p.configured).map((p) => ({ provider: p.provider, status: p.status, rpd: p.rpd })),
            workerId,
          });
          writeWorktreeHandoff(devRes.worktree, bundle);
          saveLocalHandoff(pool.db, { projectId: devRes.projectId, taskId: task.id, workerId, bundle });
          await postJson('/api/worker/handoffs', {
            projectName: bundle.projectName,
            taskId: task.id,
            workerId,
            bundle,
          });

          await postJson(`/api/worker/tasks/${encodeURIComponent(task.id)}/complete`, {
            ok: true,
            provider: devRes.provider,
            model: devRes.model,
            resultSummary: `${devRes.state} (${devRes.branch}, tests=${devRes.testsPassed ? 'PASS' : 'FAIL'})`,
            review: {
              projectName: task.project_name || path.basename(resolvedRepo),
              repoPath: resolvedRepo,
              branch: devRes.branch,
              baseBranch: devRes.baseBranch,
              testsPassed: devRes.testsPassed,
              iterations: devRes.iterations,
              diffText,
              summaryMd,
              state: devRes.state,
            },
          });
          return { ok: true, kind: 'dev', reviewState: devRes.state };
        } finally {
          await postJson('/api/worker/locks/release', {
            lockKey,
            workerId,
            fencingToken: lock?.fencing_token || 1,
          }).catch(() => {});
        }
      }

      if (task.kind === 'merge') {
        const reviewTaskId = String(task.prompt || '').trim();
        const rev = pool.gate.getReview(reviewTaskId);
        if (!rev) throw new Error(`Local review not found for ${reviewTaskId}`);
        // Remote /api/reviews/:id/merge only queues a merge task after Aviv approves in the UI;
        // sync local approval state if needed, then run the hard-gated local mergeReview().
        if (rev.state !== 'approved') {
          pool.gate.approve(reviewTaskId, { approvedBy: 'Aviv (remote UI)', note: 'Approved via remote dashboard' });
        }
        const merged = await pool.gate.merge(reviewTaskId, { actor: 'Aviv (remote UI)' });
        await log('info', `Merged ${merged.branch} into ${merged.base_branch}`);
        await postJson(`/api/worker/tasks/${encodeURIComponent(task.id)}/complete`, {
          ok: true,
          resultSummary: `Merged ${merged.branch} into ${merged.base_branch}`,
          mergedReviewTaskId: reviewTaskId,
        });
        return { ok: true, kind: 'merge' };
      }

      throw new Error(`Unsupported remote task kind: ${task.kind}`);
    } catch (err) {
      const msg = redact(err?.message || String(err));
      await log('error', msg);
      await postJson(`/api/worker/tasks/${encodeURIComponent(task.id)}/complete`, {
        ok: false,
        error: msg,
      }).catch(() => {});
      return { ok: false, error: msg };
    }
  }

  async function executeClaimedAction(act) {
    try {
      const res = await ide.executeAction(act, {
        onStream: (chunk) => {
          void postJson(`/api/worker/actions/${encodeURIComponent(act.id)}/stream`, chunk).catch(() => {});
        },
      });
      await postJson(`/api/worker/actions/${encodeURIComponent(act.id)}/complete`, {
        ok: res.ok !== false,
        exitCode: res.exitCode ?? (res.ok === false ? 1 : 0),
        stdout: res.stdout || '',
        stderr: res.stderr || '',
        result: res.result || null,
        error: res.error || null,
      });
      return res;
    } catch (err) {
      const msg = redact(err?.message || String(err));
      await postJson(`/api/worker/actions/${encodeURIComponent(act.id)}/complete`, {
        ok: false,
        exitCode: 1,
        error: msg,
      }).catch(() => {});
      return { ok: false, error: msg };
    }
  }

  async function tick() {
    await sendHeartbeat();
    const { action } = await postJson('/api/worker/actions/claim', { workerId });
    if (action) {
      const outcome = await executeClaimedAction(action);
      return { claimed: true, actionId: action.id, outcome };
    }
    const { task } = await postJson('/api/worker/claim', { workerId });
    if (!task) return { claimed: false };
    const outcome = await executeClaimedTask(task);
    return { claimed: true, taskId: task.id, outcome };
  }

  async function start({ signal = null, once = false } = {}) {
    let lastHb = 0;
    while (!signal?.aborted) {
      const now = Date.now();
      let didWork = false;
      try {
        if (now - lastHb >= heartbeatMs) {
          await sendHeartbeat();
          lastHb = Date.now();
        }
        const { action } = await postJson('/api/worker/actions/claim', { workerId });
        if (action) {
          await executeClaimedAction(action);
          didWork = true;
        } else {
          const { task } = await postJson('/api/worker/claim', { workerId });
          if (task) {
            await executeClaimedTask(task);
            lastHb = Date.now();
            didWork = true;
          }
        }
      } catch (err) {
        console.error('[worker]', redact(err?.message || String(err)));
      }
      if (once) return;
      await sleep(didWork ? 300 : pollMs, signal);
    }
  }

  return { sendHeartbeat, tick, start, executeClaimedTask, executeClaimedAction };
}
