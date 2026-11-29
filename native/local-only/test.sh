#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD="$ROOT/build/local-only"
mkdir -p "$BUILD/module-cache"
xcrun swiftc -swift-version 6 -parse-as-library \
  -module-cache-path "$BUILD/module-cache" \
  "$ROOT/native/local-only/Usage.swift" "$ROOT/native/local-only/Tests.swift" \
  -o "$BUILD/reader-tests" -lsqlite3
"$BUILD/reader-tests"
