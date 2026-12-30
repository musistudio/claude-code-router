import { loadAppConfig, saveAppConfig, saveApiKeysConfig } from "@miwu/core/config/config";
import type { AppConfig, ApiKeyConfig, GatewayStatus, ProfileApplyResult } from "@miwu/core/contracts/app";
import { managementActions, type ManagementMethod } from "@miwu/core/contracts/management";
import { findCliBridge } from "@miwu/core/runtime/cli-bridge";
import { runLocalManagementAction } from "@miwu/core/web/management-server";
import { AsyncLocalStorage } from "node:async_hooks";
import { commitSettings, recipeCommand, type RecipeRequest } from "@miwu/core/recipes/service";
import { CliError } from "./cli-error";
import { validateInput } from "./inputs";

// Stick to one owner for the entire read/edit/save cycle. Revision checks in
// the repository reject stale saves, including concurrent desktop edits.
let cached: ReturnType<typeof findCliBridge> | null;
function connection() {
  if (cached === undefined) cached = findCliBridge() ?? null;
  return cached;
}
export function owner() { return connection()?.host ?? "offline"; }

export function pluginBrowserDebug(action: string, token: string, input?: unknown) {
  const bridge = connection();
  if (bridge?.host !== "desktop") throw Error("Open miwu Desktop to debug browser plugins.");
  return bridge.call("pluginBrowserDebug", [action, token, input]);
}

export const batchDraft = new AsyncLocalStorage<{ config: AppConfig }>();

export async function commitBatch(config: AppConfig): Promise<AppConfig> {
  const bridge = connection();
  return bridge ? await bridge.call("commitBatch", [config]) as AppConfig : commitSettings(await loadSettings(), config);
}

export async function loadSettings(signal?: AbortSignal): Promise<AppConfig> {
  const draft = batchDraft.getStore();
  if (draft) return structuredClone(draft.config);
  const bridge = connection();
  return bridge ? await bridge.call("getConfig", [], signal) as AppConfig : loadAppConfig();
}

export async function saveSettings(config: AppConfig): Promise<AppConfig> {
  if (batchDraft.getStore()) throw Error("Cannot save during a batch preview.");
  const bridge = connection();
  return bridge ? await bridge.call("saveConfig", [config, { applyProfile: false }]) as AppConfig : saveAppConfig(config);
}

export async function saveKeys(keys: ApiKeyConfig[], expected: ApiKeyConfig[]): Promise<AppConfig> {
  const bridge = connection();
  return bridge ? await bridge.call("saveApiKeys", [keys, expected]) as AppConfig : saveApiKeysConfig(keys, expected);
}

export function runRecipe(request: RecipeRequest) {
  const bridge = connection();
  return bridge ? bridge.call("recipe", [request]) : recipeCommand(request);
}

export async function invoke(method: ManagementMethod, args: unknown[] = [], confirmed = false, signal?: AbortSignal) {
  if (batchDraft.getStore()) throw Error("External actions are unavailable during a batch preview.");
  const action = managementActions[method];
  if (action.confirm && !confirmed) throw new CliError("CONFIRMATION_REQUIRED", "Review the side effects and pass --confirm to run " + method + ".");
  if (args.length > action.args.length) throw new Error("Too many arguments for " + method + ".");
  action.args.forEach((arg, i) => {
    if (arg.endsWith("?") && (args[i] === undefined || args[i] === null)) return;
    validateInput(args[i], arg.replace(/\?$/, ""), "args[" + i + "]");
  });
  const bridge = connection();
  if (action.requires === "desktop" && bridge?.host !== "desktop") throw new CliError("DESKTOP_REQUIRED", "Open miwu Desktop to use " + method + ".");
  if (action.requires === "runtime" && !bridge) throw new CliError("RUNTIME_UNAVAILABLE", "Open miwu Desktop or run the start command first.");
  const value = await (bridge ? bridge.call(method, args, signal) : runLocalManagementAction(method, args));
  if (["startGateway", "restartGateway"].includes(method) && (value as GatewayStatus).state === "error") {
    throw new Error((value as GatewayStatus).lastError || "The gateway failed to start.");
  }
  if (method === "applyProfile") {
    const failed = (value as ProfileApplyResult).clients.filter(client =>
      !client.ok || (client.enabled && (client.skipped || client.awaitingApproval || client.launchBlocked)));
    if (failed.length) {
      throw new CliError("PROFILE_APPLY_INCOMPLETE", "Some profiles failed to apply. Check files before retrying. " +
        failed.map(client => client.client + " (" + client.path + "): " + client.message).join(" / "),
        { clients: failed.map(({ profileId, client, skipped, awaitingApproval, launchBlocked }) =>
          ({ profileId, client, skipped, awaitingApproval, launchBlocked })) });
    }
  }
  return value;
}
