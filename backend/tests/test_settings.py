import json
import subprocess
from pathlib import Path

import pytest

from reviewr import config, guidance, secrets
from reviewr.agent_tools import ToolError, Workspace
from reviewr.config import Config, RepoConfig, load_config, save_config, update_config


def _git_repo(root: Path) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "-C", str(root), "init", "-q"], check=True)
    return root


# Agent tools

def test_workspace_paths_stay_inside_the_repo(tmp_path: Path):
    repo = _git_repo(tmp_path / "repo")
    (repo / "a.py").write_text("x = 1\n")
    outside = tmp_path / "secret.txt"
    outside.write_text("no\n")
    (repo / "deps").symlink_to(tmp_path)  # like a linked node_modules
    ws = Workspace(repo)
    for bad in ("../secret.txt", str(outside), "deps/secret.txt", ".git/config"):
        with pytest.raises(ToolError):
            ws.editor({"command": "view", "path": bad})
    with pytest.raises(ToolError):
        ws.editor({"command": "create", "path": "deps/new.py", "file_text": "x"})
    assert ws.editor({"command": "view", "path": "a.py"}) == "1\tx = 1"


def test_workspace_editing(tmp_path: Path):
    repo = _git_repo(tmp_path / "repo")
    (repo / "a.py").write_text("x = 1\ny = 2\n")
    ws = Workspace(repo)
    ws.editor({"command": "str_replace", "path": "a.py", "old_str": "y = 2", "new_str": "y = 3"})
    ws.editor({"command": "insert", "path": "a.py", "insert_line": 0, "insert_text": "# top"})
    ws.editor({"command": "create", "path": "pkg/b.py", "file_text": "z = 1\n"})
    assert (repo / "a.py").read_text() == "# top\nx = 1\ny = 3\n"
    assert (repo / "pkg" / "b.py").read_text() == "z = 1\n"
    assert ws.changed == {"a.py", "pkg/b.py"}
    with pytest.raises(ToolError, match="wasn't found"):
        ws.editor({"command": "str_replace", "path": "a.py", "old_str": "nope", "new_str": ""})
    (repo / "c.py").write_text("q\nq\n")
    with pytest.raises(ToolError, match="2 times"):
        ws.editor({"command": "str_replace", "path": "c.py", "old_str": "q", "new_str": "r"})
    assert ws.editor({"command": "view", "path": "a.py", "view_range": [2, -1]}) == "2\tx = 1\n3\ty = 3"


def test_workspace_find_and_search(tmp_path: Path):
    repo = _git_repo(tmp_path / "repo")
    (repo / "src").mkdir()
    (repo / "src" / "app.ts").write_text("export const answer = 42;\n")
    (repo / "README.md").write_text("answer here\n")
    (repo / ".gitignore").write_text("build/\n")
    (repo / "build").mkdir()
    (repo / "build" / "out.ts").write_text("answer\n")
    ws = Workspace(repo)
    assert ws.find("*.ts") == "src/app.ts"  # ignored build/ isn't listed
    assert ws.search("answer", "src/**") == "src/app.ts:1:export const answer = 42;"
    assert "README.md:1:answer here" in ws.search("answer", "")
    assert ws.search("nothing-matches-this", "") == "No matches."


# Guidance

def test_guidance_is_assembled_in_order(tmp_path: Path):
    repo = _git_repo(tmp_path / "repo")
    (repo / ".reviewr" / "guidance").mkdir(parents=True)
    (repo / ".reviewr" / "guidance" / "agent.md").write_text("Committed agent guidance.")
    (repo / ".reviewr" / "guidance" / "all.md").write_text("Committed guidance for every step.")
    (repo / "CLAUDE.md").write_text("Use tabs.")
    (repo / ".claude" / "skills" / "migrations").mkdir(parents=True)
    (repo / ".claude" / "skills" / "migrations" / "SKILL.md").write_text(
        "---\nname: migrations\ndescription: How to write a database migration\n---\nSteps…"
    )
    cfg = Config(guidance={"agent": "Global agent guidance."},
                 repos={"o/r": RepoConfig(path=repo, guidance={"agent": "Repo agent guidance."})})
    text = guidance.for_step("agent", "o/r", cfg=cfg)
    order = [guidance.builtin("agent")[:30], "Global agent guidance.", "Repo agent guidance.",
             "Committed guidance for every step.", "Committed agent guidance.", "Use tabs.", "migrations: How to write"]
    positions = [text.index(part) for part in order]
    assert positions == sorted(positions)
    # Replies don't get the coding conventions or the skills.
    replies = guidance.for_step("replies", "o/r", cfg=cfg)
    assert "Use tabs." not in replies and "migrations" not in replies


# Settings store and the reviewr.toml import

def test_settings_round_trip():
    update_config(lambda c: setattr(c, "workspace_dir", Path("/tmp/ws")))
    assert load_config().workspace_dir == Path("/tmp/ws")
    saved = json.loads(config.settings_path().read_text())
    assert saved["workspace_dir"] == "/tmp/ws"


def test_reviewr_toml_and_env_are_imported_once(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("REVIEWR_SETTINGS")
    monkeypatch.setattr(config, "CONFIG_DIR", tmp_path / "cfg")
    monkeypatch.chdir(tmp_path)
    (tmp_path / "reviewr.toml").write_text(
        f'[llm]\nmodel = "claude-sonnet-5-5"\n[repos."o/r"]\npath = "{tmp_path}/clone"\n'
        f'[jira]\nbase_url = "https://x.atlassian.net"\nproject = "P"\n'
        f'data_dir = "{tmp_path}/data"\n'
    )
    (tmp_path / ".env").write_text("ANTHROPIC_API_KEY=sk-test\nJIRA_EMAIL=me@x.com\nJIRA_API_TOKEN=tok\n")
    load_config.cache_clear()
    cfg = load_config()
    assert cfg.llm.model == "claude-sonnet-5-5" and "o/r" in cfg.repos
    assert cfg.jira and cfg.jira.email == "me@x.com" and cfg.ai.claude_auth == "api_key"
    assert secrets.get_secret(secrets.ANTHROPIC_API_KEY) == "sk-test"
    assert secrets.get_secret(secrets.JIRA_API_TOKEN) == "tok"
    assert not (tmp_path / "reviewr.toml").exists() and (tmp_path / "reviewr.toml.imported").exists()
    assert (tmp_path / "cfg" / "settings.json").is_file()
    # From now on the settings file is used.
    load_config.cache_clear()
    assert load_config().llm.model == "claude-sonnet-5-5"


def test_save_rejects_invalid_settings():
    with pytest.raises(ValueError):
        update_config(lambda c: setattr(c.ai, "provider", "gpt"))
    save_config(Config())


def test_jira_needs_a_site_and_project():
    from reviewr.config import JiraConfig

    for bad in ({"base_url": "", "project": "MOS"}, {"base_url": "https://x.atlassian.net", "project": "  "}):
        with pytest.raises(ValueError):
            JiraConfig(**bad)
    with pytest.raises(ValueError):
        Config.model_validate({"jira": {"base_url": "", "project": ""}})


# The agent loop, with a stand-in for the Anthropic client

class _Block:
    def __init__(self, **kw):
        self.__dict__.update(kw)


class _FakeClient:
    """Answers the first turn with tool calls and the second with a summary."""

    def __init__(self, repo: Path):
        self.requests: list[dict] = []
        self.beta = self
        self.messages = self

    def stream(self, **kw):
        self.requests.append({**kw, "messages": list(kw["messages"])})  # as sent
        turn = len(self.requests)
        if turn == 1:
            content = [
                _Block(type="text", text="Looking at the file."),
                _Block(type="tool_use", id="t1", name="str_replace_based_edit_tool",
                       input={"command": "str_replace", "path": "a.py", "old_str": "x = 1", "new_str": "x = 2"}),
                _Block(type="tool_use", id="t2", name="str_replace_based_edit_tool",
                       input={"command": "view", "path": "../outside.txt"}),
            ]
            reply = _Block(content=content, stop_reason="tool_use")
        else:
            reply = _Block(content=[_Block(type="text", text="Changed x to 2.")], stop_reason="end_turn")

        class _Stream:
            def __enter__(self_):
                return self_

            def __exit__(self_, *a):
                return False

            def get_final_message(self_):
                return reply

        return _Stream()


def test_agent_loop_runs_tools_and_returns_errors_to_claude(tmp_path: Path, monkeypatch):
    from reviewr import agent
    from reviewr.llm import client as llm_client

    repo = _git_repo(tmp_path / "repo")
    (repo / "a.py").write_text("x = 1\n")
    fake = _FakeClient(repo)
    monkeypatch.setattr(llm_client, "anthropic_client", lambda: fake)
    out, summary = agent.run_agent_with_summary(repo, "Change x to 2.", "claude-opus-5-5")
    assert (repo / "a.py").read_text() == "x = 2\n"
    assert "Changed x to 2." in out
    assert summary == "Changed x to 2."  # the final reply alone, not narration from earlier turns
    second = fake.requests[1]["messages"]
    results = second[-1]["content"]
    assert [r["tool_use_id"] for r in results] == ["t1", "t2"]  # both results in one message
    assert results[0]["is_error"] is False and results[1]["is_error"] is True
    assert "outside the repository" in results[1]["content"]
    assert "<guidance>" in fake.requests[0]["system"]  # built-in agent guidance is included


# Paths in the settings file

def test_paths_are_saved_relative_to_home_and_workspace(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    assert Config().workspace_dir == tmp_path / "Projects"
    cfg = Config(workspace_dir="${HOME}/code", data_dir="$HOME/.data",
                 repos={"o/r": RepoConfig(path="${WORKSPACE}/o/r"), "x/y": RepoConfig(path="/srv/x/y")})
    assert cfg.workspace_dir == tmp_path / "code" and cfg.data_dir == tmp_path / ".data"
    assert cfg.repos["o/r"].path == tmp_path / "code" / "o" / "r"
    saved = cfg.model_dump(mode="json")
    assert saved["workspace_dir"] == "${HOME}/code" and saved["data_dir"] == "${HOME}/.data"
    assert saved["repos"]["o/r"]["path"] == "${WORKSPACE}/o/r"
    assert saved["repos"]["x/y"]["path"] == "/srv/x/y"
    # An absolute path inside the workspace is written relative to it.
    again = Config(workspace_dir=tmp_path / "code", repos={"o/r": RepoConfig(path=tmp_path / "code" / "o" / "r")})
    assert again.model_dump(mode="json")["repos"]["o/r"]["path"] == "${WORKSPACE}/o/r"
    assert Config.model_validate(saved) == cfg


def test_changing_the_workspace_leaves_clones_where_they_are(tmp_path: Path, monkeypatch):
    from fastapi.testclient import TestClient

    from reviewr.api import app

    monkeypatch.setenv("HOME", str(tmp_path))
    save_config(Config(workspace_dir=tmp_path / "old", repos={"o/r": RepoConfig(path=tmp_path / "old" / "o" / "r")}))
    sent = load_config().model_dump(mode="json")
    sent["workspace_dir"] = "${HOME}/new"
    monkeypatch.setattr("reviewr.api.get_settings", lambda: {"ok": True})
    assert TestClient(app).put("/api/settings/config", json=sent).status_code == 200
    cfg = load_config()
    assert cfg.workspace_dir == tmp_path / "new"
    assert cfg.repos["o/r"].path == tmp_path / "old" / "o" / "r"


def test_storage_check_survives_a_missing_clone(tmp_path: Path):
    from datetime import UTC, datetime

    from reviewr import cleanup
    from reviewr.models import PRRef, PullRequest
    from reviewr.store import Store

    cfg = Config(data_dir=tmp_path / "data", repos={"o/r": RepoConfig(path=tmp_path / "gone")})
    st = Store(tmp_path / "s.sqlite3")
    st.put_pr(PullRequest(ref=PRRef(owner="o", repo="r", number=1), node_id="n", title="t", url="u", author="a",
                          base_ref="main", head_ref="b", base_oid="0" * 40, head_oid="1" * 40, threads=[], reviews=[],
                          issue_comments=[], fetched_at=datetime.now(UTC)))

    class GH:
        def query(self, name, **kw):
            return {"repository": {"pullRequest": {"state": "OPEN"}}}

    p = cleanup.plan(cfg, st, GH())
    assert p.unknown_prs == ["o/r#1"] and p.open_prs == []
    assert len(p.skipped) == 1 and p.skipped[0].startswith("o/r#1: ")


def test_storage_check_keeps_unreadable_prs_installs_with_an_honest_reason(tmp_path: Path):
    from datetime import UTC, datetime

    from reviewr import cleanup
    from reviewr.config import EnvConfig
    from reviewr.models import PRRef, PullRequest
    from reviewr.store import Store

    js = EnvConfig(name="js", files=["package-lock.json"], install=[], provides={})
    cfg = Config(data_dir=tmp_path / "data", repos={"o/r": RepoConfig(path=tmp_path / "gone", envs=[js])})
    for name in ("js-abc123", "js-extra-def456"):
        d = tmp_path / "data" / "envs" / "o__r" / name
        d.mkdir(parents=True)
        (d / ".reviewr-ready").write_text("")
    st = Store(tmp_path / "s.sqlite3")
    st.put_pr(PullRequest(ref=PRRef(owner="o", repo="r", number=1), node_id="n", title="t", url="u", author="a",
                          base_ref="main", head_ref="b", base_oid="0" * 40, head_oid="1" * 40, threads=[], reviews=[],
                          issue_comments=[], fetched_at=datetime.now(UTC)))

    class GH:
        def query(self, name, **kw):
            return {"repository": {"pullRequest": {"state": "OPEN"}}}

    p = cleanup.plan(cfg, st, GH())
    assert [(e.label, e.reason) for e in p.envs_keep] == [("o/r · js · abc123", "kept: couldn't read o/r#1's lockfiles")]
    assert [e.label for e in p.envs_remove] == ["o/r · js-extra · def456"]


def test_storage_check_ignores_finder_files(tmp_path: Path):
    from reviewr import cleanup
    from reviewr.store import Store

    envs_root = tmp_path / "data" / "envs"
    (envs_root / "o__r" / "node-abc123").mkdir(parents=True)
    (envs_root / ".DS_Store").write_text("")
    (envs_root / "o__r" / ".DS_Store").write_text("")
    cfg = Config(data_dir=tmp_path / "data", repos={})
    p = cleanup.plan(cfg, Store(tmp_path / "s.sqlite3"), None)
    assert [e.label for e in p.envs_remove] == ["o/r · node · abc123"]


def test_unexpected_errors_name_their_cause(monkeypatch):
    from fastapi.testclient import TestClient

    from reviewr import api

    def boom(*a, **kw):
        raise NotADirectoryError("[Errno 20] Not a directory: '.DS_Store'")

    monkeypatch.setattr(api.cleanup, "plan", boom)
    monkeypatch.setattr(api, "github", lambda: None)
    r = TestClient(api.app, raise_server_exceptions=False).get("/api/cleanup")
    assert r.status_code == 500
    assert r.json()["detail"] == "NotADirectoryError: [Errno 20] Not a directory: '.DS_Store'"


def test_pr_refetched_after_a_submit_since_it_was_fetched(monkeypatch, tmp_path):
    """Overview: a PR cached before a review was posted is fetched again on the next load."""
    from datetime import UTC, datetime, timedelta

    from reviewr import api
    from reviewr.models import PRRef
    from reviewr.store import Store

    st = Store(tmp_path / "db.sqlite")
    monkeypatch.setattr(api, "store", lambda: st)
    ref = PRRef(owner="o", repo="r", number=1)

    class PR:
        def __init__(self, fetched_at):
            self.fetched_at, self.ref = fetched_at, ref

    old = PR(datetime.now(UTC) - timedelta(seconds=5))
    monkeypatch.setattr(st, "get_pr", lambda r: old)
    fetched = []
    monkeypatch.setattr(api, "fetch_pull_request", lambda gh, r: fetched.append(r) or PR(datetime.now(UTC)))
    monkeypatch.setattr(api, "github", lambda: None)
    monkeypatch.setattr(st, "put_pr", lambda pr: None)

    assert api._load_pr(ref) is old and not fetched  # nothing submitted: the cache is used
    st.update_state(ref, lambda s: setattr(s, "submitted_at", datetime.now(UTC)))
    assert api._load_pr(ref) is not old and fetched == [ref]
