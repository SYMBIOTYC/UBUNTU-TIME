import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('persistent desktop installer is explicit, idempotent and Ubuntu 24.04-only', async () => {
  const script = await read('scripts/install-persistent-desktop.sh');
  assert.match(script, /set -euo pipefail/);
  assert.match(script, /EUID/);
  assert.match(script, /VERSION_ID/);
  assert.match(script, /24\.04/);
  assert.ok(script.includes('useradd --create-home --user-group --home-dir "$DESKTOP_HOME"'));
  assert.match(script, /DESKTOP_USER="ubuntu-desktop"/);
  assert.ok(script.includes('useradd --create-home --user-group --home-dir "$DESKTOP_HOME"'));
  assert.match(script, /systemctl daemon-reload/);
  assert.match(script, /systemctl enable --now/);
  assert.match(script, /x11vnc -storepasswd/);
  assert.ok(script.includes('install -d -o root -g "$DESKTOP_USER" -m 0750 "$CONFIG_DIR"'));
  assert.match(script, /systemctl is-active --quiet/);
  assert.ok(script.includes("127.0.0.1:5900"));
  assert.ok(script.includes("127.0.0.1:6080"));
  assert.ok(script.includes("http://127.0.0.1:6080/vnc.html"));
  assert.ok(script.includes('chmod 0640 "$VNC_PASSWORD_FILE"'));
  assert.doesNotMatch(script, /0\.0\.0\.0:5900|0\.0\.0\.0:6080/);
  assert.equal(script.includes('curl | bash'), false);
});

test('Xvfb runs a protected local display without listening on TCP', async () => {
  const service = await read('systemd/ubuntu-time-xvfb.service');
  const launcher = await read('scripts/run-xvfb.sh');
  assert.match(service, /User=ubuntu-desktop/);
  assert.ok(service.includes('ubuntu-time-run-xvfb'));
  assert.match(launcher, /DISPLAY=:99/);
  assert.ok(launcher.includes('/usr/bin/Xvfb'));
  assert.match(launcher, /-nolisten tcp/);
  assert.match(launcher, /-auth/);
  assert.doesNotMatch(launcher, /-ac(\s|$)/);
});

test('desktop session and browser use persistent host-owned state', async () => {
  const desktop = await read('systemd/ubuntu-time-desktop.service');
  const browser = await read('systemd/ubuntu-time-browser.service');
  const launcher = await read('scripts/launch-persistent-browser.sh');
  assert.match(desktop, /User=ubuntu-desktop/);
  assert.match(desktop, /dbus-run-session.*startxfce4/);
  assert.match(browser, /User=ubuntu-desktop/);
  assert.match(browser, /After=ubuntu-time-desktop\.service/);
  assert.match(browser, /PartOf=ubuntu-time-desktop\.service/);
  assert.match(launcher, /chromium-profile/);
  assert.match(launcher, /--user-data-dir/);
  assert.doesNotMatch(launcher, /--no-sandbox/);
});

test('VNC and noVNC are private loopback services with separate systemd lifecycles', async () => {
  const vnc = await read('systemd/ubuntu-time-vnc.service');
  const novnc = await read('systemd/ubuntu-time-novnc.service');
  assert.match(vnc, /User=ubuntu-desktop/);
  assert.match(vnc, /-localhost/);
  assert.match(vnc, /-rfbport 5900/);
  assert.match(vnc, /-rfbauth \/etc\/ubuntu-time-desktop\/vnc\.pass/);
  assert.match(novnc, /User=ubuntu-desktop/);
  assert.match(novnc, /127\.0\.0\.1:6080/);
  assert.match(novnc, /127\.0\.0\.1:5900/);
  assert.doesNotMatch(vnc + novnc, /0\.0\.0\.0/);
});

test('desktop installer does not start, stop or modify the host agent or user application services', async () => {
  const script = await read('scripts/install-persistent-desktop.sh');
  assert.doesNotMatch(script, /systemctl\s+(stop|restart|disable)\s+(ubuntu-time-agent|docker|cloudflared|postgresql)/);
  assert.doesNotMatch(script, /pkill|killall|reboot|shutdown/);
});


test('all desktop installer scripts pass bash syntax validation', async () => {
  for (const path of [
    'scripts/run-xvfb.sh',
    'scripts/launch-persistent-browser.sh',
    'scripts/install-persistent-desktop.sh',
  ]) {
    const absolutePath = fileURLToPath(new URL('../' + path, import.meta.url));
    execFileSync('bash', ['-n', absolutePath], { stdio: 'pipe' });
  }
});
