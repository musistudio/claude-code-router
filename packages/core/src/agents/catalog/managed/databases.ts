import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ManagedAgent } from "../../../contracts/agent-catalog";
import { setupFiles, type ClientConnection } from "../../../contracts/agent-setup";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "../../../storage/sqlite-native";
import { ClientFiles, list, readJson, record, upsert } from "./files";
import type { Paths } from "./paths";

export function databasePath(agent: ManagedAgent, p: Paths) {
  switch (agent) {
    case "infinitary": return join(p.from("INFINITARY_USER_DATA_DIR", p.app("infinitary")), "firstmate.db");
    case "copilot-app": return join(p.from("COPILOT_HOME", p.h(".copilot")), "data.db");
    case "newmax": return join(p.from("NEWMAX_USER_DATA_DIR", p.h(".newmax")), "newmax.db");
    case "pi-desktop": {
      const location = record(readJson(p.app("PI-Desktop", "storage-location.json")));
      const data = record(location.roots).data;
      return join(p.from("PI_DESKTOP_DATA_DIR", typeof data === "string" && isAbsolute(data) ? data : p.h(".pi-desktop")), "pi.sqlite");
    }
    case "wox": {
      const file = p.h(".wox", ".userdata.location");
      const dir = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
      return join(isAbsolute(dir) ? dir : p.h(".wox", "wox-user"), "wox.db");
    }
  }
}

export function configureDatabase(agent: ManagedAgent, path: string, c: ClientConnection, files: ClientFiles, fresh: boolean) {
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error("Start the client once to initialize its database.");
  const db = createSqliteDatabase(path, { timeout: 1500 });
  try {
    return runSqliteTransaction(db, () => {
      switch (agent) {
        case "infinitary": {
          const row = db.prepare("SELECT value FROM settings WHERE key='custom-api-file'").get();
          const existing = row && record(JSON.parse(String(row.value))).path;
          const location = typeof existing === "string" && isAbsolute(existing) ? existing : join(files.journal, "..", "models.json");
          const models = record(setupFiles(agent, c)["models.json"]);
          files.json(location, () => [[["providers", "miwu"], record(models.providers).miwu]]);
          if (!existing) db.prepare("INSERT INTO settings (key,value) VALUES ('custom-api-file',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
            .run(JSON.stringify({ path: location }));
          return files.commit() || !existing;
        }
        case "copilot-app": return copilot(db, c);
        case "pi-desktop": return piDesktop(db, join(path, "..", "secrets"), c, files, fresh);
        case "newmax":
        case "wox": {
          const wox = agent === "wox";
          const table = wox ? "wox_settings" : "settings";
          const key = wox ? "AIProviders" : "app";
          const row = db.prepare("SELECT value FROM " + table + " WHERE key=?").get(key);
          const prev = row ? JSON.parse(String(row.value)) : undefined;
          const value = JSON.stringify(wox ? woxProviders(prev, c) : newmaxSettings(prev, c));
          if (row?.value === value) return false;
          db.prepare("INSERT INTO " + table + " (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
          return true;
        }
        default: throw new Error("Unknown client database.");
      }
    }, "immediate");
  } finally { db.close(); }
}

function woxProviders(old: unknown, c: ClientConnection) {
  // "magpie" is the wire protocol enum in Wox 2.4.9+. Alias distinguishes our instance.
  const ours = (row: Record<string, unknown>) => row.Name === "magpie" && row.Alias === "miwu";
  return upsert(old, [{ ...list(old).map(record).find(ours), Name: "magpie", Alias: "miwu", ApiKey: c.apiKey, Host: c.root + "/v1" }], ours);
}

function newmaxSettings(old: unknown, { root, apiKey, ids, model }: ClientConnection) {
  const doc = record(old);
  const id = "miwu-gateway";
  const providers = upsert(doc.providers, [{ id, name: "miwu", baseUrl: root, apiKey, apiKeys: [apiKey],
    apiKeyRotationEnabled: false, apiKeyField: "ANTHROPIC_AUTH_TOKEN", apiFormat: "anthropic",
    models: ids, enabledModels: ids.slice(0, 20), enabled: true, canDelete: true }], item => item.id === id);
  return { ...doc, providerId: id, model, providers, providerOrder: [...new Set([...list(doc.providerOrder), id])] };
}

function copilot(db: DatabaseSync, c: ClientConnection) {
  const prev = db.prepare("SELECT account_id, type, settings_json FROM model_providers WHERE id='miwu'").get();
  if (prev && (prev.account_id != null || prev.type !== "custom")) throw new Error("Provider ID is in use.");
  const data = prev ? record(JSON.parse(String(prev.settings_json))) : {};
  const settings = JSON.stringify({ ...data, baseUrl: c.root + "/v1", wireApi: "completions", authKind: "none",
    headersJson: JSON.stringify({ Authorization: "Bearer " + c.apiKey }) });
  const existing = db.prepare("SELECT model_id FROM provider_models WHERE provider_id='miwu' AND id LIKE 'miwu:%' ORDER BY model_id").all();
  if (prev?.settings_json === settings && JSON.stringify(existing.map(m => m.model_id)) === JSON.stringify([...c.ids].sort())) return false;
  db.prepare("INSERT INTO model_providers (id,name,type,settings_json) VALUES ('miwu','miwu','custom',?) ON CONFLICT(id) DO UPDATE SET settings_json=excluded.settings_json").run(settings);
  db.exec("DELETE FROM provider_models WHERE provider_id='miwu' AND id LIKE 'miwu:%'");
  const insert = db.prepare("INSERT INTO provider_models (id,provider_id,model_id,display_name,max_prompt_tokens,max_output_tokens,supported_reasoning_efforts,supports_vision) VALUES (?,'miwu',?,?,128000,8192,'[]',0)");
  for (const id of c.ids) insert.run("miwu:" + id, id, id);
  return true;
}

function piDesktop(db: DatabaseSync, dir: string, c: ClientConnection, files: ClientFiles, fresh: boolean) {
  const ref = "secret:provider:miwu:api_key";
  const path = join(dir, createHash("sha256").update(ref).digest("hex") + ".bin");
  const row = db.prepare("SELECT config_json, secret_ref, owner_plugin_id, base_url, default_model_id, enabled FROM providers WHERE id='miwu'").get();
  if (row && (row.owner_plugin_id != null || row.secret_ref !== ref)) throw new Error("Provider ID is in use.");
  const data = row ? record(JSON.parse(String(row.config_json))) : {};
  const old = list(data.models).map(record);
  const config = JSON.stringify({ ...data, models: c.ids.map(id => ({ id, alias: id, contextWindow: 128000, maxTokens: 8192,
    thinkingLevels: [], ...old.find(m => m.id === id) })) });
  const url = c.root + "/v1";
  if (!fresh && row && row.config_json === config && row.base_url === url && row.enabled && row.default_model_id === c.model && existsSync(path)) return false;
  const key = readFileSync(join(dir, ".machine-key"));
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const sealed = Buffer.concat([nonce, cipher.update(c.apiKey, "utf8"), cipher.final(), cipher.getAuthTag()]);
  const now = Date.now();
  db.prepare(`INSERT INTO providers (id, name, vendor_key, type, protocol, enabled, base_url, auth_kind, secret_ref, api_style, default_model_id, config_json, created_at, updated_at)
    VALUES ('miwu','miwu','custom','openai_compatible','openai_compatible',1,?,'api_key_and_base_url',?,'chat_completions',?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET enabled=1, base_url=excluded.base_url, default_model_id=excluded.default_model_id,
      config_json=excluded.config_json, updated_at=excluded.updated_at`).run(url, ref, c.model, config, now, now);
  db.prepare(`INSERT INTO secrets_meta (secret_ref,owner_kind,owner_id,kind,backend,updated_at)
    VALUES (?,'provider','miwu','api_key','file_fallback',?) ON CONFLICT(secret_ref) DO UPDATE SET updated_at=excluded.updated_at,backend=excluded.backend`).run(ref, now);
  files.bytes(path, Buffer.from(sealed.toString("base64")));
  files.commit();
  return true;
}
