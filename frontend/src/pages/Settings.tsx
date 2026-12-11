import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type AIStatus, type AppConfig, type ConfigData, type RepoConfigData, type SecretName, type Settings as SettingsData } from "../api";
import { ProviderIcon } from "../components/AIIcons";
import { BrandIcon, EditorIcon, editorLabel } from "../components/Brand";
import {
  ArrowRightIcon, CheckIcon, ExternalIcon, FolderIcon, LockIcon, PackageIcon, PlusIcon, SettingsFileIcon, SparkleIcon,
  TicketGlyph,
} from "../components/Icons";
import { StorageCheck } from "../components/StoragePanel";
import { Hint, MiniStep, StatusDot, type Health } from "../components/Visual";

const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const WORKSPACE = "${WORKSPACE}";
// RepoConfig.exclude_tests's default in backend/reviewr/config.py, for a repo added here.
const DEFAULT_EXCLUDE_TESTS = ["*e2e*", "*playwright*", "*cypress*"];

/** argv list <-> one line, with double quotes around arguments that contain spaces. */
const argvText = (argv: string[]) => argv.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
const parseArgv = (text: string) => (text.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"(.*)"$/, "$1"));
const lines = (list: string[]) => list.join("\n");
const parseLines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

// Each connection or option is on or off, so its status is one dot: green when it
// works, amber when it needs you, red when it's broken, hollow when it's off.
const OK = (label: string): Health => ({ label, tone: "ok" });
const WARN = (label: string): Health => ({ label, tone: "warn" });
const BAD = (label: string): Health => ({ label, tone: "bad" });
const IDLE = (label: string): Health => ({ label, tone: "idle" });
const BUSY = (label: string): Health => ({ label, tone: "busy" });

const SECTIONS = [
  { id: "ai", title: "AI" },
  { id: "editors", title: "Editors" },
  { id: "version-control", title: "Version control" },
  { id: "issue-tracking", title: "Issue tracking" },
  { id: "guidance", title: "Guidance" },
  { id: "locations", title: "Locations" },
  { id: "repositories", title: "Repositories" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export function Settings({ section }: { section?: string } = {}) {
  const qc = useQueryClient();
  const s = useQuery({
    queryKey: ["settings"],
    queryFn: api.settings,
    // While `ant auth login` waits for the browser, check every two seconds.
    refetchInterval: (q) => (q.state.data?.claude.login_running ? 2000 : false),
  });
  const ai = useQuery({ queryKey: ["ai"], queryFn: api.ai });
  const d = s.data;
  // #/settings/<section> (from the PR list's "Get started" card) opens on that section.
  const loaded = !!d;
  useEffect(() => {
    if (loaded && section) document.getElementById(section)?.scrollIntoView({ block: "start" });
  }, [loaded, section]);

  // Fields are kept in a draft and saved together. Choices (which AI, which editor)
  // apply at once.
  const [draft, setDraft] = useState<ConfigData | null>(null);
  // The config the draft was copied from, to tell the user's edits from changes made
  // elsewhere (the header switches, the workspace drawer adding a repo).
  const [base, setBase] = useState<ConfigData | null>(null);
  const config = d?.config;
  // Follow the saved config while there are no unsaved edits.
  useEffect(() => {
    if (config && config !== base && (!draft || !base || JSON.stringify(draft) === JSON.stringify(base))) {
      setDraft(structuredClone(config)); setBase(config);
    }
  }, [config, base, draft]);
  const dirty = useMemo(() => !!base && !!draft && JSON.stringify(base) !== JSON.stringify(draft), [base, draft]);
  const edit = (change: (c: ConfigData) => void) => setDraft((c) => { if (!c) return c; const n = structuredClone(c); change(n); return n; });

  // Save only what the user changed, on top of the latest config, so changes made
  // elsewhere while the page was open aren't undone. Which AI and which editor have
  // their own endpoints, so take them from those, not from the draft.
  const toSave = (): ConfigData => {
    const latest = qc.getQueryData<SettingsData>(["settings"])?.config ?? base!;
    const out: ConfigData = { ...latest, repos: { ...latest.repos } };
    for (const k of Object.keys(draft!) as (keyof ConfigData)[]) {
      if (k !== "repos" && JSON.stringify(draft![k]) !== JSON.stringify(base![k])) (out as unknown as Record<string, unknown>)[k] = draft![k];
    }
    for (const name of new Set([...Object.keys(base!.repos), ...Object.keys(draft!.repos)])) {
      if (JSON.stringify(draft!.repos[name]) === JSON.stringify(base!.repos[name])) continue;
      if (draft!.repos[name]) out.repos[name] = draft!.repos[name]; else delete out.repos[name];
    }
    const provider = qc.getQueryData<AIStatus>(["ai"])?.provider ?? latest.ai.provider;
    const editor = qc.getQueryData<AppConfig>(["config"])?.default_editor ?? latest.default_editor;
    return { ...out, default_editor: editor, ai: { ...out.ai, provider } };
  };

  // Saving or removing a secret refreshes the status but leaves unsaved edits alone.
  const onSecretSaved = (r: SettingsData) => {
    qc.setQueryData(["settings"], r);
    qc.invalidateQueries({ queryKey: ["ai"] }); qc.invalidateQueries({ queryKey: ["config"] });
  };
  const onSaved = (r: SettingsData) => { onSecretSaved(r); setDraft(structuredClone(r.config)); setBase(r.config); };
  const save = useMutation({ mutationFn: () => api.saveConfig(toSave()), onSuccess: onSaved });
  // The backend rejects a Jira setup without a site or project, so don't offer to save one.
  const invalid = draft?.jira && (!draft.jira.base_url.trim() || !draft.jira.project.trim()) ? "Jira needs a site and a project key." : null;
  const chooseAI = useMutation({ mutationFn: api.setAI, onSuccess: (r) => { qc.setQueryData(["ai"], r); qc.invalidateQueries({ queryKey: ["settings"] }); } });
  const chooseEditor = useMutation({
    mutationFn: api.setEditor,
    onSuccess: (r) => {
      qc.setQueryData(["config"], r);
      qc.setQueryData<SettingsData>(["settings"], (old) => old && { ...old, config: { ...old.config, default_editor: r.default_editor } });
    },
  });
  const login = useMutation({ mutationFn: api.claudeLogin, onSuccess: () => qc.invalidateQueries({ queryKey: ["settings"] }) });

  if (!d || !draft) {
    return <main className="page narrow">{s.error ? <div className="banner error">{(s.error as Error).message}</div> : <p className="muted">Loading settings…</p>}</main>;
  }

  const provider = ai.data?.provider ?? d.config.ai.provider;
  const savedEditors = d.config.editors;
  const repos = Object.entries(draft.repos).sort(([a], [b]) => a.localeCompare(b));
  const guided = Object.values(draft.guidance).filter((g) => g.trim()).length;
  const jiraHealth: Health = !d.jira.configured ? IDLE("Not set up") : d.jira.user ? OK(`Signed in as ${d.jira.user}`) : BAD("Can't connect");
  const claudeHealth: Health = login.isPending || d.claude.login_running ? BUSY("Waiting for the browser") : d.claude.ready ? OK(d.claude.detail) : BAD(d.claude.detail);
  const codexHealth: Health = !d.codex.installed ? IDLE("Not installed") : d.codex.status ? OK(d.codex.status) : WARN("Not signed in");
  const githubHealth: Health = d.github ? OK(`Signed in${d.github_login ? ` as ${d.github_login}` : ""} · ${d.github}`) : BAD("Not signed in");

  // The contents panel: a status dot for sections that connect to something, and a
  // plain note for the rest, which have nothing to be on or off.
  const overview: Record<SectionId, Health | string> = {
    ai: provider === "codex" ? (ai.data?.codex_ready ? OK("Codex") : BAD("Codex")) : (ai.data?.claude_ready ?? d.claude.ready) ? OK("Claude") : BAD("Claude"),
    editors: d.editors_found[d.config.default_editor] ? OK(editorLabel(d.config.default_editor)) : BAD(editorLabel(d.config.default_editor)),
    "version-control": d.github ? OK("GitHub") : BAD("GitHub"),
    "issue-tracking": d.config.issue_tracker === "github" ? (d.github ? OK("GitHub Issues") : BAD("GitHub Issues"))
      : d.config.issue_tracker === "jira" ? (d.jira.user ? OK("Jira") : BAD("Jira")) : IDLE("None"),
    guidance: guided ? `${guided} step${guided === 1 ? "" : "s"}` : "Built in",
    locations: "",
    repositories: repos.length ? `${repos.length}` : "None",
  };

  return (
    <main className="page settings">
      <div className="page-head">
        <h1 className="grow">Settings</h1>
        <button className="btn" onClick={() => s.refetch()} disabled={s.isFetching}>{s.isFetching ? "Checking…" : "Check connections"}</button>
      </div>
      {s.error && <div className="banner error">{(s.error as Error).message}</div>}

      <div className="cols settings-cols">
        <div className="settings-main">
          <Section id="ai" title="AI" caption="One provider for every AI step"
            hint={<>Used in <MiniStep label="Triage" /> <MiniStep label="Plan" /> <MiniStep label="Fix" /> <MiniStep label="Respond" />. Choose one; it applies at once.</>}>
            {chooseAI.error && <p className="error small">{(chooseAI.error as Error).message}</p>}
            <ChoiceGroup label="AI provider">
              <ChoiceCard
                chosen={provider === "claude"} onChoose={() => chooseAI.mutate("claude")}
                disabledTitle={!ai.data?.claude_ready ? "Sign in to Claude first" : chooseAI.isPending ? "Switching…" : undefined}
                icon={<ProviderIcon provider="claude" size={22} />} name="Claude" sub="Anthropic API" health={claudeHealth}
                caption={<Capabilities items={[
                  { ok: true, label: "Edits files", title: "The coding agent edits files in a throwaway worktree with Anthropic's text editor tool, plus file search." },
                  { ok: false, label: "Runs commands", title: "Claude's coding agent can't run commands, only edit files and search them." },
                ]} />}>
                <Field label="Sign in with">
                  <Segmented value={draft.ai.claude_auth} onChange={(m) => edit((c) => { c.ai.claude_auth = m; })}
                    options={[{ value: "ant", label: "ant CLI", tag: "Recommended" }, { value: "api_key", label: "API key" }]} />
                </Field>
                {draft.ai.claude_auth === "ant" ? (
                  <AntSignIn claude={d.claude} switching={d.config.ai.claude_auth !== "ant"}
                    onLogin={() => login.mutate()} pending={login.isPending} error={login.error as Error | null} />
                ) : (
                  <SecretField name="anthropic_api_key" label="API key" saved={d.secrets.anthropic_api_key} placeholder="sk-ant-…" onSaved={onSecretSaved} />
                )}
                <div className="row-wrap fields-row">
                  <label className="field grow">
                    Model
                    <input className="input mono" list="claude-models" value={draft.llm.model} onChange={(e) => edit((c) => { c.llm.model = e.target.value; })} />
                    <datalist id="claude-models">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
                  </label>
                  <label className="field">
                    Effort
                    <select className="input" value={draft.llm.effort} onChange={(e) => edit((c) => { c.llm.effort = e.target.value; })}>
                      {EFFORTS.map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </label>
                </div>
              </ChoiceCard>

              <ChoiceCard
                chosen={provider === "codex"} onChoose={() => chooseAI.mutate("codex")}
                disabledTitle={!ai.data?.codex_ready ? (d.codex.installed ? "Run codex login first" : "Install the Codex CLI first") : chooseAI.isPending ? "Switching…" : undefined}
                icon={<ProviderIcon provider="codex" size={22} />} name="Codex" sub="OpenAI · Codex CLI" health={codexHealth}
                caption={<Capabilities items={[
                  { ok: true, label: "Edits files", title: "The coding agent runs in Codex's workspace-write sandbox in the draft worktree. Structured steps run read-only in an empty folder." },
                  { ok: true, label: "Runs commands", title: "Inside the draft worktree, without network access." },
                ]} />}>
                {!d.codex.status && <Field label="Sign in with your Codex CLI"><pre className="cmd">codex login</pre></Field>}
                <label className="field">
                  Model
                  <input className="input mono" placeholder="The Codex CLI's default" value={draft.ai.codex_model ?? ""}
                    onChange={(e) => edit((c) => { c.ai.codex_model = e.target.value.trim() || null; })} />
                </label>
              </ChoiceCard>
            </ChoiceGroup>
          </Section>

          <Section id="editors" title="Editors" caption="Where files open, at the line"
            hint={<>Each editor is a command. <code>{"{root}"}</code> is the worktree, opened as the project; <code>{"{path}"}</code> and <code>{"{line}"}</code> are the file and line. Choose the one files open in.</>}>
            {chooseEditor.error && <p className="error small">{(chooseEditor.error as Error).message}</p>}
            <ChoiceGroup label="Editor">
              {Object.entries(draft.editors).map(([key, argv]) => {
                const saved = key in savedEditors;
                const found = d.editors_found[key];
                return (
                  <ChoiceCard key={key}
                    chosen={d.config.default_editor === key} onChoose={() => chooseEditor.mutate(key)}
                    disabledTitle={!saved ? "Save changes first" : chooseEditor.isPending ? "Switching…" : undefined}
                    icon={<EditorIcon editor={key} size={22} />} name={editorLabel(key)}
                    health={!saved ? WARN("Not saved yet") : found ? OK("Command found") : BAD(`${argv[0] ?? "Command"} isn't on PATH`)}
                    actions={d.config.default_editor !== key && (
                      <button className="link small" onClick={() => edit((c) => { delete c.editors[key]; })}>Remove</button>
                    )}>
                    <label className="field">
                      Command
                      <input className="input mono" value={argvText(argv)} spellCheck={false}
                        onChange={(e) => edit((c) => { c.editors[key] = parseArgv(e.target.value); })} />
                    </label>
                  </ChoiceCard>
                );
              })}
            </ChoiceGroup>
            <AddEditor existing={draft.editors} onAdd={(name) => edit((c) => { c.editors[name] = [name, "{root}", "{path}:{line}"]; })} />
          </Section>

          <Section id="version-control" title="Version control" caption="Pull requests, commits and replies">
            <ChoiceGroup label="Version control">
              <ChoiceCard chosen onChoose={() => undefined} only
                icon={<BrandIcon name="github" size={22} />} name="GitHub" sub="GitHub CLI sign-in" health={githubHealth}
                caption={<span className="cat-line" title="Lists your PRs, reads review threads, clones repositories, pushes commits and posts replies.">Lists PRs · clones · pushes · replies</span>}
                aside={d.rate_limit && (
                  <span className="meter" title="GitHub GraphQL points left this hour">
                    <span className="count-sm">{d.rate_limit.remaining.toLocaleString()}</span>
                    <span className="muted tiny">points left this hour</span>
                  </span>
                )}>
                {!d.github && <Field label="Sign in with the GitHub CLI"><pre className="cmd">gh auth login --scopes repo,read:org</pre></Field>}
              </ChoiceCard>
            </ChoiceGroup>
          </Section>

          <Section id="issue-tracking" title="Issue tracking" caption="Follow-up issues for deferred threads"
            hint={<>Deferred threads become one issue from <MiniStep label="Plan" />; their replies in <MiniStep label="Respond" /> link to it. Plan offers every tracker set up here, the chosen one first.</>}>
            <ChoiceGroup label="Issue tracker">
              <ChoiceCard
                chosen={draft.issue_tracker === "github"}
                onChoose={() => edit((c) => { c.github_issues ??= { repo: null, labels: [] }; c.issue_tracker = "github"; })}
                icon={<BrandIcon name="github" size={22} />} name="GitHub Issues" sub="Your GitHub sign-in"
                health={!draft.github_issues ? IDLE("Not set up") : !d.config.github_issues ? WARN("Not saved yet") : d.github ? OK("Ready") : BAD("GitHub isn't signed in")}
                actions={draft.github_issues && <button className="link small" onClick={() => edit((c) => { c.github_issues = null; c.issue_tracker = c.jira ? "jira" : null; })}>Remove</button>}>
                {draft.github_issues && (
                  <div className="grid-2">
                    <label className="field">
                      Repository
                      <input className="input mono" placeholder="The pull request's own" spellCheck={false} value={draft.github_issues.repo ?? ""}
                        onChange={(e) => edit((c) => { c.github_issues!.repo = e.target.value.trim() || null; })} />
                    </label>
                    <ListField label="Labels" placeholder="None, or e.g. follow-up, tech-debt" value={draft.github_issues.labels}
                      onChange={(labels) => edit((c) => { c.github_issues!.labels = labels; })} />
                  </div>
                )}
              </ChoiceCard>
              <ChoiceCard
                chosen={draft.issue_tracker === "jira"}
                onChoose={() => edit((c) => { c.jira ??= { base_url: "", project: "", issue_type: "Task", email: null }; c.issue_tracker = "jira"; })}
                icon={<BrandIcon name="atlassian" size={22} />} name="Jira" sub="Atlassian" health={draft.jira && !d.config.jira ? WARN("Not saved yet") : jiraHealth}
                actions={draft.jira && <button className="link small" onClick={() => edit((c) => { c.jira = null; c.issue_tracker = c.github_issues ? "github" : null; })}>Remove</button>}>
                {draft.jira && (
                  <>
                    {d.jira.error && <p className="error small">{d.jira.error}</p>}
                    <div className="grid-2">
                      <label className="field">Site<input className="input" placeholder="https://yourcompany.atlassian.net" value={draft.jira.base_url} onChange={(e) => edit((c) => { c.jira!.base_url = e.target.value; })} /></label>
                      <label className="field">Project key<input className="input" value={draft.jira.project} onChange={(e) => edit((c) => { c.jira!.project = e.target.value; })} /></label>
                      <label className="field">Issue type<input className="input" value={draft.jira.issue_type} onChange={(e) => edit((c) => { c.jira!.issue_type = e.target.value; })} /></label>
                      <label className="field">Atlassian email<input className="input" value={draft.jira.email ?? ""} onChange={(e) => edit((c) => { c.jira!.email = e.target.value || null; })} /></label>
                    </div>
                    <SecretField name="jira_api_token" label="API token" saved={d.secrets.jira_api_token}
                      help={<a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer" className="with-icon">Create a token <ExternalIcon size={12} /></a>}
                      onSaved={onSecretSaved} />
                  </>
                )}
              </ChoiceCard>
              {/* TODO(linear): a Linear integration isn't built yet; this matches Plan's placeholder. */}
              <ChoiceCard chosen={false} onChoose={() => undefined} todo disabledTitle="The Linear integration isn't built yet"
                icon={<TicketGlyph size={22} />} name="Linear" health={IDLE("Not built yet")} />
            </ChoiceGroup>
          </Section>

          <Section id="guidance" title="Guidance" caption="Your team's conventions for each AI step"
            hint={<>
              <span className="layers" aria-label="Guidance is added in this order">
                <span className="chip-step">reviewr's</span><ArrowRightIcon />
                <span className="chip-step">Yours, here</span><ArrowRightIcon />
                <span className="chip-step">Each repository's</span><ArrowRightIcon />
                <span className="chip-step mono">.reviewr/guidance/&lt;step&gt;.md</span>
              </span>
              Coding steps also read <code>CLAUDE.md</code> or <code>AGENTS.md</code> and can open <code>.claude/skills</code>.
            </>}>
            <section className="card stack-gap">
              {Object.entries(d.guidance).map(([step, g]) => (
                <GuidanceField key={step} label={g.label} builtin={g.builtin} placeholder="Your guidance for every repository"
                  value={draft.guidance[step] ?? ""} onChange={(v) => edit((c) => { c.guidance[step] = v; })} />
              ))}
            </section>
          </Section>

          <Section id="locations" title="Locations" caption="Where reviewr keeps files">
            <section className="card flush">
              <LocationRow icon={<FolderIcon size={18} />} name="Workspace" token={WORKSPACE} location="workspace"
                caption={<>New clones go to <code>{WORKSPACE}/owner/repo</code></>}>
                <input className="input mono" value={draft.workspace_dir} spellCheck={false} onChange={(e) => edit((c) => { c.workspace_dir = e.target.value; })} />
                {draft.workspace_dir !== d.config.workspace_dir && repos.some(([, r]) => r.path.startsWith(WORKSPACE)) && (
                  <Hint>Clones already set up stay where they are.</Hint>
                )}
              </LocationRow>
              <LocationRow icon={<PackageIcon size={18} />} name="Storage" location="storage" path={d.config.data_dir}
                caption="Worktrees and dependency installs">
                <StorageCheck />
              </LocationRow>
              <LocationRow icon={<SettingsFileIcon size={18} />} name="Settings file" location="settings" path={d.settings_path}
                caption={<span className="with-icon"><LockIcon size={13} />API keys and tokens are in your Keychain, not this file</span>} />
            </section>
          </Section>

          <Section id="repositories" title="Repositories" caption="Clones reviewr has set up"
            hint={repos.length === 0 ? <>Open a pull request to set up its repository, or add a clone you already have.</> : undefined}>
            {repos.map(([slug, repo]) => (
              <RepoCard key={slug} slug={slug} repo={repo} steps={d.guidance}
                onChange={(r) => edit((c) => { c.repos[slug] = r; })}
                onRemove={() => edit((c) => { delete c.repos[slug]; })} />
            ))}
            <AddRepo existing={draft.repos} onAdd={(slug, path) => edit((c) => {
              c.repos[slug] = { path, envs: [], path_prepend: [], exclude_tests: [...DEFAULT_EXCLUDE_TESTS], checks: [], toolchain: {}, guidance: {} };
            })} />
          </Section>
        </div>

        <aside className="settings-side">
          <nav className="panel" aria-label="Settings sections">
            <div className="panel-head"><h2>On this page</h2></div>
            <ul className="toc">
              {SECTIONS.map((x) => (
                <li key={x.id}>
                  <a href={`#/settings`} onClick={(e) => { e.preventDefault(); document.getElementById(x.id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
                    <span className="toc-title">{x.title}</span>
                    {typeof overview[x.id] === "string"
                      ? <span className="muted small">{overview[x.id] as string}</span>
                      : <StatusDot health={overview[x.id] as Health} />}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
      </div>

      {(dirty || save.error) && (
        <div className="save-bar">
          {save.error ? <span className="error small grow">{(save.error as Error).message}</span> : invalid ? <span className="error small grow">{invalid}</span> : <span className="small grow">You have unsaved changes.</span>}
          <button className="btn" onClick={() => { setDraft(structuredClone(d.config)); setBase(d.config); }} disabled={save.isPending}>Discard</button>
          <button className="btn primary" onClick={() => save.mutate()} disabled={save.isPending || !!invalid}>{save.isPending ? "Saving…" : "Save changes"}</button>
        </div>
      )}
    </main>
  );
}

/** A section: heading, its caption right under it, then an optional hint, then content.
 *  Every section has this shape. */
function Section({ id, title, caption, hint, children }: { id: string; title: string; caption: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <section className="set-section" id={id} aria-labelledby={`${id}-h`}>
      <header className="set-head">
        <h2 id={`${id}-h`}>{title}</h2>
        <span className="set-caption">{caption}</span>
      </header>
      {hint && <Hint>{hint}</Hint>}
      {children}
    </section>
  );
}

function ChoiceGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="choice-group" role="radiogroup" aria-label={label}>{children}</div>;
}

/** One option of an exclusive choice: the radio, mark, name and health form the
 *  header; clicking the header chooses it. Its settings sit in the body, so an option
 *  can be set up before it's chosen. Chosen: accent outline and a filled radio. */
function ChoiceCard({ chosen, onChoose, disabledTitle, only, todo, icon, name, sub, health, caption, actions, aside, children }: {
  chosen: boolean; onChoose: () => void; disabledTitle?: string; only?: boolean; todo?: boolean;
  icon: ReactNode; name: string; sub?: string; health: Health; caption?: ReactNode; actions?: ReactNode; aside?: ReactNode; children?: ReactNode;
}) {
  const disabled = !!disabledTitle || only || todo;
  return (
    <div className={`choice${chosen ? " chosen" : ""}${todo ? " todo" : ""}`}>
      <div className="choice-head">
        <button type="button" role="radio" aria-checked={chosen} className="choice-pick"
          disabled={disabled && !chosen} aria-disabled={disabled || undefined}
          title={chosen ? (only ? `${name} is the only option` : `${name} is chosen`) : disabledTitle ?? `Use ${name}`}
          onClick={() => !chosen && !disabled && onChoose()}>
          <span className="choice-radio" aria-hidden="true">{chosen && <CheckIcon size={12} />}</span>
          <span className="choice-mark">{icon}</span>
          <span className="choice-name">
            <span className="choice-title">{name}{todo && <span className="todo-tag">To do</span>}</span>
            {sub && <span className="muted tiny">{sub}</span>}
          </span>
        </button>
        <span className="choice-meta">
          <StatusDot health={health} />
          {aside}
          {actions}
        </span>
      </div>
      {caption && <div className="choice-caption">{caption}</div>}
      {children && <div className="choice-body stack-gap">{children}</div>}
    </div>
  );
}

/** What the provider's coding agent can do. This describes the provider, not its
 *  setup, so it's neutral grey: green and red in a card mean setup state only. A
 *  missing ability is struck through; the full sentence is in the tooltip. */
function Capabilities({ items }: { items: { ok: boolean; label: string; title: string }[] }) {
  return (
    <span className="caps">
      <span className="caps-label">Coding agent</span>
      {items.map((i) => (
        <span key={i.label} className={`cap ${i.ok ? "yes" : "no"}`} title={i.title}>
          {i.ok ? i.label : <><s>{i.label}</s><span className="sr-only"> (not available)</span></>}
        </span>
      ))}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field">{label}{children}</div>;
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string; tag?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}{o.tag && <span className="seg-tag">{o.tag}</span>}
        </button>
      ))}
    </div>
  );
}

/** A path reviewr uses: its name and caption, the path (or a field for it), and a
 *  button that shows it in Finder. */
function LocationRow({ icon, name, token, location, path, caption, children }: {
  icon: ReactNode; name: string; token?: string; location: "workspace" | "storage" | "settings"; path?: string;
  caption: ReactNode; children?: ReactNode;
}) {
  const reveal = useMutation({ mutationFn: () => api.revealLocation(location) });
  return (
    <div className="loc-row">
      <span className="loc-icon">{icon}</span>
      <div className="loc-main stack-gap">
        <div className="row-between">
          <span className="loc-name">
            <strong>{name}</strong>
            {token && <code className="loc-token">{token}</code>}
          </span>
          <button className="btn sm" onClick={() => reveal.mutate()} disabled={reveal.isPending}>Show in Finder</button>
        </div>
        <span className="muted small">{caption}</span>
        {path && <code className="loc-path">{path}</code>}
        {reveal.error && <span className="error small">{(reveal.error as Error).message}</span>}
        {children}
      </div>
    </div>
  );
}

function AddEditor({ existing, onAdd }: { existing: Record<string, string[]>; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  const key = name.trim();
  return (
    <div className="choice add-choice">
      <PlusIcon className="muted" />
      <input className="input grow" placeholder="Another editor's command, e.g. zed" value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && key && !(key in existing)) { onAdd(key); setName(""); } }} />
      <button className="btn sm" disabled={!key || key in existing} onClick={() => { onAdd(key); setName(""); }}>Add editor</button>
    </div>
  );
}

/** A clone you already have: its owner/repo and the folder it's in. Saved with the
 *  other changes. */
function AddRepo({ existing, onAdd }: { existing: Record<string, RepoConfigData>; onAdd: (slug: string, path: string) => void }) {
  const [slug, setSlug] = useState("");
  const [path, setPath] = useState("");
  const key = slug.trim();
  const folder = path.trim();
  const ok = /^[^/\s]+\/[^/\s]+$/.test(key) && !(key in existing) && !!folder;
  const add = () => { if (ok) { onAdd(key, folder); setSlug(""); setPath(""); } };
  return (
    <div className="choice add-choice">
      <PlusIcon className="muted" />
      <input className="input mono" placeholder="owner/repo" spellCheck={false} value={slug}
        onChange={(e) => setSlug(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
      <input className="input mono grow" placeholder="Its clone, e.g. ~/code/repo" spellCheck={false} value={path}
        onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
      <button className="btn sm" disabled={!ok} title={key in existing ? `${key} is already set up` : undefined} onClick={add}>Add repository</button>
    </div>
  );
}

function GuidanceField({ label, builtin, value, placeholder, onChange }: {
  label: string; builtin?: string; value: string; placeholder?: string; onChange: (v: string) => void;
}) {
  return (
    <div className="field">
      <span className="row-between">
        {label}
        {builtin && (
          <details className="builtin">
            <summary className="muted small with-icon"><SparkleIcon size={12} />Built in</summary>
            <pre className="builtin-text">{builtin}</pre>
          </details>
        )}
      </span>
      <textarea className="input" rows={2} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function AntSignIn({ claude, switching, onLogin, pending, error }: {
  claude: SettingsData["claude"]; switching: boolean; onLogin: () => void; pending: boolean; error: Error | null;
}) {
  const profiles = claude.ant_profiles;
  const signedIn = profiles.length > 0;
  const waiting = pending || claude.login_running;
  return (
    <div className="stack-gap">
      {!claude.ant_installed && !signedIn ? (
        <Field label="Install the ant CLI, then sign in"><pre className="cmd">brew install anthropics/tap/ant</pre></Field>
      ) : signedIn ? (
        <div className="row-between signin-row">
          <span className="small with-icon">
            <CheckIcon className="ok-icon" />
            {profiles.length === 1 ? "Profile" : "Profiles"} <code>{profiles.join(", ")}</code>
            {switching && <span className="muted"> · save to switch to it</span>}
          </span>
          {claude.ant_installed && (
            <button className="btn sm" onClick={onLogin} disabled={waiting} title="If the sign-in expired, or for another workspace">
              {waiting ? "Waiting for the browser…" : "Sign in again"}
            </button>
          )}
        </div>
      ) : (
        <div className="row-wrap">
          <button className="btn sm" onClick={onLogin} disabled={waiting} title="Opens your browser; there's no key to copy or store">
            {waiting ? "Waiting for the browser…" : "Sign in with the ant CLI"}
          </button>
          {switching && <span className="muted small">Save to switch to it</span>}
        </div>
      )}
      {error && <span className="error small">{error.message}</span>}
    </div>
  );
}

function SecretField({ name, label, saved, placeholder, help, onSaved }: {
  name: SecretName; label: string; saved: boolean; placeholder?: string; help?: ReactNode; onSaved: (r: SettingsData) => void;
}) {
  const [value, setValue] = useState("");
  const set = useMutation({ mutationFn: () => api.setSecret(name, value), onSuccess: (r) => { setValue(""); onSaved(r); } });
  const remove = useMutation({ mutationFn: () => api.deleteSecret(name), onSuccess: onSaved });
  return (
    <div className="field">
      <span className="row-between">
        <span className="with-icon">{label}<span className="muted tiny with-icon" title="Saved in your macOS Keychain, never in a file"><LockIcon size={12} />Keychain</span></span>
        {saved && <StatusDot health={OK("Saved")} />}
      </span>
      <div className="row-wrap">
        <input className="input mono grow" type="password" autoComplete="off" placeholder={saved ? "Enter a new value to replace it" : placeholder}
          value={value} onChange={(e) => setValue(e.target.value)} />
        <button className="btn sm" disabled={!value.trim() || set.isPending} onClick={() => set.mutate()}>Save</button>
        {saved && <button className="btn sm" disabled={remove.isPending} onClick={() => remove.mutate()}>Remove</button>}
      </div>
      {help && <span className="small">{help}</span>}
      {(set.error || remove.error) && <span className="error small">{((set.error || remove.error) as Error).message}</span>}
    </div>
  );
}

function RepoCard({ slug, repo, steps, onChange, onRemove }: {
  slug: string; repo: RepoConfigData; steps: SettingsData["guidance"];
  onChange: (r: RepoConfigData) => void; onRemove: () => void;
}) {
  const set = (patch: Partial<RepoConfigData>) => onChange({ ...repo, ...patch });
  const guided = Object.values(repo.guidance).filter((g) => g.trim()).length;
  return (
    <section className="card stack-gap">
      <div className="row-between">
        <h3 className="h3 h3-icon"><BrandIcon name="github" size={18} /><span className="mono">{slug}</span></h3>
        <button className="link small" onClick={onRemove}>Remove</button>
      </div>
      <label className="field">
        Clone
        <input className="input mono" value={repo.path} spellCheck={false} onChange={(e) => set({ path: e.target.value })} />
      </label>
      <div className="repo-facts">
        {Object.entries(repo.toolchain).map(([k, v]) => <span key={k} className="fact" title="Toolchain workspace setup found"><b>{k}</b> {v}</span>)}
        <span className="fact" title={`Dependencies installed per branch: ${repo.envs.map((e) => e.name).join(", ") || "none"}`}>
          <PackageIcon size={13} /><b>{repo.envs.length}</b> install{repo.envs.length === 1 ? "" : "s"}
        </span>
        <span className="fact" title={`Checks per work item: ${repo.checks.map((c) => c.name).join(", ") || "none"}`}>
          <CheckIcon size={12} /><b>{repo.checks.length}</b> check{repo.checks.length === 1 ? "" : "s"}
        </span>
        <span className="fact" title="Guidance for this repository's AI steps">
          <SparkleIcon size={12} /><b>{guided}</b> guided step{guided === 1 ? "" : "s"}
        </span>
      </div>
      <details aria-label="Installs, checks and PATH">
        <summary className="small">Installs, checks and PATH</summary>
        <div className="stack-gap details-body">
          <label className="field">
            Put first on PATH (one folder per line)
            <textarea className="input mono" rows={2} value={lines(repo.path_prepend)} onChange={(e) => set({ path_prepend: parseLines(e.target.value) })} />
          </label>
          <label className="field">
            Never run per work item (test file globs, one per line)
            <textarea className="input mono" rows={2} value={lines(repo.exclude_tests)} onChange={(e) => set({ exclude_tests: parseLines(e.target.value) })} />
          </label>
          <JsonField label="Dependency installs" value={repo.envs} onChange={(envs) => set({ envs })} />
          <JsonField label="Checks" value={repo.checks} onChange={(checks) => set({ checks })} />
        </div>
      </details>
      <details>
        <summary className="small">Guidance for this repository</summary>
        <div className="stack-gap details-body">
          {Object.entries(steps).map(([step, g]) => (
            <GuidanceField key={step} label={g.label} value={repo.guidance[step] ?? ""}
              onChange={(v) => set({ guidance: { ...repo.guidance, [step]: v } })} />
          ))}
        </div>
      </details>
    </section>
  );
}

/** A comma-separated list. The text is kept as typed, so a trailing comma survives
 *  until the next item is typed. */
function ListField({ label, placeholder, value, onChange }: { label: string; placeholder?: string; value: string[]; onChange: (v: string[]) => void }) {
  const parse = (t: string) => t.split(",").map((x) => x.trim()).filter(Boolean);
  const [text, setText] = useState(value.join(", "));
  useEffect(() => { if (parse(text).join("\n") !== value.join("\n")) setText(value.join(", ")); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="field">
      {label}
      <input className="input" placeholder={placeholder} value={text} onChange={(e) => { setText(e.target.value); onChange(parse(e.target.value)); }} />
    </label>
  );
}

/** Edit a list as JSON; the value only changes when the text parses. */
function JsonField<T>({ label, value, onChange }: { label: string; value: T; onChange: (v: T) => void }) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    try { if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(value)) setText(JSON.stringify(value, null, 2)); } catch { /* keep the text being edited */ }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="field">
      {label} (JSON)
      <textarea className="input mono" rows={8} value={text} spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          try { onChange(JSON.parse(e.target.value)); setError(null); } catch (err) { setError((err as Error).message); }
        }} />
      {error && <span className="error small">{error}</span>}
    </label>
  );
}
