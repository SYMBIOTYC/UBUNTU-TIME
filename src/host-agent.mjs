import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import os from 'node:os';

const HOST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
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
  if (!tokenProvider || typeof tokenProvider.read !== 'function') throw new TypeError('tokenProvider.read is required');
  if (!sequenceStore || typeof sequenceStore.next !== 'function') throw new TypeError('sequenceStore.next is required');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');

  return {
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
        observedAt: now().toISOString(),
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
        return { accepted: true, state: 'ACTIVE', sequence };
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
  });
  let backoffMs = 2000;
  while (!signal?.aborted) {
    const result = await agent.heartbeat();
    log(JSON.stringify({
      event: result.accepted ? 'host.heartbeat.accepted' : 'host.heartbeat.degraded',
      hostId, sequence: result.sequence, state: result.state, errorCode: result.errorCode,
    }));
    const delay = result.accepted ? 30000 : backoffMs;
    backoffMs = result.accepted ? 2000 : Math.min(backoffMs * 2, 30000);
    await sleep(delay, signal);
  }
}

async function main() {
  const configPath = process.env.UBUNTU_TIME_CONFIG || '/etc/ubuntu-time/agent.json';
  const stateDir = process.env.UBUNTU_TIME_STATE_DIR || '/var/lib/ubuntu-time';
  const credentialPath = process.env.UBUNTU_TIME_CREDENTIAL_PATH ||
    (process.env.CREDENTIALS_DIRECTORY
      ? join(process.env.CREDENTIALS_DIRECTORY, 'host-token')
      : '/run/credentials/ubuntu-time-agent.service/host-token');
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
