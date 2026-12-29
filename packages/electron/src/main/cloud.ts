import { CloudClient } from "@miwu/core/cloud/client";
import { shareNetwork } from "@miwu/core/cloud/network";
import { CloudError } from "@miwu/core/cloud/error";
import { newSyncKey } from "@miwu/core/cloud/snapshot";
import { loadAppConfig, saveAppConfig } from "@miwu/core/config/config";
import type { AppConfig } from "@miwu/core/contracts/app";
import type { CloudRequest, CloudResult } from "@miwu/core/contracts/cloud";
import { desktopIdentity, loginInBrowser } from "./cloud-login";

type ApplyConfig = (previous: AppConfig, saved: AppConfig) => Promise<AppConfig>;
let busy = false;
let browserLogin: AbortController | undefined;
let pendingMfa: CloudClient | undefined;
let sharing: { controller: AbortController; done: Promise<void>; uid: string; host: string } | undefined;

async function stopSharing() {
  if (!sharing) return;
  sharing.controller.abort();
  await sharing.done;
}

// An explicit set of operations keeps URLs, session cookies, HTTP headers
// and encrypted snapshot storage under the main process's control.
export async function desktopCloud(request: CloudRequest, applyConfig: ApplyConfig, openBrowser: (url: string) => Promise<void>): Promise<CloudResult> {
  if (request.action === "cancelOAuth") {
    browserLogin?.abort();
    pendingMfa = undefined;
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
        if (sharing && (sharing.uid !== dashboard.user?.uid || sharing.host !== client.host)) await stopSharing();
        if (dashboard.user) {
          dashboard.user = await desktopIdentity(dashboard.user);
          const network = await client.networkStatus().catch(() => undefined);
          if (network) dashboard.network = {
            baseUrl: network.baseUrl, hasKey: network.hasKey, sharing: !!sharing,
            devices: network.devices.map(d => ({name: d.name, models: d.models.map(m => m.id)}))
          };
        }
        return { ok: true, dashboard };
      } catch (error) {
        if (error instanceof CloudError && error.code === "expired") {
          return { ok: true, dashboard: { origin: client.host } };
        }
        throw error;
      }
    }
    if (request.action === "verifyMfa") {
      const current = pendingMfa;
      pendingMfa = undefined;
      if (!current || current.host !== client.host || typeof request.code !== "string") return { ok: false, error: "invalidLogin" };
      const user = await current.verifyMfa(request.code);
      return { ok: true, dashboard: { origin: current.host, user } };
    }
    if (request.action === "oauth") {
      pendingMfa = undefined;
      browserLogin = new AbortController();
      try {
        const providers = await client.loginProviders();
        if (browserLogin.signal.aborted) return { ok: false, error: "oauthCancelled" };
        if (!providers.includes(request.provider)) return { ok: false, error: "oauthUnavailable" };
        await loginInBrowser(client, request.provider, openBrowser, browserLogin.signal);
        return { ok: true, dashboard: { origin: client.host, user: client.requireUser() } };
      } catch (error) {
        if (!browserLogin.signal.aborted && error instanceof CloudError && error.code === "mfaRequired") pendingMfa = client;
        throw error;
      } finally { browserLogin = undefined; }
    }
    if (!("uid" in request) || typeof request.uid !== "string") return { ok: false, error: "expired" };
    client.requireUser(request.uid);
    switch (request.action) {
      case "networkPortal":
        await openBrowser(client.host + "/miwu-cloud/network");
        return { ok: true };
      case "networkStop":
        await stopSharing();
        return { ok: true };
      case "networkStart": {
        if (sharing) return { ok: false, error: "busy" };
        if (!Array.isArray(request.models) || !request.models.length || request.models.length > 128 ||
            request.models.some(m => typeof m !== "string")) return { ok: false, error: "invalidModels" };
        const config = await loadAppConfig();
        if (!config.configRevision || config.configRevision !== request.configRevision) {
          return { ok: false, error: "staleConfig" };
        }
        const controller = new AbortController();
        return await new Promise<CloudResult>(resolve => {
          const done = shareNetwork(client, config, request.models, controller.signal, () => resolve({ok:true}))
            .catch(error => resolve({ok:false, error: error instanceof CloudError ? error.code : "failed"}))
            .finally(() => {
              if (sharing?.controller === controller) sharing = undefined;
              resolve({ok:false, error:"unavailable"});
            });
          sharing = {controller, done, uid: request.uid, host: client.host};
        });
      }
      case "logout":
        await stopSharing();
        await client.logout();
        return { ok: true };
      case "keygen":
        return { ok: true, generatedKey: newSyncKey() };
      case "redeem":
        await client.redeem(request.code.trim());
        return { ok: true };
      case "removeDevice":
        await client.removeDevice(request.id);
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
          if (!["sync", "push", "pull", "restore", "reset"].includes(request.mode) || typeof request.key !== "string" ||
              (request.replace && request.mode !== "push" && request.mode !== "pull")) return { ok: false, error: "failed" };
          const { outcome } = await client.sync(config, save, request.mode, request.key.trim(), request.replace === true, request.expectedRevision);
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
