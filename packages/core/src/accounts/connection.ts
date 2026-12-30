import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import type { DirectCheck, SchedulerVendor } from "@miwu/core/contracts/app";
import { home } from "./account-home";
import { enrolled, vendorOf } from "./state";

type Fields = Record<string, unknown>;
const fields = (x: unknown): Fields => x && typeof x === "object" && !Array.isArray(x) ? x as Fields : {};
const claudeKeys = /^(?:ANTHROPIC_(?:BASE_URL|API_BASE_URL|AUTH_TOKEN|API_KEY|PROFILE|FEDERATION_RULE_ID|ORGANIZATION_ID|IDENTITY_TOKEN(?:_FILE)?|SERVICE_ACCOUNT_ID|WORKSPACE_ID|SCOPE|AWS_BASE_URL)|CLAUDE_AGENT_API_BASE_URL|CLAUDE_CODE_(?:OAUTH_TOKEN(?:_FILE_DESCRIPTOR)?|USE_(?:BEDROCK|VERTEX|FOUNDRY|GATEWAY|MANTLE|ANTHROPIC_AWS|ANTHROPIC_GOOGLE_CLOUD)|API_KEY_HELPER(?:_TTL_MS)?))$/i;
const codexKeys = /^(?:(?:CODEX|OPENAI)_(?:API_KEY|BASE_URL|API_BASE|ACCESS_TOKEN|AUTH_TOKEN|CHATGPT_BASE_URL|AUTH_FILE)|CHATGPT_BASE_URL|MIWU_CODEX_REMOTE_CLI_URL)$/i;
const configKeys = ["gateway", "openai_base_url", "chatgpt_base_url", "model_provider", "forced_login_method",
  "cli_auth_credentials_store", "config_file", "profile", "auth_mode"];

// Never execute config helpers. Only report the location category and conflicting
// key, never the value, a command-line argument, or a credential.
export function checkConnection(vendor: SchedulerVendor, id?: string, args: string[] = [],
  cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env, requireFileStore = false): DirectCheck {
  vendorOf(vendor);
  if (id !== undefined) enrolled(vendor, id);
  const claude = vendor === "claude-code";
  const key = claude ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  const sub = claude ? ".claude" : ".codex";
  const dir = id ? home(id) : path.resolve(cwd, env[key] || path.join(homedir(), sub));
  const errors = new Set<string>();
  const add = (from: string, name: string) => errors.add(from + " · " + name);
  const environment = (from: string, values: Fields) => {
    for (const [name, value] of Object.entries(values)) {
      if (!value) continue;
      if ((claude ? claudeKeys : codexKeys).test(name)) add(from, name);
      if (name === key && path.resolve(cwd, String(value)) !== dir) add(from, key);
    }
  };
  environment("env", env);
  const profiles = new Set<string>();
  const directories = new Set([path.resolve(cwd)]);
  const overrides: string[] = [];
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    const arg = args[i];
    const flag = arg.split("=")[0];
    if (claude) {
      if (["--settings", "--setting-sources", "--bare", "--remote", "--teleport"].includes(flag)) add("args", flag);
    } else {
      if (["--remote", "--remote-auth-token-env", "--cloud", "--oss", "--local-provider", "--config-profile"].includes(flag))
        add("args", flag);
      if (flag === "--profile" || /^-p/.test(arg)) {
        const name = arg === "-p" || arg === "--profile" ? args[++i] : arg.replace(/^(?:--profile=|-p=?)/, "");
        if (name && /^[\w-][\w.-]*$/.test(name)) profiles.add(name);
        else add("args", "--profile");
      }
      if (flag === "--config" || /^-c/.test(arg)) {
        const value = arg === "-c" || arg === "--config" ? args[++i] : arg.replace(/^(?:--config=|-c=?)/, "");
        overrides.push(value);
      }
      if (flag === "--cd" || /^-C/.test(arg)) {
        const value = arg === "-C" || arg === "--cd" ? args[++i] : arg.replace(/^(?:--cd=|-C=?)/, "");
        try {
          const target = realpathSync(path.resolve(cwd, value));
          if (!value || !statSync(target).isDirectory()) throw Error();
          directories.add(target);
        } catch { add("args", "--cd"); }
      }
    }
  }
  function inspect(from: string, obj: Fields, nested = false) {
    if (claude) {
      environment(from, fields(obj.env));
      if (obj.apiKeyHelper) add(from, "apiKeyHelper");
      if (obj.forceLoginGatewayUrl || (obj.forceLoginMethod && obj.forceLoginMethod !== "claudeai")) add(from, "forceLoginMethod");
    } else {
      for (const name of configKeys) {
        const value = obj[name];
        if (value === undefined || (name === "model_provider" && value === "openai") ||
            (name === "cli_auth_credentials_store" && ((!id && !requireFileStore) || value === "file")) ||
            (name === "forced_login_method" && value === "chatgpt")) continue;
        add(from, name);
      }
      if (fields(obj.model_providers).openai) add(from, "model_providers.openai");
      if (requireFileStore && fields(obj.model_providers).miwu_pool) add(from, "model_providers.miwu_pool");
      if (!nested) for (const profile of profiles)
        inspect(from, fields(fields(obj.profiles)[profile]), true);
    }
  }
  function file(from: string, name: string) {
    if (!existsSync(name)) return;
    try {
      const stat = statSync(name);
      if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw Error();
      const text = readFileSync(name, "utf8");
      const obj = claude ? JSON.parse(text) : parse(text);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw Error();
      inspect(from, obj);
    } catch { add(from, "unreadable_config"); }
  }
  for (const value of overrides) {
    try { inspect("args", parse(value)); }
    catch {
      // Codex also accepts unquoted literal strings for -c key=value.
      const literal = /^([\w.-]+)\s*=\s*([^\r\n]+)$/.exec(value);
      if (!literal) { add("args", "--config"); continue; }
      try { inspect("args", parse(literal[1] + "=" + JSON.stringify(literal[2]))); }
      catch { add("args", "--config"); }
    }
  }
  for (const name of profiles) file("profile", path.join(dir, name + ".config.toml"));
  file("user", path.join(dir, claude ? "settings.json" : "config.toml"));
  if (claude) {
    const system = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" :
      process.platform === "win32" ? path.join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode") : "/etc/claude-code";
    file("managed", path.join(system, "managed-settings.json"));
    const extra = path.join(system, "managed-settings.d");
    if (existsSync(extra)) for (const name of readdirSync(extra)) if (name.endsWith(".json")) file("managed", path.join(extra, name));
  } else {
    const system = process.platform === "win32" ? path.join(process.env.ProgramData || "C:\\ProgramData", "OpenAI", "Codex") : "/etc/codex";
    for (const name of ["config.toml", "requirements.toml", "managed_config.toml"]) file("managed", path.join(system, name));
  }
  // Consider enclosing project settings as well as the immediate directory.
  // Do not mistake the system user's dot-directory for an isolated project's.
  for (const start of directories) for (let current = start; current !== path.dirname(current); current = path.dirname(current)) {
    if (current === homedir()) break;
    const dot = path.join(current, sub);
    file("project", path.join(dot, claude ? "settings.json" : "config.toml"));
    if (claude) file("project", path.join(dot, "settings.local.json"));
    if (existsSync(path.join(current, ".git"))) break;
  }
  return { vendor, id, conflicts: [...errors] };
}

export function requireDirect(report: DirectCheck) {
  if (report.conflicts.length) throw Error("route_conflict · " + report.conflicts.join(", "));
}
