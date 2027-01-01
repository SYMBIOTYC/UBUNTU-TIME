# Ubuntu session continuity architecture

**Status:** architecture and host-agent implementation are in a feature branch. A real persistent Ubuntu host, Cloudflare Tunnel and production host enrollment are not yet provisioned or verified.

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
                      stable hostname / WSS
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

## Component ownership

| Component | Owns | Must not own |
|---|---|---|
| Persistent Ubuntu host | OS, disk, desktop, browser, user services, integrations, Tunnel connector | GitHub Actions job lifetime |
| UBUNTU-TIME | Host identity policy, heartbeat agent, host lease health, maintenance/failover rules | User process tree, desktop lifecycle |
| Cloud-Compute Worker Registry | Worker identity/credential, monotonic heartbeat sequence, host-presence lease and job admission | OS shutdown/reboot |
| Cloudflare | Stable ingress, Access identity gate, Tunnel transport, Worker edge and telemetry | User processes/VM RAM |
| UBUNTU-RUNNER | CI, builds, tests and bounded automation | User desktop, files, browser profile, DBs or Tunnel |

GROUP and CLOUD-PC have a separate Windows Cloud-PC session authority. Do not route Ubuntu host identity through the Windows Cloud-PC lease contract. The Ubuntu host uses the existing Cloud-Compute Worker Registry.

## Non-negotiable invariants

- host_id remains stable through Runner generations.
- host_generation changes only during an explicitly approved host replacement, not during Runner replacement.
- Runner rotation does not call host shutdown/reboot, stop/restart user services, detach disks, kill desktop/browser processes, change Tunnel routes or remove user files.
- Runner is never the parent process or systemd supervisor of Xfce, Chromium, websockify, databases, application services or integration workers.
- User processes have independent host-owned systemd units, Docker/container lifecycles and persistent volumes.
- The host agent only reports metrics, heartbeats and rotates its own credential. It does not execute remote shell commands.
- Missing heartbeat degrades control-plane availability and prevents new task assignment; it never stops existing user workloads.
- No second writable primary is allowed. A new host must be fenced by the authoritative Registry/lease plane before an app-level route is promoted.
- A file checkpoint does not migrate RAM, kernel state, open process handles, live TCP sockets or established VNC/WebSocket sessions.

## Desktop and reconnect

The display server, window manager, browser and VNC/WebSocket bridge are started by host-owned systemd units at boot. A browser profile is stored on the persistent host, not under Runner workspace or Actions artifacts.

noVNC should be served through a stable HTTPS hostname and WebSocket path routed by Cloudflare Tunnel to a loopback websockify listener. The raw VNC listener remains bound to loopback and requires authentication. Reopening the client connects to the same host/display, rather than discovering a new Runner URL.

A network interruption may cause a client reconnect; it must not cause the desktop process to restart. Reconnect success must be verified with a real host before calling it production-ready.

## User integration persistence

Use stable hostnames/service discovery rather than ephemeral Runner IPs, job IDs or temporary noVNC URLs. Database files and application state stay on persistent host disks or appropriate managed databases. User credentials stay in a host secret store, not Runner logs, repository files or artifacts.

Applications should implement graceful restart and readiness semantics independently. UBUNTU-TIME will not infer that an application may be restarted merely because its host agent or Runner was replaced.

## Host heartbeat and lease

The current Cloud-Compute Worker Registry extension is proposed to store:
- immutable Worker Registry workerId;
- host boot ID;
- monotonic heartbeat sequence;
- agent version;
- bounded health metrics;
- host-presence expiry timestamp.

The host agent sends a heartbeat every 30 seconds. Worker Registry host-presence lease TTL is 120 seconds. This is a control-plane presence record, distinct from per-job compute lease.

If heartbeat expires:
- mark the Worker/host unavailable for new compute leases;
- surface a stale/DEGRADED state and alert;
- keep host processes and connections running;
- reconcile the same registered identity when communication returns.

Credential rotation is scheduled at 20 days against a 30-day credential TTL. The Registry keeps the current key valid until a heartbeat authenticated by the pending key successfully promotes it.

## Runner rotation protocol

1. Runner A completes or is cancelled.
2. A separate UBUNTU-RUNNER job B starts with a new OIDC identity.
3. B accesses only control-plane/CI resources assigned to it.
4. The Ubuntu host and ubuntu-time-agent.service continue without restart.
5. Host ID, boot ID, disk, systemd unit state, Tunnel hostname and user services remain unchanged.
6. Runner B exits; another job can repeat the cycle.

If a future operation needs to run on the host, it must use a separately authenticated, allowlisted host task protocol with a deadline, idempotency key, isolated task scope and no authority over user-service units. That remote task queue is not part of the current heartbeat agent.

## Host maintenance and disaster recovery

Host maintenance is independent from Runner rotation. It requires:
- an approved maintenance window;
- application-consistent data replication/backup;
- a replacement host ready in standby;
- per-application health checks;
- authoritative lease fencing of the old host;
- an app-aware route cutover and rollback path.

A stable Cloudflare hostname does not keep an existing TCP/WebSocket/RFB connection alive when the host itself is lost. For near-zero service interruption, each application needs its own HA strategy, replicated state, reconnect semantics and redundancy. A generic VM swap cannot promise transparent process migration.

## Explicitly rejected

- Keeping GitHub Actions alive forever to host the user desktop.
- Starting a fresh Ubuntu desktop every time a Runner lease expires.
- Restarting the user VM as part of Runner renewal.
- Treating a filesystem snapshot as a live process/socket snapshot.
- Automatically stopping workloads when the host heartbeat is late.
- Exposing passwordless VNC/RFB on a public interface.
