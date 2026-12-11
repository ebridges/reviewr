import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type EnvStatus, type PRRef, type SetupSession, type SetupStep, type WorkStatus } from "../api";

/** The workspace's state at a glance, worst first: a checkout and installs that need
 *  you (attention), ones still being set up (busy), all set (ready), no checkout yet
 *  (none), or no clone of the repo yet (unset). */
export type WorkspaceState = "loading" | "unset" | "none" | "install" | "busy" | "attention" | "ready";

/** Setup steps that install dependencies ("install:<name>"); the Dependencies rows show them. */
export const isInstallStep = (st: SetupStep) => st.id.startsWith("install:");

/** Whether a failed install step is already shown as a failed Dependencies row. The rows
 *  are for the branch's current lockfiles, so after the branch changes a row can be
 *  ready while the setup run's install failed: then the step itself has to be shown. */
export const failureShownAsDependency = (st: SetupStep, envs: EnvStatus[], checkedOut: boolean) =>
  isInstallStep(st) && checkedOut && envs.some((e) => `install:${e.name}` === st.id && e.status === "failed");

/** Things in the workspace that need you: setup failed, the checkout is behind GitHub
 *  or on another branch, or an install failed. Each counts once toward the badge.
 *  Before there is a checkout, only a failed setup does: the drawer shows there's none. */
export function workspaceIssues(work: WorkStatus | undefined, envs: EnvStatus[], failedSetup?: SetupSession | null): string[] {
  const out: string[] = [];
  if (failedSetup) {
    const failed = failedSetup.steps.filter((st) => st.status === "failed");
    // A failed install with a failed Dependencies row is counted below, by that row.
    const first = failed.find((st) => !failureShownAsDependency(st, envs, !!work?.path));
    if (first) out.push(`Setup failed: ${first.title}`);
    else if (!failed.length) out.push(`Setup failed${failedSetup.error ? `: ${failedSetup.error}` : ""}`);
  }
  if (work?.path) {
    if (work.behind) out.push(`${work.behind} commit${work.behind === 1 ? "" : "s"} behind GitHub`);
    if (wrongBranch(work)) out.push(`Checked out on ${work.branch}, expected ${work.expected_branch}`);
    for (const e of envs) if (e.status === "failed") out.push(`Installing ${e.name} failed`);
  }
  return out;
}

/** Checked out on a branch other than the PR's. A detached checkout at the PR head is
 *  not wrong: its commits are pushed to the PR branch. */
export const wrongBranch = (w: WorkStatus) => !!(w.branch && w.expected_branch && w.branch !== w.expected_branch);

const STEP_ENV: Record<SetupStep["status"], EnvStatus["status"]> = {
  pending: "missing", running: "installing", done: "ready", skipped: "ready", warning: "ready", failed: "failed",
};

/** Dependency rows from a setup run's install steps, for while the envs endpoint
 *  doesn't list them yet. */
function envsFromSetup(session: SetupSession | null | undefined): EnvStatus[] {
  if (!session) return [];
  return session.steps.filter(isInstallStep).map((st) => ({
    name: st.id.slice("install:".length), key: "", status: STEP_ENV[st.status], path: st.detail, log_tail: st.log,
  }));
}

/** The PR's clone, checkout and dependency installs, shared by the drawer and its toggle. */
export function useWorkspace(prRef: PRRef) {
  const qc = useQueryClient();
  // Same keys as CheckoutPath and the pages, so these share their requests.
  const workKey = ["work", prRef.number];
  const envsKey = ["envs", prRef.owner, prRef.repo, prRef.number];
  const setupKey = ["setup", prRef.owner, prRef.repo, prRef.number];

  // Whether the repo has a clone yet, and the latest setup run (clone, fetch, checkout,
  // toolchains, installs), polled while it runs.
  const setup = useQuery({
    queryKey: setupKey,
    queryFn: () => api.setup(prRef),
    refetchInterval: (q) => (q.state.data?.running ? 1500 : false),
  });
  const startSetup = useMutation({
    mutationFn: () => api.startSetup(prRef),
    onSuccess: (v) => qc.setQueryData(setupKey, v),
  });
  const sv = setup.data;
  const setupRunning = !!sv?.running || startSetup.isPending;

  const work = useQuery({ queryKey: workKey, queryFn: () => api.work(prRef), refetchInterval: setupRunning ? 2000 : 5000 });
  const envs = useQuery({
    queryKey: envsKey,
    queryFn: () => api.envs(prRef),
    refetchInterval: (q) => (setupRunning ? 2000 : q.state.data?.some((e) => e.status === "installing") ? 3000 : false),
  });
  const checkout = useMutation({
    mutationFn: () => api.checkout(prRef),
    onSuccess: (w) => {
      qc.setQueryData(workKey, w);
      qc.invalidateQueries({ queryKey: envsKey }); // installs started with the checkout
    },
  });
  const install = useMutation({
    mutationFn: (name?: string) => api.installEnvs(prRef, name),
    onSuccess: (d) => qc.setQueryData(envsKey, d),
  });

  // When a setup run finishes, everything that needed the clone can load now: the
  // checkout, installs and the PR's pages refresh without another click.
  const wasRunning = useRef(false);
  useEffect(() => {
    const running = !!sv?.running;
    if (wasRunning.current && !running) qc.invalidateQueries();
    wasRunning.current = running;
  }, [sv?.running, qc]);

  const session = sv?.session ?? null;
  const setupFailed = !setupRunning && session?.status === "failed";
  // The setup run's steps are shown while it runs or after it failed; once it's done, not.
  const setupSession = setupRunning || setupFailed ? session : null;
  const unset = !!sv?.needed && !setupRunning;

  const listed = envs.data ?? [];
  const list = listed.length ? listed : envsFromSetup(setupSession);
  const checkedOut = !!work.data?.path;
  // A checkout reviewr made starts its installs. One you already had (your own clone of
  // the branch) doesn't: the drawer asks before installing for it.
  const needsInstall = checkedOut && !setupRunning && !install.isPending && list.some((e) => e.status === "missing")
    && !list.some((e) => e.status === "installing");
  const issues = workspaceIssues(work.data, list, setupFailed ? session : null);
  const known = (work.isSuccess || work.isError) && (envs.isSuccess || envs.isError) && (setup.isSuccess || setup.isError);
  const state: WorkspaceState = checkout.isPending || setupRunning
    ? "busy"
    : !known
      ? "loading"
      : issues.length
        ? "attention"
        : unset
          ? "unset"
          : !checkedOut
            ? "none"
            : needsInstall
              ? "install"
              : list.some((e) => e.status === "installing" || e.status === "missing")
                ? "busy"
                : "ready";
  return {
    prRef, work, envs: list, checkout, install, issues, checkedOut, needsInstall, state,
    setup, startSetup, setupSession, setupRunning, unset,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
