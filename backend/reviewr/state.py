"""Per-PR review state: Claude's suggestions, your decisions, the plan, and replies.

Stored as one JSON document per PR in SQLite (see store.py). It is small (one entry
per thread and per work item), and keeping it in one document makes it easy to
inspect and to change shape while the workflow is still settling.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from reviewr.checks import CheckReport

Decision = Literal["fix", "reply", "push_back", "already_done", "defer", "no_action"]
StaleVerdict = Literal["addressed", "not_addressed", "unclear"]

DECISION_LABEL: dict[str, str] = {
    "fix": "Fix",
    "reply": "Reply only",
    "push_back": "Push back",
    "already_done": "Already done",
    "defer": "Defer",
    "no_action": "No action",
}

# Nothing is posted for these: no reply, and the thread is left as it is.
NO_REPLY: set[str] = {"no_action"}

# Threads with these decisions are resolved when the reply posts; the others stay
# open for the reviewer to resolve.
RESOLVE_BY_DEFAULT: set[str] = {"fix", "already_done"}


class Suggestion(BaseModel):
    thread_id: str
    title: str
    decision: Decision
    reason: str
    similar: list[str] = Field(default_factory=list)
    stale_verdict: StaleVerdict | None = None


class ThreadDecision(BaseModel):
    decision: Decision
    note: str = ""
    reply: str = ""
    resolve: bool = False
    decided_at: datetime
    # The reply as it was posted to GitHub; None until it is. A reply is posted again
    # only if you change it afterwards.
    posted_reply: str | None = None


class TrackerIssue(BaseModel):
    """A follow-up issue filed for deferred threads (in ReviewState.jira_issues, a name
    kept from when Jira was the only tracker)."""

    key: str
    url: str
    thread_ids: list[str]
    tracker: Literal["jira", "github"] = "jira"


JiraIssue = TrackerIssue


class ThreadCheck(BaseModel):
    addressed: bool
    note: str


class ProposedFix(BaseModel):
    """A change the coding agent proposes to make failing checks pass on your own
    uncommitted edits. Nothing touches your checkout until you apply it."""
    status: Literal["running", "ready", "failed"]
    failure: str
    label: str = ""  # what failed, e.g. "Backend tests (pytest)" or "commit hooks"
    ai_name: str
    diff: str = ""
    summary: str = ""
    error: str | None = None


class AgentDraft(BaseModel):
    """An agent's draft, kept when you take it into your editor ("Adjust in editor") so
    you can go back to it."""

    patch: str
    checks: dict[str, ThreadCheck] = Field(default_factory=dict)
    agent_log: str = ""
    agent_summary: str = ""
    agent_notes: str = ""
    # Set by "Adjust in editor": the draft that was written into your checkout.
    adjusted_from: AgentDraft | None = None
    drafted_prompt: str | None = None
    drafted_inputs: dict | None = None


class WorkItem(BaseModel):
    id: int
    title: str
    thread_ids: list[str]
    mode: Literal["agent", "me"] = "agent"
    status: Literal["pending", "drafting", "ready", "failed", "committed"] = "pending"
    patch: str = ""
    checks: dict[str, ThreadCheck] = Field(default_factory=dict)
    commit_sha: str | None = None
    error: str | None = None
    agent_log: str = ""
    # The agent's final "what I changed" reply (agent_log also has its narration while it
    # worked). The commit message's 🔧 line uses it.
    agent_summary: str = ""
    # What the agent wasn't sure about or couldn't check: shown on the Fix page, not committed.
    agent_notes: str = ""
    # Set by "Adjust in editor": the draft that was written into your checkout.
    adjusted_from: AgentDraft | None = None
    instruction: str = ""
    prompt: str | None = None  # your edited agent prompt; None means the generated default
    # The prompt the current patch was drafted from; None when there's no agent patch (or
    # it was drafted before reviewr recorded this).
    drafted_prompt: str | None = None
    # What the patch was drafted from, as agent.prompt_inputs() records it: the threads'
    # comments, your notes, the instruction and any prompt you wrote. The Fix page says
    # the patch is out of date only when one of these changed, not when a line number or
    # reviewr's prompt template did. None for drafts made before reviewr recorded this.
    drafted_inputs: dict | None = None
    check_report: CheckReport | None = None
    checks_running: bool = False
    proposed_fix: ProposedFix | None = None
    # Files where your uncommitted edits, merged back after the commit, conflicted with it.
    edit_conflicts: list[str] = Field(default_factory=list)
    # Committed and posted in an earlier review: kept as history, out of this round's plan.
    submitted: bool = False


class SubmittedCommit(BaseModel):
    sha: str
    title: str
    threads: int


class SubmittedReview(BaseModel):
    """One review posted from Respond: what went to GitHub, for its summary page and the
    Submitted reviews list."""

    submitted_at: datetime
    review_url: str = ""
    branch: str = ""
    pushed: int = 0
    replies: int = 0
    resolved: int = 0
    by_decision: dict[str, int] = Field(default_factory=dict)  # decision label -> replies
    rerequested: list[str] = Field(default_factory=list)
    commits: list[SubmittedCommit] = Field(default_factory=list)  # new in this review
    summary: str = ""


class ReviewState(BaseModel):
    suggestions: dict[str, Suggestion] = Field(default_factory=dict)
    suggested_for: str | None = Field(None, description="Hash of the threads suggestions cover")
    suggested_at: datetime | None = None
    decisions: dict[str, ThreadDecision] = Field(default_factory=dict)
    plan: list[WorkItem] = Field(default_factory=list)
    jira_issues: list[JiraIssue] = Field(default_factory=list)
    summary: str | None = None
    submitted_at: datetime | None = None
    submissions: list[SubmittedReview] = Field(default_factory=list)  # oldest first

    @model_validator(mode="after")
    def _from_before_rounds(self) -> ReviewState:
        """State saved by a reviewr that recorded only submitted_at: what was decided and
        committed before then went out in that review. Recorded once, as its submission."""
        if self.submitted_at and not self.submissions:
            for d in self.decisions.values():
                if (d.posted_reply is None and d.decided_at <= self.submitted_at and d.reply.strip()
                        and d.decision not in NO_REPLY):
                    d.posted_reply = d.reply
            commits = []
            for w in self.plan:
                if w.status == "committed" and w.commit_sha:
                    w.submitted = True
                    commits.append(SubmittedCommit(sha=w.commit_sha, title=w.title, threads=len(w.thread_ids)))
            self.submissions.append(SubmittedReview(submitted_at=self.submitted_at, commits=commits))
        return self

    def current_plan(self) -> list[WorkItem]:
        """This round's work items: earlier reviews' are kept as history."""
        return [w for w in self.plan if not w.submitted]

    def unplanned_fix_ids(self) -> list[str]:
        """Fix threads with no work item this round. A thread already fixed in an earlier
        review counts only if you decided it again since."""
        current = {t for w in self.current_plan() for t in w.thread_ids}
        earlier = {t for w in self.plan if w.submitted for t in w.thread_ids}
        last = self.submissions[-1].submitted_at if self.submissions else None
        return [tid for tid in self.fix_thread_ids() if tid not in current
                and (tid not in earlier or (last is not None and self.decisions[tid].decided_at > last))]

    def item(self, item_id: int) -> WorkItem:
        for w in self.plan:
            if w.id == item_id:
                return w
        raise KeyError(item_id)

    def fix_thread_ids(self) -> list[str]:
        return [tid for tid, d in self.decisions.items() if d.decision == "fix"]

    def reorder_plan(self, ids: list[int]) -> None:
        """Put the work items in this order (the order they're drafted and committed in).
        Committed items are already in git, so they must stay first, in their commit order."""
        by_id = {w.id: w for w in self.plan}
        earlier = [w.id for w in self.plan if w.submitted]
        if earlier and sorted(ids) == sorted(w.id for w in self.current_plan()):
            ids = earlier + list(ids)  # the page orders this round's items only
        if sorted(ids) != sorted(by_id):
            raise ValueError("The new order must list every work item once.")
        committed = [w.id for w in self.plan if w.status == "committed"]
        if ids[:len(committed)] != committed:
            raise ValueError("Committed work items can't be moved; they stay first, in the order they were committed.")
        self.plan = [by_id[i] for i in ids]

    def mark_committed(self, item_id: int, sha: str) -> WorkItem:
        """Record the item's commit and move it after the items committed before it, so
        the plan's order matches the branch."""
        it = self.item(item_id)
        it.status, it.commit_sha = "committed", sha
        rest = [w for w in self.plan if w.id != item_id]
        self.plan = ([w for w in rest if w.status == "committed"] + [it]
                     + [w for w in rest if w.status != "committed"])
        return it

    def merge_items(self, ids: list[int], title: str | None = None) -> WorkItem:
        """Fold several work items into the first of them (in plan order), so they become
        one commit. Only items with no draft and no commit can be merged."""
        wanted = set(ids)
        items = [w for w in self.plan if w.id in wanted]
        if len(items) < 2 or len(items) != len(wanted):
            raise ValueError("Choose two or more work items to merge.")
        if any(w.status not in ("pending", "failed") for w in items):
            raise ValueError("Only work items that haven't been drafted or committed can be merged.")
        keep = items[0]
        threads = [tid for w in items for tid in w.thread_ids]
        keep.thread_ids = list(dict.fromkeys(threads))
        keep.title = title or keep.title
        keep.instruction = "\n".join(w.instruction for w in items if w.instruction)
        keep.status, keep.patch, keep.error, keep.prompt, keep.checks = "pending", "", None, None, {}
        keep.drafted_prompt = keep.drafted_inputs = None
        keep.check_report = None
        self.plan = [w for w in self.plan if w.id == keep.id or w.id not in wanted]
        return keep
