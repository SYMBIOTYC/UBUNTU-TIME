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
- [Production Worker Registry enrollment gate](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/blob/main/docs/production-worker-enrollment.md) — OIDC registration prerequisites and secure one-time credential transfer.
- [Host agent installation](docs/host-agent-installation.md)
- [Persistent desktop installation](docs/persistent-desktop-installation.md)
- [Cloudflare Tunnel connector installation](docs/cloudflared-connector-installation.md)
- [Operations and recovery](docs/operations.md)
- [ADR-0001: Separate host and Runner lifecycles](docs/adr/0001-separate-host-and-runner-lifecycles.md)

## Host agent implementation

- Host ID is persisted and cannot silently change after enrollment.
- Heartbeat sequence is persisted and monotonic.
- Heartbeat interval: 30 seconds; Registry host-presence lease TTL: 120 seconds.
- Credential expiry: 30 days; agent stages a replacement at 20 days.
- Current credential remains active until the new credential's first successful heartbeat.
- Host agent never executes remote shell commands and never calls systemctl/kill/reboot or stops user workloads.
- systemd runs the agent as a dedicated `ubuntu-time` user with a private state directory.

### Secure host-agent installer

`scripts/install-host-agent.sh` installs the agent on an already enrolled Ubuntu Server 24.04 host. It requires Node.js 22+ at `/usr/bin/node`, an exact registered Worker Registry `hostId` in `/etc/ubuntu-time/agent.json`, and a one-time credential securely pre-delivered at `/var/lib/ubuntu-time/host-token`.

The installer validates config and credential before activation, applies root/service-user ownership and restrictive file modes, installs the systemd unit and enables only `ubuntu-time-agent.service`. It never prints or accepts the secret as a command-line argument and does not mutate the desktop, Tunnel, Docker or application services.

The companion [Node.js 22 prerequisite bootstrap](scripts/install-nodejs-22.sh) installs only the required runtime from the fingerprint-pinned NodeSource APT repository; it refuses to overwrite another NodeSource setup and does not run a full system upgrade.

Install details and the secure token-delivery contract are in [host-agent-installation.md](docs/host-agent-installation.md). These scripts do not provision or enroll the host and do not issue a Registry credential.

## Production control plane

- [CLOUD-COMPUTE PR #40](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/pull/40) merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- Worker Registry D1 migration `0005_worker_host_heartbeat_lease` applied on January 1, 2027.
- Cloudflare `symbiotyc-cloud-control-plane` Worker version 13 deployed at 100%, preserving the existing OIDC and D1 bindings.
- [Production E2E #53126100175](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/actions/runs/53126100175) passed registration, 120-second host-presence lease, sequence fencing, staged credential rotation, old-key rejection and replay rejection. The isolated test worker and both test credentials were revoked.

## Cloudflare desktop ingress (staged)

- Access application: `SYMBIOTYC Ubuntu Remote Desktop`, domain `desktop.symbiotyc.net`, app ID `8246e79f-0b97-455e-8d32-9a806eb171eb`.
- Policy allows only the SYMBIOTYC account owner; session lifetime 12 hours and binding cookie enabled.
- Remote-managed Tunnel: `ubuntu-time-desktop`, ID `cd8976fa-3b65-4adc-aafd-19a75adee20a`.
- Tunnel ingress version 2 is configured for `desktop.symbiotyc.net` → `http://127.0.0.1:6080`, with required Access JWT validation (the app's audience) and a final 404 fallback.
- Tunnel is inactive with zero connectors; no `desktop.symbiotyc.net` DNS record has been created.

This is a protected staging route, not a live remote desktop.

## Cloudflare Tunnel connector (Ubuntu 24.04)

The remotely managed Tunnel `ubuntu-time-desktop` is staged for `desktop.symbiotyc.net`. Its Access application and origin JWT check are configured; the Tunnel remains inactive with no DNS record until a real host is enrolled.

The host connector installer and `ubuntu-time-cloudflared.service` are included:
- Connector runs as a dedicated `cloudflared` system user.
- Tunnel token is read from `/etc/cloudflared/ubuntu-time-desktop/token` via `--token-file`; it is never included in process arguments, repo files or logs.
- Metrics/readiness listen on `127.0.0.1:20241`.
- Installer verifies the noVNC origin first, then waits for cloudflared `/ready`.
- It does not create DNS records or modify Cloudflare ingress policies.

Install the persistent desktop stack first and verify its noVNC origin is healthy. Then place the one-time Tunnel token directly on the enrolled host through its authorized management channel; only after both prerequisites are met should the connector be installed:

~~~bash
sudo bash /opt/ubuntu-time/scripts/install-cloudflared-connector.sh
~~~

See [Tunnel connector installation](docs/cloudflared-connector-installation.md). This repo contains no Tunnel token.

## Persistent desktop stack (Ubuntu 24.04)

- Installer: `scripts/install-persistent-desktop.sh`.
- Five host-owned systemd units: Xvfb `:99`, XFCE, Chromium, x11vnc and noVNC/websockify.
- Chromium profile persists under `/home/ubuntu-desktop/snap/chromium/common/chromium-profile`.
- VNC: `127.0.0.1:5900`; noVNC: `127.0.0.1:6080`.
- VNC password is isolated under `/etc/ubuntu-time-desktop/vnc.pass`, not the host-agent config directory.
- The installer verifies all units, loopback listeners and local noVNC HTTP response before returning success.
- The desktop stack is independent of `ubuntu-time-agent.service`, Docker, databases and Tunnel connector lifecycle.

Automated tests passed 22/22 in [run #53129638894](https://github.com/SYMBIOTYC/UBUNTU-TIME/actions/runs/53129638894). This proves repository contract and installer syntax, not installation on a real server.

## Current status

- [x] Runner/host continuity policy and tests.
- [x] Host heartbeat client, persisted host identity/sequence, systemd unit template and safe credential rotation client.
- [x] Architecture, Runner, Cloudflare and recovery runbooks.
- [x] Worker Registry API/schema, production D1 migration 0005 and Cloudflare Worker version 13.
- [x] Production Registry E2E including credential rotation and sequence fencing.
- [x] Dedicated Cloudflare Access app and Tunnel origin route staged with origin-side Access JWT validation.
- [x] Persistent XFCE/Chromium/VNC/noVNC installer and five isolated systemd units implemented; full policy suite passed.
- [x] Cloudflare Tunnel connector installer, isolated systemd service, token-file hardening and loopback health checks; 27/27 tests passed.
- [ ] Provision and securely enroll a real persistent Ubuntu host.
- [ ] Install and verify the host agent and desktop stack on the actual host; validate noVNC locally.
- [ ] Install/enable cloudflared through an authorized host management channel.
- [ ] Create the desktop DNS record and activate the Tunnel connector.
- [ ] Test noVNC/WebSocket reconnect and user integration continuity on the real host.
- [ ] Run A → B → C Runner rotation while user services and existing connections remain live.

**No persistent Ubuntu VM is currently verified or enrolled.** The control plane and edge protection are deployed/staged, but the desktop itself is not live.

## Local verification

Node.js 22 or newer:

~~~bash
node --test tests/*.test.mjs
~~~

These tests prove local policy and agent behavior, not VM provisioning, Cloudflare connector availability or end-to-end desktop continuity.
