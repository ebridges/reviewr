"""What reviewr needs on this Mac before it can open a pull request, and how to get it.

Three things: git, a GitHub sign-in (the gh CLI's, or GITHUB_TOKEN) and one AI provider
that's ready (Claude through the ant CLI or an API key, or the Codex CLI). The PR list's
"Get started" card shows them (GET /api/setup), and so does `reviewr doctor`, which the
install script runs. Each check that fails says what fixes it: a command to run, a
Settings section, or both.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import asdict, dataclass
from pathlib import Path

from reviewr import ai, secrets
from reviewr.config import load_config

GH_LOGIN = "gh auth login --scopes repo,read:org"
GH_INSTALL = "brew install gh"
ANT_INSTALL = "brew install anthropics/tap/ant"
GIT_INSTALL = "xcode-select --install"


@dataclass
class Check:
    id: str  # "git", "github" or "ai"
    label: str
    ok: bool
    detail: str  # a few words: what's there, or what's missing
    fix: str | None = None  # a command that fixes it
    settings: str | None = None  # the Settings section that fixes it (its id)


def _run(argv: list[str], timeout: float = 10) -> subprocess.CompletedProcess | None:
    """Runs a CLI, or returns None if it isn't installed or hangs."""
    try:
        return subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return None


def github_signin() -> tuple[str | None, str | None]:
    """Where the GitHub token comes from ("GITHUB_TOKEN" or "gh CLI", None if there's
    none) and the signed-in login, when gh can say."""
    if os.environ.get("GITHUB_TOKEN"):
        return "GITHUB_TOKEN", None
    proc = _run(["gh", "api", "user", "--jq", ".login"])
    if proc is None or proc.returncode != 0:
        return None, None
    return "gh CLI", proc.stdout.strip() or None


def ant_profiles() -> list[str]:
    """Profiles saved by `ant auth login` (they're what the SDK signs in with)."""
    creds = Path(os.environ.get("ANTHROPIC_CONFIG_DIR") or Path.home() / ".config" / "anthropic") / "credentials"
    return sorted(p.stem for p in creds.glob("*.json")) if creds.is_dir() else []


def claude_ready() -> tuple[bool, str]:
    """Whether reviewr can call Claude with the sign-in method chosen in Settings."""
    if load_config().ai.claude_auth == "api_key":
        if secrets.has_secret(secrets.ANTHROPIC_API_KEY):
            return True, "API key saved in the Keychain"
        return False, "No API key saved"
    if os.environ.get("ANTHROPIC_API_KEY"):
        return True, "ANTHROPIC_API_KEY from your shell (it overrides the ant sign-in)"
    if os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return True, "ANTHROPIC_AUTH_TOKEN from your shell (it overrides the ant sign-in)"
    if profiles := ant_profiles():
        return True, f"Signed in with the ant CLI ({', '.join(profiles)})"
    if shutil.which("ant"):
        return False, "Not signed in with the ant CLI"
    return False, "The ant CLI isn't installed"


def check_git() -> Check:
    proc = _run(["git", "--version"])
    if proc is None or proc.returncode != 0:
        # On a Mac without the command line tools, /usr/bin/git is a stub that fails.
        return Check("git", "git", False, "Not installed", fix=GIT_INSTALL)
    return Check("git", "git", True, proc.stdout.strip().removeprefix("git version ") or "Installed")


def check_github() -> Check:
    source, login = github_signin()
    if source:
        who = f"Signed in as {login}" if login else "Signed in"
        return Check("github", "GitHub", True, f"{who} · {source}")
    if not shutil.which("gh"):
        return Check("github", "GitHub", False, "The GitHub CLI isn't installed", fix=f"{GH_INSTALL} && {GH_LOGIN}",
                     settings="version-control")
    return Check("github", "GitHub", False, "Not signed in", fix=GH_LOGIN, settings="version-control")


def check_ai() -> Check:
    if ai.current() == "codex":
        ok, status = ai.codex_ready()
        if ok:
            return Check("ai", "AI", True, f"Codex · {status or 'signed in'}")
        if shutil.which("codex"):
            return Check("ai", "AI", False, "Codex isn't signed in", fix="codex login", settings="ai")
        return Check("ai", "AI", False, "The Codex CLI isn't installed", settings="ai")

    ok, detail = claude_ready()
    if ok:
        return Check("ai", "AI", True, f"Claude · {detail}")
    # Claude isn't ready but Codex is: switching provider is the shortest fix.
    if ai.codex_ready()[0]:
        return Check("ai", "AI", False, "Claude isn't signed in; Codex is ready", settings="ai")
    if load_config().ai.claude_auth == "api_key":
        return Check("ai", "AI", False, "No Claude API key saved", settings="ai")
    fix = "ant auth login" if shutil.which("ant") else f"{ANT_INSTALL} && ant auth login"
    return Check("ai", "AI", False, f"Claude · {detail}", fix=fix, settings="ai")


def check_all() -> list[Check]:
    return [check_git(), check_github(), check_ai()]


def report() -> dict:
    """GET /api/setup: every check, and whether all of them pass."""
    checks = check_all()
    return {"ready": all(c.ok for c in checks), "checks": [asdict(c) for c in checks]}


def doctor() -> int:
    """`reviewr doctor`: print each check and its fix. Exits 1 if any fails."""
    checks = check_all()
    for c in checks:
        print(f"  {'ok  ' if c.ok else 'todo'}  {c.label:<7} {c.detail}")
        if not c.ok:
            if c.fix:
                print(f"              run: {c.fix}")
            if c.settings == "ai":
                print("              or sign in to Claude, paste an API key, or choose Codex in Settings → AI")
    if all(c.ok for c in checks):
        print("\nReady. Run `reviewr` in a checkout to open its pull request.")
        return 0
    print("\nreviewr opens without these, and its first page lists what's left.")
    return 1
