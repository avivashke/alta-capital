#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPool } from '../src/index.mjs';
import { redact, scrubEnv } from '../src/redact.mjs';
import { createUiServer } from '../src/ui_server.mjs';
import { table } from '../src/util.mjs';
import { createWorkerAgent } from '../src/worker_agent.mjs';

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const eq = key.indexOf('=');
      if (eq >= 0) {
        flags[key.slice(0, eq)] = key.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        flags[key] = argv[++i];
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { cmd: pos[0] || 'help', args: pos.slice(1), flags };
}

function help() {
  console.log(`AI Pool CLI (free-tier multi-provider router + worker queue + dev worktree agent)

Commands:
  status [--all] [--json]               Show provider quota, cooldowns, and configured env vars
  health [--provider <id>]              Probe configured providers (GET /models; zero chat quota)
  reset [--include-disabled]            Clear provider/model cooldowns
  chat "<prompt>" [--provider p] [--model m] [--fast]
                                        Send a single prompt through the router
  enqueue "<prompt>" [--kind chat|dev] [--repo <path>] [--test "<cmd>"]
                                        Queue a task for parallel workers
  run [--concurrency 3]                 Drain queued tasks with N parallel workers
  tasks [--status queued|running|done|failed]
                                        List tasks
  dev "<goal>" --repo <path> [--test "<cmd>"] [--iterations 3]
                                        Run dev task in isolated git worktree (stops at ready_for_review)
  reviews [--state ready_for_review]    List code reviews
  approve <taskId> [--by Aviv] [--allow-failing] [--note "..."]
  reject <taskId> [--by Aviv] [--note "..."]
  merge <taskId>                        Merge an APPROVED review into base branch
  context init --repo <path> [--name n] [--summary "..."] [--test "<cmd>"]
  context show <nameOrId>
  context decide <nameOrId> "<decision>"
  audit [--limit 20]                    Show recent LLM calls and security/gate audit log
  ui [--port 4173]                      Start localhost-only (127.0.0.1) dashboard over pool.db
  worker [--once]                       Start outbound ASUS worker connecting to AI_POOL_REMOTE_URL
  demo                                  Run end-to-end live smoke demo (parallel chat + scratch git dev task)`);
}

async function runDemo(pool) {
  console.log('=== AI Pool Live Smoke Demo ===\n');
  const statusRows = pool.status();
  const configured = statusRows.filter((r) => r.configured);
  console.log('Configured providers:');
  console.log(table(configured, ['provider', 'key', 'status', 'rpm', 'rpd', 'models']));

  if (!configured.length) {
    console.log('\nNo configured providers found. Set OLLAMA_BASE_URL or free API keys (e.g. GROQ_API_KEY, CEREBRAS_API_KEY, GEMINI_API_KEY).');
    return;
  }

  // 1. Parallel queue demo across available providers
  console.log('\n[1/2] Submitting 3 parallel chat tasks to worker queue (concurrency=3)...');
  const t1 = pool.submitTask({ kind: 'chat', title: 'smoke-math', payload: { prompt: 'What is 17 * 23? Reply with the number only.', preferSpeed: true, preferQuality: false, maxTokens: 32 } });
  const t2 = pool.submitTask({ kind: 'chat', title: 'smoke-json', payload: { prompt: 'Return JSON {"ok":true,"tool":"ai-pool"} only.', preferSpeed: true, preferQuality: false, maxTokens: 48 } });
  const t3 = pool.submitTask({ kind: 'chat', title: 'smoke-js', payload: { prompt: 'Write a 1-line JS arrow function add(a,b). Code only.', preferSpeed: true, preferQuality: false, maxTokens: 64 } });

  await pool.runQueue({ concurrency: 3, drain: true });

  const doneRows = [t1, t2, t3].map((id) => {
    const t = pool.getTask(id);
    return {
      id: t.id,
      status: t.status,
      provider: t.provider || '-',
      model: t.model || '-',
      ms: t.result?.latencyMs ?? '-',
      preview: String(t.result?.text || t.error || '').replace(/\s+/g, ' ').slice(0, 60),
    };
  });
  console.log(table(doneRows, ['id', 'status', 'provider', 'model', 'ms', 'preview']));

  // 2. End-to-end Dev Execution Layer in a scratch git repo
  console.log('\n[2/2] Running end-to-end Dev Execution task in scratch git repo (worktree + tests + approval gate)...');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-pool-smoke-'));
  const runGit = (args) => execFileSync('git', args, { cwd: scratch, env: scrubEnv(process.env), stdio: 'pipe' });

  fs.writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({
    name: 'smoke-calc',
    version: '1.0.0',
    type: 'module',
    scripts: { test: 'node --test test.mjs' },
  }, null, 2));
  fs.writeFileSync(path.join(scratch, 'math.mjs'), 'export function add(a, b) {\n  return a + b;\n}\n');
  fs.writeFileSync(
    path.join(scratch, 'test.mjs'),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math.mjs';\ntest('add', () => assert.equal(add(2, 3), 5));\n",
  );
  runGit(['init', '-b', 'main']);
  runGit(['config', 'user.email', 'smoke@ai-pool.local']);
  runGit(['config', 'user.name', 'AI Pool Smoke']);
  runGit(['add', '-A']);
  runGit(['commit', '-m', 'initial commit']);

  const devTaskId = pool.submitTask({
    kind: 'dev',
    title: 'Add multiply(a, b) and unit test',
    payload: {
      repoPath: scratch,
      goal: 'In math.mjs, add and export function multiply(a, b) returning a * b, and add a test for multiply(3, 4) === 12 in test.mjs.',
      testCommand: 'npm test',
      maxIterations: 3,
      preferQuality: true,
    },
  });

  await pool.runQueue({ concurrency: 1, drain: true });
  const devTask = pool.getTask(devTaskId);
  const rev = pool.gate.getReview(devTaskId);

  console.log('\nDev task result:', devTask.status, devTask.error || '');
  if (rev) {
    console.log(`Review state: ${rev.state} | Branch: ${rev.branch} | Tests passed: ${Boolean(rev.tests_passed)} | Iterations: ${rev.iterations}`);
    console.log(`Diff file: ${rev.diff_path}`);
    console.log(`Summary file: ${rev.summary_path}`);
    console.log('\n--- Diff ---');
    console.log(fs.readFileSync(rev.diff_path, 'utf8'));
  }

  console.log('\nScratch repo path (left for inspection):', scratch);
  console.log('Note: main branch was NOT modified. Approval gate holds merge until `pool approve <taskId>` + `pool merge <taskId>`.');
}

async function main() {
  const { cmd, args, flags } = parseArgs(process.argv.slice(2));
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    help();
    return;
  }

  const pool = createPool();
  try {
    switch (cmd) {
      case 'status': {
        const rows = pool.status();
        const filtered = flags.all ? rows : rows.filter((r) => r.configured);
        if (flags.json) {
          console.log(JSON.stringify({ configured: rows.filter((r) => r.configured), unconfigured: rows.filter((r) => !r.configured) }, null, 2));
        } else {
          console.log('Configured providers:');
          console.log(table(filtered, ['provider', 'key', 'status', 'rpm', 'rpd', 'cooldown', 'models']));
          if (!flags.all) {
            const unconf = rows.filter((r) => !r.configured);
            if (unconf.length) {
              console.log('\nUnconfigured free providers (set env var NAME in .env):');
              console.log(table(unconf, ['provider', 'envVars', 'rpm', 'rpd']));
            }
          }
        }
        break;
      }
      case 'health': {
        const res = await pool.router.healthCheck({ provider: flags.provider || null });
        console.log(flags.json ? JSON.stringify(res, null, 2) : table(res, ['provider', 'ok', 'status', 'discoveredModels', 'error']));
        break;
      }
      case 'reset': {
        pool.resetCooldowns({ includeDisabled: Boolean(flags['include-disabled']) });
        console.log('Cooldowns reset.');
        break;
      }
      case 'chat': {
        const prompt = args.join(' ').trim();
        if (!prompt) throw new Error('Usage: pool chat "<prompt>"');
        const res = await pool.router.chat({
          messages: [{ role: 'user', content: prompt }],
          provider: flags.provider || null,
          model: flags.model || null,
          preferSpeed: Boolean(flags.fast),
          maxTokens: Number(flags['max-tokens']) || 1024,
        });
        if (flags.json) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          console.log(`[${res.provider}/${res.model} · ${res.latencyMs}ms]\n${res.content}`);
        }
        break;
      }
      case 'enqueue': {
        const kind = flags.kind || 'chat';
        const text = args.join(' ').trim();
        if (!text) throw new Error('Usage: pool enqueue "<prompt or goal>"');
        const payload = kind === 'dev'
          ? { repoPath: flags.repo || process.cwd(), goal: text, testCommand: flags.test || null }
          : { prompt: text, provider: flags.provider || null, model: flags.model || null };
        const id = pool.submitTask({ kind, title: text.slice(0, 80), payload });
        console.log(`Queued ${id}`);
        break;
      }
      case 'run': {
        const concurrency = Number(flags.concurrency) || 3;
        await pool.runQueue({ concurrency, drain: true });
        console.log('Queue drained.');
        break;
      }
      case 'tasks': {
        const rows = pool.listTasks({ status: flags.status || null, limit: Number(flags.limit) || 30 })
          .map((t) => ({ id: t.id, kind: t.kind, status: t.status, provider: t.provider || '-', model: t.model || '-', title: t.title.slice(0, 40) }));
        console.log(table(rows, ['id', 'kind', 'status', 'provider', 'model', 'title']));
        break;
      }
      case 'dev': {
        const goal = args.join(' ').trim();
        const repoPath = flags.repo || process.cwd();
        if (!goal) throw new Error('Usage: pool dev "<goal>" --repo <path>');
        const id = pool.submitTask({
          kind: 'dev',
          title: goal.slice(0, 80),
          payload: {
            repoPath,
            goal,
            testCommand: flags.test || null,
            maxIterations: Number(flags.iterations) || 3,
            provider: flags.provider || null,
            model: flags.model || null,
          },
        });
        await pool.runQueue({ concurrency: 1, drain: true });
        const t = pool.getTask(id);
        const rev = pool.gate.getReview(id);
        console.log(JSON.stringify({ task: t.status, error: t.error, review: rev }, null, 2));
        break;
      }
      case 'reviews': {
        const rows = pool.gate.listReviews({ state: flags.state || null })
          .map((r) => ({ task_id: r.task_id, state: r.state, branch: r.branch, tests: r.tests_passed ? 'PASS' : 'FAIL', approved_by: r.approved_by || '-' }));
        console.log(table(rows, ['task_id', 'state', 'branch', 'tests', 'approved_by']));
        break;
      }
      case 'approve': {
        const id = args[0];
        if (!id) throw new Error('Usage: pool approve <taskId> [--by Aviv]');
        const rev = pool.gate.approve(id, {
          approvedBy: flags.by || 'Aviv',
          allowFailingTests: Boolean(flags['allow-failing']),
          note: flags.note || '',
        });
        console.log(`Approved ${rev.task_id} by ${rev.approved_by}. Run \`pool merge ${rev.task_id}\` to merge.`);
        break;
      }
      case 'reject': {
        const id = args[0];
        if (!id) throw new Error('Usage: pool reject <taskId>');
        const rev = pool.gate.reject(id, { rejectedBy: flags.by || 'Aviv', note: flags.note || '' });
        console.log(`Rejected ${rev.task_id}.`);
        break;
      }
      case 'merge': {
        const id = args[0];
        if (!id) throw new Error('Usage: pool merge <taskId>');
        const rev = await pool.gate.merge(id, { actor: flags.by || 'Aviv' });
        console.log(`Merged ${rev.branch} into ${rev.base_branch}.`);
        break;
      }
      case 'context': {
        const sub = args[0];
        if (sub === 'init') {
          const p = pool.context.ensureProject({
            repoPath: flags.repo || process.cwd(),
            name: flags.name || null,
            summary: flags.summary || '',
            testCommand: flags.test || null,
          });
          console.log(JSON.stringify(p, null, 2));
        } else if (sub === 'show') {
          const p = pool.context.getProject(args[1]);
          if (!p) throw new Error(`Project not found: ${args[1]}`);
          console.log(pool.context.formatPrompt(pool.context.loadBundle(p.id)));
        } else if (sub === 'decide') {
          const p = pool.context.getProject(args[1]);
          if (!p) throw new Error(`Project not found: ${args[1]}`);
          pool.context.addDecision(p.id, args.slice(2).join(' '), 'Aviv');
          console.log('Decision recorded.');
        } else {
          throw new Error('Usage: pool context init|show|decide ...');
        }
        break;
      }
      case 'audit': {
        const limit = Number(flags.limit) || 20;
        console.log('Recent LLM calls:');
        console.log(table(pool.recentCalls(limit), ['provider', 'model', 'ok', 'http_status', 'latency_ms', 'total_tokens', 'error']));
        console.log('\nRecent audit events:');
        console.log(table(pool.recentAudit(limit), ['actor', 'action', 'allowed', 'target', 'detail']));
        break;
      }
      case 'ui': {
        const port = Number(flags.port) || 4173;
        const ui = createUiServer({ pool, host: '127.0.0.1', port });
        const info = await ui.start();
        console.log(`AI Pool dashboard listening on ${info.url} (127.0.0.1 only, read-only default). Press Ctrl+C to stop.`);
        await new Promise((resolve) => {
          const shutdown = async () => {
            await ui.stop();
            resolve();
          };
          process.once('SIGINT', shutdown);
          process.once('SIGTERM', shutdown);
        });
        break;
      }
      case 'worker': {
        const remoteUrl = flags.remote || process.env.AI_POOL_REMOTE_URL;
        const workerToken = process.env.AI_POOL_WORKER_TOKEN;
        const allowedRepos = String(process.env.AI_POOL_ALLOWED_REPOS || '')
          .split(/[;,]/)
          .map((s) => s.trim())
          .filter(Boolean);
        const agent = createWorkerAgent({ pool, remoteUrl, workerToken, allowedRepos });
        const ctrl = new AbortController();
        process.once('SIGINT', () => ctrl.abort());
        process.once('SIGTERM', () => ctrl.abort());
        console.log(`AI Pool ASUS worker connecting outbound to ${remoteUrl}${flags.once ? ' (once)' : ''}...`);
        await agent.start({ signal: ctrl.signal, once: Boolean(flags.once) });
        break;
      }
      case 'demo': {
        await runDemo(pool);
        break;
      }
      default:
        help();
    }
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error('Error:', redact(err?.message || String(err)));
  process.exitCode = 1;
});
