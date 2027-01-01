# SYMBIOTYC UBUNTU-TIME

**Purpose:** continuity controller and lifecycle contract for persistent Ubuntu hosts. This repository is the source of truth for keeping a user's Ubuntu server, desktop, services and integrations independent from disposable CI/automation Runners.

## Non-negotiable invariant

**Rotating, restarting, draining or replacing a Runner must not restart, replace, migrate, reconfigure or disconnect the user's Ubuntu host.** The Ubuntu host is not a Runner and is never owned by a GitHub Actions job.

A Runner is an ephemeral control-plane executor. The user host is a separately enrolled, persistent machine whose lifecycle is controlled by systemd/cloud-init and its own host agent. Runner jobs may request narrowly scoped operations; they do not own user service processes, the desktop process tree, disks, host network or tunnel.

## Component ownership

| Component | Responsibility | Lifecycle |
|---|---|---|
| Ubuntu Host | User's OS, desktop, browser profile, services, containers, databases, files and integrations | Persistent; not coupled to Runner jobs |
| UBUNTU-TIME | Host identity, lease health, lifecycle policy, maintenance/failover gates and audit contract | Control plane |
| Cloudflare | Access, stable Tunnel ingress, Durable Object coordination/alarms, monitoring and optional backup storage | Edge/control plane |
| UBUNTU-RUNNER | CI, diagnostics, deployments and bounded administrative tasks | Disposable and replaceable |
| GROUP / Worker Registry | Tenant admission, worker identity and monotonic lease/fencing authority | Authoritative identity/lease plane when its production gates are cleared |

## Architecture

- [Session continuity architecture](docs/session-continuity-architecture.md)
- [Runner contract](docs/runner-contract.md)
- [Cloudflare integration](docs/cloudflare-integration.md)
- [Host agent contract](docs/host-agent-contract.md)
- [Operations and recovery](docs/operations.md)
- [ADR-0001: Separate host and Runner lifecycles](docs/adr/0001-separate-host-and-runner-lifecycles.md)

## Current implementation status

- [x] Continuity policy module and tests: Runner rotation is isolated from the persistent host; lease loss never issues an automatic workload stop.
- [x] Contracts and operational architecture documented.
- [ ] Host agent implemented, packaged, signed and installed on a real persistent Ubuntu host.
- [ ] Host enrolled with GROUP's production Worker Registry after all schema/authentication gates are cleared.
- [ ] Dedicated Cloudflare Access application and stable Tunnel hostname configured for the host.
- [ ] Cloudflare controller Worker and Durable Object deployed and verified.
- [ ] noVNC/WebSocket reconnect and representative user integrations tested against a real host.
- [ ] Runner rotation tested while user services, browser, WebSockets and integrations remain live.

**This repository does not claim that a persistent Ubuntu VM is already provisioned.** No currently verified host is enrolled. Do not describe the system as live or promise zero interruption until the end-to-end acceptance tests above pass.

## Local verification

Node.js 22 or newer:

~~~bash
node --test tests/host-continuity-policy.test.mjs
~~~

The tests prove controller policy, not VM provisioning, Cloudflare deployment or runtime availability.
