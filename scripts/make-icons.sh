#!/bin/sh
# Make the app icon files from desktop/build/icon.svg:
#   desktop/build/icon-dark.svg  the same drawing on a dark tile
#   desktop/build/icon.png       1024px, the Dock icon when running from source in light mode
#   desktop/build/icon-dark.png  1024px, the same in dark mode
#   desktop/build/icon.icns      the packaged app's icon before macOS 26 (electron-builder picks it up)
#   frontend/public/icon.svg     favicon and header logo: the drawing cropped to the tile, dark in dark mode
# Needs rsvg-convert (brew install librsvg) and macOS's iconutil. The outputs are
# committed, so builds don't need either tool.
#
# macOS 26 and later use desktop/build/AppIcon.icon instead: Liquid Glass layers with
# default, dark, clear and tinted appearances. Its layers repeat this drawing's shapes, so
# change them too (or open the bundle in Icon Composer). desktop/glass-icon.cjs compiles it
# into the packaged app with Xcode 26's actool.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/desktop/build/icon.svg"
out="$root/desktop/build"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Dark: a slate tile, and the unchanged line in the brand blue so it still reads.
dark_tile="#1E293B"
dark_unchanged="#3B82F6"
sed -e "s|fill=\"#2563EB\"|fill=\"$dark_tile\"|" \
    -e "s|stroke=\"#2563EB\"|stroke=\"$dark_tile\"|" \
    -e "s|fill=\"#BFDBFE\"|fill=\"$dark_unchanged\"|" \
    -e 's|<!-- Source for icon.png.*-->|<!-- Generated from icon.svg by scripts/make-icons.sh. -->|' \
    "$src" > "$out/icon-dark.svg"

rsvg-convert -w 1024 -h 1024 "$src" -o "$out/icon.png"
rsvg-convert -w 1024 -h 1024 "$out/icon-dark.svg" -o "$out/icon-dark.png"

set_dir="$tmp/icon.iconset"
mkdir "$set_dir"
for size in 16 32 128 256 512; do
  rsvg-convert -w "$size" -h "$size" "$src" -o "$set_dir/icon_${size}x${size}.png"
  double=$((size * 2))
  rsvg-convert -w "$double" -h "$double" "$src" -o "$set_dir/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$set_dir" -o "$out/icon.icns"

# The page follows the system appearance, so the favicon and logo switch with a media query.
style="  <style>@media (prefers-color-scheme: dark) { .tile { fill: $dark_tile } .cutout { stroke: $dark_tile } .unchanged { fill: $dark_unchanged } }</style>"
sed -e 's|viewBox="0 0 1024 1024"|viewBox="100 100 824 824"|' \
    -e 's|<!-- Source for icon.png.*-->|<!-- Generated from desktop/build/icon.svg by scripts/make-icons.sh. -->|' \
    -e '/<!-- The classes mark/d' \
    -e "/<!-- macOS icon grid/i\\
$style" \
    "$src" > "$root/frontend/public/icon.svg"

ls -l "$out/icon.png" "$out/icon-dark.png" "$out/icon.icns" "$root/frontend/public/icon.svg"
