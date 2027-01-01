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

## Production control plane

- [CLOUD-COMPUTE PR #40](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/pull/40) merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- Worker Registry D1 migration `0005_worker_host_heartbeat_lease` applied on January 1, 2027.
- Cloudflare `symbiotyc-cloud-control-plane` Worker version 12 deployed at 100%, preserving the existing OIDC and D1 bindings.
- [Production E2E #53126100175](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/actions/runs/53126100175) passed registration, 120-second host-presence lease, sequence fencing, staged credential rotation, old-key rejection and replay rejection. The isolated test worker and both test credentials were revoked.

## Cloudflare desktop ingress (staged)

- Access application: `SYMBIOTYC Ubuntu Remote Desktop`, domain `desktop.symbiotyc.net`, application ID `8246e79f-0b97-455e-8d32-9a806eb171eb`.
- Access policy currently allows only the SYMBIOTYC account owner; session duration 12 hours; binding cookie enabled.
- Remote-managed Tunnel: `ubuntu-time-desktop`, ID `cd8976fa-3b65-4adc-aafd-19a75adee20a`.
- Tunnel configuration deliberately contains only a fallback `http_status:404`; the Tunnel is inactive with zero connectors.
- No `desktop.symbiotyc.net` DNS record has been created. No noVNC origin route is active.

This is a protected staging boundary, not a live remote desktop.

## Current status

- [x] Runner/host continuity policy and tests.
- [x] Host heartbeat client, persisted host identity/sequence, systemd unit template and safe credential rotation client.
- [x] Architecture, Runner, Cloudflare and recovery runbooks.
- [x] Worker Registry API/schema, production D1 migration 0005 and Cloudflare Worker version 12.
- [x] Production Registry E2E including credential rotation and sequence fencing.
- [x] Dedicated Cloudflare Access app and inactive, 404-only named Tunnel staged.
- [ ] Provision and securely enroll a real persistent Ubuntu host.
- [ ] Install/enable the host agent and cloudflared through an authorized host management channel.
- [ ] Add the desktop DNS record and configure the Tunnel's loopback noVNC origin route.
- [ ] Test noVNC/WebSocket reconnect and user integration continuity on the real host.
- [ ] Run A → B → C Runner rotation while user services and existing connections remain live.

**No persistent Ubuntu VM is currently verified or enrolled.** The control plane and edge protection are deployed/staged, but the desktop itself is not live.

## Local verification

Node.js 22 or newer:

~~~bash
node --test tests/*.test.mjs
~~~

These tests prove local policy and agent behavior, not VM provisioning, Cloudflare connector availability or end-to-end desktop continuity.
