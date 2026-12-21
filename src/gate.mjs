import { all, audit, get, run } from './db.mjs';
import { git } from './dev_agent.mjs';

export class ApprovalRequiredError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ApprovalRequiredError';
  }
}

export function getReview(db, taskId) {
  return get(db, 'SELECT * FROM reviews WHERE task_id=?', taskId);
}

export function listReviews(db, { state = null } = {}) {
  return state
    ? all(db, 'SELECT * FROM reviews WHERE state=? ORDER BY created_at DESC', state)
    : all(db, 'SELECT * FROM reviews ORDER BY created_at DESC');
}

export function approveReview(db, taskId, {
  approvedBy = 'Aviv', allowFailingTests = false, note = '',
} = {}, now = Date.now()) {
  const rev = getReview(db, taskId);
  if (!rev) throw new Error(`Review not found: ${taskId}`);
  if (rev.state === 'merged') throw new Error(`Review ${taskId} is already merged`);
  if (!approvedBy || !String(approvedBy).trim()) throw new Error('approvedBy is required');

  run(
    db,
    `UPDATE reviews SET state='approved', approved_by=?, approved_at=?, allow_failing_tests=?, decision_note=? WHERE task_id=?`,
    approvedBy, now, allowFailingTests ? 1 : 0, note, taskId,
  );
  audit(db, { actor: approvedBy, action: 'approve_review', target: taskId, allowed: true, detail: note || 'approved' }, now);
  return getReview(db, taskId);
}

export function rejectReview(db, taskId, { rejectedBy = 'Aviv', note = '' } = {}, now = Date.now()) {
  const rev = getReview(db, taskId);
  if (!rev) throw new Error(`Review not found: ${taskId}`);
  if (rev.state === 'merged') throw new Error(`Review ${taskId} is already merged`);

  run(
    db,
    `UPDATE reviews SET state='rejected', approved_by=NULL, approved_at=NULL, decision_note=? WHERE task_id=?`,
    note, taskId,
  );
  audit(db, { actor: rejectedBy, action: 'reject_review', target: taskId, allowed: true, detail: note || 'rejected' }, now);
  return getReview(db, taskId);
}

export async function mergeReview(db, taskId, { actor = 'Aviv', cleanupWorktree = true } = {}, now = Date.now()) {
  const rev = getReview(db, taskId);
  if (!rev) throw new Error(`Review not found: ${taskId}`);

  if (rev.state !== 'approved' || !rev.approved_by) {
    audit(db, {
      actor, action: 'merge_review', target: taskId, allowed: false,
      detail: `Blocked: state=${rev.state}, approved_by=${rev.approved_by || 'none'}`,
    }, now);
    throw new ApprovalRequiredError(
      `Merge blocked for ${taskId}: explicit approval required (current state: ${rev.state}). Run \`pool approve ${taskId} --by Aviv\` first.`,
    );
  }

  if (!rev.tests_passed && !rev.allow_failing_tests) {
    audit(db, {
      actor, action: 'merge_review', target: taskId, allowed: false,
      detail: 'Blocked: tests failed and allow_failing_tests=0',
    }, now);
    throw new ApprovalRequiredError(`Merge blocked for ${taskId}: tests failed (pass --allow-failing to override).`);
  }

  await git(rev.repo_path, ['checkout', rev.base_branch]);
  await git(rev.repo_path, ['merge', '--no-ff', rev.branch, '-m', `Merge ${rev.branch} (approved by ${rev.approved_by})`]);

  if (cleanupWorktree) {
    try { await git(rev.repo_path, ['worktree', 'remove', '--force', rev.worktree]); } catch { /* ignore */ }
    try { await git(rev.repo_path, ['branch', '-d', rev.branch]); } catch { /* ignore */ }
  }

  run(db, `UPDATE reviews SET state='merged', merged_at=? WHERE task_id=?`, now, taskId);
  audit(db, {
    actor, action: 'merge_review', target: taskId, allowed: true,
    detail: `Merged ${rev.branch} into ${rev.base_branch} (approved by ${rev.approved_by})`,
  }, now);
  return getReview(db, taskId);
}
