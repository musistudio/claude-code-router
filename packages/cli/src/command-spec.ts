import { parse } from "./edits";
import { CliError } from "./cli-error";

type Option = { type: string; enum?: string[]; minimum?: number; maximum?: number; default?: number };
type Spec = {
  args: string[];
  options: Record<string, Option>;
  effect: string;
  requires?: "runtime" | "desktop";
  stream?: string;
  requiredFlags?: string[];
  inputSchema?: string;
  conflicts?: string[][];
};
const flag = { type: "boolean" };
const text = { type: "string" };
const json = { type: "json" };
const integer = (minimum: number, maximum: number, initial: number) => ({ type: "integer", minimum, maximum, default: initial });
const timeout = integer(100, 60000, 10000);
const releaseEdit = { "--confirm": flag, "--dry-run": flag, "--revision": text };
const changeRelease = { effect: "preview-or-install", conflicts: [["--dry-run", "--confirm"]] };
const debug = { "--confirm": flag, "--watch": flag, "--timeout": timeout };
const filters = { "--provider": text, "--model": text, "--query": text, "--status": { type: "string", enum: ["all", "error", "success"] } };
const poll = { "--timeout": integer(100, 600000, 30000), "--interval": integer(100, 10000, 500) };
const testRun = { effect: "execute-trusted-code", requiredFlags: ["--confirm"], stream: "--watch" };

export const commands: Record<string, Spec> = {
  doctor: { args: [], options: {}, effect: "inspect" },
  batch: { args: ["document"], options: { "--confirm": flag, "--dry-run": flag, "--plan": text },
    effect: "preview-or-save-settings", conflicts: [["--dry-run", "--confirm"]] },
  "wait gateway": { args: [], options: { ...poll, "--state": { type: "string", enum: ["running", "stopped", "starting", "error", "offline"] }, "--ready": flag },
    effect: "inspect", conflicts: [["--ready", "--state"]] },
  "wait plugin": { args: ["id"], options: { ...poll, "--state": { type: "string", enum: ["loaded", "disabled", "failed", "unavailable", "starting"] } }, effect: "inspect" },
  "logs list": { args: [], options: { ...filters, "--limit": integer(1, 100, 20), "--page": integer(1, 1000000, 1) }, effect: "inspect" },
  "logs tail": { args: [], options: { ...filters, ...poll, "--limit": integer(1, 10000, 1), "--after": { type: "integer", minimum: 0 } }, effect: "inspect", stream: "ndjson" },
  request: { args: [], options: { "--confirm": flag, "--key-id": text, "--timeout": poll["--timeout"], "--model": text, "--prompt": text,
    "--body": json, "--path": { type: "string", enum: ["/v1/chat/completions", "/v1/responses", "/v1/messages"] }, "--trace": flag },
    requires: "runtime", effect: "billable-request", requiredFlags: ["--confirm", "--key-id"], conflicts: [["--prompt", "--body"]] },
  "plugin sdk": { args: ["symbol?"], options: { "--types": flag }, effect: "inspect" },
  "plugin check": { args: ["target"], options: {}, effect: "inspect" },
  "plugin init": { args: ["directory"], options: { "--id": text, "--template": { type: "string", enum: ["route", "transform", "browser", "app", "page"] }, "--dry-run": flag }, effect: "create-files" },
  "plugin debug": { args: ["target"], options: { ...debug, "--mode": { type: "string", enum: ["setup", "request", "transform", "browser", "connector"] },
    "--path": text, "--method": text, "--body": json, "--config": json, "--headers": json, "--browser": text, "--connector": text,
    "--screenshot": text, "--fixture": json, "--routed-model": text, "--session-id": text, "--token-count": { type: "integer", minimum: 0 } },
    ...testRun, conflicts: [["--watch", "--screenshot"]] },
  "plugin test": { args: ["target"], options: { ...debug, "--file": text, "--name": text }, ...testRun, inputSchema: "PluginTestSuite" },
  "plugin versions": { args: ["id"], options: {}, effect: "inspect" },
  "plugin updates": { args: ["id?"], options: {}, effect: "inspect" },
  "plugin pin": { args: ["id"], options: releaseEdit, effect: "preview-or-save-settings" },
  "plugin unpin": { args: ["id"], options: releaseEdit, effect: "preview-or-save-settings" },
  "plugin rollback": { args: ["id"], options: releaseEdit, ...changeRelease },
  "plugin upgrade": { args: ["id?"], options: { ...releaseEdit, "--all": flag, "--plan": text }, ...changeRelease },
  "plugin install": { args: ["target"], options: { ...releaseEdit, "--plan": text }, ...changeRelease }
};

export function parseCommand(name: string, args: string[]) {
  const spec = commands[name];
  const result = parse(args, spec.args.filter(key => !key.endsWith("?")).length, spec.args.length, Object.keys(spec.options));
  const { options } = result;
  for (const key of spec.requiredFlags ?? []) {
    if (!options.has(key)) throw new CliError(key === "--confirm" ? "CONFIRMATION_REQUIRED" : "INVALID_ARGUMENT",
      key === "--confirm" ? (name.startsWith("plugin") ? "Debug executes trusted plugin code. Review it first and pass --confirm." :
        "A gateway request may incur charges. Review it first and pass --confirm.") : "Supply " + key + ".");
  }
  for (const keys of spec.conflicts ?? []) {
    if (keys.every(key => options.has(key))) throw new CliError("INVALID_ARGUMENT", "Choose only one of " + keys.join(", ") + ".");
  }
  for (const [key, option] of Object.entries(spec.options)) {
    const value = options.get(key);
    if (value === undefined) {
      if (option.default !== undefined) options.set(key, String(option.default));
      continue;
    }
    if (option.enum && !option.enum.includes(value)) throw new CliError("INVALID_ARGUMENT", "Use " + key + " " + option.enum.join("|") + ".");
    if (option.type === "integer" && (!Number.isSafeInteger(Number(value)) || Number(value) < option.minimum! || Number(value) > (option.maximum ?? Number.MAX_SAFE_INTEGER))) {
      throw new CliError("INVALID_ARGUMENT", "Use " + key + " " + option.minimum + " to " + (option.maximum ?? Number.MAX_SAFE_INTEGER) + ".");
    }
  }
  return result;
}
