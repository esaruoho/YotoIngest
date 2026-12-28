#!/bin/bash
# REPORT-CARD >> features/shippable-app.feature
# Builds the app for other people: everything inside, nothing personal. Result: ship/dist/<name>.app and .dmg
#   ship/build.sh             NAME=... ID=... VERSION=... change the name, the identifier and the version
# With a "Developer ID Application" certificate it is signed for sharing; with NOTARY=<notarytool keychain profile> also notarized.
set -euo pipefail
cd "$(dirname "$0")/.."; HERE="$PWD"; T="$HERE/ship/tools"
NAME="${NAME:-YotoIngest}"; ID="${ID:-app.yotoingest.mac}"; VERSION="${VERSION:-0.3.0}"
[ -x "$T/node" ] && [ -x "$T/ffmpeg" ] || bash ship/tools.sh
[ -x "$T/yt-dlp/yt-dlp_macos" ] || bash ship/ytdlp.sh
CLIENT="$(sed -n 's/^YOTO_CLIENT_ID=//p' .env | tr -d "\"'")"; SCOPES="$(sed -n 's/^YOTO_SCOPES=//p' .env | tr -d "\"'")"
[ -n "$CLIENT" ] || { echo "YOTO_CLIENT_ID is missing from .env"; exit 1; }
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT; APP="$W/$NAME.app"; A="$APP/Contents"; E="$A/Resources/engine"
mkdir -p "$A/MacOS" "$A/Helpers" "$E" "$A/Resources/Licenses" "$W/i.iconset"
( cd "$W"; command cp "$HERE/app/Yoto.swift" App.swift; swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macos15.0 App.swift -o "$A/MacOS/$NAME"; strip -x "$A/MacOS/$NAME" )
python3 app/icon.py "$W/i.iconset"; iconutil -c icns "$W/i.iconset" -o "$A/Resources/App.icns"
command cp "$T/node" "$T/ffmpeg" "$T/ffprobe" "$A/Helpers/"; ditto "$T/yt-dlp" "$A/Resources/yt-dlp"
# Only these files: settings, logs, songs, pictures and logins never go in.
for f in yoto api art audio bridge cards find level log players sync watch youtube; do command cp "$f.mjs" "$E/"; done
command cp package.json package-lock.json "$E/"; ( cd "$E"; npm ci --omit=dev --ignore-scripts --silent )
find "$E/node_modules" \( -name '*.map' -o -name '*.ts' -o -name '*.md' ! -iname 'license*' \) -type f -delete
# Song codes learned from the player: numbers and lengths only.
node -e 'const c = require("fs").existsSync("cards.json") ? JSON.parse(require("fs").readFileSync("cards.json")) : {}, o = {};
for (const [id, k] of Object.entries(c)) if (k.odd && k.songs?.every((s) => s.track)) o[id] = k.songs.map((s) => [s.seconds, s.chapter, s.track]);
require("fs").writeFileSync(process.argv[1], JSON.stringify(o)); console.log(`${Object.keys(o).length} cards with their own codes`)' "$E/codes.json"
command cp "$T"/licenses/* "$A/Resources/Licenses/"; command cp LICENSE "$A/Resources/Licenses/YotoIngest.txt"
find "$E/node_modules" -maxdepth 3 -iname 'license*' -type f | sort | while read -r l; do printf '\n===== %s\n' "${l#"$E"/node_modules/}"; cat "$l"; done > "$A/Resources/Licenses/javascript-packages.txt"
cat > "$A/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID</string><key>CFBundleName</key><string>$NAME</string>
<key>CFBundleExecutable</key><string>$NAME</string><key>CFBundleIconFile</key><string>App</string>
<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>$VERSION</string><key>CFBundleVersion</key><string>$VERSION</string>
<key>LSMinimumSystemVersion</key><string>15.0</string><key>NSHighResolutionCapable</key><true/>
<key>LSApplicationCategoryType</key><string>public.app-category.music</string>
<key>NSHumanReadableCopyright</key><string>Independent app. Not made or endorsed by Yoto.</string>
<key>Shipped</key><true/><key>YotoClientID</key><string>$CLIENT</string><key>YotoScopes</key><string>$SCOPES</string>
<key>CFBundleDocumentTypes</key><array><dict><key>CFBundleTypeName</key><string>Song</string><key>CFBundleTypeRole</key><string>Viewer</string>
<key>LSHandlerRank</key><string>None</string><key>LSItemContentTypes</key><array><string>public.audio</string></array></dict></array>
</dict></plist>
P
# Nothing personal may be inside: no home folder, user name, playlist name, song or login.
{ echo tomakselle; [ -n "${CI:-}" ] || printf '%s\n' "$HOME" "$(id -un)"; } > "$W/private" # Node and yt-dlp are built on machines named like GitHub's
node -e 'const fs = require("fs"), j = (f) => { try { return JSON.parse(fs.readFileSync(f)); } catch { return {}; } };
for (const k of [...Object.keys(j("state.json").songs ?? {}), ...Object.values(j("config.json").titles ?? {}), j("state.json").cardId]) if (k) console.log(k);' >> "$W/private"
if ! python3 ship/private.py "$W/private" "$APP"; then echo "STOP: the files above contain something personal."; exit 1; fi
DEV="$(security find-identity -v -p codesigning | awk '/Developer ID Application/{print $2; exit}')"
# Without a Developer ID it is signed without a name: a development certificate would show its owner's name.
sign() { if [ -n "$DEV" ]; then codesign --force --options runtime --timestamp -s "$DEV" "$@"; else codesign --force --options runtime -s - "$@"; fi; }
Y="$A/Resources/yt-dlp"; M=(); while IFS= read -r f; do M+=("$f"); done < <(find "$Y/_internal" -type f -exec file {} + | sed -n 's/: *Mach-O.*//p')
sign "${M[@]}" 2>/dev/null; sign --entitlements ship/yt-dlp.entitlements "$Y/yt-dlp_macos" 2>/dev/null
sign "$A/Helpers/ffmpeg" "$A/Helpers/ffprobe" 2>/dev/null; sign --entitlements ship/node.entitlements "$A/Helpers/node" 2>/dev/null; sign "$APP" 2>/dev/null
codesign --verify --deep --strict "$APP"
mkdir -p ship/dist "$W/dmg"; rm -rf "ship/dist/$NAME.app"; ditto "$APP" "ship/dist/$NAME.app"
ditto "$APP" "$W/dmg/$NAME.app"; ln -s /Applications "$W/dmg/Applications"; sed "s/@NAME@/$NAME/g" ship/README.txt > "$W/dmg/Read me first.txt"
D="ship/dist/$NAME-$VERSION.dmg"; rm -f "$D"; hdiutil create -quiet -volname "$NAME" -srcfolder "$W/dmg" -format ULFO "$D"
if [ -n "$DEV" ]; then codesign --timestamp -s "$DEV" "$D"; fi
if [ -n "$DEV" ] && [ -n "${NOTARY:-}" ]; then xcrun notarytool submit "$D" --keychain-profile "$NOTARY" --wait; xcrun stapler staple "$D"; echo "Notarized: ready to share."
elif [ -n "$DEV" ]; then echo "Signed, not notarized: set NOTARY."
else echo "For testing only: no Developer ID certificate, so other Macs will block it."; fi
du -sh "ship/dist/$NAME.app" "$D"
