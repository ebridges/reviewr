#!/bin/sh
# Install or update reviewr on an Apple Silicon Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/ebridges/reviewr/main/scripts/install.sh | sh
#
# Downloads the latest release's .zip, puts reviewr.app in /Applications (or
# ~/Applications if that isn't writable), links the `reviewr` command into ~/.local/bin,
# runs `reviewr doctor` to list anything still missing (git, a GitHub sign-in, an AI
# provider), and opens the app. Run it again to update.
#
# The app isn't signed with an Apple Developer ID. A file curl downloads isn't marked
# as quarantined, so macOS doesn't block the first open the way it does for the .dmg
# from a browser; the script clears the mark anyway in case something added it.
#
# Settings, all optional:
#   REVIEWR_VERSION=0.3.0      install that release instead of the latest
#   REVIEWR_APP_DIR=~/Apps     where reviewr.app goes
#   REVIEWR_BIN_DIR=~/bin      where the `reviewr` command is linked
#   REVIEWR_NO_OPEN=1          don't open the app at the end
set -eu

REPO="ebridges/reviewr"

say() { printf '%s\n' "$*"; }
fail() { printf 'reviewr install: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "reviewr runs on macOS only."
[ "$(uname -m)" = "arm64" ] || fail "reviewr is built for Apple Silicon Macs (M1 or later) only."

version="${REVIEWR_VERSION:-}"
if [ -z "$version" ]; then
  # github.com/<repo>/releases/latest redirects to .../tag/vX.Y.Z; no API call, no rate limit.
  latest="$(curl -fsSIL -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest")" \
    || fail "couldn't reach github.com to find the latest release."
  version="${latest##*/v}"
  case "$version" in
    [0-9]*.[0-9]*) ;;
    *) fail "couldn't tell the latest version from $latest." ;;
  esac
fi
version="${version#v}"

if [ -n "${REVIEWR_APP_DIR:-}" ]; then
  app_dir="$REVIEWR_APP_DIR"
elif [ -w /Applications ]; then
  app_dir="/Applications"
else
  app_dir="$HOME/Applications"
fi
bin_dir="${REVIEWR_BIN_DIR:-$HOME/.local/bin}"
app="$app_dir/reviewr.app"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

url="https://github.com/$REPO/releases/download/v$version/reviewr-$version-arm64.zip"
say "Downloading reviewr $version…"
curl -fL --progress-bar -o "$tmp/reviewr.zip" "$url" || fail "couldn't download $url"
ditto -x -k "$tmp/reviewr.zip" "$tmp/unpacked"
[ -d "$tmp/unpacked/reviewr.app" ] || fail "the download has no reviewr.app in it."

# An open copy keeps running from the old files; quit it before replacing them.
if pgrep -xq reviewr 2>/dev/null; then
  say "Quitting the running reviewr…"
  osascript -e 'quit app "reviewr"' >/dev/null 2>&1 || true
  sleep 1
fi

mkdir -p "$app_dir"
rm -rf "$app"
mv "$tmp/unpacked/reviewr.app" "$app"
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
say "Installed $app"

mkdir -p "$bin_dir"
ln -sf "$app/Contents/Resources/bin/reviewr" "$bin_dir/reviewr"
say "Linked $bin_dir/reviewr"
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) say "  $bin_dir isn't on your PATH. Add it to use \`reviewr\` in a terminal:"
     say "    echo 'export PATH=\"$bin_dir:\$PATH\"' >> ~/.zshrc" ;;
esac

# `reviewr doctor` came after 0.3.0; skip it on older releases.
cli="$app/Contents/Resources/bin/reviewr"
if "$cli" doctor --help >/dev/null 2>&1; then
  say ""
  say "Checking what reviewr needs:"
  "$cli" doctor || true
fi

if [ -z "${REVIEWR_NO_OPEN:-}" ]; then
  open "$app"
fi
