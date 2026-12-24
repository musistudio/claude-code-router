import { CloudClient } from "@ccr/core/cloud/client";
import { CloudError } from "@ccr/core/cloud/error";
import { newSyncKey } from "@ccr/core/cloud/snapshot";
import { loadAppConfig, saveAppConfig } from "@ccr/core/config/config";
import type { AppConfig } from "@ccr/core/contracts/app";
import type { CloudRequest, CloudResult } from "@ccr/core/contracts/cloud";
import { desktopIdentity, loginInBrowser } from "./cloud-login";

type ApplyConfig = (previous: AppConfig, saved: AppConfig) => Promise<AppConfig>;
let busy = false;
let browserLogin: AbortController | undefined;

// An explicit set of operations keeps URLs, session cookies, HTTP headers
// and encrypted snapshot storage under the main process's control.
export async function desktopCloud(request: CloudRequest, applyConfig: ApplyConfig, openBrowser: (url: string) => Promise<void>): Promise<CloudResult> {
  if (request.action === "cancelOAuth") {
    browserLogin?.abort();
    return { ok: true };
  }
  if (request.action === "identity") {
    try {
      const client = new CloudClient();
      const user = await client.identity();
      return { ok: true, dashboard: { origin: client.host, user: user && await desktopIdentity(user) } };
    } catch (error) {
      return { ok: false, error: error instanceof CloudError ? error.code : "unavailable" };
    }
  }
  if (busy) return { ok: false, error: "busy" };
  busy = true;
  try {
    const client = new CloudClient();
    if (request.action === "status") {
      try {
        const dashboard = await client.dashboard();
        if (dashboard.user) dashboard.user = await desktopIdentity(dashboard.user);
        return { ok: true, dashboard };
      } catch (error) {
        if (error instanceof CloudError && error.code === "expired") {
          return { ok: true, dashboard: { origin: client.host } };
        }
        throw error;
      }
    }
    if (request.action === "oauth") {
      browserLogin = new AbortController();
      try {
        const providers = await client.loginProviders();
        if (browserLogin.signal.aborted) return { ok: false, error: "oauthCancelled" };
        if (!providers.includes(request.provider)) return { ok: false, error: "oauthUnavailable" };
        await loginInBrowser(client, request.provider, openBrowser, browserLogin.signal);
        return { ok: true, dashboard: { origin: client.host, user: client.requireUser() } };
      } finally { browserLogin = undefined; }
    }
    if (!("uid" in request) || typeof request.uid !== "string") return { ok: false, error: "expired" };
    client.requireUser(request.uid);
    switch (request.action) {
      case "logout":
        await client.logout();
        return { ok: true };
      case "keygen":
        return { ok: true, generatedKey: newSyncKey() };
      case "redeem":
        await client.redeem(request.code.trim());
        return { ok: true };
      case "revoke":
        if (typeof request.id !== "string") return { ok: false, error: "failed" };
        await client.revoke(request.id);
        return { ok: true };
      case "connect":
      case "sync": {
        const config = await loadAppConfig();
        if (!config.configRevision || config.configRevision !== request.configRevision) {
          return { ok: false, error: "staleConfig" };
        }
        let saved: AppConfig | undefined;
        const save = async (next: AppConfig) => {
          saved = await saveAppConfig(next);
          return saved;
        };
        let result: CloudResult = { ok: true };
        if (request.action === "connect") {
          if (!Array.isArray(request.models) || !request.models.length || request.models.length > 256 ||
            request.models.some(m => typeof m !== "string" || !m)) return { ok: false, error: "invalidModels" };
          await client.connect(config, save, request.models);
        } else {
          if (!["sync", "push", "pull", "restore"].includes(request.mode) || typeof request.key !== "string" ||
              (request.replace && request.mode !== "push" && request.mode !== "pull")) return { ok: false, error: "failed" };
          const { outcome } = await client.sync(config, save, request.mode, request.key.trim(), request.replace === true);
          result = { ok: true, outcome };
        }
        // A runtime restart can fail after the SQLite commit. Never revoke
        // the newly persisted model key or retry a completed upload here.
        if (saved) {
          try { await applyConfig(config, saved); }
          catch { return { ok: false, error: "runtime" }; }
        }
        return result;
      }
      default: return { ok: false, error: "failed" };
    }
  } catch (error) {
    if (error instanceof CloudError) return { ok: false, error: error.code };
    if (error instanceof Error && error.name === "AppConfigConflictError") return { ok: false, error: "staleConfig" };
    return { ok: false, error: "failed" };
  } finally {
    busy = false;
  }
}
