import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { AppConfig } from "@miwu/core/contracts/app";
import { undoSettings } from "@miwu/core/contracts/undo";
import { CliError, diagnostic } from "./cli-error";
import { parseCommand } from "./command-spec";
import { isObject, readObject } from "./inputs";
import { batchDraft, commitBatch, loadSettings, owner } from "./management-client";

// Explicitly limited to settings edits. Never accept raw shell commands, RPC,
// installs, logins, key changes, file writes or nested batches.
export const batchActions: Record<string, string[]> = {
  provider: ["add", "import", "update", "enable", "disable", "remove"],
  model: ["add", "update", "remove"],
  agent: ["add", "update", "remove"],
  config: ["patch", "set", "append", "unset"],
  rule: ["add", "update", "move", "remove"],
  mcp: ["add", "update", "remove"],
  fusion: ["add", "update", "remove"],
  plugin: ["update", "enable", "disable", "remove"]
};

function operation(input: unknown, index: number) {
  const fail = (reason: string): never => {
    throw new CliError("INVALID_PLAN", "steps[" + index + "]: " + reason, { index });
  };
  if (!Array.isArray(input) || input.length < 2) return fail("Expected an argv array.");
  const [group, action, ...args] = input;
  if (typeof group !== "string" || typeof action !== "string" || !Object.hasOwn(batchActions, group) ||
      !batchActions[group].includes(action)) return fail("Unsupported batch operation. See help batch.");
  const values = args.map(value => {
    if (typeof value !== "string") return JSON.stringify(value);
    if (value.trim() !== value || !value || value === "-" || value.startsWith("@") ||
        ["--confirm", "--dry-run", "--stdin", "--revision", "--show-secrets", "--json"].includes(value)) {
      return fail("Use inline step arguments. Put confirmation and preview flags on batch only.");
    }
    return value;
  });
  return { group, action, values };
}

function changed(before: AppConfig, after: AppConfig) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof AppConfig)[]);
  return [...keys].filter(key => !isDeepStrictEqual(before[key], after[key]));
}

type Dispatch = (group: string, action: string, args: string[], reveal: boolean) => Promise<unknown>;

export async function batchCommand(args: string[], dispatch: Dispatch) {
  const { options, values: [input] } = parseCommand("batch", args);
  const apply = options.has("--confirm");
  if (apply !== options.has("--plan") || apply && options.has("--dry-run")) {
    throw new CliError("INVALID_PLAN", "Preview first, then supply both --plan <planId> and --confirm.");
  }
  const document = readObject(input);
  if (Object.keys(document).some(k => k !== "steps") || !Array.isArray(document.steps) ||
      !document.steps.length || document.steps.length > 100) {
    throw new CliError("INVALID_PLAN", "Expected an object with 1 to 100 steps.");
  }
  const steps = document.steps.map(operation);
  const base = await loadSettings();
  const planId = createHash("sha256").update(JSON.stringify([1, owner(), base.configRevision, steps])).digest("hex");
  if (apply && options.get("--plan") !== planId) {
    throw new CliError("REVISION_CONFLICT", "Configuration, owner or plan changed. Preview the batch again.");
  }
  const draft = { config: base };
  const reports = [];
  for (const [index, { group, action, values }] of steps.entries()) {
    const before = draft.config;
    try {
      const report = await batchDraft.run(draft, () => dispatch(group, action, [...values, "--dry-run"], false));
      if (!isObject(report) || report.dryRun !== true || before === draft.config) throw Error("Not a staged settings edit.");
      const fields = changed(before, draft.config);
      const reversible = undoSettings(draft.config);
      if (fields.some(key => !Object.hasOwn(reversible, key) && !Object.hasOwn(undoSettings(before), key))) {
        throw Error("Edit appearance, layout and API keys separately.");
      }
      reports.push({ index, group, action, fields, result: report.result, disabled: report.disabled, binding: report.binding });
    } catch (error) {
      const cause = diagnostic(error);
      throw new CliError("INVALID_PLAN", "steps[" + index + "] " + group + " " + action + ": " + cause.error,
        { index, group, action, cause: cause.code, committed: false });
    }
  }
  const fields = changed(base, draft.config);
  const saved = apply && fields.length ? await commitBatch(draft.config) : undefined;
  return { ok: true, dryRun: !apply, committed: !!saved, owner: owner(), planId, baseRevision: base.configRevision,
    configRevision: saved?.configRevision ?? base.configRevision, fields, steps: reports,
    ...(saved ? { rollback: ["config", "rollback", "--token", saved.configRevision] } : {}) };
}
