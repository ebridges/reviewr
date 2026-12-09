/** The review steps' shared visual language: category rows, decision keys, status dots,
 *  hints, path chips and summary bars. Colors live in styles.css (.dec-*, .tc-*). */
import type { ComponentType, ReactNode } from "react";
import type { Decision, Thread, WorkItem } from "../api";
import { DECISIONS, GROUP_LABEL, decisionKey, decisionLabel, excerpt } from "../lib";
import {
  ArrowRightIcon, CheckGlyph, ChevronDownIcon, ChevronRightIcon, CommentIcon, DashGlyph, LightbulbIcon, ListGlyph,
  ReplyGlyph, ShieldGlyph, SparkleIcon, StaleGlyph, TicketGlyph,
} from "./Icons";

/** A hint: pale yellow, dashed, with a lightbulb. Only for hints. */
export function Hint({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div role="note" className={`hint ${className}`}>
      <LightbulbIcon className="hint-icon" />
      <span className="hint-text">{children}</span>
    </div>
  );
}

/** A small copy of a pill from the step bar, for hints that name a step. */
export function MiniStep({ label, icon }: { label: string; icon?: ReactNode }) {
  return <span className="mini-step">{icon}{label}</span>;
}

/** A decision's letter key in its color. `suggested`: outlined with a tint; `chosen`: filled. */
export function DecisionKey({ decision, look = "suggested", className = "" }: {
  decision: Decision; look?: "suggested" | "chosen" | "plain"; className?: string;
}) {
  return <span className={`dec-key dec-${decision} ${look} ${className}`} aria-hidden="true">{decisionKey(decision)}</span>;
}

/** "Claude's suggestion" tag for a decision button. */
export function SuggestedTag() {
  return <span className="suggested-tag"><SparkleIcon size={12} />Suggested</span>;
}

/** Claude's rationale: a tinted note with a sparkle. */
export function ClaudeNote({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="claude-note">
      <SparkleIcon className="claude-note-icon" />
      <span>{title && <strong>{title}. </strong>}{children}</span>
    </div>
  );
}

/** A person's initial in a colored circle; the color follows the login. */
export function Avatar({ login, size = 28 }: { login: string; size?: number }) {
  let h = 0;
  for (const c of login) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (
    <span className={`avatar-i av-${Math.abs(h) % 6}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }} aria-hidden="true">
      {(login[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** A file:line chip. The prefix every thread shares is dropped and the folders are
 *  dimmed; the full path is in the tooltip. */
export function PathChip({ path, line, prefix = "", plain = false }: { path: string; line?: number | null; prefix?: string; plain?: boolean }) {
  const rest = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path;
  const cut = rest.lastIndexOf("/") + 1;
  const full = `${path}${line ? `:${line}` : ""}`;
  return (
    <code className={`path-chip ${plain ? "plain" : ""}`} title={full}>
      <span className="path-dir">{rest.slice(0, cut)}</span>{rest.slice(cut)}{line ? `:${line}` : ""}
    </code>
  );
}

/** The line a thread is on: at the PR head, or where it was when it went stale. */
export const threadLine = (t: Thread) => t.line ?? t.original_line;

// Thread categories (Overview, Triage): stale, Claude's suggestion, or not suggested.

export type CategoryKey = "stale" | Decision | "none";

export const CATEGORY: Record<CategoryKey, { label: string; caption: string; detail: string; glyph: ComponentType<{ size?: number; className?: string }> }> = {
  stale: {
    label: "Stale", caption: "Code changed, still undecided", glyph: StaleGlyph,
    detail: "The code under these comments changed after they were written. That doesn't mean they were addressed; each still needs a decision.",
  },
  fix: { label: GROUP_LABEL.fix, caption: "Becomes a Plan item", glyph: ListGlyph, detail: "Clear requests for a code change. These become work items in Plan." },
  reply: { label: GROUP_LABEL.reply, caption: "Answered in a reply", glyph: ReplyGlyph, detail: "Answer in a reply; no code change expected." },
  push_back: { label: GROUP_LABEL.push_back, caption: "Reply explains why not", glyph: ShieldGlyph, detail: "The request may conflict with another comment or with the PR's goal." },
  defer: { label: GROUP_LABEL.defer, caption: "Follow-up ticket", glyph: TicketGlyph, detail: "Reasonable, but larger than this PR. Candidates for a follow-up ticket." },
  already_done: { label: GROUP_LABEL.already_done, caption: "Confirm, then resolve", glyph: CheckGlyph, detail: "{ai} thinks these are already handled. Confirm each one." },
  no_action: { label: GROUP_LABEL.no_action, caption: "Nothing posted", glyph: DashGlyph, detail: "Nothing to change or answer, such as your own notes for reviewers. Confirm in Triage and nothing is posted." },
  none: { label: "Not yet suggested", caption: "Waiting on {ai} or you", glyph: SparkleIcon, detail: "Ask {ai} on the Overview to suggest a decision for each, or decide them yourself in Triage." },
};

/** A category's header band: [chevron][count][label + visual line][action]. The full
 *  description is the tooltip. */
export function CategoryHeader({ cat, count, open, onToggle, action, ai, controls }: {
  cat: CategoryKey; count: number; open: boolean; onToggle: () => void; action?: ReactNode; ai: string; controls?: string;
}) {
  const c = CATEGORY[cat];
  const Glyph = c.glyph;
  return (
    <div className={`cat-head tc-${cat}`}>
      <button type="button" className="cat-toggle" onClick={onToggle} aria-expanded={open} aria-controls={controls}
        title={c.detail.replace("{ai}", ai)}>
        {open ? <ChevronDownIcon className="cat-chev" /> : <ChevronRightIcon className="cat-chev" />}
        <span className="cat-count">{count}</span>
        <span className="cat-text">
          <span className="cat-label"><span className="cat-dot" aria-hidden="true" />{c.label}</span>
          <span className="cat-line">
            <CommentIcon className="cat-line-from" />
            <ArrowRightIcon className="cat-line-arrow" />
            <Glyph className="cat-line-glyph" />
            <span>{c.caption.replace("{ai}", ai)}</span>
          </span>
        </span>
      </button>
      {action && <div className="cat-action">{action}</div>}
    </div>
  );
}

/** A thread as a card: avatar, comment, author · file:line, and Claude's note. */
export function ThreadCardRow({ thread, prefix, href, note, aside }: {
  thread: Thread; prefix: string; href?: string; note?: { title: string; text: string }; aside?: ReactNode;
}) {
  const first = thread.comments[0];
  const text = excerpt(first?.body ?? "", 240);
  const body = (
    <>
      <Avatar login={first?.author ?? "?"} />
      <span className="tcard-body">
        {text ? <span className="tcard-text">{text}</span> : <span className="tcard-text empty">No text in this comment</span>}
        <span className="tcard-meta">
          <span className="strong">{first?.author ?? "ghost"}</span>
          <span aria-hidden="true">·</span>
          <PathChip path={thread.path} line={threadLine(thread)} prefix={prefix} />
          {aside}
        </span>
        {note && <ClaudeNote title={note.title}>{note.text}</ClaudeNote>}
      </span>
    </>
  );
  return href ? <a className="tcard" href={href}>{body}</a> : <div className="tcard">{body}</div>;
}

/** A segmented bar plus a legend, e.g. suggested decisions. */
export function SegmentBar({ segments, label, legend = true, rest }: {
  segments: { key: string; label: string; n: number; className: string }[]; label: string; legend?: boolean;
  rest?: { label: string; n: number };
}) {
  const shown = segments.filter((s) => s.n > 0);
  return (
    <div className="seg-summary">
      <div className="seg-bar" role="img" aria-label={label}>
        {shown.map((s) => <span key={s.key} className={s.className} style={{ flexGrow: s.n }} />)}
        {rest && rest.n > 0 && <span className="seg-rest" style={{ flexGrow: rest.n }} />}
      </div>
      {legend && (
        <div className="seg-legend" aria-hidden="true">
          {shown.map((s) => (
            <span key={s.key} className={s.className}><span className="seg-swatch" />{s.label}<b>{s.n}</b></span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Decision counts as bar segments. */
export function decisionSegments(counts: Map<Decision, number>, order: Decision[]) {
  return order.map((d) => ({ key: d, label: decisionLabel(d), n: counts.get(d) ?? 0, className: `dec-seg dec-${d}` }));
}

// Work item status: three dots and a label.

export type Progress = { label: string; fill: 0 | 1 | 2 | 3; tone: "idle" | "busy" | "ok" | "bad" };

export function itemProgress(w: WorkItem): Progress {
  if (w.status === "committed") return { label: "Committed", fill: 3, tone: "ok" };
  if (w.status === "drafting") return { label: w.checks_running ? "Running checks" : "Agent drafting", fill: 1, tone: "busy" };
  if (w.status === "failed") return { label: "Draft failed", fill: 1, tone: "bad" };
  if (w.mode === "agent" && w.status === "ready") {
    return w.patch.trim() ? { label: "Patch ready to review", fill: 2, tone: "ok" } : { label: "No changes found", fill: 2, tone: "busy" };
  }
  return { label: "Not started", fill: 0, tone: "idle" };
}

export function StatusDots({ progress, label = true }: { progress: Progress; label?: boolean }) {
  return (
    <span className={`status st-${progress.tone}`} title={label ? undefined : progress.label}>
      <span className="status-dots" aria-hidden="true">
        {[1, 2, 3].map((n) => <span key={n} className={progress.fill >= n ? "on" : ""} />)}
      </span>
      {label ? progress.label : <span className="sr-only">{progress.label}</span>}
    </span>
  );
}

// On/off status (a connection, a setting): one dot and a label. Filled and coloured
// when it's on, has a problem or needs attention; hollow grey when it's off.

export type Health = { label: string; tone: "ok" | "warn" | "bad" | "busy" | "idle" };

export function StatusDot({ health, label = true }: { health: Health; label?: boolean }) {
  return (
    <span className={`status st-${health.tone}`} title={label ? undefined : health.label}>
      <span className="status-dot" aria-hidden="true" />
      {label ? health.label : <span className="sr-only">{health.label}</span>}
    </span>
  );
}

/** The decision buttons' letters, for legends. */
export const DECISION_KEYS_LEGEND = DECISIONS.map((d) => `${d.shortcut.toUpperCase()} ${d.label}`).join(" · ");
