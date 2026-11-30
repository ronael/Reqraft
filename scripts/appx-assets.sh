#!/usr/bin/env bash
# Regenerates the Microsoft Store tile images in build/appx/ from build/icon.png.
#
# electron-builder copies every file of build/appx/ into the package, so only
# images live there. Any `.scale-` or `.targetsize-` name makes it index them
# with makepri: Windows then picks the sharpest image for the screen, and the
# `altform-unplated` ones are drawn on the taskbar and the Start list without a
# coloured plate behind them.
#
# Needs ImageMagick (`magick`). Run it again whenever the icon changes.
set -euo pipefail

cd "$(dirname "$0")/.."
source_icon=build/icon.png
out=build/appx

command -v magick >/dev/null || {
  echo "ImageMagick is required: brew install imagemagick" >&2
  exit 1
}

rm -rf "$out"
mkdir -p "$out"

# square <name> <size>: the icon fills the square; it already has its margin.
square() {
  magick "$source_icon" -resize "$2x$2" "$out/$1"
}

# tile <name> <width> <height> <icon size>: the icon centred on a transparent
# tile, so the Start menu's own background shows around it.
tile() {
  magick "$source_icon" -resize "$4x$4" -background none -gravity center \
    -extent "$2x$3" "$out/$1"
}

square StoreLogo.scale-100.png 50
square StoreLogo.scale-200.png 100

square Square44x44Logo.scale-100.png 44
square Square44x44Logo.scale-200.png 88
for size in 16 24 32 48 256; do
  square "Square44x44Logo.targetsize-$size.png" "$size"
  square "Square44x44Logo.altform-unplated_targetsize-$size.png" "$size"
done

tile Square150x150Logo.scale-100.png 150 150 100
tile Square150x150Logo.scale-200.png 300 300 200

tile Wide310x150Logo.scale-100.png 310 150 100
tile Wide310x150Logo.scale-200.png 620 300 200

ls -1 "$out"
