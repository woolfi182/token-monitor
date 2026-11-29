#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SOURCE="$ROOT/native/local-only"
BUILD="$ROOT/build/local-only"
APP="$BUILD/Token Monitor Local.app"
mkdir -p "$APP/Contents/MacOS" "$BUILD/module-cache"
ARCH="$(uname -m)"
xcrun swiftc -O -parse-as-library -swift-version 6 \
  -target "$ARCH-apple-macosx13.0" -module-cache-path "$BUILD/module-cache" \
  "$SOURCE/Usage.swift" "$SOURCE/App.swift" \
  -o "$APP/Contents/MacOS/TokenMonitorLocal" -lsqlite3
cp "$SOURCE/Info.plist" "$APP/Contents/Info.plist"
codesign --force --sign - --entitlements "$SOURCE/Local.entitlements" "$APP"
codesign --verify --strict --verbose=2 "$APP"
codesign -d --entitlements :- "$APP" > "$BUILD/signed-entitlements.plist"
python3 "$SOURCE/verify-entitlements.py" "$BUILD/signed-entitlements.plist"
printf 'Built %s\n' "$APP"
