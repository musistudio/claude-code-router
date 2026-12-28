# miwu CDN

This directory contains the static assets for the embeddable miwu provider import button.

Default Cloudflare Pages project:

```text
claude-code-router-cdn
```

Default CDN URLs:

```text
https://cdn.ccrdesk.top/ccr-provider-buttons.js
https://cdn.ccrdesk.top/ccr-icon.png
```

Cloudflare Pages custom domain:

```text
cdn.ccrdesk.top
```

The Pages custom domain must have a CNAME record pointing to the Pages project:

```text
cdn.ccrdesk.top CNAME claude-code-router-cdn.pages.dev
```

The documentation site uses `ccrdesk.top` through GitHub Pages. Configure DNS like this:

```text
ccrdesk.top A 185.199.108.153
ccrdesk.top A 185.199.109.153
ccrdesk.top A 185.199.110.153
ccrdesk.top A 185.199.111.153
ccrdesk.top AAAA 2606:50c0:8000::153
ccrdesk.top AAAA 2606:50c0:8001::153
ccrdesk.top AAAA 2606:50c0:8002::153
ccrdesk.top AAAA 2606:50c0:8003::153
cdn.ccrdesk.top CNAME claude-code-router-cdn.pages.dev
```

If `ccrdesk.top` is delegated to Cloudflare, use these Cloudflare nameservers at the registrar:

```text
benedict.ns.cloudflare.com
evangeline.ns.cloudflare.com
```

Deploy manually:

```sh
cd cdn
npx wrangler pages deploy public --project-name=claude-code-router-cdn
```

The GitHub Actions workflow requires these repository secrets:

```text
CLOUDFLARE_API_TOKEN
CLOUDFLARE_ACCOUNT_ID
```

## Model catalog on Cloudflare R2

The CLI shares `https://models.ccrdesk.top/models.json` across processes using
the same runtime data directory. A validated copy stays fresh for one hour.
After that, one process revalidates it using the saved ETag when available.
A 304 leaves the JSON untouched. On failure the CLI keeps the last good copy
or uses the bundled catalog, with retries on demand after 1, 2, 4, 8, 16, 32
and then 60 minutes. Changing the source URL or replacing the file invalidates
the saved validator. The shared state stores a hash of the URL.

Desktop builds ship
the full JSON and a read-only SQLite index so a fresh installation can work
offline. Desktop checks `https://models.ccrdesk.top/catalog-v1/index.json` at
startup and at most hourly on subsequent use. Local file overrides
(`CCR_MODEL_CATALOG_PATH` or `CCR_MODELS_JSON_PATH`) disable CDN access.

The desktop manifest lists provider summaries and the byte ranges and SHA-256
hashes of independently gzipped JSON shards. Each provider has one shard for
its ordered list, display names, prices and capabilities. Model records,
source metadata and selectors are grouped into 128 buckets by the last
normalized name segment. The generator resolves aliases and ambiguous short
names against the complete catalog before partitioning.

Lookups return local data synchronously. A lookup schedules a background
range request only when its shard differs from both the installed and bundled
versions. At most two requests run concurrently. The client verifies the
range, length, digest and structure before replacing that shard in a SQLite
transaction under the runtime cache. The next lookup sees the update.
Offline, the app uses installed shards and the bundled catalog for everything
else. Legacy servers without a manifest (HTTP 404 or 410) still support the
full-file update path. CLI and older desktop releases continue to use the JSON.

Create an R2 bucket and connect `models.ccrdesk.top` as its public custom domain
in the Cloudflare dashboard. This domain is independent of `cdn.ccrdesk.top`, which
remains connected to Pages. A different public R2 domain is supported by setting
`CCR_MODEL_CATALOG_URL` to its complete `models.json` URL in the app environment.

From the repository root:

```sh
# Generate the local catalog only (does not upload).
npm run models:build

# Configure the target bucket and authenticate Wrangler.
export CLOUDFLARE_R2_BUCKET=claude-code-router-models
npx wrangler@4 login

# Generate fresh data and publish the pack, legacy JSON and manifest in order.
npm run models:update

# Publish the existing catalog or build and validate locally without uploading.
npm run models:update -- --upload-only
npm run models:update -- --dry-run
```

The update command also loads the root `.env`. For CI, configure
`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (with R2 write permission), and
`CLOUDFLARE_R2_BUCKET`. No upload credentials are needed by the app.
`CCR_MODEL_CATALOG_R2_KEY` changes the compatibility object key (default
`models.json`). The publisher creates `catalog-v1/` in the same directory.
When using a filename other than `models.json`, set
`CCR_MODEL_CATALOG_INDEX_URL` to the complete manifest URL to enable shards.
The dry run builds the same assets in a temporary directory and needs no
Cloudflare credentials.

### Publishing and checking ranges

The uploader writes `catalog-v1/<sha256>.pack` first, then `models.json`,
then `catalog-v1/index.json`. Keep older immutable packs available for
clients with cached manifests. The manifest and legacy JSON have five-minute
cache lifetimes. Preserve ETags, byte ranges, Content-Length and the pack's
`application/octet-stream` type. Disable automatic compression or other
transformations on `*.pack`. After publication, verify the public CDN
returns HTTP 206 and the matching Content-Range for a single byte.

```sh
base=https://models.ccrdesk.top/catalog-v1
hash=$(curl -fsS "$base/index.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).pack')
curl -fsS -D - -o /dev/null -H 'Accept-Encoding: identity' --range 0-0 "$base/$hash.pack"
```

If a release is interrupted, rerun the upload. To roll back, republish the
previous catalog with `--upload-only`. No client cache deletion is required.

R2 setup and upload reference: [public custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/)
and [Wrangler R2 commands](https://developers.cloudflare.com/workers/wrangler/commands/r2/).
