import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type { PRContext } from "../App";
import { BrandIcon } from "../components/Brand";
import { Markdown } from "../components/Markdown";
import {
  ArrowRightIcon, ChevronDownIcon, ChevronUpIcon, CommitIcon, CopyIcon, CheckIcon, GripIcon, MergeIcon, PersonIcon, PlayIcon,
  SparkleIcon,
} from "../components/Icons";
import { DecisionKey, PathChip, SegmentBar, StatusDots, decisionSegments, itemProgress, threadLine } from "../components/Visual";
import { api, type Decision, type IssueTrackerId, type PullRequest, type ReviewState, type Thread, type WorkItem } from "../api";
import { currentPlan, excerpt, plural, prHref, threadTitle, unplannedFixIds, useAIName, usePathPrefix } from "../lib";

/** Work items shown before "Show N more". */
const SHOW_ITEMS = 10;

export function Plan({ ctx }: { ctx: PRContext }) {
  const { pr, state } = ctx.data!;
  const open = pr.threads.filter((t) => !t.is_resolved);
  const counts = new Map<Decision, number>();
  for (const t of open) {
    const d = state.decisions[t.id];
    if (d) counts.set(d.decision, (counts.get(d.decision) ?? 0) + 1);
  }
  // This round's Fix threads: in this round's work items, or still needing one. Threads
  // fixed in an earlier review stay with that review.
  const fixes = currentPlan(state).flatMap((w) => w.thread_ids).length + unplannedFixIds(pr, state).length;
  const earlier = state.plan.filter((w) => w.submitted);
  const undecided = open.filter((t) => !state.decisions[t.id]).length;
  const toPost = [...counts.entries()].filter(([k]) => k !== "no_action").reduce((a, [, n]) => a + n, 0);
  const deferred = counts.get("defer") ?? 0;

  return (
    <main className="page wide">
      <div className="plan-layout">
        <div className="plan-main">
          {fixes > 0 ? (
            <WorkPlan ctx={ctx} fixes={fixes} />
          ) : (
            <>
              <h1 className="plan-title">Work plan</h1>
              <section className="card empty-next">
                {undecided > 0 ? (
                  <p><strong>No threads marked Fix yet.</strong> <a href={prHref(pr.ref, "triage")}>Finish triage</a> to plan the fixes.</p>
                ) : toPost > 0 ? (
                  <p><strong>Nothing to fix.</strong> The rest happens in Respond, where you review the replies and post them.</p>
                ) : counts.size > 0 ? (
                  <p><strong>Nothing to fix or post on this PR.</strong> Every thread is No action, so there's nothing left to do here.</p>
                ) : (
                  <p className="muted">No decisions yet.</p>
                )}
              </section>
            </>
          )}
        </div>
        <aside className="plan-side">
          <FromTriage ctx={ctx} counts={counts} undecided={undecided} total={open.length} />
          {earlier.length > 0 && <EarlierWork ctx={ctx} items={earlier} />}
          {(deferred > 0 || state.jira_issues.length > 0) && <FollowUpIssue ctx={ctx} />}
        </aside>
      </div>
    </main>
  );
}

/** How the plan changed after "Propose a regrouping": item ids whose threads came from
 *  more than one earlier item, and the counts. */
function compareGrouping(before: WorkItem[], after: WorkItem[]) {
  const key = (w: WorkItem) => [...w.thread_ids].sort().join(",");
  const same = before.length === after.length && new Set(before.map(key)).size === new Set([...before, ...after].map(key)).size;
  const owner = new Map<string, number>();
  for (const w of before) for (const t of w.thread_ids) owner.set(t, w.id);
  const merged = after.filter((w) => new Set(w.thread_ids.map((t) => owner.get(t))).size > 1).map((w) => w.id);
  return { same, merged, from: before.length, to: after.length };
}

function WorkPlan({ ctx, fixes }: { ctx: PRContext; fixes: number }) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const prefix = usePathPrefix(pr.threads);
  const items = currentPlan(state);
  const earlier = state.plan.filter((w) => w.submitted);
  const unplanned = unplannedFixIds(pr, state);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [merged, setMerged] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropId, setDropId] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [modeBusy, setModeBusy] = useState(false);
  const orderSeq = useRef(0);

  const group = useMutation({
    mutationFn: () => api.plan(pr.ref),
    onSuccess: (st) => {
      const c = compareGrouping(items, st.plan);
      ctx.setState(st);
      setSelected(new Set());
      if (!items.length) return;
      setMerged(new Set(c.merged));
      setResult(c.same ? `No better grouping found, kept ${plural(c.to, "item")}.` : `${c.from} → ${c.to} work items.${c.merged.length ? " The merged items are marked below." : ""}`);
    },
  });
  const draftAll = useMutation({ mutationFn: () => api.draftAll(pr.ref), onSuccess: ctx.setState });

  const run = async (fn: () => Promise<ReviewState>) => {
    setError(undefined);
    try { ctx.setState(await fn()); } catch (e) { setError((e as Error).message); }
  };
  // One PATCH per item: show each change as it lands, so a failure part-way through
  // leaves the page matching the server; resolves true only if every item changed.
  const setMode = async (ids: number[], mode: "agent" | "me") => {
    setError(undefined);
    setModeBusy(true);
    try {
      for (const id of ids) ctx.setState(await api.patchItem(pr.ref, id, { mode }));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setModeBusy(false);
    }
  };
  const setSelectedMode = async (mode: "agent" | "me") => {
    if (await setMode(selMovable, mode)) setSelected(new Set());
  };
  const mergeSelected = () => {
    const ids = items.filter((w) => selected.has(w.id)).map((w) => w.id);
    if (!confirm(`Merge ${ids.length} work items into one? They become one commit, titled “${items.find((w) => w.id === ids[0])?.title}”.`)) return;
    run(async () => {
      const st = await api.planMerge(pr.ref, ids);
      setMerged(new Set([...merged, ids[0]]));
      setSelected(new Set());
      return st;
    });
  };
  const move = (id: number, to: number) => {
    // Committed items are already in git: they stay first, in commit order, and can't move.
    const pinned = items.filter((w) => w.status === "committed").map((w) => w.id);
    if (pinned.includes(id)) return;
    const rest = items.filter((w) => w.status !== "committed" && w.id !== id).map((w) => w.id);
    rest.splice(Math.max(0, Math.min(rest.length, to - pinned.length)), 0, id);
    const order = [...pinned, ...rest];
    if (order.every((x, i) => x === items[i].id)) return;
    // Show the new order right away; the server's copy replaces it. Only the latest
    // reorder's response is applied, so overlapping requests can't leave an older order.
    const seq = ++orderSeq.current;
    ctx.setState({ ...state, plan: [...earlier, ...order.map((x) => items.find((w) => w.id === x)!)] });
    setError(undefined);
    api.planOrder(pr.ref, order).then(
      (st) => { if (seq === orderSeq.current) ctx.setState(st); },
      (e) => {
        if (seq !== orderSeq.current) return;
        // Put the previous order back and reload, since the server may have changed meanwhile.
        ctx.setState(state);
        setError((e as Error).message);
        void ctx.refetch();
      },
    );
  };

  const started = items.some((w) => w.status !== "pending");
  const agentItems = items.filter((w) => w.mode === "agent" && w.status !== "committed");
  const meItems = items.filter((w) => w.mode === "me" && w.status !== "committed");
  const toDraft = items.filter((w) => w.mode === "agent" && (w.status === "pending" || w.status === "failed")).length;
  const sel = items.filter((w) => selected.has(w.id));
  // Committed and drafting items keep who does them.
  const selMovable = sel.filter((w) => w.status !== "committed" && w.status !== "drafting").map((w) => w.id);
  const canMerge = sel.length > 1 && sel.every((w) => w.status === "pending" || w.status === "failed");
  const allSelected = items.length > 0 && sel.length === items.length;
  const shown = showAll ? items : items.slice(0, SHOW_ITEMS);

  return (
    <>
      <div className="plan-head">
        <div className="plan-head-text">
          <h1 className="plan-title">Work plan</h1>
          <div className="chain" aria-label={`${plural(fixes, "Fix thread")} grouped into ${plural(items.length, "work item")}, one commit each`}>
            <span className="chain-chip dec-fix fix-chip"><DecisionKey decision="fix" look="suggested" className="xs" />{plural(fixes, "thread")}</span>
            <ArrowRightIcon className="arrow" />
            <span className="chain-chip strong">{plural(items.length, "work item")}</span>
            <ArrowRightIcon className="arrow" />
            <span className="chain-chip"><CommitIcon />{plural(items.length, "commit")}</span>
          </div>
        </div>
        {items.length > 0 && !started && (
          <button className="btn" onClick={() => { setResult(undefined); group.mutate(); }} disabled={group.isPending}
            title={`${aiName} groups the Fix threads into work items again, merging or splitting them. It replaces the current items; only possible before any item is started.`}>
            <SparkleIcon className="accent-icon" />{group.isPending ? "Regrouping…" : "Propose a regrouping"}
          </button>
        )}
      </div>

      {/* TODO(regroup proposal): show the proposed merges and splits here (before → after,
          with why) and change the plan only on Apply / Keep current. Needs a backend that
          returns a proposal without saving it; today regrouping saves at once. */}
      {result && <p role="status" className="result-line">{result}</p>}
      {items.length > 0 && unplanned.length > 0 && (
        <section className="card unplanned-bar" aria-label="Fix threads without a work item">
          <span className="grow"><strong>{plural(unplanned.length, "Fix thread")} without a work item.</strong>{" "}
            <span className="muted">{started ? "Work has started, so they get new items after the others." : "Grouping again plans them with the rest."}</span></span>
          <button className="btn primary sm" onClick={() => { setResult(undefined); group.mutate(); }} disabled={group.isPending}>
            {group.isPending ? "Planning…" : `Plan ${plural(unplanned.length, "new fix", "new fixes")}`}
          </button>
        </section>
      )}
      {(group.error || draftAll.error || error) && (
        <div className="banner error">{((group.error || draftAll.error) as Error | null)?.message ?? error}</div>
      )}

      {!items.length ? (
        <section className="card empty-next">
          <p className="muted">{aiName} groups the fixes so that each work item is one coherent commit. Agent items are drafted in their own worktree; nothing is pushed until Respond.</p>
          <button className="btn primary" onClick={() => group.mutate()} disabled={group.isPending}>
            {group.isPending ? "Grouping…" : `Group ${plural(fixes, "fix", "fixes")} into work items`}
          </button>
        </section>
      ) : (
        <section className="panel work-items" aria-label="Work items" id="work-items">
          <div className="wi-toolbar">
            <label className="wi-select-all">
              <input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((w) => w.id)))} />
              {sel.length ? `${sel.length} selected` : "Select all"}
            </label>
            {sel.length > 0 && (
              <div className="row-wrap tight-6">
                <button className="btn sm" disabled={!selMovable.length || modeBusy} onClick={() => setSelectedMode("agent")}>
                  <SparkleIcon className="accent-icon" />Agent drafts
                </button>
                <button className="btn sm" disabled={!selMovable.length || modeBusy} onClick={() => setSelectedMode("me")}>
                  <PersonIcon size={14} />I'll do these
                </button>
                <button className="btn sm" onClick={mergeSelected} disabled={!canMerge}
                  title={canMerge ? "Merge into one work item: one commit" : "Choose two or more items that haven't been drafted or committed"}>
                  <MergeIcon />Merge into one
                </button>
              </div>
            )}
            <span className="spacer" />
            <span className="wi-owners" aria-label={`${plural(agentItems.length, "item")} for the agent, ${meItems.length} for you`}>
              <span><SparkleIcon size={13} className="accent-icon" /><b>{agentItems.length}</b></span>
              <span><PersonIcon /><b>{meItems.length}</b></span>
            </span>
            <button className="btn primary sm" onClick={() => draftAll.mutate()} disabled={!toDraft || draftAll.isPending}>
              <PlayIcon />Start {plural(toDraft, "agent draft")}
            </button>
          </div>
          <div className="wi-cols" aria-hidden="true">
            <span /><span /><span>Work item · commit order (drag to reorder)</span><span className="wi-who-col">Who does it</span>
          </div>
          {shown.map((w, i) => (
            <WorkItemRow key={w.id} ctx={ctx} item={w} index={i} prefix={prefix}
              selected={selected.has(w.id)} onSelect={(on) => {
                const next = new Set(selected);
                if (on) next.add(w.id); else next.delete(w.id);
                setSelected(next);
              }}
              expanded={expanded.has(w.id)} onExpand={() => {
                const next = new Set(expanded);
                if (next.has(w.id)) next.delete(w.id); else next.add(w.id);
                setExpanded(next);
              }}
              merged={merged.has(w.id)} onMode={(m) => setMode([w.id], m)} modeBusy={modeBusy}
              onMove={(to) => move(w.id, to)} dragging={dragId === w.id} dropTarget={dropId === w.id && dragId !== w.id}
              drag={{
                onStart: () => setDragId(w.id),
                onEnd: () => { setDragId(null); setDropId(null); },
                onOver: () => setDropId(w.id),
                onDrop: () => { if (dragId !== null) move(dragId, items.findIndex((x) => x.id === w.id)); setDragId(null); setDropId(null); },
              }}
            />
          ))}
          {items.length > SHOW_ITEMS && (
            <div className="list-more">
              <button type="button" className="show-all" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                {showAll ? "Show fewer" : `Show ${items.length - SHOW_ITEMS} more work items`}
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function WorkItemRow({ ctx, item: w, index, prefix, selected, onSelect, expanded, onExpand, merged, onMode, modeBusy, onMove, dragging, dropTarget, drag }: {
  ctx: PRContext; item: WorkItem; index: number; prefix: string; selected: boolean; onSelect: (on: boolean) => void;
  expanded: boolean; onExpand: () => void; merged: boolean; onMode: (m: "agent" | "me") => void; modeBusy: boolean; onMove: (to: number) => void;
  dragging: boolean; dropTarget: boolean;
  drag: { onStart: () => void; onEnd: () => void; onOver: () => void; onDrop: () => void };
}) {
  const { pr, state } = ctx.data!;
  const [handle, setHandle] = useState(false);
  const threads = w.thread_ids.map((id) => pr.threads.find((t) => t.id === id)).filter((t): t is Thread => !!t);
  const files = [...new Set(threads.map((t) => t.path.split("/").pop()))].join(", ");
  const done = w.status === "committed";
  const locked = done || w.status === "drafting";
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowUp") { e.preventDefault(); onMove(index - 1); }
    else if (e.key === "ArrowDown") { e.preventDefault(); onMove(index + 1); }
  };
  const over = (e: DragEvent) => { e.preventDefault(); drag.onOver(); };
  return (
    <div className={`wi ${selected ? "sel" : ""} ${dragging ? "dragging" : ""} ${dropTarget ? "drop" : ""}`}
      draggable={handle} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; drag.onStart(); }}
      onDragEnd={() => { setHandle(false); drag.onEnd(); }} onDragOver={over} onDrop={(e) => { e.preventDefault(); drag.onDrop(); }}>
      <div className="wi-row">
        <button type="button" className="wi-grip" aria-label={done ? `“${w.title}” is committed` : `Move “${w.title}” (arrow keys)`}
          title={done ? "Committed: its place in the commit order is fixed" : "Drag to reorder"} disabled={done}
          onMouseDown={() => setHandle(!done)} onMouseUp={() => setHandle(false)} onKeyDown={onKey}>
          <GripIcon />
        </button>
        <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${w.title}`} />
        <div className="wi-text">
          <div className="row-wrap tight-6">
            <a className="wi-title" href={prHref(pr.ref, "fix", String(w.id))}>{w.title}</a>
            {merged && <span className="tag-merged">merged</span>}
          </div>
          <div className="wi-meta">
            <StatusDots progress={itemProgress(w)} />
            {files && <code className="path-chip">{files}</code>}
            <button type="button" className="wi-threads" onClick={onExpand} aria-expanded={expanded}>
              {plural(threads.length, "thread")}{expanded ? <ChevronUpIcon /> : <ChevronDownIcon size={12} />}
            </button>
            {w.error && w.status === "failed" && <span className="error small truncate" title={w.error}>{w.error}</span>}
          </div>
        </div>
        <div className="seg who" role="group" aria-label={`Who does ${w.title}`}>
          <button type="button" className={w.mode === "agent" ? "on" : ""} aria-pressed={w.mode === "agent"} disabled={locked || modeBusy} onClick={() => onMode("agent")}>
            <SparkleIcon size={13} />Agent
          </button>
          <button type="button" className={w.mode === "me" ? "on" : ""} aria-pressed={w.mode === "me"} disabled={locked || modeBusy} onClick={() => onMode("me")}>
            <PersonIcon />Me
          </button>
        </div>
      </div>
      {expanded && (
        <div className="wi-thread-list">
          {threads.map((t) => (
            <a key={t.id} className="wi-thread" href={prHref(pr.ref, "triage", encodeURIComponent(t.id))}>
              <DecisionKey decision="fix" look="suggested" />
              <span className="grow min0">{threadTitle(t, state)}</span>
              <PathChip path={t.path} line={threadLine(t)} prefix={prefix} plain />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** What triage decided, and where each part goes. */
function FromTriage({ ctx, counts, undecided, total }: { ctx: PRContext; counts: Map<Decision, number>; undecided: number; total: number }) {
  const { pr, state } = ctx.data!;
  const decided = total - undecided;
  const segs = decisionSegments(counts, ["fix", "already_done", "reply", "push_back", "no_action", "defer"]);
  const label = `Triage progress: ${segs.filter((s) => s.n).map((s) => `${s.n} ${s.label}`).join(", ")}, ${undecided} undecided`;
  const fixes = counts.get("fix") ?? 0;
  const deferred = counts.get("defer") ?? 0;
  return (
    <section className="panel" aria-labelledby="tri-h">
      <div className="panel-head column stretch">
        <div className="row-between">
          <h2 id="tri-h">From triage</h2>
          <span className="small muted"><b className="fg">{decided}</b> of {total} decided</span>
        </div>
        <SegmentBar segments={segs} label={label} legend={false} rest={{ label: "Undecided", n: undecided }} />
      </div>
      <div className="tri-rows">
        <a className="tri-row" href="#work-items">
          <DecisionKey decision="fix" look="suggested" />
          <span className="tri-n">{fixes}</span>
          <span className="tri-label">Fix <ArrowRightIcon className="arrow" /><span className="muted">{plural(currentPlan(state).length, "work item")}</span></span>
        </a>
        {deferred > 0 && (
          <a className="tri-row" href="#issue-h">
            <DecisionKey decision="defer" look="suggested" />
            <span className="tri-n">{deferred}</span>
            <span className="tri-label">Defer <ArrowRightIcon className="arrow" /><span className="muted">follow-up issue</span></span>
          </a>
        )}
        {undecided > 0 && (
          <a className="tri-row" href={prHref(pr.ref, "triage")}>
            <span className="dec-key undecided" aria-hidden="true">?</span>
            <span className="tri-n muted">{undecided}</span>
            <span className="tri-label muted">Undecided</span>
            <span className="tri-go">Finish triage →</span>
          </a>
        )}
      </div>
    </section>
  );
}

/** The follow-up issue for deferred threads, drafted from them in the same shape as the
 *  Jira issue reviewr files. */
export function followUpIssue(pr: PullRequest, state: ReviewState, threadIds: string[]) {
  const title = `Follow-up from PR #${pr.ref.number}: ${pr.title}`;
  const lines = threadIds.map((id) => {
    const t = pr.threads.find((x) => x.id === id);
    if (!t) return "";
    const first = t.comments[0];
    const note = state.decisions[id]?.note;
    return [
      `- [${threadTitle(t, state)}](${first?.url ?? pr.url}) — \`${t.path}${threadLine(t) ? `:${threadLine(t)}` : ""}\``,
      first?.body.trim() ? `  ${first.author}: ${excerpt(first.body, 400)}` : "",
      note ? `  Note: ${note}` : "",
    ].filter(Boolean).join("  \n"); // two spaces: a line break inside the list item
  }).filter(Boolean);
  const body = `Review comments deferred from [${pr.ref.owner}/${pr.ref.repo}#${pr.ref.number}: ${pr.title}](${pr.url}).\n\n${lines.join("\n")}`;
  return { title, body };
}

function FollowUpIssue({ ctx }: { ctx: PRContext }) {
  const { pr, state } = ctx.data!;
  const config = useQuery({ queryKey: ["config"], queryFn: api.config });
  const tracked = new Set(state.jira_issues.flatMap((i) => i.thread_ids));
  const open = new Set(pr.threads.filter((t) => !t.is_resolved).map((t) => t.id));
  const deferred = Object.entries(state.decisions).filter(([id, d]) => d.decision === "defer" && !tracked.has(id) && open.has(id)).map(([id]) => id);
  const issue = followUpIssue(pr, state, deferred);
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: async (tracker: IssueTrackerId) => {
      const st = await api.createIssue(pr.ref, tracker, deferred);
      ctx.setState(st);
      return api.draftReplies(pr.ref, deferred); // replies now name the issue
    },
    onSuccess: ctx.setState,
  });
  // The chosen tracker comes first; the others set up in Settings aren't offered here.
  const tracker = config.data?.issue_trackers[0];
  const trackerName = (id: IssueTrackerId) => (id === "jira" ? "Jira" : "GitHub Issues");
  const target = (t: { id: IssueTrackerId; target: string | null }) =>
    t.id === "jira" ? `project ${t.target}` : t.target ?? `${pr.ref.owner}/${pr.ref.repo}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`# ${issue.title}\n\n${issue.body}\n`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* the text is selectable */ }
  };

  return (
    <section className="panel" aria-labelledby="issue-h">
      <div className="panel-head">
        <DecisionKey decision="defer" look="suggested" />
        <h2 id="issue-h">Follow-up issue</h2>
        <span className="spacer" />
        <span className="small muted">{plural(deferred.length, "deferred thread")}</span>
      </div>
      <div className="panel-body">
        {state.jira_issues.map((i) => (
          <div key={i.key} className="small">
            <a href={i.url} target="_blank" rel="noreferrer" className="mono with-icon"><TrackerIcon tracker={i.tracker ?? "jira"} />{i.key}</a>{" "}
            <span className="muted">· {plural(i.thread_ids.length, "deferred thread")}</span>
          </div>
        ))}
        {deferred.length > 0 && (
          <>
            <div className="issue-draft">
              <div className="issue-title">{issue.title}</div>
              <div className="issue-body"><Markdown text={issue.body} /></div>
            </div>
            <button className="btn" onClick={copy}>{copied ? <CheckIcon /> : <CopyIcon />}{copied ? "Copied" : "Copy as Markdown"}</button>
            {/* Only the tracker chosen in Settings → Issue tracking; none chosen: a way there. */}
            {tracker ? (
              <>
                <div className="or-line" aria-hidden="true"><span />or file it directly<span /></div>
                <button className="btn tracker-btn" disabled={create.isPending}
                  title={`${trackerName(tracker.id)} · ${target(tracker)}`}
                  onClick={() => { if (confirm(`Create a ${trackerName(tracker.id)} issue in ${target(tracker)} listing ${plural(deferred.length, "deferred thread")}?`)) create.mutate(tracker.id); }}>
                  <TrackerIcon tracker={tracker.id} size={16} />
                  <span className="truncate">{create.isPending ? "Creating…" : `Create in ${trackerName(tracker.id)}`}</span>
                </button>
                <span className="muted small tracker-target">in <span className="mono">{target(tracker)}</span></span>
              </>
            ) : (
              <a className="link small" href="#/settings">Set up an issue tracker to file it directly</a>
            )}
            {create.error && <p className="error small">{(create.error as Error).message}</p>}
          </>
        )}
      </div>
    </section>
  );
}

function TrackerIcon({ tracker, size }: { tracker: IssueTrackerId; size?: number }) {
  return <BrandIcon name={tracker === "jira" ? "atlassian" : "github"} size={size} />;
}

/** Work items committed and posted in earlier reviews: history, out of this round's plan. */
function EarlierWork({ ctx, items }: { ctx: PRContext; items: WorkItem[] }) {
  const { pr, state } = ctx.data!;
  const reviews = state.submissions?.length ?? 1;
  return (
    <details className="panel earlier-work">
      <summary className="strong">Earlier {reviews === 1 ? "review" : "reviews"} · {plural(items.length, "work item")}</summary>
      <ul className="earlier-list">
        {items.map((w) => (
          <li key={w.id}>
            <span className="mono muted tiny">{w.commit_sha?.slice(0, 7)}</span>
            <a className="grow small" href={prHref(pr.ref, "fix", String(w.id))}>{w.title}</a>
          </li>
        ))}
      </ul>
    </details>
  );
}
