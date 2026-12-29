import esbuild from "esbuild";
import { installRestai } from "./restai.mjs";
import {
  buildBrowserRenderer,
  buildCoreServer,
  buildRenderer,
  buildRequestLogBodyWorker,
  buildStyles,
  buildTrayRenderer,
  buildWebClientBridge,
  cleanDist,
  coreMainOutDir,
  createCliBuildOptions,
  copyBrowserRendererHtml,
  copyModelCatalog,
  copyRendererHtml,
  copyTrayRendererHtml,
  syncUiRendererToRuntimeDists
} from "./esbuild.config.mjs";

const mode = process.argv.includes("--dev") ? "development" : "production";

if (!process.argv.includes("--use-local-catalogs")) {
  await import("../scripts/generate-models-json.mjs");
}
cleanDist("core");
installRestai(["core"]);
copyModelCatalog();
copyBrowserRendererHtml();
copyRendererHtml();
copyTrayRendererHtml();

await Promise.all([
  buildCoreServer({ mode }),
  esbuild.build({ ...createCliBuildOptions({ mode }), entryPoints: ["docker/cloud.ts"], outdir: coreMainOutDir }),
  buildBrowserRenderer({ mode }),
  buildRenderer({ mode }),
  buildRequestLogBodyWorker({ mode }),
  buildTrayRenderer({ mode }),
  buildWebClientBridge({ mode }),
  buildStyles({ minify: mode === "production" })
]);

syncUiRendererToRuntimeDists();

console.log(`Built Docker core server and UI assets in ${mode} mode.`);
