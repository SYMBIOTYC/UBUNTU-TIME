import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostAgent, validateHostAgentConfig } from '../src/host-agent.mjs';

const config = {
  controlPlaneUrl: 'https://ubuntu-time.example',
  hostId: 'ubuntu-primary-01',
  bootId: 'boot-id-001',
  agentVersion: '0.1.0',
};

function dependencies(overrides = {}) {
  let sequence = 0;
  return {
    tokenProvider: { read: async () => 'short-lived-host-jwt' },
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
      json: async () => ({ ok: true, accepted: true }),
    }),
    now: () => new Date('2027-01-01T12:00:00.000Z'),
    ...overrides,
  };
}

test('host heartbeat uses stable host identity and a monotonic sequence', async () => {
  const calls = [];
  const agent = createHostAgent(config, dependencies({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ ok: true, accepted: true }) };
    },
  }));

  const result = await agent.heartbeat();

  assert.equal(result.accepted, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://ubuntu-time.example/v1/hosts/ubuntu-primary-01/heartbeat');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer short-lived-host-jwt');
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.hostId, 'ubuntu-primary-01');
  assert.equal(payload.bootId, 'boot-id-001');
  assert.equal(payload.sequence, 1);
  assert.equal(payload.health.state, 'healthy');
  assert.equal(payload.observedAt, '2027-01-01T12:00:00.000Z');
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
      json: async () => ({ error: 'credential_expired' }),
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

test('the heartbeat contract does not accept caller-selected tenant or project ownership', async () => {
  const calls = [];
  const agent = createHostAgent({ ...config, tenantId: 'untrusted-tenant', projectId: 'untrusted-project' },
    dependencies({
      fetchImpl: async (url, init) => {
        calls.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    }));

  await agent.heartbeat();

  assert.equal(Object.hasOwn(calls[0], 'tenantId'), false);
  assert.equal(Object.hasOwn(calls[0], 'projectId'), false);
});
