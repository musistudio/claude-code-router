import type { AppConfig } from "@miwu/core/contracts/app";
import { validateAppConfig } from "@miwu/core/config/config";
import { batchDraft, owner, saveSettings } from "./management-client";
import { CliError } from "./cli-error";
import { readObject } from "./inputs";

export const edits = ["--dry-run", "--revision"];
const switches = new Set(["--all", "--dry-run", "--confirm", "--stdin", "--watch", "--ready", "--trace", "--types"]);

export function parse(args: string[], min: number, max = min, flags: string[] = []) {
  const options = new Map<string, string>();
  const values: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith("-") || token === "-" || /^-\d/.test(token)) { values.push(token); continue; }
    if (!flags.includes(token) || options.has(token)) throw new CliError("INVALID_ARGUMENT", "Unknown or repeated option. Check command help.", { allowed: flags });
    const value = switches.has(token) ? "true" : args[++i];
    if (!value?.trim() || value.startsWith("--")) throw new Error("Expected a value for " + token + ".");
    options.set(token, value.trim());
  }
  if (values.length < min || values.length > max || values.some(v => !v.trim())) {
    throw new CliError("INVALID_ARGUMENT", "Missing or unexpected arguments. Check command help.", { min, max, count: values.length });
  }
  return { options, values: values.map(v => v.trim()) };
}

export type Options = Map<string, string>;

export function confirmed(options: Options) {
  if (!options.has("--confirm") && !options.has("--dry-run")) throw new CliError("CONFIRMATION_REQUIRED", "Pass --confirm to proceed or --dry-run to preview.");
}

export function lookup<T extends { name?: string; id?: string }>(items: T[], ref: string, kind: string): T {
  const matches = items.filter(item => item.id === ref);
  if (!matches.length) matches.push(...items.filter(item => item.name?.toLowerCase() === ref.toLowerCase()));
  if (matches.length !== 1) throw new CliError(matches.length ? "AMBIGUOUS_RESOURCE" : "RESOURCE_NOT_FOUND", matches.length ? "Ambiguous " + kind + ". Use an ID." : "Unknown " + kind + ". Check the list first.");
  return matches[0];
}

export function checkRevision(config: AppConfig, options: Options) {
  if (options.has("--revision") && options.get("--revision") !== config.configRevision) {
    throw new CliError("REVISION_CONFLICT", "Configuration changed. Read config get again before retrying.", { currentRevision: config.configRevision });
  }
}

export async function persist(config: AppConfig, options: Options, select: (result: AppConfig) => unknown) {
  checkRevision(config, options);
  const dryRun = options.has("--dry-run");
  const result = dryRun ? validateAppConfig(config) : await saveSettings(config);
  const draft = batchDraft.getStore();
  if (draft) draft.config = result;
  return { dryRun, owner: owner(), configRevision: result.configRevision, result: select(result) };
}

export function data(options: Options) {
  if (!options.has("--data")) throw new Error("Supply --data with a JSON object.");
  return readObject(options.get("--data")!);
}
