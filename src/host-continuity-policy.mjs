const HOST_STATES = new Set(['ACTIVE', 'DEGRADED', 'DRAINING', 'LOST']);

/**
 * A control-plane Runner is disposable. Its rotation must never mutate the
 * persistent Ubuntu host, user processes, sockets, data volumes or routes.
 */
export function evaluateRunnerRotation({ runner, host } = {}) {
  const valid = Boolean(
    runner && typeof runner.id === 'string' && runner.id.length > 0 &&
    host && typeof host.id === 'string' && host.id.length > 0 &&
    Number.isSafeInteger(host.generation) && host.generation >= 1 &&
    HOST_STATES.has(host.state),
  );

  if (!valid) {
    return {
      allowed: false,
      runnerAction: 'NONE',
      hostAction: 'NONE',
      preserveHostId: null,
      preserveHostGeneration: null,
      userWorkloadAction: 'NONE',
      userConnectionsAction: 'UNCHANGED',
      reason: 'INVALID_RUNNER_OR_HOST_IDENTITY',
    };
  }

  return {
    allowed: true,
    runnerAction: 'REPLACE_RUNNER',
    hostAction: 'NONE',
    preserveHostId: host.id,
    preserveHostGeneration: host.generation,
    userWorkloadAction: 'NONE',
    userConnectionsAction: 'UNCHANGED',
  };
}

/**
 * Lease health is control-plane metadata, not a host shutdown instruction.
 * Lost control-plane contact raises an alert but leaves user workloads alone.
 */
export function evaluateHostLease({ leaseValid, currentHostState } = {}) {
  const validState = HOST_STATES.has(currentHostState);
  if (!validState || typeof leaseValid !== 'boolean') {
    return {
      hostState: 'DEGRADED',
      alert: true,
      userWorkloadAction: 'CONTINUE',
      automaticStop: false,
      automaticHostReplacement: false,
    };
  }

  if (leaseValid) {
    return {
      hostState: currentHostState,
      alert: currentHostState !== 'ACTIVE',
      userWorkloadAction: 'NONE',
      automaticStop: false,
      automaticHostReplacement: false,
    };
  }

  return {
    hostState: currentHostState === 'LOST' ? 'LOST' : 'DEGRADED',
    alert: true,
    userWorkloadAction: 'CONTINUE',
    automaticStop: false,
    automaticHostReplacement: false,
  };
}

/**
 * Replacement of the Ubuntu host is an explicit application failover, never
 * a Runner rotation. The controller refuses to infer live process/socket
 * migration from a filesystem snapshot or a healthy replacement VM.
 */
export function canPromoteReplacementHost(input = {}) {
  const required = [
    'maintenanceApproved',
    'replacementReady',
    'dataReplicated',
    'applicationHealthPassed',
    'leaseFenceVerified',
  ];
  return required.every(key => input[key] === true) &&
    input.connectionContinuityStrategy === 'APPLICATION_FAILOVER';
}
