import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PRContext } from "../App";
import { ApiError, api, type Decision, type ReviewState, type StaleTrace, type Thread } from "../api";
import { DiffView, Snippet } from "../components/Code";
import { GitHubLink, OpenInEditor } from "../components/Brand";
import {
  ArrowRightIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, CommentIcon, InfoCircleIcon, LinkIcon, SparkleIcon,
  StaleGlyph,
} from "../components/Icons";
import { StepDone, nextStep } from "../components/Header";
import { KeyHelp } from "../components/KeyHelp";
import { PaneHandle, PaneToggle, Rail, RailButton, usePane, type Pane } from "../components/Pane";
import { Clamp } from "../components/Clamp";
import { Markdown } from "../components/Markdown";
import {
  Avatar, CATEGORY, CategoryHeader, DecisionKey, Hint, MiniStep, PathChip, SuggestedTag, threadLine, type CategoryKey,
} from "../components/Visual";
import {
  DECISIONS, DECISION_STEPS, decisionLabel, plural, prHref, storageGet, storageSet, threadTitle, useEditor,
  useAIName, usePathPrefix,
} from "../lib";

const REPLY_DECISIONS: Decision[] = ["reply", "push_back", "defer"];
// Push back needs your reason first; Claude can't know why you disagree.
const AUTO_DRAFT: Decision[] = ["reply", "defer"];
type Show = "undecided" | "all" | "decided";
/** List groups with more threads than this start collapsed; open ones show this many. */
const SHOW = 5;

interface Group { key: CategoryKey; decision?: Decision; threads: Thread[] }

// Stale threads stay together. Every other thread is grouped by your decision if you've
// made one, otherwise by Claude's suggestion, so a thread you push back on moves to
// "Push back". Empty groups are hidden.
function groupThreads(open: Thread[], state: ReviewState): Group[] {
  const groups: Group[] = [{ key: "stale", threads: open.filter((t) => t.is_outdated) }];
  const groupOf = (t: Thread) => state.decisions[t.id]?.decision ?? state.suggestions[t.id]?.decision;
  for (const d of ["fix", "reply", "push_back", "defer", "already_done", "no_action"] as Decision[]) {
    groups.push({ key: d, decision: d, threads: open.filter((t) => !t.is_outdated && groupOf(t) === d) });
  }
  groups.push({ key: "none", threads: open.filter((t) => !t.is_outdated && !groupOf(t)) });
  const byFile = (a: Thread, b: Thread) => a.path.localeCompare(b.path) || (threadLine(a) ?? 0) - (threadLine(b) ?? 0);
  return groups.filter((g) => g.threads.length).map((g) => ({ ...g, threads: [...g.threads].sort(byFile) }));
}

export function Triage({ ctx, arg }: { ctx: PRContext; arg?: string }) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const open = useMemo(() => pr.threads.filter((t) => !t.is_resolved), [pr]);
  const prefix = usePathPrefix(open);
  const [view, setView] = useState<"card" | "list">((storageGet("reviewr:triageView") as "card" | "list") ?? "card");
  const [showChoice, setShow] = useState<Show>("undecided");
  // With nothing left undecided, "Undecided" would be an empty list: show them all.
  const show: Show = showChoice === "undecided" && open.every((t) => state.decisions[t.id]) ? "all" : showChoice;
  const groups = useMemo(() => groupThreads(open, state), [open, state]);
  const ordered = groups.flatMap((g) => g.threads);
  const selectedId = arg ? decodeURIComponent(arg) : ordered.find((t) => !state.decisions[t.id])?.id ?? ordered[0]?.id;
  const selected = open.find((t) => t.id === selectedId);

  const select = (id: string) => { location.hash = prHref(pr.ref, "triage", encodeURIComponent(id)); };
  // Put the default selection in the URL, so deciding a thread doesn't move the card
  // to whichever thread becomes "first undecided".
  useEffect(() => {
    if (!arg && selectedId) history.replaceState(null, "", prHref(pr.ref, "triage", encodeURIComponent(selectedId)));
  }, [arg, selectedId, pr.ref]);
  const setViewSaved = (v: "card" | "list") => { setView(v); storageSet("reviewr:triageView", v); };
  const visible = (t: Thread) => show === "all" || (show === "decided") === !!state.decisions[t.id];
  const nextUndecided = (after: string) => {
    const i = ordered.findIndex((t) => t.id === after);
    return [...ordered.slice(i + 1), ...ordered.slice(0, i)].find((t) => !state.decisions[t.id] && t.id !== after);
  };

  const left = usePane("triage-queue", 300, 200, 520);
  const right = usePane("triage-side", 340, 260, 600);

  const pos = selected ? ordered.findIndex((t) => t.id === selected.id) + 1 : 0;
  const go = (dir: number) => { const n = ordered[pos - 1 + dir]; if (n) select(n.id); };
  // From the rail: open the list with that category unfolded, scrolled to it.
  const openGroup = (k: string) => {
    left.setCollapsed(false);
    setFolded((f) => { const n = new Set(f); n.delete(k); return n; });
    requestAnimationFrame(() => document.getElementById(`queue-${k}`)?.scrollIntoView({ block: "start" }));
  };
  // Files with more than one thread in a big category fold under a file row. The file
  // with the open thread is always open, like a folded category keeps its open thread.
  const [openFiles, setOpenFiles] = useState<Set<string>>(new Set());
  const toggleFile = (k: string) => setOpenFiles((f) => { const n = new Set(f); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // Decisions picked but not yet applied with Enter, per thread, so moving to another
  // thread (or the list) and back doesn't lose them.
  const [choices, setChoices] = useState<Map<string, Decision>>(new Map());
  const setChoiceFor = (id: string, c: Decision | null) => setChoices((m) => {
    const n = new Map(m);
    if (c) n.set(id, c); else n.delete(id);
    return n;
  });

  const allDecided = open.length > 0 && open.every((t) => state.decisions[t.id]);
  const fixCount = open.filter((t) => state.decisions[t.id]?.decision === "fix").length;

  const noSuggestions = Object.keys(state.suggestions).length === 0;
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const toggleQueue = (k: string) => {
    const next = new Set(folded);
    if (next.has(k)) next.delete(k); else next.add(k);
    setFolded(next);
  };

  return (
    <div className="triage">
      <aside className={`queue pane-left${left.collapsed ? " collapsed" : ""}`} aria-label="Thread queue"
        style={left.collapsed ? undefined : { ["--pane-w" as string]: `${left.width}px` }}>
        {left.collapsed ? (
          <Rail label="Threads">
            <PaneToggle pane={left} side="left" name="threads" />
            {view === "card" && selected && (
              <div className="rail-nav">
                <RailButton label="Previous thread (K)" onClick={() => go(-1)}><ChevronUpIcon size={16} /></RailButton>
                <span className="rail-pos" aria-label={`Thread ${pos} of ${ordered.length}`}>{pos}<span>/{ordered.length}</span></span>
                <RailButton label="Next thread (J)" onClick={() => go(1)}><ChevronDownIcon size={16} /></RailButton>
              </div>
            )}
            {groups.map((g) => {
              const rows = g.threads.filter(visible);
              if (!rows.length) return null;
              const Glyph = CATEGORY[g.key].glyph;
              return (
                <div key={g.key} className={`rail-group tc-${g.key}`}>
                  <RailButton label={`${CATEGORY[g.key].label} · ${rows.length}`} badge={rows.length}
                    current={!!selected && g.threads.some((t) => t.id === selected.id)}
                    onClick={() => openGroup(g.key)}>
                    <Glyph size={18} className="rail-glyph" />
                  </RailButton>
                </div>
              );
            })}
          </Rail>
        ) : (<>
        <div className="queue-controls">
          <div className="seg" role="group" aria-label="View">
            <button className={view === "card" ? "on" : ""} aria-pressed={view === "card"} onClick={() => setViewSaved("card")}>Card</button>
            <button className={view === "list" ? "on" : ""} aria-pressed={view === "list"} onClick={() => setViewSaved("list")}>List</button>
          </div>
          <select className="input grow" value={show} onChange={(e) => setShow(e.target.value as Show)} aria-label="Show">
            <option value="undecided">Undecided ({open.filter((t) => !state.decisions[t.id]).length})</option>
            <option value="all">All ({open.length})</option>
            <option value="decided">Decided ({open.filter((t) => state.decisions[t.id]).length})</option>
          </select>
          <PaneToggle pane={left} side="left" name="threads" />
        </div>
        {noSuggestions && (
          <div className="pad">
            <Hint><a href={prHref(pr.ref)}>Ask {aiName} on the Overview</a> to group threads by the decision they need.</Hint>
          </div>
        )}
        {groups.map((g) => {
          const all = g.threads.filter(visible);
          if (!all.length) return null;
          const isFolded = folded.has(g.key);
          // A folded group still shows the thread that's open in the card.
          const rows = isFolded ? all.filter((t) => t.id === selected?.id && view === "card") : all;
          const row = (t: Thread, nested = false) => {
            const d = state.decisions[t.id];
            const sel = t.id === selected?.id && view === "card";
            const unsaved = choices.get(t.id);
            return (
              <button key={t.id} className={`qrow${sel ? " sel" : ""}${nested ? " nested" : ""}`}
                aria-current={sel ? "true" : undefined}
                title={`${t.path}:${threadLine(t) ?? ""}`}
                onClick={() => { setViewSaved("card"); select(t.id); }}>
                {d ? <DecisionKey decision={d.decision} look="chosen" className="qkey" /> : <span className="qkey" aria-hidden="true" />}
                <span className="grow min0 qtitle">{threadTitle(t, state)}</span>
                {d && <span className="sr-only">Decided: {decisionLabel(d.decision)}</span>}
                {unsaved && unsaved !== d?.decision && (
                  <span className="qunsaved" title={`${decisionLabel(unsaved)} picked, not saved (Enter to apply)`}>
                    unsaved<span className="sr-only">: {decisionLabel(unsaved)}</span>
                  </span>
                )}
              </button>
            );
          };
          // Up to SHOW threads, or every thread in its own file: a plain list. Otherwise one
          // row per file, folded, with its threads under it.
          const files = new Map<string, Thread[]>();
          for (const t of rows) files.set(t.path, [...(files.get(t.path) ?? []), t]);
          const byFile = all.length > SHOW && files.size < rows.length;
          return (
            <div key={g.key} id={`queue-${g.key}`} className={`tc-${g.key}`}>
              <button type="button" className="queue-group" onClick={() => toggleQueue(g.key)} aria-expanded={!isFolded}>
                <span className="cat-dot" aria-hidden="true" />
                <span className="grow">{CATEGORY[g.key].label}</span>
                <span className="queue-n">{all.length}</span>
              </button>
              {!byFile ? rows.map((t) => row(t)) : [...files].map(([path, ts]) => {
                const k = `${g.key}|${path}`;
                const hasSel = ts.some((t) => t.id === selected?.id);
                const isOpen = hasSel || openFiles.has(k);
                const name = path.split("/").pop();
                return (
                  <div key={k} className="qfile-group">
                    {/* A file with one thread opens it straight away. */}
                    <button type="button" className="qfile" aria-expanded={isOpen} title={path} disabled={hasSel}
                      onClick={() => (ts.length === 1 ? (setViewSaved("card"), select(ts[0].id)) : toggleFile(k))}>
                      {isOpen ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
                      <span className="grow min0 truncate mono">{name}</span>
                      <span className="queue-n">{ts.length}</span>
                    </button>
                    {isOpen && ts.map((t) => row(t, true))}
                  </div>
                );
              })}
            </div>
          );
        })}
        </>)}
      </aside>
      {!left.collapsed && <PaneHandle pane={left} side="left" label="Thread list width" />}

      <main className="triage-main">
        {allDecided && (
          <StepDone step={nextStep("triage", pr.ref, ctx.data!)}>
            <strong>All {open.length} threads decided.</strong>{" "}
            <span className="muted">{plural(fixCount, "becomes a work item", "become work items")}; you can still change any decision.</span>
          </StepDone>
        )}
        {view === "card" && selected && (
          <ThreadCard key={selected.id} ctx={ctx} thread={selected} prefix={prefix} side={right} stepDone={allDecided}
            choice={choices.get(selected.id) ?? null} setChoice={(c) => setChoiceFor(selected.id, c)}
            position={{ n: ordered.findIndex((t) => t.id === selected.id) + 1, of: ordered.length }}
            onDone={() => {
              const n = nextUndecided(selected.id);
              if (n) select(n.id);
            }}
            onNav={(dir) => {
              const i = ordered.findIndex((t) => t.id === selected.id);
              const n = ordered[i + dir];
              if (n) select(n.id);
            }} />
        )}
        {view === "card" && !selected && <p className="muted">No open threads.</p>}
        {view === "list" && <ThreadList ctx={ctx} groups={groups} visible={visible} prefix={prefix} onOpen={(id) => { setViewSaved("card"); select(id); }} />}
      </main>
    </div>
  );
}


function ThreadCard({ ctx, thread, prefix, side, stepDone, choice, setChoice, position, onDone, onNav }: {
  ctx: PRContext; thread: Thread; prefix: string; side: Pane; stepDone: boolean;
  choice: Decision | null; setChoice: (c: Decision | null) => void; position: { n: number; of: number };
  onDone: () => void; onNav: (dir: number) => void;
}) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const s = state.suggestions[thread.id];
  const d = state.decisions[thread.id];
  const editor = useEditor();
  const [note, setNote] = useState(d?.note ?? "");
  // The reply composer can save the note too; follow it so saving here doesn't send an old one.
  useEffect(() => setNote(d?.note ?? ""), [d?.note]);
  const [status, setStatus] = useState<string>();
  const undecidedSimilar = (s?.similar ?? []).filter((id) => pr.threads.some((t) => t.id === id && !t.is_resolved));
  const [similarChecked, setSimilarChecked] = useState<Set<string>>(new Set(undecidedSimilar.filter((id) => !state.decisions[id])));
  const trace = useQuery({ queryKey: ["trace", thread.id], queryFn: () => api.trace(pr.ref, thread.id), enabled: thread.is_outdated, retry: false });

  // The decision the footer button applies: what you picked, else your saved decision,
  // else Claude's suggestion.
  const active = choice ?? d?.decision ?? s?.decision ?? null;
  const pressed = choice ?? d?.decision ?? null;

  const draft = useMutation({
    mutationFn: (ids: string[]) => api.draftReplies(pr.ref, ids),
    onSuccess: ctx.setState,
  });
  const decide = useMutation({
    mutationFn: async (decision: Decision) => {
      const ids = [thread.id, ...similarChecked];
      // Saving the same decision again only updates the note, so a drafted reply stays.
      if (d && d.decision === decision && !similarChecked.size) {
        return { st: note !== d.note ? await api.patchDecision(pr.ref, thread.id, { note }) : state, ids, same: true };
      }
      return { st: await api.decide(pr.ref, ids, decision, note || undefined), ids, same: false };
    },
    onSuccess: ({ st, ids, same }, decision) => {
      ctx.setState(st);
      setChoice(null);
      if (!same && AUTO_DRAFT.includes(decision)) draft.mutate(ids);
      if (REPLY_DECISIONS.includes(decision) && !st.decisions[thread.id]?.reply) return; // the reply composer opens here
      onDone();
    },
  });
  const accept = () => { if (active && !decide.isPending) decide.mutate(active); };

  const openEditor = async () => {
    try {
      const line = thread.line ?? trace.data?.current_line ?? thread.original_line;
      const path = trace.data?.current_path ?? thread.path;
      const res = await api.open(pr.ref, { path, line, editor });
      setStatus(`Opened: ${res.argv.join(" ")}`);
    } catch (e) {
      setStatus((e as Error).message);
    }
  };

  // Keyboard shortcuts. Ignored while typing in a field.
  const handler = useRef<(e: KeyboardEvent) => void>();
  handler.current = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const dec = DECISIONS.find((x) => x.shortcut === k);
    if (dec) { e.preventDefault(); setChoice(dec.key); }
    // Enter applies the decision only from the page itself or a decision button (after a
    // click focus stays there), so it doesn't hijack links, summaries or dialogs.
    else if (k === "enter" && (e.target === document.body || (e.target as HTMLElement).classList.contains("dec-btn"))) { e.preventDefault(); accept(); }
    else if (k === "j") onNav(1);
    else if (k === "k") onNav(-1);
    else if (k === "e") openEditor();
    else if (k === "z" && d) api.undecide(pr.ref, thread.id).then(ctx.setState);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => handler.current?.(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const saveNote = () => { if (d && note !== d.note) api.patchDecision(pr.ref, thread.id, { note }).then(ctx.setState); };
  const reviewer = thread.comments[0]?.author ?? "the reviewer";
  const [first, ...replies] = thread.comments;
  // From the rail: open the details and bring that panel into view.
  const openSide = (headingId: string) => {
    side.setCollapsed(false);
    requestAnimationFrame(() => document.getElementById(headingId)?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  return (
    <div className="triage-card-wrap">
      <article className="card thread-main">
        <div className="thread-meta">
          {thread.is_outdated && <span className="stale-chip"><StaleGlyph size={14} />Stale</span>}
          <PathChip path={thread.path} line={threadLine(thread)} prefix={prefix} />
          <span className="spacer" />
          <GitHubLink href={thread.comments[0]?.url}>GitHub</GitHubLink>
          <OpenInEditor editor={editor} onClick={openEditor} className="link small" />
          <KeyHelp>
            <div><span className="kbd">F R P A D N</span> choose a decision</div>
            <div><span className="kbd">Enter</span> apply it and go to the next thread</div>
            <div><span className="kbd">J</span> / <span className="kbd">K</span> next / previous</div>
            <div><span className="kbd">E</span> open in editor</div>
            <div><span className="kbd">Z</span> clear this decision</div>
          </KeyHelp>
        </div>
        <h1 className="h-thread">{threadTitle(thread, state)}</h1>
        {first && <Comment comment={first} lines={3} className="thread-request" />}
        {status && <div className="muted tiny">{status}</div>}

        <section className="decide" aria-labelledby="decide-h">
          <div className="decide-head">
            <div className="row-wrap">
              <SparkleIcon size={16} className="decide-spark" />
              <h2 id="decide-h">{s ? `${aiName} suggests` : "Decide"}</h2>
            </div>
            {s ? <p>{s.reason}</p> : <p className="muted">No suggestion for this thread yet.</p>}
            {s?.stale_verdict && (
              <p className="small muted">
                Current code: {s.stale_verdict === "addressed" ? "looks addressed" : s.stale_verdict === "not_addressed" ? "not addressed" : "can't tell"}
              </p>
            )}
          </div>
          <div className="decide-body">
            <div className={`dec-grid${pressed ? " has-choice" : ""}`} role="group" aria-label="Decision">
              {DECISIONS.map((x) => {
                const on = pressed === x.key;
                const sug = s?.decision === x.key;
                return (
                  <button key={x.key} type="button" className={`dec-btn dec-${x.key} ${on ? "chosen" : sug ? "suggested" : ""}`}
                    aria-pressed={on} onClick={() => setChoice(x.key)} disabled={decide.isPending}
                    aria-label={`${x.label}${sug ? ` (${aiName}'s suggestion)` : ""}`}>
                    <span className="dec-btn-key" aria-hidden="true">{x.shortcut.toUpperCase()}</span>
                    <span className="grow">{x.label}</span>
                    {sug && <SuggestedTag />}
                  </button>
                );
              })}
            </div>
            {active && (
              <div className="chain" aria-label={`What happens with ${decisionLabel(active)}`}>
                <span className="strong">{decisionLabel(active)}:</span>
                {DECISION_STEPS[active].map((step, i) => (
                  <span key={step} className="chain-step">
                    {i > 0 && <ArrowRightIcon className="arrow" />}
                    <span className="chain-chip">{step}</span>
                  </span>
                ))}
              </div>
            )}
            {decide.error && <p className="error small">{(decide.error as Error).message}</p>}

            {d && REPLY_DECISIONS.includes(d.decision) && !choice ? (
              <ReplyComposer ctx={ctx} thread={thread} drafting={draft.isPending} draftError={draft.error} onNext={onDone} />
            ) : (
              <label className="field">
                <span>Note for the fix or reply <span className="muted normal">(optional)</span></span>
                <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote}
                  placeholder={`Anything ${aiName} should know when drafting`} />
              </label>
            )}

            <div className="decide-foot">
              <span className="muted small">
                Thread {position.n} of {position.of} · <span className="kbd">Enter</span> saves and moves on
                {d && <> · <button className="link small" onClick={() => api.undecide(pr.ref, thread.id).then(ctx.setState)}>Clear decision</button></>}
              </span>
              <div className="row-wrap">
                <button type="button" className="btn" onClick={onDone}>Skip</button>
                {/* Level 1: the view's one filled button, in the decision's colour. Once every
                    thread is decided, "Continue" above is the filled one and this is outlined. */}
                <button type="button" className={`btn commit ${active ? `dec-${active}` : ""}${stepDone ? "" : " primary"}`}
                  onClick={accept} disabled={!active || decide.isPending}>
                  {decide.isPending ? "Saving…" : active ? `Save as ${decisionLabel(active)}` : "Choose a decision"}
                </button>
              </div>
            </div>
          </div>
        </section>

        {thread.is_outdated ? (
          <ThenNow ctx={ctx} thread={thread} trace={trace.data} loading={trace.isLoading} error={trace.error} reviewer={reviewer} />
        ) : (
          <section className="panel" aria-labelledby="code-h">
            <div className="panel-head"><h2 id="code-h">Code {reviewer} commented on</h2></div>
            <DiffView text={thread.diff_hunk.split("\n").slice(-12).join("\n")} />
          </section>
        )}
      </article>

      {(side.collapsed ? (
        <aside className="thread-side pane-right collapsed">
          <Rail label="Thread details">
            <PaneToggle pane={side} side="right" name="details" />
            <RailButton label={`${replies.length} ${replies.length === 1 ? "reply" : "replies"}`} badge={replies.length}
              onClick={() => openSide("conv-h")}><CommentIcon size={18} /></RailButton>
            {undecidedSimilar.length > 0 && (
              <RailButton label={`Same request in ${undecidedSimilar.length} other ${undecidedSimilar.length === 1 ? "thread" : "threads"}`}
                badge={undecidedSimilar.length} onClick={() => openSide("same-h")}><LinkIcon size={18} /></RailButton>
            )}
          </Rail>
        </aside>
      ) : (
      <aside className="stack thread-side pane-right" style={{ ["--pane-w" as string]: `${side.width}px` }}>
        <PaneHandle pane={side} side="right" label="Details width" />
        <div className="pane-right-head"><PaneToggle pane={side} side="right" name="details" /></div>
        <Replies replies={replies} />
        {undecidedSimilar.length > 0 && (
          <section className="panel" aria-labelledby="same-h">
            <div className="panel-head column">
              <div className="row-wrap"><span className="num-lg">{undecidedSimilar.length}</span><h2 id="same-h">Same request elsewhere</h2></div>
              <span className="muted small with-icon">Checked threads get the same decision</span>
            </div>
            <div className="same-list">
              {undecidedSimilar.map((id) => {
                const other = pr.threads.find((x) => x.id === id)!;
                const od = state.decisions[id];
                return (
                  <label key={id} className="same-row">
                    <input type="checkbox" checked={similarChecked.has(id)} onChange={(e) => {
                      const next = new Set(similarChecked);
                      if (e.target.checked) next.add(id); else next.delete(id);
                      setSimilarChecked(next);
                    }} />
                    <span className="min0">
                      <span className="block">{threadTitle(other, state)}</span>
                      <span className="row-wrap tight">
                        <PathChip path={other.path} prefix={prefix} plain />
                        {od && <DecisionKey decision={od.decision} look="chosen" />}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </section>
        )}
      </aside>
      ))}
    </div>
  );
}

/** "Code then → now" for a stale thread: the diff since the comment, with the line it
 *  was on highlighted; or, if the clone doesn't have that commit, a way to fetch it. */
function ThenNow({ ctx, thread, trace, loading, error, reviewer }: {
  ctx: PRContext; thread: Thread; trace?: StaleTrace; loading: boolean; error: unknown; reviewer: string;
}) {
  const { pr } = ctx.data!;
  const qc = useQueryClient();
  const fetchCommit = useMutation({
    mutationFn: () => api.traceFetch(pr.ref, thread.id),
    onSuccess: (t) => qc.setQueryData(["trace", thread.id], t),
  });
  const sha = (thread.original_commit ?? "").slice(0, 7);
  const t = trace;
  const caption = !t ? "" : t.status === "unknown" ? "Not available"
    : t.status === "deleted" ? `File deleted since ${reviewer} commented`
      : t.status === "unchanged" ? `Unchanged since ${reviewer} commented`
        : t.status === "moved" ? `Moved, not changed, since ${reviewer} commented · ${sha} → HEAD`
          : `Changed since ${reviewer} commented · ${sha} → HEAD`;
  const noClone = error instanceof ApiError && error.status === 409;

  return (
    <section className="panel" aria-labelledby="then-h">
      <div className="panel-head">
        <h2 id="then-h">Code then → now</h2>
        {caption && <span className="muted small">{caption}</span>}
      </div>
      {loading && <p className="muted small pad">Tracing through git history…</p>}
      {!!error && <p className={`${noClone ? "muted" : "error"} small pad`}>{(error as Error).message}</p>}
      {t?.status === "unknown" && (
        <div className="then-missing">
          <InfoCircleIcon className="then-missing-icon" />
          {thread.original_commit ? (
            <>
              <p>
                Can't compare yet. Commit <code>{sha}</code>, where {reviewer} commented, isn't in your local clone, so the
                current code couldn't be checked against it either.
              </p>
              <button className="btn" onClick={() => fetchCommit.mutate()} disabled={fetchCommit.isPending}>
                {fetchCommit.isPending ? "Fetching…" : "Fetch missing commits"}
              </button>
            </>
          ) : (
            <p>Can't compare: GitHub didn't say which commit {reviewer} commented on.</p>
          )}
        </div>
      )}
      {fetchCommit.error && <p className="error small pad">{(fetchCommit.error as Error).message}</p>}
      {t && t.diff && <HunkTable hunk={t.diff} anchor={t.original_line} label={`Diff of ${t.original_path} since the comment`} />}
      {t && !t.diff && (t.status === "moved" || t.status === "unchanged") && (
        <Snippet text={t.current_snippet} start={t.snippet_start_current} highlight={t.current_line} />
      )}
      {t && t.status === "deleted" && <Snippet text={t.original_snippet} start={t.snippet_start_original} highlight={t.original_line} />}
      {t && t.status !== "unknown" && (
        <div className="then-foot">
          <CommentIcon className="then-foot-icon" />
          <span>
            Highlighted: the line {reviewer} commented on
            {t.status === "edited" || t.status === "deleted" ? ` (old line ${t.original_line})` : ` (now line ${t.current_line})`}.
          </span>
          {t.commits.length > 0 && (
            <details className="then-commits">
              <summary>{plural(t.commits.length, "commit")} since</summary>
              <ul className="commits">
                {t.commits.slice(0, 20).map((c) => <li key={c.sha}><span className="mono">{c.sha}</span> {c.subject}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** One diff hunk with old and new line numbers; the commented line is highlighted. */
function HunkTable({ hunk, anchor, label }: { hunk: string; anchor: number | null; label: string }) {
  const [head, ...rows] = hunk.split("\n");
  const m = HUNK_HEADER.exec(head);
  let o = m ? Number(m[1]) : 0;
  let n = m ? Number(m[2]) : 0;
  const lines = rows.filter((r) => !r.startsWith("\\")).map((r) => {
    const sign = r[0] === "+" || r[0] === "-" ? r[0] : " ";
    const line = { sign, code: r.slice(1), o: sign === "+" ? null : o, n: sign === "-" ? null : n };
    if (sign !== "+") o++;
    if (sign !== "-") n++;
    return line;
  });
  return (
    <div className="hunk" role="table" aria-label={label}>
      {lines.map((l, i) => (
        <div key={i} role="row" className={`hunk-row ${l.sign === "+" ? "add" : l.sign === "-" ? "del" : ""} ${l.o !== null && l.o === anchor ? "anchor" : ""}`}>
          <span role="cell" className="hunk-n">{l.o ?? ""}</span>
          <span role="cell" className="hunk-n">{l.n ?? ""}</span>
          <span role="cell" className="hunk-sign">{l.sign === "-" ? "−" : l.sign === "+" ? "+" : ""}</span>
          <span role="cell" className="hunk-code">{l.code || " "}</span>
        </div>
      ))}
    </div>
  );
}

function ThreadList({ ctx, groups, visible, prefix, onOpen }: {
  ctx: PRContext; groups: Group[]; visible: (t: Thread) => boolean; prefix: string; onOpen: (id: string) => void;
}) {
  const [error, setError] = useState<string>();
  return (
    <div className="stack">
      <Hint>
        Marking sets each thread's decision only. Nothing changes in code, and nothing is posted until
        <MiniStep label="Respond" icon={<ArrowUpIcon size={12} />} />. You can change any of them later.
      </Hint>
      {error && <div className="banner error">{error}</div>}
      {groups.map((g) => <ListGroup key={g.key} ctx={ctx} group={g} visible={visible} prefix={prefix} onOpen={onOpen} onError={setError} />)}
    </div>
  );
}

function ListGroup({ ctx, group: g, visible, prefix, onOpen, onError }: {
  ctx: PRContext; group: Group; visible: (t: Thread) => boolean; prefix: string; onOpen: (id: string) => void; onError: (e?: string) => void;
}) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const rows = g.threads.filter(visible);
  const [open, setOpen] = useState(g.threads.length <= SHOW);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState<string>();
  if (!rows.length) return null;

  // Checked rows: by default every undecided one.
  const sel = picked ?? new Set(rows.filter((t) => !state.decisions[t.id]).map((t) => t.id));
  const toggle = (id: string, on: boolean) => {
    const next = new Set(sel);
    if (on) next.add(id); else next.delete(id);
    setPicked(next);
  };
  const stale = g.key === "stale";
  const toAccept = stale ? [] : rows.filter((t) => sel.has(t.id) && !state.decisions[t.id] && state.suggestions[t.id]);
  const decidedRows = rows.filter((t) => state.decisions[t.id]).map((t) => t.id);
  const selectedDecided = [...sel].filter((id) => state.decisions[id] && rows.some((t) => t.id === id));
  const toClear = selectedDecided.length ? selectedDecided : decidedRows;

  const run = async (key: string, fn: () => Promise<ReviewState>) => {
    setBusy(key); onError(undefined);
    try { ctx.setState(await fn()); } catch (e) { onError((e as Error).message); } finally { setBusy(undefined); }
  };
  const decideRow = (t: Thread, decision: Decision) =>
    run(t.id, async () => {
      if (state.decisions[t.id]?.decision === decision) return api.undecide(pr.ref, t.id); // a second click clears it
      const st = await api.decide(pr.ref, [t.id], decision);
      return AUTO_DRAFT.includes(decision) ? api.draftReplies(pr.ref, [t.id]) : st;
    });
  // Each thread gets its own suggestion, so a group can hold several decisions.
  const acceptAll = () =>
    run("accept", async () => {
      const by = new Map<Decision, string[]>();
      for (const t of toAccept) {
        const d = state.suggestions[t.id].decision;
        by.set(d, [...(by.get(d) ?? []), t.id]);
      }
      let st = state;
      for (const [d, ids] of by) {
        st = await api.decide(pr.ref, ids, d);
        if (AUTO_DRAFT.includes(d)) st = await api.draftReplies(pr.ref, ids);
      }
      return st;
    });
  const clear = () => {
    if (!toClear.length) return;
    if (!confirm(`Clear ${toClear.length} decision${toClear.length === 1 ? "" : "s"}? The thread${toClear.length === 1 ? " goes" : "s go"} back to undecided, and any drafted replies are discarded.`)) return;
    run("clear", async () => {
      const st = await api.clearDecisions(pr.ref, toClear);
      setPicked(null);
      return st;
    });
  };

  const shown = all ? rows : rows.slice(0, SHOW);
  const id = `list-${g.key}`;
  return (
    <section className="cat-box" aria-label={CATEGORY[g.key].label}>
      <CategoryHeader cat={g.key} count={g.threads.length} open={open} onToggle={() => setOpen(!open)} ai={aiName} controls={id}
        action={stale ? undefined : (
          <button className="btn" disabled={!toAccept.length || busy === "accept"} onClick={acceptAll}>
            {busy === "accept" ? "Accepting…" : `Accept ${toAccept.length} suggestion${toAccept.length === 1 ? "" : "s"}`}
          </button>
        )} />
      {open && (
        <div id={id}>
          <div className="list-legend">
            <input type="checkbox" aria-label={`Select all ${rows.length} threads`} checked={rows.every((t) => sel.has(t.id))}
              onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((t) => t.id)) : new Set())} />
            <span>
              {decidedRows.length} of {rows.length} decided
              {decidedRows.length > 0 && (
                <> · <button className="link small" disabled={busy === "clear"} onClick={clear}>
                  {selectedDecided.length ? `Clear ${toClear.length}` : `Clear all ${toClear.length}`}
                </button></>
              )}
            </span>
            {!stale && <span className="legend-keys">
              <span><span className="legend-swatch suggested" aria-hidden="true" />{aiName}'s suggestion</span>
              <span><span className="legend-swatch chosen" aria-hidden="true" />Your decision</span>
              <span className="mono legend-letters">F Fix · R Reply · P Push back · A Done · D Defer · N None</span>
            </span>}
          </div>
          <div role="list">
            {shown.map((t) => {
              const d = state.decisions[t.id];
              const sg = state.suggestions[t.id];
              const title = threadTitle(t, state);
              return (
                <div key={t.id} role="listitem" className={`list-item ${d ? "decided" : ""}`}>
                  <div className="list-grid">
                    <input type="checkbox" aria-label={`Include ${title}`} checked={sel.has(t.id)} onChange={(e) => toggle(t.id, e.target.checked)} />
                    <div className="min0 list-title">
                      <button type="button" className="link-plain truncate" onClick={() => onOpen(t.id)} title="Open in card view">{title}</button>
                      <PathChip path={t.path} line={threadLine(t)} prefix={prefix} plain />
                    </div>
                    {stale ? (
                      <button className="btn sm" onClick={() => onOpen(t.id)}>
                        {d ? <><DecisionKey decision={d.decision} look="chosen" />{decisionLabel(d.decision)}</> : "See then → now"}
                      </button>
                    ) : (
                      <div className="dec-row" role="group" aria-label={`Decision for ${title}`}>
                        {DECISIONS.map((x) => {
                          const on = d?.decision === x.key;
                          const isSug = sg?.decision === x.key && !d;
                          const label = `${x.label}${sg?.decision === x.key ? ` (${aiName} suggests)` : ""}`;
                          return (
                            <button key={x.key} type="button" className={`dec-mini dec-${x.key} ${on ? "chosen" : isSug ? "suggested" : ""}`}
                              aria-pressed={on} aria-label={label} title={label} disabled={busy === t.id} onClick={() => decideRow(t, x.key)}>
                              {x.shortcut.toUpperCase()}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {d && REPLY_DECISIONS.includes(d.decision) && !stale && (
                    <div className="reply-inline"><ReplyComposer ctx={ctx} thread={t} compact /></div>
                  )}
                </div>
              );
            })}
          </div>
          {rows.length > SHOW && (
            <div className="list-more">
              <button type="button" className="show-all" onClick={() => setAll(!all)} aria-expanded={all}>
                {all ? "Show fewer" : `Show ${rows.length - SHOW} more threads`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const REASON_PROMPT: Partial<Record<Decision, { label: string; placeholder: string; required: boolean }>> = {
  push_back: {
    label: "Why should the code stay as it is?",
    placeholder: "e.g. The anchor year is already applied before this point, so the base margins are preserved.",
    required: true,
  },
  reply: { label: "What should the answer say? (optional)", placeholder: "e.g. 5 retries is what the provider recommends", required: false },
  defer: { label: "Anything to add, such as a ticket? (optional)", placeholder: "e.g. tracked in MOS-4410", required: false },
};

/**
 * One text box at a time. First (Push back always; Reply only and Defer when you add
 * guidance): your reason or guidance for Claude. Then: the reply that will be posted,
 * with the reason shown as one line you can go back and edit. Cancel clears the
 * decision and its draft, so the thread is undecided again.
 */
function ReplyComposer({ ctx, thread, drafting = false, draftError, onNext, compact = false }: {
  ctx: PRContext; thread: Thread; drafting?: boolean; draftError?: unknown; onNext?: () => void; compact?: boolean;
}) {
  const { pr, state } = ctx.data!;
  const aiName = useAIName();
  const d = state.decisions[thread.id];
  const prompt = REASON_PROMPT[d.decision]!;
  const reviewer = thread.comments[0]?.author ?? "the reviewer";
  const [reason, setReason] = useState(d.note);
  const [reply, setReply] = useState(d.reply);
  const [editingReason, setEditingReason] = useState(!d.reply && prompt.required);
  const draft = useMutation({
    mutationFn: async () => {
      if (reason !== d.note) ctx.setState(await api.patchDecision(pr.ref, thread.id, { note: reason }));
      return api.draftReplies(pr.ref, [thread.id]);
    },
    onSuccess: (st) => { ctx.setState(st); setEditingReason(false); },
  });
  const cancel = useMutation({ mutationFn: () => api.undecide(pr.ref, thread.id), onSuccess: ctx.setState });
  useEffect(() => setReply(d.reply), [d.reply]);
  useEffect(() => { if (d.reply && !draft.isPending) setEditingReason(false); }, [d.reply]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = drafting || draft.isPending;
  const cancelButton = (
    <button className="btn sm" onClick={() => cancel.mutate()} disabled={cancel.isPending || busy}>
      Cancel {decisionLabel(d.decision).toLowerCase()}
    </button>
  );
  const error = (draft.error || draftError || cancel.error) as Error | undefined;

  if (editingReason) {
    return (
      <div className={`composer ${compact ? "compact" : ""}`}>
        <label className="field">
          {prompt.label}
          <textarea className="input" rows={compact ? 2 : 3} value={reason} autoFocus={!compact}
            onChange={(e) => setReason(e.target.value)} placeholder={prompt.placeholder} />
        </label>
        <div className="row-wrap">
          <button className="btn primary sm" onClick={() => draft.mutate()} disabled={busy || (prompt.required && !reason.trim())}>
            {busy ? "Drafting…" : d.reply ? "Redraft reply" : "Draft reply"}
          </button>
          {d.reply && <button className="btn sm" onClick={() => { setReason(d.note); setEditingReason(false); }}>Keep current reply</button>}
          {cancelButton}
          {!compact && <span className="muted tiny">{aiName} turns this into a short reply to {reviewer}.</span>}
        </div>
        {error && <p className="error small">{error.message}</p>}
      </div>
    );
  }

  return (
    <div className={`composer ${compact ? "compact" : ""}`}>
      <label className="field">
        Reply to {reviewer} {busy && <span className="muted">· {aiName} is drafting…</span>}
        <textarea className="input" rows={compact ? 2 : 3} value={reply} disabled={busy} placeholder={busy ? "" : "No reply yet"}
          onChange={(e) => setReply(e.target.value)}
          onBlur={() => reply !== d.reply && api.patchDecision(pr.ref, thread.id, { reply }).then(ctx.setState)} />
      </label>
      <div className="muted tiny">
        {d.note ? <>Based on: “{d.note}” · </> : null}
        <button className="link tiny" onClick={() => setEditingReason(true)}>{d.decision === "push_back" ? (d.note ? "Edit your reason and redraft" : "Add your reason and redraft") : d.note ? "Edit and redraft" : "Add guidance and redraft"}</button>
        {" · "}Posted in Respond; you can still edit it there.
      </div>
      <div className="row-wrap">
        {cancelButton}
        {onNext && <button className="btn sm" onClick={onNext}>Next thread</button>}
      </div>
      {error && <p className="error small">{error.message}</p>}
    </div>
  );
}

type ThreadComment = Thread["comments"][number];

/** One comment: who and when on one line, then the text exactly as written, cut to
 *  `lines` lines with "Show more". */
function Comment({ comment: c, lines, className = "" }: { comment: ThreadComment; lines: number; className?: string }) {
  return (
    <article className={`comment ${className}`}>
      <div className="comment-meta">
        <Avatar login={c.author} size={20} />
        <span className="strong">{c.author}</span>
        <span className="muted">{new Date(c.created_at).toLocaleDateString()}</span>
      </div>
      {c.body.trim() ? <Clamp lines={lines}><Markdown text={c.body} /></Clamp> : <p className="muted"><em>No text in this comment</em></p>}
    </article>
  );
}

/** The replies after the opening comment (which is in the main column). More than 5
 *  start collapsed to the latest 5. */
function Replies({ replies }: { replies: ThreadComment[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? replies : replies.slice(-5);
  return (
    <section className="panel" aria-labelledby="conv-h">
      <div className="panel-head"><span className="num-lg">{replies.length}</span><h2 id="conv-h">{replies.length === 1 ? "Reply" : "Replies"}</h2></div>
      <div className="conv-list">
        {replies.length === 0 && <p className="muted small">No replies yet.</p>}
        {!all && replies.length > 5 && (
          <button type="button" className="link small" onClick={() => setAll(true)}>Show all {replies.length}</button>
        )}
        {shown.map((c) => <Comment key={c.id} comment={c} lines={3} className="conv-item" />)}
      </div>
    </section>
  );
}
