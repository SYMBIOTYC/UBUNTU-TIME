# Ubuntu Host Agent ↔ Worker Registry API Contract

Status: implemented in [`src/host-agent.mjs`](../src/host-agent.mjs) and the deployed Cloud-Compute Worker Registry. The agent is for persistent Ubuntu hosts only; it is not the disposable GitHub Actions desktop Runner.

## Authority and ownership

- Worker identity, credentials and host-presence leases are owned by the Cloud-Compute Worker Registry.
- This agent is a host-side heartbeat client. It has no remote shell, task executor or host-management command channel.
- GitHub-hosted Runner rotation cannot change the persistent host identity or control host services.
- A lost heartbeat marks control-plane presence degraded/expired and blocks new compute assignment. It does not stop the OS, desktop, browser, containers, databases or user applications.

Base URL:

`https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev`

The agent requires an HTTPS URL without embedded username/password, query or fragment.

## Worker registration (admin plane)

Endpoint:

`POST /v1/registry/workers/register`

Authentication: short-lived GitHub Actions OIDC token in `Authorization: Bearer <jwt>`. The Worker validates the configured audience, repository, ref, workflow reference and subject. This is an admin/bootstrap operation; the host agent does not call it.

Registration JSON fields:

| Field | Type | Contract |
|---|---|---|
| `workerId` | string | Unique immutable ID, 3–128 chars; starts alphanumeric; remaining chars are alphanumeric, dot, underscore, hyphen or colon |
| `displayName` | string | 1–160 chars |
| `runtime` | string | 1–80 chars |
| `osArch` | string | 1–80 chars |
| `softwareVersion` | string | 1–80 chars |
| `maxConcurrency` | integer | 1–256 |
| `capabilities` | string[] | Optional, max 128 unique values |
| `labels` | object | Optional, max 32 scalar metadata entries |

Successful registration returns HTTP 201 with `workerId`, initial credential, expiry and state `registered`. The `swk_` credential is returned once. Registry stores only its SHA-256 hash; the initial credential has heartbeat scope and 30-day expiry. Treat the response as secret material. Keep it in memory only for the secure transfer to the enrolled host through an authorized encrypted management channel; mask it before any unavoidable workflow logging. Never commit, print, place it in a job summary, paste into chat or upload it as a CI artifact.

A registration attempt with an existing `workerId` returns HTTP 409. Do not repeatedly register a host or invent a replacement ID to bypass this condition.

## Host configuration and identity

The agent reads `/etc/ubuntu-time/agent.json`:

```json
{
  "controlPlaneUrl": "https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev",
  "hostId": "registered-ubuntu-host-01",
  "agentVersion": "0.1.0"
}
```

- `hostId` must exactly equal the registered Registry `workerId`.
- The accepted identifier grammar matches the Registry: `^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$`.
- On first startup the agent persists that identity in `/var/lib/ubuntu-time/host-id`. A later config change cannot silently change it.
- `bootId` is read from `/proc/sys/kernel/random/boot_id` on each agent process start.
- `agentVersion` is semver `MAJOR.MINOR.PATCH`.

The host credential is stored separately at `/var/lib/ubuntu-time/host-token`, mode `0600`, readable only by root and the `ubuntu-time` service account after installation. It is not a config field.

## Heartbeat (host plane)

Endpoint:

`POST /v1/registry/heartbeat`

Authentication: `Authorization: Bearer <swk_credential>`. The credential must be active and have the `heartbeat` scope.

Request body is exact-key validated; unknown or additional top-level keys are rejected:

```json
{
  "hostId": "registered-ubuntu-host-01",
  "bootId": "a valid Linux boot UUID",
  "sequence": 1,
  "agentVersion": "0.1.0",
  "health": {
    "state": "healthy",
    "load1m": 0.25,
    "memoryTotalBytes": 17179869184,
    "memoryAvailableBytes": 8589934592,
    "uptimeSeconds": 123
  }
}
```

| Field | Validation |
|---|---|
| `hostId` | Must equal the worker ID bound to the bearer credential |
| `bootId` | UUID from the current Linux boot |
| `sequence` | Positive safe integer, strictly greater than the last accepted sequence |
| `agentVersion` | Semver `MAJOR.MINOR.PATCH` |
| `health.state` | `healthy` or `degraded` |
| `health.load1m` | Finite number from 0 to 256 |
| `health.memoryTotalBytes` | Positive safe integer |
| `health.memoryAvailableBytes` | Safe integer, 0 through total memory |
| `health.uptimeSeconds` | Nonnegative safe integer |

No tenant ID, project ID or client-supplied timestamp is part of this payload. Registry timestamps the heartbeat server-side.

Successful heartbeat response contains:

- `ok: true` and the authenticated `workerId`;
- `heartbeatAt` and accepted `heartbeatSequence`;
- `hostLeaseExpiresAt` (server time + 120 seconds);
- `credentialRotated`, true only when this heartbeat activates a staged credential.

The agent sends a heartbeat every 30 seconds with a 10-second request timeout. On failure it reports a degraded local result and retries with bounded exponential backoff from 2 to 30 seconds. The monotonic sequence is persisted locally.

Relevant HTTP failures include:
- `401`: missing, expired, inactive or invalid credential;
- `403`: host identity does not match the authenticated worker;
- `409`: stale/replayed sequence or heartbeat fencing conflict;
- other non-success responses: control-plane unavailable or request rejected.

A failure does not authorize remote shutdown or restart of the host. Existing user workloads continue.

## Credential rotation

Endpoint:

`POST /v1/registry/workers/{workerId}/credentials/rotate`

Authentication: current active worker credential. Rotation is initiated by the host agent at 20 days; credentials expire after 30 days.

A successful response contains `workerId`, a new `credential`, its `credentialExpiresAt`, and:

`activation: "next_successful_heartbeat"`

The new credential is staged, not activated immediately. The agent writes it atomically to the protected token file and sends the next heartbeat with the staged value. That successful heartbeat atomically promotes the new credential and revokes the old one. If rotation cannot complete, the current credential remains in use and the agent retries; the host is not stopped.

Never expose either credential in logs, process arguments, diagnostics or repository content.

## Local persistence and file permissions

| Path | Purpose | Required protection |
|---|---|---|
| `/etc/ubuntu-time/agent.json` | Registry URL, host ID and agent version | root:`ubuntu-time`, `0640`; parent directory `0750` |
| `/var/lib/ubuntu-time/host-id` | Immutable enrolled host ID | Private state directory `0700` |
| `/var/lib/ubuntu-time/heartbeat-sequence` | Monotonic accepted-attempt sequence | Atomic replacement inside private state directory |
| `/var/lib/ubuntu-time/credential-rotated-at` | Durable rotation schedule marker | Private state directory `0700` |
| `/var/lib/ubuntu-time/host-token` | Worker bearer credential | `ubuntu-time:ubuntu-time`, `0600` |

The service runs as `ubuntu-time` under systemd. It does not have a command-execution API and does not invoke `systemctl`, `kill`, `reboot`, `shutdown`, route changes or container control.

## Deployment and verification links

- [Host agent installation](host-agent-installation.md)
- [Session continuity architecture](session-continuity-architecture.md)
- [Persistent desktop installation](persistent-desktop-installation.md)
- [Cloud-Compute Worker Registry implementation](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/blob/main/services/control-plane/worker-registry-api.mjs)
- [Worker Registry API tests](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/blob/main/tests/worker_registry_api.test.mjs)

The contract is implemented and CI-tested. A real persistent Ubuntu 24.04 host has not yet completed enrollment and a production heartbeat; CI results do not substitute for that live acceptance test.
