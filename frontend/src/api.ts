// Types mirror backend/reviewr/models.py, state.py and submit.py.
import type { ProposedFixData } from "./components/ProposedFix";

export interface PRRef { owner: string; repo: string; number: number }

export interface Comment { id: string; author: string; body: string; created_at: string; url: string }

export interface Thread {
  id: string;
  path: string;
  line: number | null;
  original_line: number | null;
  start_line: number | null;
  is_resolved: boolean;
  is_outdated: boolean; // shown as "stale"
  original_commit: string | null;
  diff_hunk: string;
  comments: Comment[];
}

export interface ReviewerStatus { login: string; user_id: string | null; state: string }

export interface PullRequest {
  ref: PRRef;
  title: string;
  url: string;
  author: string;
  base_ref: string;
  head_ref: string;
  head_oid: string;
  changed_files: number;
  threads: Thread[];
  reviewers: ReviewerStatus[];
  fetched_at: string;
}

export interface PRSummary {
  ref: PRRef;
  node_id: string;
  title: string;
  url: string;
  is_draft: boolean;
  updated_at: string;
  head_ref: string;
  changed_files: number;
  review_decision: string | null;
  open_threads: number;
  ci: string | null;
}

export type Decision = "fix" | "reply" | "push_back" | "already_done" | "defer" | "no_action";
export type StaleVerdict = "addressed" | "not_addressed" | "unclear";

export interface Suggestion {
  thread_id: string;
  title: string;
  decision: Decision;
  reason: string;
  similar: string[];
  stale_verdict: StaleVerdict | null;
}

export interface ThreadDecision { decision: Decision; note: string; reply: string; resolve: boolean; decided_at: string; posted_reply?: string | null }

export interface SubmittedCommit { sha: string; title: string; threads: number }
export interface SubmittedReview {
  submitted_at: string; review_url: string; branch: string; pushed: number; replies: number; resolved: number;
  by_decision: Record<string, number>; rerequested: string[]; commits: SubmittedCommit[]; summary: string;
}
export interface SubmittedPR { ref: PRRef; title: string; url: string; head_ref: string; last: SubmittedReview; reviews: number }

export interface ThreadCheck { addressed: boolean; note: string }

export interface WorkItem {
  id: number;
  submitted?: boolean; // committed and posted in an earlier review
  title: string;
  thread_ids: string[];
  mode: "agent" | "me";
  status: "pending" | "drafting" | "ready" | "failed" | "committed";
  patch: string;
  checks: Record<string, ThreadCheck>;
  commit_sha: string | null;
  edit_conflicts: string[];
  error: string | null;
  agent_log: string;
  /** The agent's final "what I changed" reply; agent_log also has its narration while working. */
  agent_summary?: string;
  /** What the agent wasn't sure about or couldn't check: shown on Fix, never committed. */
  agent_notes?: string;
  /** Set by "Adjust in editor": the agent's draft that went into your checkout, to go back to. */
  adjusted_from?: { patch: string } | null;
  instruction: string;
  prompt: string | null;
  /** The prompt the current patch was drafted from; null without a patch, or for older items. */
  drafted_prompt: string | null;
  drafted_inputs: Record<string, unknown> | null;
  check_report: CheckReport | null;
  checks_running: boolean;
  proposed_fix: ProposedFixData | null;
}

export interface CheckRun {
  name: string;
  kind: "lint" | "test";
  status: "passed" | "failed" | "skipped" | "error";
  reason: string;
  command: string;
  files: string[];
  tests: string[];
  output: string;
  duration_s: number;
  /** How the tests were chosen, e.g. "3 tests run the changed lines". */
  selection?: string;
  /** Changed lines no test runs, of those considered (tests chosen by line). */
  uncovered_lines?: number;
  changed_lines?: number;
}

export interface CheckReport { ran_at: string; scope: string[]; runs: CheckRun[] }

export type IssueTrackerId = "jira" | "github";
/** A follow-up issue filed for deferred threads (ReviewState.jira_issues, named from when Jira was the only tracker). */
export interface JiraIssue { key: string; url: string; thread_ids: string[]; tracker?: IssueTrackerId }

export interface CleanupItem { path: string; label?: string; size_mb?: number; reason: string; pr?: string }
export interface CleanupView {
  plan: {
    envs_remove: CleanupItem[];
    envs_keep: CleanupItem[];
    worktrees_remove: CleanupItem[];
    worktrees_keep: CleanupItem[];
    open_prs: string[];
    unknown_prs: string[];
    /** "owner/repo#1: why": PRs whose clone couldn't be read; nothing of theirs is removed. */
    skipped?: string[];
  };
  remove_mb: number;
  keep_mb: number;
}

export interface AIStatus { provider: "claude" | "codex"; claude_ready: boolean; codex_ready: boolean; codex_status: string | null }

export interface WorkStatus {
  path: string | null;
  branch: string | null;
  expected_branch?: string;
  created_by_reviewr: boolean;
  ahead?: number;
  behind?: number;
  uncommitted?: string[];
}

export interface EnvStatus {
  name: string; key: string; status: "ready" | "missing" | "installing" | "failed"; path: string; log_tail: string;
  /** Another PR with the same lockfiles has used this install too. */
  shared?: boolean;
}

export interface ReviewState {
  suggestions: Record<string, Suggestion>;
  suggested_at: string | null;
  decisions: Record<string, ThreadDecision>;
  plan: WorkItem[];
  jira_issues: JiraIssue[];
  summary: string | null;
  submitted_at: string | null;
  submissions: SubmittedReview[];
}

export interface PRView { pr: PullRequest; state: ReviewState }

export interface StaleTrace {
  status: "unchanged" | "moved" | "edited" | "deleted" | "unknown";
  original_commit: string | null;
  original_path: string;
  original_line: number | null;
  current_path: string | null;
  current_line: number | null;
  commits: { sha: string; subject: string }[];
  original_snippet: string;
  current_snippet: string;
  snippet_start_original: number;
  snippet_start_current: number;
  /** The hunk since the comment that changed the commented line, from its @@ header. */
  diff: string;
}

export interface Submission {
  branch: string;
  commits_to_push: number;
  summary: string;
  replies: { thread_id: string; decision: string; body: string; resolve: boolean }[];
  missing_replies: string[];
  rerequest: string[];
}

// Settings (backend/reviewr/config.py): the whole configuration, edited on the Settings page.
export interface CheckConfigData {
  name: string; kind: "lint" | "test"; match: string[]; cwd: string; run: string[];
  discover: string | string[] | null; timeout: number; max_tests: number;
}
export interface EnvConfigData {
  name: string; files: string[]; install: string[][]; provides: Record<string, string>;
  seed: string[]; install_seeded: string[][] | null; timeout: number;
}
export interface RepoConfigData {
  path: string; envs: EnvConfigData[]; path_prepend: string[]; exclude_tests: string[];
  checks: CheckConfigData[]; toolchain: Record<string, string>; guidance: Record<string, string>;
}
export interface ConfigData {
  default_editor: string;
  editors: Record<string, string[]>;
  workspace_dir: string;
  repos: Record<string, RepoConfigData>;
  llm: { model: string; effort: string };
  ai: { provider: "claude" | "codex"; codex_model: string | null; claude_auth: "ant" | "api_key" };
  jira: { base_url: string; project: string; issue_type: string; email: string | null } | null;
  github_issues: { repo: string | null; labels: string[] } | null;
  issue_tracker: IssueTrackerId | null;
  guidance: Record<string, string>;
  data_dir: string;
}
export type SecretName = "anthropic_api_key" | "jira_api_token";

export interface Settings {
  config: ConfigData;
  secrets: Record<SecretName, boolean>;
  claude: { method: "ant" | "api_key"; ready: boolean; detail: string; ant_installed: boolean; ant_profiles: string[]; login_running: boolean };
  codex: { installed: boolean; status: string | null };
  github: string | null;
  github_login: string | null;
  rate_limit: { cost: number; remaining: number; reset_at: string } | null;
  jira: { configured: boolean; base_url?: string; project?: string; issue_type?: string; user?: string; error?: string };
  guidance: Record<string, { label: string; builtin: string }>;
  settings_path: string;
  /** Whether each editor's command is on PATH. */
  editors_found: Record<string, boolean>;
}

// Workspace setup (backend/reviewr/workspace.py)
export type SetupStepStatus = "pending" | "running" | "done" | "skipped" | "warning" | "failed";
export interface SetupStep { id: string; title: string; status: SetupStepStatus; detail: string; log: string }
export interface SetupSession {
  slug: string; number: number; status: "running" | "done" | "failed";
  started_at: string; finished_at: string | null; error: string | null; steps: SetupStep[];
}
export interface SetupView { needed: string | null; running: boolean; workspace_dir: string; session: SetupSession | null }

export interface AppConfig {
  editors: string[]; default_editor: string; model: string; jira_project: string | null;
  /** Trackers Plan can file in, the chosen one first. `target`: the Jira project, or the GitHub repository (null: the PR's own). */
  issue_trackers: { id: IssueTrackerId; label: string; target: string | null }[];
}

export function parsePrRef(text: string): PRRef | null {
  const m =
    text.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/) ??
    text.trim().match(/^([^/\s]+)\/([^#\s]+)#(\d+)$/);
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
}

// Update from main (backend/reviewr/merge.py)
export type ConflictCategory = "auto" | "input" | "propose";
export type ConflictOption = "ours" | "theirs" | "ours_then_theirs" | "theirs_then_ours" | "proposal" | "custom" | "delete";
export type ConflictKind = "text" | "deleted_in_pr" | "deleted_in_main" | "binary" | "lockfile";

export interface MergeCommit { sha: string; author: string; subject: string }

export interface Conflict {
  id: string;
  path: string;
  index: number;
  kind: ConflictKind;
  ours: string | null;
  base: string | null;
  theirs: string | null;
  before: string;
  after: string;
  start_line: number | null;
  category: ConflictCategory | null;
  title: string;
  reason: string;
  recommended: ConflictOption | null;
  proposal: string | null;
  source: "rule" | "ai" | null;
  ai_name: string | null;
  choice: ConflictOption | null;
  custom: string | null;
  resolved: boolean;
}

export interface MergeFile {
  path: string;
  kind: ConflictKind;
  conflict_ids: string[];
  pr_commits: MergeCommit[];
  main_commits: MergeCommit[];
}

export interface MergeFix {
  status: "running" | "ready" | "failed" | "applied";
  failure: string;
  label: string;
  ai_name: string;
  diff: string;
  summary: string;
  error: string | null;
}

export interface MergeSession {
  base_ref: string;
  base_sha: string;
  head_sha: string;
  head_ref: string;
  started_at: string;
  status: "analyzing" | "ready" | "committed" | "failed";
  error: string | null;
  files: MergeFile[];
  conflicts: Record<string, Conflict>;
  clean_files: string[];
  commits: MergeCommit[];
  commit_count: number;
  commit_sha: string | null;
  hook_fixes: string[];
  pushed: boolean;
  check_report: CheckReport | null;
  checks_running: boolean;
  fix: MergeFix | null;
  fixed_paths: string[];
}

export interface MergeView { session: MergeSession | null; options: Record<string, ConflictOption[]> }

export interface RemoteStatus {
  ahead: number;
  behind: number;
  conflicted_files: string[];
  commits: MergeCommit[];
  fetch_error: string | null;
}

export interface MergePreview {
  base_ref: string;
  base_sha: string;
  head_sha: string;
  behind: number;
  fetch_error: string | null;
  conflicted_files: string[];
  changed_files: number;
  commits: MergeCommit[];
}

// Fix CI (backend/reviewr/ci.py)
export type CICategory = "fix" | "rerun" | "unrelated";
export interface CIAnnotation { path: string; line: number | null; level: string; message: string }
export interface CIFailure {
  id: string;
  name: string;
  workflow: string | null;
  conclusion: string;
  url: string | null;
  required: boolean;
  job_id: number | null;
  annotations: CIAnnotation[];
  excerpt: string;
  category: CICategory | null;
  title: string;
  reason: string;
  files: string[];
  ai_name: string | null;
  status: "open" | "fixed" | "rerun" | "dismissed";
  fix: ProposedFixData | null;
  commit_sha: string | null;
  edit_conflicts: string[];
}
export interface CISession {
  head_sha: string;
  started_at: string;
  status: "analyzing" | "ready";
  error: string | null;
  failures: Record<string, CIFailure>;
  order: string[];
  pushed: boolean;
}
export interface CIStatus {
  head_sha: string;
  state: string | null;
  failures: Pick<CIFailure, "id" | "name" | "workflow" | "conclusion" | "url" | "required">[];
}

export const refKey = (r: PRRef) => `${r.owner}/${r.repo}#${r.number}`;
const base = (r: PRRef) => `/api/prs/${r.owner}/${r.repo}/${r.number}`;

/** An error from the backend. `detail` is the structured detail when the backend sent
 *  one (e.g. EditsConflict); `message` is always readable text. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly detail: unknown) {
    super(message);
  }
}

/** Committing a fix would leave conflict markers in files you have uncommitted edits in
 *  (backend: git.EditsWouldConflict). `files` maps each file to the conflicting lines. */
export interface EditsConflict {
  code: "edits_conflict";
  message: string;
  worktree: string;
  files: Record<string, string>;
}

export function editsConflict(err: unknown): EditsConflict | null {
  const d = err instanceof ApiError ? err.detail : null;
  return d && typeof d === "object" && (d as { code?: string }).code === "edits_conflict" ? (d as EditsConflict) : null;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const d = body.detail;
    const text = typeof d === "string" ? d : typeof d?.message === "string" ? d.message : d ? JSON.stringify(d) : "";
    throw new ApiError(text || `The server returned ${res.status} ${res.statusText}. Check the backend log.`, res.status, d);
  }
  return res.json();
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export interface PrereqCheck {
  id: "git" | "github" | "ai";
  label: string;
  ok: boolean;
  detail: string;
  /** A command that fixes it. */
  fix: string | null;
  /** The Settings section that fixes it. */
  settings: string | null;
}

export interface Prereqs {
  ready: boolean;
  checks: PrereqCheck[];
}

export const api = {
  prs: (which: "mine" | "review") => call<PRSummary[]>(`/api/prs?which=${which}`),
  submitted: () => call<SubmittedPR[]>("/api/submitted"),
  setStatus: (r: PRRef, nodeId: string, status: "draft" | "ready" | "closed") =>
    call<{ state: string; is_draft?: boolean }>(`${base(r)}/status`, send("POST", { node_id: nodeId, status })),
  pr: (r: PRRef, refresh = false) => call<PRView>(`${base(r)}?refresh=${refresh}`),
  suggest: (r: PRRef, force = false) => call<ReviewState>(`${base(r)}/suggest?force=${force}`, send("POST")),
  trace: (r: PRRef, threadId: string) => call<StaleTrace>(`${base(r)}/threads/${encodeURIComponent(threadId)}/trace`),
  /** Fetches the commit a stale comment was written on, then traces again. */
  traceFetch: (r: PRRef, threadId: string) =>
    call<StaleTrace>(`${base(r)}/threads/${encodeURIComponent(threadId)}/trace/fetch`, send("POST")),
  decide: (r: PRRef, threadIds: string[], decision: Decision, note?: string) =>
    call<ReviewState>(`${base(r)}/decisions`, send("PUT", { thread_ids: threadIds, decision, note })),
  clearDecisions: (r: PRRef, threadIds: string[]) =>
    call<ReviewState>(`${base(r)}/decisions/clear`, send("POST", { thread_ids: threadIds })),
  undecide: (r: PRRef, threadId: string) =>
    call<ReviewState>(`${base(r)}/decisions/${encodeURIComponent(threadId)}`, send("DELETE")),
  patchDecision: (r: PRRef, threadId: string, patch: Partial<Pick<ThreadDecision, "note" | "reply" | "resolve">>) =>
    call<ReviewState>(`${base(r)}/decisions/${encodeURIComponent(threadId)}`, send("PATCH", patch)),
  draftReplies: (r: PRRef, threadIds?: string[]) =>
    call<ReviewState>(`${base(r)}/replies/draft`, send("POST", { thread_ids: threadIds ?? null })),
  plan: (r: PRRef) => call<ReviewState>(`${base(r)}/plan`, send("POST")),
  /** The work items in this order: the order they're committed in. */
  planOrder: (r: PRRef, ids: number[]) => call<ReviewState>(`${base(r)}/plan/order`, send("PUT", { ids })),
  /** Merges work items into the first of them: one commit. */
  planMerge: (r: PRRef, ids: number[], title?: string) => call<ReviewState>(`${base(r)}/plan/merge`, send("POST", { ids, title })),
  itemPrompt: (r: PRRef, id: number) => call<{ prompt: string; default: string; edited: boolean; changes: string[] }>(`${base(r)}/plan/${id}/prompt`),
  patchItem: (r: PRRef, id: number, patch: { mode?: string; title?: string; instruction?: string; prompt?: string; reset_prompt?: boolean }) =>
    call<ReviewState>(`${base(r)}/plan/${id}`, send("PATCH", patch)),
  itemAlreadyDone: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/already-done`, send("POST")),
  draftAll: (r: PRRef) => call<ReviewState>(`${base(r)}/plan/draft-all`, send("POST")),
  draft: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/draft`, send("POST")),
  applyUncommitted: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/apply-uncommitted`, send("POST")),
  /** `discardEdits`: drop your uncommitted edits to the patch's files first (you chose the agent's version). */
  accept: (r: PRRef, id: number, message: string, allowConflicts = false, discardEdits = false) =>
    call<ReviewState>(`${base(r)}/plan/${id}/accept`, send("POST", { message, allow_conflicts: allowConflicts, discard_edits: discardEdits })),
  /** Writes the agent's patch into your checkout as uncommitted edits; the item becomes yours. */
  adjust: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/adjust`, send("POST")),
  /** Undo "Adjust in editor"; 409 code "cant_unadjust" if you've edited those lines since. */
  unadjust: (r: PRRef, id: number, opts: { keepFiles?: boolean; discardEdits?: boolean } = {}) =>
    call<ReviewState>(`${base(r)}/plan/${id}/unadjust`, send("POST", { keep_files: !!opts.keepFiles, discard_edits: !!opts.discardEdits })),
  runChecks: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/checks`, send("POST")),
  createIssue: (r: PRRef, tracker: IssueTrackerId, threadIds?: string[]) =>
    call<ReviewState>(`${base(r)}/issue`, send("POST", { tracker, thread_ids: threadIds ?? null })),
  config: () => call<AppConfig>("/api/config"),
  setEditor: (editor: string) => call<AppConfig>("/api/config/editor", send("PUT", { editor })),
  ai: () => call<AIStatus>("/api/ai"),
  setAI: (provider: "claude" | "codex") => call<AIStatus>("/api/ai", send("PUT", { provider })),
  cleanupPlan: () => call<CleanupView>("/api/cleanup"),
  cleanup: () => call<{ done: string[]; freed_mb: number }>("/api/cleanup", send("POST", { confirm: true })),
  envs: (r: PRRef) => call<EnvStatus[]>(`${base(r)}/envs`),
  /** Starts installs in the background; with `name`, only that one (e.g. a retry). */
  installEnvs: (r: PRRef, name?: string) =>
    call<EnvStatus[]>(`${base(r)}/envs/install${name ? `?name=${encodeURIComponent(name)}` : ""}`, send("POST")),
  work: (r: PRRef) => call<WorkStatus>(`${base(r)}/work`),
  /** Checks out the PR branch without opening an editor, and starts its installs. */
  checkout: (r: PRRef) => call<WorkStatus>(`${base(r)}/work/checkout`, send("POST")),
  reveal: (r: PRRef) => call<{ path: string }>(`${base(r)}/work/reveal`, send("POST")),
  workDiff: (r: PRRef) => call<{ diff: string; worktree: string }>(`${base(r)}/work/diff`),
  ownFix: (r: PRRef, id: number, failure: string, label: string) =>
    call<ReviewState>(`${base(r)}/plan/${id}/fix`, send("POST", { failure, label })),
  ownFixApply: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/fix/apply`, send("POST")),
  ownFixDiscard: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/fix`, send("DELETE")),
  check: (r: PRRef, id: number) => call<ReviewState>(`${base(r)}/plan/${id}/check`, send("POST")),
  commitOwn: (r: PRRef, id: number, message: string, paths: string[]) =>
    call<ReviewState>(`${base(r)}/plan/${id}/commit`, send("POST", { message, paths })),
  submission: (r: PRRef) => call<Submission>(`${base(r)}/submission`),
  setSummary: (r: PRRef, summary: string) => call<ReviewState>(`${base(r)}/summary`, send("PUT", { summary })),
  submit: (r: PRRef) => call<{ done: string[] }>(`${base(r)}/submit`, send("POST", { confirm: true })),
  open: (r: PRRef, opts: { path?: string; line?: number | null; editor: string }) =>
    call<{ argv: string[] }>(`${base(r)}/open`, send("POST", opts)),
  settings: () => call<Settings>("/api/settings"),
  revealLocation: (location: "workspace" | "storage" | "settings") =>
    call<{ path: string }>("/api/settings/reveal", send("POST", { location })),
  saveConfig: (cfg: ConfigData) => call<Settings>("/api/settings/config", send("PUT", cfg)),
  setSecret: (name: SecretName, value: string) => call<Settings>(`/api/settings/secrets/${name}`, send("PUT", { value })),
  deleteSecret: (name: SecretName) => call<Settings>(`/api/settings/secrets/${name}`, send("DELETE")),
  claudeLogin: () => call<Settings["claude"]>("/api/settings/claude/login", send("POST")),
  /** What's still needed before a PR can be opened: git, GitHub and an AI provider. */
  prereqs: () => call<Prereqs>("/api/setup"),
  setup: (r: PRRef) => call<SetupView>(`${base(r)}/setup`),
  startSetup: (r: PRRef) => call<SetupView>(`${base(r)}/setup`, send("POST")),
  mergeRemote: (r: PRRef) => call<RemoteStatus>(`${base(r)}/merge/remote`),
  mergeRemoteSync: (r: PRRef) => call<RemoteStatus>(`${base(r)}/merge/remote/sync`, send("POST", { confirm: true })),
  ciStatus: (r: PRRef, fresh = false) => call<CIStatus>(`${base(r)}/ci/status?fresh=${fresh}`),
  ci: (r: PRRef) => call<{ session: CISession | null }>(`${base(r)}/ci`),
  ciStart: (r: PRRef) => call<{ session: CISession | null }>(`${base(r)}/ci/start`, send("POST")),
  ciReanalyze: (r: PRRef) => call<{ session: CISession | null }>(`${base(r)}/ci/reanalyze`, send("POST")),
  ciPatch: (r: PRRef, id: string, patch: { category?: CICategory; status?: "open" | "fixed" | "dismissed" }) =>
    call<{ session: CISession | null }>(`${base(r)}/ci/failures/${encodeURIComponent(id)}`, send("PATCH", patch)),
  ciFix: (r: PRRef, id: string) => call<{ session: CISession | null }>(`${base(r)}/ci/failures/${encodeURIComponent(id)}/fix`, send("POST")),
  ciFixApply: (r: PRRef, id: string, allowConflicts = false) =>
    call<{ session: CISession | null }>(`${base(r)}/ci/failures/${encodeURIComponent(id)}/fix/apply`, send("POST", { allow_conflicts: allowConflicts })),
  ciFixDiscard: (r: PRRef, id: string) =>
    call<{ session: CISession | null }>(`${base(r)}/ci/failures/${encodeURIComponent(id)}/fix`, send("DELETE")),
  ciRerun: (r: PRRef, id: string) =>
    call<{ session: CISession | null }>(`${base(r)}/ci/failures/${encodeURIComponent(id)}/rerun`, send("POST", { confirm: true })),
  ciPush: (r: PRRef) => call<{ session: CISession | null }>(`${base(r)}/ci/push`, send("POST", { confirm: true })),
  ciDiscard: (r: PRRef) => call<{ session: CISession | null }>(`${base(r)}/ci`, send("DELETE")),
  mergePreview: (r: PRRef) => call<MergePreview>(`${base(r)}/merge/preview`),
  merge: (r: PRRef) => call<MergeView>(`${base(r)}/merge`),
  mergeStart: (r: PRRef) => call<MergeView>(`${base(r)}/merge/start`, send("POST")),
  mergeReanalyze: (r: PRRef) => call<MergeView>(`${base(r)}/merge/reanalyze`, send("POST")),
  mergePatch: (r: PRRef, id: string, patch: { category?: ConflictCategory; choice?: ConflictOption; custom?: string; resolved?: boolean }) =>
    call<MergeView>(`${base(r)}/merge/conflicts/${encodeURIComponent(id)}`, send("PATCH", patch)),
  mergeAccept: (r: PRRef, ids: string[]) => call<MergeView>(`${base(r)}/merge/accept`, send("POST", { conflict_ids: ids })),
  mergePropose: (r: PRRef, id: string, instruction: string) =>
    call<MergeView>(`${base(r)}/merge/conflicts/${encodeURIComponent(id)}/propose`, send("POST", { instruction })),
  mergeDiff: (r: PRRef, path: string) => call<{ diff: string }>(`${base(r)}/merge/diff?path=${encodeURIComponent(path)}`),
  mergeChecks: (r: PRRef) => call<MergeView>(`${base(r)}/merge/checks`, send("POST")),
  mergeFix: (r: PRRef, failure: string, label: string) => call<MergeView>(`${base(r)}/merge/fix`, send("POST", { failure, label })),
  mergeFixApply: (r: PRRef) => call<MergeView>(`${base(r)}/merge/fix/apply`, send("POST")),
  mergeFixDiscard: (r: PRRef) => call<MergeView>(`${base(r)}/merge/fix`, send("DELETE")),
  mergeCommit: (r: PRRef, message: string) => call<MergeView>(`${base(r)}/merge/commit`, send("POST", { message })),
  mergePush: (r: PRRef) => call<MergeView>(`${base(r)}/merge/push`, send("POST", { confirm: true })),
  mergeDiscard: (r: PRRef) => call<MergeView>(`${base(r)}/merge`, send("DELETE")),
};
