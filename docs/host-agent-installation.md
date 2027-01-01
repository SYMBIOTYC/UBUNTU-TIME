# Host agent installation contract

Status: control plane and desktop installer are implemented. No persistent Ubuntu host is currently enrolled or verified.

## Production dependencies already deployed

- Cloud-Compute Worker Registry PR #40 merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- D1 migration `0005_worker_host_heartbeat_lease` is applied.
- Cloudflare Worker `symbiotyc-cloud-control-plane` version 13 is live.
- Production E2E [#53126100175](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/actions/runs/53126100175) passed heartbeat, 120-second host presence, sequence fencing and staged credential rotation.
- Access app `SYMBIOTYC Ubuntu Remote Desktop` and inactive 404-only Tunnel `ubuntu-time-desktop` have been staged for `desktop.symbiotyc.net`.

## Remaining prerequisites

- A separately provisioned, persistent Ubuntu 24.04 host with stable disk.
- Host-owned systemd layout for desktop, browser, containers, databases and integrations.
- Authorized RemoteView/SSH or equivalent management channel for secure one-time credential handoff.
- A real Worker Registry enrollment created for that host.
- Tunnel credential delivered directly to the host through the authorized management channel.

The control plane is the existing Cloud-Compute Worker Registry, not GROUP and not the disposable Browser Session Broker:

`https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev`

The agent sends only `POST /v1/registry/heartbeat` and performs credential rotation through `POST /v1/registry/workers/{workerId}/credentials/rotate`. The Registry authenticates the per-worker credential.

## Host identity

1. The authorized host registration process creates an immutable Worker Registry `workerId`.
2. Set the same value in `/etc/ubuntu-time/agent.json` as `hostId`.
3. On first start, the agent persists that ID in `/var/lib/ubuntu-time/host-id`.
4. A later config change that does not match the persisted ID causes startup to fail closed.
5. Replacing a physical/virtual host requires a new registered host identity and explicit application failover; it is never caused by Runner rotation.

Do not invent a host ID locally and do not put tenant/project ownership into heartbeat payloads.

## Files and ownership

- `/opt/ubuntu-time/` — versioned, root-owned agent package.
- `/etc/ubuntu-time/agent.json` — root-owned config, mode `0640`; no secrets.
- `/var/lib/ubuntu-time/host-id` — persistent enrolled identity.
- `/var/lib/ubuntu-time/heartbeat-sequence` — monotonic heartbeat sequence.
- `/var/lib/ubuntu-time/credential-rotated-at` — durable rotation schedule marker.
- `/var/lib/ubuntu-time/host-token` — active `swk_` credential, mode `0600`, readable/writable only by the dedicated `ubuntu-time` service user and root.

The systemd unit creates the state directory with mode `0700`. Credential updates use write-to-temp + atomic rename. The raw token is never written to logs, CLI arguments, Actions output or repository files.

## Install sequence

1. Create the dedicated `ubuntu-time` user/group with no login shell.
2. Install Node.js 22 or newer and the signed/versioned agent package under `/opt/ubuntu-time`.
3. Install `/etc/ubuntu-time/agent.json` with the actual registered `hostId` and production control-plane URL.
4. Place the one-time Worker Registry credential at `/var/lib/ubuntu-time/host-token`, owned by `ubuntu-time:ubuntu-time`, mode `0600`.
5. Install `systemd/ubuntu-time-agent.service`, then run `systemctl daemon-reload`.
6. Enable/start only `ubuntu-time-agent.service`; verify the first heartbeat and two later 30-second heartbeats.
7. Verify `host-id` and `heartbeat-sequence` persist across agent restarts.
8. Confirm user desktop, browser, app, database, container and `cloudflared` units are separate from the agent and have independent lifecycles.

## Credential rotation

- Worker credentials expire after 30 days.
- The host agent stages a replacement after 20 days.
- Registry keeps the current credential valid while the replacement is pending.
- The host agent atomically writes the new token, then immediately sends a heartbeat using it.
- Only that successful heartbeat promotes the new credential and revokes the old one.
- If the rotate response is lost, the old credential remains usable and the host may retry.
- A missed rotation never stops Ubuntu. If credentials expire while the host is offline for longer than their validity, an authorized re-enrollment is required.

## Cloudflare desktop ingress

Access app `desktop.symbiotyc.net` is staged with owner-only policy. Tunnel `ubuntu-time-desktop` is created but inactive and configured to return 404. No DNS record or connector exists yet.

After the real host is available, secure delivery of the Tunnel credential and the noVNC origin mapping must be carried out over the authorized host-management channel. Never put Tunnel tokens in repository content, logs, artifacts or chat.

## Persistent desktop stack

The companion desktop installer is documented in [Persistent desktop installation](persistent-desktop-installation.md).

After the host is securely enrolled and its agent credentials are installed, the desktop stack can be installed independently:

~~~bash
sudo git clone https://github.com/SYMBIOTYC/UBUNTU-TIME.git /opt/ubuntu-time
sudo bash /opt/ubuntu-time/scripts/install-persistent-desktop.sh
~~~

The installer is limited to Ubuntu Server 24.04. It creates a separate `ubuntu-desktop` account and installs five host-owned units:
- `ubuntu-time-xvfb.service` — display `:99`, X11 TCP disabled;
- `ubuntu-time-desktop.service` — XFCE session;
- `ubuntu-time-browser.service` — Chromium with a persistent Snap profile;
- `ubuntu-time-vnc.service` — password-protected VNC bound to loopback port 5900;
- `ubuntu-time-novnc.service` — websockify/noVNC bound to loopback port 6080.

The VNC password is stored separately at `/etc/ubuntu-time-desktop/vnc.pass`. It is not shared with `ubuntu-time-agent`. The installer verifies that all five services are active, that both ports are listening on loopback and that the noVNC page responds over local HTTP. It does not configure DNS or start `cloudflared`.

The systemd units and desktop account are independent from the host agent and all user application services. Runner replacement has no authority to restart or stop them.

## Agent safety boundary

The host agent reads local metrics and sends a bounded HTTPS heartbeat every 30 seconds. It retries outages with bounded exponential backoff. It does not execute remote shell commands and does not call systemctl, kill, restart, reboot, unmount, modify network routes or stop user services.

A failed heartbeat blocks new compute task assignment only. Existing Ubuntu processes and user connections continue.
