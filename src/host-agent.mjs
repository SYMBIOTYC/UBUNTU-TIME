import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, mkdir, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import os from 'node:os';

const HOST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/;
const WORKER_CREDENTIAL_PATTERN = /^swk_[A-Za-z0-9_-]{43}$/;

export function validateHostAgentConfig(config) {
  if (!config || typeof config !== 'object') throw new TypeError('Invalid host agent config');
  if (typeof config.controlPlaneUrl !== 'string') throw new TypeError('controlPlaneUrl is required');
  let url;
  try { url = new URL(config.controlPlaneUrl); }
  catch { throw new TypeError('controlPlaneUrl must be a valid HTTPS URL'); }
  if (url.protocol !== 'https:') throw new TypeError('controlPlaneUrl must use HTTPS');
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('controlPlaneUrl must not contain credentials, query, or fragment');
  }
  if (typeof config.hostId !== 'string' || !HOST_ID_PATTERN.test(config.hostId)) {
    throw new TypeError('hostId must match the enrolled Worker Registry workerId');
  }
  if (typeof config.bootId !== 'string' || !config.bootId || config.bootId.length > 128) {
    throw new TypeError('bootId is required');
  }
  if (typeof config.agentVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(config.agentVersion)) {
    throw new TypeError('agentVersion must be semver');
  }
  return { ...config, controlPlaneUrl: url.origin + url.pathname.replace(/\/$/, '') };
}

export async function readOrCreateHostId(stateDir, requestedHostId) {
  if (requestedHostId !== undefined &&
      (typeof requestedHostId !== 'string' || !HOST_ID_PATTERN.test(requestedHostId))) {
    throw new TypeError('requested host ID is invalid');
  }
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const file = join(stateDir, 'host-id');
  try {
    const existing = (await readFile(file, 'utf8')).trim();
    if (!HOST_ID_PATTERN.test(existing)) throw new Error('Persisted host ID is invalid');
    if (requestedHostId && requestedHostId !== existing) {
      throw new Error('Configured host ID does not match persisted host ID');
    }
    return existing;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const candidate = requestedHostId || randomUUID();
  try {
    const handle = await open(file, 'wx', 0o600);
    try { await handle.writeFile(candidate + '\n', 'utf8'); }
    finally { await handle.close(); }
    return candidate;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = (await readFile(file, 'utf8')).trim();
    if (!HOST_ID_PATTERN.test(existing)) throw new Error('Persisted host ID is invalid');
    if (requestedHostId && requestedHostId !== existing) {
      throw new Error('Configured host ID does not match persisted host ID');
    }
    return existing;
  }
}

export function createFileSequenceStore(stateDir) {
  const file = join(stateDir, 'heartbeat-sequence');
  return {
    async next() {
      await mkdir(stateDir, { recursive: true, mode: 0o700 });
      let current = 0;
      try {
        const text = (await readFile(file, 'utf8')).trim();
        current = Number(text);
        if (!Number.isSafeInteger(current) || current < 0) throw new Error('Heartbeat sequence state is corrupt');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      const next = current + 1;
      const temporary = file + '.' + randomUUID() + '.tmp';
      await writeFile(temporary, String(next) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temporary, file);
      return next;
    },
  };
}

async function writePrivateFile(file, value) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, value + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  await rename(temporary, file);
}

export function createCredentialFileProvider(credentialPath) {
  if (typeof credentialPath !== 'string' || credentialPath.length === 0) {
    throw new TypeError('credentialPath is required');
  }
  return {
    async read() {
      const token = (await readFile(credentialPath, 'utf8')).trim();
      if (!WORKER_CREDENTIAL_PATTERN.test(token)) throw new Error('HOST_CREDENTIAL_INVALID');
      return token;
    },
    async write(token) {
      if (typeof token !== 'string' || !WORKER_CREDENTIAL_PATTERN.test(token)) {
        throw new TypeError('HOST_CREDENTIAL_INVALID');
      }
      await writePrivateFile(credentialPath, token);
    },
  };
}

export function createFileCredentialRotationStore(stateDir) {
  const file = join(stateDir, 'credential-rotated-at');
  return {
    async read() {
      try {
        const value = (await readFile(file, 'utf8')).trim();
        const timestamp = Date.parse(value);
        if (!Number.isFinite(timestamp)) throw new Error('Credential rotation timestamp is corrupt');
        return new Date(timestamp).toISOString();
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(value) {
      const timestamp = new Date(value);
      if (!Number.isFinite(timestamp.getTime())) throw new TypeError('Invalid credential rotation timestamp');
      await writePrivateFile(file, timestamp.toISOString());
    },
  };
}

export function readSystemHealth() {
  const [load1m = 0] = os.loadavg();
  return {
    state: 'healthy',
    load1m: Number.isFinite(load1m) ? load1m : 0,
    memoryTotalBytes: os.totalmem(),
    memoryAvailableBytes: os.freemem(),
    uptimeSeconds: Math.floor(os.uptime()),
  };
}

export function createHostAgent(configInput, dependencies = {}) {
  const config = validateHostAgentConfig(configInput);
  const tokenProvider = dependencies.tokenProvider;
  const sequenceStore = dependencies.sequenceStore;
  const healthProbe = dependencies.healthProbe || (async () => readSystemHealth());
  const fetchImpl = dependencies.fetchImpl || globalThis.fetch;
  const now = dependencies.now || (() => new Date());
  const rotationStore = dependencies.rotationStore;
  const credentialRotationIntervalMs = dependencies.credentialRotationIntervalMs ?? 20 * 24 * 60 * 60 * 1000;
  if (!tokenProvider || typeof tokenProvider.read !== 'function') throw new TypeError('tokenProvider.read is required');
  if (!sequenceStore || typeof sequenceStore.next !== 'function') throw new TypeError('sequenceStore.next is required');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (!Number.isSafeInteger(credentialRotationIntervalMs) || credentialRotationIntervalMs < 60_000) {
    throw new TypeError('credentialRotationIntervalMs must be at least one minute');
  }

  return {
    async rotateCredentialIfDue() {
      if (!rotationStore || typeof rotationStore.read !== 'function'
          || typeof rotationStore.write !== 'function'
          || typeof tokenProvider.write !== 'function') {
        return { rotated: false, retryable: false, reason: 'ROTATION_STORE_UNAVAILABLE' };
      }

      const timestamp = now();
      let lastRotation;
      try {
        lastRotation = await rotationStore.read();
        if (!lastRotation) {
          await rotationStore.write(timestamp.toISOString());
          return { rotated: false, retryable: false, reason: 'ROTATION_SCHEDULE_INITIALIZED' };
        }
      } catch {
        return { rotated: false, retryable: true, reason: 'ROTATION_STATE_UNAVAILABLE' };
      }

      if (timestamp.getTime() - Date.parse(lastRotation) < credentialRotationIntervalMs) {
        return { rotated: false, retryable: false, reason: 'NOT_DUE' };
      }

      let currentToken;
      try { currentToken = await tokenProvider.read(); }
      catch {
        return { rotated: false, retryable: true, reason: 'CURRENT_CREDENTIAL_UNAVAILABLE' };
      }

      try {
        const response = await fetchImpl(
          config.controlPlaneUrl + '/v1/registry/workers/' + encodeURIComponent(config.hostId) + '/credentials/rotate',
          {
            method: 'POST',
            headers: { authorization: 'Bearer ' + currentToken },
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok) {
          return {
            rotated: false,
            retryable: true,
            reason: response.status === 401 ? 'CREDENTIAL_NOT_ACTIVE_YET' : 'ROTATION_REJECTED',
          };
        }
        const result = await response.json();
        const expiresAt = Date.parse(result.credentialExpiresAt);
        if (result.ok !== true || result.workerId !== config.hostId
            || result.activation !== 'next_successful_heartbeat'
            || !WORKER_CREDENTIAL_PATTERN.test(result.credential)
            || !Number.isFinite(expiresAt) || expiresAt <= timestamp.getTime()) {
          return { rotated: false, retryable: false, reason: 'ROTATION_RESPONSE_INVALID' };
        }

        await tokenProvider.write(result.credential);
        try { await rotationStore.write(timestamp.toISOString()); }
        catch {
          // New credential is already stored. The immediate heartbeat must still
          // promote it; a later successful heartbeat can repair the rotation marker.
        }
        return { rotated: true, retryable: false, credentialExpiresAt: result.credentialExpiresAt };
      } catch {
        // A lost response leaves the old credential valid; a retry can stage a new key.
        return { rotated: false, retryable: true, reason: 'ROTATION_NETWORK_UNAVAILABLE' };
      }
    },

    async heartbeat() {
      let sequence;
      let token;
      let health;
      try {
        sequence = await sequenceStore.next();
        token = await tokenProvider.read();
        health = await healthProbe();
      } catch {
        return { accepted: false, state: 'DEGRADED', retryable: true, errorCode: 'LOCAL_AGENT_INPUT_UNAVAILABLE' };
      }
      const payload = {
        hostId: config.hostId,
        bootId: config.bootId,
        sequence,
        agentVersion: config.agentVersion,
        health,
      };
      try {
        const response = await fetchImpl(
          config.controlPlaneUrl + '/v1/registry/heartbeat',
          {
            method: 'POST',
            headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (response.status === 401 || response.status === 403) {
          return { accepted: false, state: 'DEGRADED', retryable: true, errorCode: 'AUTH_REJECTED' };
        }
        if (response.status === 409) {
          return { accepted: false, state: 'DEGRADED', retryable: true, errorCode: 'HEARTBEAT_FENCED' };
        }
        if (!response.ok) {
          return { accepted: false, state: 'DEGRADED', retryable: true, errorCode: 'CONTROL_PLANE_UNAVAILABLE' };
        }
        const result = await response.json().catch(() => ({}));
        if (result.workerId && result.workerId !== config.hostId) {
          return { accepted: false, state: 'DEGRADED', retryable: false, errorCode: 'WORKER_ID_MISMATCH' };
        }
        const credentialRotated = result.credentialRotated === true;
        if (credentialRotated && rotationStore?.write) {
          try { await rotationStore.write(now().toISOString()); } catch { /* retried on next cycle */ }
        }
        return { accepted: true, state: 'ACTIVE', sequence, credentialRotated };
      } catch {
        return { accepted: false, state: 'DEGRADED', retryable: true, errorCode: 'NETWORK_UNAVAILABLE' };
      }
    },
  };
}

function sleep(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

export async function runHostAgent({ configPath, stateDir, credentialPath, signal, log = console.log }) {
  const rawConfig = JSON.parse(await readFile(configPath, 'utf8'));
  const hostId = await readOrCreateHostId(stateDir, rawConfig.hostId);
  const bootId = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim();
  const config = validateHostAgentConfig({
    ...rawConfig, hostId, bootId, agentVersion: rawConfig.agentVersion || '0.1.0',
  });
  const agent = createHostAgent(config, {
    tokenProvider: createCredentialFileProvider(credentialPath),
    sequenceStore: createFileSequenceStore(stateDir),
    rotationStore: createFileCredentialRotationStore(stateDir),
  });
  let backoffMs = 2000;
  while (!signal?.aborted) {
    const rotation = await agent.rotateCredentialIfDue();
    if (rotation.rotated) {
      log(JSON.stringify({ event: 'host.credential.rotation_staged', hostId, expiresAt: rotation.credentialExpiresAt }));
    }
    const result = await agent.heartbeat();
    log(JSON.stringify({
      event: result.accepted ? 'host.heartbeat.accepted' : 'host.heartbeat.degraded',
      hostId, sequence: result.sequence, state: result.state, errorCode: result.errorCode,
      credentialRotated: result.credentialRotated === true,
    }));
    const delay = result.accepted ? 30000 : backoffMs;
    backoffMs = result.accepted ? 2000 : Math.min(backoffMs * 2, 30000);
    await sleep(delay, signal);
  }
}

async function main() {
  const configPath = process.env.UBUNTU_TIME_CONFIG || '/etc/ubuntu-time/agent.json';
  const stateDir = process.env.UBUNTU_TIME_STATE_DIR || '/var/lib/ubuntu-time';
  const credentialPath = process.env.UBUNTU_TIME_CREDENTIAL_PATH || join(stateDir, 'host-token');
  const controller = new AbortController();
  process.once('SIGTERM', () => controller.abort());
  process.once('SIGINT', () => controller.abort());
  await runHostAgent({ configPath, stateDir, credentialPath, signal: controller.signal });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write(JSON.stringify({ event: 'host.agent.start_failed', errorCode: error?.code || 'CONFIG_OR_STARTUP_ERROR' }) + '\n');
    process.exitCode = 1;
  });
}
