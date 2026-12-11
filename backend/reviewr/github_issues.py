"""GitHub Issues: create one follow-up issue for deferred review threads.

Uses your GitHub sign-in (the same as everything else), so there's nothing to set up
beyond choosing it. The issue goes to the pull request's own repository unless
Settings names another one.
"""

from __future__ import annotations

from reviewr.config import GitHubIssuesConfig
from reviewr.github.client import GitHubClient
from reviewr.models import PullRequest, Thread


class GitHubIssuesError(RuntimeError):
    pass


def target(cfg: GitHubIssuesConfig, pr: PullRequest) -> tuple[str, str]:
    """(owner, repo) the issue goes to."""
    if cfg.repo:
        owner, _, repo = cfg.repo.strip().partition("/")
        if not owner or not repo:
            raise GitHubIssuesError(f"{cfg.repo!r} isn't a repository; use owner/repo in Settings → Issue tracking.")
        return owner, repo
    return pr.ref.owner, pr.ref.repo


def issue_body(pr: PullRequest, threads: list[Thread], titles: dict[str, str], notes: dict[str, str]) -> str:
    """Markdown: a short intro and one bullet per thread. Reviewers are named without
    @, so filing the issue doesn't notify them."""
    lines = []
    for t in threads:
        line = f"- [{titles.get(t.id, t.path)}]({t.url}) in `{t.path}`"
        first = t.comments[0] if t.comments else None
        if first and first.body.strip():
            excerpt = " ".join(first.body.split())[:400]
            line += f"  \n  {first.author}: {excerpt}"
        if notes.get(t.id):
            line += f"  \n  Note: {notes[t.id]}"
        lines.append(line)
    return f"Review comments deferred from [{pr.ref.key}: {pr.title}]({pr.url}).\n\n" + "\n".join(lines) + "\n"


def create_issue(
    gh: GitHubClient, cfg: GitHubIssuesConfig, pr: PullRequest, threads: list[Thread],
    titles: dict[str, str], notes: dict[str, str],
) -> tuple[str, str]:
    """Create the issue; returns its key (#12, or owner/repo#12 in another repository)
    and URL."""
    owner, repo = target(cfg, pr)
    node = gh.query("issue_target", owner=owner, repo=repo).get("repository")
    if not node:
        raise GitHubIssuesError(f"{owner}/{repo} wasn't found, or your GitHub sign-in can't see it.")
    if not node.get("hasIssuesEnabled", True):
        raise GitHubIssuesError(f"Issues are turned off in {owner}/{repo}.")
    by_name = {label["name"].lower(): label["id"] for label in node["labels"]["nodes"]}
    missing = [name for name in cfg.labels if name.lower() not in by_name]
    if missing:
        raise GitHubIssuesError(f"{owner}/{repo} has no label {', '.join(repr(m) for m in missing)}.")
    data = gh.mutate(
        "create_issue", repoId=node["id"], title=f"Follow-up from PR #{pr.ref.number}: {pr.title}"[:250],
        body=issue_body(pr, threads, titles, notes), labelIds=[by_name[n.lower()] for n in cfg.labels] or None,
    )
    issue = data["createIssue"]["issue"]
    same = (owner.lower(), repo.lower()) == (pr.ref.owner.lower(), pr.ref.repo.lower())
    return (f"#{issue['number']}" if same else f"{owner}/{repo}#{issue['number']}"), issue["url"]
