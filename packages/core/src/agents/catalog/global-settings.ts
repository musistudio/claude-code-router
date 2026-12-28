import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { globalCatalogHomes, hasGlobalCatalogHome } from "../../contracts/agent-catalog";
import { ClientFiles, list, record, upsert, type Dict } from "./managed/files";
import { clientPaths } from "./managed/paths";

type Client = keyof typeof globalCatalogHomes;
const piFiles = ["models.json", "settings.json"];
const filenames: Record<Client, string[]> = {
  antigravity: ["config.json"], qwen: ["settings.json"], copilot: ["providers.json", "settings.json"],
  droid: [".factory/settings.json"], openclaw: ["openclaw.json"],
  hermes: ["config.yaml"], crush: ["crush/crush.json"], nanobot: ["config.json"],
  muse: ["settings.json"], fx: ["settings.json"], grok: ["config.toml"], kimi: ["config.toml"], pi: piFiles,
  gemini: [".gemini/.env", ".gemini/settings.json"], "cc-haha": ["cc-haha/providers.json"],
  ante: ["catalog.json", "settings.json"], reasonix: [".env", "config.toml"],
  goose: ["custom_providers/miwu.json", "config.yaml"],
  cline: ["data/settings/models.json", "data/settings/providers.json"], vibe: ["config.toml"],
  omp: ["models.yml", "config.yml"], mimocode: ["config/mimocode.json"], deveco: ["deveco/deveco.json"],
  stepcode: ["models.json", "config.toml"], mothx: ["settings.json"], penguin: ["default_project/.project_config.toml"],
  omo: piFiles, "prime-agent": piFiles, mu: piFiles, feynman: piFiles.map(file => ".feynman/agent/" + file),
  qoder: ["settings.json"], "qoder-cn": ["settings.json"], kigi: ["config.toml"], miniq: ["settings.json"],
  paimon: ["config.json"], codebuddy: piFiles, jcode: ["config.toml"], bub: ["config.yml"],
  "minimax-code": ["config.yaml"], snow: ["profiles/miwu.json", "active-profile.json", "config.json"],
  morph: ["config.yaml"], atomcode: ["config.toml"]
};

const homeKeys: Partial<Record<Client, string>> = {
  qwen: "QWEN_HOME", copilot: "COPILOT_HOME", droid: "FACTORY_HOME_OVERRIDE", openclaw: "OPENCLAW_STATE_DIR",
  hermes: "HERMES_HOME", grok: "GROK_HOME", kimi: "KIMI_CODE_HOME", pi: "PI_CODING_AGENT_DIR",
  gemini: "GEMINI_CLI_HOME", "cc-haha": "CLAUDE_CONFIG_DIR", ante: "ANTE_HOME", reasonix: "REASONIX_HOME",
  cline: "CLINE_DIR", vibe: "VIBE_HOME", omp: "PI_CODING_AGENT_DIR", mothx: "MOTHX_DIR", penguin: "PENGUIN_HOME",
  omo: "OMO_CODING_AGENT_DIR", "prime-agent": "PRIME_AGENT_CODING_AGENT_DIR", mu: "MU_AGENT_DIR",
  feynman: "FEYNMAN_HOME", qoder: "QODER_CONFIG_DIR", "qoder-cn": "QODERCN_CONFIG_DIR", kigi: "KIGI_SHARE_DIR",
  miniq: "MINIQ_DATA_DIR", paimon: "PAIMON_CONFIG_HOME", codebuddy: "CODEBUDDY_CONFIG_DIR", jcode: "JCODE_HOME",
  bub: "BUB_HOME", "minimax-code": "MINIMAX_DATA_DIR", snow: "SNOW_CONFIG_DIR", atomcode: "ATOMCODE_HOME"
};

export function globalCatalogFiles(agent: string, p = clientPaths()) {
  if (!hasGlobalCatalogHome(agent)) return [];
  let base = p.h(globalCatalogHomes[agent]);
  if (agent === "kimi" && !existsSync(base) && existsSync(p.h(".kimi"))) base = p.h(".kimi");
  if (agent === "kimi") base = p.from("KIMI_SHARE_DIR", base);
  if (agent === "goose") base = p.win ? p.app("Block", "goose", "config") : join(p.config, "goose");
  if (agent === "miniq") {
    const parent = p.win ? p.local : p.h(".local", "share");
    base = p.pointer(join(parent, "miniq-data-dir.json"), "data_dir", join(parent, "miniq"));
  }
  if (p.win && (agent === "reasonix" || agent === "mothx")) base = p.app(agent);
  const key = homeKeys[agent];
  const dir = key ? p.from(key, base) : base;
  return filenames[agent].map(name => {
    const file = join(dir, name);
    switch (agent) {
      case "muse": return join(p.config, "muse", name);
      case "crush": return join(p.from("CRUSH_GLOBAL_CONFIG", join(p.config, "crush")), "crush.json");
      case "openclaw": return p.from("OPENCLAW_CONFIG_PATH", file);
      case "copilot": return name === "providers.json" ? p.from("COPILOT_PROVIDERS_CONFIG", file) : file;
      case "morph": return p.from("MISTER_MORPH_CONFIG", file);
      case "codebuddy": return name === "models.json" ? join(p.from("WORKBUDDY_CONFIG_DIR", dir), name) : file;
      case "cline": return join(p.from("CLINE_DATA_DIR", join(dir, "data")), name.slice(5));
      case "omp": return name === "config.yml" && !existsSync(file) && existsSync(join(dir, "config.yaml"))
        ? join(dir, "config.yaml") : file;
      case "mimocode":
      case "deveco": {
        const folder = agent === "deveco" ? p.from("DEVECO_CONFIG_DIR", join(p.config, agent))
          : p.env.MIMOCODE_HOME ? join(p.from("MIMOCODE_HOME", base), "config") : join(p.config, agent);
        const json = join(folder, agent + ".json");
        return existsSync(json + "c") ? json + "c" : json;
      }
      case "stepcode": {
        const root = p.from("STEP_CODING_AGENT_DIR", "");
        return join(root ? dirname(root) : p.from("STEPCODE_CONFIG_DIR", dir), name);
      }
      case "penguin": {
        const project = p.env.PENGUIN_PROJECT_ID || "default_project";
        if (!/^[\w.-]+$/.test(project) || project === "." || project === "..") throw new Error("Invalid Penguin project.");
        return join(dir, project, ".project_config.toml");
      }
      default: return file;
    }
  });
}

// Merge named records rather than replacing provider/model collections.
function changes(agent: string, current: unknown, patch: Dict, prefix: string[] = []): [string[], unknown][] {
  const result: [string[], unknown][] = [];
  for (const [key, value] of Object.entries(patch)) {
    const keys = [...prefix, key];
    const old = record(current)[key];
    if (Array.isArray(value) && key === "providerOrder") {
      result.push([keys, [...list(old).filter(id => id !== "miwu"), "miwu"]]);
    } else if (Array.isArray(value) && !prefix.length && ["providers", "models", "customModels"].includes(key) && agent !== "goose") {
      result.push([keys, upsert(old, value, row => {
        if (key === "customModels") return String(row.id).startsWith("custom:miwu/");
        if (key === "providers") return (agent === "cc-haha" ? row.id : row.name) === "miwu";
        return (agent === "codebuddy" ? row.vendor : row.provider) === "miwu";
      })]);
    } else if (value && typeof value === "object" && !Array.isArray(value) && key !== "miwu") {
      result.push(...changes(agent, old, record(value), keys));
    } else result.push([keys, value]);
  }
  return result;
}

function mergeToml(doc: Dict, edits: [string[], unknown][]) {
  for (const [keys, value] of edits) {
    let parent = doc;
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(parent, key)) Object.defineProperty(parent, key, { value: {}, enumerable: true, writable: true });
      parent = record(parent[key]);
    }
    Object.defineProperty(parent, keys.at(-1)!, { value, enumerable: true, writable: true, configurable: true });
  }
}

export function writeGlobalCatalogFiles(configDir: string, agent: string, settings: Dict, paths = clientPaths(), token = "", root = "") {
  if (!hasGlobalCatalogHome(agent)) throw new Error("Unsupported global client settings.");
  const files = new ClientFiles(join(configDir, "managed-clients", agent, "originals.json"));
  const targets = globalCatalogFiles(agent, paths);
  for (const [index, name] of filenames[agent].entries()) {
    const target = targets[index];
    if (name.endsWith(".env")) {
      if (!token || !root) throw new Error("Missing gateway credentials.");
      if (agent === "gemini") files.env(target, "GOOGLE_GEMINI_BASE_URL", root);
      files.env(target, agent === "gemini" ? "GEMINI_API_KEY" : "MIWU_API_KEY", token);
      continue;
    }
    let value = settings[name];
    if (agent === "snow") value = name === "active-profile.json" ? { activeProfile: "miwu" } : settings["config.json"];
    if (!value) throw new Error("Missing client settings.");
    const patch = typeof value === "string" ? parseToml(value) : record(value);
    const edit = (current: unknown) => changes(agent, current, patch);
    if (agent === "antigravity") {
      // Do not merge another gateway's headers, certificates or model source.
      files.ownedJson(target, { gateway: patch.gateway, models: patch.models });
    } else if (name.endsWith(".toml")) files.toml(target, doc => mergeToml(doc, edit(doc)));
    else if (/\.ya?ml$/.test(name)) files.yaml(target, "{}\n", edit);
    else if (agent === "codebuddy" && name === "models.json") {
      files.json(target, current => Array.isArray(current)
        ? [[[], upsert(current, list(patch.models), row => row.vendor === "miwu")]] : edit(current));
    } else files.json(target, edit);
  }
  return { path: targets[0], changed: files.commit() };
}
