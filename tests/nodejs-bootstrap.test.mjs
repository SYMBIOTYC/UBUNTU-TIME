import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = join(root, 'scripts', 'install-nodejs-22.sh');

test('Node.js prerequisite installer is restricted to Ubuntu Server 24.04 and supported architectures', async () => {
  const script = await readFile(scriptPath, 'utf8');
  assert.match(script, /VERSION_ID.*24\.04/);
  assert.match(script, /amd64.*arm64|arm64.*amd64/);
  assert.match(script, /NODE_MAJOR="22"/);
});

test('NodeSource repository key is fingerprint-pinned and scoped to its own apt source', async () => {
  const script = await readFile(scriptPath, 'utf8');
  assert.match(script, /6F71F525282841EEDAF851B42F59B5F99B1BE0B4/);
  assert.match(script, /KEYRING="\/etc\/apt\/keyrings\/symbiotyc-nodesource\.gpg"/);
  assert.match(script, /Signed-By: \$\{KEYRING\}/);
  assert.match(script, /https:\/\/deb\.nodesource\.com\/node_\$\{?NODE_MAJOR/);
  assert.match(script, /Suites: nodistro/);
});

test('Node.js installer does not execute downloaded scripts or overwrite existing apt configuration', async () => {
  const script = await readFile(scriptPath, 'utf8');
  assert.doesNotMatch(script, /curl[^\n]*\|\s*(?:sudo\s+)?(?:bash|sh)/i);
  assert.doesNotMatch(script, /rm\s+-f\s+.*nodesource|rm\s+-rf\s+\/etc\/apt/i);
  assert.doesNotMatch(script, /apt(?:-get)?\s+(?:full-upgrade|dist-upgrade)/);
  assert.match(script, /refusing to overwrite|configuration already exists|already configured/i);
});

test('Node.js installer verifies the installed runtime major version', async () => {
  const script = await readFile(scriptPath, 'utf8');
  assert.match(script, /\/usr\/bin\/node/);
  assert.match(script, /existing_major|major/);
  assert.match(script, /22/);
  assert.match(script, /"\$NODE_BIN" --version/);
});

test('Node.js installer passes Bash syntax validation', () => {
  const result = spawnSync('bash', ['-n', scriptPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});


test('host prerequisite smoke workflow runs manually and on scoped pull requests without production secrets', async () => {
  const workflow = await readFile(join(root, '.github', 'workflows', 'host-prerequisite-bootstrap.yml'), 'utf8');
  const lines = workflow.split(String.fromCharCode(10));
  const pullRequestIndex = lines.indexOf('  pull_request:');
  assert.notEqual(pullRequestIndex, -1, 'pull_request trigger must be configured');
  const workflowDispatchIndex = lines.indexOf('  workflow_dispatch:');
  assert.ok(workflowDispatchIndex > pullRequestIndex, 'manual trigger must follow pull_request');
  const pullRequest = lines.slice(pullRequestIndex, workflowDispatchIndex).join(' ');
  assert.ok(pullRequest.includes('      - "scripts/install-nodejs-22.sh"'));
  assert.ok(pullRequest.includes('      - ".github/workflows/host-prerequisite-bootstrap.yml"'));
  assert.ok(workflow.includes('runs-on: ubuntu-24.04'));
  assert.ok(workflow.includes('scripts/install-nodejs-22.sh'));
  assert.ok(workflow.includes('/usr/bin/node --version'));
  assert.ok(workflow.includes('permissions:' + String.fromCharCode(10) + '  contents: read'));
  assert.ok(!workflow.includes('id-token: write'));
  assert.ok(!workflow.includes('secrets.'));
  assert.ok(!workflow.includes('cloudflare'));
  assert.ok(!workflow.includes('registry/workers/register'));
  const triggers = lines.slice(0, lines.indexOf('permissions:')).join(' ');
  assert.ok(!triggers.includes('push:'));
  assert.ok(!triggers.includes('schedule:'));
  assert.ok(!triggers.includes('pull_request_target:'));
});


test('policy test workflow runs on pull requests that change any GitHub workflow', async () => {
  const policy = await readFile(join(root, '.github', 'workflows', 'policy-tests.yml'), 'utf8');
  const lines = policy.split(String.fromCharCode(10));
  const pullRequestIndex = lines.indexOf('  pull_request:');
  assert.notEqual(pullRequestIndex, -1, 'pull_request trigger must be configured');
  const workflowDispatchIndex = lines.indexOf('  workflow_dispatch:');
  assert.ok(workflowDispatchIndex > pullRequestIndex, 'workflow_dispatch trigger must follow pull_request');
  const pullRequest = lines.slice(pullRequestIndex, workflowDispatchIndex).join(' ');
  assert.ok(pullRequest.includes('      - ".github/workflows/**"'));
});