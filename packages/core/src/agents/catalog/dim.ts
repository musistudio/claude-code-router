import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import type { ClientConnection } from "../../contracts/agent-setup";
import { localAddress } from "./managed/endpoint";
import { type Dict, list, record } from "./managed/files";
import { clientPaths } from "./managed/paths";

export function dimSocket(paths = clientPaths()) {
  return join(paths.from("DIMCODE_HOME", paths.h(".dimcode-alpha")), "rust", "daemon.sock");
}

// Use the daemon's provider API. Never edit Dim's live SQLite store or
// take over an existing account. A different endpoint gets its own UUID.
export async function configureDim(c: ClientConnection, path = dimSocket()) {
  const stat = lstatSync(path);
  if (!stat.isSocket() || stat.uid !== process.getuid?.()) throw new Error("Expected the user's Dim socket.");
  const baseUrl = localAddress(c.root, "dim", c.apiKey) + "/v1";
  const hash = createHash("sha256").update(baseUrl).digest("hex");
  const providerId = [hash.slice(0, 8), hash.slice(8, 12), "4" + hash.slice(13, 16),
    "a" + hash.slice(17, 20), hash.slice(20, 32)].join("-");
  const socket = createConnection(path);
  const timer = setTimeout(() => socket.destroy(new Error("Dim timed out.")), 8000);
  socket.setEncoding("utf8");
  const chunks = socket[Symbol.asyncIterator]();
  let pending = "";
  let id = 0;
  async function rpc(method: string, params: Dict) {
    socket.write(JSON.stringify({ jsonrpc: "2.0", method, params, id: ++id }) + "\n");
    while (true) {
      const end = pending.indexOf("\n");
      if (end < 0) {
        const next = await chunks.next();
        if (next.done || pending.length > 8 * 1024 * 1024) throw new Error("Invalid Dim reply.");
        pending += next.value;
        continue;
      }
      const reply = record(JSON.parse(pending.slice(0, end)));
      pending = pending.slice(end + 1);
      if (reply.id !== id) continue;
      if (reply.error) {
        if (method === "provider.management" && record(record(reply.error).data).appError === "provider_not_found") return {};
        throw new Error("Dim rejected " + method);
      }
      return record(reply.result);
    }
  }
  try {
    const hello = await rpc("hello", { protocolVersion: 4, clientKind: "other", clientName: "miwu" });
    if (hello.protocolVersion !== 4) throw new Error("Unsupported Dim daemon.");
    const state = await rpc("provider.management", { providerId });
    const existing = list(state.providers).map(record).find(p => p.providerId === providerId);
    const model = (modelId: string) => ({ modelId, displayName: modelId, status: "active",
      capabilities: { modalities: ["text"], toolCalling: true, streaming: true, contextWindow: 128000, maxOutputTokens: 8192 } });
    let changed = false;
    if (!existing) {
      await rpc("provider.create", { providerId, displayName: "miwu", enabled: true,
        connection: { driverKind: "openai-compatible", baseUrl, auth: { type: "anonymous" } }, models: c.ids.map(model) });
      changed = true;
    } else {
      if (record(existing.connection).baseUrl !== baseUrl || !existing.enabled) throw new Error("Dim provider was edited.");
      const catalog = await rpc("provider.catalog", { providerId });
      if (!list(catalog.models).map(record).some(m => (m.id ?? m.modelId) === c.model)) {
        if (!Number.isInteger(catalog.version)) throw new Error("Missing Dim catalog version.");
        await rpc("provider.models.create", { providerId, expectedVersion: catalog.version, model: model(c.model) });
        changed = true;
      }
    }
    const selection = record((await rpc("provider.selection", {})).selection);
    if (selection.provider_id !== providerId || selection.model_id !== c.model) {
      if (selection.provider_id && !Number.isInteger(selection.version)) throw new Error("Missing Dim selection version.");
      await rpc("provider.select", { providerId, modelId: c.model, expectedVersion: selection.version });
      changed = true;
    }
    return { path, changed };
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}
