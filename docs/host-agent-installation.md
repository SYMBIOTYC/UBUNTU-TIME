# Host agent installation contract

Status: Worker Registry control plane, host agent and secure installer are implemented. No persistent Ubuntu host is currently enrolled or verified.

## Production dependencies already deployed

- Cloud-Compute Worker Registry PR #40 merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- D1 migration `0005_worker_host_heartbeat_lease` is applied.
- Cloudflare Worker `symbiotyc-cloud-control-plane` version 13 is live.
- Production E2E [#53126100175](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/actions/runs/53126100175) passed heartbeat, 120-second host presence, sequence fencing and staged credential rotation.
- Access app `SYMBIOTYC Ubuntu Remote Desktop` and inactive 404-only Tunnel `ubuntu-time-desktop` have been staged for `desktop.symbiotyc.net`.

## Remaining prerequisites

- A separately provisioned, persistent Ubuntu Server 24.04 host with stable disk.
- Node.js 22 or newer installed at `/usr/bin/node`.
- A real Worker Registry enrollment that supplies the immutable `workerId` and one-time `swk_` credential.
- An authorized SSH/RemoteView or equivalent management channel for secure config and credential delivery.
- Host-owned systemd layout for desktop, browser, containers, databases and integrations.

The control plane is the existing Cloud-Compute Worker Registry, not GROUP and not the disposable Browser Session Broker:

`https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev`

The agent sends only `POST /v1/registry/heartbeat` and performs credential rotation through `POST /v1/registry/workers/{workerId}/credentials/rotate`. The Registry authenticates the per-worker credential.

## Host identity

1. The authorized host registration process creates an immutable Worker Registry `workerId`.
2. Set the exact value in `/etc/ubuntu-time/agent.json` as `hostId`.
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

The installer expects the host to be enrolled and the one-time credential to be delivered already. It does not create Worker Registry records, generate credentials or accept a token in a command-line argument.

1. Clone the repository to its canonical root-owned path:

   ```bash
   sudo git clone https://github.com/SYMBIOTYC/UBUNTU-TIME.git /opt/ubuntu-time
   ```

2. Install the registered host config at `/etc/ubuntu-time/agent.json`. Example shape (replace the host ID with the exact Worker Registry `workerId`):

   ```json
   {
     "controlPlaneUrl": "https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev",
     "hostId": "REPLACE_WITH_REGISTERED_WORKER_ID",
     "agentVersion": "0.1.0"
   }
   ```

   Protect it as root-owned `0640` under a root-owned `0750` directory. It contains no credential.

3. Create the state directory and deliver the one-time Worker Registry credential directly through the authorized management channel. The transfer source should be a root-only staging file; do not type or paste the token into a shell command:

   ```bash
   sudo install -d -o root -g root -m 0700 /var/lib/ubuntu-time
   sudo install -o root -g root -m 0600 /secure/staging/worker-token /var/lib/ubuntu-time/host-token
   ```

   The installer validates the credential format without displaying its value, then changes ownership to `ubuntu-time:ubuntu-time` and keeps mode `0600`.

4. Install/verify the pinned Node.js prerequisite:

   ```bash
   sudo bash /opt/ubuntu-time/scripts/install-nodejs-22.sh
   /usr/bin/node --version
   ```

   The bootstrap is Ubuntu Server 24.04-only and supports amd64/arm64. It uses the NodeSource 22.x APT repository with a pinned signing-key fingerprint and a repository-scoped `Signed-By` keyring. It refuses to overwrite a different existing NodeSource configuration, never pipes a downloaded setup script into a shell, and installs only the `nodejs` package (no full OS upgrade). If Node.js 22+ is already installed, it verifies the runtime and exits without changing APT.

5. Install the host agent:

   ```bash
   sudo bash /opt/ubuntu-time/scripts/install-host-agent.sh
   ```

   The agent installer supports Ubuntu Server 24.04 only and requires Node.js 22 or newer. Before installing or starting anything, it validates the HTTPS control-plane URL, enrolled host ID, credential file, file link counts and directory permissions. It installs the agent source and systemd unit, reloads systemd, enables only `ubuntu-time-agent.service` and confirms it is active. On an upgrade it restarts only that agent service.

6. Verify the service and heartbeat:

   ```bash
   systemctl is-active ubuntu-time-agent.service
   journalctl -u ubuntu-time-agent.service -n 30 --no-pager
   ```

   Expect structured `host.heartbeat.accepted` events at a 30-second interval and an increasing persisted heartbeat sequence. Do not copy logs containing any future application data into public artifacts.

7. Confirm the host ID and sequence survive an agent-only restart. Confirm the desktop, Chromium, application, database, container and `ubuntu-time-cloudflared.service` units remain separate and active.

The installer does not provision a VM, install Node.js, create DNS records, install the desktop stack, install `cloudflared`, configure Access or mutate any Cloudflare resource. It does not restart Docker or user services.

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

The companion desktop installer is documented in [Persistent desktop installation](persistent-desktop-installation.md). Install it only after the agent enrollment is validated. The desktop remains a separate host-owned service tree, not a child of the agent process.

## Agent safety boundary

The host agent reads local metrics and sends a bounded HTTPS heartbeat every 30 seconds. It retries outages with bounded exponential backoff. It does not execute remote shell commands and does not call systemctl, kill, restart, reboot, unmount, modify network routes or stop user services.

A failed heartbeat blocks new compute task assignment only. Existing Ubuntu processes and user connections continue.
