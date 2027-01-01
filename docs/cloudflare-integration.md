# Cloudflare integration

**Status:** design and component mapping recorded. No Ubuntu-specific Tunnel, DNS hostname or Access application has been provisioned for a real host.

## Existing control plane

The Ubuntu host uses the existing Cloud-Compute Worker Registry Worker:

https://symbiotyc-cloud-control-plane.vladyslavchaplygin.workers.dev

The Registry already issues per-worker swk_ credentials, validates them for POST /v1/registry/heartbeat, and records worker identity. The proposed PR in SYMBIOTYC/CLOUD-COMPUTE#40 adds bounded host metadata, a 120-second host-presence lease, fencing by monotonic sequence and host credential rotation. It is not merged or deployed yet.

Do not create another Worker/Durable Object lease authority for the same host. Worker Registry owns worker identity and host presence. The host agent is the client. UBUNTU-RUNNER retains its own GitHub OIDC trust for CI and control-plane administration.

## Data path

1. Host agent sends authenticated HTTPS heartbeats directly to Worker Registry every 30 seconds.
2. Worker Registry stores boot ID, sequence, agent version, health JSON and host presence expiry.
3. Expired host presence makes the host ineligible for new compute tasks. It does not send host shutdown or workload stop commands.
4. Credential renewal is initiated by the host using its active Worker credential and activated by the next successful heartbeat with the pending credential.

The control-plane Access application already protects the Worker Registry hostname according to its current policy. Registry routes that are exempted from browser Access redirects still require a valid swk_ credential. Do not broaden the current Access policy to expose a desktop route.

## Stable desktop ingress

When a real persistent host is available:

- install cloudflared as a host-owned systemd service;
- create a named Tunnel and an authenticated service connector on that host;
- route a dedicated hostname (for example, desktop.<verified-company-domain>) to the host's loopback noVNC/websockify listener;
- create a dedicated Cloudflare Access self-hosted application for that exact hostname;
- allow only the intended operator identity/group and service access policy;
- require HTTPS/WSS and validate the authenticated browser session at the edge;
- keep raw RFB/VNC bound to loopback and password protected;
- never publish the Tunnel token or VNC password to Runner logs/artifacts.

The actual hostname must use a DNS zone owned in this Cloudflare account; the example is not a created record.

## Host and connector resilience

Multiple cloudflared connectors may improve connector/network resilience for the same persistent host. They do not provide compute HA: if the host OS, display or application process is lost, the connector cannot manufacture another desktop. That requires an application-aware standby/restore procedure.

Cloudflare Tunnel is outbound initiated; do not open public inbound SSH/VNC/RFB ports on the Ubuntu host. For SSH, use Access-protected SSH/WARP or a private-network policy.

## Storage and coordination

- Worker Registry's existing D1 is authoritative for worker identity/presence when PR #40 is merged and its migration is deployed.
- Do not use Workers KV for a lease lock or host ownership.
- Durable Objects are not needed for this first heartbeat/lease path because the current D1 Registry already owns the authoritative worker row and atomic conditional updates.
- R2 may be used later for encrypted backups or application-specific checkpoints; it is not a mounted block disk or a RAM/process snapshot.
- Workers Logs/Traces should redact query strings and never record bearer tokens, browser cookies or VNC credentials.

## Deployment gates

Do not provision a desktop Tunnel before there is an actual host, hostname/domain and a protected noVNC endpoint. Before production:
- merge and review the Worker Registry heartbeat/credential-rotation PR;
- back up the Worker Registry D1 database;
- apply its additive migration and deploy the matching Worker;
- verify registration, heartbeat TTL, stale-sequence rejection and credential rotation;
- enroll the persistent Ubuntu host with a secure one-time credential handoff;
- create dedicated Tunnel + DNS + Access app/policy;
- test WSS/noVNC and a real Runner A → B → C rotation against live user services.

The disposable browser-session Broker and Windows CLOUD-PC Gateway remain separate systems.
