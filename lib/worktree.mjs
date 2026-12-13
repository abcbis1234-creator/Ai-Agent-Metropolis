// lib/worktree.mjs — Git-native ephemeral worktrees for agent runs.
//
// Every mutating agent run gets an isolated worktree on branch
// `agent-run/<runId>`. All edits happen there; the main checkout is never
// touched. Results return to the base branch only via squashMerge(), which
// refuses to run without an explicit verifier attestation. discard() removes
// the worktree and branch when a run fails verification.
//
// Safety: git is invoked with execFile (no shell), runId is allow-list
// validated, and all paths are resolved under a single sandbox root.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const run = promisify(execFile);
const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function assertRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId) || runId.includes('..')) {
    throw new Error(`invalid runId: ${JSON.stringify(runId)}`);
  }
  return runId;
}

export function branchFor(runId) { return `agent-run/${assertRunId(runId)}`; }

export class WorktreeManager {
  constructor({ repoRoot = process.cwd(), sandboxRoot = null } = {}) {
    this.repoRoot = path.resolve(repoRoot);
    this.sandboxRoot = sandboxRoot
      ? path.resolve(sandboxRoot)
      : path.join(os.tmpdir(), 'agent-village-worktrees');
  }

  worktreePath(runId) {
    assertRunId(runId);
    const p = path.join(this.sandboxRoot, runId);
    if (!p.startsWith(this.sandboxRoot + path.sep)) throw new Error('worktree path escapes sandbox');
    return p;
  }

  async #git(args, cwd = this.repoRoot) {
    const { stdout } = await run('git', args, { cwd, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
    return stdout.trim();
  }

  async isGitRepo() {
    try { return (await this.#git(['rev-parse', '--is-inside-work-tree'])) === 'true'; }
    catch { return false; }
  }

  async create(runId, { base = 'HEAD' } = {}) {
    assertRunId(runId);
    if (!(await this.isGitRepo())) throw new Error(`${this.repoRoot} is not a git repository`);
    const target = this.worktreePath(runId);
    if (existsSync(target)) throw new Error(`worktree already exists for run ${runId}`);
    await mkdir(this.sandboxRoot, { recursive: true });
    await this.#git(['worktree', 'add', '-b', branchFor(runId), target, base]);
    return { runId, branch: branchFor(runId), path: target, base };
  }

  async list() {
    const out = await this.#git(['worktree', 'list', '--porcelain']).catch(() => '');
    return out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  }

  // Porcelain status of the run's worktree. Non-empty => uncommitted changes;
  // merge requires a clean (or committed) tree so nothing is silently lost.
  async status(runId) {
    const target = this.worktreePath(runId);
    if (!existsSync(target)) throw new Error(`no worktree for run ${runId}`);
    const out = await this.#git(['status', '--porcelain'], target);
    return { clean: out === '', changes: out ? out.split('\n') : [] };
  }

  // Squash-merge the run branch into the current branch of the main checkout.
  // REQUIRES verifier attestation: `verifiedBy` must name who/what passed
  // (e.g. 'verifier+critic'). Without it this always throws — no exceptions,
  // no "the agent seemed confident" path. Leaves a staged squash for the
  // caller to commit (merge --squash does not commit).
  async squashMerge(runId, { verifiedBy } = {}) {
    assertRunId(runId);
    if (!verifiedBy || typeof verifiedBy !== 'string' || !verifiedBy.trim()) {
      throw new Error('squashMerge refused: pass { verifiedBy } — a named verifier/critic attestation is required');
    }
    const st = await this.status(runId).catch(() => ({ clean: false }));
    if (!st.clean) throw new Error(`worktree for ${runId} has uncommitted changes; commit them in the worktree first`);
    const head = await this.#git(['rev-parse', '--abbrev-ref', 'HEAD']);
    await this.#git(['merge', '--squash', branchFor(runId)]);
    return { runId, branch: branchFor(runId), into: head, verifiedBy, staged: true };
  }

  async commit(runId, message) {
    const target = this.worktreePath(runId);
    if (!String(message ?? '').trim()) throw new Error('commit message is required');
    await this.#git(['add', '-A'], target);
    const st = await this.status(runId);
    if (st.clean) return { committed: false, reason: 'nothing to commit' };
    await this.#git(['commit', '-m', String(message).slice(0, 200)], target);
    return { committed: true, sha: await this.#git(['rev-parse', 'HEAD'], target) };
  }

  async discard(runId) {
    assertRunId(runId);
    const target = this.worktreePath(runId);
    if (existsSync(target)) await this.#git(['worktree', 'remove', '--force', target]).catch(() => {});
    await rm(target, { recursive: true, force: true });
    await this.#git(['branch', '-D', branchFor(runId)]).catch(() => {});
    return { discarded: runId, branch: branchFor(runId) };
  }
}

export default WorktreeManager;
