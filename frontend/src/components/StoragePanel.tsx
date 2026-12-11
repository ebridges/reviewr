import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, type CleanupItem } from "../api";
import { Hint } from "./Visual";

const gb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);

const HOW = "Dependency installs are shared: every worktree links to one install per set of lockfiles. A cleanup removes " +
  "installs no open PR needs, and reviewr's worktrees for merged or closed PRs when nothing on them is unpushed. " +
  "Checking asks GitHub whether each PR is still open.";

/** Dependency installs and worktrees in reviewr's storage, with a previewed cleanup.
 *  Shown inside Settings → Locations → Storage. */
export function StorageCheck() {
  const [asked, setAsked] = useState(false);
  const preview = useQuery({ queryKey: ["cleanup"], queryFn: api.cleanupPlan, enabled: asked });
  const run = useMutation({ mutationFn: api.cleanup, onSuccess: () => preview.refetch() });
  const d = preview.data;
  const removing = d ? d.plan.envs_remove.length + d.plan.worktrees_remove.length : 0;

  return (
    <div className="storage stack-gap">
      <div className="row-wrap">
        <button className="btn sm" title={HOW} onClick={() => (asked ? preview.refetch() : setAsked(true))} disabled={preview.isFetching}>
          {preview.isFetching ? "Checking…" : d ? "Check again" : "Check what can be removed"}
        </button>
        {d && (
          <span className="storage-counts">
            <span><b className="count-sm">{gb(d.keep_mb)}</b> <span className="muted small">in use · {d.plan.open_prs.length} open PR{d.plan.open_prs.length === 1 ? "" : "s"}</span></span>
            <span><b className="count-sm">{removing ? gb(d.remove_mb) : "0 MB"}</b> <span className="muted small">removable · {removing} item{removing === 1 ? "" : "s"}</span></span>
          </span>
        )}
      </div>
      {preview.error && <p className="error small">{(preview.error as Error).message}</p>}
      {d && (
        <>
          <ItemList title="Will be removed" items={[...d.plan.envs_remove, ...d.plan.worktrees_remove]} />
          <ItemList title="Kept" items={[...d.plan.envs_keep, ...d.plan.worktrees_keep]} />
          {(d.plan.skipped?.length ?? 0) > 0 && (
            <Hint>Couldn't read the clone for {d.plan.skipped!.length} PR{d.plan.skipped!.length === 1 ? "" : "s"}; nothing of theirs is removed. Check its path under Repositories.
              <ul className="tiny">{d.plan.skipped!.map((x) => <li key={x} className="mono">{x}</li>)}</ul>
            </Hint>
          )}
          {d.plan.unknown_prs.length > 0 && !(d.plan.skipped?.length) && (
            <p className="muted small">Couldn't reach GitHub for {d.plan.unknown_prs.join(", ")}; treated as open and kept.</p>
          )}
          {removing > 0 && (
            <div>
              <button className="btn" disabled={run.isPending}
                onClick={() => { if (confirm(`Delete ${removing} item${removing === 1 ? "" : "s"} (${gb(d.remove_mb)})? Removed installs are reinstalled automatically if needed again.`)) run.mutate(); }}>
                {run.isPending ? "Cleaning up…" : `Clean up ${gb(d.remove_mb)}`}
              </button>
            </div>
          )}
          <p className="muted tiny">Sizes come from du, which counts copy-on-write clones in full, so the real total is lower.</p>
          {run.data && <ul className="small">{run.data.done.map((x) => <li key={x}>{x}</li>)}</ul>}
          {run.error && <p className="error small">{(run.error as Error).message}</p>}
        </>
      )}
    </div>
  );
}

function ItemList({ title, items }: { title: string; items: CleanupItem[] }) {
  if (!items.length) return null;
  return (
    <details open={title === "Will be removed" && items.length <= 5}>
      <summary className="small">{title} · {items.length}</summary>
      <ul className="commits">
        {items.map((i) => (
          <li key={i.path}>
            <span className="mono">{i.label ?? i.path.split("/").slice(-2).join("/")}</span>
            {i.size_mb !== undefined && <span className="muted"> · {gb(i.size_mb)}</span>}
            <span className="muted"> · {i.reason}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
