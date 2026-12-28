import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";

// Compile the current desktop projection, independently of any existing dist.
export async function buildModelCatalogAssets(source, directory) {
  const worker = join(directory, "catalog-index-worker.cjs");
  await mkdir(directory, { recursive: true });
  await build({
    entryPoints: [resolve(import.meta.dirname, "../packages/core/src/models/catalog-index-worker.ts")],
    bundle: true, platform: "node", format: "cjs", outfile: worker
  });
  execFileSync(process.execPath, [worker, "--build", source, directory], { stdio: "inherit" });
  const index = join(directory, "index.json");
  const manifest = JSON.parse(await readFile(index, "utf8"));
  return { index, pack: join(directory, manifest.pack + ".pack"), manifest };
}
