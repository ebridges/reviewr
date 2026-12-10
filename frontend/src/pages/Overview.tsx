import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { PRContext } from "../App";
import { api, type Decision, type Thread } from "../api";
import { DECISION_ORDER, decisionLabel, plural, prHref, shortTime, useAIName, usePathPrefix } from "../lib";
import { BranchStatusCard } from "./Merge";
import {
  CategoryHeader, DecisionKey, Hint, SegmentBar, ThreadCardRow, decisionSegments, type CategoryKey,
} from "../components/Visual";

/** Categories with more threads than this start collapsed; open ones show this many. */
const SHOW = 5;
/** How long one suggest call usually takes, for the reading progress bar. */
const READ_SECONDS = 60;
/** Categories where Claude's rationale is worth reading on the card. */
const NOTE_CATEGORIES: CategoryKey[] = ["reply", "push_back", "defer", "already_done", "no_action"];

export function Overview({ ctx }: { ctx: PRContext }) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const open = pr.threads.filter((t) => !t.is_resolved);
  const prefix = usePathPrefix(open);
  const hasSuggestions = Object.keys(state.suggestions).length > 0;

  const suggest = useMutation({
    mutationFn: () => api.suggest(pr.ref, hasSuggestions),
    onSuccess: ctx.setState,
  });

  // Every open thread lands in exactly one category: stale, Claude's suggested decision,
  // or "not yet suggested" (before asking Claude, or threads added since). Empty ones
  // are hidden. Stale means "code changed, still undecided": once you've decided a
  // stale thread it goes back to its decision band.
  const isStale = (t: Thread) => t.is_outdated && !state.decisions[t.id];
  const all: { key: CategoryKey; threads: Thread[] }[] = [
    { key: "stale", threads: open.filter(isStale) },
    ...(["fix", "reply", "push_back", "defer", "already_done", "no_action"] as Decision[]).map((d) => ({
      key: d, threads: open.filter((t) => !isStale(t) && state.suggestions[t.id]?.decision === d),
    })),
    { key: "none" as const, threads: open.filter((t) => !isStale(t) && !state.suggestions[t.id]) },
  ];
  const cats = all.filter((c) => c.threads.length > 0);

  // Count the same threads the decision bands show: stale threads have their own band.
  const fresh = open.filter((t) => !isStale(t));
  const counts = new Map<Decision, number>();
  for (const t of fresh) {
    const d = state.suggestions[t.id]?.decision;
    if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const suggested = [...counts.values()].reduce((a, b) => a + b, 0);
  const segments = decisionSegments(counts, DECISION_ORDER);
  const barLabel = `Suggested decisions: ${segments.filter((s) => s.n).map((s) => `${s.n} ${s.label}`).join(", ")}`;

  const byReviewer = new Map<string, number>();
  for (const t of open) byReviewer.set(t.comments[0]?.author ?? "ghost", (byReviewer.get(t.comments[0]?.author ?? "ghost") ?? 0) + 1);
  const reviewerState = new Map(pr.reviewers.map((r) => [r.login, r.state]));
  const byFile = new Map<string, number>();
  for (const t of open) byFile.set(t.path, (byFile.get(t.path) ?? 0) + 1);
  const topFiles = [...byFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxFile = topFiles[0]?.[1] ?? 1;

  const reading = suggest.isPending;

  return (
    <main className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{open.length} open threads from {byReviewer.size} reviewer{byReviewer.size === 1 ? "" : "s"}</h1>
          <p className="muted">
            {pr.head_ref} → {pr.base_ref} · {pr.changed_files} files · fetched {new Date(pr.fetched_at).toLocaleTimeString()}{" "}
            <button className="link" onClick={() => ctx.refresh()}>Refresh</button>
          </p>
        </div>
      </div>

      <div className="cols">
        <section className="card grow-2 overview-card" aria-labelledby="suggest-h">
          <div className="overview-head">
            <div className="overview-title">
              <h2 id="suggest-h">{aiName}'s suggested decisions</h2>
              <p className="muted small">
                {reading
                  ? `Reading ${plural(open.length, "thread")} · about a minute left`
                  : hasSuggestions
                    ? `${plural(suggested, "thread")}${state.suggested_at ? ` · suggested at ${shortTime(state.suggested_at)}` : ""}`
                    : `${plural(open.length, "open thread")} · not suggested yet`}
              </p>
            </div>
            <button className={`btn ${hasSuggestions ? "" : "primary"}`} onClick={() => suggest.mutate()} disabled={reading}>
              {reading ? "Suggesting…" : hasSuggestions ? "Suggest again" : `Ask ${aiName} to suggest`}
            </button>
          </div>

          {reading && <ReadingProgress />}
          {!reading && hasSuggestions && <SegmentBar segments={segments} label={barLabel} rest={{ label: "Not suggested", n: fresh.length - suggested }} />}
          {!reading && !hasSuggestions && (
            <Hint>
              One {aiName} call reads every open thread and suggests a decision for each, comparing old and new code for
              stale ones. Nothing is decided until you confirm it in Triage.
            </Hint>
          )}
          {suggest.error && <p className="error small">{(suggest.error as Error).message}</p>}

          <div className="cat-list">
            {cats.map((c) => <Category key={c.key} ctx={ctx} cat={c.key} threads={c.threads} prefix={prefix} />)}
          </div>
        </section>

        <div className="stack grow-1">
          <BranchStatusCard prRef={pr.ref} />
          <section className="card">
            <h2>Reviewers</h2>
            {[...byReviewer.entries()].sort((a, b) => b[1] - a[1]).map(([login, n]) => (
              <div key={login} className="reviewer">
                <span className="avatar">{login[0]?.toUpperCase()}</span>
                <div className="grow">
                  <div className="strong">{login}</div>
                  <div className="muted small">{(reviewerState.get(login) ?? "COMMENTED").replace("_", " ").toLowerCase()}</div>
                </div>
                <span className="small"><strong>{n}</strong> open</span>
              </div>
            ))}
          </section>
          <section className="card">
            <h2>Files with the most threads</h2>
            {topFiles.map(([path, n]) => (
              <div key={path} className="file-bar">
                <span className="mono small truncate" title={path}>{path.split("/").slice(-2).join("/")}</span>
                <span className="bar"><span style={{ width: `${(n / maxFile) * 100}%` }} /></span>
                <span className="small">{n}</span>
              </div>
            ))}
          </section>
        </div>
      </div>
    </main>
  );
}

/** One suggest call has no progress to report, so the bar follows the usual duration
 *  and waits at 95% if it takes longer. */
function ReadingProgress() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const pct = Math.min(95, Math.round((seconds / READ_SECONDS) * 100));
  return (
    <div className="progress" role="progressbar" aria-label="Reading threads" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

function Category({ ctx, cat, threads, prefix }: { ctx: PRContext; cat: CategoryKey; threads: Thread[]; prefix: string }) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const [open, setOpen] = useState(threads.length <= SHOW);
  const [all, setAll] = useState(false);
  const shown = all ? threads : threads.slice(0, SHOW);
  const href = (t: Thread) => prHref(pr.ref, "triage", encodeURIComponent(t.id));
  const id = `cat-${cat}`;
  return (
    <div className="cat-box">
      <CategoryHeader
        cat={cat} count={threads.length} open={open} onToggle={() => setOpen(!open)} ai={aiName} controls={id}
        action={<a className="btn" href={href(threads[0])}>{cat === "stale" ? "Review" : "Triage"}</a>}
      />
      {open && (
        <div className="cat-body" id={id}>
          {shown.map((t) => {
            const s = state.suggestions[t.id];
            const d = state.decisions[t.id];
            return (
              <ThreadCardRow key={t.id} thread={t} prefix={prefix} href={href(t)}
                note={s && NOTE_CATEGORIES.includes(cat) ? { title: s.title, text: s.reason } : undefined}
                aside={d && (
                  <span className="decided-chip" title={`Your decision: ${decisionLabel(d.decision)}`}>
                    <DecisionKey decision={d.decision} look="chosen" />{decisionLabel(d.decision)}
                  </span>
                )}
              />
            );
          })}
          {threads.length > SHOW && (
            <button type="button" className="show-all" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? "Show fewer" : `Show all ${threads.length} threads`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
