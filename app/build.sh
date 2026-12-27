#!/bin/bash
# REPORT-CARD >> features/yoto-app.feature
# Builds Yoto.app in the project folder. Run again after changing app/Yoto.swift.
set -euo pipefail
cd "$(dirname "$0")/.."; HERE="$PWD"
NODE="$(command -v node)"
W="$(mktemp -d)"; A="$W/Yoto.app/Contents"; mkdir -p "$A/MacOS" "$A/Resources" "$W/i.iconset"
swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macos15.0 app/Yoto.swift -o "$A/MacOS/Yoto"
python3 app/icon.py "$W/i.iconset"
iconutil -c icns "$W/i.iconset" -o "$A/Resources/Yoto.icns"
cat > "$A/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.yotoingest.app</string><key>CFBundleName</key><string>Yoto</string>
<key>CFBundleExecutable</key><string>Yoto</string><key>CFBundleIconFile</key><string>Yoto</string>
<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSMinimumSystemVersion</key><string>15.0</string><key>NSHighResolutionCapable</key><true/>
<key>YotoProject</key><string>$HERE</string><key>YotoNode</key><string>$NODE</string>
<key>CFBundleDocumentTypes</key><array><dict><key>CFBundleTypeName</key><string>Song</string><key>CFBundleTypeRole</key><string>Viewer</string>
<key>LSHandlerRank</key><string>None</string><key>LSItemContentTypes</key><array><string>public.audio</string></array></dict></array>
</dict></plist>
P
# A fixed signature lets macOS remember the permission for the songs folder between builds.
ID="$(security find-identity -v -p codesigning | awk '/[0-9A-F]{40}/{print $2; exit}')"
codesign --force --timestamp=none -s "${ID:--}" "$W/Yoto.app"
rm -rf "$HERE/Yoto.app"; ditto "$W/Yoto.app" "$HERE/Yoto.app"; rm -rf "$W"
echo "Built $HERE/Yoto.app"
