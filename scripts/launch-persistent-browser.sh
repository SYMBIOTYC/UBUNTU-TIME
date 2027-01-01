#!/usr/bin/env bash
set -euo pipefail
PROFILE=/var/lib/ubuntu-time-desktop/browser-profile
mkdir -p "$PROFILE"
if command -v chromium-browser >/dev/null 2>&1; then
  exec chromium-browser --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --start-maximized about:blank
fi
if command -v chromium >/dev/null 2>&1; then
  exec chromium --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --start-maximized about:blank
fi
echo "No Chromium executable was found; install chromium-browser before enabling this service." >&2
exit 127
