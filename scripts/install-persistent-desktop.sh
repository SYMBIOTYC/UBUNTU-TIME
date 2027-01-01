#!/usr/bin/env bash
set -euo pipefail
readonly DESKTOP_USER="ubuntu-desktop"
readonly HOST_AGENT_USER="ubuntu-time"
readonly DESKTOP_HOME="/home/ubuntu-desktop"
readonly CONFIG_DIR="/etc/ubuntu-time-desktop"
readonly VNC_PASSWORD_FILE="$CONFIG_DIR/vnc.pass"
readonly REPO_ROOT="$(cd -- "$(dirname -- "$0")/.." && pwd)"
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
[[ "$EUID" -eq 0 ]] || fail "Run this installer with sudo/root."
[[ -r /etc/os-release ]] || fail "Cannot identify the operating system."
# shellcheck disable=SC1091
source /etc/os-release
[[ "$ID" == "ubuntu" && "$VERSION_ID" == "24.04" ]] || fail "Only Ubuntu Server 24.04 is supported."
command -v systemctl >/dev/null 2>&1 || fail "systemd is required."
command -v apt-get >/dev/null 2>&1 || fail "apt-get is required."
if [[ -S /tmp/.X11-unix/X99 ]] && ! systemctl is-active --quiet ubuntu-time-xvfb.service; then
  fail "Display :99 is already in use by another process; refusing to replace it."
fi
for required in \
  scripts/run-xvfb.sh \
  scripts/launch-persistent-browser.sh \
  systemd/ubuntu-time-xvfb.service \
  systemd/ubuntu-time-desktop.service \
  systemd/ubuntu-time-browser.service \
  systemd/ubuntu-time-vnc.service \
  systemd/ubuntu-time-novnc.service
do
  [[ -f "$REPO_ROOT/$required" ]] || fail "Missing repository file: $required"
done
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  xvfb xfce4 xfce4-goodies dbus-x11 \
  x11vnc novnc websockify xauth openssl snapd \
  chromium-browser
if ! id "$HOST_AGENT_USER" >/dev/null 2>&1; then
  useradd --system --user-group --create-home --home-dir /var/lib/ubuntu-time --shell /usr/sbin/nologin "$HOST_AGENT_USER"
fi
if ! id "$DESKTOP_USER" >/dev/null 2>&1; then
  useradd --create-home --user-group --home-dir "$DESKTOP_HOME" --shell /usr/sbin/nologin "$DESKTOP_USER"
fi
install -d -o "$DESKTOP_USER" -g "$DESKTOP_USER" -m 0700 \
  "$DESKTOP_HOME" "$DESKTOP_HOME/snap/chromium/common/chromium-profile" "$DESKTOP_HOME/.config"
install -d -o root -g "$DESKTOP_USER" -m 0750 "$CONFIG_DIR"
install -d -o root -g root -m 0755 /usr/local/libexec
install -o root -g root -m 0755 "$REPO_ROOT/scripts/run-xvfb.sh" /usr/local/libexec/ubuntu-time-run-xvfb
install -o root -g root -m 0755 "$REPO_ROOT/scripts/launch-persistent-browser.sh" /usr/local/libexec/ubuntu-time-launch-browser
for unit in \
  ubuntu-time-xvfb.service \
  ubuntu-time-desktop.service \
  ubuntu-time-browser.service \
  ubuntu-time-vnc.service \
  ubuntu-time-novnc.service
  ubuntu-time-novnc.service
do
  install -o root -g root -m 0644 "$REPO_ROOT/systemd/$unit" "/etc/systemd/system/$unit"
done
if [[ ! -s "$VNC_PASSWORD_FILE" ]]; then
  printf 'Set the local VNC password. It is stored in %s and is not printed.\n' "$VNC_PASSWORD_FILE"
  x11vnc -storepasswd "$VNC_PASSWORD_FILE" || fail "VNC password setup failed."
fi
chown root:"$DESKTOP_USER" "$VNC_PASSWORD_FILE"
chmod 0640 "$VNC_PASSWORD_FILE"
systemctl daemon-reload
systemctl enable --now \
  ubuntu-time-xvfb.service \
  ubuntu-time-desktop.service \
  ubuntu-time-browser.service \
  ubuntu-time-vnc.service \
  ubuntu-time-novnc.service
units=(
  ubuntu-time-xvfb.service
  ubuntu-time-desktop.service
  ubuntu-time-browser.service
  ubuntu-time-vnc.service
  ubuntu-time-novnc.service
)
for attempt in $(seq 1 20); do
  all_active=true
  for unit in "${units[@]}"; do
    systemctl is-active --quiet "$unit" || all_active=false
  done
  [[ "$all_active" == "true" ]] && break
  sleep 1
done
for unit in "${units[@]}"; do
  if ! systemctl is-active --quiet "$unit"; then
    journalctl -u "$unit" -n 50 --no-pager >&2 || true
    fail "Desktop service failed to become active: $unit"
  fi
done
listeners="$(ss -ltnH)"
grep -Fq '127.0.0.1:5900' <<< "$listeners" || fail "VNC is not listening on 127.0.0.1:5900."
grep -Fq '127.0.0.1:6080' <<< "$listeners" || fail "noVNC is not listening on 127.0.0.1:6080."
curl --fail --silent --show-error http://127.0.0.1:6080/vnc.html -o /dev/null \
  || fail "noVNC HTTP health check failed."
printf '\nPersistent desktop services are active and loopback listeners verified.\n'
printf 'VNC: 127.0.0.1:5900; noVNC: 127.0.0.1:6080.\n'
printf 'The separate ubuntu-time-agent.service was not started, stopped or modified.\n'
printf 'Do not create desktop DNS/Tunnel ingress until host enrollment is complete.\n'
