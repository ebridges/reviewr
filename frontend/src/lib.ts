import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api, type Decision, type PRRef, type PRView, type PullRequest, type ReviewState, type Thread, type WorkItem } from "./api";

export const DECISIONS: { key: Decision; label: string; shortcut: string }[] = [
  { key: "fix", label: "Fix", shortcut: "f" },
  { key: "reply", label: "Reply only", shortcut: "r" },
  { key: "push_back", label: "Push back", shortcut: "p" },
  { key: "already_done", label: "Already done", shortcut: "a" },
  { key: "defer", label: "Defer", shortcut: "d" },
  { key: "no_action", label: "No action", shortcut: "n" },
];

export const decisionLabel = (d: Decision) => DECISIONS.find((x) => x.key === d)?.label ?? d;

export const GROUP_LABEL: Record<Decision, string> = {
  fix: "Code change requested",
  reply: "Questions",
  push_back: "Push back",
  already_done: "Already done",
  defer: "Out of scope",
  no_action: "No action needed",
};

// Routing: #/  #/settings[/<section>]  #/pr/owner/repo/123/triage[/<item>]  #/pr/owner/repo/123/merge[/resolve/<id>]
export interface Route {
  page: "prs" | "settings" | "overview" | "triage" | "plan" | "fix" | "respond" | "merge" | "ci";
  ref?: PRRef;
  arg?: string;
}

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "settings") return { page: "settings", arg: parts[1] };
  if (parts[0] === "pr" && parts.length >= 4) {
    const ref = { owner: parts[1], repo: parts[2], number: Number(parts[3]) };
    const page = (parts[4] ?? "overview") as Route["page"];
    return { page, ref, arg: parts.slice(5).join("/") || undefined };
  }
  return { page: "prs" };
}

export const prHref = (r: PRRef, page = "overview", arg?: string) =>
  `#/pr/${r.owner}/${r.repo}/${r.number}/${page}${arg ? `/${arg}` : ""}`;

export function useRoute(): Route {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parseRoute(hash);
}

/** The PR and its review state, with a helper to apply state returned by a mutation.
 *  Polls every 3 seconds while an agent is drafting, to pick up its result. */
export function usePR(ref: PRRef, enabled = true) {
  const qc = useQueryClient();
  const key = ["pr", ref.owner, ref.repo, ref.number];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.pr(ref),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.state.plan.some((w) => w.status === "drafting" || w.checks_running || w.proposed_fix?.status === "running") ? 3000 : false,
  });
  const setState = (state: ReviewState) =>
    qc.setQueryData<PRView>(key, (old) => (old ? { ...old, state } : old));
  const refresh = async () => qc.setQueryData(key, await api.pr(ref, true));
  return { ...q, setState, refresh };
}

/** Markdown and inline HTML reduced to readable plain text, for titles and excerpts.
 *  Image badges keep their label: `![P1 Badge](…)` becomes "P1 ·". */
export function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*?)(?: badge)?\]\([^)]*\)/gi, (_, alt: string) => (alt ? `${alt} · ` : ""))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|\*|_|`|~~)/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function excerpt(md: string, max = 160): string {
  const text = plainText(md).replace(/\s+/g, " ");
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

export function threadTitle(t: Thread, state?: ReviewState): string {
  const s = state?.suggestions[t.id];
  if (s) return s.title;
  const line = plainText(t.comments[0]?.body ?? "").split("\n").find((l) => l.trim()) ?? "(empty comment)";
  return excerpt(line, 90);
}

export const where = (t: Thread) => `${t.path}:${t.line ?? t.original_line ?? "?"}`;

export function storageGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function storageSet(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

/** The editor files open in, chosen in Settings → Editors. */
export function useEditor(): string {
  const q = useQuery({ queryKey: ["config"], queryFn: api.config, staleTime: 60_000 });
  return q.data?.default_editor ?? "vscode";
}

/** "Claude" or "Codex": whichever AI is chosen in Settings → AI. */
export function useAIName(): string {
  const q = useQuery({ queryKey: ["ai"], queryFn: api.ai, staleTime: 60_000 });
  return q.data?.provider === "codex" ? "Codex" : "Claude";
}

/** The decisions in the order the summary bar and legends list them. */
export const DECISION_ORDER: Decision[] = ["fix", "already_done", "reply", "no_action", "push_back", "defer"];

export const decisionKey = (d: Decision) => DECISIONS.find((x) => x.key === d)!.shortcut.toUpperCase();

/** What happens next for each decision, as a short chain of steps. */
export const DECISION_STEPS: Record<Decision, string[]> = {
  fix: ["Work item in Plan", "Commit linked in reply", "Thread resolved"],
  already_done: ["Reply points at current code", "Thread resolved"],
  reply: ["Reply drafted", "Posted in Respond", "No code change"],
  push_back: ["Reply explains why not", "Reviewer decides"],
  defer: ["Follow-up issue", "Reply names it", "Thread stays open"],
  no_action: ["Nothing sent"],
};

/** The directory prefix every path shares, minus its last folder (so "tfa_me/" stays
 *  visible when all threads are in one integration): "homeassistant/components/". */
export function commonPrefix(paths: string[]): string {
  if (!paths.length) return "";
  const dirs = paths.map((p) => p.split("/").slice(0, -1));
  const first = dirs[0];
  let n = 0;
  while (n < first.length && dirs.every((d) => d[n] === first[n])) n++;
  n = Math.max(0, n - 1);
  return n ? first.slice(0, n).join("/") + "/" : "";
}

/** The shared prefix of the PR's thread paths, for PathChip. */
export function usePathPrefix(threads: Thread[]): string {
  return useMemo(() => commonPrefix(threads.map((t) => t.path)), [threads]);
}

/** "3:29 PM", for "suggested at". */
export const shortTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;


/** This round's work items: those committed and posted in an earlier review are history. */
export const currentPlan = (state: ReviewState): WorkItem[] => state.plan.filter((w) => !w.submitted);

/** Fix threads with no work item this round. One already fixed in an earlier review counts
 *  only if you decided it again since. Mirrors ReviewState.unplanned_fix_ids. */
export function unplannedFixIds(pr: PullRequest, state: ReviewState): string[] {
  const current = new Set(currentPlan(state).flatMap((w) => w.thread_ids));
  const earlier = new Set(state.plan.filter((w) => w.submitted).flatMap((w) => w.thread_ids));
  const last = state.submissions?.at(-1)?.submitted_at;
  return pr.threads.filter((t) => !t.is_resolved && state.decisions[t.id]?.decision === "fix").map((t) => t.id)
    .filter((id) => !current.has(id) && (!earlier.has(id) || (!!last && state.decisions[id].decided_at > last)));
}
