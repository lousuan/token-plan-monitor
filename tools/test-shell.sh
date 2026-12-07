#!/usr/bin/env bash
# Start a fresh headless GNOME Shell, install/enable the packaged extension,
# and run the smoke test without logging out of the current session.
# Usage: tools/test-shell.sh
set -euo pipefail
cd "$(dirname "$0")/.."

tools/package.sh >/dev/null
UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json | head -1)
ZIP="dist/${UUID}.shell-extension.zip"

LOG=$(mktemp "${TMPDIR:-/tmp}/token-plan-monitor-test.XXXXXX.log")
trap 'rm -f "$LOG"' EXIT

set +e
dbus-run-session -- gnome-shell-test-tool \
    --headless \
    --extension "$ZIP" \
    tests/shell/smoke.js >"$LOG" 2>&1
rc=$?
set -e

if [ "$rc" -ne 0 ] || ! grep -q "token-plan-monitor smoke test passed" "$LOG"; then
    echo "shell smoke test failed (exit $rc); last log lines:" >&2
    tail -100 "$LOG" >&2
    exit 1
fi

grep "token-plan-monitor smoke test passed" "$LOG"
