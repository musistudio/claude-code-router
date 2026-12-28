#!/bin/sh
set -eu

MIWU_DATA_DIR="${MIWU_DATA_DIR:-/data}"
MIWU_WEB_HOST="${MIWU_WEB_HOST:-127.0.0.1}"
MIWU_WEB_PORT="${MIWU_WEB_PORT:-3459}"
MIWU_NGINX_PORT="${MIWU_NGINX_PORT:-8080}"
MIWU_GATEWAY_HOST="${MIWU_GATEWAY_HOST:-127.0.0.1}"
MIWU_GATEWAY_PORT="${MIWU_GATEWAY_PORT:-3456}"
MIWU_PUBLIC_HOST="${MIWU_PUBLIC_HOST:-127.0.0.1}"
MIWU_PUBLIC_PORT="${MIWU_PUBLIC_PORT:-3458}"
MIWU_PUBLIC_BASE_URL="${MIWU_PUBLIC_BASE_URL:-http://${MIWU_PUBLIC_HOST}:${MIWU_PUBLIC_PORT}}"
MIWU_NO_GATEWAY="${MIWU_NO_GATEWAY:-0}"

MIWU_WEB_AUTH_TOKEN_GENERATED=0
if [ -z "${MIWU_WEB_AUTH_TOKEN:-}" ]; then
  MIWU_WEB_AUTH_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))")"
  MIWU_WEB_AUTH_TOKEN_GENERATED=1
fi
MIWU_WEB_AUTH_TOKEN_QUERY="$(node -e "process.stdout.write(encodeURIComponent(process.argv[1] || ''))" "${MIWU_WEB_AUTH_TOKEN}")"

export HOME="${MIWU_DATA_DIR}"
export MIWU_DATA_DIR
export MIWU_GATEWAY_HOST
export MIWU_GATEWAY_PORT
export MIWU_NGINX_PORT
export MIWU_NO_GATEWAY
export MIWU_PUBLIC_BASE_URL
export MIWU_PUBLIC_HOST
export MIWU_PUBLIC_PORT
export MIWU_WEB_AUTH_TOKEN
export MIWU_WEB_AUTH_TOKEN_QUERY
export MIWU_WEB_HOST
export MIWU_WEB_PORT

CONFIG_DIR="${HOME}/.miwu"
CONFIG_FILE="${CONFIG_DIR}/config.json"
APP_CONFIG_DB_FILE="${CONFIG_DIR}/config.sqlite"

mkdir -p "${CONFIG_DIR}" "${CONFIG_DIR}/app-data" /run/nginx /var/lib/nginx /var/log/nginx

if [ "${MIWU_DOCKER_INIT_CONFIG:-1}" != "0" ] && [ ! -f "${CONFIG_FILE}" ] && [ ! -f "${APP_CONFIG_DB_FILE}" ]; then
  node - <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const configDir = path.join(process.env.HOME, ".miwu");
const configFile = path.join(configDir, "config.json");
const gatewayHost = process.env.MIWU_GATEWAY_HOST || "0.0.0.0";
const gatewayPort = Number(process.env.MIWU_GATEWAY_PORT || "3456");
const publicBaseUrl = (process.env.MIWU_PUBLIC_BASE_URL || `http://127.0.0.1:${process.env.MIWU_PUBLIC_PORT || "3458"}`).replace(/\/+$/, "");

fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(configFile, `${JSON.stringify({
  HOST: gatewayHost,
  PORT: gatewayPort,
  gateway: {
    enabled: true,
    host: gatewayHost,
    port: gatewayPort
  },
  routerEndpoint: publicBaseUrl
}, null, 2)}\n`, { mode: 0o600 });
NODE
fi

if [ "${MIWU_DOCKER_SYNC_PUBLIC_ENDPOINT:-1}" != "0" ]; then
  node - <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const configDir = path.join(process.env.HOME, ".miwu");
const configFile = path.join(configDir, "config.json");
const appConfigDbFile = path.join(configDir, "config.sqlite");
const gatewayHost = process.env.MIWU_GATEWAY_HOST || "127.0.0.1";
const gatewayPort = Number(process.env.MIWU_GATEWAY_PORT || "3456");
const publicBaseUrl = (process.env.MIWU_PUBLIC_BASE_URL || `http://127.0.0.1:${process.env.MIWU_PUBLIC_PORT || "3458"}`).replace(/\/+$/, "");

function syncConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  value.HOST = gatewayHost;
  value.PORT = gatewayPort;
  const existingGateway = value.gateway && typeof value.gateway === "object" && !Array.isArray(value.gateway)
    ? value.gateway
    : {};
  const { coreHost: _coreHost, corePort: _corePort, ...publicGateway } = existingGateway;
  value.gateway = {
    ...publicGateway,
    enabled: true,
    host: gatewayHost,
    port: gatewayPort
  };
  value.routerEndpoint = publicBaseUrl;
  return value;
}

function syncJsonFile() {
  if (!fs.existsSync(configFile)) {
    return;
  }
  const parsed = JSON.parse(fs.readFileSync(configFile, "utf8"));
  fs.writeFileSync(configFile, `${JSON.stringify(syncConfig(parsed), null, 2)}\n`, { mode: 0o600 });
}

function syncSqliteConfig() {
  if (!fs.existsSync(appConfigDbFile)) {
    return;
  }
  const Database = require("node:sqlite").DatabaseSync;
  const db = new Database(appConfigDbFile);
  try {
    const row = db.prepare("select value_json from app_config where key = ?").get("default");
    if (!row?.value_json) {
      return;
    }
    const parsed = JSON.parse(row.value_json);
    db.prepare("update app_config set value_json = ?, updated_at = ? where key = ?")
      .run(JSON.stringify(syncConfig(parsed)), new Date().toISOString(), "default");
  } finally {
    db.close();
  }
}

syncJsonFile();
syncSqliteConfig();
NODE
fi

cat > /etc/nginx/conf.d/default.conf <<EOF
map \$http_upgrade \$miwu_connection {
  default "";
  ~*^websocket\$ upgrade;
}
server {
  listen ${MIWU_NGINX_PORT};
  server_name _;
  root /usr/share/nginx/html;
  index pages/home/index.html;
  absolute_redirect off;

  client_max_body_size 8m;

  # The management token is never put in a response. A token the user supplies
  # in the query string is passed on to the page, which reads it from the URL.
  location = / {
    return 302 /pages/home/index.html\$is_args\$args;
  }

  location = /pages/home/index.html {
    try_files /pages/home/index.html =404;
  }

  location = /api/miwu/rpc {
    proxy_http_version 1.1;
    proxy_set_header Host ${MIWU_WEB_HOST}:${MIWU_WEB_PORT};
    proxy_set_header Origin \$http_origin;
    proxy_set_header Referer \$http_referer;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Host \$host;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_pass http://${MIWU_WEB_HOST}:${MIWU_WEB_PORT};
  }

  location ~ ^/(health|ready)$ {
    proxy_http_version 1.1;
    proxy_set_header Host ${MIWU_GATEWAY_HOST}:${MIWU_GATEWAY_PORT};
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Host \$host;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_pass http://${MIWU_GATEWAY_HOST}:${MIWU_GATEWAY_PORT};
  }

  location ~ ^/(v1|v1beta|mcp|messages|chat/completions|responses|interactions)(/|$) {
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    client_max_body_size 256m;
    proxy_set_header Upgrade \$http_upgrade;
    proxy_set_header Connection \$miwu_connection;
    proxy_set_header Host \$http_host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Host \$host;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_pass http://${MIWU_GATEWAY_HOST}:${MIWU_GATEWAY_PORT};
  }

  location / {
    try_files \$uri \$uri/ /pages/home/index.html;
  }
}
EOF

# A generated token is only reachable through the container logs.
if [ "${MIWU_WEB_AUTH_TOKEN_GENERATED}" = "1" ]; then
  echo "miwu management UI: ${MIWU_PUBLIC_BASE_URL%/}/?miwu_web_token=${MIWU_WEB_AUTH_TOKEN_QUERY}"
fi

if [ "$#" -eq 0 ]; then
  PM2_RUNTIME=/app/packages/core/node_modules/.bin/pm2-runtime
  if [ -x /app/node_modules/.bin/pm2-runtime ]; then
    PM2_RUNTIME=/app/node_modules/.bin/pm2-runtime
  fi
  set -- "${PM2_RUNTIME}" docker/pm2.config.cjs
fi

# Bootstrap config as root, then hand the data volume and all services to miwu.
# An explicit docker --user is respected.
if [ "$(id -u)" = "0" ]; then
  chown -R miwu:miwu "${MIWU_DATA_DIR}" /run/nginx /var/lib/nginx /var/log/nginx
  exec setpriv --reuid=miwu --regid=miwu --init-groups -- "$@"
fi
exec "$@"
