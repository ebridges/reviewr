# `reviewr`

A desktop app for getting through review comments on large GitHub pull requests.
Claude or Codex reads every thread, suggests what to do with it, groups the fixes
into commits and drafts them. You make each decision and check each patch. Nothing
reaches GitHub until you submit.

## Why

Agents write more code than people can review. PRs get bigger, and so do their
review threads. A branch that's been open a few weeks can collect a hundred comments
from people and review bots, and many of them ask for the same thing in different
files. Working through them one at a time means reading each thread, deciding,
switching to the editor, fixing, testing, committing and replying, a hundred times.

`reviewr` turns that into a few passes over the whole PR. You decide what to do,
the agent does the typing, and you check its work before anything is committed.

## How it saves time

A PR moves through five steps: Overview, Triage, Plan, Fix and Respond.

1. **Overview.** One AI call suggests a decision for every open thread: Fix, Reply
   only, Push back, Already done or Defer. Threads GitHub marks outdated are listed
   apart, since moved code isn't the same as fixed code.
2. **Triage.** Confirm or change each suggestion with one key (F, R, P, A, D). When
   other threads ask for the same change, they're listed beside the one you're on,
   and the checked ones get the same decision. A list view marks many threads at once.
   For an outdated thread, a git trace shows the code the reviewer saw next to the
   code now.
3. **Plan.** The Fix threads are grouped into work items, one commit each, so related
   threads across files are fixed together. Merge items, reorder them, and choose who
   does each one: the agent or you. One button starts every agent draft.
4. **Fix.** Each agent draft is made in a throwaway worktree. For each work item you
   see the patch, the prompt the agent got and what it says it did. The patch is then
   checked against the threads it should answer, and lint and the tests that run its
   changed lines are run with the PR's own dependencies. Edit the commit message and
   commit it into your checkout. Your uncommitted edits are kept, and if they would
   conflict with the patch you're asked first.
5. **Respond.** Read the summary comment and every drafted reply. Submit pushes the
   commits, posts the replies as one review, resolves the fixed and already-done
   threads, and asks the reviewers who requested changes to review again. A
   confirmation lists everything it will post.

Triage on a demo PR with 40 threads (38 seconds, the AI wait cut):

[![Triage demo](docs/media/triage.gif)](docs/media/triage.mp4)

Plan and Fix on the same PR: 31 threads become 9 work items, and one is checked and
committed (52 seconds, waits cut):

[![Plan and Fix demo](docs/media/plan-and-fix.gif)](docs/media/plan-and-fix.mp4)

Respond on a second run of the same PR: 37 drafted replies, one answered by hand, then
11 commits pushed and 30 threads resolved in one submit (24 seconds, waits cut):

[![Respond demo](docs/media/respond.gif)](docs/media/respond.mp4)

Two other workflows use the same steps:

- **Update from main** merges the base branch in a separate worktree. Simple conflicts
  are settled by rule, the AI proposes code for the rest, and you resolve each one with
  both sides and the result in view. Lint and tests run on the merged files before the
  merge commit.
- **Fix CI** downloads the logs of the failing checks, sorts each failure into fix it
  here, re-run it, or not this PR, and drafts fixes the same way Fix does.

Guidance for each AI step can be written in Settings or committed to the repo in
`.reviewr/guidance/`. The coding agent reads the repo's `CLAUDE.md` or `AGENTS.md`
and its `.claude/skills`.

[docs/guide.md](docs/guide.md) covers each step, workspace setup and settings in
detail.

## Install

Download the `.dmg` from the latest [release](https://github.com/ebridges/reviewr/releases)
and drag `reviewr` into Applications. It's built for Apple Silicon Macs and isn't
signed, so clear the download quarantine once:

```bash
xattr -dr com.apple.quarantine /Applications/reviewr.app
```

`reviewr` needs `git` and the `gh` CLI logged in. On the first start, sign in to
Claude under Settings (or use your `codex login`), then open a pull request. The
first time you open a PR from a repository, `reviewr` finds or clones it and installs
its dependencies.

To open the app from a terminal, link the `reviewr` command:

```bash
ln -s /Applications/reviewr.app/Contents/Resources/bin/reviewr ~/.local/bin/reviewr
```

Run `reviewr` in a checkout and it opens on the PR for that branch. `reviewr open
owner/repo#123` opens a specific one.

The same files are in GitHub Packages as `ghcr.io/ebridges/reviewr:<version>`, for
[oras](https://oras.land): `oras pull ghcr.io/ebridges/reviewr:latest`.

## Known limits

- macOS on Apple Silicon only.
- The coding agent has file tools only, with no shell. Lint and tests run after it
  finishes, scoped to the files it changed. End-to-end suites aren't run.
- In a monorepo, packages that need their own `node_modules` aren't linked into
  worktrees, and Yarn Plug'n'Play isn't supported.

## Development

[docs/development.md](docs/development.md) covers running from source, hot reload
and releases.
