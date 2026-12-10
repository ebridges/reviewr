import { Fragment, useEffect, useRef, type ReactNode } from "react";
import type { PRRef, PRView } from "../api";
import { prHref, type Route, currentPlan, unplannedFixIds } from "../lib";
import { ciSteps, useCIStatus } from "../pages/CI";
import { mergeStatus, mergeSteps, useBranchStatus, type WorkflowStep } from "../pages/Merge";
import { BrandIcon } from "./Brand";
import { CheckCircleIcon } from "./Icons";
import { WorkingBar } from "./WorkingBar";

export const STEPS = [
  { page: "overview", label: "Overview" },
  { page: "triage", label: "Triage" },
  { page: "plan", label: "Plan" },
  { page: "fix", label: "Fix" },
  { page: "respond", label: "Respond" },
] as const;

export function Header({ route, view }: { route: Route; view?: PRView }) {
  const pr = view?.pr;
  // Its height, for what sticks below it (the workspace drawer, the Triage queue).
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--topbar-h", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header className="topbar" ref={ref}>
      <a className="logo" href="#/"><img src="/icon.svg" alt="" />reviewr</a>
      {route.page !== "prs" && <a href="#/" className="small">← All pull requests</a>}
      {pr && (
        <a className="pr-title small with-icon" href={pr.url} target="_blank" rel="noreferrer" title={`${pr.title} (on GitHub)`}>
          <BrandIcon name="github" />
          #{pr.ref.number} · {pr.title}
        </a>
      )}
      <span className="spacer" />
      {!route.ref && (
        <a href="#/settings" className="icon-link" aria-label="Settings" title={`Settings (${/Mac/.test(navigator.platform) ? "⌘," : "Ctrl+,"})`}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </a>
      )}
      {view && <WorkingBar view={view} />}
    </header>
  );
}

/** Where "Continue" goes from a review step, and whether this step's work is done.
 *  Skips steps with nothing to do: once every thread is decided and none is Fix, Plan
 *  and Fix are skipped; if nothing needs a reply either, the PR is done. Respond is
 *  last, so it has none. Level 2 of the action hierarchy: outlined in the step bar, and
 *  a filled button only in the page's "done" panel. */
export function nextStep(page: string, ref: PRRef, view: PRView): { href: string; label: string; ready: boolean } | null {
  const i = STEPS.findIndex((s) => s.page === page);
  if (i < 0 || page === "respond") return null;
  const { pr, state } = view;
  const open = pr.threads.filter((t) => !t.is_resolved);
  const decisions = open.map((t) => state.decisions[t.id]?.decision);
  const allDecided = open.length > 0 && decisions.every(Boolean);
  const plan = currentPlan(state);
  const unplanned = unplannedFixIds(pr, state);
  // Fix threads this round: in this round's items, or still needing one.
  const fixIds = [...plan.flatMap((w) => w.thread_ids), ...unplanned];
  const ready = {
    overview: !!state.suggested_at || allDecided,
    triage: allDecided,
    plan: allDecided && plan.length > 0 && unplanned.length === 0,
    fix: plan.length > 0 && plan.every((w) => w.status === "committed"),
  }[page as "overview" | "triage" | "plan" | "fix"] ?? false;

  if (allDecided && !fixIds.length && (page === "triage" || page === "plan")) {
    return decisions.some((d) => d && d !== "no_action")
      ? { href: prHref(ref, "respond"), label: "Continue to Respond", ready: true }
      : { href: "#/", label: "Back to all pull requests", ready: true };
  }
  return { href: prHref(ref, STEPS[i + 1].page), label: `Continue to ${STEPS[i + 1].label}`, ready };
}

/** The bar below the header on a PR's pages: the workflow tracker, "Continue to …" for
 *  the review steps, and `end` (the workspace drawer's toggles) at its right. */
export function StepBar({ route, view, end }: { route: Route; view?: PRView; end?: ReactNode }) {
  const pr = view?.pr;
  const st = view?.state;
  const open = pr?.threads.filter((t) => !t.is_resolved) ?? [];
  const decided = open.filter((t) => st?.decisions[t.id]).length;
  const plan = st ? currentPlan(st) : [];
  const committed = plan.filter((w) => w.status === "committed").length;
  const counts: Record<string, string> = {
    triage: pr ? ` · ${decided}/${open.length}` : "",
    fix: plan.length ? ` · ${committed}/${plan.length}` : "",
  };
  return (
    <div className="step-bar">
      {route.ref && <WorkflowTracker route={route} counts={counts} base={pr?.base_ref ?? "main"} />}
      <span className="spacer" />
      {route.ref && view && <ContinueLink step={nextStep(route.page, route.ref, view)} />}
      {end}
    </div>
  );
}

/** One tracker for whichever workflow you're in: the switch picks review comments or
 *  updating from main, and the steps are that workflow's. */
function WorkflowTracker({ route, counts, base }: { route: Route; counts: Record<string, string>; base: string }) {
  const ref = route.ref!;
  const inMerge = route.page === "merge";
  const inCI = route.page === "ci";
  const { session, preview } = useBranchStatus(ref);
  const status = mergeStatus(session, preview);
  const ci = useCIStatus(ref);
  const steps: WorkflowStep[] = inMerge
    ? mergeSteps(ref, session, route.arg)
    : inCI
      ? ciSteps(ref, ci.session, route.arg)
      : STEPS.map((s) => ({ key: s.page, label: s.label + (counts[s.page] ?? ""), href: prHref(ref, s.page), on: route.page === s.page }));
  return (
    <div className="workflow">
      <div className="seg workflow-switch" role="group" aria-label="Workflow">
        <a href={prHref(ref, "overview")} className={inMerge || inCI ? "" : "on"} aria-current={inMerge || inCI ? undefined : "true"}>Review comments</a>
        <a href={prHref(ref, "merge")} className={inMerge ? "on" : ""} aria-current={inMerge ? "true" : undefined}>
          Update from {base}
          {status && <span className={`wf-chip ${status.warn ? "warn" : ""}`} title={status.title}>{status.text}</span>}
        </a>
        {(ci.show || inCI) && (
          <a href={prHref(ref, "ci")} className={inCI ? "on" : ""} aria-current={inCI ? "true" : undefined}>
            Fix CI
            {ci.chip && <span className={`wf-chip ${ci.warn ? "warn" : ""}`}>{ci.chip}</span>}
          </a>
        )}
      </div>
      <nav aria-label="Workflow steps" className="steps">
        {steps.map((s, i) => (
          <Fragment key={s.key}>
            {i > 0 && <span className="step-sep" aria-hidden="true">→</span>}
            {s.href ? (
              <a href={s.href} className={`step ${s.on ? "on" : ""}`} aria-current={s.on ? "step" : undefined}>{s.label}</a>
            ) : (
              <span className="step off">{s.label}</span>
            )}
          </Fragment>
        ))}
      </nav>
    </div>
  );
}

/** "Continue to Plan" in the step bar: always outlined (it's never the view's main
 *  action), with a green dot once this step's work is done. */
function ContinueLink({ step }: { step: ReturnType<typeof nextStep> }) {
  if (!step) return null;
  return (
    <a className={`btn sm continue${step.ready ? " ready" : ""}`} href={step.href}
      title={step.ready ? "This step is done" : "You can move on before this step is done"}>
      {step.ready && <span className="status-dot st-ok" aria-hidden="true" />}
      {step.label} <span aria-hidden="true">→</span>
    </a>
  );
}

/** The panel a step shows when its work is done: what was done, and the one filled
 *  "Continue to …" button in the view. */
export function StepDone({ step, children }: { step: ReturnType<typeof nextStep>; children: ReactNode }) {
  if (!step) return null;
  return (
    <section className="step-done" aria-label="Step done">
      <CheckCircleIcon size={22} className="step-done-icon" />
      <div className="grow min0">{children}</div>
      <a className="btn primary" href={step.href}>{step.label} <span aria-hidden="true">→</span></a>
    </section>
  );
}
