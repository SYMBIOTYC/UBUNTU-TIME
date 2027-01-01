# Persistent Ubuntu desktop installation

**Status:** installer, systemd units and automated policy tests are implemented in this change set. No real host has been installed or tested yet.

## Scope

This component creates a persistent XFCE desktop and Chromium browser on an already provisioned Ubuntu Server 24.04 host. It is independent from:
- `ubuntu-time-agent.service` (Worker Registry heartbeat and credential rotation);
- `cloudflared.service` (Cloudflare Tunnel connector, added only after host enrolment);
- Docker, databases, API services and user integrations;
- disposable GitHub Actions / `UBUNTU-RUNNER` jobs.

The desktop process tree is owned by `ubuntu-desktop`, not by the host agent or Runner.

## Installer

Clone the repository to a root-owned path and run the installer:

~~~bash
sudo git clone https://github.com/SYMBIOTYC/UBUNTU-TIME.git /opt/ubuntu-time
sudo bash /opt/ubuntu-time/scripts/install-persistent-desktop.sh
~~~

Requirements:
- Ubuntu Server 24.04 LTS;
- systemd, apt and an outbound network connection for package installation;
- free display `:99`;
- root/sudo access.

The installer:
1. installs Xvfb, XFCE, x11vnc, noVNC/websockify and Chromium;
2. creates `ubuntu-desktop` with home `/home/ubuntu-desktop` if absent;
3. preserves the independent `ubuntu-time` service identity if it already exists;
4. stores the Chromium profile under `/home/ubuntu-desktop/snap/chromium/common/chromium-profile`;
5. installs five separate systemd services;
6. prompts for a local VNC password if `/etc/ubuntu-time-desktop/vnc.pass` does not exist;
7. enables the services and verifies they become active;
8. verifies VNC and noVNC listeners are on `127.0.0.1` and noVNC returns its page over local HTTP.

The VNC password is not printed, committed or uploaded. The file is owned by root and group `ubuntu-desktop`, mode `0640`; its parent directory is root:ubuntu-desktop, mode `0750`. The separate `/etc/ubuntu-time` directory and host credential are not opened to the desktop account.

## Services

| Unit | Purpose | Bind/state |
|---|---|---|
| `ubuntu-time-xvfb.service` | X virtual display | `:99`, X11 TCP disabled, Xauthority |
| `ubuntu-time-desktop.service` | XFCE desktop session | persistent home/config |
| `ubuntu-time-browser.service` | Chromium | persistent Snap profile |
| `ubuntu-time-vnc.service` | authenticated VNC server | `127.0.0.1:5900` |
| `ubuntu-time-novnc.service` | WebSocket + static noVNC | `127.0.0.1:6080` |

The VNC and noVNC listeners are not public services. Do not remove `-localhost`, change the websockify bind address to `0.0.0.0`, or open inbound firewall ports.

## Verification

After the installer completes:

~~~bash
systemctl is-active ubuntu-time-xvfb ubuntu-time-desktop ubuntu-time-browser ubuntu-time-vnc ubuntu-time-novnc
ss -ltnp | grep -E '127\.0\.0\.1:(5900|6080)'
curl --fail --silent --show-error http://127.0.0.1:6080/vnc.html -o /dev/null
~~~

Inspect a specific service if it fails:

~~~bash
journalctl -u ubuntu-time-xvfb.service -n 100 --no-pager
journalctl -u ubuntu-time-desktop.service -n 100 --no-pager
journalctl -u ubuntu-time-browser.service -n 100 --no-pager
journalctl -u ubuntu-time-vnc.service -n 100 --no-pager
journalctl -u ubuntu-time-novnc.service -n 100 --no-pager
~~~

The script fails if a unit does not become active, either listener is not loopback-bound, or the noVNC HTTP check fails.

## Persistence and Runner independence

- Display, XFCE, Chromium profile, VNC and noVNC run as host-owned systemd units.
- A GitHub Actions Runner is never their parent/supervisor.
- Runner exit, timeout, cancellation or replacement has no dependency on these services and must not restart them.
- The desktop installer never calls `systemctl stop/restart/disable` for `ubuntu-time-agent`, Docker, databases or `cloudflared`; it never calls `pkill`, `killall`, reboot or shutdown.
- Host agent outage degrades Worker Registry presence only; it does not stop the desktop.
- Browser data is in the persistent desktop home and is not stored in Actions artifacts.

## Cloudflare activation is separate

The connector is installed by [Cloudflare Tunnel connector installation](cloudflared-connector-installation.md), separately from the desktop services. It must not be enabled until the desktop stack passes its local readiness check and the host has been securely enrolled.

The Cloudflare Access app and named Tunnel are already staged for `desktop.symbiotyc.net`. Tunnel ingress points to `http://127.0.0.1:6080` and requires origin-side Access JWT validation, but the Tunnel is inactive, has no connector and no DNS record.

Only after the real host is enrolled:
1. securely deliver the Tunnel token to the host through its authorized management channel;
2. install/start a host-owned `cloudflared` systemd connector;
3. verify connector health and Access JWT validation;
4. create the proxied DNS CNAME;
5. test HTTPS/WSS and reconnect from an authenticated browser.

Never place a Tunnel token or VNC password in Git, Actions logs, artifacts or chat. Never expose VNC/RFB directly.

## Acceptance boundary

CI tests verify installer structure, systemd isolation, loopback addresses and Bash syntax. They do **not** prove the packages have installed on a real Ubuntu host or that a live desktop/browser session has been reached. Production acceptance requires the installation and noVNC reconnect test on the actual persistent host.
