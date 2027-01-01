#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly APP_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
readonly INSTALL_ROOT="/opt/ubuntu-time"
readonly CONFIG_DIR="/etc/ubuntu-time"
readonly CONFIG_FILE="/etc/ubuntu-time/agent.json"
readonly STATE_DIR="/var/lib/ubuntu-time"
readonly CREDENTIAL_FILE="${STATE_DIR}/host-token"
readonly SERVICE_FILE="/etc/systemd/system/ubuntu-time-agent.service"
readonly SERVICE_NAME="ubuntu-time-agent.service"
readonly NODE_BIN="/usr/bin/node"

fail() {
  printf 'ubuntu-time installer: %s\n' "$*" >&2
  exit 1
}

require_safe_regular_file() {
  local path="$1"
  [[ -f "$path" && ! -L "$path" ]] || fail "required regular file is missing or unsafe: $path"
  [[ "$(stat -c '%h' -- "$path")" == "1" ]] || fail "refusing a file with multiple hard links: $path"
}

[[ "$EUID" -eq 0 ]] || fail "run as root (sudo)"
[[ -r /etc/os-release ]] || fail "cannot identify operating system"
# Supported target: Ubuntu Server 24.04 LTS.
. /etc/os-release
[[ "${ID:-}" == "ubuntu" && "${VERSION_ID:-}" == "24.04" ]] || fail "requires Ubuntu Server 24.04"

command -v systemctl >/dev/null 2>&1 || fail "systemd is required"
command -v getent >/dev/null 2>&1 || fail "getent is required"
command -v stat >/dev/null 2>&1 || fail "stat is required"
[[ -x "$NODE_BIN" ]] || fail "Node.js 22 or newer must be installed at /usr/bin/node"

node_major="$("$NODE_BIN" -p 'Number(process.versions.node.split(".")[0])')"
[[ "$node_major" =~ ^[0-9]+$ ]] && (( node_major >= 22 )) || fail "Node.js 22 or newer is required"

[[ -f "${APP_ROOT}/src/host-agent.mjs" && -f "${APP_ROOT}/systemd/ubuntu-time-agent.service" ]] || fail "run this installer from a complete UBUNTU-TIME checkout"
require_safe_regular_file "$CONFIG_FILE"
require_safe_regular_file "$CREDENTIAL_FILE"
[[ -d "$CONFIG_DIR" && ! -L "$CONFIG_DIR" ]] || fail "unsafe config directory"
[[ -d "$STATE_DIR" && ! -L "$STATE_DIR" ]] || fail "unsafe state directory"
config_dir_mode="$(stat -c '%a' -- "$CONFIG_DIR")"
state_dir_mode="$(stat -c '%a' -- "$STATE_DIR")"
(( (8#$config_dir_mode & 0022) == 0 )) || fail "config directory must not be group/world writable"
(( (8#$state_dir_mode & 0022) == 0 )) || fail "state directory must not be group/world writable"
credential_mode="$(stat -c '%a' -- "$CREDENTIAL_FILE")"
(( (8#$credential_mode & 0077) == 0 )) || fail "host credential file must not be accessible to group or others"

# Validate the exact enrolled host ID, HTTPS control plane and credential format
# before changing ownership, installing files or starting the systemd service.
UBUNTU_TIME_AGENT_MODULE="${APP_ROOT}/src/host-agent.mjs" \
UBUNTU_TIME_AGENT_CONFIG="$CONFIG_FILE" \
UBUNTU_TIME_AGENT_CREDENTIAL="$CREDENTIAL_FILE" \
"$NODE_BIN" --input-type=module <<'NODE'
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const agent = await import(pathToFileURL(process.env.UBUNTU_TIME_AGENT_MODULE).href);
const config = JSON.parse(await readFile(process.env.UBUNTU_TIME_AGENT_CONFIG, 'utf8'));
agent.validateHostAgentConfig({
  ...config,
  bootId: 'installer-validation',
  agentVersion: config.agentVersion || '0.1.0',
});
await agent.createCredentialFileProvider(process.env.UBUNTU_TIME_AGENT_CREDENTIAL).read();
NODE

if ! getent group ubuntu-time >/dev/null 2>&1; then
  groupadd --system ubuntu-time
fi
if ! id ubuntu-time >/dev/null 2>&1; then
  useradd --system --gid ubuntu-time --home-dir "$STATE_DIR" --shell /usr/sbin/nologin --no-create-home ubuntu-time
fi

install -d -o root -g ubuntu-time -m 0750 "$CONFIG_DIR"
install -d -o ubuntu-time -g ubuntu-time -m 0700 "$STATE_DIR"
chown root:ubuntu-time "$CONFIG_FILE"
chmod 0640 "$CONFIG_FILE"
chown ubuntu-time:ubuntu-time "$CREDENTIAL_FILE"
chmod 0600 "$CREDENTIAL_FILE"

install -d -o root -g root -m 0755 "$INSTALL_ROOT/src"
source_root="$(realpath -- "$APP_ROOT")"
target_root="$(realpath -- "$INSTALL_ROOT" 2>/dev/null || true)"
if [[ "$source_root" != "$target_root" ]]; then
  install -o root -g root -m 0644 "${APP_ROOT}/src/host-agent.mjs" "${INSTALL_ROOT}/src/host-agent.mjs"
fi
install -o root -g root -m 0644 "${APP_ROOT}/systemd/ubuntu-time-agent.service" "$SERVICE_FILE"

was_active=0
if systemctl is-active --quiet "$SERVICE_NAME"; then
  was_active=1
fi

systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"
if (( was_active )); then
  systemctl restart "$SERVICE_NAME"
fi
systemctl is-active --quiet "$SERVICE_NAME" || fail "host agent did not become active"

printf 'ubuntu-time host agent installed; service=%s\n' "$SERVICE_NAME"
