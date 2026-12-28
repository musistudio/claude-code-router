#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { buildModelCatalogAssets } from "./build-models-cdn.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalogFile = path.join(projectRoot, "packages/core/models.json");
const args = process.argv.slice(2);

async function main() {
  if (args.includes("--help")) {
    console.log("Usage: npm run models:update -- [--upload-only] [--dry-run]\nGenerates the desktop shard pack, compatibility models.json and index on Cloudflare R2.\nRequired: CLOUDFLARE_R2_BUCKET; authenticate Wrangler or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.\n--upload-only: upload the existing catalog without regenerating.\n--dry-run: validate configuration/catalog and print the upload commands without generating or uploading.");
    return;
  }
  for (const arg of args) {
    if (!["--upload-only", "--dry-run"].includes(arg)) throw new Error(`Unknown option: ${arg}`);
  }
  try { process.loadEnvFile(path.join(projectRoot, ".env")); } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const dryRun = args.includes("--dry-run");
  const bucket = process.env.CLOUDFLARE_R2_BUCKET?.trim() || (dryRun ? "local-preview" : "");
  const key = process.env.MIWU_MODEL_CATALOG_R2_KEY?.trim() || "models.json";
  if (!bucket || !/^[a-z0-9][a-z0-9-]*$/.test(bucket)) throw new Error("Set CLOUDFLARE_R2_BUCKET to your R2 bucket name.");
  if (key.startsWith("/") || key.includes("\\") || key.split("/").includes("..")) throw new Error("MIWU_MODEL_CATALOG_R2_KEY must be a relative R2 object key.");
  if (!args.includes("--upload-only") && !args.includes("--dry-run")) {
    run(process.execPath, ["scripts/generate-models-json.mjs", "--strict"]);
  }
  const directory = await mkdtemp(path.join(tmpdir(), "miwu-catalog-"));
  try {
    const { index, pack, manifest } = await buildModelCatalogAssets(catalogFile, directory);
    const prefix = path.posix.join(path.posix.dirname(key), "catalog-v1");
    const mutable = "public, max-age=300, must-revalidate";
    // Publish the pointer last. Old indexes still reference immutable packs,
    // including when an upload fails partway through a release.
    put(path.posix.join(prefix, path.basename(pack)), pack, "application/octet-stream",
      "public, max-age=31536000, immutable, no-transform");
    put(key, catalogFile, "application/json", mutable);
    put(path.posix.join(prefix, "index.json"), index, "application/json", mutable);
    console.log(`${Object.keys(manifest.parts).length} shards, ${manifest.bytes} bytes. ${dryRun ? "No upload performed." : "Published."}`);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }

  function put(object, file, type, cache) {
    const command = ["--yes", "wrangler@4", "r2", "object", "put", `${bucket}/${object}`, "--remote",
      "--file", file, "--content-type", type, "--cache-control", cache];
    if (dryRun) {
      console.log(command.map(arg => JSON.stringify(arg)).join(" "));
    } else if (process.platform === "win32") {
      if (!process.env.npm_execpath) throw new Error("Run this command through npm run models:update on Windows.");
      run(process.execPath, [path.join(path.dirname(process.env.npm_execpath), "npx-cli.js"), ...command]);
    } else {
      run("npx", command);
    }
  }
}

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { cwd: projectRoot, env: process.env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status ?? result.signal}).`);
}

main().catch((error) => {
  console.error(`[models:update] ${error.message}`);
  process.exitCode = 1;
});
