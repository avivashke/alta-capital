import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { dataDir } from './config.mjs';
import { addDecision, addHistory, ensureProject, formatContextPrompt, loadContextBundle, setKeyFile } from './context.mjs';
import { run } from './db.mjs';
import { redact, scrubEnv } from './redact.mjs';
import { runSandboxed } from './sandbox.mjs';
import { truncateMiddle } from './util.mjs';

const execFileAsync = promisify(execFile);

export async function git(cwd, args) {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    env: scrubEnv(process.env),
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

function listRepoFiles(dir, prefix = '', out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', '.ai-pool', 'dist', '.next', '__pycache__', '.venv'].includes(ent.name)) continue;
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) listRepoFiles(path.join(dir, ent.name), rel, out);
    else out.push(rel);
    if (out.length >= 120) break;
  }
  return out;
}

function detectTestCommand(worktree) {
  const pkgFile = path.join(worktree, 'package.json');
  if (fs.existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      if (pkg.scripts?.test && !/no test specified/i.test(pkg.scripts.test)) return 'npm test';
    } catch { /* ignore */ }
  }
  if (fs.existsSync(path.join(worktree, 'pyproject.toml')) || fs.existsSync(path.join(worktree, 'pytest.ini'))) {
    return 'pytest';
  }
  return null;
}

export function extractJson(text) {
  const s = String(text || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  try { return JSON.parse(candidate); } catch { /* try brace slice */ }
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first >= 0 && last > first) return JSON.parse(candidate.slice(first, last + 1));
  throw new Error('Model did not return valid JSON');
}

function resolveInside(rootDir, relPath) {
  const clean = String(relPath || '').replace(/^[/\\]+/, '');
  if (!clean || clean.startsWith('.git/') || clean.startsWith('.git\\') || clean === '.git') {
    throw new Error(`Refusing unsafe path: ${relPath}`);
  }
  const abs = path.resolve(rootDir, clean);
  const normRoot = path.resolve(rootDir) + path.sep;
  if (!abs.startsWith(normRoot)) {
    throw new Error(`Path escapes worktree: ${relPath}`);
  }
  return { abs, rel: clean.replace(/\\/g, '/') };
}

export async function runDevTask({
  db, router, taskId, repoPath, goal, projectId = null,
  testCommand = null, maxIterations = 3, preferQuality = true,
  provider = null, model = null, log = () => {},
}) {
  const absRepo = path.resolve(repoPath);
  const proj = projectId
    ? loadContextBundle(db, projectId)?.project
    : ensureProject(db, { repoPath: absRepo, testCommand });

  const baseBranch = (await git(absRepo, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout || 'main';
  const baseCommit = (await git(absRepo, ['rev-parse', 'HEAD'])).stdout;
  const branch = `ai-pool/${taskId}`;
  const worktree = path.join(absRepo, '.ai-pool', 'worktrees', taskId);

  fs.mkdirSync(path.dirname(worktree), { recursive: true });
  await git(absRepo, ['worktree', 'add', '-b', branch, worktree, baseCommit]);
  log('info', `Created isolated worktree ${worktree} on branch ${branch} (base ${baseBranch}@${baseCommit.slice(0, 7)})`);

  const bundle = loadContextBundle(db, proj.id);
  const contextText = formatContextPrompt(bundle);
  const files = listRepoFiles(worktree);

  const fileSnippets = [];
  for (const f of files.slice(0, 12)) {
    const abs = path.join(worktree, f);
    try {
      if (fs.statSync(abs).size > 24_000) continue;
      fileSnippets.push(`--- ${f} ---\n${truncateMiddle(fs.readFileSync(abs, 'utf8'), 2500)}`);
    } catch { /* ignore */ }
  }

  const effectiveTestCmd = testCommand || proj.test_command || detectTestCommand(worktree);
  let lastTest = null;
  let lastFeedback = '';
  let lastSummary = '';
  let lastPlan = '';
  let usedProvider = null;
  let usedModel = null;
  let iterations = 0;

  for (let iter = 1; iter <= maxIterations; iter++) {
    iterations = iter;
    log('info', `Dev iteration ${iter}/${maxIterations}`);

    const system = [
      'You are an autonomous coding worker operating inside an isolated git worktree.',
      'Return ONLY a single JSON object (no extra prose) with this exact schema:',
      '{"plan":"short plan","edits":[{"path":"relative/file/path","content":"full updated file contents"}],"summary":"short summary of changes"}',
      'Never include secrets or API keys in code. Keep edits minimal, clean, and tested.',
    ].join('\n');

    const userParts = [
      `GOAL:\n${goal}`,
      contextText ? `PROJECT CONTEXT:\n${contextText}` : '',
      `REPO FILES:\n${files.join('\n')}`,
      fileSnippets.length ? `FILE CONTENTS:\n${fileSnippets.join('\n\n')}` : '',
      lastFeedback ? `PREVIOUS TEST FAILURE (fix this):\n${lastFeedback}` : '',
    ].filter(Boolean);

    const reply = await router.chat({
      messages: [{ role: 'system', content: system }, { role: 'user', content: userParts.join('\n\n') }],
      maxTokens: 2048,
      temperature: 0.1,
      preferQuality,
      provider,
      model,
      taskId,
      projectId: proj.id,
      purpose: `dev_iter_${iter}`,
    });

    usedProvider = reply.provider;
    usedModel = reply.model;
    const parsed = extractJson(reply.content);
    lastPlan = String(parsed.plan || '');
    lastSummary = String(parsed.summary || '');

    const edits = Array.isArray(parsed.edits) ? parsed.edits : [];
    if (!edits.length) {
      throw new Error('Model returned 0 file edits');
    }

    for (const edit of edits) {
      const { abs, rel } = resolveInside(worktree, edit.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(edit.content ?? ''), 'utf8');
      setKeyFile(db, proj.id, rel, `Edited by ${taskId}`);
      log('info', `Wrote ${rel}`);
    }

    if (!effectiveTestCmd) {
      lastTest = { ok: true, skipped: true, stdout: '(no test command configured)', stderr: '' };
      break;
    }

    lastTest = await runSandboxed(effectiveTestCmd, { cwd: worktree, db, actor: `worker:${taskId}` });
    log(lastTest.ok ? 'info' : 'warn', `Tests (${effectiveTestCmd}): ${lastTest.ok ? 'PASS' : `FAIL (exit ${lastTest.exitCode})`}`);
    if (lastTest.ok) break;

    lastFeedback = `Command: ${effectiveTestCmd}\nExit: ${lastTest.exitCode}\nSTDOUT:\n${lastTest.stdout}\nSTDERR:\n${lastTest.stderr}`;
  }

  await git(worktree, ['add', '-A']);
  const statusOut = (await git(worktree, ['status', '--porcelain'])).stdout;
  if (statusOut) {
    await git(worktree, ['commit', '-m', `ai-pool(${taskId}): ${goal.slice(0, 60)}`]);
  }
  const headCommit = (await git(worktree, ['rev-parse', 'HEAD'])).stdout;
  const diffRaw = (await git(worktree, ['diff', `${baseCommit}..${headCommit}`])).stdout;
  const diff = redact(diffRaw);

  const reviewDir = path.join(dataDir(), 'reviews');
  fs.mkdirSync(reviewDir, { recursive: true });
  const diffPath = path.join(reviewDir, `${taskId}.diff`);
  const summaryPath = path.join(reviewDir, `${taskId}.md`);
  fs.writeFileSync(diffPath, diff, 'utf8');

  const testsPassed = lastTest ? (lastTest.ok ? 1 : 0) : 1;
  const state = testsPassed ? 'ready_for_review' : 'needs_attention';
  const summaryMd = [
    `# Review: ${taskId}`,
    `- **Goal**: ${goal}`,
    `- **State**: ${state} (Aviv approval required before merge)`,
    `- **Branch**: \`${branch}\` (base: \`${baseBranch}\` @ ${baseCommit.slice(0, 7)})`,
    `- **Worktree**: \`${worktree}\``,
    `- **Provider / Model**: ${usedProvider}/${usedModel}`,
    `- **Iterations**: ${iterations}`,
    `- **Tests**: ${effectiveTestCmd ? `${effectiveTestCmd} -> ${testsPassed ? 'PASS' : 'FAIL'}` : 'none'}`,
    '',
    '## Plan',
    lastPlan || '(none)',
    '',
    '## Summary',
    lastSummary || '(none)',
    '',
    '## Diff',
    '```diff',
    truncateMiddle(diff, 6000) || '(no changes)',
    '```',
  ].join('\n');
  fs.writeFileSync(summaryPath, redact(summaryMd), 'utf8');

  const now = Date.now();
  run(
    db,
    `INSERT OR REPLACE INTO reviews(
      task_id, project_id, repo_path, worktree, branch, base_branch, base_commit, head_commit,
      tests_passed, iterations, diff_path, summary_path, summary, state, created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    taskId, proj.id, absRepo, worktree, branch, baseBranch, baseCommit, headCommit,
    testsPassed, iterations, diffPath, summaryPath, redact(lastSummary), state, now,
  );

  addHistory(db, proj.id, {
    taskId, kind: 'dev', content: `${goal} -> ${state} (${branch})`, provider: usedProvider, model: usedModel,
  }, now);
  if (lastPlan) addDecision(db, proj.id, `${taskId}: ${lastPlan}`, `${usedProvider}/${usedModel}`, now);

  return {
    taskId,
    projectId: proj.id,
    state,
    branch,
    baseBranch,
    worktree,
    testsPassed: Boolean(testsPassed),
    iterations,
    diffPath,
    summaryPath,
    summary: lastSummary,
    provider: usedProvider,
    model: usedModel,
  };
}
