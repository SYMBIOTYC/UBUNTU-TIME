#!/usr/bin/env bash
set -euo pipefail

readonly TOKEN_DIR="/etc/cloudflared/ubuntu-time-desktop"
readonly TOKEN_FILE="$TOKEN_DIR/token"
readonly KEYRING_FILE="/usr/share/keyrings/cloudflare-main.gpg"
readonly APT_SOURCE="/etc/apt/sources.list.d/cloudflared.list"
readonly CLOUDFLARED_BIN="/usr/bin/cloudflared"
readonly MIN_CLOUDFLARED_VERSION="2025.4.0"
readonly UNIT_NAME="ubuntu-time-cloudflared.service"
readonly REPO_ROOT="$(cd -- "$(dirname -- "$0")/.." && pwd)"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "$EUID" -eq 0 ]] || fail "Run this installer with sudo/root."
[[ -r /etc/os-release ]] || fail "Cannot identify the operating system."
# shellcheck disable=SC1091
source /etc/os-release
[[ "$ID" == "ubuntu" && "$VERSION_ID" == "24.04" ]] \
  || fail "Only Ubuntu Server 24.04 is supported."
command -v apt-get >/dev/null 2>&1 || fail "apt-get is required."
command -v curl >/dev/null 2>&1 || fail "curl is required."
command -v systemctl >/dev/null 2>&1 || fail "systemd is required."
command -v ss >/dev/null 2>&1 || fail "iproute2/ss is required."
command -v dpkg >/dev/null 2>&1 || fail "dpkg is required."

[[ -f "$REPO_ROOT/systemd/ubuntu-time-cloudflared.service" ]] \
  || fail "Missing systemd/ubuntu-time-cloudflared.service."

[[ -d /etc/cloudflared && ! -L /etc/cloudflared ]] \
  || fail "/etc/cloudflared must be a real directory, not a symlink."
parent_uid="$(stat -c '%u' /etc/cloudflared)"
parent_mode="$(stat -c '%a' /etc/cloudflared)"
[[ "$parent_uid" -eq 0 ]] \
  || fail "/etc/cloudflared must be owned by root."
if (( (8#$parent_mode & 0022) != 0 )); then
  fail "/etc/cloudflared must not be group/world writable."
fi
[[ -d "$TOKEN_DIR" && ! -L "$TOKEN_DIR" ]] \
  || fail "Tunnel token directory must exist and must not be a symlink: $TOKEN_DIR."
chown root:root "$TOKEN_DIR"
chmod 0700 "$TOKEN_DIR"
[[ -f "$TOKEN_FILE" && ! -L "$TOKEN_FILE" && -s "$TOKEN_FILE" ]] \
  || fail "Tunnel token must be a non-empty regular file, not a symlink."
token_links="$(stat -c '%h' "$TOKEN_FILE")"
[[ "$token_links" -eq 1 ]] \
  || fail "Tunnel token file must not have additional hard links."
token_bytes="$(stat -c '%s' "$TOKEN_FILE")"
[[ "$token_bytes" -ge 100 && "$token_bytes" -le 8192 ]] \
  || fail "Tunnel token file has an unexpected size; its contents were not displayed."

for unit in \
  ubuntu-time-xvfb.service \
  ubuntu-time-desktop.service \
  ubuntu-time-browser.service \
  ubuntu-time-vnc.service \
  ubuntu-time-novnc.service
do
  systemctl is-active --quiet "$unit" \
    || fail "Required desktop service is not active: $unit"
done
systemctl is-active --quiet ubuntu-time-novnc.service \
  || fail "ubuntu-time-novnc.service must be active before starting the Tunnel."
listeners="$(ss -ltnH)"
grep -Fq '127.0.0.1:5900' <<< "$listeners" \
  || fail "VNC must listen on 127.0.0.1:5900 only."
grep -Fq '127.0.0.1:6080' <<< "$listeners" \
  || fail "noVNC must listen on 127.0.0.1:6080 only."
if grep -Eq '(^|[[:space:]])(\*|0\.0\.0\.0|\[::\]):(5900|6080)([[:space:]]|$)' <<< "$listeners"; then
  fail "VNC/noVNC has a wildcard listener; public RFB/WebSocket binds are forbidden."
fi
curl --fail --silent --show-error http://127.0.0.1:6080/vnc.html -o /dev/null \
  || fail "Local noVNC origin health check failed."

install -d -o root -g root -m 0755 /usr/share/keyrings /etc/apt/sources.list.d
keyring_tmp="$(mktemp /usr/share/keyrings/.cloudflare-main.gpg.XXXXXX)"
source_tmp="$(mktemp /etc/apt/sources.list.d/.cloudflared.list.XXXXXX)"
trap 'rm -f "$keyring_tmp" "$source_tmp"' EXIT
curl --fail --silent --show-error --location \
  https://pkg.cloudflare.com/cloudflare-main.gpg \
  --output "$keyring_tmp"
chown root:root "$keyring_tmp"
chmod 0644 "$keyring_tmp"
mv -f "$keyring_tmp" "$KEYRING_FILE"

printf '%s\n' \
  "deb [signed-by=$KEYRING_FILE] https://pkg.cloudflare.com/cloudflared any main" \
  > "$source_tmp"
chown root:root "$source_tmp"
chmod 0644 "$source_tmp"
mv -f "$source_tmp" "$APT_SOURCE"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends cloudflared

[[ -x "$CLOUDFLARED_BIN" ]] || fail "cloudflared executable was not installed at $CLOUDFLARED_BIN."
cloudflared_version="$("$CLOUDFLARED_BIN" --version 2>/dev/null | awk 'NR == 1 { print $3 }')"
cloudflared_version="${cloudflared_version#v}"
[[ -n "$cloudflared_version" ]] || fail "Unable to read the installed cloudflared version."
dpkg --compare-versions "$cloudflared_version" ge "$MIN_CLOUDFLARED_VERSION" \
  || fail "cloudflared $MIN_CLOUDFLARED_VERSION or later is required for --token-file."

if ! id cloudflared >/dev/null 2>&1; then
  useradd --system --user-group --create-home \
    --home-dir /var/lib/cloudflared \
    --shell /usr/sbin/nologin \
    cloudflared
fi

install -d -o root -g cloudflared -m 0750 "$TOKEN_DIR"
chown root:cloudflared "$TOKEN_FILE"
chmod 0640 "$TOKEN_FILE"

install -o root -g root -m 0644 \
  "$REPO_ROOT/systemd/ubuntu-time-cloudflared.service" \
  "/etc/systemd/system/$UNIT_NAME"

systemctl daemon-reload
systemctl enable --now "$UNIT_NAME"

ready=false
for attempt in $(seq 1 60); do
  if curl --fail --silent --show-error \
    http://127.0.0.1:20241/ready -o /dev/null 2>/dev/null; then
    ready=true
    break
  fi
  sleep 1
done

if [[ "$ready" != "true" ]]; then
  journalctl -u "$UNIT_NAME" -n 80 --no-pager >&2 || true
  fail "Cloudflare Tunnel did not become ready. Token contents were not displayed."
fi

listeners="$(ss -ltnH)"
grep -Fq '127.0.0.1:20241' <<< "$listeners" \
  || fail "cloudflared metrics/readiness endpoint is not bound to loopback."
if grep -Eq '(^|[[:space:]])(\*|0\.0\.0\.0|\[::\]):20241([[:space:]]|$)' <<< "$listeners"; then
  fail "cloudflared metrics endpoint has a wildcard bind; loopback only is required."
fi

printf 'Cloudflare Tunnel connector is active and ready.\n'
printf 'Metrics/readiness: 127.0.0.1:20241 (loopback only).\n'
printf 'Origin: 127.0.0.1:6080; VNC remains 127.0.0.1:5900 (loopback only).\n'
printf 'No DNS record or Cloudflare ingress policy was changed by this installer.\n'
