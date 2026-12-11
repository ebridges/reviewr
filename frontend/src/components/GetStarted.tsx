import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { api, type PrereqCheck, type Prereqs } from "../api";
import { BrandIcon } from "./Brand";
import { CopyField } from "./CopyField";
import { ArrowRightIcon, GitBranchIcon, SparkleIcon } from "./Icons";
import { StatusDot } from "./Visual";

/** What's left before a first pull request can be opened: git, GitHub and an AI
 *  provider, each with one dot and its fix. Checks again every few seconds and when the
 *  window gets focus, so running a command in Terminal turns its dot green. Shown on the
 *  PR list until everything passes. */
export function useSetupChecks() {
  return useQuery({
    queryKey: ["prereqs"],
    queryFn: api.prereqs,
    refetchInterval: (q) => (q.state.data?.ready ? false : 4000),
    refetchOnWindowFocus: true,
  });
}

export function GetStarted({ data, checking, onCheck }: { data: Prereqs; checking: boolean; onCheck: () => void }) {
  const done = data.checks.filter((c) => c.ok).length;
  return (
    <section className="card get-started" aria-labelledby="get-started-h">
      <div className="row-between">
        <div>
          <h2 id="get-started-h">Get started</h2>
          <span className="muted small">{done} of {data.checks.length} ready · checked every few seconds</span>
        </div>
        <button className="btn sm" onClick={onCheck} disabled={checking}>{checking ? "Checking…" : "Check again"}</button>
      </div>
      <div className="get-started-rows">
        {data.checks.map((c) => <CheckRow key={c.id} check={c} />)}
      </div>
    </section>
  );
}

// Sparkle stands for Claude or the agent; there's no git logo in the app's brand set.
const ICONS: Record<PrereqCheck["id"], ReactNode> = {
  git: <GitBranchIcon size={18} />,
  github: <BrandIcon name="github" size={18} />,
  ai: <SparkleIcon size={18} />,
};

function CheckRow({ check }: { check: PrereqCheck }) {
  const qc = useQueryClient();
  // `ant auth login` opens the browser; there's no key to copy. Settings shows the rest.
  const signIn = useMutation({ mutationFn: api.claudeLogin, onSettled: () => qc.invalidateQueries({ queryKey: ["prereqs"] }) });
  const antSignIn = check.id === "ai" && check.fix === "ant auth login";
  return (
    <div className={`get-started-row ${check.ok ? "ok" : ""}`}>
      <span className="get-started-icon" aria-hidden="true">{ICONS[check.id]}</span>
      <span className="get-started-label strong">{check.label}</span>
      <span className="get-started-status">
        <StatusDot health={{ tone: check.ok ? "ok" : "bad", label: check.detail }} />
      </span>
      {!check.ok && (
        <span className="get-started-fix">
          {antSignIn ? (
            <button className="btn sm" onClick={() => signIn.mutate()} disabled={signIn.isPending}
              title="Opens your browser to sign in with the ant CLI">
              {signIn.isPending ? "Waiting for the browser…" : "Sign in to Claude"}
            </button>
          ) : check.fix ? (
            <CopyField value={check.fix} label="Command" />
          ) : null}
          {check.settings && (
            <a className="btn sm" href={`#/settings/${check.settings}`}>
              {check.id === "ai" ? "Choose in Settings" : "Open Settings"}<ArrowRightIcon size={14} />
            </a>
          )}
          {signIn.error && <span className="error small">{(signIn.error as Error).message}</span>}
        </span>
      )}
    </div>
  );
}
