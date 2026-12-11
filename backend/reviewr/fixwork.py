"""The Fix step: drafting work items, checking them, and committing them.

The work happens in your checkout of the PR's branch, so your edits and reviewr's are
the same thing:
- If one of your worktrees (or your clone) has the PR branch checked out, that's it.
  Failing that, a worktree of yours detached exactly at the PR head commit.
- Otherwise reviewr creates one, on the real PR branch, at
  <data_dir>/worktrees/<owner>__<repo>__<number>/work, and Triage and Fix open it.

Accepted patches and your own changes are committed there, one commit per work item.
reviewr never stages your other changes: diffs are read without touching the index,
patch commits include only the patch's files, and lint and tests run in a throwaway
worktree (drafts/...) with a copy of the changes. Nothing is pushed until Respond.
"""

from __future__ import annotations

import logging
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

from reviewr import envs, git
from reviewr.agent import prompt_for, prompt_inputs, run_agent, run_agent_with_summary, split_reply
from reviewr.checks import CheckReport, CheckRun, run_checks
from reviewr.config import Config
from reviewr.llm.check import check_patch
from reviewr.models import PullRequest
from reviewr.state import AgentDraft, ProposedFix, ReviewState
from reviewr.store import Store

log = logging.getLogger(__name__)

# Two jobs at a time keeps API usage, CPU (tests) and disk churn reasonable.
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="fixwork")
_running: set[tuple[str, int]] = set()  # (PR key, item id) with a job in this process


def _submit(pr: PullRequest, item_id: int, fn, *args) -> None:
    """Run a job for a work item in the background, remembering that it's running here."""
    key = (pr.ref.key, item_id)
    _running.add(key)

    def run() -> None:
        try:
            fn(*args)
        finally:
            _running.discard(key)

    _executor.submit(run)


def recover_interrupted(store: Store, pr: PullRequest) -> None:
    """Drafts, checks and proposed fixes whose job isn't running in this process were cut
    off by a restart. Mark them so they can be started again instead of waiting forever."""
    state = store.get_state(pr.ref)
    stuck = [w.id for w in state.plan if (pr.ref.key, w.id) not in _running and (
        w.status == "drafting" or w.checks_running or (w.proposed_fix and w.proposed_fix.status == "running"))]
    if not stuck:
        return

    def mark(s: ReviewState) -> None:
        for w in s.plan:
            if w.id not in stuck or (pr.ref.key, w.id) in _running:
                continue
            if w.status == "drafting":
                w.status, w.error = "failed", "Interrupted because reviewr restarted. Draft it again."
            w.checks_running = False
            if w.proposed_fix and w.proposed_fix.status == "running":
                w.proposed_fix.status, w.proposed_fix.error = "failed", "Interrupted because reviewr restarted. Ask again."

    store.update_state(pr.ref, mark)


def _root(cfg: Config, pr: PullRequest) -> Path:
    return cfg.data_dir / "worktrees" / f"{pr.ref.owner}__{pr.ref.repo}__{pr.ref.number}"


def work_root(cfg: Config, pr: PullRequest) -> Path:
    """Where reviewr creates a worktree for the PR branch if you don't have one."""
    return _root(cfg, pr) / "work"


def _yours(cfg: Config, pr: PullRequest) -> Path | None:
    repo = cfg.repo_path(pr.ref.slug)
    # reviewr's drafts/ and merge/ worktrees are also detached at the head; they aren't yours.
    scratch = cfg.data_dir / "worktrees"
    return git.worktree_for_branch(repo, pr.head_ref) or git.worktree_detached_at(repo, pr.head_oid, ignore=scratch)


def existing_work_tree(cfg: Config, pr: PullRequest) -> Path | None:
    """The checkout of the PR branch, if there is one yet. Creates nothing."""
    return _yours(cfg, pr) or (work_root(cfg, pr) if work_root(cfg, pr).exists() else None)


def work_worktree(cfg: Config, pr: PullRequest) -> Path:
    """Your checkout of the PR branch; created on first use if you don't have one."""
    repo = cfg.repo_path(pr.ref.slug)
    git.ensure_commits(repo, pr.head_oid)
    return existing_work_tree(cfg, pr) or git.ensure_branch_worktree(repo, work_root(cfg, pr), pr.head_ref, pr.head_oid)


HOOK_TIMEOUT_S = 900


_SIGNING = re.compile(
    r"^.*(?:couldn't find key in agent|couldn't get agent socket|gpg failed to sign|failed to sign the data|no private key|"
    r"error: load key|signing failed|agent refused operation|could not open a connection to your authentication agent).*$",
    re.IGNORECASE | re.MULTILINE,
)


def signing_failure(output: str) -> str | None:
    """The line saying git couldn't sign a commit, if that's why it failed."""
    m = _SIGNING.search(output)
    return m.group(0).strip() if m else None


def commit_with_hooks(cfg: Config, slug: str, worktree: Path, message: str, paths: list[str] | None = None) -> tuple[str, list[str]]:
    """Commit, running the repository's commit hooks the way they run when you commit by
    hand: with the branch's dependencies linked in (so hooks like ESLint find
    node_modules) and the repo's PATH. With `paths`, only those files are committed.

    If the hooks fail only because formatters changed files, those changes are staged
    and the commit is tried once more, as you would by hand. Returns the commit and the
    files the hooks changed. Raises git.GitError with the hooks' output otherwise."""
    repo_cfg = cfg.repos[slug]
    try:
        links = envs.link_envs(cfg, slug, worktree)
    except (envs.EnvError, OSError, subprocess.SubprocessError) as e:  # the hooks may still pass without them
        log.warning("Couldn't link dependencies for commit hooks: %s", e)
        links = []
    env = envs.process_env(repo_cfg)
    scope = paths if paths is not None else ["."]
    excluded = [f":(exclude){p}" for p in envs.provided_paths(repo_cfg)]

    def attempt() -> subprocess.CompletedProcess[str]:
        argv = ["git", "-C", str(worktree), "commit", "-m", message] + (["--", *paths] if paths is not None else [])
        try:
            return subprocess.run(argv, capture_output=True, text=True, errors="replace", env=env, timeout=HOOK_TIMEOUT_S, check=False)
        except subprocess.TimeoutExpired as e:
            raise git.GitError(f"The commit hooks didn't finish within {HOOK_TIMEOUT_S // 60} minutes; nothing was committed.") from e

    try:
        proc = attempt()
        fixed: list[str] = []
        if proc.returncode != 0:
            fixed = git._git(worktree, "diff", "--name-only", "--", *scope, *excluded).stdout.split()
            if fixed:
                git._git(worktree, "add", "--", *fixed)
                proc = attempt()
        if proc.returncode != 0:
            output = (proc.stdout + proc.stderr).strip()
            if signing := signing_failure(output):
                raise git.GitError(
                    f"Your commit hooks passed, but git couldn't sign the commit, so nothing was committed in {worktree}. "
                    f"Your git config signs commits, and the signing key wasn't available to reviewr ({signing}). "
                    "If you started reviewr from Finder or the Dock before this was fixed, quit and start it again so it uses "
                    "your shell's SSH agent. Or use Apply without committing and commit the change yourself.\n\n"
                    + output[-4000:]
                )
            raise git.GitError(
                f"Your repository's commit hooks failed, so nothing was committed in {worktree}. Fix what they report, then try again.\n\n"
                + output[-4000:]
            )
        return git.head_sha(worktree), fixed
    finally:
        envs.unlink(links)


def apply_patch_and_commit(cfg: Config, pr: PullRequest, work: Path, patch: str, message: str,
                           allow_conflicts: bool = False) -> tuple[str, list[str], list[str]]:
    """Apply an agent's patch to your checkout and commit only its files, with your
    commit hooks. Uncommitted edits of yours to those files are set aside, then merged
    back on top of the commit. If the commit fails, everything is put back as it was. A
    patch that a failed earlier attempt left staged is committed as it is.

    If merging your edits back would conflict, raises git.EditsWouldConflict before
    changing anything, unless `allow_conflicts` (you chose to go ahead and resolve the
    markers yourself).

    Returns the commit, the files the hooks changed, and the files where your edits
    conflicted with the commit (they keep conflict markers)."""
    paths = git.patch_paths(patch)
    if git.staged_as(work, patch, paths):
        sha, fixed = commit_with_hooks(cfg, pr.ref.slug, work, message, paths)
        return sha, fixed, []
    if not allow_conflicts and (would := git.preview_merge_back(work, patch)):
        raise git.EditsWouldConflict(work, would)
    fixed: list[str] = []

    def commit(paths: list[str]) -> str:
        sha, changed = commit_with_hooks(cfg, pr.ref.slug, work, message, paths)
        fixed.extend(changed)
        return sha

    sha, conflicts = git.apply_and_commit(work, patch, message, commit=commit)
    return sha, fixed, conflicts


def is_created_by_reviewr(cfg: Config, pr: PullRequest, path: Path) -> bool:
    return path.resolve() == work_root(cfg, pr).resolve()


def work_status(cfg: Config, pr: PullRequest) -> dict:
    """What the Fix screen shows about the branch checkout."""
    path = existing_work_tree(cfg, pr)
    if path is None:
        return {"path": None, "branch": pr.head_ref, "created_by_reviewr": False}
    # Compare with GitHub's copy of the branch as last fetched (origin/<branch>), which
    # moves with every fetch and push; the PR head reviewr cached can be out of date.
    # Counted along the branch's own line, so a merge of main counts once.
    remote = f"origin/{pr.head_ref}"
    has_remote = git._git(path, "rev-parse", "--verify", "--quiet", remote, check=False).returncode == 0
    base = remote if has_remote else pr.head_oid
    ahead = git.commits_ahead(path, base)
    behind = int(git._git(path, "rev-list", "--count", f"HEAD..{base}", check=False).stdout.strip() or 0)
    changed = git.patch_paths(git.working_diff(path, exclude=_excluded(cfg, pr)))
    return {
        "path": str(path),
        "branch": git.current_branch(path),
        "expected_branch": pr.head_ref,
        "created_by_reviewr": is_created_by_reviewr(cfg, pr, path),
        "ahead": ahead,
        "behind": behind,
        "uncommitted": changed,
    }


def _excluded(cfg: Config, pr: PullRequest) -> list[str]:
    """Env symlink paths, kept out of diffs and commits."""
    return envs.provided_paths(cfg.repos[pr.ref.slug])


# Agent drafts

def start_draft(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> None:
    work = work_worktree(cfg, pr)

    def mark(s: ReviewState) -> None:
        item = s.item(item_id)
        item.status, item.error, item.patch, item.checks = "drafting", None, "", {}
        item.drafted_prompt = item.drafted_inputs = None
        item.check_report, item.checks_running = None, False

    store.update_state(pr.ref, mark)
    _submit(pr, item_id, _draft_job, store, cfg, pr, item_id, work)


def _draft_job(store: Store, cfg: Config, pr: PullRequest, item_id: int, work: Path) -> None:
    repo_cfg = cfg.repos[pr.ref.slug]
    draft = _root(cfg, pr) / "drafts" / f"item-{item_id}"
    try:
        state = store.get_state(pr.ref)
        item = state.item(item_id)
        git.create_draft_worktree(repo_cfg.path, draft, git.head_sha(work))
        prompt = prompt_for(pr, state, item)
        inputs = prompt_inputs(pr, state, item)
        agent_log, final = run_agent_with_summary(draft, prompt, cfg.llm.model, pr.ref.slug)
        agent_summary, agent_notes = split_reply(final)
        patch = git.working_diff(draft, exclude=envs.provided_paths(repo_cfg))
        thread_checks = check_patch(pr, item.thread_ids, patch, cfg.llm)

        def drafted(s: ReviewState) -> None:
            it = s.item(item_id)
            it.patch, it.checks, it.agent_log, it.checks_running = patch, thread_checks, agent_log, True
            it.agent_summary, it.agent_notes = agent_summary, agent_notes
            it.drafted_prompt = prompt
            it.drafted_inputs = inputs  # what "Patch below matches this prompt" compares with

        store.update_state(pr.ref, drafted)
        try:
            report = run_checks(cfg, pr.ref.slug, draft, patch, base=git.head_sha(draft)) if repo_cfg.checks else None
        except Exception as e:  # e.g. installing the branch's dependencies failed
            log.exception("Checks for item %s failed to run", item_id)
            report = _failed_report(str(e))

        def done(s: ReviewState) -> None:
            it = s.item(item_id)
            it.status, it.check_report, it.checks_running = "ready", report, False

        store.update_state(pr.ref, done)
    except Exception as e:  # any failure is shown on the work item
        log.exception("Drafting item %s failed", item_id)
        message = str(e) or type(e).__name__

        def failed(s: ReviewState) -> None:
            it = s.item(item_id)
            it.status, it.error, it.checks_running = "failed", message, False

        store.update_state(pr.ref, failed)
    finally:
        git.remove_worktree(repo_cfg.path, draft)


def accept_patch(store: Store, cfg: Config, pr: PullRequest, item_id: int, message: str,
                 allow_conflicts: bool = False, discard_edits: bool = False) -> ReviewState:
    """Commit the agent's patch. `discard_edits` first drops your uncommitted edits to
    the files it changes (you chose the agent's version over them)."""
    work = work_worktree(cfg, pr)
    item = store.get_state(pr.ref).item(item_id)
    if discard_edits and item.patch.strip():
        git.discard_edits(work, git.patch_paths(item.patch))
    if item.status == "ready" and not item.patch.strip():
        raise ValueError(
            "The agent made no changes for this item, so there's nothing to commit. If the code already does what the "
            "comment asks, mark it Already done; otherwise add to the prompt and redraft."
        )
    if item.status != "ready" or not item.patch:
        raise ValueError("This work item has no drafted patch to accept.")
    sha, _, conflicts = apply_patch_and_commit(cfg, pr, work, item.patch, message, allow_conflicts)

    def committed(s: ReviewState) -> None:
        s.mark_committed(item_id, sha).edit_conflicts = conflicts

    return store.update_state(pr.ref, committed)


def apply_uncommitted(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> ReviewState:
    """Write a drafted patch into your checkout as uncommitted edits instead of committing
    it, and make the item yours to finish: for when the commit fails (e.g. signing) or
    you want to change the patch before committing."""
    item = store.get_state(pr.ref).item(item_id)
    if item.status != "ready" or not item.patch.strip():
        raise ValueError("This work item has no drafted patch to apply.")
    work = work_worktree(cfg, pr)
    try:
        git.apply_to_worktree(work, item.patch)
    except git.GitError as e:
        raise ValueError(
            f"The patch doesn't apply to your checkout at {work}: the files it changes have edits there that overlap it. "
            "Commit or stash them, then try again."
        ) from e

    def yours(s: ReviewState) -> None:
        it = s.item(item_id)
        it.mode, it.status, it.check_report = "me", "pending", None

    return store.update_state(pr.ref, yours)


# Checks (lint and tests for the item's files)

def adjust_patch(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> ReviewState:
    """"Adjust in editor": write the agent's patch into your checkout as uncommitted
    edits, and make the item yours, so you change it in your editor and commit it."""
    item = store.get_state(pr.ref).item(item_id)
    if item.mode != "agent" or item.status != "ready" or not item.patch.strip():
        raise ValueError("There's no agent patch to adjust.")
    try:
        git.apply_to_worktree(work_worktree(cfg, pr), item.patch)
    except git.GitError as e:
        raise ValueError(
            "The patch doesn't apply to your checkout: the files it changes have uncommitted edits "
            "or changed since the draft. Commit or stash them, or redraft."
        ) from e

    def yours(s: ReviewState) -> None:
        it = s.item(item_id)
        it.adjusted_from = AgentDraft(
            patch=it.patch, checks=it.checks, agent_log=it.agent_log, agent_summary=it.agent_summary,
            agent_notes=it.agent_notes, drafted_prompt=it.drafted_prompt,
            drafted_inputs=it.drafted_inputs,
        )
        it.mode, it.status, it.patch, it.checks, it.check_report = "me", "pending", "", {}, None
        it.drafted_prompt = it.drafted_inputs = None

    return store.update_state(pr.ref, yours)


class CantUnadjust(ValueError):
    """The patch can't be taken back out of your checkout: you've edited those lines since."""


def unadjust_patch(store: Store, cfg: Config, pr: PullRequest, item_id: int, keep_files: bool = False,
                   discard_edits: bool = False) -> ReviewState:
    """Undo "Adjust in editor": the item goes back to the agent's patch. Unless
    `keep_files`, the patch is taken back out of your checkout first; if you've edited
    those lines since, nothing changes and CantUnadjust says so. `discard_edits` drops
    your edits to the patch's files instead (back to HEAD), whatever they are."""
    item = store.get_state(pr.ref).item(item_id)
    draft = item.adjusted_from
    if item.mode != "me" or draft is None or item.status == "committed":
        raise ValueError("There's no agent patch to go back to.")
    if discard_edits:
        git.discard_edits(work_worktree(cfg, pr), git.patch_paths(draft.patch))
    elif not keep_files and not git.unapply_from_worktree(work_worktree(cfg, pr), draft.patch):
        raise CantUnadjust(
            "You've changed those lines since, so the agent's patch can't be taken back out without "
            "losing your edits. Keep your changes, or drop them and use the agent's patch."
        )

    def back(s: ReviewState) -> None:
        it = s.item(item_id)
        it.mode, it.status, it.patch, it.checks = "agent", "ready", draft.patch, draft.checks
        it.agent_log, it.agent_summary, it.agent_notes = draft.agent_log, draft.agent_summary, draft.agent_notes
        it.drafted_prompt, it.check_report, it.adjusted_from = draft.drafted_prompt, None, None
        it.drafted_inputs = draft.drafted_inputs

    return store.update_state(pr.ref, back)


def _failed_report(message: str) -> CheckReport:
    return CheckReport(
        ran_at=datetime.now(UTC), scope=[],
        runs=[CheckRun(name="Environment", kind="lint", status="error", reason=message)],
    )


def start_checks(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> None:
    """Run checks in a throwaway worktree: on the agent's patch, or on a copy of your
    uncommitted changes (your own worktree and its .venv/node_modules are left alone)."""
    if not cfg.repos[pr.ref.slug].checks:
        raise ValueError(f'No checks are set up for {pr.ref.slug}. Add them under Settings → Repositories, or run workspace setup to detect them.')
    work = work_worktree(cfg, pr)
    store.update_state(pr.ref, lambda s: setattr(s.item(item_id), "checks_running", True))
    _submit(pr, item_id, _checks_job, store, cfg, pr, item_id, work)


def _checks_job(store: Store, cfg: Config, pr: PullRequest, item_id: int, work: Path) -> None:
    repo_cfg = cfg.repos[pr.ref.slug]
    item = store.get_state(pr.ref).item(item_id)
    scratch = _root(cfg, pr) / "drafts" / f"checks-{item_id}"
    report = None
    try:
        if item.mode == "agent" and item.patch:
            patch = item.patch
        else:
            patch = git.working_diff(work, exclude=envs.provided_paths(repo_cfg))
        git.create_draft_worktree(repo_cfg.path, scratch, git.head_sha(work))
        if patch.strip():
            git.apply_to_worktree(scratch, patch)
        report = run_checks(cfg, pr.ref.slug, scratch, patch, base=git.head_sha(scratch))
    except Exception as e:
        log.exception("Checks for item %s failed to run", item_id)
        report = _failed_report(str(e))
    finally:
        git.remove_worktree(repo_cfg.path, scratch)

    def save(s: ReviewState) -> None:
        it = s.item(item_id)
        it.checks_running = False
        if report is not None:
            it.check_report = report

    store.update_state(pr.ref, save)


# Your own changes

def own_changes(cfg: Config, pr: PullRequest) -> str:
    return git.working_diff(work_worktree(cfg, pr), exclude=_excluded(cfg, pr))


def check_own_changes(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> ReviewState:
    patch = own_changes(cfg, pr)
    item = store.get_state(pr.ref).item(item_id)
    checks = check_patch(pr, item.thread_ids, patch, cfg.llm)

    def save(s: ReviewState) -> None:
        s.item(item_id).checks = checks

    return store.update_state(pr.ref, save)


def commit_own_changes(store: Store, cfg: Config, pr: PullRequest, item_id: int, message: str, paths: list[str]) -> ReviewState:
    """Commit only the files you chose; your other uncommitted changes stay as they are."""
    excluded = set(_excluded(cfg, pr))
    sha = git.commit_paths(work_worktree(cfg, pr), message, [p for p in paths if p not in excluded])

    def committed(s: ReviewState) -> None:
        s.mark_committed(item_id, sha)

    return store.update_state(pr.ref, committed)


# Proposed fixes for failing checks on your own changes

def _own_fix_prompt(pr: PullRequest, title: str, instruction: str, failure: str) -> str:
    return f"""The author of the pull request "{pr.title}" is working on this change: {title}.
{f"Their note: {instruction}" if instruction else ""}
Their uncommitted changes are already in the current directory. These checks failed on them:
<failures>
{failure.strip()[-12000:]}
</failures>

Change the files so the failures are fixed, keeping what the author was doing, with the
smallest change that works. Edit files only. Don't run git commands that change the
repository (no add, commit, checkout, restore, stash or reset). When you're done, say in
two or three sentences what you changed and why."""


def start_own_fix(store: Store, cfg: Config, pr: PullRequest, item_id: int, failure: str, ai_name: str, label: str = "") -> ReviewState:
    """Have the agent fix failing checks on a copy of your uncommitted changes. The result
    is a diff on top of them, shown to you before anything changes in your checkout."""
    item = store.get_state(pr.ref).item(item_id)
    if item.status == "committed":
        raise ValueError("This work item is already committed.")
    if item.proposed_fix and item.proposed_fix.status in ("running", "ready"):
        raise ValueError("A proposed fix is already waiting. Apply or discard it first.")
    if not failure.strip():
        raise ValueError("There's no failure to fix.")
    work = work_worktree(cfg, pr)
    patch = git.working_diff(work, exclude=_excluded(cfg, pr))
    base = git.head_sha(work)

    def mark(s: ReviewState) -> None:
        s.item(item_id).proposed_fix = ProposedFix(status="running", failure=failure, ai_name=ai_name, label=label)

    state = store.update_state(pr.ref, mark)
    _submit(pr, item_id, _own_fix_job, store, cfg, pr, item_id, base, patch,
                     _own_fix_prompt(pr, item.title, item.instruction, failure))
    return state


def _own_fix_job(store: Store, cfg: Config, pr: PullRequest, item_id: int, base: str, patch: str, prompt: str) -> None:
    repo_cfg = cfg.repos[pr.ref.slug]
    scratch = _root(cfg, pr) / "drafts" / f"ownfix-{item_id}"
    try:
        git.create_draft_worktree(repo_cfg.path, scratch, base)
        if patch.strip():
            git.apply_to_worktree(scratch, patch)
        git._git(scratch, "add", "-A")  # your changes become the baseline; the agent's are on top
        output = run_agent(scratch, prompt, cfg.llm.model, pr.ref.slug)
        diff = git.unstaged_diff(scratch, envs.provided_paths(repo_cfg))

        def done(s: ReviewState) -> None:
            if f := s.item(item_id).proposed_fix:
                f.status, f.diff, f.summary, f.error = "ready", diff, output.strip()[-2000:], None

        store.update_state(pr.ref, done)
    except Exception as e:  # shown on the work item
        log.exception("Proposing a fix for item %s failed", item_id)
        message = str(e) or type(e).__name__

        def failed(s: ReviewState) -> None:
            if f := s.item(item_id).proposed_fix:
                f.status, f.error = "failed", message

        store.update_state(pr.ref, failed)
    finally:
        git.remove_worktree(repo_cfg.path, scratch)


def apply_own_fix(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> ReviewState:
    """Write the proposed change into your checkout as uncommitted edits."""
    fix = store.get_state(pr.ref).item(item_id).proposed_fix
    if not fix or fix.status != "ready":
        raise ValueError("There's no proposed fix to apply.")
    if fix.diff.strip():
        try:
            git.apply_to_worktree(work_worktree(cfg, pr), fix.diff)
        except git.GitError as e:
            raise ValueError(
                "The fix no longer applies: the files it changes were edited since it was proposed. "
                "Discard it and ask again."
            ) from e

    def applied(s: ReviewState) -> None:
        it = s.item(item_id)
        it.proposed_fix, it.check_report = None, None  # the results were for the code before the fix

    return store.update_state(pr.ref, applied)


def discard_own_fix(store: Store, cfg: Config, pr: PullRequest, item_id: int) -> ReviewState:
    def clear(s: ReviewState) -> None:
        it = s.item(item_id)
        if it.proposed_fix and it.proposed_fix.status == "running":
            raise ValueError("The agent is still working on it.")
        it.proposed_fix = None

    return store.update_state(pr.ref, clear)
