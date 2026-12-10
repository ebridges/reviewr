import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { PRContext } from "../App";
import { api, type PullRequest, type SubmittedReview, type Thread } from "../api";
import { CheckCircleIcon, ExternalIcon } from "../components/Icons";
import { DECISIONS, decisionLabel, excerpt, plural, threadTitle, where } from "../lib";

export function Respond({ ctx }: { ctx: PRContext }) {
  const { pr, state } = ctx.data!;
  const qc = useQueryClient();
  const sub = useQuery({ queryKey: ["submission", pr.ref.number, state], queryFn: () => api.submission(pr.ref) });
  const [summary, setSummary] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (sub.data && summary === undefined) setSummary(sub.data.summary); }, [sub.data, summary]);

  const s = sub.data;
  // Only replies still to post: "No action" threads get none, and a reply already on
  // GitHub isn't posted again unless you change it (the submission leaves those out).
  const pendingIds = s ? new Set([...s.replies.map((r) => r.thread_id), ...s.missing_replies]) : null;
  const decided = pr.threads.filter((t) => !t.is_resolved && state.decisions[t.id] && state.decisions[t.id].decision !== "no_action"
    && (!pendingIds || pendingIds.has(t.id)));
  const last: SubmittedReview | undefined = state.submissions?.at(-1)
    ?? (state.submitted_at ? { submitted_at: state.submitted_at, review_url: "", branch: pr.head_ref, pushed: 0, replies: 0,
      resolved: 0, by_decision: {}, rerequested: [], commits: [], summary: "" } : undefined);
  // Submitted, and nothing new since: the round is over.
  const done = !!last && !!s && !confirming && s.replies.length + s.missing_replies.length + s.commits_to_push === 0;
  const reviewers = [...new Set(decided.map((t) => t.comments[0]?.author ?? "ghost"))];
  const [tab, setTab] = useState<string>();
  const activeTab = tab ?? reviewers[0];
  const missing = decided.filter((t) => !state.decisions[t.id].reply.trim()).length;

  const draft = useMutation({ mutationFn: () => api.draftReplies(pr.ref), onSuccess: ctx.setState });

  const noActionOnly = decided.length === 0 && Object.values(state.decisions).some((d) => d.decision === "no_action");
  const submit = useMutation({
    mutationFn: () => api.submit(pr.ref),
    onSuccess: () => { setConfirming(false); qc.invalidateQueries({ queryKey: ["pr"] }); qc.invalidateQueries({ queryKey: ["submitted"] }); },
  });
  const saveSummary = () => { if (summary !== undefined && summary !== sub.data?.summary) api.setSummary(pr.ref, summary).then(ctx.setState); };

  const resolveCount = s?.replies.filter((r) => r.resolve).length ?? 0;

  if (done) return <main className="page narrow"><Submitted pr={pr} last={last} rounds={state.submissions?.length ?? 1} /></main>;

  return (
    <main className="page narrow">
      {last && (
        <p className="hint">
          You posted a review on {when(last.submitted_at)}. These are the replies since.
          {last.review_url && <> <a href={last.review_url} target="_blank" rel="noreferrer">See that review on GitHub</a></>}
        </p>
      )}
      <div className="page-head">
        <div className="grow">
          <h1>{plural(decided.length, last ? "new draft reply" : "draft reply", last ? "new draft replies" : "draft replies")}</h1>
          <p className="muted">Written from your decisions and commits: one or two sentences each, with the commit where there is one. Nothing is posted until you submit.</p>
        </div>
        {missing > 0 && (
          <button className="btn" onClick={() => draft.mutate()} disabled={draft.isPending}>
            {draft.isPending ? "Drafting…" : `Draft ${missing} missing repl${missing === 1 ? "y" : "ies"}`}
          </button>
        )}
      </div>
      {draft.error && <div className="banner error">{(draft.error as Error).message}</div>}

      <section className="card stack-gap">
        <div className="row-between">
          <h2>Summary comment</h2>
          <span className="muted small">Posted at the top of the review.</span>
        </div>
        <textarea className="input mono" rows={9} value={summary ?? ""} onChange={(e) => setSummary(e.target.value)} onBlur={saveSummary} />
      </section>

      <p className="muted small">Fixed and already-done threads are resolved when the reply posts. Answers and push-backs stay open for the reviewer to resolve.</p>

      <div role="tablist" className="tabs">
        {reviewers.map((r) => (
          <button key={r} role="tab" aria-selected={r === activeTab} className={r === activeTab ? "on" : ""} onClick={() => setTab(r)}>
            {r} · {decided.filter((t) => (t.comments[0]?.author ?? "ghost") === r).length}
          </button>
        ))}
      </div>

      {decided.filter((t) => (t.comments[0]?.author ?? "ghost") === activeTab).map((t) => <ReplyCard key={t.id} ctx={ctx} thread={t} />)}
      {decided.length === 0 && (
        <p className="muted">
          {noActionOnly
            ? "Nothing to post: every decided thread is No action, so there are no replies to write."
            : "No decisions yet. Decide threads in Triage first."}
        </p>
      )}

      <footer className="submit-bar">
        {s && (
          <span className="grow small">
            <strong>{s.replies.length} replies</strong>, <strong>{resolveCount} resolved</strong>, posted as one review.
            {s.commits_to_push > 0 && <> Pushes {s.commits_to_push} commit{s.commits_to_push === 1 ? "" : "s"} to <span className="mono">{s.branch}</span> first.</>}
            {s.rerequest.length > 0 && <> Re-requests review from {s.rerequest.join(", ")}.</>}
            {s.missing_replies.length > 0 && <span className="error"> {s.missing_replies.length} replies are still empty.</span>}
          </span>
        )}
        <button className="btn primary" disabled={!s || !s.replies.length || s.missing_replies.length > 0} onClick={() => setConfirming(true)}>
          Review and submit
        </button>
      </footer>

      {confirming && s && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div className="modal">
            <h2 id="confirm-title">Post to GitHub?</h2>
            <p className="small">This will, in order:</p>
            <ol className="small">
              {s.commits_to_push > 0 && <li>Push {s.commits_to_push} commits to <span className="mono">{s.branch}</span> (fast-forward only)</li>}
              <li>Post a review with the summary comment and {s.replies.length} replies</li>
              {resolveCount > 0 && <li>Resolve {resolveCount} threads</li>}
              {s.rerequest.length > 0 && <li>Re-request review from {s.rerequest.join(", ")}</li>}
            </ol>
            <p className="muted small">Reviewers can see all of this as soon as it's posted. Replies go out one per second.</p>
            {submit.error && <p className="error small">{(submit.error as Error).message}</p>}
            <div className="row-wrap end">
              <button className="btn" onClick={() => setConfirming(false)} disabled={submit.isPending}>Cancel</button>
              <button className="btn primary" onClick={() => submit.mutate()} disabled={submit.isPending}>
                {submit.isPending ? "Posting…" : "Push and submit review"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function ReplyCard({ ctx, thread }: { ctx: PRContext; thread: Thread }) {
  const { pr, state } = ctx.data!;
  const d = state.decisions[thread.id];
  const [text, setText] = useState(d.reply);
  useEffect(() => setText(d.reply), [d.reply]);
  const first = thread.comments[0];

  return (
    <section className="card stack-gap">
      <div className="row-wrap">
        <span className="chip">{decisionLabel(d.decision)}</span>
        <strong className="grow small">{threadTitle(thread, state)}</strong>
        <span className="mono muted tiny">{where(thread)}</span>
      </div>
      <p className="muted small clamp">{first?.author}: {excerpt(first?.body ?? "", 400)}</p>
      <textarea className="input" rows={2} aria-label="Reply" value={text} placeholder="No reply yet"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== d.reply && api.patchDecision(pr.ref, thread.id, { reply: text }).then(ctx.setState)} />
      <label className="check-row small">
        <input type="checkbox" checked={d.resolve} onChange={(e) => api.patchDecision(pr.ref, thread.id, { resolve: e.target.checked }).then(ctx.setState)} />
        Resolve thread after replying
      </label>
    </section>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const decisionKey = (label: string) => DECISIONS.find((d) => d.label === label)?.key ?? "no_action";

/** Respond once the review is posted and nothing new is waiting: what went out, and that you're done. */
function Submitted({ pr, last, rounds }: { pr: PullRequest; last: SubmittedReview; rounds: number }) {
  const detailed = !!last.review_url;
  const stats = [
    { n: last.pushed, label: last.pushed === 1 ? "commit pushed" : "commits pushed" },
    { n: last.replies, label: last.replies === 1 ? "reply posted" : "replies posted" },
    { n: last.resolved, label: last.resolved === 1 ? "thread resolved" : "threads resolved" },
    ...(last.rerequested.length ? [{ n: last.rerequested.length, label: last.rerequested.length === 1 ? "review re-requested" : "reviews re-requested" }] : []),
  ];
  const answered = Object.entries(last.by_decision).sort((a, b) => b[1] - a[1]);
  const who = last.rerequested.length ? last.rerequested.join(", ") : "the reviewers";

  return (
    <div className="stack-gap">
      <section className="done-hero" aria-labelledby="done-title">
        <div className="done-mark" aria-hidden="true">
          <span className="done-burst">{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ ["--i" as string]: i }} />)}</span>
          <CheckCircleIcon size={56} />
        </div>
        <h1 id="done-title">Review round done</h1>
        <p className="done-lede">Nice work. Everything is on GitHub, and it's {who}{who === "the reviewers" ? "'" : "'s"} move now.</p>
        <p className="muted small">
          Posted {when(last.submitted_at)}{last.branch && <> to <span className="mono">{last.branch}</span></>}
          {rounds > 1 && <> · review {rounds} on this pull request</>}
        </p>
      </section>

      {detailed && (
        <div className="done-stats">
          {stats.map((x) => <div key={x.label} className="done-stat"><strong>{x.n}</strong><span>{x.label}</span></div>)}
        </div>
      )}

      {last.commits.length > 0 && (
        <section className="card stack-gap">
          <h2>What changed</h2>
          <ul className="done-commits">
            {last.commits.map((c) => (
              <li key={c.sha}><span className="mono muted">{c.sha.slice(0, 7)}</span><span className="grow">{c.title}</span>
                <span className="muted small">{plural(c.threads, "thread")}</span></li>
            ))}
          </ul>
        </section>
      )}

      {answered.length > 0 && (
        <section className="card stack-gap">
          <h2>How you answered</h2>
          <div className="row-wrap">
            {answered.map(([label, n]) => (
              <span key={label} className={`done-answer dec-${decisionKey(label)}`}><i aria-hidden="true" />{label}<strong>{n}</strong></span>
            ))}
          </div>
        </section>
      )}

      {last.summary && (
        <details className="card">
          <summary className="strong">The summary comment you posted</summary>
          <p className="pre-wrap small done-summary">{last.summary}</p>
        </details>
      )}

      <div className="row-wrap">
        {last.review_url && <a className="btn" href={last.review_url} target="_blank" rel="noreferrer">See the review on GitHub <ExternalIcon /></a>}
        <a className="btn" href={pr.url} target="_blank" rel="noreferrer">Open the pull request <ExternalIcon /></a>
        <span className="spacer" />
        <a className="btn primary" href="#/">Back to all pull requests</a>
      </div>
    </div>
  );
}
