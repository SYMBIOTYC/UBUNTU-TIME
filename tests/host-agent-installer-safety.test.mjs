import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const installerPath = join(root, 'scripts', 'install-host-agent.sh');

test('host agent installer passes Bash syntax validation', () => {
  const result = spawnSync('bash', ['-n', installerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('host agent systemd lifecycle is independent from Cloudflare Tunnel', async () => {
  const unit = await readFile(join(root, 'systemd', 'ubuntu-time-agent.service'), 'utf8');
  assert.match(unit, /After=network-online\.target/);
  assert.doesNotMatch(unit, /cloudflared\.service/);
  assert.match(unit, /User=ubuntu-time/);
  assert.match(unit, /StateDirectory=ubuntu-time/);
});

test('installer cannot stop or restart desktop, tunnel, container or user workloads', async () => {
  const script = await readFile(installerPath, 'utf8');
  assert.doesNotMatch(
    script,
    /systemctl\s+(?:stop|restart|disable)\s+(?:docker|containerd|cloudflared|ubuntu-time-(?:desktop|browser|novnc|vnc|xvfb))/,
  );
  assert.doesNotMatch(script, /pkill|killall|reboot|shutdown/);
  assert.doesNotMatch(script, /echo\s+.*TOKEN|printf\s+.*TOKEN|--token\s+\$|process\.argv/);
});
