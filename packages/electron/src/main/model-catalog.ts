import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Worker } from "node:worker_threads";
import type { ProviderCatalogModelsRequest } from "@miwu/core/contracts/app";
import { getCatalogProviderId, getProviderCatalogModels } from "@miwu/core/providers/model-catalog";
import { DesktopCatalogParts } from "./catalog-parts";
import { sha256 } from "@miwu/core/models/catalog-shards";
import { DEFAULT_MODEL_CATALOG_URL, installModelCatalogIndex, modelCatalogCachePath, modelCatalogDatabase } from "@miwu/core/models/catalog-file";
import {
  bundledCatalogDirectory, catalogDigest, catalogIndexName, openCatalogDatabase, type CatalogDatabase
} from "@miwu/core/models/catalog-database";

const bundledIndex = join(bundledCatalogDirectory(), catalogIndexName);

function cacheDirectory() {
  return join(dirname(modelCatalogCachePath()), catalogIndexName + ".d");
}

function candidates(digest: string): string[] {
  return [bundledIndex, join(cacheDirectory(), digest + ".sqlite")];
}

export function installDesktopModelCatalog(worker = join(__dirname, "catalog-index-worker.js")): void {
  if (!existsSync(worker)) return;
  const url = process.env.MIWU_MODEL_CATALOG_URL?.trim() || DEFAULT_MODEL_CATALOG_URL;
  // Standalone files and explicit local overrides retain their existing semantics.
  const index = process.env.MIWU_MODEL_CATALOG_INDEX_URL?.trim() ||
    (/^https?:\/\/.+\/models\.json$/.test(url) ? url.replace(/models\.json$/, "catalog-v1/index.json") : undefined);
  function attach(db: CatalogDatabase | undefined) {
    if (db && index && !process.env.MIWU_MODEL_CATALOG_PATH?.trim() && !process.env.MIWU_MODELS_JSON_PATH?.trim()) {
      try {
        db.updates = new DesktopCatalogParts(db, index, join(cacheDirectory(), "parts-" + sha256(index) + ".sqlite"));
      } catch (error) {
        console.warn("[models] Cannot open local shard cache", error);
      }
    }
    return db;
  }
  installModelCatalogIndex({
    open(source, loadedFrom) {
      const unpacked = source.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
      const digest = catalogDigest(existsSync(unpacked) ? unpacked : source);
      const legacy = join(dirname(modelCatalogCachePath()), "models-v1.sqlite.d", digest + ".sqlite");
      return attach(openCatalogDatabase([...candidates(digest), legacy], digest, loadedFrom));
    },
    async refresh(endpoint, file) {
      const current = index && endpoint === url ? modelCatalogDatabase() : undefined;
      if (current?.updates instanceof DesktopCatalogParts && await current.updates.refresh()) return current;
      return attach(await refreshDesktopCatalog(endpoint, file, worker))!;
    }
  });
}

export async function getDesktopProviderCatalogModels(request: ProviderCatalogModelsRequest) {
  const local = getProviderCatalogModels(request);
  if (local.models.length) return local;
  const updates = modelCatalogDatabase()?.updates;
  if (!(updates instanceof DesktopCatalogParts)) return local;
  const provider = getCatalogProviderId(request);
  if (!provider) return local;
  await updates.waitForProvider(provider);
  return getProviderCatalogModels(request);
}

type Validator = { endpoint: string; digest: string; etag: string };

async function readValidator(file: string, endpoint: string): Promise<Validator | undefined> {
  try {
    const data: Validator = JSON.parse(await readFile(file, "utf8"));
    if (data.endpoint === endpoint && /^[a-f0-9]{64}$/.test(data.digest) &&
        typeof data.etag === "string" && /^(W\/)?"[\x21\x23-\x7e]*"$/.test(data.etag)) return data;
  } catch {
    // First run or missing optional HTTP cache metadata.
  }
  return undefined;
}

// Revalidate across launches. The CLI also writes models.json, so an HTTP 304
// alone cannot tell us that the current local bytes still match the response.
async function refreshDesktopCatalog(url: string, file: string, worker: string): Promise<CatalogDatabase> {
  const endpoint = createHash("sha256").update(url).digest("hex");
  const metadata = join(cacheDirectory(), "validator.json");
  const previous = existsSync(file) && await readValidator(metadata, endpoint);
  const request = (etag?: string) => fetch(url, {
    headers: { accept: "application/json", "cache-control": "no-cache", ...(etag && { "if-none-match": etag }) },
    signal: AbortSignal.timeout(10_000)
  });
  let response = await request(previous ? previous.etag : undefined);
  if (response.status === 304 && previous) {
    if (existsSync(file) && catalogDigest(file) === previous.digest) {
      const cached = openCatalogDatabase(candidates(previous.digest), previous.digest, url);
      if (cached) return cached;
    }
    response = await request();
  }
  if (!response.ok || !response.body) throw new Error(`Invalid model catalog response (HTTP ${response.status})`);
  await mkdir(dirname(file), { recursive: true });
  const input = file + "." + randomUUID() + ".tmp";
  try {
    const hash = createHash("sha256");
    await pipeline(
      Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
      async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(input, { flags: "wx", mode: 0o600 })
    );
    const digest = hash.digest("hex");
    const files = candidates(digest);
    let database = openCatalogDatabase(files, digest, url);
    if (!database) {
      await mkdir(cacheDirectory(), { recursive: true });
      await indexDownload(worker, input, files[1], digest);
      database = openCatalogDatabase(files, digest, url);
      if (!database) throw new Error("Failed to open the downloaded model catalog");
    }
    // Publish only after validation. Keep the old index live until the new
    // JSON is in place, even if a download or index build fails.
    try {
      await rename(input, file);
    } catch (error) {
      database.close();
      throw error;
    }
    const etag = response.headers.get("etag");
    if (etag) {
      await mkdir(cacheDirectory(), { recursive: true })
        .then(() => writeFile(metadata, JSON.stringify({ endpoint, digest, etag }), { mode: 0o600 }))
        .catch(() => {});
    } else if (previous) {
      await rm(metadata, { force: true }).catch(() => {});
    }
    void cleanOldIndexes(digest).catch(() => {});
    return database;
  } finally {
    await rm(input, { force: true });
  }
}

function indexDownload(workerFile: string, input: string, output: string, digest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, {
      workerData: { catalogInput: input, catalogOutput: output, digest },
      resourceLimits: { maxYoungGenerationSizeMb: 8 }
    });
    worker.once("error", reject);
    worker.once("exit", code => code === 0 ? resolve() : reject(new Error(`Catalog worker exited with code ${code}`)));
  });
}

async function cleanOldIndexes(current: string): Promise<void> {
  const directory = cacheDirectory();
  for (const name of await readdir(directory)) {
    if (/^[a-f0-9]{64}\.sqlite$/.test(name) && name !== current + ".sqlite") {
      await rm(join(directory, name), { force: true });
    }
  }
}
