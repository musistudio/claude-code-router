---
title: Docker deployment
pageTitle: Docker deployment
eyebrow: Quick start
lead: "For persistent server deployments: run miwu Core and the browser management UI in Docker behind a single Nginx entrypoint, and configure ports, authentication, persistence, remote access, backup, and upgrades."
---

## Scope and limitations

The Docker image is intended for a persistent model gateway and browser administration. It contains miwu Core, the built management UI, PM2, and Nginx. It does not include:

- The Electron desktop app, system tray, or desktop notifications;
- The `miwu` command from the npm distribution;
- Launching host-side desktop apps such as Claude App, ChatGPT, or ZCode from inside the container;
- Desktop automatic updates and desktop-only built-in browser integrations.

If the main need is local Agent multi-instance, tray, or desktop app launching, use the desktop distribution; if you need terminal commands without containers, use the [CLI](../cli/).

## Process and port topology

```text
host 3458 -> container Nginx 8080
                         |-> static management UI
                         |-> management RPC: 127.0.0.1:3459
                         `-> model gateway:  127.0.0.1:3456
```

Only the Nginx container port `8080` should be published. `3459` and `3456` are container-internal implementation ports; do not map them to the host individually.

Nginx exposes:

| Path | Purpose |
| --- | --- |
| `/`, `/pages/home/index.html` | Management UI. The root path redirects to the page and keeps a `miwu_web_token` query parameter if the request has one. Nginx never adds the token. |
| `/api/miwu/rpc` | Management RPC, protected by the management token. |
| `/health` | Model gateway health; container or UI status is not reflected here. |
| `/v1/*`, `/v1beta/*`, `/messages`, `/chat/completions`, `/responses`, `/interactions`, `/mcp/*` | Model and MCP gateway endpoints. |

## Quick start with Compose

From the repository root:

```sh
npm run docker:compose:up
docker compose logs -f miwu
```

Open the management URL that the entrypoint prints in the container log, `http://127.0.0.1:3458/?miwu_web_token=<token>`. It is only printed when the token was generated; if you set `MIWU_WEB_AUTH_TOKEN` yourself, add it to the URL. On a fresh volume the management UI is available immediately; the model gateway only starts working after a provider and a model have been added.

The npm Compose script and `npm run docker:build` export the Git tag specified in `native/RESTAI_VERSION` from `../../restai`, the local version cache or GitHub. `MIWU_RESTAI_DIR` selects a Git repository containing that tag. Docker ignores working tree changes and compiles the gateway for the target platform. For direct Compose builds, run `npm run docker:prepare-gateway` to create or refresh the archive. Docker rejects archives with a different version and fetches the pinned tag from GitHub if no archive exists.

Complete the first-time configuration in this order:

1. Add a provider and at least one model under **Workspace → Configuration**.
2. Create a miwu client key under **Advanced → API KEY**.
3. Click **Start service** in the top title bar to start the gateway.
4. Request `/health` and confirm it returns `200` with running status.
5. Point the client Base URL at `http://127.0.0.1:3458` and use the miwu client key you just created.

Stopping or removing the container does not delete the named volume:

```sh
docker compose stop
docker compose down
```

Do not add `--volumes` to `docker compose down` unless you explicitly want to delete all miwu data.

## Local-only access

The repository default mapping `127.0.0.1:3458:8080` permits access from the current machine only:

```yaml
services:
  miwu:
    ports:
      - "127.0.0.1:3458:8080"
```

The left side of the port mapping is the host address and port; the right side is the Nginx container port. Do not change the right side to the internal gateway's `3456`.

## Using `docker run`

Without Compose:

```sh
npm run docker:build
docker run -d \
  --name miwu \
  --restart unless-stopped \
  -p 127.0.0.1:3458:8080 \
  -e MIWU_PUBLIC_BASE_URL=http://127.0.0.1:3458 \
  -v miwu-data:/data \
  miwu:local
```

The repository also provides `npm run docker:run`. It uses `3458` and `miwu-data`, but the container runs with `--rm` and has no fixed name or restart policy, so it is better suited to temporary verification.

## Do not mix up the three credentials

| Credential | Purpose | Where configured |
| --- | --- | --- |
| `MIWU_WEB_AUTH_TOKEN` | Management UI / RPC authentication | Container environment variable |
| miwu client API key | Model gateway request authentication | **Advanced → API KEY** in the UI |
| Upstream provider credential | miwu calling model providers | **Workspace → Configuration** in the UI |

Without `MIWU_WEB_AUTH_TOKEN`, the entrypoint generates a new random token on every container start and prints the management URL once to the container log. Nginx never sends the token to a client: opening the root address without a token loads the page, but every management call fails with `401` until the token is supplied in the URL. The page keeps it for the browser tab session. Persistent and remote deployments should pin a sufficiently long, strong token.

Do not write the token directly into shell history. Create an environment file that stays out of version control:

```dotenv
MIWU_WEB_AUTH_TOKEN=replace-with-a-long-random-value
MIWU_PUBLIC_BASE_URL=http://127.0.0.1:3458
```

Use it via `docker run --env-file`, or map the same variables into the Compose service `environment`. The complete management URL containing `miwu_web_token` should also be protected like a password, because it can appear in browser history, reverse proxy logs, screenshots, and tickets.

## Change the external port or address

The host-facing address and the container-internal port are two layers of configuration. When changing the host port, also set `MIWU_PUBLIC_BASE_URL` to the full address clients actually use:

```yaml
services:
  miwu:
    ports:
      - "127.0.0.1:8088:8080"
    environment:
      MIWU_PUBLIC_BASE_URL: http://127.0.0.1:8088
      MIWU_WEB_AUTH_TOKEN: ${MIWU_WEB_AUTH_TOKEN:?set MIWU_WEB_AUTH_TOKEN}
```

`MIWU_PUBLIC_BASE_URL` is synchronized into miwu's public router endpoint. It does not publish a Docker port by itself, nor does it change the Nginx listen address.

## Domain, HTTPS, and reverse proxy

When a reverse proxy or ingress terminates TLS:

```yaml
services:
  miwu:
    ports:
      - "127.0.0.1:3458:8080"
    environment:
      MIWU_PUBLIC_BASE_URL: https://miwu.example.com
      MIWU_WEB_AUTH_TOKEN: ${MIWU_WEB_AUTH_TOKEN:?set MIWU_WEB_AUTH_TOKEN}
```

The reverse proxy should forward all paths to the miwu Nginx and must:

- Support long-running model requests;
- Not buffer SSE and streaming model responses;
- Allow an adequate request body size;
- Expose only the reverse proxy entrypoint publicly, while host port `3458` stays bound to localhost;
- Be combined with a firewall, VPN / private network, or additional access control so the management UI is not directly exposed to untrusted networks.

## Persistent data directory

The entrypoint sets `HOME=/data`; the actual data lives at:

```text
/data/.miwu/
├── config.sqlite
├── app-data/
│   ├── request-logs.sqlite
│   ├── usage.sqlite
│   ├── context-archive.sqlite
│   └── certs/
├── profiles/
└── bin/
```

Prefer a named volume. A bind-mount directory must be writable by the container, and two running miwu containers must not share the same data.

On a brand-new data directory with neither `config.json` nor `config.sqlite`, the entrypoint writes a minimal legacy-format `config.json` as the first boot. Once the UI saves configuration, SQLite becomes authoritative. On every start, the gateway listener fields and `routerEndpoint` in the JSON / SQLite are also synchronized to the current Docker public address by default.

## Backup and restore

For Docker deployments, back up the `/data` directory directly (JSON export under **Settings → General → Export data** is available in the Electron desktop app only). Stop writes before copying files:

```sh
docker compose stop miwu
docker compose cp miwu:/data/. ./miwu-data-backup/
docker compose start miwu
```

The backup contains provider credentials and miwu client keys, and may contain request / response data; store it as sensitive data.

For a full restore, copy the backup into a new empty volume or an empty `/data` directory with the container stopped. Do not overlay an old backup onto an active directory that still has newer data, otherwise old SQLite WAL / SHM files may mix with new runtime files. Take another backup before replacing existing data.

## Upgrade and rollback

Back up `/data` first, then update the source, refresh the base images, and rebuild:

```sh
git pull
docker compose build --pull
docker compose up -d
docker compose ps
docker compose logs --tail=200 miwu
```

Upgrades run the migrations the current version needs against the persisted data. When rolling back, use both the old image / old source and the pre-upgrade backup together; do not assume an older version can always read a newer database.

## Environment variable reference

A typical deployment only needs `MIWU_WEB_AUTH_TOKEN`, `MIWU_PUBLIC_BASE_URL`, and the Docker port mapping. The internal listener variables normally do not need changing.

| Variable | Default | Description |
| --- | --- | --- |
| `MIWU_WEB_AUTH_TOKEN` | Randomly generated per start | Management UI / RPC token. Persistent or remote deployments should set a fixed strong value. |
| `MIWU_PUBLIC_BASE_URL` | `http://127.0.0.1:3458` | Full public address written into miwu configuration; takes precedence over Public Host / Port once set. |
| `MIWU_PUBLIC_HOST` | `127.0.0.1` | Only used to compose the public address when no full public URL is set; does not change the Docker port binding. |
| `MIWU_PUBLIC_PORT` | `3458` | Only used to compose the public address when no full public URL is set. |
| `MIWU_DATA_DIR` | `/data` | Data root, also used as the process `HOME`. |
| `MIWU_NGINX_PORT` | `8080` | Nginx listen port inside the container; should match the right side of the port mapping. |
| `MIWU_WEB_HOST` | `127.0.0.1` | Management service listen address inside the container. |
| `MIWU_WEB_PORT` | `3459` | Management service port inside the container. |
| `MIWU_GATEWAY_HOST` | `127.0.0.1` | Model gateway listen address inside the container. |
| `MIWU_GATEWAY_PORT` | `3456` | Model gateway port inside the container that Nginx proxies to. |
| `MIWU_NO_GATEWAY` | `0` | When set to `1`, `true`, or `yes`, only the management UI runs during startup. |
| `MIWU_DOCKER_INIT_CONFIG` | `1` | Set to `0` to disable the first-boot minimal `config.json` bootstrap. |
| `MIWU_DOCKER_SYNC_PUBLIC_ENDPOINT` | `1` | Set to `0` to stop synchronizing existing JSON / SQLite listener and public address fields at startup. |

Changing internal ports requires keeping the PM2 and Nginx variables consistent, with no benefit for normal deployments. Only `MIWU_NGINX_PORT` should ever be published externally.

## Build and smoke test

By default, native dependencies are built on `node:22-bookworm`, then production dependencies and build output are copied into `node:22-bookworm-slim`. To swap the base images:

```sh
docker build \
  --build-arg NODE_IMAGE=node:22-bookworm \
  --build-arg RUNTIME_NODE_IMAGE=node:22-bookworm-slim \
  -t miwu:local .
```

Run the Docker smoke test:

```sh
npm run test:docker
```

The test creates a temporary container and volume, verifies the single Nginx port, UI / RPC authentication, public address migration, gateway startup, and `/health`, then cleans up automatically. Use `MIWU_DOCKER_TEST_SKIP_BUILD=1` to reuse an existing image, or `MIWU_DOCKER_TEST_IMAGE` to select a local tag.

## Daily operations commands

```sh
docker compose ps
docker compose logs -f miwu
docker compose restart miwu
docker compose config
```

`docker compose ps` shows container health; `/health` shows model gateway health. The two are not interchangeable.

## Troubleshooting

### The root address returns `302`

This is expected behavior. Nginx redirects the root address to the management page and keeps the query string, so a `miwu_web_token` you supply survives. It does not add a token.

### `/health` returns `502`

It checks the model gateway, not Nginx or the UI. A fresh volume without a configured provider / model returns `502`. Open the UI, finish the configuration, and start the gateway first.

### The UI returns `401` after a token change

Reopen `/?miwu_web_token=<token>` with the current token (for a generated token, read it from `docker compose logs miwu`); close tabs and bookmarks that still use the old `miwu_web_token`.

### Clients still use the old port or domain

Update `MIWU_PUBLIC_BASE_URL` and recreate the container. Keep `MIWU_DOCKER_SYNC_PUBLIC_ENDPOINT=1` so existing SQLite configuration is synchronized at startup.

### Configuration disappears after a rebuild

Confirm that `/data` is still mounted to the same named volume or bind mount. `docker compose down` keeps volumes; `docker compose down --volumes` deletes them.

### Bind mount permission errors

Confirm the host directory exists, is writable by the container, and is not mounted read-only. Named volumes usually avoid host UID, ownership, and security label issues.

### The container is healthy, but model requests fail

Container health only means Nginx / UI are reachable. Continue checking the service control in the top title bar, provider connectivity, the miwu client key, routing, and **Diagnostics → Requests**, and inspect:

```sh
docker compose logs --tail=200 miwu
```

## Related pages

- [Install and start miwu](../install/)
- [CLI installation and command reference](../cli/)
- [Server](../../configuration/server/)
- [API Keys](../../configuration/api-keys/)

Management RPC validates browser Origin / Referer, and Nginx forwards the original source headers. For remote access, explicitly change the port binding and set `MIWU_PUBLIC_BASE_URL` to the browser-facing URL. Additional trusted origins use `MIWU_WEB_ALLOWED_ORIGINS` (comma-separated). CLI calls without source headers still require the management token.

The web config API masks provider keys and sensitive authentication headers with references beginning `[MIWU REDACTED]`. Keep the full reference to preserve a saved secret, enter a new value to replace it, or clear the field to remove it. Client gateway keys remain available through their dedicated API Keys page.
