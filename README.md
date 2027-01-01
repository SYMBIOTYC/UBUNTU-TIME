# SYMBIOTYC UBUNTU-TIME

**Purpose:** host lifecycle contract and agent for persistent Ubuntu servers/desktops. This repository keeps the user's Ubuntu server, desktop, services and integrations independent from disposable CI/automation Runners.

## Non-negotiable invariant

**Rotating, restarting, draining or replacing a Runner must not restart, replace, migrate, reconfigure or disconnect the user's Ubuntu host.** The Ubuntu host is not a Runner and is never owned by a GitHub Actions job.

A Runner is an ephemeral control-plane executor. The user host is a separately enrolled, persistent machine whose lifecycle is controlled by systemd and its host agent. Runner jobs do not own user service processes, the desktop process tree, disks, host network or Tunnel.

## Component ownership

| Component | Responsibility | Lifecycle |
|---|---|---|
| Ubuntu Host | OS, desktop, browser profile, services, containers, databases, files and integrations | Persistent; independent of Runner |
| UBUNTU-TIME | Host identity policy, heartbeat agent, lease health, credential rotation and recovery rules | Host control agent |
| Cloud-Compute Worker Registry | Worker identity, credential, monotonic heartbeat and host-presence lease | Authoritative control-plane registry |
| Cloudflare | Access, stable Tunnel ingress, TLS/WSS, telemetry and optional backup storage | Edge/network control plane |
| UBUNTU-RUNNER | CI, diagnostics, builds and bounded automation | Disposable and replaceable |

The Ubuntu host uses the Cloud-Compute Worker Registry, not GROUP's Windows Cloud-PC lease contract and not the disposable Browser Session Broker.

## Architecture and operations

- [Session continuity architecture](docs/session-continuity-architecture.md)
- [Runner contract](docs/runner-contract.md)
- [Cloudflare integration](docs/cloudflare-integration.md)
- [Host agent contract](docs/host-agent-contract.md)
- [Host agent installation](docs/host-agent-installation.md)
- [Operations and recovery](docs/operations.md)
- [ADR-0001: Separate host and Runner lifecycles](docs/adr/0001-separate-host-and-runner-lifecycles.md)

## Host agent implementation

Branch: [feature/ubuntu-time-host-agent](https://github.com/SYMBIOTYC/UBUNTU-TIME/tree/feature/ubuntu-time-host-agent)

- Host ID is persisted and cannot silently change after enrollment.
- Heartbeat sequence is persisted and monotonic.
- Heartbeat interval: 30 seconds.
- Registry host-presence lease TTL: 120 seconds.
- Credential expiry: 30 days; agent stages a replacement at 20 days.
- Current credential remains active until the new credential's first successful heartbeat.
- Host agent never executes remote shell commands and never calls systemctl/kill/reboot or stops user workloads.
- systemd template runs as a dedicated ubuntu-time user with a private state directory.

Worker Registry implementation: [CLOUD-COMPUTE PR #40](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/pull/40). It is a draft and is not merged or deployed. Production D1 migration and Worker rollout remain gated on review, full CI and a verified host enrollment path.

## Current status

- [x] Runner/host continuity policy and tests.
- [x] Host heartbeat client, persisted host identity/sequence, systemd unit template and safe credential rotation client.
- [x] Architecture, Runner, Cloudflare and recovery runbooks.
- [ ] Merge the Worker Registry extension after complete API/schema CI and review.
- [ ] Apply the additive Worker Registry migration and deploy the matching Worker.
- [ ] Provision and securely enroll a real persistent Ubuntu host.
- [ ] Provision the host's Cloudflare Tunnel, DNS hostname and dedicated Access policy.
- [ ] Test noVNC/WebSocket reconnect and user integration continuity on the real host.
- [ ] Run A → B → C Runner rotation while user services and existing connections remain live.

**No persistent Ubuntu VM is currently verified or enrolled.** The current work prepares the host agent and control-plane contracts; it does not claim that an always-on desktop or public remote-desktop endpoint is live.

## Local verification

Node.js 22 or newer:

~~~bash
node --test tests/*.test.mjs
~~~

These tests prove local policy and agent behavior, not VM provisioning, Cloudflare deployment or end-to-end availability.
