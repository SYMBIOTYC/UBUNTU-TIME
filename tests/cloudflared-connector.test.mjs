import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('cloudflared runs as a dedicated account and reads the token from a protected file', async () => {
  const unit = await read('systemd/ubuntu-time-cloudflared.service');
  assert.match(unit, /User=cloudflared/);
  assert.match(unit, /Group=cloudflared/);
  assert.match(unit, /--token-file \/etc\/cloudflared\/ubuntu-time-desktop\/token/);
  assert.match(unit, /--metrics 127\.0\.0\.1:20241/);
  assert.match(unit, /Restart=always/);
  assert.match(unit, /NoNewPrivileges=true/);
  assert.match(unit, /ProtectSystem=strict/);
  assert.match(unit, /ProtectHome=true/);
  assert.match(unit, /RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK/);
  assert.ok(unit.includes('Requires=ubuntu-time-novnc.service'));
  assert.ok(unit.includes('PartOf=ubuntu-time-novnc.service'));
  assert.ok(unit.includes('ConditionPathIsReadable=/etc/cloudflared/ubuntu-time-desktop/token'));
  assert.doesNotMatch(unit, /--token\s+\S+/);
  assert.doesNotMatch(unit, /eyJ[A-Za-z0-9_-]{20}/);
});

test('connector installer fails closed without token, supported CLI and healthy local noVNC', async () => {
  const script = await read('scripts/install-cloudflared-connector.sh');
  assert.match(script, /EUID/);
  assert.match(script, /VERSION_ID/);
  assert.match(script, /24\.04/);
  assert.match(script, /TOKEN_DIR="\/etc\/cloudflared\/ubuntu-time-desktop"/);
  assert.match(script, /TOKEN_FILE="\$TOKEN_DIR\/token"/);
  assert.match(script, /\[\[ -f "\$TOKEN_FILE" && ! -L "\$TOKEN_FILE" && -s "\$TOKEN_FILE" \]\]/);
  assert.match(script, /additional hard links/);
  assert.match(script, /parent_mode/);
  assert.match(script, /chown root:root "\$TOKEN_DIR"/);
  assert.match(script, /chmod 0700 "\$TOKEN_DIR"/);
  assert.match(script, /mktemp \/usr\/share\/keyrings/);
  assert.match(script, /mv -f "\$keyring_tmp" "\$KEYRING_FILE"/);
  assert.match(script, /mv -f "\$source_tmp" "\$APT_SOURCE"/);
  assert.match(script, /2025\.4\.0/);
  assert.match(script, /dpkg --compare-versions/);
  assert.match(script, /pkg\.cloudflare\.com\/cloudflare-main\.gpg/);
  assert.match(script, /ubuntu-time-novnc\.service/);
  assert.match(script, /127\.0\.0\.1:6080\/vnc\.html/);
  assert.match(script, /127\.0\.0\.1:20241\/ready/);
  assert.match(script, /chmod 0640 "\$TOKEN_FILE"/);
  assert.match(script, /chown root:cloudflared "\$TOKEN_FILE"/);
  assert.match(script, /UNIT_NAME="ubuntu-time-cloudflared\.service"/);
  assert.match(script, /systemctl enable --now "\$UNIT_NAME"/);
  assert.doesNotMatch(script, /systemctl\s+(stop|restart|disable)\s+(ubuntu-time-agent|ubuntu-time-desktop|ubuntu-time-browser|ubuntu-time-vnc|ubuntu-time-novnc|docker|postgresql)/);
  assert.doesNotMatch(script, /cat "\$TOKEN_FILE"|echo .*TOKEN_FILE/);
  assert.doesNotMatch(script, /0\.0\.0\.0:(5900|6080|20241)/);
});

test('cloudflared installer and service never expose raw VNC or a tunnel token in process arguments', async () => {
  const script = await read('scripts/install-cloudflared-connector.sh');
  const unit = await read('systemd/ubuntu-time-cloudflared.service');
  assert.ok(unit.includes('--token-file /etc/cloudflared/ubuntu-time-desktop/token'));
  assert.ok(!unit.includes('--token '));
  assert.ok(!script.includes('TUNNEL_TOKEN='));
  assert.ok(!script.includes('--token '));
  assert.ok(script.includes('127.0.0.1:20241'));
});

test('desktop and cloudflared connector installers pass Bash syntax validation', async () => {
  for (const path of [
    'scripts/install-persistent-desktop.sh',
    'scripts/run-xvfb.sh',
    'scripts/launch-persistent-browser.sh',
    'scripts/install-cloudflared-connector.sh',
  ]) {
    const absolutePath = fileURLToPath(new URL('../' + path, import.meta.url));
    execFileSync('bash', ['-n', absolutePath], { stdio: 'pipe' });
  }
});


test('Tunnel metrics remain loopback-only and the connector is not hard-throttled', async () => {
  const unit = await read('systemd/ubuntu-time-cloudflared.service');
  const script = await read('scripts/install-cloudflared-connector.sh');
  assert.ok(unit.includes('--metrics 127.0.0.1:20241'));
  assert.ok(script.includes('metrics endpoint has a wildcard bind'));
  assert.doesNotMatch(unit, /CPUQuota=/);
  assert.doesNotMatch(unit, /MemoryMax=/);
});
