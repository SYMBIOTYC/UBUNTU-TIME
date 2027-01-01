#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly NODE_MAJOR="22"
readonly NODE_BIN="/usr/bin/node"
readonly NODE_SOURCE_URL="https://deb.nodesource.com/node_${NODE_MAJOR}.x"
readonly NODE_KEY_URL="https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key"
readonly EXPECTED_NODE_SOURCE_FINGERPRINT="6F71F525282841EEDAF851B42F59B5F99B1BE0B4"
readonly KEYRING="/etc/apt/keyrings/symbiotyc-nodesource.gpg"
readonly SOURCE_FILE="/etc/apt/sources.list.d/symbiotyc-nodesource.sources"

fail() {
  printf 'ubuntu-time Node.js bootstrap: %s\n' "$*" >&2
  exit 1
}

verify_node_runtime() {
  [[ -x "$NODE_BIN" ]] || fail "Node.js is not installed at $NODE_BIN"
  local version major
  version="$("$NODE_BIN" --version)"
  [[ "$version" =~ ^v([0-9]+)\. ]] || fail "unexpected Node.js version output"
  major="${BASH_REMATCH[1]}"
  (( major >= 22 )) || fail "Node.js 22 or newer is required; found $version"
  printf 'Node.js prerequisite ready: %s\n' "$version"
}

verify_keyring() {
  local key_file="$1"
  local fingerprint
  fingerprint="$(gpg --batch --with-colons --show-keys --fingerprint "$key_file" 2>/dev/null \
    | awk -F: '$1 == "fpr" { print $10; exit }')"
  [[ "$fingerprint" == "$EXPECTED_NODE_SOURCE_FINGERPRINT" ]] \
    || fail "NodeSource signing-key fingerprint mismatch; refusing repository configuration"
}

readonly OS_RELEASE="/etc/os-release"
[[ "$EUID" -eq 0 ]] || fail "run as root (sudo)"
[[ -r "$OS_RELEASE" ]] || fail "cannot identify operating system"
. "$OS_RELEASE"
[[ "${ID:-}" == "ubuntu" && "${VERSION_ID:-}" == "24.04" ]] \
  || fail "requires Ubuntu Server 24.04"

if [[ -x "$NODE_BIN" ]]; then
  existing_major="$("$NODE_BIN" -p 'Number(process.versions.node.split(".")[0])')"
  [[ "$existing_major" =~ ^[0-9]+$ ]] || fail "cannot parse installed Node.js version"
  if (( existing_major >= 22 )); then
    verify_node_runtime
    exit 0
  fi
fi

architecture="$(dpkg --print-architecture)"
case "$architecture" in
  amd64|arm64) ;;
  *) fail "NodeSource Node.js 22 bootstrap supports amd64 and arm64; found $architecture" ;;
esac

command -v apt-get >/dev/null 2>&1 || fail "apt-get is required"
need_node_tools=0
command -v gpg >/dev/null 2>&1 || need_node_tools=1
if [[ ! -e "$KEYRING" && ! -L "$KEYRING" ]]; then
  command -v curl >/dev/null 2>&1 || need_node_tools=1
fi
if (( need_node_tools )); then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl gnupg
fi

# Do not silently replace another administrator's NodeSource or Node.js APT setup.
for candidate in /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; do
  [[ -f "$candidate" && ! -L "$candidate" ]] || continue
  grep -q "deb.nodesource.com" "$candidate" || continue
  [[ "$candidate" == "$SOURCE_FILE" ]] \
    || fail "existing NodeSource configuration detected at $candidate; review it manually before continuing"
done

# An existing Symbiotyc-managed source must match the exact pinned Node.js 22 repo.
expected_source="$(cat <<EOF
Types: deb
URIs: ${NODE_SOURCE_URL}
Suites: nodistro
Components: main
Architectures: ${architecture}
Signed-By: ${KEYRING}
EOF
)"
if [[ -e "$SOURCE_FILE" || -L "$SOURCE_FILE" ]]; then
  [[ -f "$SOURCE_FILE" && ! -L "$SOURCE_FILE" ]] || fail "NodeSource APT source path exists but is not a regular file"
  [[ "$(cat "$SOURCE_FILE")" == "$expected_source" ]] \
    || fail "existing Symbiotyc NodeSource source differs; refusing to overwrite it"
fi

if [[ -e "$KEYRING" || -L "$KEYRING" ]]; then
  [[ -f "$KEYRING" && ! -L "$KEYRING" ]] || fail "NodeSource keyring path exists but is not a regular file"
  verify_keyring "$KEYRING"
else
  tmp_dir="$(mktemp -d /tmp/ubuntu-time-nodejs.XXXXXX)"
  trap 'rm -rf -- "$tmp_dir"' EXIT
  curl --fail --silent --show-error --location --retry 3 --connect-timeout 15 \
    "$NODE_KEY_URL" --output "$tmp_dir/nodesource.asc"
  verify_keyring "$tmp_dir/nodesource.asc"
  gpg --batch --yes --dearmor --output "$tmp_dir/nodesource.gpg" "$tmp_dir/nodesource.asc"

  install -d -o root -g root -m 0755 /etc/apt/keyrings
  key_tmp="$(mktemp /etc/apt/keyrings/.symbiotyc-nodesource.XXXXXX)"
  install -o root -g root -m 0644 "$tmp_dir/nodesource.gpg" "$key_tmp"
  if [[ -e "$KEYRING" || -L "$KEYRING" ]]; then
    rm -f -- "$key_tmp"
    verify_keyring "$KEYRING"
  else
    mv -T -- "$key_tmp" "$KEYRING"
  fi
fi

if [[ ! -e "$SOURCE_FILE" ]]; then
  install -d -o root -g root -m 0755 /etc/apt/sources.list.d
  source_tmp="$(mktemp /etc/apt/sources.list.d/.symbiotyc-nodesource.XXXXXX)"
  printf '%s\n' "$expected_source" > "$source_tmp"
  chmod 0644 "$source_tmp"
  if [[ -e "$SOURCE_FILE" || -L "$SOURCE_FILE" ]]; then
    rm -f -- "$source_tmp"
    [[ -f "$SOURCE_FILE" && ! -L "$SOURCE_FILE" ]] || fail "NodeSource source path changed during setup"
    [[ "$(cat "$SOURCE_FILE")" == "$expected_source" ]] || fail "NodeSource source changed during setup"
  else
    mv -T -- "$source_tmp" "$SOURCE_FILE"
  fi
fi

verify_keyring "$KEYRING"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nodejs
verify_node_runtime
