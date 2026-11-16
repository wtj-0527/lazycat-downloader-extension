#!/usr/bin/env bash
# End-to-end test: loads the extension in Chromium against a mock downloader.
# Requires: node, python3, openssl, a Chromium/Chrome binary (CHROME_PATH).
set -euo pipefail
cd "$(dirname "$0")/.."
export E2E_TMP="${E2E_TMP:-/tmp/lazycat-dl-e2e}"
: "${CHROME_PATH:?set CHROME_PATH to a Chromium/Chrome binary}"
mkdir -p "$E2E_TMP"; rm -f "$E2E_TMP/mock.jsonl"
[ -f "$E2E_TMP/cert.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -keyout "$E2E_TMP/key.pem" -out "$E2E_TMP/cert.pem" -days 2 -subj "/CN=downloader.demo.heiyu.space" 2>/dev/null
python3 -I tests/mock_server.py & MOCK=$!
trap 'kill $MOCK 2>/dev/null || true' EXIT
sleep 1
node tests/e2e.test.js
