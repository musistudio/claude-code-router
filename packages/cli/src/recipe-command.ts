import { readFileSync } from "node:fs";
import { runRecipe } from "./management-client";
import type { RecipeRequest } from "@miwu/core/recipes/service";
import type { RecipeKind } from "@miwu/core/recipes/engine";

export const recipeHelp = `miwu capabilities | schema
miwu recipe catalog | inspect <file>
miwu recipe validate|preview <file> [--bind key=value ...]
miwu recipe apply <file> --token <preview.token> [--bind key=value ...]
miwu recipe export provider|routing|virtual-model|profile [name-or-id]
miwu config diff <file> [--bind key=value ...]
miwu config rollback --token <capabilities.undo>
miwu routing simulate|explain <body.json>|--history-id id [--live] [--path endpoint] [--profile id] [--recipe file] [--bind key=value ...]
Use - for stdin. Simulation skips local scripts. Apply and rollback persist settings.
Changes activate through a running Desktop or CLI service when available.`;
const help = recipeHelp;

function read(file: string | undefined) {
  if (!file) throw new Error(help);
  return readFileSync(file === "-" ? 0 : file, "utf8");
}
export async function runRecipeCommand(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(help + "\n");
    return;
  }
  const [group, ...rest] = args;
  const command = ["schema", "capabilities"].includes(group) ? group : rest.shift();
  const allowed: Record<string, string[]> = { recipe: ["catalog", "inspect", "preview", "validate", "apply", "export"],
    routing: ["simulate", "explain"], config: ["diff", "rollback"], schema: ["schema"], capabilities: ["capabilities"] };
  if (!command || !allowed[group]?.includes(command)) throw new Error(help);
  const request: RecipeRequest = { action: (command === "diff" ? "preview" : command) as RecipeRequest["action"], bindings: Object.create(null) };
  const positional: string[] = [];
  while (rest.length) {
    const key = rest.shift()!;
    if (!key.startsWith("--")) { positional.push(key); continue; }
    if (key === "--live" && group === "routing") { request.live = true; continue; }
    const value = rest.shift();
    if (!value || value.startsWith("--")) throw new Error(help);
    if (key === "--token") request.token = value;
    else if (key === "--history-id" && group === "routing") request.historyId = Number(value);
    else if (key === "--path" && group === "routing") request.path = value;
    else if (key === "--profile" && group === "routing") request.profile = value;
    else if (key === "--recipe" && group === "routing") request.document = read(value);
    else if (key === "--bind" && value.indexOf("=") > 0) {
      const i = value.indexOf("=");
      request.bindings![value.slice(0, i)] = value.slice(i + 1);
    } else throw new Error(help);
  }
  if (command === "export") {
    request.kind = positional.shift() as RecipeKind;
    request.select = positional.shift();
  } else if (group === "routing" && request.historyId === undefined) {
    const raw = read(positional.shift());
    try { request.body = JSON.parse(raw); } catch { throw new Error("Invalid request JSON."); }
  } else if (["inspect", "validate", "preview", "apply", "diff"].includes(command)) request.document = read(positional.shift());
  if (positional.length) throw new Error(help);
  const result = await runRecipe(request);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
