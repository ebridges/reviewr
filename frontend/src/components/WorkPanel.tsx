import { useState, type ReactNode } from "react";
import { api, type WorkStatus } from "../api";
import { storageGet } from "../lib";
import { OpenInEditorIcon } from "./Brand";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, CopyIcon, FolderIcon, GitBranchIcon, PencilIcon } from "./Icons";
import { wrongBranch, type Workspace } from "./useWorkspace";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The drawer's Branch section: where the PR branch is checked out (the one place your
 *  edits, reviewr's commits and the final push all happen) and how it compares with
 *  GitHub. Checking out creates reviewr's own worktree if you have no checkout of the
 *  branch; it doesn't open an editor. */
export function BranchSection({ ws }: { ws: Workspace }) {
  const editor = storageGet("reviewr:editor") || "vscode";
  const [note, setNote] = useState<string>();
  const w = ws.work.data;
  const name = w?.branch ?? w?.expected_branch ?? "";

  const open = async () => {
    try {
      await api.open(ws.prRef, { editor });
      setNote(undefined);
    } catch (e) {
      setNote((e as Error).message);
    }
  };

  const reveal = async () => {
    try {
      await api.reveal(ws.prRef);
      setNote(undefined);
    } catch (e) {
      setNote((e as Error).message);
    }
  };

  return (
    <section className="ws-section" aria-labelledby="ws-branch">
      <div className="ws-label" id="ws-branch">Branch</div>
      <div className="ws-branch-row">
        <GitBranchIcon className="ws-branch-icon" />
        <span className="mono ws-branch-name truncate" title={branchTitle(w)}>{name}</span>
        <span className="grow" />
        <OpenInEditorIcon editor={editor} onClick={open}
          disabledTitle={ws.checkedOut ? undefined : "Check out the branch to open it in your editor"} />
      </div>
      {ws.unset ? (
        <CloneButton ws={ws} />
      ) : ws.setupRunning && !ws.checkedOut ? (
        <button className="btn primary" disabled>Cloning and checking out…</button>
      ) : !ws.checkedOut ? (
        w && (
          <button className="btn primary" onClick={() => ws.checkout.mutate()} disabled={ws.checkout.isPending}
            title="Creates a checkout of the branch for reviewr's commits (or uses yours) and installs its dependencies">
            {ws.checkout.isPending ? "Checking out…" : "Check out branch"}
          </button>
        )
      ) : (
        <>
          <PathField path={w!.path!} onReveal={reveal} />
          <GitChips w={w!} />
        </>
      )}
      {ws.work.error && <p className="error tiny">{(ws.work.error as Error).message}</p>}
      {ws.checkout.error && <p className="error tiny">{(ws.checkout.error as Error).message}</p>}
      {ws.startSetup.error && <p className="error tiny">{(ws.startSetup.error as Error).message}</p>}
      {note && <p className="error tiny">{note}</p>}
    </section>
  );
}

/** No clone of the repo yet: one button clones it (or finds a clone under the workspace
 *  folder), checks out the branch and installs its dependencies. A clone you already
 *  have elsewhere is added under Settings → Workspace. */
function CloneButton({ ws }: { ws: Workspace }) {
  const sv = ws.setup.data;
  const { owner, repo } = ws.prRef;
  const target = sv ? `${sv.workspace_dir.replace(/\/+$/, "")}/${owner}/${repo}` : "";
  // The configured clone was moved or deleted: say so instead of where it would go.
  const gone = sv?.needed && sv.needed.includes("isn't there anymore") ? sv.needed : null;
  return (
    <>
      <button className="btn primary" onClick={() => ws.startSetup.mutate()} disabled={ws.startSetup.isPending}
        title={`Clones ${owner}/${repo} (or uses a clone already in the workspace folder), checks out the branch and installs its dependencies`}>
        {ws.startSetup.isPending ? "Starting…" : "Clone and check out"}
      </button>
      <p className="muted tiny ws-note">
        {gone ?? (target && <>Clones into <span className="mono" title={target}>{shortPath(target)}</span></>)}
        {(gone || target) && " · "}
        <a href="#/settings">Use an existing clone</a>
      </p>
    </>
  );
}

/** "/Users/ed/x/y/worktrees/repo-branch" -> "~/…/worktrees/repo-branch": the home folder
 *  as ~, and when long, only the last two folders. The full path is in the tooltip. */
export function shortPath(path: string): string {
  const p = path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
  if (p.length <= 34) return p;
  const parts = p.split("/").filter(Boolean);
  const head = p.startsWith("~") ? "~" : "";
  const tail2 = parts.slice(-2).join("/");
  return tail2.length <= 34 ? `${head}/…/${tail2}`.replace(/^\//, "") : `…/${parts[parts.length - 1]}`;
}

/** The checkout's folder: the folder button shows it in Finder, the copy button copies
 *  the full path. */
function PathField({ path, onReveal }: { path: string; onReveal: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the full path is in the tooltip */
    }
  };
  return (
    <div className="ws-path">
      <button type="button" className="icon-btn ws-path-btn" onClick={onReveal} aria-label="Show checkout in Finder" title="Show in Finder">
        <FolderIcon />
      </button>
      <span className="mono ws-path-text truncate" title={path}>{shortPath(path)}</span>
      <button type="button" className="icon-btn ws-path-btn" onClick={copy}
        aria-label={copied ? "Copied" : "Copy checkout path"} title={copied ? "Copied" : "Copy path"}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </div>
  );
}

function branchTitle(w: WorkStatus | undefined): string | undefined {
  if (!w?.path) return undefined;
  const where = w.created_by_reviewr ? "reviewr's checkout (you had none of this branch)" : "Your checkout";
  if (!w.branch) return `${where}, detached at the PR head. Commits made there are pushed to ${w.expected_branch}.`;
  return where;
}

/** How the checkout compares with GitHub, as icon + count chips; one green chip when
 *  there is nothing to report. */
function GitChips({ w }: { w: WorkStatus }) {
  const chips: { kind: string; label: string; icon: ReactNode; count?: number }[] = [];
  if (w.behind) chips.push({ kind: "bad", label: `${plural(w.behind, "commit", "commits")} behind GitHub. Pull before submitting.`, icon: <ArrowDownIcon />, count: w.behind });
  if (wrongBranch(w)) chips.push({ kind: "bad", label: `Checked out on ${w.branch}, expected ${w.expected_branch}`, icon: <GitBranchIcon size={14} /> });
  if (w.ahead) chips.push({ kind: "info", label: `${plural(w.ahead, "commit", "commits")} not pushed`, icon: <ArrowUpIcon />, count: w.ahead });
  const changed = w.uncommitted?.length ?? 0;
  if (changed) chips.push({ kind: "warn", label: `${plural(changed, "file", "files")} with uncommitted changes`, icon: <PencilIcon />, count: changed });
  if (!chips.length) chips.push({ kind: "ok", label: "Clean, in sync with GitHub", icon: <CheckIcon /> });
  return (
    <div className="ws-chips" role="list" aria-label="Git status">
      {chips.map((c) => (
        <span key={c.label} role="listitem" className={`ws-chip ${c.kind}`} title={c.label} aria-label={c.label}>
          {c.icon}
          {c.count !== undefined && <span aria-hidden="true">{c.count}</span>}
        </span>
      ))}
    </div>
  );
}
