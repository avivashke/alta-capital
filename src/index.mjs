import { dbPath as defaultDbPath, loadEnv, ROOT } from './config.mjs';
import { addDecision, addHistory, ensureProject, formatContextPrompt, getProject, listProjects, loadContextBundle, setKeyFile, updateProjectSummary } from './context.mjs';
import { all, audit, openDb } from './db.mjs';
import { runDevTask } from './dev_agent.mjs';
import { approveReview, getReview, listReviews, mergeReview, rejectReview } from './gate.mjs';
import { quotaReport, resetCooldowns } from './ledger.mjs';
import { getTask, getTaskLogs, listTasks, runQueue, submitTask } from './queue.mjs';
import { configReport, loadRegistry } from './registry.mjs';
import { createRouter } from './router.mjs';

export function createPool({ dbFile = null, env = process.env, root = ROOT, fetchImpl = fetch } = {}) {
  loadEnv();
  const db = openDb(dbFile || defaultDbPath());
  const registry = loadRegistry(root);
  const router = createRouter({ db, env, root, registry, fetchImpl });

  const handlers = {
    chat: async (task, { log }) => {
      const p = task.payload || {};
      const messages = p.messages || [{ role: 'user', content: p.prompt || task.title }];
      const res = await router.chat({
        messages,
        maxTokens: p.maxTokens ?? 512,
        temperature: p.temperature ?? 0.2,
        preferSpeed: p.preferSpeed ?? false,
        preferQuality: p.preferQuality ?? true,
        provider: p.provider || null,
        model: p.model || null,
        taskId: task.id,
        projectId: task.project_id || null,
        purpose: p.purpose || 'queue_chat',
      });
      log('info', `Reply (${res.latencyMs}ms, ${res.provider}/${res.model}): ${res.content.slice(0, 120)}`);
      return {
        text: res.content,
        provider: res.provider,
        model: res.model,
        latencyMs: res.latencyMs,
        usage: res.usage,
      };
    },
    dev: async (task, { log }) => {
      const p = task.payload || {};
      return runDevTask({
        db,
        router,
        taskId: task.id,
        repoPath: p.repoPath,
        goal: p.goal || task.title,
        projectId: task.project_id || null,
        testCommand: p.testCommand || null,
        maxIterations: p.maxIterations ?? 3,
        preferQuality: p.preferQuality ?? true,
        provider: p.provider || null,
        model: p.model || null,
        log,
      });
    },
  };

  return {
    db,
    router,
    registry,
    handlers,
    close: () => db.close(),
    status: () => quotaReport(db, { providers: registry.providers, models: registry.models, env }),
    configReport: () => configReport(registry.providers, env),
    resetCooldowns: (opts) => resetCooldowns(db, opts),
    submitTask: (opts) => submitTask(db, opts),
    getTask: (id) => getTask(db, id),
    listTasks: (opts) => listTasks(db, opts),
    getTaskLogs: (id) => getTaskLogs(db, id),
    runQueue: (opts = {}) => runQueue({ db, handlers, ...opts }),
    context: {
      ensureProject: (o) => ensureProject(db, o),
      getProject: (k) => getProject(db, k),
      listProjects: () => listProjects(db),
      updateSummary: (id, s) => updateProjectSummary(db, id, s),
      setKeyFile: (id, p, n) => setKeyFile(db, id, p, n),
      addDecision: (id, t, s) => addDecision(db, id, t, s),
      addHistory: (id, o) => addHistory(db, id, o),
      loadBundle: (id, o) => loadContextBundle(db, id, o),
      formatPrompt: formatContextPrompt,
    },
    gate: {
      listReviews: (o) => listReviews(db, o),
      getReview: (id) => getReview(db, id),
      approve: (id, o) => approveReview(db, id, o),
      reject: (id, o) => rejectReview(db, id, o),
      merge: (id, o) => mergeReview(db, id, o),
    },
    recentCalls: (limit = 20) => all(db, 'SELECT ts, task_id, provider, model, ok, http_status, latency_ms, total_tokens, error FROM calls ORDER BY id DESC LIMIT ?', limit),
    recentAudit: (limit = 20) => all(db, 'SELECT ts, actor, action, target, allowed, detail FROM audit ORDER BY id DESC LIMIT ?', limit),
    audit: (entry) => audit(db, entry),
  };
}
