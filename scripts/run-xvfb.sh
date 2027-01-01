#!/usr/bin/env bash
set -euo pipefail
DISPLAY=:0
XAUTHORITY=/var/lib/ubuntu-time-desktop/.Xauthority
SCREEN=1920x1080x24
mkdir -p "$(dirname "$XAUTHORITY")"
chmod 0700 "$(dirname "$XAUTHORITY")"
if [[ ! -s "$XAUTHORITY" ]]; then
  cookie="$(/usr/bin/openssl rand -hex 16)"
  /usr/bin/xauth -f "$XAUTHORITY" add "$DISPLAY" MIT-MAGIC-COOKIE-1 "$cookie"
  chmod 0600 "$XAUTHORITY"
fi
exec /usr/bin/Xvfb "$DISPLAY" -screen 0 "$SCREEN" -nolisten tcp -noreset -auth "$XAUTHORITY"
