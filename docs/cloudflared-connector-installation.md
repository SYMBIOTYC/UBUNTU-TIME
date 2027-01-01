# Cloudflare Tunnel connector installation

**Status:** connector service and installer are implemented and policy-tested. No real Ubuntu host has been enrolled, and this installer has not been executed on production hardware.

## Existing Cloudflare resources

- Tunnel: ubuntu-time-desktop, UUID cd8976fa-3b65-4adc-aafd-19a75adee20a.
- Access application: desktop.symbiotyc.net, owner-only policy.
- Remote-managed ingress: desktop.symbiotyc.net -> http://127.0.0.1:6080.
- Origin Request Access validation: required, Access team falling-mountain-3235, audience pinned to the Access app.
- Metrics/readiness endpoint: 127.0.0.1:20241.
- Tunnel is currently inactive with zero connectors; desktop DNS record does not exist.

The Access application and remote-managed Tunnel config are staged. This does not mean the public desktop endpoint is live.

## Prerequisites

- Enrolled Ubuntu Server 24.04 host.
- Desktop stack installed and active: ubuntu-time-xvfb, ubuntu-time-desktop, ubuntu-time-browser, ubuntu-time-vnc, ubuntu-time-novnc.
- Local noVNC responds at http://127.0.0.1:6080/vnc.html.
- Outbound DNS and TCP/UDP port 7844 are allowed to Cloudflare Tunnel endpoints; outbound TCP/443 is allowed for Access JWT validation.
- A one-time Tunnel token delivered directly to that host through its authorized management channel.

## Secret delivery

The connector reads the remotely-managed Tunnel token from:

/etc/cloudflared/ubuntu-time-desktop/token

Required ownership and permissions:
- `/etc/cloudflared`: root-owned and not group/world writable;
- `/etc/cloudflared/ubuntu-time-desktop`: initially locked to root:root, mode 0700 by the installer, then root:cloudflared, mode 0750;
- token file: root:cloudflared, mode 0640, one regular file link only.

Never commit the Tunnel token, put it in a repository variable, GitHub Actions log/artifact, command-line argument, shell environment or chat. The installer does not generate or print the token; Cloudflare supplies it and it must be transferred using the already-authorized host-management channel.

## Install

After placing the token at the path above:

~~~bash
sudo bash /opt/ubuntu-time/scripts/install-cloudflared-connector.sh
~~~

The connector is outbound-only. Do not open inbound firewall ports. Cloudflare Tunnel uses outbound TCP or UDP 7844 (HTTP/2 or QUIC); the staged Access JWT origin check also needs outbound TCP/443 to the Access team endpoint. See [Cloudflare connectivity pre-checks](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/troubleshoot-tunnels/connectivity-prechecks/) and [Tunnel firewall requirements](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/).

The installer:
1. checks Ubuntu 24.04, root, systemd, apt, curl, ss and dpkg;
2. verifies the Tunnel token file exists and is within a bounded size, without displaying its contents;
3. refuses to start until the host-owned noVNC unit is active and the local noVNC page responds;
4. installs Cloudflare's signing key and official apt repository;
5. installs cloudflared and requires version 2025.4.0 or newer for --token-file;
6. creates a dedicated system account and protects the token directory/file;
7. installs and enables ubuntu-time-cloudflared.service;
8. waits for http://127.0.0.1:20241/ready and verifies the metrics listener is loopback-only.

The service uses a dedicated cloudflared account, --token-file (never --token), automatic systemd restart, no access to the desktop home or host-agent credentials, and a loopback-only metrics/readiness endpoint.

## Verify

~~~bash
systemctl is-active ubuntu-time-cloudflared.service
curl --fail --silent --show-error http://127.0.0.1:20241/ready -o /dev/null
ss -ltnp | grep -E '127\\.0\\.0\\.1:(5900|6080|20241)'
~~~

Inspect failures without printing secrets:

~~~bash
journalctl -u ubuntu-time-cloudflared.service -n 100 --no-pager
~~~

Do not run cloudflared tunnel route dns from this installer. Do not add a DNS record until the enrolled host, desktop local health, Tunnel connector and Access origin validation have been verified.

## What remains after the host is connected

1. Verify the Tunnel appears as connected in Cloudflare.
2. Confirm the origin Request Access JWT check remains required and uses the existing Access app audience.
3. Create the proxied CNAME desktop.symbiotyc.net -> cd8976fa-3b65-4adc-aafd-19a75adee20a.cfargotunnel.com.
4. Test Access login and HTTPS/WSS noVNC in an authenticated browser.
5. Verify the desktop, Chromium profile and user services survive client reconnect and Runner A->B->C rotation.

No DNS, Access policy or Tunnel ingress mutation is performed by the host installer. No live host or public desktop availability is claimed until these steps pass.

## Upstream CLI reference

Implementation details are checked against Cloudflare's current documentation:
- [Debian/Ubuntu APT repository and signing key](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/).
- [Tunnel run parameters](https://developers.cloudflare.com/tunnel/reference/run-parameters/) documents `--metrics`, `--no-autoupdate` and `--token-file`.
- Cloudflare requires `cloudflared 2025.4.0` or newer for `--token-file`.
- [Tunnel observability](https://developers.cloudflare.com/tunnel/observability/) documents the local metrics endpoint and `/ready` health probe.

The service intentionally has no fixed CPU quota or memory ceiling; capacity remains controlled by the host instead of throttling remote desktop traffic arbitrarily.
