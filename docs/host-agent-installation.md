# Host agent installation contract

This is a packaging/install contract, not evidence of an installed or enrolled machine.

## Prerequisites

- A separately provisioned, persistent Ubuntu 24.04 host.
- Stable persistent disk and a host-owned systemd service layout.
- Cloudflare Tunnel already established for that host.
- A deployed UBUNTU-TIME control plane with the authenticated heartbeat API.
- A GROUP-issued host identity/credential lifecycle and a per-host short-lived credential file.

The control-plane URL and token are intentionally not provisioned by this repository until the Worker/GROUP enrollment chain is deployed.

## Files and ownership

- /opt/ubuntu-time/ — versioned agent package, root-owned and not writable by the agent user.
- /etc/ubuntu-time/agent.json — root-owned configuration, mode 0640.
- /etc/ubuntu-time/host-token — short-lived host credential, root-owned, mode 0600; rotated by the approved credential enrollment process.
- /var/lib/ubuntu-time/host-id — stable generated host identity, retained across agent upgrades and reboots.
- /var/lib/ubuntu-time/heartbeat-sequence — monotonic sequence state, retained across reboots.

The systemd unit uses LoadCredential so the runtime receives a read-only credential copy through CREDENTIALS_DIRECTORY. Never put the credential in the config, shell arguments, Actions output, repository variables or logs.

## Install sequence (after control-plane acceptance)

1. Create the ubuntu-time system user and group with no login shell.
2. Install the signed/versioned Node.js agent under /opt/ubuntu-time.
3. Create /etc/ubuntu-time/agent.json with the verified production endpoint and agent version.
4. Place a valid, short-lived enrollment-issued host credential at /etc/ubuntu-time/host-token.
5. Install systemd/ubuntu-time-agent.service.
6. Run systemctl daemon-reload, enable and start ubuntu-time-agent.service.
7. Verify the first heartbeat, then two consecutive renewals and the persisted host ID/sequence.
8. Confirm user desktop, browser, apps, databases, containers and Tunnel units have independent systemd lifecycles.

Do not install or start the agent while the heartbeat endpoint returns 404/503 or the GROUP host enrollment path is not active. It must not create host identity in an untrusted tenant based on local config.

## Agent safety boundary

The host agent:
- Reads local OS metrics and a root-owned short-lived credential.
- Sends a bounded HTTPS heartbeat with hostId, boot ID, monotonic sequence, agent version and health metrics.
- Retries transient control-plane outages with bounded exponential backoff.
- Does not execute shell commands received over HTTP.
- Does not call systemctl, kill, restart, reboot, unmount, change network routes or stop user services.
- Does not manage the user's desktop, browser profile, databases, containers or app integrations.

The service continues running after heartbeat failures. Controller status can degrade; user workloads must continue.
