# Operations and recovery

## Cloudflare Tunnel connector operations

The host-owned connector is `ubuntu-time-cloudflared.service`. It uses a root-owned Tunnel token file and exposes only a loopback metrics/readiness endpoint at `127.0.0.1:20241`.

~~~bash
systemctl is-active ubuntu-time-cloudflared.service
curl --fail --silent --show-error http://127.0.0.1:20241/ready -o /dev/null
journalctl -u ubuntu-time-cloudflared.service -n 100 --no-pager
~~~

Do not print, cat, upload or copy the token into logs. A connector failure must not restart the desktop, host agent, databases or user services. Keep the Tunnel DNS route inactive until the host-side connector and Access checks pass.

## Persistent desktop service operations

The desktop stack is installed from [Persistent desktop installation](persistent-desktop-installation.md). Its lifecycle is host-owned and separate from the agent and Runner.

Check unit state:

~~~bash
systemctl is-active ubuntu-time-xvfb ubuntu-time-desktop ubuntu-time-browser ubuntu-time-vnc ubuntu-time-novnc
ss -ltnp | grep -E '127\.0\.0\.1:(5900|6080)'
curl --fail --silent --show-error http://127.0.0.1:6080/vnc.html -o /dev/null
~~~

If one unit fails, inspect only that service's journal. Do not stop the entire desktop stack during ordinary Runner rotation. Do not open VNC/RFB to a public interface.

## Normal Runner rotation

1. Verify the Runner's exact GitHub OIDC identity and workflow reference.
2. Start/replace Runner job B independently of the Ubuntu host.
3. Confirm the persistent host ID and boot ID are unchanged.
4. Confirm user desktop, browser, service processes, Docker containers, volumes and Tunnel connector remain up.
5. Confirm existing HTTP/WebSocket connections stay connected; test noVNC client reconnect against the same host/display.
6. Retire Runner A and delete only its workspace/artifacts.

Expected Ubuntu impact: none.

## Host heartbeat or credential outage

- Worker Registry host-presence lease TTL is 120 seconds; normal heartbeat interval is 30 seconds.
- A missed lease marks the host unavailable for new compute work.
- Do not stop/restart user services, desktop, browser, containers, databases or Tunnel.
- Agent retries with bounded exponential backoff and reports DEGRADED in structured logs.
- A 401 after credential expiry requires the approved re-enrollment procedure; never disable authorization or create a generic fallback token.
- The agent rotates at 20 days; current credential stays active until the new credential's heartbeat promotes it.

## Ubuntu host maintenance

Host maintenance has a separately approved change window. Freeze only the named application workloads using their own lifecycle contracts, back up/replicate data, validate a standby, acquire a new authoritative host epoch and cut over the named application routes. Runner turnover is never a maintenance trigger.

## Host failure

1. Mark the old host LOST only with independent failure evidence.
2. Fence the old host through Worker Registry / authorized infrastructure management before allowing a second writer.
3. Recover persistent data from verified disks/backups/application replication.
4. Start a replacement host with a new registered host ID/generation.
5. Validate each service and integration independently.
6. Switch only the specific application/Tunnel route after readiness checks.
7. Verify reconnect and rollback.

A replacement host does not inherit RAM, live process handles or established TCP/WebSocket/VNC sessions. User-facing interruption depends on application redundancy and reconnect behavior.

## Required structured events

- host.heartbeat.accepted, host.heartbeat.degraded
- host.credential.rotation_staged
- runner.started, runner.replaced, runner.completed
- host.maintenance.approved, host.generation.fenced, host.route.promoted

Never log access tokens, Worker credentials, VNC passwords, cookies, unredacted environment variables or user file content.

## Acceptance matrix

| Scenario | Expected |
|---|---|
| Runner exits normally | Ubuntu services and connections unchanged |
| Runner killed or cancelled | Ubuntu services and connections unchanged |
| New Runner starts while previous exits | Same host ID/generation, no process restart |
| Host loses Registry connectivity | Host keeps serving; control plane degrades |
| Agent restarts | Same persisted host ID and sequence continues |
| Credential rotation response is lost | Old credential remains active; retry allowed |
| New credential saved before activation | Next heartbeat promotes pending key |
| cloudflared reconnects | User processes remain active; same Tunnel hostname |
| Host itself fails | Separate application-specific recovery; interruption is not hidden |


## Cloudflare Tunnel connector operations

After the enrolled host has its desktop stack and secure Tunnel token file:
- Check `systemctl is-active ubuntu-time-cloudflared.service`.
- Check `curl --fail http://127.0.0.1:20241/ready`.
- Check only loopback listeners on ports 5900, 6080 and 20241.
- Inspect failures with `journalctl -u ubuntu-time-cloudflared.service -n 100 --no-pager`; never print the token file.

The connector is part of the host lifecycle, not the Runner lifecycle. Do not stop it during Runner rotation. If noVNC is stopped for planned maintenance, systemd stops the dependent Tunnel connector; restart the origin first, then confirm Tunnel readiness.
