import { useQuery } from "@tanstack/react-query";
import { api, type CISession, type MergeSession, type PRView } from "../api";
import { currentPlan, prHref, useAIName } from "../lib";
import { ciKey } from "../pages/CI";
import { mergeKey } from "../pages/Merge";
import { Spinner } from "./Spinner";

const mergeBusy = (s?: MergeSession | null) => !!s && (s.status === "analyzing" || s.checks_running || s.fix?.status === "running");
const ciBusy = (s?: CISession | null) => !!s && (s.status === "analyzing" || Object.values(s.failures).some((f) => f.fix?.status === "running"));

/** What's running in the background for this PR, in any of the three workflows, with a
 *  link to each. Shown at the bottom of the header on every page of the PR. */
export function WorkingBar({ view }: { view: PRView }) {
  const ref = view.pr.ref;
  const ai = useAIName();
  // Same query keys as the workflow pages; these poll only while something is running.
  const merge = useQuery({
    queryKey: mergeKey(ref), queryFn: () => api.merge(ref), retry: false,
    refetchInterval: (q) => (mergeBusy(q.state.data?.session) ? 3000 : false),
  });
  const ci = useQuery({
    queryKey: ciKey(ref), queryFn: () => api.ci(ref), retry: false,
    refetchInterval: (q) => (ciBusy(q.state.data?.session) ? 3000 : false),
  });

  // One group per kind of work, so twenty drafts read as one line with a count, not
  // twenty links. Each group links to its first item; "Details" lists every item.
  type Group = { key: string; label: (n: number) => string; items: { label: string; href: string }[]; progress?: [number, number] };
  const groups: Group[] = [];
  const add = (key: string, label: Group["label"], item: { label: string; href: string }) => {
    const g = groups.find((x) => x.key === key) ?? (groups.push({ key, label, items: [] }), groups[groups.length - 1]);
    g.items.push(item);
  };
  const items = (n: number) => `${n} work ${n === 1 ? "item" : "items"}`;
  for (const w of view.state.plan) {
    const href = prHref(ref, "fix", String(w.id));
    if (w.status === "drafting" && !w.checks_running) add("draft", (n) => `${ai} is drafting ${items(n)}`, { label: w.title, href });
    if (w.checks_running) add("checks", (n) => `Running checks on ${items(n)}`, { label: w.title, href });
    if (w.proposed_fix?.status === "running") add("fixing", (n) => `${w.proposed_fix!.ai_name} is fixing checks on ${items(n)}`, { label: w.title, href });
  }
  const drafting = groups.find((g) => g.key === "draft");
  if (drafting) {
    // How far the batch is: agent items no longer drafting, of all agent items.
    const agent = currentPlan(view.state).filter((w) => w.mode === "agent");
    drafting.progress = [agent.filter((w) => w.status !== "drafting" && w.status !== "pending").length, agent.length];
  }
  const m = merge.data?.session;
  if (m?.status === "analyzing") add("merge-triage", () => `${ai} is triaging merge conflicts`, { label: "Merge conflicts", href: prHref(ref, "merge", "triage") });
  if (m?.checks_running) add("merge-checks", () => "Running checks on the merge", { label: "The merge", href: prHref(ref, "merge", "finish") });
  if (m?.fix?.status === "running") add("merge-fix", () => `${m.fix!.ai_name} is fixing ${m.fix!.label || "the merge"}`, { label: m.fix.label || "The merge", href: prHref(ref, "merge", "finish") });
  const c = ci.data?.session;
  if (c?.status === "analyzing") add("ci-triage", () => `${ai} is analyzing CI failures`, { label: "CI failures", href: prHref(ref, "ci", "triage") });
  for (const f of Object.values(c?.failures ?? {})) {
    if (f.fix?.status === "running") {
      add("ci-fix", (n) => `${f.fix!.ai_name} is fixing ${n} CI ${n === 1 ? "failure" : "failures"}`,
        { label: f.title || f.name, href: prHref(ref, "ci", `fix/${encodeURIComponent(f.id)}`) });
    }
  }
  if (!groups.length) return null;
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="working-bar" role="status" aria-live="polite">
      <Spinner size={13} />
      <span className="working-groups">
        {groups.map((g, i) => (
          <span key={g.key} className="working-group">
            {i > 0 && <span className="muted" aria-hidden="true">·</span>}
            <a href={g.items[0].href}>{g.label(g.items.length)}</a>
            {g.progress && g.progress[1] > 0 && (
              <span className="working-progress" title={`${g.progress[0]} of ${g.progress[1]} agent items drafted`}>
                <span className="progress" role="img" aria-label={`${g.progress[0]} of ${g.progress[1]} drafted`}>
                  <span style={{ width: `${(100 * g.progress[0]) / g.progress[1]}%` }} />
                </span>
                <span className="muted tabular">{g.progress[0]}/{g.progress[1]}</span>
              </span>
            )}
          </span>
        ))}
      </span>
      {total > 1 && (
        <details className="working-details">
          <summary className="link small">Details</summary>
          <div className="working-pop" role="list">
            {groups.map((g) => (
              <div key={g.key} role="listitem">
                <div className="working-pop-head">{g.label(g.items.length)}</div>
                {g.items.map((t) => <a key={t.href + t.label} href={t.href} className="working-pop-item truncate">{t.label}</a>)}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
