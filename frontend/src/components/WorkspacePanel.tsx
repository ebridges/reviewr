import { useEffect, useState, type ReactNode } from "react";
import type { PRRef } from "../api";
import { storageGet, storageSet } from "../lib";
import { DependenciesSection, SetupSection } from "./EnvPanel";
import { PanelRightIcon } from "./Icons";
import { useWorkspace, type Workspace, type WorkspaceState } from "./useWorkspace";
import { BranchSection } from "./WorkPanel";

const STATE_TEXT: Record<WorkspaceState, string> = {
  loading: "loading",
  unset: "not set up",
  none: "not checked out",
  install: "dependencies not installed",
  busy: "setting up",
  attention: "needs attention",
  ready: "ready",
};

function stateText(ws: Workspace): string {
  const n = ws.issues.length;
  return ws.state === "attention" ? `${STATE_TEXT.attention}, ${n} issue${n === 1 ? "" : "s"}` : STATE_TEXT[ws.state];
}

const DRAWER_KEY = "reviewr:workspace-drawer";

/** Whether the drawer is open. Until you toggle it, it opens unless the workspace is
 *  ready when the page loads; it never opens by itself later (e.g. when an install
 *  fails). Your toggle is remembered. */
export function useDrawerOpen(state: WorkspaceState): [boolean, () => void] {
  const [open, setOpen] = useState<boolean | null>(() => {
    const saved = storageGet(DRAWER_KEY);
    return saved === "open" ? true : saved === "closed" ? false : null;
  });
  useEffect(() => {
    if (open === null && state !== "loading") setOpen(state !== "ready");
  }, [open, state]);
  const toggle = () => {
    const next = !open;
    storageSet(DRAWER_KEY, next ? "open" : "closed");
    setOpen(next);
  };
  return [!!open, toggle];
}

/** "Workspace", a status dot and, when something needs you, a count. Opens or closes
 *  the drawer. */
export function WorkspaceButton({ ws, open, onToggle }: { ws: Workspace; open: boolean; onToggle: () => void }) {
  const n = ws.issues.length;
  return (
    <button type="button" className={`ws-toggle ${open ? "on" : ""}`} onClick={onToggle} aria-expanded={open}
      aria-label={`Workspace, ${stateText(ws)}. ${open ? "Hide" : "Show"} details`}
      title={ws.state === "attention" ? ws.issues.join("\n") : undefined}>
      <span className="strong">Workspace</span>
      <span className={`ws-dot ${ws.state}`} aria-hidden="true" />
      {ws.state === "attention" && <span className="ws-badge" aria-hidden="true">{n}</span>}
    </button>
  );
}

function DrawerIconButton({ ws, open, onToggle }: { ws: Workspace; open: boolean; onToggle: () => void }) {
  const ask = ws.state === "install";
  const label = (open ? "Collapse workspace" : "Expand workspace") + (ask ? ": dependencies not installed" : "");
  return (
    <button type="button" className={`icon-btn ${ask ? "ask" : ""}`} onClick={onToggle} aria-label={label} title={label} aria-expanded={open}>
      <PanelRightIcon />
    </button>
  );
}

/** The PR's workspace (its checkout and dependency installs) in a drawer at the right.
 *  `stepBar` renders the workflow step bar with whatever goes at its right end: the
 *  drawer's toggles while it is closed. */
export function WorkspaceFrame({ prRef, stepBar, children }: {
  prRef?: PRRef; stepBar: (end?: ReactNode) => ReactNode; children: ReactNode;
}) {
  if (!prRef) {
    return (
      <div className="pr-body">
        <div className="pr-main">{stepBar()}{children}</div>
      </div>
    );
  }
  return <FrameWithDrawer prRef={prRef} stepBar={stepBar}>{children}</FrameWithDrawer>;
}

function FrameWithDrawer({ prRef, stepBar, children }: { prRef: PRRef; stepBar: (end?: ReactNode) => ReactNode; children: ReactNode }) {
  const ws = useWorkspace(prRef);
  const [open, toggle] = useDrawerOpen(ws.state);
  const toggles = !open && (
    <div className="ws-toggles">
      <WorkspaceButton ws={ws} open={false} onToggle={toggle} />
      <DrawerIconButton ws={ws} open={false} onToggle={toggle} />
    </div>
  );
  return (
    <div className={`pr-body ${open ? "ws-open" : ""}`}>
      <div className="pr-main">{stepBar(toggles || undefined)}{children}</div>
      {open && (
        <aside className="ws-drawer" aria-label="Workspace">
          <div className="ws-drawer-head">
            <WorkspaceButton ws={ws} open onToggle={toggle} />
            <span className="grow" />
            <DrawerIconButton ws={ws} open onToggle={toggle} />
          </div>
          <BranchSection ws={ws} />
          <SetupSection ws={ws} />
          <DependenciesSection ws={ws} />
        </aside>
      )}
    </div>
  );
}
