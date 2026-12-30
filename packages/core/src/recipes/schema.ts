import type { Ajv, ValidateFunction } from "ajv";
import { PROFILE_AGENT_LABELS } from "@miwu/core/contracts/app";

// The public document is deliberately smaller than AppConfig. Every object is
// closed, including nested objects and dependency declarations.
const text = { type: "string", maxLength: 1024 };
const name = { ...text, minLength: 1, maxLength: 160, pattern: "^\\S(?:[^\\r\\n]*\\S)?$" };
const id = { ...name, pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$" };
const bool = { type: "boolean" };
const number = { type: "number", minimum: 0 };
const integer = { type: "integer", minimum: 1, maximum: 1_000_000_000 };
const choice = (...values: string[]) => ({ enum: values });
const list = (items: unknown, minItems = 0, maxItems = 128) => ({ type: "array", items, minItems, maxItems });
const map = (schema: unknown, propertyNames = name) => ({ type: "object", propertyNames, additionalProperties: schema, maxProperties: 512 });
const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false });
const ref = (key: string) => ({ $ref: "#/definitions/" + key });
const fallback = object({
  mode: choice("off", "retry", "model-chain"), models: list(name, 0, 12),
  retryCount: { type: "integer", minimum: 0, maximum: 5 }
}, ["mode", "models", "retryCount"]);
const rewrite = object({
  key: { ...name, pattern: "^request\\.body\\.(model|temperature|top_p|top_k|max_tokens|max_output_tokens|max_completion_tokens|frequency_penalty|presence_penalty|stop|reasoning_effort|reasoning\\.effort|thinking\\.budget_tokens)$" },
  match: text, value: text, operation: choice("set", "delete", "array-append", "array-prepend", "array-remove", "array-replace")
}, ["key"]);
const rule = object({
  id, name, enabled: bool, type: choice("condition", "model-prefix"), pattern: name,
  condition: object({
    left: { ...name, pattern: "^(request\\.body\\.[a-zA-Z0-9_.-]+|request\\.headers?\\.(user-agent|content-type)|request\\.(tokenCount|token_count|method|url))$" },
    operator: choice("==", "!=", ">", ">=", "<", "<=", "contains", "contains-deep", "not-contains", "starts-with"),
    right: text
  }, ["left", "operator", "right"]),
  rewrites: list(rewrite, 1, 24), rewrite, target: name, fallback
}, ["id", "name", "type"]);
const meter = object({
  id, label: name, kind: choice("balance", "subscription", "quota", "time_window", "tokens", "requests"),
  unit: name, window: name, remaining: name, limit: name, resetAt: name, used: name
}, ["id", "label"]);
const auth = choice("none", "provider-api-key", "provider-api-key-raw");
const connector = { oneOf: [
  object({ id, type: { const: "standard" }, endpoint: name, endpoints: list(name, 1, 8), auth }, ["type"]),
  object({ id, type: { const: "http-json" }, endpoint: name, auth, method: { const: "GET" },
    mapping: object({ meters: list(meter, 1, 20) }, ["meters"]) }, ["type", "endpoint", "mapping"]),
  object({ id, type: { const: "local-estimate" }, windows: list(object({
    id, label: name, window: name, limit: number, unit: choice("tokens", "requests", "hours")
  }, ["id", "label", "window", "limit", "unit"]), 1, 10) }, ["type", "windows"])
]};
const protocols = ["openai_chat_completions", "openai_responses", "anthropic_messages", "gemini_generate_content", "gemini_interactions"];
const metadata = object({
  contextWindow: integer, maxContextWindow: integer, maxOutputTokens: integer, contextWindowPinned: bool,
  defaultReasoningLevel: { anyOf: [name, { type: "null" }] }, supportsFastMode: bool,
  forwardThinkingParameters: bool, supportsDeferredTools: bool, reasoningRequired: bool, supportsReasoningSummaries: bool,
  capabilities: object({ imageInput: bool, webSearch: bool }),
  pricing: object(Object.fromEntries(["input", "output", "cacheRead", "cacheWrite", "cacheWrite1h", "cacheWrite5m"]
    .map(key => [key + "UsdPerMillionTokens", number])))
});
const tuning = object({ temperature: number, top_p: number, top_k: integer, max_tokens: integer, reasoning_effort: name });
const provider = object({
  name, baseUrl: name, models: list(name, 1, 512), type: choice(...protocols),
  modelDescriptions: map(text), modelDisplayNames: map(name), modelMetadata: map(metadata),
  capabilities: list(object({
    baseUrl: name, type: choice(...protocols, "openai_image_generations", "openai_video_generations", "xai_video_generations"),
    models: list(name), source: choice("detected", "preset"), endpoint: name
  }, ["baseUrl", "type"])),
  forwardThinkingParameters: bool, supportsDeferredTools: bool,
  extraBody: { anyOf: [tuning, map(tuning)] },
  extraHeaders: object({ "X-Team": name, "HTTP-Referer": name, "X-Title": name, "anthropic-version": name }),
  account: object({ enabled: bool, connectors: list(connector, 1, 10) }, ["connectors"])
}, ["name", "models", "baseUrl"]);
const instruction = { ...text, maxLength: 16384 };
const virtual = object({
  id, key: name, displayName: name, description: text, enabled: bool,
  baseModel: object({ mode: choice("fixed", "request", "strip_prefix", "strip_suffix"), fixedModel: name }, ["mode"]),
  match: object({ exactAliases: list(name), prefixes: list(name), suffixes: list(name) }, ["exactAliases", "prefixes", "suffixes"]),
  execution: object({ clientToolsPolicy: choice("allow", "deny"), mode: choice("decorate_only", "tool_loop"),
    streamMode: choice("buffered", "optimistic"), matchMultimodal: bool, matchWebSearch: bool }, ["mode", "clientToolsPolicy", "streamMode"]),
  materialization: object({ enabled: bool, includeInGatewayModels: bool, descriptionTemplate: text, displayNameTemplate: text }, ["enabled", "includeInGatewayModels"]),
  instructions: object({ prepend: instruction, append: instruction, replace: instruction }),
  tools: list(object({ name, visibility: choice("client", "internal"), description: text }, ["name", "visibility"]), 0, 32)
}, ["id", "key", "displayName", "baseModel", "match", "execution", "materialization", "tools"]);
const definitions = {
  provider, "virtual-model": virtual, rule,
  routing: object({ rules: list(ref("rule")), fallback }, ["rules"]),
  profile: object({
    id, name, agent: choice(...Object.keys(PROFILE_AGENT_LABELS)), model: name,
    availableModels: list(name), routing: object({ enabled: bool, rules: list(ref("rule")) }, ["enabled", "rules"]),
    providers: list(ref("provider"), 0, 8), virtualModels: list(ref("virtual-model"), 0, 8)
  }, ["id", "name", "agent", "model"])
};
export const recipeKinds = ["provider", "routing", "virtual-model", "profile"] as const;
export const recipeSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  definitions,
  oneOf: recipeKinds.map(kind => ref(kind + "Document"))
};
for (const kind of recipeKinds) {
  Object.assign(definitions, { [kind + "Document"]: object({
    schemaVersion: { const: 1 }, kind: { const: kind }, id, name, version: name, description: text,
    inputs: map(object({ type: choice("model", "tool"), title: name }, ["type", "title"]), id),
    spec: ref(kind)
  }, ["schemaVersion", "kind", "id", "name", "version", "spec"]) });
}

let ajv: Ajv | undefined;
export function validateDocument(value: unknown, kind: string) {
  if (!recipeKinds.some(k => k === kind)) throw new Error("Unknown recipe kind.");
  if (!ajv) {
    const { Ajv }: typeof import("ajv") = require("ajv");
    ajv = new Ajv({ ownProperties: true, inlineRefs: false });
    ajv.addSchema(recipeSchema, "urn:miwu:recipe");
  }
  const validate = ajv.getSchema("urn:miwu:recipe#/definitions/" + kind + "Document") as ValidateFunction;
  if (!validate(value)) {
    const error = validate.errors?.[0];
    throw new Error("Recipe " + (error?.instancePath || "/") + " " + error?.message +
      (error?.params.additionalProperty ? " (" + error.params.additionalProperty + ")" : ""));
  }
}
