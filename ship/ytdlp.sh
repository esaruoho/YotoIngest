#!/bin/bash
# REPORT-CARD >> features/shippable-app.feature
# Fetches yt-dlp, which reads YouTube links in the shipped app, checks it and keeps only the Apple silicon half. Result: ship/tools/yt-dlp.
set -euo pipefail
cd "$(dirname "$0")"; OUT="$PWD/tools"; V=2026.12.12; SUM=29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT; mkdir -p "$OUT/licenses"
curl -fsSL -o "$W/y.zip" "https://github.com/yt-dlp/yt-dlp/releases/download/$V/yt-dlp_macos.zip"; echo "$SUM  $W/y.zip" | shasum -a 256 -c -
ditto -xk "$W/y.zip" "$W/yt-dlp"
# The zip holds copies where a framework has links; macOS signs only the real shape.
( cd "$W/yt-dlp/_internal"; R="$(cd Python.framework/Versions; ls -d [0-9]*)"; P="Python.framework/Versions/$R"
  link() { if [ -e "$1" ] && [ ! -L "$1" ]; then diff -r "$1" "$2" >/dev/null; rm -rf "$1"; ln -s "$3" "$1"; fi; }
  link Python "$P/Python" "$P/Python"; link Python.framework/Python "$P/Python" Versions/Current/Python
  link Python.framework/Resources "$P/Resources" Versions/Current/Resources; link Python.framework/Versions/Current "$P" "$R" )
find "$W/yt-dlp" -type f -print0 | while IFS= read -r -d '' f; do
  if lipo -archs "$f" 2>/dev/null | grep -qF 'x86_64 arm64'; then lipo -thin arm64 "$f" -output "$f.thin"; cat "$f.thin" > "$f"; rm "$f.thin"; codesign --force -s - "$f" 2>/dev/null || { echo "Could not sign $f"; exit 1; }; fi
done
echo "$V" > "$W/yt-dlp/version"
command cp "$W/yt-dlp/_internal/THIRD_PARTY_LICENSES.txt" "$OUT/licenses/yt-dlp.txt"
printf 'yt-dlp %s, a separate program, included unchanged except that its Intel half is left out.\nSource code: https://github.com/yt-dlp/yt-dlp/tree/%s\n' $V $V > "$OUT/licenses/yt-dlp-source.txt"
rm -rf "$OUT/yt-dlp"; ditto "$W/yt-dlp" "$OUT/yt-dlp"; "$OUT/yt-dlp/yt-dlp_macos" --version; du -sh "$OUT/yt-dlp"
