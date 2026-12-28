import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import type { ManagedAgent } from "../../../contracts/agent-catalog";
import { setupFiles, type ClientConnection } from "../../../contracts/agent-setup";
import { ClientFiles, list, readJson, record, subdirectories, type Dict } from "./files";
import type { Paths } from "./paths";

type Service = { base: string; socketPath?: string; token?: string };
export type ClientRequest = (service: Service, method: string, path: string, data?: Dict) => Promise<unknown>;
function field(value: unknown) {
  if (typeof value !== "string" || !value) throw new Error("Missing client identity.");
  return value;
}
function array(value: unknown) {
  if (!Array.isArray(value)) throw new Error("Invalid service response.");
  return value.map(record);
}

// Never follow redirects, use an HTTP proxy, or relay the gateway key to
// a remote host from a client's runtime file.
export const localRequest: ClientRequest = async ({ base, socketPath, token }, method, path, data) => {
  const url = new URL(base);
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
    || url.username || url.password || url.search || url.hash) throw new Error("Expected a local client service.");
  return new Promise((resolve, reject) => {
    const payload = data && JSON.stringify(data);
    const req = request({
      hostname: url.hostname === "[::1]" ? "::1" : "127.0.0.1", port: url.port || 80, method,
      path: url.pathname.replace(/\/$/, "") + path, socketPath, agent: false, signal: AbortSignal.timeout(7500),
      headers: { ...(token && { Authorization: "Bearer " + token }),
        ...(payload && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }) }
    }, res => {
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("error", reject);
      res.on("data", chunk => {
        size += chunk.length;
        if (size > 16 * 1024 * 1024) res.destroy(new Error("Response too large."));
        else chunks.push(chunk);
      });
      res.on("end", () => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) return reject(new Error("Client rejected the change."));
        try { resolve(size ? JSON.parse(Buffer.concat(chunks).toString()) : undefined); }
        catch { reject(new Error("Invalid client response.")); }
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
};

export async function configureService(agent: ManagedAgent, c: ClientConnection, p: Paths, files: ClientFiles,
  send: ClientRequest, previous: { source?: string }, fresh: boolean) {
  const { root, apiKey, model, ids } = c;
  const v1 = root + "/v1";
  const socket = (socketPath: string) => ({ base: "http://127.0.0.1", socketPath });
  const call = (service: Service) => (path: string, data?: Dict, method = data ? "POST" : "GET") => send(service, method, path, data);
  switch (agent) {
    case "alma": {
      const api = call({ base: "http://127.0.0.1:23001" });
      const providers = "/api/providers";
      const current = array(await api(providers)).find(item => item.id === "miwu");
      const settings = record(await api("/api/settings"));
      const provider = { name: "miwu", type: "openai", apiKey, baseURL: v1, enabled: true };
      if (current) await api(providers + "/miwu", provider, "PUT");
      else await api(providers, { ...provider, id: "miwu" });
      await api(providers + "/miwu/models", { models: ids, availableModels: ids.map(id => ({ id, name: id })) }, "PUT");
      await api("/api/settings", { ...settings, chat: { ...record(settings.chat), defaultModel: "miwu:" + model } }, "PUT");
      break;
    }
    case "shelley": {
      const api = call(socket(p.from("SHELLEY_SOCKET", join(p.config, "shelley", "shelley.sock"))));
      const models = "/api/custom-models";
      const rows = array(await api(models));
      const profile = array(await api("/api/profiles")).find(item => item.default);
      const name = field(profile?.name);
      let selected = "";
      for (const id of ids) {
        const prev = rows.find(row => row.model_name === id && row.display_name === id + " (miwu)");
        const data = record(setupFiles(agent, { ...c, model: id })["custom-model.json"]);
        const result = prev ? await api(models + "/" + encodeURIComponent(field(prev.model_id)), data, "PUT")
          : await api(models, data);
        if (id === model) selected = field(record(result).model_id ?? prev?.model_id);
      }
      await api("/api/profiles/" + encodeURIComponent(name), { ...profile, model: field(selected) }, "PUT");
      break;
    }
    case "nowledge-mem": {
      const api = call({ base: p.env.NMEM_API_URL || "http://127.0.0.1:14242" });
      const path = "/remote-llm/config";
      const state = record(await api(path));
      if (!state.providers) throw new Error("Unrecognized Mem service.");
      const prev = record(record(state.providers).miwu);
      await api(path, { enabled: true, provider: "miwu", provider_type: "magpie", model, api_base: v1, api_key: apiKey,
        temperature: prev.temperature ?? 0.7, max_tokens: prev.max_tokens ?? 8192, timeout: prev.timeout ?? 60 });
      break;
    }
    case "kun": {
      const info = record(readJson(join(p.from("KUN_DATA_DIR", p.h(".kun", "data")), "runtime.json")));
      const api = call({ base: field(info.baseUrl), token: field(info.runtimeToken) });
      const path = "/v1/model-connections";
      const state = record(await api(path));
      if (!Number.isInteger(state.revision)) throw new Error("Missing Kun revision.");
      const result = record(await api(path + "/connect", { expectedRevision: state.revision, id: "miwu", name: "miwu",
        kind: "http", authType: "api-key", baseUrl: v1, endpointFormat: "chat_completions", credential: apiKey,
        models: ids, selectedModel: model, probe: false, select: true }));
      if (!Number.isInteger(result.revision)) throw new Error("Invalid Kun response.");
      break;
    }
    case "hanako": {
      const dir = p.from("HANA_HOME", p.h(".hanako"));
      const info = record(readJson(join(dir, "server-info.json")));
      const agentDirs = subdirectories(join(dir, "agents"));
      const pref = record(readJson(join(dir, "user", "preferences.json"))).primaryAgent;
      const id = field(agentDirs.find(d => d === pref) || agentDirs[0]);
      const provider = record(setupFiles(agent, c)["provider-catalog.json"]).providers;
      const chat = { id: model, provider: "miwu" };
      if (info.port) {
        const api = call({ base: "http://127.0.0.1:" + Number(info.port), token: field(info.token) });
        field(record(await api("/api/server/identity")).serverId);
        await api("/api/config", { providers: provider }, "PUT");
        await api("/api/agents/" + encodeURIComponent(id) + "/config", { models: { chat } }, "PUT");
      } else {
        files.json(join(dir, "provider-catalog.json"), () => [[["providers", "miwu"], record(provider).miwu]], { catalogVersion: 2 });
        files.yaml(join(dir, "agents", id, "config.yaml"), "{}", () => [[["models", "chat"], chat]]);
        return { changed: files.commit() };
      }
      break;
    }
    case "avibe": {
      const dir = p.from("AVIBE_HOME", existsSync(p.h(".vibe_remote")) && !existsSync(p.h(".avibe")) ? p.h(".vibe_remote") : p.h(".avibe"));
      const info = p.win ? record(readJson(join(dir, "runtime", "control-ipc", "endpoint.json"))) : {};
      const api = call(p.win ? { base: "http://127.0.0.1:" + Number(info.port), token: field(info.bearer_token) } :
        socket(join(dir, "state", "dispatch.sock")));
      const rpc = async (operation: string, payload: Dict) => {
        const out = record(await api("/internal/model-hub", { operation, payload }));
        if (out.ok !== true) throw new Error("Avibe rejected provider.");
        return out.result;
      };
      const result = await rpc("list_sources", {});
      const sources = Array.isArray(result) ? result : list(record(result).sources);
      const existing = previous.source && sources.map(record).find(s => s.id === previous.source);
      if (existing && !fresh) return { source: previous.source, changed: false };
      if (existing) await rpc("delete_source", { source_id: previous.source });
      const created = record(await rpc("create_source", { source: { kind: "api_key", vendor: "custom", display_name: "miwu",
        base_url: v1, key: apiKey, protocol: "openai_chat", supply_channel: "hub", billing: "metered", save_unverified: true } }));
      return { source: field(record(created.source).id), changed: true };
    }
    default: return undefined;
  }
  return { changed: fresh };
}
