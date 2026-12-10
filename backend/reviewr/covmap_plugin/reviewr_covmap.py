"""A pytest plugin reviewr loads (`-p reviewr_covmap`) to record which test runs which
lines: one coverage context per test node id. Written to $REVIEWR_COVMAP_OUT as JSON
{"files": {path relative to the rootdir: {line: [node ids]}}}, or {"error": why}.

It needs `coverage` in the environment the tests run in; without it, it writes an
error and reviewr falls back to choosing tests by file. It changes no test outcome."""

from __future__ import annotations

import json
import os
from pathlib import Path

try:
    import coverage
except ImportError:  # the repo's test environment doesn't have it
    coverage = None

_cov = None


def _out() -> Path | None:
    p = os.environ.get("REVIEWR_COVMAP_OUT")
    return Path(p) if p else None


def pytest_configure(config):
    global _cov
    out = _out()
    if out is None:
        return
    if coverage is None:
        out.write_text(json.dumps({"error": "coverage isn't installed in the test environment"}))
        return
    _cov = coverage.Coverage(data_file=None, config_file=False, source=[str(config.rootpath)])
    _cov.start()


def pytest_runtest_setup(item):
    if _cov is not None:
        _cov.switch_context(item.nodeid)


def pytest_unconfigure(config):
    global _cov
    out = _out()
    if _cov is None or out is None:
        return
    _cov.stop()
    data = _cov.get_data()
    root = config.rootpath.resolve()
    here = Path.cwd().resolve()  # paths and node ids are written relative to where pytest ran

    def node(ctx: str) -> str:
        path, sep, rest = ctx.partition("::")
        try:
            return (root / path).resolve().relative_to(here).as_posix() + sep + rest
        except ValueError:
            return ctx

    files: dict[str, dict[str, list[str]]] = {}
    for name in data.measured_files():
        try:
            rel = Path(name).resolve().relative_to(here).as_posix()
        except ValueError:
            continue
        by_line = data.contexts_by_lineno(name)
        files[rel] = {str(n): sorted(node(c) for c in ctxs if c) for n, ctxs in by_line.items()}
    out.write_text(json.dumps({"cwd": str(here), "files": files}))
    _cov = None
