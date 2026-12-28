import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../packages/core/src/theme/resolver.ts", import.meta.url))],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm"
});
const { themeSchema } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);
await writeFile(
  new URL("../docs/public/schemas/miwu-theme.schema.json", import.meta.url),
  JSON.stringify(themeSchema(), null, 2) + "\n"
);
