import { useState } from "react";
import type { CheckRun } from "../api";
import { StatusDot } from "./Visual";

const STATUS: Record<CheckRun["status"], { label: string; cls: string; mark: string }> = {
  passed: { label: "Passed", cls: "ok", mark: "✓" },
  failed: { label: "Failed", cls: "warn", mark: "✗" },
  error: { label: "Couldn't run", cls: "warn", mark: "!" },
  skipped: { label: "Skipped", cls: "", mark: "–" },
};

export function CheckRow({ run }: { run: CheckRun }) {
  const [open, setOpen] = useState(false);
  const s = STATUS[run.status];
  // Tests are node ids ("tests/test_a.py::test_x") when chosen by line, else files.
  const byLine = run.tests.some((t) => t.includes("::"));
  const detail = run.kind === "test"
    ? run.tests.length ? `${run.tests.length} ${byLine ? "test" : "test file"}${run.tests.length === 1 ? "" : "s"}` : ""
    : run.files.length ? `${run.files.length} file${run.files.length === 1 ? "" : "s"}` : "";
  return (
    <div className="check-run">
      <div className="row-wrap">
        <span className={`pill ${s.cls}`}>{s.mark} {s.label}</span>
        <span className="strong small grow">{run.name}</span>
        {detail && <span className="muted tiny">{detail}{run.duration_s ? ` · ${run.duration_s}s` : ""}</span>}
      </div>
      {run.reason && <div className="muted tiny">{run.reason}</div>}
      {run.selection && run.selection !== run.reason && <div className="muted tiny">{run.selection}</div>}
      {/* Untested lines need you: amber, whatever the tests that did run say. */}
      {!!run.uncovered_lines && (
        <StatusDot health={{
          tone: "warn",
          label: run.uncovered_lines === run.changed_lines
            ? "No tests cover these changes"
            : `No tests cover ${run.uncovered_lines} of ${run.changed_lines} changed lines`,
        }} />
      )}
      {(run.output || run.tests.length > 0) && (
        <button className="link tiny" onClick={() => setOpen(!open)}>{open ? "Hide details" : "Details"}</button>
      )}
      {open && (
        <div className="stack-gap">
          {run.command && <div className="mono tiny muted">{run.command}</div>}
          {run.tests.length > 0 && (
            <details>
              <summary className="tiny">Tests run</summary>
              <ul className="commits">{run.tests.slice(0, 200).map((t) => <li key={t} className="mono">{t}</li>)}</ul>
            </details>
          )}
          {run.output && <pre className="code"><div className="meta">{run.output}</div></pre>}
        </div>
      )}
    </div>
  );
}
