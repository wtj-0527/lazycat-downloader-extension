#!/usr/bin/env bash
# Build dist/lazycat-downloader-extension-<version>.zip (unzip, then "Load unpacked" in chrome://extensions).
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
NAME=lazycat-downloader-extension
OUT="dist/$NAME-$VERSION.zip"
rm -rf "dist/$NAME" "$OUT"; mkdir -p "dist/$NAME"
cp -r manifest.json background.js content.js lib pages icons LICENSE README.md "dist/$NAME/"
(cd dist && zip -qrX "$NAME-$VERSION.zip" "$NAME")
rm -rf "dist/$NAME"
sha256sum "$OUT"
