# Host agent installation contract

Status: installation runbook only. No persistent Ubuntu host is currently enrolled or verified.

## Prerequisites

- A separately provisioned, persistent Ubuntu 24.04 host with stable disk.
- A host-owned systemd layout for the user's desktop, browser, containers, databases and integrations.
- An authenticated Cloudflare Tunnel already installed on that host, with Access protecting the relevant operator endpoints.
- A Worker Registry entry created by the authorized Cloud-Compute enrollment workflow.
- The one-time `swk_` credential returned by Worker Registry, delivered directly to the host through an approved secret-provisioning channel.

The control plane is the existing **Cloud-Compute Worker Registry**, not GROUP and not the disposable Browser Session Broker:

`https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev`

The agent sends only `POST /v1/registry/heartbeat` and performs its own credential rotation through `POST /v1/registry/workers/{workerId}/credentials/rotate`. Cloudflare Access protects the control-plane hostname; the registry additionally requires the per-worker credential.

## Host identity

1. The worker registration workflow creates an immutable Worker Registry `workerId`.
2. Set the same value in `/etc/ubuntu-time/agent.json` as `hostId`.
3. On first start, the agent persists that ID in `/var/lib/ubuntu-time/host-id`.
4. A later config change that does not match the persisted ID causes startup to fail closed.
5. Replacing a physical/virtual host requires a new registered host identity and an explicit application failover; it is never caused by Runner rotation.

Do not invent a host ID locally and do not put tenant/project ownership into the heartbeat. The Worker Registry derives ownership from the registered credential.

## Files and ownership

- `/opt/ubuntu-time/` — versioned, root-owned agent package.
- `/etc/ubuntu-time/agent.json` — root-owned config, mode `0640`; no secrets.
- `/var/lib/ubuntu-time/host-id` — persistent enrolled identity.
- `/var/lib/ubuntu-time/heartbeat-sequence` — monotonic heartbeat sequence.
- `/var/lib/ubuntu-time/credential-rotated-at` — durable rotation schedule marker.
- `/var/lib/ubuntu-time/host-token` — active `swk_` credential, mode `0600`, readable/writable only by the dedicated `ubuntu-time` service user and root.

The systemd unit creates the state directory with mode `0700`. Credential updates use write-to-temp + atomic rename. The raw token is never written to logs, CLI arguments, Actions output or repository files.

## Install sequence (only after the Registry API and Worker credential are ready)

1. Create the dedicated `ubuntu-time` user/group with no login shell.
2. Install Node.js 22 or newer and the signed/versioned agent package under `/opt/ubuntu-time`.
3. Install `/etc/ubuntu-time/agent.json` using the actual registered `hostId` and the control-plane URL above.
4. Place the one-time Worker Registry credential at `/var/lib/ubuntu-time/host-token`, owned by `ubuntu-time:ubuntu-time`, mode `0600`.
5. Install `systemd/ubuntu-time-agent.service`, then run `systemctl daemon-reload`.
6. Enable/start only `ubuntu-time-agent.service`; verify the first heartbeat and two later 30-second heartbeats, including host-presence expiry updates.
7. Verify `host-id` and `heartbeat-sequence` persist across an agent restart.
8. Confirm user desktop, browser, app, database, container and `cloudflared` units are separate from the agent and have independent lifecycles.

Do not start the agent with placeholder config, an unregistered worker ID, a fake token, or before the additive Worker Registry migration and deployment have been verified.

## Credential rotation

- Worker credentials expire after 30 days.
- The host agent stages a new credential after 20 days.
- The registry keeps the current credential valid while the replacement is pending.
- The host agent writes the new token atomically, then immediately sends a heartbeat using it.
- Only that successful heartbeat promotes the new credential and revokes the old one.
- If the rotate response is lost, the old credential remains usable and the host may retry. If the new token was saved but activation was interrupted, the next heartbeat completes the promotion.
- A missed rotation never stops the Ubuntu host. If the credential has already expired (e.g. host offline for longer than its validity), administrator re-enrollment is required; this is not auto-repaired by a broad or unauthenticated endpoint.

## Agent safety boundary

The host agent:
- Reads local health metrics and a dedicated Worker Registry credential.
- Sends a bounded HTTPS heartbeat every 30 seconds; the Registry host-presence lease is 120 seconds.
- Retries control-plane outages with bounded exponential backoff.
- Does not execute remote shell commands.
- Does not call systemctl, kill, restart, reboot, unmount, modify network routes, or stop user services.
- Does not manage the user's desktop, browser profile, databases, containers, persistent volumes, Tunnel or integration process trees.

A failed heartbeat changes control-plane status and prevents new compute tasks being assigned. Existing Ubuntu processes and user connections continue.
