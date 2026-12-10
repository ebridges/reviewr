import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import type { PRContext } from "../App";
import { ApiError, api, editsConflict, type PullRequest, type ReviewState, type Thread, type WorkItem } from "../api";
import { ResultCard, useCheckoutDetails } from "../components/ResultCard";
import { StepDone, nextStep } from "../components/Header";
import { EditorIcon, editorLabel } from "../components/Brand";
import { CheckRow } from "../components/ChecksPanel";
import { ProposedFix, failedLabel } from "../components/ProposedFix";
import { Spinner } from "../components/Spinner";
import { DiffView } from "../components/Code";
import { Markdown } from "../components/Markdown";
import {
  AlertCircleIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, CheckIcon, CircleIcon, CodeIcon, CommentIcon, CommitIcon,
  CopyIcon, ExternalIcon, FileIcon, FlaskIcon, PaperclipIcon, PencilIcon, PersonIcon, SparkleIcon,
} from "../components/Icons";
import { Avatar, ClaudeNote, Hint, MiniStep, PathChip, StatusDots, itemProgress, threadLine } from "../components/Visual";
import { wrongBranch } from "../components/useWorkspace";
import { plainText, plural, prHref, storageGet, storageSet, threadTitle, useAIName, useEditor, usePathPrefix, currentPlan } from "../lib";
import { EditConflicts, EditsConflictPrompt } from "../components/EditConflicts";

type StepState = "done" | "now" | "todo";

export function Fix({ ctx, arg }: { ctx: PRContext; arg?: string }) {
  const { pr, state } = ctx.data!;
  const plan = currentPlan(state);
  // An earlier review's item still opens by its link; the list shows this round's.
  const linked = state.plan.find((w) => String(w.id) === arg);
  if (!plan.length && !linked) {
    return (
      <main className="page">
        <p className="muted">No work items {state.submissions?.length ? "since your last review" : "yet"}. <a href={prHref(pr.ref, "plan")}>Group the fixes in Plan</a> first.</p>
      </main>
    );
  }
  const item = linked ?? plan.find((w) => w.status !== "committed") ?? plan[0];
  const allCommitted = plan.length > 0 && plan.every((w) => w.status === "committed");
  return (
    <main className="page wide">
      {allCommitted && (
        <StepDone step={nextStep("fix", pr.ref, ctx.data!)}>
          <strong>All {plural(plan.length, "work item")} committed.</strong>{" "}
          <span className="muted">Respond pushes them with your replies.</span>
        </StepDone>
      )}
      <div className="fix-page">
        <FixTree ctx={ctx} current={item} />
        <ItemView key={`${item.id}-${item.mode}`} ctx={ctx} item={item} />
      </div>
    </main>
  );
}

/** The work items, yours first then the agent's, with the current one's threads. */
function FixTree({ ctx, current }: { ctx: PRContext; current: WorkItem }) {
  const { pr, state } = ctx.data!;
  const groups = [
    { key: "me", label: "Yours", icon: <PersonIcon size={14} />, items: currentPlan(state).filter((w) => w.mode === "me") },
    { key: "agent", label: "Agent", icon: <SparkleIcon className="accent-icon" />, items: currentPlan(state).filter((w) => w.mode === "agent") },
  ].filter((g) => g.items.length);
  return (
    <aside className="fix-tree" aria-label="Work items">
      {groups.map((g) => (
        <div key={g.key} className="tree-group">
          <div className="tree-head">
            {g.icon}{g.label}
            <span className="tree-count">{g.items.filter((w) => w.status === "committed").length}/{g.items.length}</span>
          </div>
          {g.items.map((w) => {
            const on = w.id === current.id;
            return (
              <div key={w.id} className={`tree-item ${on ? "on" : ""}`}>
                <a href={prHref(pr.ref, "fix", String(w.id))} aria-current={on ? "page" : undefined} className="tree-link">
                  <StatusDots progress={itemProgress(w)} label={false} />
                  <span className="tree-title">{w.title}</span>
                  {(w.status === "drafting" || w.proposed_fix?.status === "running") && <Spinner label="Agent working" size={10} />}
                </a>
                {on && (
                  <ul className="tree-threads">
                    {w.thread_ids.map((id) => {
                      const t = pr.threads.find((x) => x.id === id);
                      if (!t) return null;
                      const c = w.checks[id];
                      return (
                        <li key={id}>
                          <a href={`#thread-${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`thread-${id}`)?.scrollIntoView({ behavior: "smooth" }); }}>
                            {c?.addressed ? <CheckIcon className="ok-icon" /> : c ? <AlertCircleIcon size={14} className="warn-icon" /> : <CircleIcon className="idle-icon" />}
                            <span>{t.comments[0]?.author}: {threadTitle(t, state)}</span>
                            <span className="sr-only">{c ? (c.addressed ? "Answered" : "Not answered yet") : "Not checked"}</span>
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <div className="tree-legend" aria-hidden="true">
        <StatusDots progress={{ label: "to do", fill: 0, tone: "idle" }} />
        <StatusDots progress={{ label: "in progress", fill: 1, tone: "busy" }} />
        <StatusDots progress={{ label: "ready", fill: 2, tone: "ok" }} />
        <StatusDots progress={{ label: "committed", fill: 3, tone: "ok" }} />
      </div>
    </aside>
  );
}


const threadsOf = (pr: PullRequest, item: WorkItem) =>
  item.thread_ids.map((id) => pr.threads.find((t) => t.id === id)).filter((t): t is Thread => !!t);

/** 🐛 title, 🔧 what changed, 💬 who asked for it with a link to each comment. No @
 *  before names: that would notify them from the commit. */
function commitMessage(pr: PullRequest, state: ReviewState, item: WorkItem): string {
  const threads = threadsOf(pr, item);
  // What changed: the agent's CHANGE line (one imperative sentence; its notes stay on the
  // Fix page), or for several threads their titles (one thread's title would only repeat
  // the item's). Drafts from before the CHANGE line: the first whole sentences of the log's
  // last paragraph, never cut mid-sentence.
  const final = item.agent_summary?.trim() || firstSentences(plainText(item.agent_log.trim().split(/\n\s*\n/).pop() ?? ""));
  const summary = final
    ? plainText(final).replace(/\s+/g, " ")
    : threads.length > 1 ? [...new Set(threads.map((t) => threadTitle(t, state)))].filter((x) => x !== item.title).join("; ") : "";
  const byReviewer = new Map<string, string[]>();
  for (const t of threads) {
    const who = t.comments[0]?.author ?? "ghost";
    byReviewer.set(who, [...(byReviewer.get(who) ?? []), t.comments[0]?.url ?? pr.url]);
  }
  const parts = [`🐛 ${item.title}`];
  if (summary) parts.push(`🔧 ${summary}`);
  for (const [who, urls] of byReviewer) parts.push(`💬 Addresses review by ${who}:\n${urls.join("\n")}`);
  return parts.join("\n\n");
}

/** Whole sentences from the start of `text`, up to about `limit` characters. */
function firstSentences(text: string, limit = 240): string {
  let out = "";
  for (const s of text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/)) {
    if (out && out.length + 1 + s.length > limit) break;
    out = out ? `${out} ${s}` : s;
  }
  return out;
}

/** "Use this patch", remembered per item and per patch: it survives a reload, and a
 *  redraft (a different patch) clears it. */
function useUsedPatch(pr: PullRequest, item: WorkItem): [boolean, (v: boolean) => void] {
  const key = `reviewr:used:${pr.ref.owner}/${pr.ref.repo}#${pr.ref.number}:${item.id}`;
  const sig = `${item.patch.length}:${item.patch.slice(0, 200)}:${item.patch.slice(-200)}`;
  const [used, setState] = useState(() => storageGet(key) === sig && !!item.patch.trim());
  useEffect(() => { setState(storageGet(key) === sig && !!item.patch.trim()); }, [key, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (v: boolean) => { setState(v); if (v) storageSet(key, sig); else storageSet(key, ""); };
  return [used, set];
}

/** Change your mind about doing an item yourself. After "Adjust in editor": back to the
 *  agent's patch, taking it out of your checkout (or keeping the files, if you've edited
 *  them since). Otherwise: hand the item to the agent; what you saved stays put. */
function BackToAgent({ ctx, item }: { ctx: PRContext; item: WorkItem }) {
  const { pr } = ctx.data!;
  const [blocked, setBlocked] = useState<string>();
  const back = useMutation({
    mutationFn: (discardEdits: boolean) =>
      item.adjusted_from ? api.unadjust(pr.ref, item.id, { discardEdits }) : api.patchItem(pr.ref, item.id, { mode: "agent" }),
    onSuccess: (st) => { setBlocked(undefined); ctx.setState(st); },
    onError: (e) => {
      const d = e instanceof ApiError ? (e.detail as { code?: string; message?: string } | null) : null;
      if (d?.code === "cant_unadjust") setBlocked(d.message);
    },
  });
  const label = item.adjusted_from ? "Back to the agent’s patch" : "Hand back to the agent";
  const files = [...new Set([...(item.adjusted_from?.patch ?? "").matchAll(/^diff --git a\/.+? b\/(.+)$/gm)].map((m) => m[1]))];
  const ask = item.adjusted_from
    ? "Take the agent’s patch back out of your checkout and return to it?"
    : "Let the agent draft this item? Anything you saved stays in your checkout.";
  return (
    <span className="row-wrap tight">
      <button type="button" className="link small with-icon" disabled={back.isPending}
        onClick={() => { if (confirm(ask)) back.mutate(false); }}>
        <ArrowLeftIcon size={13} />{back.isPending ? "Going back…" : label}
      </button>
      {/* You've edited the patch's lines since: your changes, or the agent's draft. */}
      {blocked && (
        <span className="stack-gap small" role="alert">
          <span className="warn-text">{blocked}</span>
          <span className="row-wrap tight">
            <button type="button" className="btn sm" onClick={() => setBlocked(undefined)}>Keep my changes</button>
            <button type="button" className="btn sm" disabled={back.isPending}
              onClick={() => { if (confirm(`Drop your edits to ${files.join(", ")} and go back to the agent’s patch? Your edits can't be recovered.`)) back.mutate(true); }}>
              Drop my changes, use the agent’s patch
            </button>
          </span>
        </span>
      )}
      {back.error && !blocked && <span className="error small">{(back.error as Error).message}</span>}
    </span>
  );
}

function useWork(ctx: PRContext) {
  const { pr } = ctx.data!;
  return useQuery({ queryKey: ["work", pr.ref.number], queryFn: () => api.work(pr.ref) });
}

function ItemView({ ctx, item }: { ctx: PRContext; item: WorkItem }) {
  const { pr, state } = ctx.data!;
  const qc = useQueryClient();
  const editor = useEditor();
  const prefix = usePathPrefix(pr.threads);
  const threads = threadsOf(pr, item);
  const agent = item.mode === "agent";
  const committed = item.status === "committed";
  const plan = item.submitted ? state.plan.filter((w) => w.submitted) : currentPlan(state);
  const i = plan.findIndex((w) => w.id === item.id);
  const prev = plan[i - 1];
  const next = plan[i + 1];
  const href = (w: WorkItem) => prHref(pr.ref, "fix", String(w.id));

  // Your uncommitted changes (your items): what you saved in your editor.
  const diff = useQuery({
    queryKey: ["workdiff", pr.ref.number],
    queryFn: () => api.workDiff(pr.ref),
    enabled: !agent && !committed,
    refetchInterval: 5000,
  });
  const changedFiles = [...new Set([...(diff.data?.diff ?? "").matchAll(/^diff --git a\/.+? b\/(.+)$/gm)].map((m) => m[1]))];
  const itemFiles = new Set(threads.map((t) => t.path));
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const isPicked = (f: string) => picked[f] ?? itemFiles.has(f);
  const chosen = changedFiles.filter(isPicked);

  const [used, setUsed] = useUsedPatch(pr, item);
  const allAddressed = item.thread_ids.length > 0 && item.thread_ids.every((id) => item.checks[id]?.addressed);
  const failing = item.check_report?.runs.filter((r) => r.status === "failed" || r.status === "error").length ?? 0;
  const checked = allAddressed && failing === 0;

  // Step pills: done, the current one, then to do.
  const raw: [string, boolean][] = agent
    ? [["What to change", true], ["Draft with the agent", item.status === "ready" || committed], ["Review the patch", used || committed],
      ["Check it", checked || committed], ["Commit", committed]]
    : [["What to change", true], ["Edit in your editor", changedFiles.length > 0 || committed], ["Check it", checked || committed], ["Commit", committed]];
  const firstTodo = raw.findIndex(([, done]) => !done);
  const steps = raw.map(([label, done], n) => ({ label, state: (done ? "done" : n === firstTodo ? "now" : "todo") as StepState }));
  const stepState = (label: string) => steps.find((s) => s.label === label)?.state ?? "todo";

  const [openError, setOpenError] = useState<string>();
  const open = async (path?: string, line?: number | null) => {
    setOpenError(undefined);
    try { await api.open(pr.ref, { path, line, editor }); } catch (e) { setOpenError((e as Error).message); }
  };

  return (
    <div className="fix-main">
      <div className="fix-head">
        <div className="fix-head-text">
          <div className="row-wrap small muted">
            <span>{item.submitted ? "Earlier review · " : ""}Work item {i + 1} of {plan.length}</span>
            <span className={`owner-chip ${agent ? "agent" : ""}`}>
              {agent ? <SparkleIcon size={13} /> : <PersonIcon />}
              {agent ? (item.status === "ready" || committed ? "Agent drafted this" : "The agent drafts this") : "You’re doing this one"}
            </span>
            {!agent && !committed && <BackToAgent ctx={ctx} item={item} />}
          </div>
          <h1 className="plan-title">{item.title}</h1>
        </div>
        <nav className="row-wrap tight-6" aria-label="Work items">
          {prev ? <a className="icon-btn bordered lg" href={href(prev)} aria-label={`Previous work item: ${prev.title}`} title={prev.title}><ArrowLeftIcon /></a>
            : <span className="icon-btn bordered lg disabled" aria-hidden="true"><ArrowLeftIcon /></span>}
          {next ? <a className="icon-btn bordered lg" href={href(next)} aria-label={`Next work item: ${next.title}`} title={next.title}><ArrowRightIcon size={16} /></a>
            : <span className="icon-btn bordered lg disabled" aria-hidden="true"><ArrowRightIcon size={16} /></span>}
        </nav>
      </div>

      <ol className="step-pills" aria-label="Steps for this work item">
        {steps.map((s, n) => (
          <li key={s.label} className={`step-pill ${s.state}`} aria-current={s.state === "now" ? "step" : undefined}>
            <span className="step-pill-mark" aria-hidden="true">{s.state === "done" ? "✓" : n + 1}</span>
            {s.label}
            {s.state === "done" && <span className="sr-only"> (done)</span>}
          </li>
        ))}
      </ol>
      {openError && <p className="banner error" role="alert">{openError}</p>}

      <FixSection n={1} title="What to change" state="done"
        extra={threads[0]?.comments[0]?.url && (
          <a className="with-icon small" href={threads[0].comments[0].url} target="_blank" rel="noreferrer"><ExternalIcon />Thread on GitHub</a>
        )}>
        {threads.map((t) => (
          <div key={t.id} id={`thread-${t.id}`} className="change-thread">
            {t.comments.slice(0, 1).map((c) => (
              <article key={c.id} className="change-comment">
                <Avatar login={c.author} />
                <div className="min0">
                  <div className="conv-meta">
                    <span className="strong">{c.author}</span><span>{new Date(c.created_at).toLocaleDateString()}</span>
                    <PathChip path={t.path} line={threadLine(t)} prefix={prefix} />
                    {threads.length > 1 && <a href={c.url} target="_blank" rel="noreferrer" className="small">GitHub</a>}
                  </div>
                  {c.body.trim() ? <Markdown text={c.body} /> : <p className="muted"><em>No text in this comment</em></p>}
                  {t.comments.length > 1 && (
                    <details className="small muted">
                      <summary>{plural(t.comments.length - 1, "reply", "replies")}</summary>
                      {t.comments.slice(1).map((r) => (
                        <div key={r.id} className="quote"><div className="tiny">{r.author}</div><Markdown text={r.body} /></div>
                      ))}
                    </details>
                  )}
                </div>
              </article>
            ))}
            <CodeExcerpt thread={t} />
            {state.decisions[t.id]?.note && <p className="your-note"><PersonIcon />Your note from Triage: {state.decisions[t.id].note}</p>}
          </div>
        ))}
      </FixSection>

      {committed ? (
        <CommittedCard ctx={ctx} item={item} />
      ) : agent ? (
        <AgentSteps ctx={ctx} item={item} threads={threads} used={used} setUsed={setUsed}
          stepState={stepState} onAdjusted={() => open(threads[0]?.path, threadLine(threads[0]))} />
      ) : (
        <MakeChange ctx={ctx} item={item} threads={threads} editor={editor} diff={diff.data?.diff ?? ""} diffError={diff.error}
          changed={changedFiles.length} onOpen={open} state={stepState("Edit in your editor")} />
      )}

      {!committed && (
        <>
          <CheckIt ctx={ctx} item={item} n={agent ? 4 : 3} state={stepState("Check it")} hasChanges={agent ? !!item.patch.trim() : changedFiles.length > 0}
            onChecked={() => qc.invalidateQueries({ queryKey: ["workdiff", pr.ref.number] })} onRedrafted={() => setUsed(false)} />
          <CommitSection ctx={ctx} item={item} threads={threads} n={agent ? 5 : 4} state={stepState("Commit")} prefix={prefix}
            ready={agent ? used && !!item.patch.trim() : chosen.length > 0}
            waiting={agent ? "Choose “Use this patch” in step 3 first" : "Save a change in your editor first"}
            files={agent ? undefined : { changed: changedFiles, isPicked, itemFiles, pick: (f, on) => setPicked({ ...picked, [f]: on }) }}
            chosen={chosen} />
        </>
      )}
    </div>
  );
}

function FixSection({ n, title, state, extra, sub, highlight, children }: {
  n: number; title: string; state: StepState; extra?: ReactNode; sub?: string; highlight?: boolean; children: ReactNode;
}) {
  const id = `fix-s${n}`;
  return (
    <section className={`fix-section ${highlight ? "current" : ""}`} aria-labelledby={id}>
      <div className="fix-section-head">
        <span className={`sec-num ${state}`} aria-hidden="true">{n}</span>
        <h2 id={id}>{title}</h2>
        {sub && <span className="small muted">{sub}</span>}
        <span className="spacer" />
        {extra}
      </div>
      <div className="fix-section-body">{children}</div>
    </section>
  );
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** The code a comment is on: the last lines of its diff hunk as they read in the PR
 *  (no removed lines), with the commented lines highlighted. */
function CodeExcerpt({ thread: t }: { thread: Thread }) {
  const rows = t.diff_hunk.split("\n");
  const m = HUNK_HEADER.exec(rows[0] ?? "");
  if (!m) return null;
  let n = Number(m[1]);
  const lines: { n: number; code: string }[] = [];
  for (const r of rows.slice(1)) {
    if (r.startsWith("-") || r.startsWith("\\")) continue;
    lines.push({ n, code: r.slice(1) });
    n++;
  }
  const end = t.line ?? t.original_line ?? lines[lines.length - 1]?.n;
  const start = t.start_line ?? end;
  const lastIdx = lines.findIndex((l) => l.n === end);
  const upto = lastIdx >= 0 ? lastIdx + 1 : lines.length;
  const shown = lines.slice(Math.max(0, upto - 9), upto);
  if (!shown.length) return null;
  return (
    <div className="excerpt" role="table" aria-label={`${t.path} around line ${end}`}>
      <div className="excerpt-head">{t.path}</div>
      <div className="excerpt-body">
        {shown.map((l) => {
          const anchor = start != null && end != null && l.n >= start && l.n <= end;
          return (
            <div key={l.n} role="row" className={`excerpt-row ${anchor ? "anchor" : ""}`}>
              <span role="cell" className="hunk-n">{l.n}</span>
              <span role="cell" className="excerpt-sign">{anchor ? "▸" : ""}</span>
              <span role="cell" className="hunk-code">{l.code || " "}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Step 2 for your own items: open the file, and where your edits are. */
function MakeChange({ ctx, item, threads, editor, diff, diffError, changed, onOpen, state }: {
  ctx: PRContext; item: WorkItem; threads: Thread[]; editor: string; diff: string; diffError: unknown; changed: number;
  onOpen: (path?: string, line?: number | null) => void; state: StepState;
}) {
  const { pr } = ctx.data!;
  const qc = useQueryClient();
  const work = useWork(ctx);
  const checkout = useMutation({
    mutationFn: () => api.checkout(pr.ref),
    onSuccess: (w) => qc.setQueryData(["work", pr.ref.number], w),
  });
  const [copied, setCopied] = useState(false);
  const t = threads[0];
  const file = t?.path.split("/").pop() ?? "";
  const line = t ? threadLine(t) : null;
  const w = work.data;
  const abs = w?.path && t ? `${w.path.replace(/\/$/, "")}/${t.path}` : t?.path ?? "";
  const copy = async () => {
    try { await navigator.clipboard.writeText(abs); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* selectable below */ }
  };
  const uncommitted = w?.uncommitted?.length ?? 0;

  return (
    <FixSection n={2} title="Make the change" state={state} highlight={state === "now"}>
      <div className="row-wrap gap-16">
        {w && !w.path ? (
          <button className="btn primary big" onClick={() => checkout.mutate()} disabled={checkout.isPending}>
            {checkout.isPending ? "Checking out…" : "Check out the PR branch"}
          </button>
        ) : (
          <button className="btn primary big" onClick={() => onOpen(t?.path, line)} disabled={!t} title={`Open in ${editorLabel(editor)}`}>
            <EditorIcon editor={editor} size={18} />Open {file}{line ? `:${line}` : ""} in your editor
          </button>
        )}
        {t && <button className="btn" onClick={copy} title={abs}>{copied ? <CheckIcon /> : <CopyIcon />}{copied ? "Copied" : "Copy path"}</button>}
      </div>
      {checkout.error && <p className="error small">{(checkout.error as Error).message}</p>}
      {w?.path && (wrongBranch(w) ? (
        <p className="tick-line warn"><AlertCircleIcon size={15} />Checked out on {w.branch}, expected {w.expected_branch}. Switch it in the Workspace panel.</p>
      ) : (
        <p className="tick-line"><CheckIcon />PR branch checked out in your workspace · {uncommitted ? plural(uncommitted, "uncommitted change") : "no uncommitted changes"}</p>
      ))}
      <Hint>Just save in your editor. reviewr picks up the change on its own; there's nothing to upload.</Hint>
      <details className="saved-changes" open={changed > 0 && changed <= 3}>
        <summary className="small">Your saved changes · {plural(changed, "file")} <span className="muted">· refreshes every 5 seconds</span></summary>
        {!!diffError && <p className="error small">{(diffError as Error).message}</p>}
        {diff ? <DiffView text={diff} /> : <p className="muted small">No changes yet.</p>}
      </details>
    </FixSection>
  );
}

/** Steps 2 and 3 for agent items: the prompt it works from, then its patch. */
function AgentSteps({ ctx, item, threads, used, setUsed, stepState, onAdjusted }: {
  ctx: PRContext; item: WorkItem; threads: Thread[]; used: boolean; setUsed: (v: boolean) => void;
  stepState: (label: string) => StepState; onAdjusted: () => void;
}) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  // Refetched when anything the prompt is built from changes: new comments arrive with a
  // PR refresh (fetched_at), notes come from your decisions.
  const notes = item.thread_ids.map((t) => state.decisions[t]?.note ?? "").join("\u0000");
  const promptQ = useQuery({
    queryKey: ["prompt", pr.ref.number, item.id, item.prompt ?? "", item.instruction, item.thread_ids.join(","),
      pr.fetched_at, notes, item.patch.length, item.status],
    queryFn: () => api.itemPrompt(pr.ref, item.id),
  });
  // Your edits to the prompt. null: untouched, so the box shows the saved prompt. Kept
  // while the item polls and refreshes.
  const [text, setText] = useState<string | null>(null);
  const saved = promptQ.data?.prompt ?? "";
  const promptText = text ?? saved;
  // You typed changes that aren't saved yet.
  const unsaved = text !== null && text !== saved;
  const edited = !!promptQ.data && unsaved;
  const draft = useMutation({
    mutationFn: async () => {
      const d = promptQ.data;
      if (d && unsaved) {
        if (promptText.trim() === d.default.trim()) await api.patchItem(pr.ref, item.id, { reset_prompt: true });
        else await api.patchItem(pr.ref, item.id, { prompt: promptText });
      }
      return api.draft(pr.ref, item.id);
    },
    onSuccess: (st) => { ctx.setState(st); setText(null); setUsed(false); },
  });
  const adjust = useMutation({ mutationFn: () => api.adjust(pr.ref, item.id), onSuccess: (st) => { ctx.setState(st); onAdjusted(); } });
  const files = [...new Set(threads.map((t) => t.path.split("/").pop()))];
  const patchFiles = (item.patch.match(/^diff --git/gm) ?? []).length;
  const drafting = item.status === "drafting";
  const hasPatch = item.status === "ready" && !!item.patch.trim();
  // What the patch was asked to do changed since it was drafted: new replies, an edited
  // comment or note, the instruction. Line numbers moving and reviewr's own prompt wording
  // don't count; the backend leaves them out.
  const changes = hasPatch ? promptQ.data?.changes ?? [] : [];
  const outdated = changes.length > 0;
  const more = changes.length - 1;
  const outdatedText = `${changes[0]}${more ? ` and ${more} more ${more === 1 ? "change" : "changes"}` : ""} since this patch · redraft to use it`;
  const sync = drafting
    ? { cls: "busy", icon: <Spinner size={12} label="Agent drafting" />, text: item.checks_running ? "Agent finished · running checks" : "Agent drafting · this page updates by itself" }
    : edited
      ? { cls: "edited", icon: <PencilIcon />, text: hasPatch ? "Edited · patch below is from the old prompt" : "Edited · saved when you draft" }
      : outdated
        ? { cls: "edited", icon: <AlertCircleIcon size={14} />, text: outdatedText, title: changes.join("\n") }
        : item.status === "ready"
          ? { cls: "ok", icon: <CheckIcon />, text: "Patch below matches this prompt" }
          : item.status === "failed"
            ? { cls: "bad", icon: <AlertCircleIcon size={14} />, text: `Draft failed: ${item.error ?? "unknown error"}` }
            : { cls: "", icon: <CircleIcon />, text: "Not drafted yet" };
  const primary = edited || outdated || item.status === "pending" || item.status === "failed";

  return (
    <>
      <FixSection n={2} title="Draft with the agent" state={stepState("Draft with the agent")} highlight={stepState("Draft with the agent") === "now"}>
        <div className={`prompt-box ${edited ? "edited" : ""}`}>
          <div className="prompt-chips" title="What the agent gets along with the prompt">
            <span className="prompt-label">Agent prompt</span>
            <PaperclipIcon className="muted-icon" />
            <span className="sr-only">Attached:</span>
            {threads.map((t) => (
              <span key={t.id} className="prompt-chip"><CommentIcon size={13} />{t.comments[0]?.author} · :{threadLine(t) ?? "?"}</span>
            ))}
            {files.map((f) => <span key={f} className="prompt-chip"><FileIcon />{f}</span>)}
          </div>
          <textarea className="prompt-text" aria-label="Agent prompt" value={promptQ.data ? promptText : "Loading the prompt…"}
            disabled={!promptQ.data} rows={Math.min(18, Math.max(8, promptText.split("\n").length + 1))}
            onChange={(e) => setText(e.target.value)} />
          <div className="prompt-bar">
            <span className={`prompt-sync ${sync.cls}`} role="status" title={"title" in sync ? sync.title : undefined}>{sync.icon}{sync.text}</span>
            <span className="row-wrap tight-6">
              {edited && <button className="link small" onClick={() => setText(null)}>Undo edits</button>}
              <button className={`btn sm ${primary ? "primary" : ""}`} onClick={() => draft.mutate()}
                disabled={drafting || draft.isPending || !promptQ.data || !promptText.trim()}>
                <SparkleIcon />{draft.isPending ? "Starting…" : item.status === "pending" ? "Draft with agent" : "Redraft"}
              </button>
            </span>
          </div>
        </div>
        {item.status !== "pending" && <Hint>Redrafting replaces the patch below. Anything you changed in your editor stays put.</Hint>}
        {draft.error && <p className="error small">{(draft.error as Error).message}</p>}
      </FixSection>

      <FixSection n={3} title="Review the agent’s patch" state={stepState("Review the patch")} highlight={stepState("Review the patch") === "now"}>
        {item.status !== "ready" && <p className="muted small">{drafting ? `${aiName}'s agent is drafting in its own worktree.` : "No patch yet."}</p>}
        {item.status === "ready" && !item.patch.trim() && <NoChangeCard ctx={ctx} item={item} />}
        {item.status === "ready" && item.patch.trim() !== "" && (
          <>
            {item.agent_notes?.trim() && (
              <ClaudeNote title="The agent's notes">{item.agent_notes}</ClaudeNote>
            )}
            {item.agent_log && (
              <details className="small">
                <summary>What the agent says it did</summary>
                <Markdown text={item.agent_log} />
              </details>
            )}
            <div className="patch-box">
              <div className="excerpt-head">{plural(patchFiles, "file")}</div>
              <DiffView text={item.patch} />
            </div>
            <div className="row-wrap">
              <button className={`btn big go ${used ? "pressed" : ""}`} onClick={() => setUsed(!used)} aria-pressed={used}>
                <CheckIcon />Use this patch
              </button>
              <button className="btn" onClick={() => adjust.mutate()} disabled={adjust.isPending}
                title="Writes the patch into your checkout as uncommitted edits; the item becomes yours to change and commit">
                <CodeIcon size={15} />{adjust.isPending ? "Applying…" : "Adjust in editor"}
              </button>
            </div>
            {adjust.error && <p className="error small">{(adjust.error as Error).message}</p>}
          </>
        )}
      </FixSection>
    </>
  );
}

/** Does it answer the thread, and do the tests pass. */
function CheckIt({ ctx, item, n, state, hasChanges, onChecked, onRedrafted }: {
  ctx: PRContext; item: WorkItem; n: number; state: StepState; hasChanges: boolean; onChecked: () => void; onRedrafted: () => void;
}) {
  const { pr, state: review } = ctx.data!;
  const aiName = useAIName();
  const agent = item.mode === "agent";
  const check = useMutation({ mutationFn: () => api.check(pr.ref, item.id), onSuccess: (st) => { ctx.setState(st); onChecked(); } });
  const runChecks = useMutation({ mutationFn: () => api.runChecks(pr.ref, item.id), onSuccess: ctx.setState });
  const askFix = useMutation({
    mutationFn: ({ failure, label }: { failure: string; label: string }) => api.ownFix(pr.ref, item.id, failure, label),
    onSuccess: ctx.setState,
  });
  // Agent items: add the failures to the prompt and redraft.
  const redraftFix = useMutation({
    mutationFn: async (failure: string) => {
      const p = await api.itemPrompt(pr.ref, item.id);
      const next = `${p.prompt.trimEnd()}\n\nThe previous draft failed these checks. Fix them without changing what it does for the review comments:\n\n${failure}\n`;
      await api.patchItem(pr.ref, item.id, { prompt: next });
      return api.draft(pr.ref, item.id);
    },
    onSuccess: (st) => { ctx.setState(st); onRedrafted(); },
  });
  const applyFix = useMutation({ mutationFn: () => api.ownFixApply(pr.ref, item.id), onSuccess: (st) => { ctx.setState(st); onChecked(); } });
  const discardFix = useMutation({ mutationFn: () => api.ownFixDiscard(pr.ref, item.id), onSuccess: ctx.setState });
  const retryFix = useMutation({
    mutationFn: () => api.ownFixDiscard(pr.ref, item.id).then(() => api.ownFix(pr.ref, item.id, item.proposed_fix!.failure, item.proposed_fix!.label)),
    onSuccess: ctx.setState,
  });

  const checks = Object.keys(item.checks).length ? item.checks : null;
  const answered = item.thread_ids.filter((id) => item.checks[id]?.addressed).length;
  const reviewers = [...new Set(item.thread_ids.map((id) => pr.threads.find((t) => t.id === id)?.comments[0]?.author).filter(Boolean))];
  const report = item.check_report;
  const busy = runChecks.isPending || item.checks_running;
  const failures = report?.runs.filter((r) => r.status === "failed" || r.status === "error") ?? [];
  const commands = report?.runs.map((r) => r.command).filter(Boolean) ?? [];
  const fix = item.proposed_fix;
  const fixPending = fix?.status === "running" || fix?.status === "ready";
  const failureText = failures.map((f) => `${f.name} ${f.status === "error" ? "couldn't run" : "failed"}:\n${f.output.slice(-1500)}`).join("\n\n");

  return (
    <FixSection n={n} title="Check it" sub="after you save, before you commit" state={state}>
      <div className="check-rows">
        <div className="check-row2">
          <span className="check-icons" aria-hidden="true"><CodeIcon /><ArrowRightIcon /><CommentIcon size={20} /></span>
          <div className="min0">
            <div className="check-q">Does it answer the thread?</div>
            {!checks ? (
              <span className="small muted">
                {agent ? "Checked against the agent's patch when it finishes." : `${aiName} reads your saved diff against ${reviewers.join(", ") || "the reviewer"}'s comment.`}
              </span>
            ) : (
              <>
                <span className={`small with-icon ${answered === item.thread_ids.length ? "ok-text-soft" : "warn-text"}`}>
                  {answered === item.thread_ids.length ? <CheckIcon /> : <AlertCircleIcon size={14} />}
                  {answered === item.thread_ids.length
                    ? (item.thread_ids.length === 1 ? "It answers the thread." : `It answers all ${item.thread_ids.length} threads.`)
                    : `${answered} of ${plural(item.thread_ids.length, "thread")} answered.`}
                </span>
                {item.thread_ids.filter((id) => item.checks[id] && !item.checks[id].addressed).map((id) => {
                  const t = pr.threads.find((x) => x.id === id);
                  return <span key={id} className="tiny muted block">{t ? threadTitle(t, review) : id}: {item.checks[id].note}</span>;
                })}
              </>
            )}
          </div>
          {!agent && (
            <button className="btn sm" onClick={() => check.mutate()} disabled={check.isPending || !hasChanges}
              title={hasChanges ? undefined : "Save a change first"}>
              {check.isPending ? "Checking…" : checks ? "Check again" : item.thread_ids.length === 1 ? "Check against thread" : "Check against threads"}
            </button>
          )}
        </div>
        <div className="check-row2">
          <span className="check-icons" aria-hidden="true"><FlaskIcon /><ArrowRightIcon /><CheckIcon size={20} /></span>
          <div className="min0">
            <div className="check-q">Do the tests still pass?</div>
            {commands.length ? commands.map((c) => <code key={c} className="check-cmd">{c}</code>)
              : <span className="small muted">Lint and tests for the files this item changes, with this PR's dependencies.</span>}
          </div>
          <span className="row-wrap tight">
            {report && !busy && (
              <span className="muted tiny" title={new Date(report.ran_at).toLocaleString()}>
                Ran at {new Date(report.ran_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}
              </span>
            )}
            <button className="btn sm" onClick={() => runChecks.mutate()} disabled={busy || item.status === "drafting" || !hasChanges}
              title={hasChanges ? undefined : "Save a change first"}>
              {busy ? "Running…" : report ? "Run again" : "Run tests"}
            </button>
          </span>
        </div>
        {(report || check.error || runChecks.error) && (
          <div className="check-results">
            {(check.error || runChecks.error) && <p className="error small">{((check.error || runChecks.error) as Error).message}</p>}
            {report && report.runs.map((r) => <CheckRow key={r.name} run={r} />)}
            {report && !report.runs.length && <p className="muted small">No checks are configured for this repository.</p>}
            {failures.length > 0 && !fixPending && (
              <button className="btn sm" disabled={busy || askFix.isPending || redraftFix.isPending}
                onClick={() => agent ? redraftFix.mutate(failureText) : askFix.mutate({ failure: failureText, label: failedLabel(failures.map((f) => f.name)) })}>
                <SparkleIcon />{agent ? `Redraft to fix ${failures.length === 1 ? "it" : "these"}` : `Ask ${aiName} to fix ${failures.length === 1 ? "it" : "these"}`}
              </button>
            )}
            {(askFix.error || redraftFix.error) && <p className="error small">{((askFix.error || redraftFix.error) as Error).message}</p>}
          </div>
        )}
        {fix && !agent && (
          <div className="check-results">
            <ProposedFix
              fix={fix} where="a copy of your changes" onWhat="on top of your uncommitted changes" applyLabel="Apply to my checkout"
              applyNote="Applying writes them into your checkout as uncommitted edits, so you can review or change them before committing."
              onApply={() => applyFix.mutate()} onDiscard={() => discardFix.mutate()} onRetry={() => retryFix.mutate()}
              busy={applyFix.isPending || discardFix.isPending || retryFix.isPending}
              error={(applyFix.error || discardFix.error || retryFix.error) as Error | null}
            />
          </div>
        )}
      </div>
    </FixSection>
  );
}

function CommitSection({ ctx, item, threads, n, state, prefix, ready, waiting, files, chosen }: {
  ctx: PRContext; item: WorkItem; threads: Thread[]; n: number; state: StepState; prefix: string; ready: boolean; waiting: string;
  files?: { changed: string[]; isPicked: (f: string) => boolean; itemFiles: Set<string | undefined>; pick: (f: string, on: boolean) => void };
  chosen: string[];
}) {
  const { pr, state: review } = ctx.data!;
  const agent = item.mode === "agent";
  const generated = commitMessage(pr, review, item);
  const [message, setMessage] = useState(generated);
  const [edited, setEdited] = useState(false);
  // Until you edit it, the message follows the item (e.g. once the agent says what it did).
  useEffect(() => { if (!edited) setMessage(generated); }, [generated, edited]);
  const qc = useQueryClient();
  // The checkout is now ahead of GitHub: CommittedCard reads that from the work status.
  const committed = (st: ReviewState) => { ctx.setState(st); qc.invalidateQueries({ queryKey: ["work", pr.ref.number] }); };
  const accept = useMutation({
    mutationFn: (opt: boolean | "discard") => api.accept(pr.ref, item.id, message, opt === true, opt === "discard"),
    onSuccess: committed,
  });
  const commitOwn = useMutation({ mutationFn: () => api.commitOwn(pr.ref, item.id, message, chosen), onSuccess: committed });
  const conflict = editsConflict(accept.error);
  const pending = accept.isPending || commitOwn.isPending;
  const error = (conflict ? null : accept.error) || commitOwn.error;

  return (
    <FixSection n={n} title="Commit" state={state}>
      <label className="field" htmlFor="commit-msg">Commit message</label>
      <div className="msg-box">
        <textarea id="commit-msg" className="msg-text" rows={Math.min(12, message.split("\n").length + 1)} value={message}
          onChange={(e) => { setMessage(e.target.value); setEdited(true); }} />
        <div className="msg-links">
          Links to
          {threads.map((t) => (
            <a key={t.id} className="link-chip" href={t.comments[0]?.url} target="_blank" rel="noreferrer">
              <CommentIcon size={13} />{t.comments[0]?.author} on <PathChip path={t.path} line={threadLine(t)} prefix={prefix} plain />
            </a>
          ))}
          {edited && <button className="link small" onClick={() => setEdited(false)}>Reset message</button>}
        </div>
      </div>
      {files && files.changed.length > 0 && (
        <fieldset className="commit-files">
          <legend className="small strong">Files in this commit</legend>
          {files.changed.map((f) => (
            <label key={f} className="file-check">
              <input type="checkbox" checked={files.isPicked(f)} onChange={(e) => files.pick(f, e.target.checked)} />
              <PathChip path={f} prefix={prefix} plain />
              {files.itemFiles.has(f) && <span className="muted tiny">from this item</span>}
            </label>
          ))}
        </fieldset>
      )}
      <div className="row-wrap">
        <button className="btn primary big" disabled={!ready || pending || !message.trim() || item.checks_running || !!conflict}
          onClick={() => (agent ? accept.mutate(false) : commitOwn.mutate())}>
          <CommitIcon size={16} />{pending ? "Committing…" : "Commit locally"}
        </button>
        {!ready && <span className="small muted">{waiting}</span>}
      </div>
      {conflict && <EditsConflictPrompt conflict={conflict} busy={accept.isPending} onProceed={() => accept.mutate(true)}
        onDiscard={() => accept.mutate("discard")} onCancel={() => accept.reset()} />}
      {error && <p className="error small">{(error as Error).message}</p>}
      <Hint>
        The commit stays on your machine until <MiniStep label="Respond" icon={<ArrowUpIcon size={12} />} /> pushes it and replies
        on the thread with a link to it.
      </Hint>
    </FixSection>
  );
}

/** The confirmation for a committed work item. */
function CommittedCard({ ctx, item }: { ctx: PRContext; item: WorkItem }) {
  const { pr, state } = ctx.data!;
  const checkout = useCheckoutDetails(pr.ref);
  const work = useWork(ctx);
  const pushed = work.data?.ahead === 0;
  const next = currentPlan(state).find((w) => w.id !== item.id && w.status !== "committed");
  return (
    <ResultCard
      prRef={pr.ref}
      title="Committed"
      status={pushed ? "Pushed" : "Not pushed"}
      tone={pushed ? "ok" : "warn"}
      summary={pushed
        ? <>This work item is committed and on GitHub.</>
        : <>This work item is committed on your branch. <MiniStep label="Respond" icon={<ArrowUpIcon size={12} />} /> pushes it, together with your replies.</>}
      details={[...checkout, { label: "Commit", value: item.commit_sha }]}
      actions={next && <a className="btn primary" href={prHref(pr.ref, "fix", String(next.id))} title={next.title}>Go to next work item <span aria-hidden="true">→</span></a>}
    >
      <EditConflicts files={item.edit_conflicts} />
      {item.patch && <details className="small"><summary>The agent's patch</summary><DiffView text={item.patch} /></details>}
    </ResultCard>
  );
}

/** A draft that came back with no changes: usually the code already does what the
 *  comment asks. Mark the threads Already done instead of committing nothing. */
function NoChangeCard({ ctx, item }: { ctx: PRContext; item: WorkItem }) {
  const { pr } = ctx.data!;
  const done = useMutation({
    mutationFn: () => api.itemAlreadyDone(pr.ref, item.id),
    onSuccess: (st) => { ctx.setState(st); location.hash = prHref(pr.ref, "fix"); },
  });
  const n = item.thread_ids.length;
  return (
    <div className="stack-gap">
      <h3 className="h3">The agent didn't change anything</h3>
      {item.agent_log ? <ClaudeNote title="What it found"><Markdown text={item.agent_log} /></ClaudeNote> : <p className="small">It finished without changing any files.</p>}
      <p className="muted small">
        If it's right, the comment is already addressed: mark {n === 1 ? "the thread" : `the ${n} threads`} Already done and this
        work item goes away. If it's wrong, redraft above.
      </p>
      <div className="row-wrap">
        <button className="btn primary" onClick={() => done.mutate()} disabled={done.isPending}>Mark as Already done</button>
      </div>
      {done.error && <p className="error small">{(done.error as Error).message}</p>}
    </div>
  );
}
