# ADR-0001: Separate persistent Ubuntu host from disposable Runners

- Status: Accepted
- Date: 2027-01-01
- Owner: SYMBIOTYC platform

## Context

A GitHub-hosted Actions VM is disposable. A job that owns the Ubuntu desktop and browser will lose them when the job ends. Repeated Runner jobs cannot preserve RAM, process trees, open file handles, user integrations or established TCP/WebSocket connections.

## Decision

The user's Ubuntu server/desktop is a persistent host with its own identity, disk, systemd services and Cloudflare Tunnel. UBUNTU-TIME manages host lifecycle policy and Registry heartbeat state. UBUNTU-RUNNER is a disposable control-plane executor and never owns the user desktop or services. Cloud-Compute Worker Registry is the host identity/presence authority. Cloudflare provides stable ingress, Access authentication and Tunnel connectivity.

A normal Runner replacement does not trigger host maintenance, replacement or failover.

## Consequences

- Runner rotation must have no impact on Ubuntu user workloads or connections.
- A missing host heartbeat changes controller/admission state, not OS process state.
- Host replacement is a separate approved application-aware recovery operation.
- The system requires a genuinely provisioned persistent host; GitHub Actions alone cannot provide an infinite desktop.
- Cloudflare Tunnel does not make one host highly available.
- Production acceptance requires an enrolled host, a secure credential handoff, a deployed Worker Registry schema/API extension and a real Tunnel/noVNC test.

## Alternatives rejected

- Indefinite GitHub Actions job to host the desktop.
- Replacing the Ubuntu VM on each Runner renewal.
- Using a filesystem snapshot as proof of live process/socket migration.
- Automatically killing workloads when lease renewal fails.
- Public unauthenticated VNC/RFB.
