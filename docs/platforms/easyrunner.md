---
summary: "Run the Aurotrone Gateway on EasyRunner with Podman and Caddy"
read_when:
  - Deploying Aurotrone on EasyRunner
  - Running the Gateway behind EasyRunner's Caddy proxy
  - Choosing persistent volumes and auth for a hosted Gateway
title: "EasyRunner"
---

EasyRunner hosts the Aurotrone Gateway as a small containerized app behind its
Caddy proxy. This guide assumes an EasyRunner host that runs Podman-compatible
Compose apps and terminates HTTPS through Caddy.

## Before you begin

- An EasyRunner server with a domain routed to it.
- The official Aurotrone image (`ghcr.io/aurotrone/aurotrone`) or your own build.
- A persistent config volume for `/home/node/.aurotrone`.
- A persistent workspace volume for `/home/node/.aurotrone/workspace`.
- A strong Gateway token or password.

Keep device auth enabled when possible. If your reverse proxy cannot carry
device identity correctly, fix trusted-proxy settings first (see
[Trusted proxy auth](/gateway/trusted-proxy-auth)); use dangerous auth
bypasses only on a fully private, operator-controlled network.

## Compose app

Create an EasyRunner app with a Compose file shaped like this:

```yaml
services:
  aurotrone:
    image: ghcr.io/aurotrone/aurotrone:latest
    restart: unless-stopped
    environment:
      AUROTRONE_GATEWAY_TOKEN: ${AUROTRONE_GATEWAY_TOKEN}
      AUROTRONE_HOME: /home/node
      AUROTRONE_STATE_DIR: /home/node/.aurotrone
      AUROTRONE_CONFIG_PATH: /home/node/.aurotrone/aurotrone.json
      AUROTRONE_WORKSPACE_DIR: /home/node/.aurotrone/workspace
    volumes:
      - aurotrone-config:/home/node/.aurotrone
      - aurotrone-workspace:/home/node/.aurotrone/workspace
    labels:
      caddy: aurotrone.example.com
      caddy.reverse_proxy: "{{upstreams 1455}}"
    command: ["node", "aurotrone.mjs", "gateway", "--bind", "lan", "--port", "1455"]

volumes:
  aurotrone-config:
  aurotrone-workspace:
```

Replace `aurotrone.example.com` with your Gateway hostname. Store
`AUROTRONE_GATEWAY_TOKEN` in EasyRunner's secret/environment manager instead of
committing it to the app definition. With Tailscale off, the image's
detected-container default is `auto`, which resolves to `0.0.0.0`; the explicit
`--bind lan --port 1455` pins the listener that Caddy expects instead of
depending on container detection.

## Configure Aurotrone

Inside the persistent config volume, declare the external proxy origin and
require auth:

```json5
{
  gateway: {
    bind: "lan",
    port: 1455,
    publicOrigin: "https://aurotrone.example.com",
    auth: {
      token: "${AUROTRONE_GATEWAY_TOKEN}",
    },
  },
}
```

Use the same exact hostname in `publicOrigin` and the Caddy label. This supplies
the browser-origin allowlist when `gateway.controlUi.allowedOrigins` is omitted.

If Caddy terminates TLS for the Gateway, configure trusted-proxy settings for
the exact proxy path rather than disabling auth checks globally. See
[Trusted proxy auth](/gateway/trusted-proxy-auth).

## Verify

From your workstation:

```bash
aurotrone gateway probe --url https://aurotrone.example.com --token <token>
aurotrone gateway status --url https://aurotrone.example.com --token <token>
```

From the EasyRunner host, `GET /healthz` (liveness) and `GET /readyz`
(readiness) need no auth and back the image's built-in container health
check. Also check the app logs for a listening Gateway and no startup
SecretRef, plugin, or channel auth failures.

## Updates and backups

- Pull or build the new Aurotrone image, then redeploy the EasyRunner app.
- Back up the `aurotrone-config` volume before updates. It holds
  `aurotrone.json`, shared auth in `state/aurotrone.sqlite`, agent-local profiles
  in `agents/<agentId>/agent/aurotrone-agent.sqlite`, and installed plugin package state.
- Back up `aurotrone-workspace` if agents write durable project data there.
- Run `aurotrone doctor` after major updates to catch config migrations and
  service warnings.

## Troubleshooting

- `gateway probe` cannot connect: confirm the Caddy hostname points at the app
  and that the container listens on `0.0.0.0:1455`.
- Auth fails: rotate the token in EasyRunner secrets and the local client
  command together.
- Files are root-owned after restore: the image runs as `node` (uid 1000);
  repair the mounted volumes so that user can write
  `/home/node/.aurotrone` and `/home/node/.aurotrone/workspace`.
- Browser or channel plugins fail: check whether the required external
  binaries, network egress, and mounted credentials are available inside the
  container.

## Related

- [Platforms](/platforms) — the VPS and hosting index this page sits under
- [Docker](/install/docker) — the container image and environment variables this Compose file uses
- [Trusted proxy auth](/gateway/trusted-proxy-auth) — the auth mode used behind Caddy
- [Gateway runbook](/gateway) — operating the Gateway once it is up
