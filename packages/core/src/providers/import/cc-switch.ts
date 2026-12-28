import { parse as parseToml } from "smol-toml";
import { createSqliteDatabase } from "@miwu/core/storage/sqlite-native";
import type { GatewayProviderProtocol } from "@miwu/core/contracts/app";
import { readString } from "@miwu/core/agents/local-providers/shared";
import { record, type ImportedConnection } from "./sources";

type Row = Record<string, unknown>;

export function ccSwitchDatabase(file: string): Row[] {
  const db = createSqliteDatabase(file, { readOnly: true, timeout: 500 });
  try {
    db.exec("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON");
    const table = db.prepare("SELECT type FROM pragma_table_list WHERE schema = 'main' AND name = 'providers'").get();
    if (table?.type !== "table") throw new Error("Missing providers table");
    const hasMeta = db.prepare("PRAGMA table_info(providers)").all().some(column => column.name === "meta");
    const query = db.prepare("SELECT app_type, name, settings_config" + (hasMeta ? ", meta" : "") + " FROM providers ORDER BY rowid");
    const rows: Row[] = [];
    let bytes = 0;
    for (const row of query.iterate()) {
      for (const value of Object.values(row)) {
        if (typeof value === "string") bytes += Buffer.byteLength(value);
      }
      if (rows.length >= 10_000 || bytes > 32 * 1024 * 1024) throw new Error("Provider data too large");
      rows.push(row);
    }
    return rows;
  } finally {
    db.close();
  }
}

// CC Switch exports INSERTs with named columns and one or more rows of literals.
// Never submit a backup to SQLite. Even an unrelated table could contain SQL.
export function ccSwitchBackup(sql: string): Row[] {
  const insert = /^INSERT INTO "?providers"? \(([^()\r\n]+)\) VALUES /gim;
  const value = /\s*(?:'((?:[^']|'')*)'|NULL|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([,)])/iy;
  const rows: Row[] = [];
  for (const match of sql.matchAll(insert)) {
    const columns = match[1].split(",").map(c => c.trim().replace(/^"|"$/g, ""));
    if (!columns.includes("settings_config") || !columns.includes("app_type")) continue;
    let position = match.index! + match[0].length;
    do {
      if (sql[position++] !== "(") throw new Error("Invalid row");
      const row: Row = {};
      for (const [i, column] of columns.entries()) {
        value.lastIndex = position;
        const field = value.exec(sql);
        if (!field || field[2] !== (i === columns.length - 1 ? ")" : ",")) throw new Error("Invalid field");
        if (["app_type", "name", "settings_config", "meta"].includes(column)) {
          row[column] = field[1]?.replace(/''/g, "'");
        }
        position = value.lastIndex;
      }
      rows.push(row);
    } while (sql[position++] === ",");
    if (sql[position - 1] !== ";") throw new Error("Incomplete INSERT");
  }
  if (!rows.length) throw new Error("No provider rows");
  return rows;
}

export function ccSwitchJson(input: Row): Row[] {
  if (Array.isArray(input.providers)) return input.providers.map(record);
  const rows: Row[] = [];
  for (const [app_type, app] of Object.entries(record(input.apps ?? input))) {
    for (const provider of Object.values(record(record(app).providers))) {
      rows.push({ ...record(provider), app_type });
    }
  }
  if (!rows.length) throw new Error("No provider rows");
  return rows;
}

function jsonObject(value: unknown) {
  return record(typeof value === "string" && value.trim() ? JSON.parse(value) : value);
}

function wire(value: unknown, fallback: GatewayProviderProtocol): GatewayProviderProtocol | undefined {
  switch (readString(value)?.toLowerCase().replaceAll("-", "_")) {
    case undefined: return fallback;
    case "anthropic": case "messages": case "anthropic_messages": return "anthropic_messages";
    case "chat": case "chat_completions": case "openai_chat": case "openai_chat_completions": return "openai_chat_completions";
    case "responses": case "openai_responses": return "openai_responses";
    case "gemini": case "gemini_generate_content": return "gemini_generate_content";
  }
}

export function ccSwitchConnection(row: Row): ImportedConnection | undefined {
  const settings = jsonObject(row.settings_config ?? row.settingsConfig);
  const meta = jsonObject(row.meta);
  if (record(meta.authBinding).source === "managed_account" ||
    ["github_copilot", "codex_oauth", "xai_oauth"].includes(readString(meta.providerType) ?? "")) return;
  const env = record(settings.env);
  function connection(type: GatewayProviderProtocol | undefined, url: unknown, key: unknown, models: unknown[]) {
    if (type) return { name: row.name, endpoints: [{ type, url }], keys: [{ key }], models };
  }

  switch (row.app_type ?? row.appType) {
    case "claude":
    case "claude-desktop":
    case "claude_desktop":
    case "claudeDesktop": {
      const token = readString(env.ANTHROPIC_AUTH_TOKEN);
      const key = readString(env.ANTHROPIC_API_KEY);
      return connection(wire(meta.apiFormat, "anthropic_messages"), env.ANTHROPIC_BASE_URL,
        meta.apiKeyField === "ANTHROPIC_API_KEY" ? key || token : token || key,
        [env.ANTHROPIC_MODEL, env.ANTHROPIC_DEFAULT_SONNET_MODEL, env.ANTHROPIC_DEFAULT_OPUS_MODEL,
          env.ANTHROPIC_DEFAULT_HAIKU_MODEL, env.ANTHROPIC_SMALL_FAST_MODEL, env.CLAUDE_CODE_SUBAGENT_MODEL]);
    }
    case "codex": {
      const config = record(typeof settings.config === "string" ? parseToml(settings.config) : settings.config);
      const active = readString(config.model_provider);
      const target = active ? record(record(config.model_providers)[active]) : {};
      // Never pair the active key with another model_providers table.
      const key = readString(record(settings.auth).OPENAI_API_KEY) ||
        readString(target.experimental_bearer_token) || config.experimental_bearer_token;
      return connection(wire(target.wire_api ?? config.wire_api, "openai_responses"),
        target.base_url ?? config.base_url, key, [config.model, config.review_model]);
    }
    case "gemini":
    case "agy":
      return connection("gemini_generate_content", env.GOOGLE_GEMINI_BASE_URL,
        readString(env.GEMINI_API_KEY) || env.GOOGLE_API_KEY, [env.GEMINI_MODEL]);
    case "opencode":
    case "zcode": {
      const options = record(settings.options);
      const type = settings.npm === "@ai-sdk/anthropic" ? "anthropic_messages"
        : settings.npm === "@ai-sdk/google" ? "gemini_generate_content"
        : settings.npm === "@ai-sdk/openai" ? "openai_responses"
        : "openai_chat_completions";
      return connection(type, options.baseURL, options.apiKey, Object.keys(record(settings.models)));
    }
  }
}
