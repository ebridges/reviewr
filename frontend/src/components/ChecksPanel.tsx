import { useState } from "react";
import type { CheckRun } from "../api";

const STATUS: Record<CheckRun["status"], { label: string; cls: string; mark: string }> = {
  passed: { label: "Passed", cls: "ok", mark: "✓" },
  failed: { label: "Failed", cls: "warn", mark: "✗" },
  error: { label: "Couldn't run", cls: "warn", mark: "!" },
  skipped: { label: "Skipped", cls: "", mark: "–" },
};

export function CheckRow({ run }: { run: CheckRun }) {
  const [open, setOpen] = useState(false);
  const s = STATUS[run.status];
  const detail = run.kind === "test"
    ? run.tests.length ? `${run.tests.length} test file${run.tests.length === 1 ? "" : "s"}` : ""
    : run.files.length ? `${run.files.length} file${run.files.length === 1 ? "" : "s"}` : "";
  return (
    <div className="check-run">
      <div className="row-wrap">
        <span className={`pill ${s.cls}`}>{s.mark} {s.label}</span>
        <span className="strong small grow">{run.name}</span>
        {detail && <span className="muted tiny">{detail}{run.duration_s ? ` · ${run.duration_s}s` : ""}</span>}
      </div>
      {run.reason && <div className="muted tiny">{run.reason}</div>}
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
