# Cloudflare integration

**Status:** Worker Registry control plane is deployed and verified. The dedicated desktop Access app and remote-managed Tunnel are staged. No persistent Ubuntu host or desktop DNS route is active yet.

## Existing control plane

Ubuntu hosts use the existing Cloud-Compute Worker Registry Worker:

https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev

Production deployment:
- [CLOUD-COMPUTE PR #40](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/pull/40) merged as `149c8d5a157eb5587fac1598474584a5ed565700`.
- D1 database `symbiotyc-control-state`, migration `0005_worker_host_heartbeat_lease` applied on January 1, 2027.
- Cloudflare Worker `symbiotyc-cloud-control-plane` version 12 deployed at 100%.
- Existing GitHub OIDC trust bindings and D1 `STATE_DB` binding were preserved.
- [Production E2E #53126100175](https://github.com/SYMBIOTYC/CLOUD-COMPUTE/actions/runs/53126100175) passed worker registration, heartbeat, 120-second host-presence TTL, monotonic sequence fencing, staged key rotation, previous-key revocation and replay rejection. The temporary probe worker and credentials were revoked after the test.

Do not create another Worker/Durable Object lease authority for the same Ubuntu host. Worker Registry owns worker identity and host presence. The host agent is the client. UBUNTU-RUNNER retains a separate GitHub OIDC identity for CI and control-plane administration.

## Data path

1. Host agent sends authenticated HTTPS heartbeats to Worker Registry every 30 seconds.
2. Worker Registry stores boot ID, sequence, agent version, health JSON and host-presence expiry.
3. Host-presence TTL is 120 seconds. Expired hosts become ineligible for new compute leases.
4. Lease expiry never sends a host shutdown or workload-stop command.
5. Credential renewal is initiated by the host using its active Worker credential. A pending replacement is activated only by the next successful heartbeat.

## Dedicated desktop Access application — staged

- Application: `SYMBIOTYC Ubuntu Remote Desktop`
- Application ID: `8246e79f-0b97-455e-8d32-9a806eb171eb`
- Hostname: `desktop.symbiotyc.net`
- Type: `self_hosted`
- Session lifetime: 12 hours
- Binding cookie: enabled
- Policy: explicit allow for the SYMBIOTYC account owner only
- Public/anonymous access: none

The app is created, but no DNS record is present and no application origin is attached. Access protection alone does not create a working desktop.

## Dedicated Cloudflare Tunnel — staged

- Name: `ubuntu-time-desktop`
- Tunnel UUID: `cd8976fa-3b65-4adc-aafd-19a75adee20a`
- Config source: Cloudflare-managed
- State: inactive, zero connectors
- Current ingress: fallback `http_status:404` only
- DNS: no `desktop.symbiotyc.net` record

The tunnel object exists as a protected staging boundary. Its connector credential must be delivered directly to the real Ubuntu host through a secure host-management channel; it must not be copied to GitHub, Actions logs, artifacts or chat.

## Activate only after a real host is enrolled

Once an authorized persistent Ubuntu host is available:

1. Install `cloudflared` as a host-owned systemd service.
2. Deliver the Tunnel credential through the authorized host-management channel and start the connector.
3. Configure the Tunnel route for `desktop.symbiotyc.net` → `http://127.0.0.1:<websockify-port>`.
4. Keep raw RFB/VNC bound to loopback and password protected.
5. Add the proxied CNAME DNS record `desktop.symbiotyc.net` → `<tunnel UUID>.cfargotunnel.com`.
6. Ensure the Tunnel's origin-request Access validation uses the Access app audience and tenant team name.
7. Test browser HTTPS/WSS authentication, WebSocket upgrade, noVNC reconnect and desktop persistence.
8. Rotate UBUNTU-RUNNER A → B while checking host service uptime and open user integrations.

Do not create the DNS record or a noVNC origin route before the real host exists. A hostname pointing at an inactive Tunnel would expose a non-working endpoint and confuse operational status.

## Host and connector resilience

Multiple `cloudflared` connectors may improve network/connector resilience for the same host, but do not provide compute HA. If the Ubuntu OS, display or applications fail, a connector cannot create another desktop. That requires an application-aware standby/recovery process.

Cloudflare Tunnel is outbound initiated. Do not open public inbound SSH/VNC/RFB ports. For SSH, use Access-protected SSH/WARP or a private-network policy.

## Storage and coordination

- Worker Registry D1 remains the authority for worker identity, heartbeat and host-presence lease.
- Do not use Workers KV for lease locking or host ownership.
- Durable Objects are not needed for this heartbeat path; D1 conditional updates already provide the required row-level lease and sequence fencing.
- R2 can hold encrypted backups/checkpoints later; it is not a block disk or a RAM/process/socket snapshot.
- Workers Logs/Traces must not record bearer tokens, Tunnel credentials, cookies or VNC passwords.

## Remaining production acceptance

- [x] Registry PR merged, D1 migration applied, Worker v12 deployed.
- [x] Registry heartbeat/rotation/fencing E2E passed.
- [x] Access app created with owner-only policy.
- [x] Tunnel object created with 404-only ingress and no connector.
- [ ] Real persistent Ubuntu host provisioned and enrolled.
- [ ] Host agent installed and verified through two or more heartbeats.
- [ ] Tunnel connector active on the real host.
- [ ] DNS and authenticated noVNC origin route configured.
- [ ] Live desktop reconnect and Runner A → B → C continuity E2E passed.

The disposable Browser Session Broker and Windows CLOUD-PC Gateway remain separate systems.
