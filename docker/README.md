# Docker Deployment

[中文说明](#中文说明) · [Project documentation](https://miwudesk.top/en/) · [GitHub](https://github.com/musistudio/miwu)

The Docker image runs the miwu core server under PM2 and serves the built management UI through Nginx. Nginx is the only public container entrypoint: the browser UI, management RPC, gateway API, and health route all share one published port.

The image is intended for a persistent gateway and browser-based administration. It does not include Electron, the npm `miwu` command, system tray features, desktop Agent/App launching, automatic desktop updates, or desktop-only browser integrations.

## Run a published image

Once the version is available on Docker Hub, run these commands from the repository root.

```sh
docker compose -f docker-compose.release.yml up -d
docker compose -f docker-compose.release.yml logs -f miwu
```

The release file pulls a pinned image and stores data in the named volume `miwu-data`.
Set `MIWU_VERSION` to select another published version. Use the same `-f` option
for later Compose commands. The default Compose file builds from source.

## Architecture And Ports

```text
host:3458 -> container Nginx:8080
                         |-> static management UI
                         |-> management RPC: 127.0.0.1:3459
                         `-> gateway:       127.0.0.1:3456
```

Only Nginx port `8080` should be published. The internal management and gateway ports are container implementation details and should not be exposed individually.

Nginx routes:

| Public route | Purpose |
| --- | --- |
| `/` and `/pages/home/index.html` | Browser management UI. `/` redirects to the page and keeps a `miwu_web_token` query parameter if the request has one. The token is never added by Nginx. |
| `/api/miwu/rpc` | Authenticated management RPC. |
| `/ready` | Gateway readiness. Returns 200 when the runtime and its required plugins are ready. |
| `/health` | Gateway health, not container/UI health. It can return `502` until a provider and model are configured and the gateway starts. |
| `/v1/*`, `/v1beta/*`, `/messages`, `/chat/completions`, `/responses`, `/interactions`, `/mcp/*` | Supported model and MCP gateway requests. |

## Quick Start With Compose

From the repository root:

```sh
npm run docker:compose:up
docker compose logs -f miwu
```

Open the management URL that the entrypoint prints in the container log, `http://127.0.0.1:3458/?miwu_web_token=<token>`. It is only printed when the token was generated; if you set `MIWU_WEB_AUTH_TOKEN` yourself, add it to the URL. On a new volume, the management UI is immediately available. Add a provider and model, create a miwu client key under **API Keys**, and start the gateway from **Server**.

The npm Compose script and `npm run docker:build` export the Git tag specified in `native/RESTAI_VERSION` from `../../restai`, the local version cache or GitHub. `MIWU_RESTAI_DIR` selects a Git repository containing that tag. Docker ignores working tree changes and compiles the gateway for the target platform. For direct Compose builds, run `npm run docker:prepare-gateway` to create or refresh the archive. Docker rejects archives with a different version and fetches the pinned tag from GitHub if no archive exists.

The repository Compose file publishes `127.0.0.1:3458:8080`, stores data in the `miwu-data` named volume, and restarts the service unless explicitly stopped. Only local clients can access this default mapping:

```yaml
ports:
  - "127.0.0.1:3458:8080"
```

Stop or remove the container without deleting its named volume:

```sh
docker compose stop
docker compose down
```

Do not add `--volumes` to `docker compose down` unless you intentionally want to delete all persisted miwu data.

## `docker run`

Build and run without Compose:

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

The temporary run script is also available:

```sh
npm run docker:run
```

`npm run docker:run` uses port `3458` and the `miwu-data` volume, but runs an ephemeral container without a fixed name or restart policy.

## miwu Cloud sign-in

Run `docker compose exec --user miwu miwu miwu-cloud login --device` and get a one-time code from `https://usemiwu.dev/console`. This leaves the management UI token unchanged. Set `MIWU_CLOUD_URL` in the container environment for a private deployment.

## Authentication And Network Security

There are two independent authentication layers:

1. `MIWU_WEB_AUTH_TOKEN` protects management RPC. You open the management page with it in the URL (`/?miwu_web_token=<token>`), and the browser sends it to RPC as `x-miwu-web-auth`. Nginx never sends it to a client.
2. miwu client API keys created in the **API Keys** page protect model gateway requests. These are separate from upstream provider credentials.

If `MIWU_WEB_AUTH_TOKEN` is unset, the entrypoint generates a new random token on each container start and prints the management URL once to the container log. Opening `/` without a token loads the page, but every management call fails with `401` until the token is supplied. The page keeps the token for the browser tab session. A stable token is recommended for persistent or remote deployments.

Avoid putting the token directly in shell history. Create a protected environment file instead:

```dotenv
MIWU_WEB_AUTH_TOKEN=replace-with-a-long-random-value
MIWU_PUBLIC_BASE_URL=http://127.0.0.1:3458
```

Then use it with `docker run --env-file` or map the same variables under the Compose service's `environment` section. Keep this file out of version control.

Security guidance:

- Bind the published port to `127.0.0.1` unless LAN or remote access is intentional.
- Never expose the management UI over untrusted networks without TLS, a firewall/private network, and a fixed strong management token.
- Treat tokenized management URLs as secrets; URLs may be recorded in browser history, proxy logs, screenshots, and support tickets.
- Create scoped miwu client API keys before exposing gateway routes. Do not reuse upstream provider credentials as client keys.
- Protect `/data` and its backups because they contain configuration, provider credentials, miwu client keys, request data, and generated certificates.

## Changing The Public Address

The host-facing URL is separate from the container's internal ports. Whenever the host port, hostname, or scheme changes, set `MIWU_PUBLIC_BASE_URL` to the exact URL clients should use:

```yaml
services:
  miwu:
    ports:
      - "127.0.0.1:8088:8080"
    environment:
      MIWU_PUBLIC_BASE_URL: http://127.0.0.1:8088
      MIWU_WEB_AUTH_TOKEN: ${MIWU_WEB_AUTH_TOKEN:?set MIWU_WEB_AUTH_TOKEN}
```

`MIWU_PUBLIC_BASE_URL` is written to miwu's public router endpoint. It does not publish a Docker port by itself.

For a reverse proxy or ingress that terminates HTTPS:

```yaml
services:
  miwu:
    ports:
      - "127.0.0.1:3458:8080"
    environment:
      MIWU_PUBLIC_BASE_URL: https://miwu.example.com
      MIWU_WEB_AUTH_TOKEN: ${MIWU_WEB_AUTH_TOKEN:?set MIWU_WEB_AUTH_TOKEN}
```

Proxy all paths to Nginx and preserve streaming. The external proxy should allow long-lived responses and should not buffer SSE/model streams. Keep the host port private when the reverse proxy is the public entrypoint.

## Persistent Data

The entrypoint sets `HOME=/data`, so miwu stores files under:

```text
/data/.miwu/
├── config.sqlite
├── gateway.config.json
├── app-data/
│   ├── api-keys.sqlite
│   ├── request-logs.sqlite
│   ├── usage.sqlite
│   └── certs/
├── profiles/
└── bin/
```

Use a named volume unless a bind mount is operationally required. Bind mounts must be writable by the container and should not be shared by two running miwu containers.

The first-run bootstrap writes a minimal legacy `config.json` only when neither `config.json` nor `config.sqlite` exists. When the UI saves current settings, SQLite becomes authoritative. By default, every container start also synchronizes the stored gateway listener and `routerEndpoint` to the Docker public endpoint.

## Backup And Restore

The safest application-level backup is **Settings → Export data**. For a full volume backup, stop writes before copying the data directory:

```sh
docker compose stop miwu
docker compose cp miwu:/data/. ./miwu-data-backup/
docker compose start miwu
```

Keep the backup private. It contains secrets and may include request/response data.

For a full restore, use a new empty volume or empty `/data` directory, copy the backup contents into it while the miwu container is stopped, then start the container. Do not overlay an old backup onto a populated live volume: stale SQLite WAL/SHM files and newer runtime files can produce an inconsistent result. Make a second backup before replacing existing data.

## Upgrade And Rollback

Back up `/data`, update the source revision, rebuild with fresh base layers, and recreate the service:

```sh
git pull
docker compose build --pull
docker compose up -d
docker compose ps
docker compose logs --tail=200 miwu
```

Configuration migrations run against the persistent data. To roll back, use the previous image/source revision together with a backup created before the upgrade; do not assume a newer database can always be read by an older build.

## Environment Variables

Most deployments should set only `MIWU_WEB_AUTH_TOKEN`, `MIWU_PUBLIC_BASE_URL`, and the Docker port mapping. Internal listener values normally should remain unchanged.

| Variable | Default | Description |
| --- | --- | --- |
| `MIWU_WEB_AUTH_TOKEN` | Random per container start | Management UI/RPC token. Set a stable strong value for persistent or remote use. |
| `MIWU_PUBLIC_BASE_URL` | `http://127.0.0.1:3458` | Exact public gateway/UI base URL written into miwu configuration. Overrides `MIWU_PUBLIC_HOST` and `MIWU_PUBLIC_PORT`. |
| `MIWU_PUBLIC_HOST` | `127.0.0.1` | Used only to derive `MIWU_PUBLIC_BASE_URL` when the full URL is unset; it does not change Docker port publishing. |
| `MIWU_PUBLIC_PORT` | `3458` | Used only to derive `MIWU_PUBLIC_BASE_URL` when the full URL is unset. |
| `MIWU_DATA_DIR` | `/data` | Container data root and process `HOME`. Mount persistent storage here. |
| `MIWU_NGINX_PORT` | `8080` | Container-private Nginx listen port. Match the container side of the published mapping if changed. |
| `MIWU_WEB_HOST` | `127.0.0.1` | Container-private management server host. |
| `MIWU_WEB_PORT` | `3459` | Container-private management server port. |
| `MIWU_GATEWAY_HOST` | `127.0.0.1` | Container-private gateway listener host. |
| `MIWU_GATEWAY_PORT` | `3456` | Container-private gateway listener port used by Nginx. |
| `MIWU_NO_GATEWAY` | `0` | Set to `1`, `true`, or `yes` to run the management UI without starting the gateway at boot. |
| `MIWU_DOCKER_INIT_CONFIG` | `1` | Set to `0` to disable minimal first-run `config.json` bootstrap. |
| `MIWU_DOCKER_SYNC_PUBLIC_ENDPOINT` | `1` | Set to `0` to stop startup from syncing existing JSON/SQLite listener and public endpoint fields to Docker values. |

Changing internal ports requires corresponding Nginx/PM2 variables and offers no benefit in normal deployments. Publish only `MIWU_NGINX_PORT`.

## Build Options And Smoke Test

The Dockerfile builds native dependencies with `node:22-bookworm`, then copies production dependencies and built assets into `node:22-bookworm-slim`. Override the base images when required:

```sh
docker build \
  --build-arg NODE_IMAGE=node:22-bookworm \
  --build-arg RUNTIME_NODE_IMAGE=node:22-bookworm-slim \
  -t miwu:local .
```

Run the isolated Docker smoke test:

```sh
npm run test:docker
```

The test builds the image, starts a temporary container and volume, verifies that only Nginx is published, checks UI/RPC authentication, tests public-endpoint migration, starts a configured gateway, checks `/health`, and removes its resources. Set `MIWU_DOCKER_TEST_SKIP_BUILD=1` to reuse an existing image or `MIWU_DOCKER_TEST_IMAGE` to test a different local tag.

## Operations And Troubleshooting

Useful commands:

```sh
docker compose ps
docker compose logs -f miwu
docker compose restart miwu
docker compose config
```

### `/` returns `302`

This is expected. Nginx redirects the root URL to the management page and keeps the query string, so a `miwu_web_token` you supply survives. It does not add a token.

### `/health` returns `502`

`/health` checks the model gateway. On a fresh volume it returns `502` until you configure a provider and model and start the gateway. Once RestAI is ready, it returns `200` with `status=ok` and `engine=restai`. Use `docker compose ps` to check container health.

### The UI returns `401` after a token change

Open `/?miwu_web_token=<token>` again with the current token (for a generated token, read it from `docker compose logs miwu`). Close stale tabs and avoid bookmarks that contain an old `miwu_web_token`.

### Clients still use the old port or hostname

Update `MIWU_PUBLIC_BASE_URL` and recreate the container. Leave `MIWU_DOCKER_SYNC_PUBLIC_ENDPOINT=1` so existing SQLite configuration is synchronized at startup.

### Configuration disappears after recreation

Confirm that `/data` is mounted and that the same named volume or bind-mount path is being reused. `docker compose down` keeps named volumes; `docker compose down --volumes` deletes them.

### A bind mount fails with permission errors

Verify that the host directory exists, is writable by the container, and is not mounted read-only. Named volumes avoid most host ownership and labeling issues.

### The container is healthy but model requests fail

Container health only verifies Nginx/UI reachability. Check **Server** status, provider connectivity, miwu client-key authentication, routing, and request logs. Then inspect `docker compose logs --tail=200 miwu` for startup or runtime errors.

---

## 中文说明

Docker 镜像通过 PM2 运行 miwu Core，并由 Nginx 同时提供管理 UI、管理 RPC、模型网关和健康检查。对外只应发布 Nginx 的容器端口 `8080`；`3459` 和 `3456` 是容器内部实现端口，不应单独暴露。

这个镜像面向常驻网关和浏览器管理，不包含 Electron、npm 的 `miwu` 命令、系统托盘、桌面 Agent/App 启动、桌面自动更新和桌面专属浏览器集成。

### 使用已发布的镜像

版本在 Docker Hub 上架后，可在仓库根目录运行以下命令。

```sh
docker compose -f docker-compose.release.yml up -d
docker compose -f docker-compose.release.yml logs -f miwu
```

发布版使用固定版本和独立的 `miwu-data` 数据卷。可通过 `MIWU_VERSION` 选择其他已发布版本。
后续管理该实例时请继续使用同一个 `-f` 参数。

### 从源码启动

```sh
npm run docker:compose:up
docker compose logs -f miwu
```

打开容器日志中打印的管理地址 `http://127.0.0.1:3458/?miwu_web_token=<token>`（仅在 Token 自动生成时打印；自行设置了 `MIWU_WEB_AUTH_TOKEN` 时，请自行拼到地址后）。首次启动时管理 UI 可以立即访问；添加供应商和模型、在 **API 密钥** 页面创建 miwu 客户端 Key，然后从 **服务** 页面启动网关。

npm Compose 脚本和 `npm run docker:build` 从 `../../restai`、本地版本缓存或 GitHub 导出 `native/RESTAI_VERSION` 指定的标签。可用 `MIWU_RESTAI_DIR` 指定包含该标签的 Git 仓库。Docker 忽略工作树修改，在镜像内为目标平台编译网关。直接用 Compose 构建时，执行 `npm run docker:prepare-gateway` 可生成或刷新源码归档。归档版本与锁定版本不符时构建会失败，缺少归档时 Docker 从 GitHub 获取锁定的版本标签。

登录 miwu Cloud 时，运行 `docker compose exec --user miwu miwu miwu-cloud login --device`，从 `https://usemiwu.dev/console` 获取一次性登录码。管理界面仍使用本地令牌。自建部署可在容器环境中设置 `MIWU_CLOUD_URL`。

仓库默认映射是 `127.0.0.1:3458:8080`，仅允许本机访问：

```yaml
ports:
  - "127.0.0.1:3458:8080"
```

### 鉴权与远程访问

- `MIWU_WEB_AUTH_TOKEN` 用于管理 UI / RPC；不设置时，每次容器启动都会生成新的随机 Token。
- **API 密钥** 页面创建的 miwu 客户端 Key 用于模型网关请求。
- 上游供应商凭据是第三类凭据，不应拿来代替 miwu 客户端 Key。

Nginx 不会向客户端返回 Token：根路径只会跳转到管理页，并保留请求中已有的 `miwu_web_token` 参数。自动生成的 Token 会在容器日志中打印一次，请把含 Token 的 URL 当作密码。远程部署至少应使用固定强 Token、TLS、主机防火墙或私网，并让反向代理把全部路径转发到 Nginx。流式响应和 SSE 不应被代理缓冲。

外部端口、域名或协议变化时，必须同步设置公开地址：

```yaml
environment:
  MIWU_PUBLIC_BASE_URL: https://miwu.example.com
  MIWU_WEB_AUTH_TOKEN: ${MIWU_WEB_AUTH_TOKEN:?set MIWU_WEB_AUTH_TOKEN}
```

`MIWU_PUBLIC_BASE_URL` 只负责写入客户端应使用的公开地址，不会自动发布 Docker 端口。

### 数据、备份与升级

数据实际位于 `/data/.miwu/`，其中包括 `config.sqlite`、`app-data/`、Agent 配置和生成文件。优先使用命名卷，不要让两个运行中的 miwu 容器共享同一个数据目录。

完整文件备份前先停止写入：

```sh
docker compose stop miwu
docker compose cp miwu:/data/. ./miwu-data-backup/
docker compose start miwu
```

备份包含密钥和请求数据，必须按敏感数据保存。恢复时应复制到新的空卷或空 `/data`，不要把旧备份覆盖到仍有新数据的目录。升级前先备份，然后执行：

```sh
git pull
docker compose build --pull
docker compose up -d
docker compose ps
docker compose logs --tail=200 miwu
```

### 常见排查

- `/` 返回 `302`：正常，Nginx 正在跳转到管理页，并保留请求里的查询参数。
- `/health` 返回 `502`：它检查的是模型网关；首次启动尚未配置模型时属于预期行为。
- 修改 Token 后 UI 返回 `401`：用当前 Token 重新打开 `/?miwu_web_token=<token>`，关闭仍使用旧 Token 的标签页。
- 重建后配置消失：检查是否仍挂载同一个 `/data` 卷；`docker compose down --volumes` 会删除数据卷。
- 容器健康但模型请求失败：继续检查服务状态、供应商连通性、miwu 客户端 Key、路由和请求日志；容器健康只表示 Nginx / UI 可访问。

完整的环境变量、端口拓扑、远程部署、构建参数和烟雾测试说明见本页英文主体，对应变量名和命令在中英文环境中完全相同。

Management RPC validates browser Origin / Referer, and Nginx forwards the original source headers. For remote access, explicitly change the port binding and set `MIWU_PUBLIC_BASE_URL` to the browser-facing URL. Additional trusted origins use `MIWU_WEB_ALLOWED_ORIGINS` (comma-separated). CLI calls without source headers still require the management token.

The web config API masks provider keys and sensitive authentication headers with references beginning `[MIWU REDACTED]`. Keep the full reference to preserve a saved secret, enter a new value to replace it, or clear the field to remove it. Client gateway keys remain available through their dedicated API Keys page.

The default entrypoint initializes configuration and migrates ownership of an existing root-owned `/data` volume, then drops to the dedicated `miwu` account (UID/GID 10001). PM2, miwu, the gateway child, and nginx all run under that account. The bootstrap requires root only before the services start; nginx listens on the unprivileged port 8080.

默认入口先初始化配置并迁移旧 `/data` 卷的所有权，再切换到专用 `miwu` 用户（UID/GID 10001）。PM2、miwu、网关子进程和 nginx 均以该用户运行；仅服务启动前的初始化阶段使用 root。
