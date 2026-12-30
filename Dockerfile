ARG NODE_IMAGE=node:22-bookworm-slim
ARG RUNTIME_NODE_IMAGE=node:22-bookworm-slim

FROM rust:1.95.0-bookworm AS rust-base
FROM rust-base AS restai
WORKDIR /src/MIWU/router/native
COPY native/Cargo.toml native/Cargo.lock native/RESTAI_REV native/restai-upstream-headers.patch native/restai-source.tar* ./
COPY native/src/ src/
RUN set -eu; \
    revision="$(tr -d '\r\n' < RESTAI_REV)"; \
    printf '%s\n' "$revision" | grep -Eq '^[0-9a-f]{40}$'; \
    if [ -f restai-source.tar ]; then \
      if [ "$(git get-tar-commit-id < restai-source.tar)" != "$revision" ]; then \
        echo "RestAI archive does not match RESTAI_REV. Run npm run docker:prepare-gateway." >&2; exit 1; \
      fi; \
      mkdir /src/restai && tar xf restai-source.tar -C /src/restai; \
    else \
      git init /src/restai \
      && git -C /src/restai fetch --depth=1 https://github.com/musistudio/restai.git "$revision" \
      && git -C /src/restai checkout --detach "$revision"; \
    fi
RUN git -C /src/restai apply /src/MIWU/router/native/restai-upstream-headers.patch && cargo build --release --locked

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
COPY --from=restai /src/MIWU/router/native/target/release/miwu-restai /usr/local/bin/miwu-restai
RUN MIWU_RESTAI_BIN=/usr/local/bin/miwu-restai npm run build:docker -- --use-local-catalogs

FROM ${NODE_IMAGE} AS production-deps
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY --from=rust-base /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --workspace=@miwu/core --include-workspace-root=false --no-audit --no-fund --prefer-offline

FROM ${RUNTIME_NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    MIWU_DATA_DIR=/data \
    MIWU_WEB_HOST=127.0.0.1 \
    MIWU_WEB_PORT=3459 \
    MIWU_NGINX_PORT=8080 \
    MIWU_GATEWAY_HOST=127.0.0.1 \
    MIWU_GATEWAY_PORT=3456 \
    MIWU_PUBLIC_HOST=127.0.0.1 \
    MIWU_PUBLIC_PORT=3458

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
COPY docker/entrypoint.sh /usr/local/bin/miwu-docker-entrypoint
COPY docker/pm2.config.cjs docker/pm2.config.cjs

RUN ln -s /app/packages/core/dist/main/cloud.js /usr/local/bin/miwu-cloud \
  && chmod +x /usr/local/bin/miwu-cloud /usr/local/bin/miwu-docker-entrypoint \
  && mkdir -p /data /run/nginx /var/lib/nginx /var/log/nginx \
  && sed -i -e 's#^pid .*#pid /run/nginx/nginx.pid;#' -e '/^user /d' /etc/nginx/nginx.conf \
  && groupadd --system --gid 10001 miwu \
  && useradd --system --uid 10001 --gid miwu --home-dir /data --no-create-home --shell /usr/sbin/nologin miwu

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.MIWU_NGINX_PORT || '8080') + '/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["miwu-docker-entrypoint"]
