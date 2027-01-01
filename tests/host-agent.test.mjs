import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createCredentialFileProvider,
  createFileCredentialRotationStore,
  createHostAgent,
  readOrCreateHostId,
  validateHostAgentConfig,
} from '../src/host-agent.mjs';

const config = {
  controlPlaneUrl: 'https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev',
  hostId: 'ubuntu-primary-01',
  bootId: 'boot-id-001',
  agentVersion: '0.1.0',
};

function dependencies(overrides = {}) {
  let sequence = 0;
  return {
    tokenProvider: { read: async () => 'swk_' + 'A'.repeat(43) },
    sequenceStore: { next: async () => ++sequence },
    healthProbe: async () => ({
      state: 'healthy',
      load1m: 0.25,
      memoryTotalBytes: 1024,
      memoryAvailableBytes: 512,
      uptimeSeconds: 123,
    }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, workerId: 'ubuntu-primary-01' }),
    }),
    now: () => new Date('2027-01-01T12:00:00.000Z'),
    ...overrides,
  };
}

test('host heartbeat uses the deployed Cloud-Compute Worker Registry contract', async () => {
  const calls = [];
  const agent = createHostAgent(config, dependencies({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ ok: true, workerId: 'ubuntu-primary-01' }) };
    },
  }));

  const result = await agent.heartbeat();

  assert.equal(result.accepted, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, config.controlPlaneUrl + '/v1/registry/heartbeat');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer ' + 'swk_' + 'A'.repeat(43));
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.bootId, 'boot-id-001');
  assert.equal(payload.sequence, 1);
  assert.equal(payload.agentVersion, '0.1.0');
  assert.equal(payload.health.state, 'healthy');
  assert.deepEqual(Object.keys(payload).sort(), ['agentVersion', 'bootId', 'health', 'hostId', 'sequence']);
  assert.equal(Object.hasOwn(payload, 'observedAt'), false);
  assert.equal(Object.hasOwn(payload, 'tenantId'), false);
  assert.equal(Object.hasOwn(payload, 'projectId'), false);
});

test('a network failure degrades controller status but never issues workload commands', async () => {
  const agent = createHostAgent(config, dependencies({
    fetchImpl: async () => { throw new Error('network unavailable'); },
  }));

  const result = await agent.heartbeat();

  assert.deepEqual(result, {
    accepted: false,
    state: 'DEGRADED',
    retryable: true,
    errorCode: 'NETWORK_UNAVAILABLE',
  });
});

test('expired or rejected credentials do not stop the host', async () => {
  const agent = createHostAgent(config, dependencies({
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({ ok: false, error: 'unauthorized' }),
    }),
  }));

  const result = await agent.heartbeat();

  assert.deepEqual(result, {
    accepted: false,
    state: 'DEGRADED',
    retryable: true,
    errorCode: 'AUTH_REJECTED',
  });
});

test('host agent requires HTTPS and a stable host identity', () => {
  assert.throws(
    () => validateHostAgentConfig({ ...config, controlPlaneUrl: 'http://ubuntu-time.example' }),
    /HTTPS/,
  );
  assert.throws(
    () => validateHostAgentConfig({ ...config, hostId: '../other-host' }),
    /hostId/,
  );
});

test('host id is persisted exactly as the enrolled Worker Registry identity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ubuntu-time-host-'));
  try {
    const id = await readOrCreateHostId(dir, 'ubuntu-primary-01');
    assert.equal(id, 'ubuntu-primary-01');
    assert.equal((await readFile(join(dir, 'host-id'), 'utf8')).trim(), 'ubuntu-primary-01');
    assert.equal(await readOrCreateHostId(dir, 'ubuntu-primary-01'), 'ubuntu-primary-01');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('host id cannot silently change after the host is enrolled', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ubuntu-time-host-'));
  try {
    await readOrCreateHostId(dir, 'ubuntu-primary-01');
    await assert.rejects(
      () => readOrCreateHostId(dir, 'ubuntu-replacement-02'),
      /does not match persisted host ID/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('rotated worker credential is written atomically and can be read back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ubuntu-time-credential-'));
  const path = join(dir, 'host-token');
  const provider = createCredentialFileProvider(path);
  const token = 'swk_' + 'D'.repeat(43);
  try {
    await provider.write(token);
    assert.equal(await provider.read(), token);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('credential rotation schedule is durable across agent restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ubuntu-time-rotation-'));
  const store = createFileCredentialRotationStore(dir);
  try {
    assert.equal(await store.read(), null);
    await store.write('2027-01-01T12:00:00.000Z');
    assert.equal(await store.read(), '2027-01-01T12:00:00.000Z');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('initial rotation marker is created without rotating a fresh credential', async () => {
  const writes = [];
  const agent = createHostAgent(config, dependencies({
    tokenProvider: {
      read: async () => 'swk_' + 'A'.repeat(43),
      write: async token => writes.push(token),
    },
    rotationStore: {
      read: async () => null,
      write: async value => writes.push(value),
    },
    fetchImpl: async () => { throw new Error('rotation must not run for a fresh credential'); },
  }));

  const result = await agent.rotateCredentialIfDue();

  assert.deepEqual(result, {
    rotated: false,
    retryable: false,
    reason: 'ROTATION_SCHEDULE_INITIALIZED',
  });
  assert.deepEqual(writes, ['2027-01-01T12:00:00.000Z']);
});

test('due credential rotation stages the new key while preserving the prior key until heartbeat', async () => {
  const oldToken = 'swk_' + 'A'.repeat(43);
  const nextToken = 'swk_' + 'E'.repeat(43);
  const writes = [];
  const calls = [];
  const agent = createHostAgent(config, dependencies({
    tokenProvider: {
      read: async () => oldToken,
      write: async token => writes.push(token),
    },
    rotationStore: {
      read: async () => '2026-12-01T12:00:00.000Z',
      write: async value => writes.push(value),
    },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          workerId: config.hostId,
          credential: nextToken,
          credentialExpiresAt: '2027-01-31T12:00:00.000Z',
          activation: 'next_successful_heartbeat',
        }),
      };
    },
  }));

  const result = await agent.rotateCredentialIfDue();

  assert.equal(result.rotated, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url,
    config.controlPlaneUrl + '/v1/registry/workers/' + config.hostId + '/credentials/rotate');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer ' + oldToken);
  assert.deepEqual(writes, [nextToken, '2027-01-01T12:00:00.000Z']);
});

test('a lost rotation response keeps the current credential and retries later', async () => {
  const oldToken = 'swk_' + 'A'.repeat(43);
  const writes = [];
  const agent = createHostAgent(config, dependencies({
    tokenProvider: {
      read: async () => oldToken,
      write: async token => writes.push(token),
    },
    rotationStore: {
      read: async () => '2026-12-01T12:00:00.000Z',
      write: async value => writes.push(value),
    },
    fetchImpl: async () => { throw new Error('response lost'); },
  }));

  const result = await agent.rotateCredentialIfDue();

  assert.deepEqual(result, {
    rotated: false,
    retryable: true,
    reason: 'ROTATION_NETWORK_UNAVAILABLE',
  });
  assert.deepEqual(writes, []);
});


test('host IDs follow the exact Worker Registry identifier grammar', () => {
  assert.doesNotThrow(() => validateHostAgentConfig({
    ...config,
    hostId: 'symbiotyc:ubuntu-primary-01',
  }));
  assert.throws(
    () => validateHostAgentConfig({ ...config, hostId: 'ab' }),
    /hostId/,
  );
  assert.throws(
    () => validateHostAgentConfig({ ...config, hostId: 'ubuntu host' }),
    /hostId/,
  );
});
