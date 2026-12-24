ARG NODE_IMAGE=node:22-bookworm-slim
ARG RUNTIME_NODE_IMAGE=node:22-bookworm-slim

FROM rust:1.95.0-bookworm AS rust-base
FROM rust-base AS restai
WORKDIR /src/CCR/router/native
COPY native/Cargo.toml native/Cargo.lock native/RESTAI_REV native/*.patch native/restai-source.tar* ./
COPY native/src/ src/
RUN if [ -f restai-source.tar ]; then \
      mkdir /src/restai && tar xf restai-source.tar -C /src/restai; \
    else \
      git init /src/restai \
      && git -C /src/restai fetch --depth=1 https://github.com/musistudio/restai.git "$(cat RESTAI_REV)" \
      && git -C /src/restai checkout --detach FETCH_HEAD; \
    fi
RUN if ! grep -q 'pub struct UpstreamProxy' /src/restai/src/gateway_runtime/src/config/mod.rs; then \
      git -C /src/restai apply /src/CCR/router/native/restai-proxy.patch; \
    fi
RUN if ! grep -q 'adjacent reasoning.text fragments' /src/restai/src/kernel/src/protocol/anthropic/request.rs; then \
      git -C /src/restai apply /src/CCR/router/native/restai-reasoning.patch; \
    fi
RUN if ! grep -q 'pub struct PreparedInference' /src/restai/src/gateway_runtime/src/extensions/plugin.rs; then \
      git -C /src/restai apply /src/CCR/router/native/restai-extensions.patch; \
    fi
RUN if ! grep -q 'fn websocket_headers(' /src/restai/src/gateway_runtime/src/extensions/plugin.rs; then \
      git -C /src/restai apply /src/CCR/router/native/restai-websocket.patch; \
    fi
RUN if ! grep -q 'pub mod compatibility;' /src/restai/src/kernel/src/protocol/mod.rs; then \
      git -C /src/restai apply /src/CCR/router/native/restai-compatibility.patch; \
    fi
RUN cargo build --release --locked

FROM ${NODE_IMAGE} AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/cli/package.json packages/cli/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/electron/package.json packages/electron/package.json
COPY packages/ui/package.json packages/ui/package.json
# npm treats the platform-specific build tools as optional. Check them
# before caching this layer so a transient download failure can be retried.
RUN --mount=type=cache,target=/root/.npm \
  for attempt in 1 2 3; do \
    npm ci --ignore-scripts --legacy-peer-deps --include=optional --no-audit --no-fund --prefer-offline \
      && node -e "require('lightningcss');require('@tailwindcss/oxide');require('esbuild').transformSync('')" \
      && exit 0; \
  done; exit 1

COPY . .
COPY --from=restai /src/CCR/router/native/target/release/ccr-restai /usr/local/bin/ccr-restai
RUN CCR_RESTAI_BIN=/usr/local/bin/ccr-restai npm run build:docker

FROM ${NODE_IMAGE} AS production-deps
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY --from=rust-base /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
  && apt-get -o Acquire::Retries=3 update && apt-get install -y --no-install-recommends python3 make g++
RUN --mount=type=cache,target=/root/.npm npm_config_nodedir=/usr/local npm_config_build_from_source=true npm ci --omit=dev --workspace=@claude-code-router/core --include-workspace-root=false --no-audit --no-fund --prefer-offline

FROM ${RUNTIME_NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    CCR_DATA_DIR=/data \
    CCR_WEB_HOST=127.0.0.1 \
    CCR_WEB_PORT=3459 \
    CCR_NGINX_PORT=8080 \
    CCR_GATEWAY_HOST=127.0.0.1 \
    CCR_GATEWAY_PORT=3456 \
    CCR_PUBLIC_HOST=127.0.0.1 \
    CCR_PUBLIC_PORT=3458

WORKDIR /app

COPY --from=rust-base /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
  && apt-get -o Acquire::Retries=3 update \
  && apt-get install -y --no-install-recommends ca-certificates libstdc++6 nginx util-linux \
  && rm -rf /var/lib/apt/lists/* \
  && rm -f /etc/nginx/sites-enabled/default /etc/nginx/conf.d/default.conf \
  && rm -rf \
    /opt/yarn-* \
    /usr/local/bin/corepack \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/yarn \
    /usr/local/bin/yarnpkg \
    /usr/local/include/node \
    /usr/local/lib/node_modules/corepack \
    /usr/local/lib/node_modules/npm \
    /usr/local/share/doc \
    /usr/local/share/man

COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY --from=production-deps /app/node_modules node_modules

COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/ui/dist/renderer /usr/share/nginx/html
COPY docker/entrypoint.sh /usr/local/bin/ccr-docker-entrypoint
COPY docker/pm2.config.cjs docker/pm2.config.cjs

RUN chmod +x /usr/local/bin/ccr-docker-entrypoint \
  && mkdir -p /data /run/nginx /var/lib/nginx /var/log/nginx \
  && sed -i -e 's#^pid .*#pid /run/nginx/nginx.pid;#' -e '/^user /d' /etc/nginx/nginx.conf \
  && groupadd --system --gid 10001 ccr \
  && useradd --system --uid 10001 --gid ccr --home-dir /data --no-create-home --shell /usr/sbin/nologin ccr

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.CCR_NGINX_PORT || '8080') + '/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["ccr-docker-entrypoint"]
