# Using `reviewr`

The full reference for each workflow, workspace setup and settings. The [README](../README.md) has the short version.

## Working through review comments

The work is organized as steps. Each open thread moves from open, to decided, to done,
to replied:

1. **Pull requests.** Your open PRs, or PRs where your review is requested.
2. **Overview.** One Claude call suggests a decision for every open thread. Stale
   threads (GitHub's "outdated") are listed separately: the code under them changed,
   which doesn't mean they were addressed.
3. **Triage.** Confirm or change each decision: Fix, Reply only, Push back, Already
   done, or Defer. Card view for reading, with keyboard shortcuts and a git trace
   showing where a stale comment originally pointed. List view for marking many
   threads at once. Choosing Reply only, Push back or Defer drafts a reply.
4. **Plan.** Claude groups the Fix threads into work items, one commit each. Choose
   per item whether the agent drafts it or you do it.
5. **Fix.** Work happens in your checkout of the PR branch: a worktree of yours on the
   branch (or detached at the PR head), or one `reviewr` creates on the real branch if
   you have none. Your edits there are what `reviewr` sees. Agent items are drafted by
   Claude in a throwaway worktree, with file tools only (Anthropic's text editor tool
   and file search; no shell), then checked and committed into your checkout touching
   only the patch's files. If you have uncommitted edits to those files, they're set
   aside, the patch is committed, and your edits are merged back on top. If they would
   conflict, reviewr checks that first and asks: commit anyway (those files keep
   conflict markers and are listed) or stop so you can commit or stash your edits. Fix
   CI's Apply works the same way. For your own items you pick which
   changed files go into the commit.
6. **Respond.** Review the summary comment and every reply. Submitting pushes the
   commits to the PR branch (fast-forward only), posts all replies as one review,
   resolves fixed and already-done threads, and re-requests review from reviewers who
   requested changes. A confirmation lists exactly what will be posted.

`reviewr` never stages or commits your unrelated changes, and checks run in a throwaway
worktree, not yours. Nothing reaches GitHub until you submit.

## Updating a PR from main

When the base branch has moved on, the header shows how far behind the PR is and how
many files would conflict (from `git merge-tree`, which touches no checkout). **Update
from main** follows the same pattern as review comments:

1. **Start.** `reviewr` merges main into a separate worktree at your checkout's current
   commit, so unpushed Fix commits are included and your files aren't touched.
2. **Triage.** Each conflicted region is one conflict. Rules settle the simple ones
   (identical changes, whitespace-only changes); the AI sorts the rest into *merge
   automatically*, *needs your input* and *proposed code change*, and writes combined
   code for the last group. Recategorize any of them, and accept all the automatic
   ones at once after looking at their results.
3. **Resolve.** One card per conflict: what this PR changed and what main changed (each
   against the code they started from, with the commits that touched the file), the
   options (keep this PR's version, take main's, keep both in either order, the AI's
   version, or your own edit), and the code after the merge for the selected option,
   compared with either side. You can tell the AI how to combine the two sides and get a
   new version. Lockfiles, deleted files and binary files are resolved per file.
4. **Finish.** Each conflicted file before and after the merge, optional lint and tests
   on those files with the merged code's dependencies, and **Commit merge**. That makes
   the merge commit and fast-forwards your checkout to it; if your uncommitted edits
   touch the same files, or your checkout moved since the update started, nothing is
   changed and you're told why. Pushing is a separate, confirmed step (or Respond pushes
   it with your replies).

## Fixing failing CI

When a PR's checks fail, the workflow switch shows **Fix CI** with the number failing.
It follows the same steps:

1. **Start.** The failing checks on the PR's latest commit, from one GraphQL query.
   **Analyze failures** downloads each failing job's log (REST; GraphQL has no logs,
   see D11 in `docs/github-api-strategy.md`) and keeps the step that failed.
2. **Triage.** The AI sorts the failures into *fix in this PR*, *re-run* (flaky or
   infrastructure) and *not this PR*, with the cause and the files to change.
3. **Fix.** One card per failure with GitHub's annotations and the failing step's log.
   Ask the AI for a fix (it works in a throwaway worktree; you see the diff, and Apply
   commits it to your checkout), re-run the job on GitHub, mark it fixed yourself, or
   dismiss it. Re-runs ask for confirmation.
4. **Finish.** Push the fix commits (with confirmation); CI runs again on GitHub.

## Setting up a workspace

When you open a PR for a repository `reviewr` hasn't set up, it starts with workspace
setup instead of the Overview. Setup runs these steps, and runs the ones that don't
depend on each other at the same time:

1. **Clone.** Find a clone of the repo in the workspace folder (by its GitHub remote,
   whatever the folder is called), or clone it to `${HOME}/Projects/<owner>/<repo>` with
   `gh repo clone`. Change the folder in Settings → Locations.
2. **Fetch and check out.** Fetch the PR's base branch and head commit, and use your
   checkout of the PR branch, or create a worktree for it. Your own checkout is never
   switched.
3. **Node and Python, in parallel.** Read the versions the repo asks for (`.nvmrc`,
   `.node-version`, `.tool-versions`, `engines`, `.python-version`, `requires-python`)
   and find a matching install from nvm, fnm, Volta, mise, asdf, Homebrew or uv. If
   there's none, setup installs one with nvm, fnm, mise or uv when you have them. A
   repo that doesn't use one is skipped: no `package.json` or Node version file means
   no Node.
4. **Dependencies and checks.** Find each lockfile on the PR branch (npm, pnpm, Yarn,
   Bun, uv, Poetry, or requirements files) and the checks its dependencies support
   (ESLint, Jest, Vitest, Ruff, Black, pytest). Anything you've already configured for
   the repo is kept, except that a Python version the branch pins replaces the one an
   earlier setup saved in the install commands.
5. **Install, in parallel.** Install every dependency set from the branch's lockfiles.

You can follow each step in the Workspace drawer; it keeps running if you leave the
page. A step that fails shows its output there, and the summary names it.

## Settings and guidance

Everything is configured on the Settings page and saved in
`~/.config/reviewr/settings.json`. The Anthropic API key and the Jira API token are
saved in your macOS Keychain, not in a file.

- **Claude sign-in.** Sign in with the `ant` CLI (`brew install anthropics/tap/ant`,
  then the Sign in button), so there's no key to store, or save an API key.
- **Codex.** Uses your `codex login`.
- **Editors.** The command for each editor and which one files open in.
- **Issue tracking.** Where Plan files the follow-up issue for deferred threads: GitHub
  Issues (your GitHub sign-in; the PR's repository or one you name, with optional
  labels) or Jira (site, project and an API token). Plan offers every tracker you set
  up, the chosen one first.
- **Locations and repositories.** The workspace folder, the storage folder (with a
  cleanup check), and for each repository its clone, the PATH entries, dependency
  installs and checks that setup filled in.
- **Guidance.** Instructions added to each AI step after `reviewr`'s built-in ones:
  decision suggestions, reply drafts, planning, patch checks, the coding agent, merge
  conflicts and CI failures. Write them for every repository or for one. A repository
  can also commit guidance in `.reviewr/guidance/<step>.md` (or `all.md` for every
  step). Coding steps read the repo's `CLAUDE.md` or `AGENTS.md`, and the coding agent
  gets a list of the repo's `.claude/skills` and opens one when it applies.

If you used `reviewr.toml` and `.env` before, they're imported on the first start:
the settings into `settings.json` (and `reviewr.toml` is renamed to
`reviewr.toml.imported`), and the API key and Jira token into the Keychain.

## Known limits

- The agent itself has file tools only. Lint and tests run after it finishes, scoped to
  the files the work item changes; end-to-end suites are never run per item.
- Checks use dependencies installed from the PR branch's own lockfiles, stored under
  `~/.local/share/reviewr/envs/`. Every worktree
  links to one shared install per set of lockfiles; a changed lockfile starts from a
  copy-on-write clone of the previous install and only applies the differences.
  Settings → Storage previews and runs a cleanup of installs no open PR needs and of
  worktrees for merged or closed PRs. Your clone's installed packages are never used
  or changed.
- Workspace setup installs one `node_modules` per lockfile. In a monorepo, packages
  that need their own `node_modules` aren't linked into worktrees, and Yarn Plug'n'Play
  isn't supported.
- The packaged app is built for Apple Silicon Macs only, and isn't signed or notarized.
