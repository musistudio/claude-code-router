import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyEdits, modify } from "jsonc-parser/lib/esm/main.js";
import type { AppConfig } from "@miwu/core/contracts/app";
import { agentToolsName, agentToolsPath, agentToolsServer } from "@miwu/core/mcp/agent-tools-config";
import { atomicWrite, checkPrivatePath, readJson, record } from "../catalog/managed/files";

const managedHeader = "X-Miwu-Managed";
const managedValue = "toolhub-v1";

// agy mcp add uses serverUrl, unlike Claude's url or Codex's TOML.
// Edit just our entry and retain user servers, comments and disabled state.
export function syncAntigravityTools(home: string, config?: AppConfig, token?: string) {
  const server = agentToolsServer(config, token, true);
  const file = path.join(home, ".gemini/config/mcp_config.json");
  if (!server && !existsSync(file)) return false;
  let raw: string;
  let prior: unknown;
  try {
    checkPrivatePath(home, file);
    raw = existsSync(file) ? readFileSync(file, "utf8") : "{}\n";
    if (!server && !raw.includes(managedHeader)) return false;
    prior = record(record(readJson(file)).mcpServers)[agentToolsName];
  } catch (error) {
    if (!server) return false;
    throw error;
  }
  if (prior != null) {
    const url = String(record(prior).serverUrl);
    if (record(record(prior).headers)[managedHeader] !== managedValue || !URL.canParse(url) ||
        new URL(url).pathname !== agentToolsPath || !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(new URL(url).hostname)) {
      if (server) throw new Error("The miwu-tools MCP name is already in use in Antigravity.");
      return false;
    }
  }
  const next = server && { ...record(prior), disabled: record(prior).disabled === true,
    headers: { ...server.headers, [managedHeader]: managedValue }, serverUrl: server.url };
  if (isDeepStrictEqual(prior, next)) return false;
  const edits = modify(raw, ["mcpServers", agentToolsName], next, { formattingOptions: { insertSpaces: true, tabSize: 2 } });
  atomicWrite(file, applyEdits(raw, edits));
  return true;
}
