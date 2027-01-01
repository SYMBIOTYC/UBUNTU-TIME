import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const installerPath = join(root, 'scripts', 'install-host-agent.sh');

test('host agent installer validates the enrolled config and credential before service activation', async () => {
  const script = await readFile(installerPath, 'utf8');

  assert.match(script, /Ubuntu Server 24\.04/);
  assert.match(script, /node.*22|22.*node/i);
  assert.match(script, /config\/agent\.json|\/etc\/ubuntu-time\/agent\.json/);
  assert.match(script, /host-token/);
  assert.match(script, /validateHostAgentConfig/);
  assert.match(script, /createCredentialFileProvider/);
  assert.match(script, /systemctl daemon-reload/);
  assert.match(script, /readonly SERVICE_NAME="ubuntu-time-agent\.service"/);
  assert.match(script, /systemctl enable --now "\$SERVICE_NAME"/);
});

test('host agent installer applies least-privilege ownership and only restarts its own service', async () => {
  const script = await readFile(installerPath, 'utf8');

  assert.match(script, /ubuntu-time:ubuntu-time/);
  assert.match(script, /0640/);
  assert.match(script, /0600/);
  assert.match(script, /systemd\/ubuntu-time-agent\.service/);
  assert.doesNotMatch(script, /systemctl\s+(?:stop|restart|disable)\s+(?:docker|containerd|cloudflared|ubuntu-time-(?:desktop|browser|novnc|vnc|xvfb))/);
  assert.doesNotMatch(script, /pkill|killall|reboot|shutdown/);
});

test('host agent installer does not echo credential contents or accept credentials as arguments', async () => {
  const script = await readFile(installerPath, 'utf8');

  assert.doesNotMatch(script, /echo\s+.*TOKEN|printf\s+.*TOKEN|--token\s+\$|process\.argv/);
  assert.match(script, /createCredentialFileProvider/);
});

test('host agent installer passes Bash syntax validation', () => {
  const result = spawnSync('bash', ['-n', installerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('host agent systemd lifecycle does not depend on Cloudflare Tunnel', async () => {
  const unit = await readFile(join(root, 'systemd', 'ubuntu-time-agent.service'), 'utf8');
  assert.match(unit, /After=network-online\.target/);
  assert.doesNotMatch(unit, /cloudflared\.service/);
});
