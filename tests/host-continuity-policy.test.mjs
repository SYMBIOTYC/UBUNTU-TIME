import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRunnerRotation,
  evaluateHostLease,
  canPromoteReplacementHost,
} from '../src/host-continuity-policy.mjs';

test('rotating a control-plane runner never restarts or reassigns the Ubuntu host', () => {
  const result = evaluateRunnerRotation({
    runner: { id: 'runner-a', generation: 8 },
    host: { id: 'ubuntu-primary', generation: 1, state: 'ACTIVE' },
  });

  assert.deepEqual(result, {
    allowed: true,
    runnerAction: 'REPLACE_RUNNER',
    hostAction: 'NONE',
    preserveHostId: 'ubuntu-primary',
    preserveHostGeneration: 1,
    userWorkloadAction: 'NONE',
    userConnectionsAction: 'UNCHANGED',
  });
});

test('a missed host lease renewal degrades control-plane status but never stops workloads', () => {
  const result = evaluateHostLease({ leaseValid: false, currentHostState: 'ACTIVE' });
  assert.deepEqual(result, {
    hostState: 'DEGRADED',
    alert: true,
    userWorkloadAction: 'CONTINUE',
    automaticStop: false,
    automaticHostReplacement: false,
  });
});

test('a healthy lease preserves the host without touching user workloads', () => {
  const result = evaluateHostLease({ leaseValid: true, currentHostState: 'ACTIVE' });
  assert.deepEqual(result, {
    hostState: 'ACTIVE',
    alert: false,
    userWorkloadAction: 'NONE',
    automaticStop: false,
    automaticHostReplacement: false,
  });
});

test('host failover is denied unless every workload-specific safety gate passes', () => {
  const base = {
    maintenanceApproved: true,
    replacementReady: true,
    dataReplicated: true,
    applicationHealthPassed: true,
    leaseFenceVerified: true,
    connectionContinuityStrategy: 'APPLICATION_FAILOVER',
  };
  assert.equal(canPromoteReplacementHost(base), true);
  assert.equal(canPromoteReplacementHost({ ...base, applicationHealthPassed: false }), false);
  assert.equal(canPromoteReplacementHost({ ...base, leaseFenceVerified: false }), false);
  assert.equal(canPromoteReplacementHost({ ...base, connectionContinuityStrategy: 'MIGRATE_LIVE_SOCKET' }), false);
});

test('unknown or incomplete host failover state fails closed', () => {
  assert.equal(canPromoteReplacementHost({}), false);
  assert.equal(canPromoteReplacementHost({
    maintenanceApproved: true,
    replacementReady: true,
    dataReplicated: true,
    applicationHealthPassed: true,
    leaseFenceVerified: true,
  }), false);
});
