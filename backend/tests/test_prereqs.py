from pathlib import Path

from fastapi.testclient import TestClient

from reviewr import prereqs


def _path_with(tmp_path: Path, monkeypatch, *tools: str, gh_ok: bool = True) -> None:
    """PATH holds only stub CLIs: git, and whichever of gh, ant and codex are named."""
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    stubs = {"git": 'echo "git version 2.50.0"'}
    if "gh" in tools:
        stubs["gh"] = 'echo octocat' if gh_ok else 'echo "not logged in" >&2; exit 1'
    if "ant" in tools:
        stubs["ant"] = "exit 0"
    for name, body in stubs.items():
        f = bin_ / name
        f.write_text(f"#!/bin/sh\n{body}\n")
        f.chmod(0o755)
    # Only the stubs: CI runners have gh in /usr/bin (and /bin). The stubs' #!/bin/sh
    # doesn't need PATH.
    monkeypatch.setenv("PATH", str(bin_))
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    monkeypatch.setenv("ANTHROPIC_CONFIG_DIR", str(tmp_path / "anthropic"))


def test_nothing_installed_says_what_to_run(tmp_path, monkeypatch):
    _path_with(tmp_path, monkeypatch)
    git, github, ai_ = prereqs.check_all()
    assert git.ok and git.detail == "2.50.0"
    assert not github.ok and github.fix == f"{prereqs.GH_INSTALL} && {prereqs.GH_LOGIN}"
    assert not ai_.ok and ai_.fix == f"{prereqs.ANT_INSTALL} && ant auth login" and ai_.settings == "ai"
    assert prereqs.report()["ready"] is False


def test_gh_installed_but_signed_out(tmp_path, monkeypatch):
    _path_with(tmp_path, monkeypatch, "gh", "ant", gh_ok=False)
    github = prereqs.check_github()
    assert not github.ok and github.fix == prereqs.GH_LOGIN
    assert prereqs.check_ai().fix == "ant auth login"


def test_everything_ready(tmp_path, monkeypatch, capsys):
    _path_with(tmp_path, monkeypatch, "gh", "ant")
    (tmp_path / "anthropic" / "credentials").mkdir(parents=True)
    (tmp_path / "anthropic" / "credentials" / "default.json").write_text("{}")
    assert prereqs.check_github().detail == "Signed in as octocat · gh CLI"
    assert prereqs.report()["ready"] is True
    assert prereqs.doctor() == 0
    assert "Ready." in capsys.readouterr().out


def test_settings_load_without_the_gh_cli(tmp_path, monkeypatch):
    """Settings used to fail with a 500 when gh wasn't installed at all."""
    _path_with(tmp_path, monkeypatch)
    from reviewr.api import app

    client = TestClient(app)
    s = client.get("/api/settings")
    assert s.status_code == 200 and s.json()["github"] is None
    setup = client.get("/api/setup").json()
    assert [c["id"] for c in setup["checks"] if not c["ok"]] == ["github", "ai"]
