import { readFileSync } from "node:fs";
import schemas, { type Schema } from "./input-schemas";

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function safeKey(key: string) {
  if (["__proto__", "constructor", "prototype"].includes(key) || !key) throw new Error("Invalid object key.");
  return key;
}

export function readJson(input: string): unknown {
  if (input === "-" && process.stdin.isTTY) throw new Error("Pipe JSON to stdin or use @file.");
  const text = input === "-" || input.startsWith("@") ? readFileSync(input === "-" ? 0 : input.slice(1), "utf8") : input;
  try {
    return JSON.parse(text, (key, value) => {
      if (key) safeKey(key);
      if (value === "[REDACTED]") throw new Error("Cannot save a masked credential. Patch the individual field instead.");
      return value;
    });
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Invalid JSON. Use inline JSON, @file or - for stdin.");
    throw error;
  }
}

export function readObject(input: string) {
  const value = readJson(input);
  if (!isObject(value)) throw new Error("Expected a JSON object.");
  return value;
}

export function mergePatch(target: unknown, patch: Record<string, unknown>): void {
  if (!isObject(target)) throw new Error("Expected an object to patch.");
  for (const [key, value] of Object.entries(patch)) {
    safeKey(key);
    if (isObject(value) && Object.hasOwn(target, key) && isObject(target[key])) mergePatch(target[key], value);
    else target[key] = value;
  }
}

export function inputSchema(type: string): Schema {
  if (["string", "number", "boolean"].includes(type)) return { type };
  if (!Object.hasOwn(schemas, type)) throw new Error("Unknown input type. See config schema.");
  return schemas[type];
}

function resolve(schema: Schema): Schema {
  return schema.$ref ? inputSchema(schema.$ref.slice("#/$defs/".length)) : schema;
}

export function describeInput(type: string) {
  const definitions: Record<string, Schema> = {};
  function visit(schema: Schema) {
    if (schema.$ref) {
      const name = schema.$ref.slice("#/$defs/".length);
      if (!Object.hasOwn(definitions, name)) {
        definitions[name] = inputSchema(name);
        visit(definitions[name]);
      }
    }
    for (const child of Object.values(schema.properties ?? {})) visit(child);
    if (schema.additionalProperties) visit(schema.additionalProperties);
    if (schema.items) visit(schema.items);
    schema.anyOf?.forEach(visit);
  }
  const root = inputSchema(type);
  visit(root);
  return { ...root, $defs: definitions };
}

// Matches the subset emitted by build/cli-schema.mjs. Validate the complete
// edited resource so a partial object can't silently wipe required settings.
export function validateInput(value: unknown, type: string, label = type) {
  check(value, inputSchema(type), label);
}

function check(value: unknown, input: Schema, label: string): void {
  const schema = resolve(input);
  if (schema.anyOf) {
    for (const choice of schema.anyOf) {
      try { check(value, choice, label); return; } catch { /* Try the next allowed shape. */ }
    }
    throw new Error(label + " does not match any allowed shape. Check the input schema.");
  }
  if (schema.enum && !schema.enum.includes(value)) throw new Error(label + " must be one of " + schema.enum.join(", ") + ".");
  if (schema.pattern && (typeof value !== "string" || !new RegExp(schema.pattern).test(value))) {
    throw new Error(label + " does not match its expected format.");
  }
  if (Object.hasOwn(schema, "const") && value !== schema.const) throw new Error(label + " must be " + JSON.stringify(schema.const) + ".");
  if (!schema.type) return;
  if (schema.type === "null" && value === null) return;
  if (schema.type === "object" && isObject(value)) {
    for (const field of schema.required ?? []) {
      if (!Object.hasOwn(value, field) || value[field] === undefined) throw new Error(label + "." + field + " is required.");
    }
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      const child = Object.hasOwn(schema.properties ?? {}, key) ? schema.properties![key] : schema.additionalProperties;
      if (!child) throw new Error("Unknown field " + label + "." + key + ".");
      check(item, child, label + "." + key);
    }
    return;
  }
  if (schema.type === "array" && Array.isArray(value)) {
    value.forEach((item, index) => check(item, schema.items!, label + "[" + index + "]"));
    return;
  }
  if (schema.type === "object" || typeof value !== schema.type || (typeof value === "number" && !Number.isFinite(value))) {
    throw new Error(label + " must be " + schema.type + ".");
  }
}

export function redact(value: unknown, field = ""): unknown {
  if (value == null || value === "") return value;
  const name = field.toLowerCase().replace(/[-_]/g, "");
  if (/^(?:key|apikey|authorization|proxyauthorization|setcookie|cookie|code|bearer|credential|generatedkey)$|(?:token|secret|password|privatekey|apikey)$/.test(name)) {
    return "[REDACTED]";
  }
  if (["env", "credentials", "headers", "headertemplates", "extraheaders", "requestheaders", "responseheaders", "integrationconfig"].includes(name) && isObject(value)) {
    return Object.fromEntries(Object.keys(value).map(key => [key, "[REDACTED]"]));
  }
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    // These are stable identifiers in model, provider-plugin and usage records.
    const identifier = key === "key" && ("match" in value || "providerName" in value || "requestCount" in value ||
      typeof item === "string" && /^(?:request|response)\./.test(item) && ("operation" in value || "value" in value));
    // Header patches may copy or delete credentials in trace metadata too.
    if ((key === "before" || key === "after") && value.scope === "headers") return [key, "[REDACTED]"];
    // A routing rewrite can itself set a secret header.
    if ((key === "value" || key === "match") && typeof value.key === "string" &&
        /^(?:request|response)\.headers?\./i.test(value.key)) return [key, "[REDACTED]"];
    return [key, redact(item, identifier ? "" : key)];
  }));
  if (typeof value === "string") {
    return value.replace(/(https?:\/\/)[^\s/@]+@/gi, "$1[REDACTED]@")
      .replace(/([?&][^=&#\s]+)=([^&#\s]+)/g, "$1=[REDACTED]")
      .replace(/\b(?:sk-[\w-]{6,}|mwshare_[a-f0-9]{24}|(?:miwun_|ccrn_|miwu_local_)[\w-]{43}|Bearer\s+[^\s"]+)/gi, "[REDACTED]");
  }
  return value;
}
