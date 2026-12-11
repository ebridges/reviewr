"""Group the threads marked Fix into work items, one commit each (the Plan step)."""

from __future__ import annotations

from pydantic import BaseModel, Field

from reviewr.config import LLMConfig
from reviewr.llm.client import structured
from reviewr.llm.render import render_thread
from reviewr.models import PullRequest
from reviewr.state import ReviewState, WorkItem


class _Item(BaseModel):
    title: str = Field(description="Imperative, under 10 words, usable as a commit subject")
    thread_ids: list[str]


class _Result(BaseModel):
    items: list[_Item] = Field(description="In the order they should be committed")


SYSTEM = """Group code review threads into work items for the PR author. Each work item
becomes one commit, so put threads together when one coherent change addresses them
all (the same refactor in several places, the same kind of cleanup). Keep unrelated
changes apart. Threads on the same file within a few dozen lines of each other must
share an item: separate commits there would edit the same code and conflict. Order
items so that ones others depend on come first. Every thread id must appear in exactly
one item."""

# Threads on the same file at most this many lines apart go in one work item, whatever
# the grouping said: drafted separately, their patches touch the same code and the
# second no longer applies once the first is committed.
NEAR_LINES = 30


def make_plan(pr: PullRequest, state: ReviewState, cfg: LLMConfig, thread_ids: list[str] | None = None) -> list[WorkItem]:
    """Group Fix threads into work items: `thread_ids`, or every Fix thread."""
    fix_ids = state.fix_thread_ids() if thread_ids is None else thread_ids
    if not fix_ids:
        return []
    blocks = []
    for tid in fix_ids:
        d = state.decisions[tid]
        extra = f"<author_note>{d.note}</author_note>" if d.note else ""
        blocks.append(render_thread(pr.thread(tid), extra=extra))
    result = structured(cfg, SYSTEM, "\n\n".join(blocks), _Result, max_tokens=16000, step="plan", slug=pr.ref.slug)

    remaining = set(fix_ids)
    items: list[WorkItem] = []
    for it in result.items:
        ids = [t for t in it.thread_ids if t in remaining]
        remaining -= set(ids)
        if ids:
            items.append(WorkItem(id=len(items) + 1, title=it.title, thread_ids=ids))
    # Anything Claude left out still needs a home.
    for tid in fix_ids:
        if tid in remaining:
            title = state.suggestions.get(tid)
            items.append(
                WorkItem(id=len(items) + 1, title=title.title if title else "Address review comment", thread_ids=[tid])
            )
    return merge_overlapping(pr, items)


def _line(t) -> int | None:
    return t.line or t.original_line


def merge_overlapping(pr: PullRequest, items: list[WorkItem]) -> list[WorkItem]:
    """Join items whose threads are on the same file within NEAR_LINES lines. The
    joined item keeps the first one's place and title; ids are renumbered."""
    parent = list(range(len(items)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    spots = [(i, t.path, _line(t)) for i, it in enumerate(items) for tid in it.thread_ids if (t := pr.thread(tid))]
    for a in range(len(spots)):
        for b in range(a + 1, len(spots)):
            (i, pa, la), (j, pb, lb) = spots[a], spots[b]
            if i != j and pa == pb and la is not None and lb is not None and abs(la - lb) <= NEAR_LINES:
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[max(ri, rj)] = min(ri, rj)
    out: list[WorkItem] = []
    index: dict[int, WorkItem] = {}
    for i, it in enumerate(items):
        root = find(i)
        if root in index:
            index[root].thread_ids.extend(it.thread_ids)
        else:
            index[root] = it.model_copy(update={"id": len(out) + 1, "thread_ids": list(it.thread_ids)})
            out.append(index[root])
    return out
