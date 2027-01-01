# UBUNTU-RUNNER contract

## Scope

SYMBIOTYC/UBUNTU-RUNNER is a disposable automation executor. Its GitHub-hosted Ubuntu 24.04 desktop workflow is a smoke-test template and evidence generator. It is not the user's persistent Ubuntu Remote Desktop host.

## Required behavior

- Each Runner/job has a disposable ID and short-lived GitHub OIDC identity.
- The Runner identity is separate from the Ubuntu host's Worker Registry credential.
- Runner cancellation, timeout, retry, replacement and normal completion are control-plane events only.
- A Runner may run CI, tests, static diagnostics and explicitly bounded deployment operations.
- Runner lifecycle does not change the persistent host ID/generation, boot ID, systemd services, browser profile, persistent disks, Docker volumes, Tunnel or public hostname.
- Runner output/artifacts never contain host credentials, browser cookies, VNC passwords or user data.

## Forbidden behavior

- Treating a GitHub-hosted runner VM as a persistent Ubuntu server.
- Starting user Xfce, Chromium, websockify, application processes or databases inside a Runner job and claiming continuity after the job ends.
- Rebooting/stopping/reimaging the user's host during Runner cleanup.
- Broad process kills, systemd restarts, docker compose down, volume deletion or Tunnel teardown against user workloads.
- Rotating the host because a Runner reached its timeout.
- Promoting a second writable host because a Runner lease expired.

## Allowed operations

- Build/test/lint/deploy in the Runner's own disposable workspace.
- Read-only health/metadata checks against authorized control-plane endpoints.
- Request an explicitly defined future host-side task through a narrow authenticated task API, once that API and its policy gates have been implemented. No arbitrary shell API is currently provided by the host agent.
- Update the UBUNTU-TIME repository/host-agent package through a tested staged release.

## Acceptance: A → B → C Runner rotation

On an enrolled persistent host, the test must start:
- a user HTTP service;
- an existing WebSocket connection;
- a Chromium/browser profile and desktop display;
- an integration worker reading/writing a persistent state volume;
- Cloudflare Tunnel/noVNC connection.

Then rotate Runner A → B → C, force-cancel one Runner and start another. Verify:
- host ID and boot ID unchanged;
- user process and systemd service uptimes unchanged;
- no database/container/volume restart;
- existing HTTP and WebSocket sessions remain established;
- noVNC returns to the same display after client reconnect;
- app credentials and integrations do not require reauthentication;
- Runner workspace and artifacts can be destroyed without deleting host state.

Expected impact on the Ubuntu host: **none**.
