"""Choose tests by the lines a change touches, not just the files.

For a pytest check, reviewr first finds the test files related to the changed files
(checks._python_tests). It then runs those tests once on the commit the change starts
from, with a small plugin that records which test runs which lines (a coverage map),
and keeps only the tests that run a changed line. The map is cached per commit and set
of test files, so "Run again" and later checks on the same commit reuse it.

Rules, in order:
- A changed line some test runs: that test is selected.
- A changed line that only runs at import time (module level): every related test is
  selected, since all of them import it.
- A changed line no test runs (new code, or code no test reaches): nothing is selected
  for it, and the check notes that no tests currently cover it, with how many lines.
If the map can't be built (no `coverage` in the environment, the run errors), the
check runs every related test file, as before, and says why.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path

from pydantic import BaseModel

PLUGIN_DIR = Path(__file__).with_name("covmap_plugin")
_HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


def changed_lines(patch: str) -> dict[str, set[int]]:
    """Lines of each file, numbered as in the commit the patch applies to, that the
    patch changes or deletes. An insertion counts the lines on both sides of it."""
    out: dict[str, set[int]] = {}
    path: str | None = None
    old = 0
    replacing = False  # "+" lines right after "-" lines replace them: no extra neighbours
    for line in patch.splitlines():
        if line.startswith("--- "):
            src = line[4:].strip()
            path = None if src == "/dev/null" else src.removeprefix("a/")
            continue
        if line.startswith(("+++ ", "diff --git")):
            continue
        if m := _HUNK.match(line):
            old = int(m.group(1))
            continue
        if path is None or not line or line[0] not in " +-":
            continue
        lines = out.setdefault(path, set())
        if line[0] == " ":
            old += 1
            replacing = False
        elif line[0] == "-":
            lines.add(old)
            old += 1
            replacing = True
        elif not replacing:  # a pure insertion, between old-1 and old
            lines.update(n for n in (old - 1, old) if n > 0)
    return {p: ls for p, ls in out.items() if ls}


class Selection(BaseModel):
    tests: list[str]  # pytest node ids, or test files when `fallback`
    note: str
    fallback: bool = False
    uncovered: int = 0  # changed lines no test runs
    changed: int = 0  # changed lines considered


def cache_path(data_dir: Path, slug: str, base: str, test_files: list[str]) -> Path:
    key = hashlib.sha1("\n".join(sorted(test_files)).encode()).hexdigest()[:12]
    return data_dir / "covmap" / slug.replace("/", "__") / f"{base[:12]}-{key}.json"


def plugin_env(env: dict[str, str] | None, out: Path) -> dict[str, str]:
    e = dict(env if env is not None else os.environ)
    e["PYTHONPATH"] = os.pathsep.join(p for p in (str(PLUGIN_DIR), e.get("PYTHONPATH", "")) if p)
    e["REVIEWR_COVMAP_OUT"] = str(out)
    return e


def select(covmap: dict, changed: dict[str, set[int]], prefix: str, candidates: list[str]) -> Selection:
    """Tests that run a changed line. `prefix` turns a repo path into one relative to
    the pytest rootdir the map was recorded in (the check's cwd)."""
    files = covmap.get("files", {})
    picked: set[str] = set()
    uncovered = 0
    import_time = False
    total = 0
    for path, lines in changed.items():
        rel = path[len(prefix):] if prefix and path.startswith(prefix) else path
        if not rel.endswith(".py"):
            continue
        by_line = files.get(rel, {})
        for n in lines:
            total += 1
            ctxs = by_line.get(str(n))
            if ctxs is None:
                uncovered += 1
            elif not ctxs:
                import_time = True  # runs, but outside any test: at import
            else:
                picked.update(ctxs)
    if import_time:
        return Selection(tests=candidates, fallback=True,
                         note="A changed line runs when the module is imported, so every related test runs.")
    if not picked:
        return Selection(tests=[], uncovered=uncovered, changed=total,
                         note=f"No tests currently cover the {_lines(total)} this patch touches.")
    note = "1 test runs the changed lines." if len(picked) == 1 else f"{len(picked)} tests run the changed lines."
    if uncovered:
        note += f" No tests currently cover {uncovered} of the {_lines(total)} this patch touches."
    return Selection(tests=sorted(picked), note=note, uncovered=uncovered, changed=total)


def _lines(n: int) -> str:
    return f"{n} line{'s' if n != 1 else ''}"


def load(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None
