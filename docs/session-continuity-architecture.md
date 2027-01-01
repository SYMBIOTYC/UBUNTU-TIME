# Ubuntu session continuity architecture

**Status:** agent and control-plane implementation are ready; the Worker Registry is deployed. Cloudflare Access and Tunnel are staged. A real persistent Ubuntu host is not yet provisioned or enrolled.

## Objective

Keep one Ubuntu host identity, one desktop display and the user's services/integrations alive while disposable CI/automation Runners are rotated underneath the control plane. Normal Runner replacement must have no effect on the Ubuntu OS, desktop, browser, persistent volumes, service ports, network routes or existing client connections.

The system has two independent lifecycles:

1. **Runner lifecycle:** short-lived, disposable, replaceable.
2. **Ubuntu host lifecycle:** persistent and user-facing; never replaced as part of Runner renewal.

## Topology

~~~text
                         Cloudflare Edge
                DNS + Access + Tunnel + TLS/WSS
                                |
                      desktop.symbiotyc.net
                                |
                  cloudflared systemd connector
                                |
        +-----------------------------------------------+
        | PERSISTENT UBUNTU HOST                         |
        |                                                 |
        | Xfce/Xorg or Xvfb + Chromium/browser profile    |
        | x11vnc (loopback only) + websockify/noVNC       |
        | user apps, APIs, Docker, DBs and integrations   |
        | persistent files and volumes                    |
        | ubuntu-time-agent.service                       |
        +-----------------------------------------------+
                                ^
                                | HTTPS heartbeat / credential rotation
                                |
              Cloud-Compute Worker Registry (D1)
                  120-second host-presence lease
                                ^
                                |
               UBUNTU-TIME host lifecycle policy
                                ^
                                |
       UBUNTU-RUNNER (disposable GitHub Actions jobs)
              CI, diagnostics, bounded operations
                  no ownership of host processes
~~~

## Production control plane

- Cloud-Compute PR #40 merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- D1 migration `0005_worker_host_heartbeat_lease` applied on 2027-01-01.
- Cloudflare Worker `symbiotyc-cloud-control-plane` version 13 deployed at 100%.
- Production E2E #53126100175 proved registration, 120-second host presence, sequence fencing, pending credential rotation, old-key revocation and replay rejection.
- Temporary E2E worker records were revoked and no active worker credential/lease remains.

## Cloudflare desktop ingress (staged)

- Access app `SYMBIOTYC Ubuntu Remote Desktop`, ID `8246e79f-0b97-455e-8d32-9a806eb171eb`, hostname `desktop.symbiotyc.net`, owner-only policy.
- Named Tunnel `ubuntu-time-desktop`, ID `cd8976fa-3b65-4adc-aafd-19a75adee20a`.
- Tunnel is inactive, has zero connectors and only returns 404.
- DNS record for `desktop.symbiotyc.net` does not exist yet.

These resources provide a protected staging boundary, not a working remote desktop.

## Persistent host invariants

- host_id remains stable through Runner generations.
- host_generation changes only during an explicitly approved host replacement, not during Runner replacement.
- Runner rotation never shuts down/reboots host, restarts user services, detaches disks, kills desktop/browser processes, changes Tunnel routes or deletes user files.
- Runner is never the parent process or systemd supervisor of Xfce, Chromium, websockify, databases or user application processes.
- User processes have independent host-owned systemd units, container lifecycles and persistent volumes.
- The host agent only reports health/heartbeats and rotates its credential. It does not execute remote shell commands.
- Missing heartbeat degrades control-plane availability and blocks new task assignment; it never stops existing user workloads.

## Desktop and reconnect

The display server, window manager, browser and VNC/WebSocket bridge are started by host-owned systemd units. Browser profile and application state live on persistent host-owned storage.

The implementation in `scripts/install-persistent-desktop.sh` installs separate units: `ubuntu-time-xvfb`, `ubuntu-time-desktop`, `ubuntu-time-browser`, `ubuntu-time-vnc` and `ubuntu-time-novnc`. Xvfb uses display `:99` with X11 TCP disabled. Chromium uses a persistent profile under the desktop user's home. VNC and noVNC listen only on `127.0.0.1:5900` and `127.0.0.1:6080`. The VNC password is stored under `/etc/ubuntu-time-desktop`, separate from host-agent configuration. See [Persistent desktop installation](persistent-desktop-installation.md).

noVNC is intended to be served through `https://desktop.symbiotyc.net` and a Tunnel route to loopback websockify. Raw RFB/VNC remains loopback-only and authenticated. The same host/display must survive Runner replacement. Actual browser reconnect still requires a real host and E2E validation.

## User integration persistence

Use stable hostnames/service discovery instead of ephemeral Runner IPs/job IDs. Database files and application state stay on persistent host storage or managed databases. Credentials stay in the host secret store, not Runner logs or artifacts.

## Host lease

Host heartbeat every 30 seconds; Worker Registry host-presence TTL 120 seconds. It is separate from per-job compute lease. Expiry prevents new compute assignment only. It never signals host shutdown or user workload stop.

Credentials last 30 days; host agent stages rotation after 20 days. Pending credential is activated only by the next valid heartbeat and the old key is revoked only after successful promotion.

## Runner rotation protocol

1. Runner A completes or is cancelled.
2. Runner B starts with a new short-lived GitHub OIDC identity.
3. B accesses only control-plane/CI tasks.
4. Ubuntu host and host agent continue without restart.
5. Host ID, boot ID, display, storage, Tunnel hostname and user services remain unchanged.
6. Runner B exits; the process repeats.

No remote shell/task execution API is included in the current heartbeat-only agent. Future host tasks require an authenticated allowlist, deadline, idempotency key, isolated task scope and no authority over user-service units.

## Host maintenance and disaster recovery

Host maintenance is independent from Runner rotation. It requires an approved window, application-consistent replication/backup, a validated standby, authoritative fencing, per-application readiness and rollback.

A host replacement cannot inherit RAM, kernel state, live process handles or established TCP/WebSocket/VNC sockets. Zero interruption requires application-specific HA, replicated state and reconnect-aware clients; a generic VM replacement cannot promise that.

## Outstanding acceptance

- [x] Worker Registry production API/schema deployed.
- [x] Registry E2E including safe key rotation and sequence fencing passed.
- [x] Dedicated Access app and inactive 404-only Tunnel staged.
- [ ] Real persistent Ubuntu host provisioned/enrolled.
- [ ] Agent and desktop stack installed and verified on that host.
- [ ] Tunnel connector installed on that host.
- [ ] DNS record and noVNC origin route activated.
- [ ] Browser reconnect and user integrations verified.
- [ ] A → B → C Runner rotation confirmed on live host with no user-service interruption.
