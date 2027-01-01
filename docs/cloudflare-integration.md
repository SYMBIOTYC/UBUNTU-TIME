# Cloudflare integration

**Status:** Worker Registry control plane is deployed and verified. The dedicated desktop Access app and remote-managed Tunnel origin route are staged. No persistent Ubuntu host, Tunnel connector or DNS record is active yet.

## Existing control plane

Ubuntu hosts use the existing Cloud-Compute Worker Registry Worker:

https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev

Production deployment:
- [CLOUD-COMPUTE PR #40](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/pull/40) merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- D1 database `symbiotyc-control-state`, migration `0005_worker_host_heartbeat_lease` applied on January 1, 2027.
- Cloudflare Worker `symbiotyc-cloud-control-plane` version 13 deployed at 100%.
- Existing GitHub OIDC trust bindings and D1 `STATE_DB` binding preserved.
- [Production E2E #53126100175](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/actions/runs/53126100175) passed worker registration, heartbeat, 120-second host-presence TTL, monotonic sequence fencing, staged key rotation, previous-key revocation and replay rejection. Temporary probe worker/credentials revoked after test.

Do not create another Worker/Durable Object lease authority for the same Ubuntu host. Worker Registry owns worker identity and host presence. The host agent is the client. UBUNTU-RUNNER retains a separate GitHub OIDC identity.

## Data path

1. Host agent sends authenticated HTTPS heartbeat every 30 seconds.
2. Worker Registry stores boot ID, sequence, agent version, bounded health JSON and host-presence expiry.
3. Host-presence TTL is 120 seconds. Expired hosts become ineligible for new compute leases.
4. Lease expiry never sends a host shutdown or workload-stop command.
5. Credential renewal is initiated by the host using its active Worker credential. Pending replacement is activated only by the next successful heartbeat.

## Dedicated desktop Access application

- Application: `SYMBIOTYC Ubuntu Remote Desktop`
- Application ID: `8246e79f-0b97-455e-8d32-9a806eb171eb`
- Hostname: `desktop.symbiotyc.net`
- Type: `self_hosted`
- Session lifetime: 12 hours; binding cookie enabled
- Policy: explicit allow for the SYMBIOTYC account owner only
- Anonymous/public access: none

## Dedicated Cloudflare Tunnel

- Name: `ubuntu-time-desktop`
- UUID: `cd8976fa-3b65-4adc-aafd-19a75adee20a`
- Remote-managed configuration, ingress version 2
- Hostname route: `desktop.symbiotyc.net` → `http://127.0.0.1:6080`
- Origin Request Access validation: required, Access team `falling-mountain-3235`, audience tag pinned to the Access application above
- Final fallback: `http_status:404`
- State: inactive; zero connectors
- DNS: no `desktop.symbiotyc.net` record yet

The Tunnel connector uses outbound-only connections. The host firewall must allow TCP or UDP port 7844 to Cloudflare Tunnel endpoints and outbound TCP/443 for Access JWT validation; no inbound VNC/RFB/WebSocket firewall rule is required. See [Cloudflare Tunnel firewall requirements](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/).

The Tunnel credential is secret and must be transferred directly to the actual host through its approved management channel. Never place it in Git, Actions logs, artifacts or chat. The host-side installer and service are documented in [Cloudflare Tunnel connector installation](cloudflared-connector-installation.md). The intended origin port 6080 is served by the host-owned noVNC/websockify service installed by [Persistent desktop installation](persistent-desktop-installation.md).

## Activate only after a real host is enrolled

1. Install the host-owned desktop stack using [Persistent desktop installation](persistent-desktop-installation.md). Verify all five desktop units are active, noVNC/websockify responds on `127.0.0.1:6080`, and raw RFB/VNC remains authenticated and loopback-only.
2. Deliver the Tunnel credential directly to the enrolled host through the authorized management channel as `/etc/cloudflared/ubuntu-time-desktop/token`. Never send it through Git, Actions, artifacts or chat.
3. Run `scripts/install-cloudflared-connector.sh`. The installer requires the active noVNC origin, installs `cloudflared` from Cloudflare's signed apt repository and enables the host-owned `ubuntu-time-cloudflared.service`.
4. Verify `ubuntu-time-cloudflared.service` is active, the local `127.0.0.1:20241/ready` probe succeeds, and Cloudflare reports a connected Tunnel.
5. Add the proxied CNAME `desktop.symbiotyc.net` → `cd8976fa-3b65-4adc-aafd-19a75adee20a.cfargotunnel.com`.
6. Verify Access login, origin-side JWT validation, HTTPS/WSS upgrade and WebSocket reconnect.
7. Verify that reconnect returns to the same persistent desktop, browser profile and user services.
8. Rotate Runner A → B and confirm there are no host process restarts, dropped integrations or route changes.

Do not create DNS or activate a connector before the real host exists. A record pointing to an inactive Tunnel would publish a non-working endpoint.

## Host and connector resilience

Multiple `cloudflared` connectors may improve network/connector resilience for the same host, but do not provide compute HA. If Ubuntu OS, display or applications fail, a connector cannot create another desktop. That requires application-aware standby/recovery.

Cloudflare Tunnel is outbound initiated. Do not open public inbound SSH/VNC/RFB ports. For SSH, use Access-protected SSH/WARP or a private-network policy.

## Storage and coordination

- Worker Registry D1 remains the authority for worker identity, heartbeat and host-presence lease.
- Do not use Workers KV for lease locks or host ownership.
- Durable Objects are not needed for this first heartbeat path; D1 conditional updates already provide sequence and lease fencing.
- R2 can hold encrypted backups/checkpoints later; it is not a block disk or a RAM/process/socket snapshot.
- Workers Logs/Traces must not record bearer tokens, Tunnel credentials, cookies or VNC passwords.

## Remaining acceptance

- [x] Registry PR merged, D1 migration applied, Worker v13 deployed.
- [x] Registry heartbeat/rotation/fencing E2E passed.
- [x] Dedicated Access app created with owner-only policy.
- [x] Tunnel ingress route configured with origin-side Access JWT validation and 404 fallback.
- [ ] Real persistent Ubuntu host provisioned/enrolled.
- [ ] Host agent and Tunnel connector installed/verified on that host.
- [ ] Desktop DNS record activated.
- [ ] Live noVNC/WebSocket reconnect and user integration continuity passed.
- [ ] Runner A → B → C rotation verified with no user workload interruption.

The disposable Browser Session Broker and Windows CLOUD-PC Gateway remain separate systems.


## Host-side Tunnel connector

The host-owned `ubuntu-time-cloudflared.service` is installed separately by [the connector runbook](cloudflared-connector-installation.md). It:
- requires the noVNC systemd origin and stops with that origin;
- reads the remotely-managed tunnel token through `--token-file` from `/etc/cloudflared/ubuntu-time-desktop/token`;
- runs as `cloudflared`, with token file `root:cloudflared` mode `0640`;
- binds the metrics and readiness server to `127.0.0.1:20241`;
- does not create DNS records or mutate Tunnel ingress.

Install only after secure token delivery to the enrolled host. Keep `desktop.symbiotyc.net` DNS inactive until the connector and origin checks pass.
