import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from reviewr import git, submit
from reviewr.github.client import GitHubClient
from reviewr.github.fetch import fetch_pull_request
from reviewr.models import PRRef
from reviewr.state import ReviewState, ThreadDecision, WorkItem


def test_parse_pr_ref():
    assert PRRef.parse("https://github.com/a/b/pull/12/files").key == "a/b#12"
    assert PRRef.parse("a/b#7").number == 7
    with pytest.raises(ValueError):
        PRRef.parse("not a pr")


def _graphql_transport(pages: dict[str, dict]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        name = body["query"].split("query ", 1)[1].split("(", 1)[0]
        return httpx.Response(200, json={"data": pages[name]})

    return httpx.MockTransport(handler)


RATE = {"cost": 1, "remaining": 4999, "resetAt": "2026-01-01T01:00:00Z"}


def _fake_pr():
    thread = {
        "id": "T1", "path": "src/a.py", "line": 3, "originalLine": 3, "startLine": None,
        "diffSide": "RIGHT", "isResolved": False, "isOutdated": True,
        "comments": {
            "pageInfo": {"hasNextPage": False},
            "nodes": [{"id": "C1", "author": None, "body": "why?", "createdAt": "2026-01-01T00:00:00Z",
                       "url": "https://x", "diffHunk": "@@ -1 +1 @@", "originalCommit": {"oid": "c" * 40}}],
        },
    }
    pr = {
        "id": "PR_1", "title": "T", "url": "https://x", "author": {"login": "me"}, "baseRefName": "main",
        "headRefName": "f", "baseRefOid": "a" * 40, "headRefOid": "b" * 40, "changedFiles": 3,
        "latestReviews": {"nodes": [{"state": "CHANGES_REQUESTED", "author": {"login": "rev", "id": "U1"}}]},
        "reviewThreads": {"pageInfo": {"hasNextPage": False, "endCursor": None}, "nodes": [thread]},
    }
    convo = {
        "reviews": {"pageInfo": {"hasNextPage": False, "endCursor": None},
                    "nodes": [{"id": "R1", "author": {"login": "r"}, "state": "COMMENTED", "body": "",
                               "submittedAt": None, "url": "https://x"}]},
        "comments": {"pageInfo": {"hasNextPage": False, "endCursor": None}, "nodes": []},
    }
    gh = GitHubClient(
        token="t",
        transport=_graphql_transport({
            "PullRequest": {"repository": {"pullRequest": pr}, "rateLimit": RATE},
            "Conversation": {"repository": {"pullRequest": convo}, "rateLimit": RATE},
        }),
    )
    return fetch_pull_request(gh, PRRef(owner="o", repo="r", number=1)), gh


def test_fetch_builds_model():
    pr, gh = _fake_pr()
    t = pr.threads[0]
    assert t.comments[0].author == "ghost"
    assert t.original_commit == "c" * 40
    assert pr.reviewers[0].user_id == "U1"
    assert pr.reviews == []  # empty-body reviews are dropped
    assert gh.last_rate_limit.remaining == 4999


def test_submission_only_rerequests_blocking_reviewers():
    pr, _ = _fake_pr()
    now = datetime.now(UTC)
    state = ReviewState(
        decisions={"T1": ThreadDecision(decision="fix", reply="Done in abc1234.", resolve=True, decided_at=now)},
        plan=[WorkItem(id=1, title="Fix it", thread_ids=["T1"], status="committed", commit_sha="abc1234def")],
    )
    sub = submit.build_submission(pr, state, None)
    assert sub.rerequest == ["rev"]
    assert sub.replies[0].resolve is True
    assert "abc1234 Fix it (1 thread)" in sub.summary


def _repo(tmp_path: Path):
    def run(*args):
        subprocess.run(["git", "-C", str(tmp_path), *args], check=True, capture_output=True)

    run("init", "-q", "-b", "main")
    run("config", "user.email", "t@t")
    run("config", "user.name", "t")
    return run


def test_changed_files_handles_renames(tmp_path: Path):
    run = _repo(tmp_path)
    (tmp_path / "old.txt").write_text("line\n" * 20)
    (tmp_path / "keep.txt").write_text("a\n")
    run("add", ".")
    run("commit", "-qm", "base")
    run("mv", "old.txt", "new.txt")
    (tmp_path / "keep.txt").write_text("b\n")
    run("commit", "-qam", "head")

    files = {f.path: f for f in git.changed_files(tmp_path, "HEAD~1", "HEAD")}
    assert files["new.txt"].status == "R" and files["new.txt"].old_path == "old.txt"
    assert (files["keep.txt"].additions, files["keep.txt"].deletions) == (1, 1)


def test_trace_stale_moved_and_edited(tmp_path: Path):
    run = _repo(tmp_path)
    lines = [f"line {i}" for i in range(1, 21)]
    (tmp_path / "a.py").write_text("\n".join(lines) + "\n")
    run("add", ".")
    run("commit", "-qm", "base")
    base = subprocess.run(
        ["git", "-C", str(tmp_path), "rev-parse", "HEAD"], capture_output=True, text=True, check=True
    ).stdout.strip()

    # Insert 3 lines at the top (moves line 10 to 13) and rewrite old line 15.
    new = ["new a", "new b", "new c", *lines]
    new[14 + 3] = "line 15 rewritten"
    (tmp_path / "a.py").write_text("\n".join(new) + "\n")
    run("commit", "-qam", "edit")

    moved = git.trace_stale(tmp_path, "a.py", base, 10, "HEAD")
    assert (moved.status, moved.current_line) == ("moved", 13)
    assert moved.commits[0].subject == "edit"

    edited = git.trace_stale(tmp_path, "a.py", base, 15, "HEAD")
    assert edited.status == "edited"
    assert "line 15 rewritten" in edited.current_snippet
    assert edited.diff.startswith("@@ -11,") and "\n-line 15\n+line 15 rewritten" in edited.diff
    assert moved.diff == ""

    run("rm", "-q", "a.py")
    run("commit", "-qm", "delete")
    assert git.trace_stale(tmp_path, "a.py", base, 10, "HEAD").status == "deleted"


def test_changed_paths_and_summary():
    from reviewr.checks import _summary, changed_paths

    patch = (
        "diff --git a/src/a.py b/src/a.py\nindex 1..2\n--- a/src/a.py\n+++ b/src/a.py\n"
        "diff --git a/src/old.py b/src/old.py\ndeleted file mode 100644\n"
    )
    paths = changed_paths(patch)
    assert [(p.path, p.deleted) for p in paths] == [("src/a.py", False), ("src/old.py", True)]
    assert _summary("x\nTests:       2 failed, 310 passed, 312 total\nRan all") == "Tests:       2 failed, 310 passed, 312 total"


def test_scoped_checks_only_touch_matching_files(tmp_path: Path):
    from reviewr.checks import run_checks
    from reviewr.config import CheckConfig, Config, RepoConfig

    run = _repo(tmp_path)
    (tmp_path / "pkg").mkdir()
    (tmp_path / "pkg" / "calc.py").write_text("def add(a, b):\n    return a + b\n")
    (tmp_path / "pkg" / "other.py").write_text("X = 1\n")
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "test_calc.py").write_text("from pkg.calc import add\n")
    (tmp_path / "tests" / "test_other.py").write_text("from pkg.other import X\n")
    (tmp_path / "e2e").mkdir()
    (tmp_path / "e2e" / "test_flow.py").write_text("import pkg.calc\n")
    run("add", ".")
    run("commit", "-qm", "base")

    repo = RepoConfig(
        path=tmp_path,
        exclude_tests=["e2e/*"],
        checks=[
            CheckConfig(name="echo files", kind="lint", match=["pkg/*.py"], run=["echo", "{files}"]),
            CheckConfig(name="echo tests", kind="test", match=["pkg/*.py"], discover="python", run=["echo", "{tests}"]),
            CheckConfig(name="js", kind="lint", match=["*.ts"], run=["false"]),
        ],
    )
    patch = "diff --git a/pkg/calc.py b/pkg/calc.py\n"
    cfg = Config(repos={"o/r": repo}, data_dir=tmp_path / "data")
    lint, tests, js = run_checks(cfg, "o/r", tmp_path, patch).runs
    assert lint.files == ["pkg/calc.py"] and lint.status == "passed"
    assert tests.tests == ["tests/test_calc.py"]  # not test_other.py, not the e2e test
    assert js.status == "skipped"


def test_jira_issue_payload(monkeypatch):
    from reviewr import jira
    from reviewr.config import JiraConfig

    monkeypatch.setenv("JIRA_EMAIL", "me@example.com")
    monkeypatch.setenv("JIRA_API_TOKEN", "t")
    sent = {}

    def handler(request: httpx.Request) -> httpx.Response:
        sent["body"] = json.loads(request.content)
        return httpx.Response(201, json={"key": "MOS-1"})

    pr, _ = _fake_pr()
    cfg = JiraConfig(base_url="https://x.atlassian.net/", project="MOS")
    key, url = jira.create_issue(cfg, pr, pr.threads, {"T1": "Fix it"}, {}, transport=httpx.MockTransport(handler))
    assert (key, url) == ("MOS-1", "https://x.atlassian.net/browse/MOS-1")
    fields = sent["body"]["fields"]
    assert fields["project"] == {"key": "MOS"} and fields["summary"].startswith("Follow-up from PR #1")
    assert fields["description"]["content"][1]["type"] == "bulletList"


def test_env_installs_from_branch_lockfiles_and_links(tmp_path: Path):
    from reviewr import envs
    from reviewr.config import Config, EnvConfig, RepoConfig

    wt = tmp_path / "wt"
    (wt / "app").mkdir(parents=True)
    (wt / "app" / "deps.txt").write_text("a==1\n")
    env = EnvConfig(
        name="py", files=["app/deps.txt"],
        install=[["mkdir", "venv"], ["cp", "app/deps.txt", "venv/installed.txt"]],
        provides={"app/.venv": "venv"},
    )
    cfg = Config(repos={"o/r": RepoConfig(path=tmp_path, envs=[env])}, data_dir=tmp_path / "data")

    links = envs.link_envs(cfg, "o/r", wt)
    assert (wt / "app" / ".venv" / "installed.txt").read_text() == "a==1\n"
    first = envs.status(cfg, "o/r", envs.worktree_reader(wt))[0]
    assert first.status == "ready"
    envs.unlink(links)
    assert not (wt / "app" / ".venv").exists()

    # A branch with different lockfiles gets its own install.
    (wt / "app" / "deps.txt").write_text("a==2\n")
    second = envs.status(cfg, "o/r", envs.worktree_reader(wt))[0]
    assert second.key != first.key and second.status == "missing"


def test_env_shared_when_another_pr_used_the_same_install(tmp_path: Path):
    from reviewr import envs
    from reviewr.config import Config, EnvConfig, RepoConfig

    wt = tmp_path / "wt"
    wt.mkdir()
    (wt / "lock").write_text("v1")
    env = EnvConfig(name="js", files=["lock"], install=[["mkdir", "mods"]], provides={"node_modules": "mods"})
    cfg = Config(repos={"o/r": RepoConfig(path=tmp_path, envs=[env])}, data_dir=tmp_path / "data")
    read = envs.worktree_reader(wt)

    envs.ensure(cfg, "o/r", env, read, "o/r#1")
    assert envs.status(cfg, "o/r", read, "o/r#1")[0].shared is False  # only its own PR so far
    envs.ensure(cfg, "o/r", env, read, "o/r#2")  # same lockfiles: reused, not reinstalled
    assert envs.status(cfg, "o/r", read, "o/r#1")[0].shared is True
    assert envs.status(cfg, "o/r", read, "o/r#2")[0].shared is True
    assert envs.status(cfg, "o/r", read)[0].shared is False  # no PR given: unknown, so not claimed


def test_seeded_install_clones_previous_env(tmp_path: Path):
    from reviewr import envs
    from reviewr.config import Config, EnvConfig, RepoConfig

    wt = tmp_path / "wt"
    wt.mkdir()
    (wt / "lock").write_text("v1")
    env = EnvConfig(
        name="js", files=["lock"],
        install=[["sh", "-c", "mkdir -p mods && echo full > mods/how && cp lock mods/lock"]],
        seed=["mods"],
        install_seeded=[["sh", "-c", "echo incremental > mods/how && cp lock mods/lock"]],
        provides={"node_modules": "mods"},
    )
    cfg = Config(repos={"o/r": RepoConfig(path=tmp_path, envs=[env])}, data_dir=tmp_path / "data")
    first = envs.ensure(cfg, "o/r", env, envs.worktree_reader(wt))
    assert (first / "mods" / "how").read_text().strip() == "full"

    (wt / "lock").write_text("v2")
    second = envs.ensure(cfg, "o/r", env, envs.worktree_reader(wt))
    assert second != first
    assert (second / "mods" / "how").read_text().strip() == "incremental"
    assert (second / "mods" / "lock").read_text() == "v2"
    assert (first / "mods" / "lock").read_text() == "v1"  # the original is untouched

    assert {i.key for i in envs.inventory(cfg)} == {first.name.rsplit("-", 1)[1], second.name.rsplit("-", 1)[1]}
    assert envs.remove([str(first)], cfg) == [str(first.resolve())]
    assert not first.exists() and second.exists()
    assert envs.remove([str(tmp_path)], cfg) == []  # never outside the env folder


def test_editor_argv_opens_worktree_as_project():
    from reviewr.config import DEFAULT_EDITORS
    from reviewr.editor import editor_argv

    root, f = Path("/wt"), Path("/wt/src/a.py")
    assert editor_argv(DEFAULT_EDITORS["vscode"], root, f, 12) == ["code", "/wt", "--goto", "/wt/src/a.py:12"]
    assert editor_argv(DEFAULT_EDITORS["pycharm"], root, f, 3) == ["pycharm", "/wt", "--line", "3", "/wt/src/a.py"]
    # Folder only: the file arguments and their flags are dropped.
    assert editor_argv(DEFAULT_EDITORS["vscode"], root, None, None) == ["code", "/wt"]
    assert editor_argv(DEFAULT_EDITORS["pycharm"], root, None, None) == ["pycharm", "/wt"]
    # Old-style templates without {root} still get the folder when no file is given.
    assert editor_argv(["zed", "{path}:{line}"], root, None, None) == ["zed", "/wt"]


def test_your_edits_are_seen_without_touching_your_index(tmp_path: Path):
    run = _repo(tmp_path)
    (tmp_path / "a.py").write_text("x = 1\n")
    (tmp_path / "b.py").write_text("y = 1\n")
    run("add", ".")
    run("commit", "-qm", "base")

    # Your edits: one tracked change, one new file. Nothing staged.
    (tmp_path / "b.py").write_text("y = 2\n")
    (tmp_path / "new.py").write_text("z = 1\n")
    diff = git.working_diff(tmp_path)
    assert "b/b.py" in diff and "b/new.py" in diff
    staged = subprocess.run(["git", "-C", str(tmp_path), "diff", "--cached", "--name-only"], capture_output=True, text=True, check=True)
    assert staged.stdout == ""  # index untouched

    # An agent patch to a.py commits only a.py; your b.py and new.py stay uncommitted.
    patch = "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n"
    git.apply_and_commit(tmp_path, patch, "agent: a")
    files = subprocess.run(["git", "-C", str(tmp_path), "show", "--name-only", "--format=", "HEAD"], capture_output=True, text=True, check=True)
    assert files.stdout.split() == ["a.py"]
    assert (tmp_path / "b.py").read_text() == "y = 2\n"

    # A patch to a file you've edited that conflicts with your edit: the commit has only
    # the patch, and your edit comes back with conflict markers.
    patch_b = "diff --git a/b.py b/b.py\n--- a/b.py\n+++ b/b.py\n@@ -1 +1 @@\n-y = 1\n+y = 3\n"
    _, conflicts = git.apply_and_commit(tmp_path, patch_b, "agent: b")
    assert conflicts == ["b.py"]
    committed = subprocess.run(["git", "-C", str(tmp_path), "show", "HEAD:b.py"], capture_output=True, text=True, check=True)
    assert committed.stdout == "y = 3\n"
    text = (tmp_path / "b.py").read_text()
    assert "<<<<<<< your edits" in text and "y = 2" in text and "y = 3" in text


def test_patch_merges_with_your_edits_to_other_lines(tmp_path: Path):
    run = _repo(tmp_path)
    (tmp_path / "m.py").write_text("a = 1\nb = 1\nc = 1\nd = 1\ne = 1\n")
    run("add", ".")
    run("commit", "-qm", "base")
    (tmp_path / "m.py").write_text("a = 1\nb = 1\nc = 1\nd = 1\ne = 2\n")  # your edit, last line
    patch = "diff --git a/m.py b/m.py\n--- a/m.py\n+++ b/m.py\n@@ -1,2 +1,2 @@\n-a = 1\n+a = 9\n b = 1\n"
    sha, conflicts = git.apply_and_commit(tmp_path, patch, "agent: m")
    assert conflicts == []
    committed = subprocess.run(["git", "-C", str(tmp_path), "show", f"{sha}:m.py"], capture_output=True, text=True, check=True)
    assert committed.stdout == "a = 9\nb = 1\nc = 1\nd = 1\ne = 1\n"  # only the patch
    assert (tmp_path / "m.py").read_text() == "a = 9\nb = 1\nc = 1\nd = 1\ne = 2\n"  # both


def test_failed_commit_puts_your_edits_back(tmp_path: Path):
    run = _repo(tmp_path)
    (tmp_path / "m.py").write_text("a = 1\n")
    run("add", ".")
    run("commit", "-qm", "base")
    (tmp_path / "m.py").write_text("mine\n")
    patch = "diff --git a/m.py b/m.py\n--- a/m.py\n+++ b/m.py\n@@ -1 +1 @@\n-a = 1\n+a = 2\n"

    def failing_commit(paths):
        raise git.GitError("hooks failed")

    with pytest.raises(git.GitError):
        git.apply_and_commit(tmp_path, patch, "x", commit=failing_commit)
    assert (tmp_path / "m.py").read_text() == "mine\n"
    staged = subprocess.run(["git", "-C", str(tmp_path), "diff", "--cached", "--name-only"], capture_output=True, text=True, check=True)
    assert staged.stdout == ""


def test_branch_worktree_uses_your_local_branch_as_is(tmp_path: Path):
    repo = tmp_path / "repo"
    repo.mkdir()
    run = _repo(repo)
    (repo / "f").write_text("1\n")
    run("add", ".")
    run("commit", "-qm", "base")
    run("branch", "feature")
    run("checkout", "-q", "feature")
    (repo / "f").write_text("2\n")
    run("commit", "-qam", "local work")
    tip = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    run("checkout", "-q", "main")

    wt = git.ensure_branch_worktree(repo, tmp_path / "wt", "feature", "main")
    assert git.current_branch(wt) == "feature"
    assert git.head_sha(wt) == tip  # not reset to the start point
    assert git.worktree_for_branch(repo, "feature").resolve() == wt.resolve()


def test_detached_worktree_at_pr_head_is_found(tmp_path: Path):
    repo = tmp_path / "repo"
    repo.mkdir()
    run = _repo(repo)
    (repo / "f").write_text("1\n")
    run("add", ".")
    run("commit", "-qm", "base")
    head = git.head_sha(repo)
    run("worktree", "add", "--detach", str(tmp_path / "wt"), head)
    assert git.worktree_for_branch(repo, "feature") is None
    assert git.worktree_detached_at(repo, head).resolve() == (tmp_path / "wt").resolve()


def test_commit_paths_commits_only_chosen_files(tmp_path: Path):
    run = _repo(tmp_path)
    (tmp_path / "a.py").write_text("1\n")
    run("add", ".")
    run("commit", "-qm", "base")
    (tmp_path / "a.py").write_text("2\n")
    (tmp_path / "notes.json").write_text("{}")
    git.commit_paths(tmp_path, "fix a", ["a.py"])
    files = subprocess.run(["git", "-C", str(tmp_path), "show", "--name-only", "--format=", "HEAD"], capture_output=True, text=True, check=True)
    assert files.stdout.split() == ["a.py"]
    assert "notes.json" in git.working_diff(tmp_path)  # still uncommitted


def test_set_draft_sends_the_right_mutation():
    from reviewr.github import client as client_mod
    from reviewr.github.fetch import set_draft

    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        sent.append(body)
        name = "convertPullRequestToDraft" if "ConvertToDraft" in body["query"] else "markPullRequestReadyForReview"
        return httpx.Response(200, json={"data": {name: {"pullRequest": {"isDraft": name == "convertPullRequestToDraft"}}}})

    old = client_mod.MUTATION_INTERVAL_S
    client_mod.MUTATION_INTERVAL_S = 0
    try:
        gh = GitHubClient(token="t", transport=httpx.MockTransport(handler))
        assert set_draft(gh, "PR_1", True) is True
        assert set_draft(gh, "PR_1", False) is False
    finally:
        client_mod.MUTATION_INTERVAL_S = old
    assert [("ConvertToDraft" in b["query"], b["variables"]["prId"]) for b in sent] == [(True, "PR_1"), (False, "PR_1")]


def test_close_pull_request_mutation():
    from reviewr.github import client as client_mod
    from reviewr.github.fetch import close_pull_request

    def handler(request: httpx.Request) -> httpx.Response:
        assert "closePullRequest" in json.loads(request.content)["query"]
        return httpx.Response(200, json={"data": {"closePullRequest": {"pullRequest": {"state": "CLOSED"}}}})

    old = client_mod.MUTATION_INTERVAL_S
    client_mod.MUTATION_INTERVAL_S = 0
    try:
        assert close_pull_request(GitHubClient(token="t", transport=httpx.MockTransport(handler)), "PR_1") == "CLOSED"
    finally:
        client_mod.MUTATION_INTERVAL_S = old


def test_no_action_posts_nothing_and_needs_no_reply():
    pr, _ = _fake_pr()
    now = datetime.now(UTC)
    state = ReviewState(decisions={"T1": ThreadDecision(decision="no_action", decided_at=now)})
    sub = submit.build_submission(pr, state, None)
    assert sub.replies == [] and sub.missing_replies == []
    assert "No action" not in sub.summary


def test_strict_schema_for_codex():
    from reviewr.llm.client import strict_schema
    from reviewr.llm.triage import _Result

    schema = strict_schema(_Result.model_json_schema())
    item = schema["$defs"]["_Item"]
    assert item["additionalProperties"] is False
    assert set(item["required"]) == set(item["properties"])  # optional fields included, as nullable
    assert {"type": "null"} in item["properties"]["stale_verdict"]["anyOf"]
    assert "title" in item["properties"] and "title" in item["required"]  # a field named title survives


def test_codex_structured_call(monkeypatch):
    from pydantic import BaseModel

    from reviewr import ai
    from reviewr.config import LLMConfig
    from reviewr.llm import client

    class Answer(BaseModel):
        word: str

    def fake_run(argv, **kw):
        out = Path(argv[argv.index("-o") + 1])
        assert "--output-schema" in argv and "read-only" in argv
        out.write_text('{"word": "fig"}')
        return subprocess.CompletedProcess(argv, 0, "", "")

    monkeypatch.setattr(ai, "current", lambda: "codex")
    monkeypatch.setattr(client.subprocess, "run", fake_run)
    assert client.structured(LLMConfig(), "sys", "user", Answer, step="suggest").word == "fig"


def test_plan_reorder_and_merge():
    """Plan: drag to reorder (commit order), and merge selected items into one."""
    from reviewr.state import ReviewState, WorkItem

    s = ReviewState(plan=[
        WorkItem(id=4, title="d", thread_ids=["T4"], status="committed"),
        WorkItem(id=1, title="a", thread_ids=["T1"]),
        WorkItem(id=2, title="b", thread_ids=["T2"], instruction="keep it small"),
        WorkItem(id=3, title="c", thread_ids=["T3", "T1"]),
    ])
    s.reorder_plan([4, 3, 1, 2])
    assert [w.id for w in s.plan] == [4, 3, 1, 2]
    with pytest.raises(ValueError):
        s.reorder_plan([1, 2])
    # Committed items are pinned first: moving one, or putting a pending item ahead of it, is rejected.
    for order in ([3, 4, 1, 2], [3, 1, 2, 4]):
        with pytest.raises(ValueError, match="Committed"):
            s.reorder_plan(order)
    assert [w.id for w in s.plan] == [4, 3, 1, 2]

    s.item(1).drafted_prompt = "old brief"  # a failed draft can leave a patch behind
    merged = s.merge_items([1, 3])
    assert merged.id == 3 and merged.title == "c" and merged.thread_ids == ["T3", "T1"]
    assert [w.id for w in s.plan] == [4, 3, 2]
    s.merge_items([2, 3], title="b and c")
    assert [(w.id, w.title) for w in s.plan] == [(4, "d"), (3, "b and c")]
    assert s.item(3).thread_ids == ["T3", "T1", "T2"] and s.item(3).instruction == "keep it small"
    assert s.item(3).drafted_prompt is None
    with pytest.raises(ValueError, match="drafted or committed"):
        s.merge_items([3, 4])

    # Committing an item from further down moves it up, after the items committed before it.
    s.plan.append(WorkItem(id=5, title="e", thread_ids=["T5"]))
    s.mark_committed(5, "abc1234")
    assert [w.id for w in s.plan] == [4, 5, 3]
    assert s.item(5).status == "committed" and s.item(5).commit_sha == "abc1234"


def test_github_issue_goes_to_the_pr_repo_with_labels():
    from reviewr import github_issues
    from reviewr.config import GitHubIssuesConfig

    calls = []

    class GH:
        def query(self, name, **kw):
            calls.append((name, kw))
            return {"repository": {"id": "R1", "hasIssuesEnabled": True, "labels": {"nodes": [{"id": "L1", "name": "Follow-up"}]}}}

        def mutate(self, name, **kw):
            calls.append((name, kw))
            return {"createIssue": {"issue": {"number": 42, "url": "https://github.com/o/r/issues/42"}}}

    pr, _ = _fake_pr()
    key, url = github_issues.create_issue(GH(), GitHubIssuesConfig(labels=["follow-up"]), pr, pr.threads, {"T1": "Fix it"}, {})
    assert (key, url) == ("#42", "https://github.com/o/r/issues/42")
    (_, target), (_, sent) = calls
    assert target == {"owner": pr.ref.owner, "repo": pr.ref.repo}
    assert sent["labelIds"] == ["L1"] and sent["title"].startswith(f"Follow-up from PR #{pr.ref.number}")
    assert "[Fix it](" in sent["body"] and "@" not in sent["body"]

    # Another repository: the key names it, and an unknown label is refused.
    key, _ = github_issues.create_issue(GH(), GitHubIssuesConfig(repo="acme/tracker"), pr, pr.threads, {}, {})
    assert key == "acme/tracker#42"
    with pytest.raises(github_issues.GitHubIssuesError, match="no label 'nope'"):
        github_issues.create_issue(GH(), GitHubIssuesConfig(labels=["nope"]), pr, pr.threads, {}, {})


def test_issue_tracker_choice_follows_what_is_set_up():
    from reviewr.config import Config, GitHubIssuesConfig, JiraConfig

    jira = JiraConfig(base_url="https://x.atlassian.net", project="MOS")
    assert Config().issue_tracker is None
    assert Config(jira=jira).issue_tracker == "jira"  # settings from before the choice
    both = Config(jira=jira, github_issues=GitHubIssuesConfig(), issue_tracker="github")
    assert both.issue_tracker == "github"
    assert Config(github_issues=GitHubIssuesConfig(), issue_tracker="jira").issue_tracker == "github"


def test_changed_lines_are_numbered_as_in_the_base():
    from reviewr import covmap

    patch = (
        "diff --git a/pkg/a.py b/pkg/a.py\n--- a/pkg/a.py\n+++ b/pkg/a.py\n"
        "@@ -10,4 +10,4 @@ def f():\n     x = 1\n-    y = 2\n+    y = 3\n     z = 4\n     return x\n"
        "@@ -30,2 +30,3 @@\n     a = 1\n+    b = 2\n     c = 3\n"
        "diff --git a/new.py b/new.py\nnew file mode 100644\n--- /dev/null\n+++ b/new.py\n@@ -0,0 +1 @@\n+print(1)\n"
    )
    assert covmap.changed_lines(patch) == {"pkg/a.py": {11, 30, 31}}


def test_tests_are_chosen_by_the_lines_they_run():
    from reviewr import covmap

    cmap = {"files": {"pkg/a.py": {"11": ["tests/test_a.py::test_y"], "30": [], "31": ["tests/test_a.py::test_c", "tests/test_b.py::test_c"]}}}
    s = covmap.select(cmap, {"pkg/a.py": {11, 31}}, "", ["tests/test_a.py", "tests/test_b.py", "tests/test_z.py"])
    assert s.tests == ["tests/test_a.py::test_c", "tests/test_a.py::test_y", "tests/test_b.py::test_c"]
    # A line that only runs at import time: every related test file.
    s = covmap.select(cmap, {"pkg/a.py": {30}}, "", ["tests/test_a.py"])
    assert s.fallback and s.tests == ["tests/test_a.py"]
    # A line no test runs: none, and the note says so.
    s = covmap.select(cmap, {"pkg/a.py": {99}}, "", ["tests/test_a.py"])
    assert s.tests == [] and s.note == "No tests currently cover the 1 line this patch touches." and s.uncovered == 1
    # Some lines covered, some not: both said.
    s = covmap.select(cmap, {"pkg/a.py": {11, 98, 99}}, "", ["tests/test_a.py"])
    assert s.tests == ["tests/test_a.py::test_y"]
    assert s.note == "1 test runs the changed lines. No tests currently cover 2 of the 3 lines this patch touches."


def test_covmap_plugin_records_which_test_runs_which_line(tmp_path: Path):
    import os
    import sys

    from reviewr import covmap

    pytest.importorskip("coverage")
    (tmp_path / "pkg").mkdir()
    (tmp_path / "pkg" / "__init__.py").write_text("")
    (tmp_path / "pkg" / "m.py").write_text("def f():\n    return 1\n\n\ndef g():\n    return 2\n")
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "test_m.py").write_text(
        "from pkg.m import f, g\n\n\ndef test_f():\n    assert f() == 1\n\n\ndef test_g():\n    assert g() == 2\n")
    out = tmp_path / "map.json"
    env = covmap.plugin_env(dict(os.environ, PYTHONPATH=str(tmp_path)), out)
    subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-p", "reviewr_covmap", "tests"],
                   cwd=tmp_path, env=env, check=True, capture_output=True)
    data = json.loads(out.read_text())
    assert data["files"]["pkg/m.py"]["2"] == ["tests/test_m.py::test_f"]
    assert data["files"]["pkg/m.py"]["6"] == ["tests/test_m.py::test_g"]
    chosen = covmap.select(data, {"pkg/m.py": {6}}, "", ["tests/test_m.py"])
    assert chosen.tests == ["tests/test_m.py::test_g"]


def test_threads_near_each_other_share_a_work_item():
    from reviewr.llm.planning import merge_overlapping
    from reviewr.state import WorkItem

    pr, _ = _fake_pr()
    t = pr.threads[0]
    near = t.model_copy(update={"id": "T2", "line": (t.line or 3) + 10})
    far = t.model_copy(update={"id": "T3", "line": (t.line or 3) + 200})
    other = t.model_copy(update={"id": "T4", "path": "src/b.py"})
    pr = pr.model_copy(update={"threads": [t, near, far, other]})
    items = [WorkItem(id=1, title="A", thread_ids=["T1"]), WorkItem(id=2, title="B", thread_ids=["T3"]),
             WorkItem(id=3, title="C", thread_ids=["T2"]), WorkItem(id=4, title="D", thread_ids=["T4"])]
    merged = merge_overlapping(pr, items)
    assert [(w.id, w.title, w.thread_ids) for w in merged] == [(1, "A", ["T1", "T2"]), (2, "B", ["T3"]), (3, "D", ["T4"])]


def test_agent_reply_splits_into_commit_line_and_notes():
    from reviewr.agent import split_reply

    assert split_reply("CHANGE: Clear the selection only after the update succeeds.\nNOTES: I couldn't run tests.") == (
        "Clear the selection only after the update succeeds.", "I couldn't run tests.")
    assert split_reply("**CHANGE:** Disable bulk actions while a run is pending.") == (
        "Disable bulk actions while a run is pending.", "")
    # No CHANGE line: whole sentences only, never cut mid-sentence.
    long = "I fixed the bulk bug in Plan.tsx. " + "It now updates the page after each change. " * 8
    change, notes = split_reply(long)
    assert change.endswith(".") and len(change) <= 240 and notes == long.strip()


def test_submit_records_the_review_and_never_reposts(tmp_path):
    """Respond: a posted reply isn't posted again unless you change it, and the review
    is recorded for its summary page and the Submitted reviews list."""
    from reviewr.store import Store

    pr, _ = _fake_pr()
    tid = pr.open_threads[0].id
    st = Store(tmp_path / "db.sqlite")
    now = datetime.now(UTC)
    st.update_state(pr.ref, lambda s: (
        s.decisions.__setitem__(tid, ThreadDecision(decision="fix", reply="Done in abc1234.", resolve=True, decided_at=now)),
        s.plan.append(WorkItem(id=1, title="Use exception()", thread_ids=[tid], status="committed", commit_sha="abc1234def")),
    ))

    class GH:
        def mutate(self, name, **kw):
            return {
                "start_review": {"addPullRequestReview": {"pullRequestReview": {"id": "R1"}}},
                "submit_review": {"submitPullRequestReview": {"pullRequestReview": {"url": "https://x/review"}}},
            }.get(name, {})

    sub = submit.build_submission(pr, st.get_state(pr.ref), None)
    assert [r.thread_id for r in sub.replies] == [tid]
    submit.execute(GH(), st, pr, sub, None)

    s = st.get_state(pr.ref)
    (rec,) = s.submissions
    assert (rec.review_url, rec.replies, rec.resolved, rec.by_decision) == ("https://x/review", 1, 1, {"Fix": 1})
    assert [c.sha for c in rec.commits] == ["abc1234def"]
    assert s.decisions[tid].posted_reply == "Done in abc1234."

    # The thread is still open (GitHub hasn't been re-fetched): nothing to post again.
    assert submit.build_submission(pr, s, None).replies == []
    # Changing the reply posts it again.
    s.decisions[tid].reply = "Done in abc1234, and tested."
    assert len(submit.build_submission(pr, s, None).replies) == 1


def test_submitted_before_posted_replies_were_recorded():
    pr, _ = _fake_pr()
    tid = pr.open_threads[0].id
    then = datetime(2026, 12, 1, tzinfo=UTC)
    state = ReviewState(submitted_at=datetime(2026, 12, 2, tzinfo=UTC),
                        decisions={tid: ThreadDecision(decision="reply", reply="Because.", decided_at=then)})
    assert submit.build_submission(pr, state, None).replies == []


def test_rounds_keep_earlier_work_out_of_the_plan():
    """Plan: after a review is posted its committed items are history; a thread decided
    Fix since then needs a work item of its own."""
    from datetime import timedelta

    posted = datetime(2026, 12, 10, 17, 30, tzinfo=UTC)
    before, after = posted - timedelta(hours=1), posted + timedelta(hours=1)
    state = ReviewState.model_validate({
        "submitted_at": posted.isoformat(),
        "decisions": {
            "T1": {"decision": "fix", "reply": "Done in abc1234.", "decided_at": before.isoformat()},
            "T2": {"decision": "fix", "reply": "", "decided_at": after.isoformat()},
            "T3": {"decision": "reply", "reply": "Because.", "decided_at": before.isoformat()},
        },
        "plan": [{"id": 1, "title": "Old fix", "thread_ids": ["T1"], "status": "committed", "commit_sha": "abc1234"}],
    })
    # Saved before reviewr kept rounds: filled in from submitted_at, once.
    assert state.plan[0].submitted and len(state.submissions) == 1
    assert [c.sha for c in state.submissions[0].commits] == ["abc1234"]
    assert state.decisions["T3"].posted_reply == "Because." and state.decisions["T2"].posted_reply is None
    assert state.current_plan() == []
    assert state.unplanned_fix_ids() == ["T2"]
    again = ReviewState.model_validate_json(state.model_dump_json())
    assert len(again.submissions) == 1

    # Deciding T1 again after the review makes it this round's work too.
    state.decisions["T1"].decided_at = after
    assert state.unplanned_fix_ids() == ["T1", "T2"]

    # The page orders this round's items only; earlier ones stay first.
    state.plan += [WorkItem(id=2, title="a", thread_ids=["T2"]), WorkItem(id=3, title="b", thread_ids=["T1"])]
    state.reorder_plan([3, 2])
    assert [w.id for w in state.plan] == [1, 3, 2]
