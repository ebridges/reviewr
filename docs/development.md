# Developing `reviewr`

How to run `reviewr` from source and how releases are made.

## Running from source

Requirements: Python 3.11+, [uv](https://docs.astral.sh/uv/), Node 22+ and the `gh`
CLI logged in.

Install everything (backend, frontend, desktop app) once:

```bash
npm run setup
```

`reviewr` runs as a desktop app (Electron). From the project folder:

```bash
npm start
```

This builds the frontend, starts the backend on a free local port, and opens the
window. Quitting the app (⌘Q) stops the backend. Links to GitHub and Jira open in your
browser. The backend's output goes to
`~/Library/Application Support/reviewr/backend.log`.

If the frontend is already built and unchanged, `npm --prefix desktop run open` skips
the build and starts faster.

### From the command line

`bin/reviewr` opens the app from any folder. Put it on your PATH once, from the project
folder:

```bash
ln -s "$PWD/bin/reviewr" ~/.local/bin/reviewr
```

Then run `reviewr` in a checkout of a repo you review. If the branch checked out there
has an open PR, the app opens on that PR's Overview; otherwise it opens on the PR list.
If the app is already running, its window switches to the PR instead of a second copy
starting.

The PR is found from the folder's github.com remotes (`upstream` first, for forks) and
the branch's upstream name, and it must come from the repo the branch is pushed to. A
linked worktree works the same as the main clone. If `reviewr` doesn't know the repo
yet, the clone you ran the command in becomes its clone.

```bash
reviewr                            # the PR for the current folder's branch
reviewr open ~/src/app             # the PR for another folder's branch
reviewr open owner/repo#123        # a specific PR (a PR URL works too)
reviewr open --no-launch           # print the PR without opening the app
```

The command rebuilds the frontend first if its sources changed since the last build.

For working on `reviewr` itself, with hot reload:

```bash
npm run dev
```

This runs the Vite dev server (port 5173) and the backend with `--reload` (port 8765),
or reuses them if they're already running, and opens the app on them.

Without Electron, the same app runs in a browser: `cd backend && uv run reviewr serve`
after `npm --prefix frontend run build`, then open http://127.0.0.1:8765.

## Releasing

The version is kept the same in `package.json`, the `frontend/` and `desktop/` package
files, `backend/pyproject.toml` and `backend/reviewr/__init__.py`. To release, from an
up-to-date `main` with no uncommitted changes:

```bash
npm run release -- minor
```

This sets the next version (`patch`, `minor`, `major`, or an exact version such as
`1.2.0` or `1.2.0-rc.1`), commits `chore(release): v1.2.0`, tags `v1.2.0` and pushes
both. Add `--no-push` to stop before pushing. Giving the current version, as in
`npm run release -- 0.1.0` for the first release, tags it without a commit.

The tag starts the Release workflow (`.github/workflows/release.yml`) on an Apple
Silicon runner. It checks that the tag matches the version files, runs the tests,
builds the app, checks that the packaged app starts, and writes release notes from the
conventional commit messages since the previous tag (git-cliff, configured in
`cliff.toml`). Then it creates the GitHub Release with the `.dmg` and `.zip` and pushes
the same files to ghcr.io. A version with a suffix such as `-rc.1` is marked as a
prerelease and doesn't move `latest`.

`npm run notes` previews the next release's notes, and `npm run package` builds the
app locally into `desktop/release/`.

The CI workflow (`.github/workflows/ci.yml`) runs the backend tests and lint, the
frontend type check and build, and the version check on every push to `main` and every
PR.
