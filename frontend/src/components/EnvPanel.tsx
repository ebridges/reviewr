import { useState } from "react";
import type { EnvStatus, SetupStep } from "../api";
import {
  AlertCircleIcon, CheckCircleIcon, DashedCircleIcon, LinkIcon, LogIcon, MinusIcon, PackageIcon, RetryIcon, XCircleIcon,
} from "./Icons";
import { failureShownAsDependency, isInstallStep, type Workspace } from "./useWorkspace";

/** "node (desktop)" -> ["node", "desktop"]; "python" -> ["python", ""]. */
function splitName(name: string): [string, string] {
  const m = /^(\S+)\s*\((.+)\)$/.exec(name);
  return m ? [m[1], m[2]] : [name, ""];
}

/** The drawer's Dependencies section: the branch's dependency installs that drafts,
 *  checks and commit hooks use. They are installed from the PR's lockfiles (not your
 *  clone's) when reviewr checks the branch out, or when you ask for a checkout you
 *  already had, and reused by any PR with the same lockfiles. Checks also install them
 *  if needed. */
export function DependenciesSection({ ws }: { ws: Workspace }) {
  const list = ws.envs;
  if (!list.length) return null;
  const ready = list.filter((e) => e.status === "ready").length;
  return (
    <section className="ws-section ws-deps" aria-labelledby="ws-deps">
      <div className="ws-label-row">
        <span className="ws-label" id="ws-deps">Dependencies</span>
        <span className="grow" />
        {ws.checkedOut && <span className="mono muted ws-count" title={`${ready} of ${list.length} installed`}>{ready}/{list.length}</span>}
      </div>
      {ws.needsInstall && (
        <div className="ws-ask">
          <span>Not installed for this checkout yet.</span>
          <button type="button" className="btn primary sm" onClick={() => ws.install.mutate(undefined)}>Install dependencies</button>
        </div>
      )}
      {list.map((e) => <EnvRow key={e.name} env={e} ws={ws} />)}
      {ws.install.error && <p className="error tiny">{(ws.install.error as Error).message}</p>}
    </section>
  );
}

function EnvRow({ env, ws }: { env: EnvStatus; ws: Workspace }) {
  const [eco, name] = splitName(env.name);
  const failed = env.status === "failed" && ws.checkedOut;
  const [showLog, setShowLog] = useState(true); // open by default while the install has failed
  const retrying = ws.install.isPending && (ws.install.variables === env.name || ws.install.variables === undefined);
  return (
    <div className="ws-env">
      <div className="ws-env-row" title={env.path}>
        <PackageIcon className="muted" />
        <span className="mono ws-env-name truncate"><span className="muted">{eco}</span>{name && ` ${name}`}</span>
        <span className="grow" />
        <EnvState env={env} checkedOut={ws.checkedOut} />
        {failed && (
          <>
            <button type="button" className="icon-btn bordered" onClick={() => setShowLog(!showLog)} aria-expanded={showLog}
              aria-label={`${showLog ? "Hide" : "Show"} ${env.name} install log`} title="Install log">
              <LogIcon />
            </button>
            <button type="button" className="icon-btn bordered" onClick={() => ws.install.mutate(env.name)} disabled={retrying}
              aria-label={`Retry installing ${env.name}`} title="Retry install">
              <RetryIcon />
            </button>
            <span className="ws-state bad" title="Install failed" role="img" aria-label="Install failed"><XCircleIcon /></span>
          </>
        )}
      </div>
      {failed && showLog && env.log_tail && <pre className="ws-log">{env.log_tail}</pre>}
    </div>
  );
}

/** Ready, installing or waiting; a failed install is shown by its row's buttons. */
function EnvState({ env, checkedOut }: { env: EnvStatus; checkedOut: boolean }) {
  if (env.status === "ready") {
    return (
      <>
        {env.shared && (
          <span className="ws-state muted" title="Shared with other PRs that have the same lockfile" role="img" aria-label="Shared install">
            <LinkIcon />
          </span>
        )}
        <span className="ws-state ok" title="Installed" role="img" aria-label="Installed"><CheckCircleIcon /></span>
      </>
    );
  }
  if (checkedOut && env.status === "installing") {
    return <span className="ws-progress" role="progressbar" aria-label={`Installing ${env.name}`} title="Installing…"><span /></span>;
  }
  if (checkedOut && env.status === "failed") return null;
  const title = checkedOut ? "Not installed yet" : "Waits for checkout";
  return <span className="ws-state idle" title={title} role="img" aria-label={title}><DashedCircleIcon /></span>;
}

/** The drawer's Setup section, between Branch and Dependencies: the steps of a setup
 *  run (clone, fetch, checkout, toolchains, finding installs) while it runs or after it
 *  failed. Its installs show as Dependencies rows. Hidden once a run is done. */
export function SetupSection({ ws }: { ws: Workspace }) {
  const s = ws.setupSession;
  if (!s) return null;
  // Installs are listed under Dependencies, except a failed one that isn't shown there.
  const steps = s.steps.filter((st) =>
    !isInstallStep(st) || (st.status === "failed" && !failureShownAsDependency(st, ws.envs, ws.checkedOut)));
  const failed = s.status === "failed" && !ws.setupRunning;
  return (
    <section className="ws-section ws-setup" aria-labelledby="ws-setup">
      <div className="ws-label-row">
        <span className="ws-label" id="ws-setup">Setup</span>
      </div>
      {steps.map((st) => <SetupRow key={st.id} step={st} />)}
      {failed && s.error && !steps.some((st) => st.status === "failed") && <p className="error tiny">{s.error}</p>}
      {failed && !ws.unset && (
        <button type="button" className="btn sm ws-rerun" onClick={() => ws.startSetup.mutate()} disabled={ws.startSetup.isPending}>
          Run setup again
        </button>
      )}
    </section>
  );
}

function SetupRow({ step }: { step: SetupStep }) {
  const failed = step.status === "failed";
  const [showLog, setShowLog] = useState(true); // open by default while the step has failed
  const log = step.log || (failed ? step.detail : "");
  return (
    <div className="ws-env">
      <div className="ws-env-row" title={step.detail || undefined}>
        <span className="ws-step-title truncate">{step.title}</span>
        <span className="grow" />
        {failed && log && (
          <button type="button" className="icon-btn bordered" onClick={() => setShowLog(!showLog)} aria-expanded={showLog}
            aria-label={`${showLog ? "Hide" : "Show"} the output of ${step.title}`} title="Output">
            <LogIcon />
          </button>
        )}
        <StepState step={step} />
      </div>
      {failed && showLog && log && <pre className="ws-log">{log}</pre>}
    </div>
  );
}

function StepState({ step }: { step: SetupStep }) {
  switch (step.status) {
    case "running":
      return <span className="ws-progress" role="progressbar" aria-label={step.title} title="Running…"><span /></span>;
    case "done":
      return <span className="ws-state ok" title="Done" role="img" aria-label="Done"><CheckCircleIcon /></span>;
    case "skipped":
      return <span className="ws-state muted" title="Skipped" role="img" aria-label="Skipped"><MinusIcon /></span>;
    case "warning":
      return <span className="ws-state warn" title={step.detail || "Done, with a warning"} role="img" aria-label="Warning"><AlertCircleIcon /></span>;
    case "failed":
      return <span className="ws-state bad" title="Failed" role="img" aria-label="Failed"><XCircleIcon /></span>;
    default:
      return <span className="ws-state idle" title="Waiting" role="img" aria-label="Waiting"><DashedCircleIcon /></span>;
  }
}
