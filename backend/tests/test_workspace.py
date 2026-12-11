import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path

from reviewr import detect, toolchains, workspace
from reviewr.config import Config, load_config, save_config
from reviewr.models import PRRef, PullRequest


def _reader(files: dict[str, str]):
    return lambda p: files[p].encode() if p in files else None


# Detection

def test_detects_installs_for_each_lockfile():
    files = {
        "package.json": json.dumps({"devDependencies": {"eslint": "9", "jest": "29"}}),
        "package-lock.json": "{}",
        ".nvmrc": "22",
        "web/package.json": json.dumps({"devDependencies": {"vitest": "2"}}),
        "web/pnpm-lock.yaml": "",
        "api/pyproject.toml": "[project]\nname='api'\n[tool.ruff]\n",
        "api/uv.lock": "pytest ruff",
        "scripts/requirements.txt": "black\n",
        "node_modules/x/package-lock.json": "{}",  # ignored
    }
    envs, notes = detect.detect_envs(list(files), _reader(files), python="3.12.4")
    by_name = {e.name: e for e in envs}
    assert set(by_name) == {"node", "node (web)", "python (api)", "python (scripts)"}
    assert by_name["node"].install == [["npm", "ci", "--prefix", ".", "--no-audit", "--no-fund"]]
    assert ".nvmrc" in by_name["node"].files and by_name["node"].seed == ["node_modules"]
    assert by_name["node (web)"].install == [["pnpm", "install", "--frozen-lockfile", "--dir", "web"]]
    assert by_name["python (api)"].install[0][:4] == ["uv", "sync", "--frozen", "--no-install-project"]
    assert "--python" in by_name["python (api)"].install[0]
    assert by_name["python (scripts)"].provides == {"scripts/.venv": "scripts/.venv"}
    assert notes == []

    checks = {c.name: c for c in detect.detect_checks(envs, list(files), _reader(files))}
    assert set(checks) == {"ESLint", "Jest", "Vitest (related tests) (web)", "Ruff (api)", "pytest (api)", "Black (scripts)"}
    assert checks["Ruff (api)"].cwd == "api" and checks["Ruff (api)"].match == ["api/*.py"]
    assert checks["pytest (api)"].discover == "python"


def test_yarn_plug_n_play_is_skipped_with_a_note():
    files = {"package.json": "{}", "yarn.lock": "", ".yarnrc.yml": "yarnPath: .yarn/releases/yarn.cjs\n"}
    envs, notes = detect.detect_envs(list(files), _reader(files))
    assert envs == [] and "Plug'n'Play" in notes[0]


def test_node_version_matching():
    assert toolchains.node_matches("22", (22, 11, 0))
    assert not toolchains.node_matches("22", (20, 1, 0))
    assert toolchains.node_matches(">=18 <21", (20, 0, 0))
    assert not toolchains.node_matches(">=18 <21", (22, 0, 0))
    assert toolchains.node_matches("^20.10.0", (20, 18, 1))
    assert toolchains.node_matches("lts/*", (22, 1, 0)) and not toolchains.node_matches("lts/*", (23, 1, 0))
    req, src = toolchains.node_request(_reader({"package.json": json.dumps({"engines": {"node": ">=20"}})}))
    assert (req, src) == (">=20", "package.json engines")
    req, src = toolchains.python_request(_reader({"pyproject.toml": "[project]\nrequires-python = '>=3.11'\n"}))
    assert (req, src) == (">=3.11", "pyproject.toml requires-python")


# Finding a clone and running setup

def _git(cwd: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True).stdout.strip()


def _clone(path: Path, slug: str) -> tuple[str, str]:
    path.mkdir(parents=True)
    _git(path, "init", "-q", "-b", "main")
    _git(path, "config", "user.email", "t@t")
    _git(path, "config", "user.name", "t")
    _git(path, "remote", "add", "origin", f"git@github.com:{slug}.git")
    (path / "README.md").write_text("hi\n")
    _git(path, "add", ".")
    _git(path, "commit", "-qm", "base")
    base = _git(path, "rev-parse", "HEAD")
    _git(path, "checkout", "-q", "-b", "feature")
    (path / "app.py").write_text("x = 1\n")
    _git(path, "add", ".")
    _git(path, "commit", "-qm", "feature")
    head = _git(path, "rev-parse", "HEAD")
    _git(path, "checkout", "-q", "main")
    return base, head


def test_find_clone_matches_the_remote_not_the_folder_name(tmp_path: Path):
    _clone(tmp_path / "work" / "misc" / "renamed", "acme/app")
    assert workspace.find_clone(tmp_path, "acme/app") == tmp_path / "work" / "misc" / "renamed"
    assert workspace.find_clone(tmp_path, "acme/other") is None


def test_setup_uses_an_existing_clone_and_checks_out_the_branch(tmp_path: Path):
    clone = tmp_path / "Projects" / "acme" / "app"
    base, head = _clone(clone, "acme/app")
    save_config(Config(workspace_dir=tmp_path / "Projects", data_dir=tmp_path / "data"))
    cfg = load_config()
    assert workspace.needed(cfg, "acme/app")
    pr = PullRequest(ref=PRRef(owner="acme", repo="app", number=7), node_id="n", title="t", url="u", author="a",
                     base_ref="main", head_ref="feature", base_oid=base, head_oid=head, threads=[], reviews=[],
                     issue_comments=[], fetched_at=datetime.now(UTC))
    runner = workspace.Runner(cfg, pr)
    runner.run()
    s = runner.s
    assert s.status == "done", s
    assert {st.id: st.status for st in s.steps}["clone"] == "done"
    cfg = load_config()
    assert cfg.repos["acme/app"].path == clone
    assert workspace.needed(cfg, "acme/app") is None
    assert _git(clone, "branch", "--show-current") == "main"  # your checkout is left alone
    assert "feature" in _git(clone, "worktree", "list")  # the PR branch got a worktree
    assert workspace.load(cfg, "acme/app").status == "done"


def test_which_toolchains_a_repo_uses():
    assert not detect.uses_node(["requirements.txt", "notes.md"], _reader({}))
    assert detect.uses_node(["web/package.json"], _reader({}))
    assert detect.uses_node([".tool-versions"], _reader({".tool-versions": "nodejs 22.1.0\n"}))
    assert not detect.uses_node(["vendor/node_modules/x/package.json"], _reader({}))  # a dependency's, not the repo's
    assert detect.uses_python(["tools/requirements-dev.txt"], _reader({}))
    assert detect.uses_python([".python-version"], _reader({}))
    assert not detect.uses_python(["package.json", "app.py"], _reader({}))
    # A configured install says so too, whatever the files.
    venv = detect.EnvConfig(name="python", files=[], install=[], provides={".venv": ".venv"})
    assert detect.uses_python([], _reader({}), [venv]) and not detect.uses_node([], _reader({}), [venv])


def test_with_python_changes_the_version_not_interpreter_paths():
    env = detect.EnvConfig(name="python", files=["requirements.txt"], provides={".venv": ".venv"}, install=[
        ["uv", "venv", "--python", "3.11.15", ".venv"],
        ["uv", "pip", "install", "--python", ".venv/bin/python", "-r", "requirements.txt"],
    ])
    out = detect.with_python(env, "3.13.2")
    assert out.install == [["uv", "venv", "--python", "3.13.2", ".venv"],
                           ["uv", "pip", "install", "--python", ".venv/bin/python", "-r", "requirements.txt"]]
    assert detect.with_python(out, "3.13.2") == out


def _python_only_pr(tmp_path: Path) -> tuple[Path, PullRequest]:
    """A clone whose PR branch has requirements.txt and .python-version 3.13, and no JavaScript."""
    clone = tmp_path / "Projects" / "acme" / "app"
    base, _ = _clone(clone, "acme/app")
    _git(clone, "checkout", "-q", "feature")
    (clone / "requirements.txt").write_text("pyyaml\n")
    (clone / ".python-version").write_text("3.13\n")
    _git(clone, "add", ".")
    _git(clone, "commit", "-qm", "python")
    head = _git(clone, "rev-parse", "HEAD")
    _git(clone, "checkout", "-q", "main")
    pr = PullRequest(ref=PRRef(owner="acme", repo="app", number=7), node_id="n", title="t", url="u", author="a",
                     base_ref="main", head_ref="feature", base_oid=base, head_oid=head, threads=[], reviews=[],
                     issue_comments=[], fetched_at=datetime.now(UTC))
    return clone, pr


def _fake_python(monkeypatch, version="3.13.2"):
    from reviewr import envs

    monkeypatch.setattr(toolchains, "resolve_python", lambda read: toolchains.Toolchain(
        "python", *toolchains.python_request(read), version, None))
    monkeypatch.setattr(toolchains, "resolve_node", lambda read: (_ for _ in ()).throw(AssertionError("Node resolved")))
    installed = []
    monkeypatch.setattr(envs, "ensure", lambda cfg, slug, env, read, user=None: installed.append(env) or Path("/x"))
    return installed


def test_setup_skips_node_and_follows_a_newly_pinned_python(tmp_path: Path, monkeypatch):
    """A Python-only repo set up before it pinned a version: Node isn't resolved, and the
    saved install moves to the version .python-version asks for."""
    from reviewr.config import EnvConfig, RepoConfig

    clone, pr = _python_only_pr(tmp_path)
    old = EnvConfig(name="python", files=["requirements.txt"], provides={".venv": ".venv"}, install=[
        ["uv", "venv", "--python", "3.11.15", ".venv"], ["uv", "pip", "install", "--python", ".venv/bin/python", "-r", "requirements.txt"]])
    save_config(Config(workspace_dir=tmp_path / "Projects", data_dir=tmp_path / "data",
                       repos={"acme/app": RepoConfig(path=clone, envs=[old], toolchain={"node": "26.13.1", "python": "3.11.15"})}))
    installed = _fake_python(monkeypatch)

    runner = workspace.Runner(load_config(), pr)
    runner.run()
    steps = {st.id: st for st in runner.s.steps}
    assert runner.s.status == "done", runner.s
    assert steps["node"].status == "skipped" and "package.json" in steps["node"].detail
    assert steps["python"].status == "done" and ".python-version" in steps["python"].detail
    assert steps["detect"].status == "done" and "now uses Python 3.13.2, as .python-version asks" in steps["detect"].detail
    repo = load_config().repos["acme/app"]
    assert repo.envs[0].install[0] == ["uv", "venv", "--python", "3.13.2", ".venv"]
    assert repo.toolchain == {"python": "3.13.2"}
    assert installed[0].install[0][3] == "3.13.2"  # the install ran with the new version


def test_setup_names_the_failed_step(tmp_path: Path, monkeypatch):
    from reviewr import envs

    _clone_path, pr = _python_only_pr(tmp_path)
    save_config(Config(workspace_dir=tmp_path / "Projects", data_dir=tmp_path / "data"))
    _fake_python(monkeypatch)

    def fail(cfg, slug, env, read, user=None):
        raise envs.EnvError(f"Installing {env.name} failed (exit 1).")

    monkeypatch.setattr(envs, "ensure", fail)
    runner = workspace.Runner(load_config(), pr)
    runner.run()
    assert runner.s.status == "failed"
    assert runner.s.error == "Failed: Install python dependencies. Fix what it reports, then run setup again."


# The PR's pages without a clone

def test_pages_work_without_a_clone_and_clone_actions_say_to_set_up(tmp_path: Path, monkeypatch):
    from fastapi.testclient import TestClient

    from reviewr import api

    save_config(Config(workspace_dir=tmp_path / "Projects", data_dir=tmp_path / "data"))
    api.store.cache_clear()
    pr = PullRequest(ref=PRRef(owner="acme", repo="app", number=7), node_id="n", title="t", url="u", author="a",
                     base_ref="main", head_ref="feature", base_oid="a" * 40, head_oid="b" * 40, threads=[], reviews=[],
                     issue_comments=[], fetched_at=datetime.now(UTC))
    monkeypatch.setattr(api, "_load_pr", lambda ref, refresh=False: pr)
    client = TestClient(api.app)
    base = "/api/prs/acme/app/7"
    try:
        # GitHub-backed views and the drawer's reads work.
        assert client.get(base).status_code == 200
        assert client.get(base + "/setup").json()["needed"]
        assert client.get(base + "/work").json() == {
            "path": None, "branch": "feature", "expected_branch": "feature", "created_by_reviewr": False}
        assert client.get(base + "/envs").json() == []
        assert client.get(base + "/merge").json()["session"] is None
        assert client.get(base + "/ci").json()["session"] is None
        assert client.get(base + "/submission").status_code == 200
        # Actions that need the clone answer 409 with what to do.
        for method, path in [("post", "/work/checkout"), ("get", "/work/diff"), ("get", "/merge/preview"),
                             ("get", "/merge/remote"), ("post", "/open"), ("post", "/plan/draft-all"),
                             ("post", "/envs/install"), ("get", "/threads/T1/trace")]:
            r = getattr(client, method)(base + path, **({"json": {}} if path == "/open" else {}))
            assert r.status_code == 409, (path, r.text)
            assert r.json()["detail"] == api.NO_CLONE
    finally:
        api.store.cache_clear()
