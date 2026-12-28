import type { GatewayProviderProtocol } from "@miwu/core/contracts/app";
import { isRecord, readString } from "@miwu/core/agents/local-providers/shared";

// The only fields an adapter may pass on to the import planner. Do not copy
// arbitrary settings, headers, hooks, shell commands or login sessions.
export type ImportedConnection = {
  name: unknown;
  endpoints: { type: GatewayProviderProtocol; url: unknown; scope?: string }[];
  keys: { key: unknown; name?: unknown; scope?: string }[];
  models: unknown[];
};

export function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

const magpieProtocols: Record<string, GatewayProviderProtocol> = {
  chat: "openai_chat_completions",
  responses: "openai_responses",
  anthropic: "anthropic_messages",
  gemini: "gemini_generate_content"
};

export function magpieConnection(row: Record<string, unknown>): ImportedConnection | undefined {
  if (row.off || row.hidden || row.vertex || row.noModels) return;
  const endpoints = Object.entries(magpieProtocols)
    .filter(([scope]) => readString(row[scope]))
    .map(([scope, type]) => ({ type, url: row[scope], scope }))
    .sort((a, b) => Number(b.scope === row.baseAPI) - Number(a.scope === row.baseAPI));
  const accounts: Record<string, unknown>[] = [
    { key: row.key, name: row.keyName, protocol: row.keyProtocol, plan: row.keyPlan },
    ...(Array.isArray(row.keys) ? row.keys.map(record) : [])
  ];
  return {
    name: readString(row.name) || row.id,
    endpoints,
    // A region-specific plan can use a different host. Never guess its URL.
    keys: accounts.filter(account => !account.off && !account.plan)
      .map(account => ({ key: account.key, name: account.name, scope: readString(account.protocol) })),
    models: Array.isArray(row.models) ? row.models : []
  };
}
