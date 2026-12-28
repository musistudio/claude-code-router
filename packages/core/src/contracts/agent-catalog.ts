// Built-in clients from yetone/magpie's onMachineAll. Claude Code, Codex,
// Antigravity (including agy), Pi, Kimi, Grok, OpenCode, WorkBuddy and ZCode
// already have dedicated adapters. Keep their existing IDs and settings.
type Protocol = "OpenAI Chat" | "OpenAI Responses" | "Anthropic Messages" | "Gemini";

export type CatalogClient = {
  name: string;
  aliases: string[];
  surface: "cli" | "app";
  mode: "launch" | "managed";
  protocol: Protocol;
  target: string;
  command?: string;
  launchArgs?: string[];
};

function cli(name: string, command: string, protocol: Protocol = "OpenAI Chat", ...aliases: string[]): CatalogClient {
  return { name, command, aliases, surface: "cli", mode: "launch", protocol, target: command };
}

// Managed clients read their own settings or receive a provider via a local API.
function managed(name: string, target: string, protocol: Protocol = "OpenAI Chat", ...aliases: string[]) {
  return { name, aliases, surface: "app", mode: "managed", protocol, target } as const satisfies CatalogClient;
}

function managedCli(command: string, launchArgs: string[], ...params: Parameters<typeof managed>) {
  return { ...managed(...params), surface: "cli", command, launchArgs } as const satisfies CatalogClient;
}

export const agentCatalog = {
  "claude-desktop": { ...managed("Claude Desktop", "Claude", "Anthropic Messages", "claude-app"), mode: "launch" },
  "claude-science": cli("Claude Science", "claude-science", "Anthropic Messages", "operon"),
  "cc-haha": cli("cc-haha", "cc-haha", "Anthropic Messages"),
  gemini: cli("Gemini CLI", "gemini", "Gemini", "gemini-cli", "geminicli"),
  qwen: cli("Qwen Code", "qwen", "OpenAI Chat", "qwen-code", "qwen-cli"),
  copilot: cli("Copilot CLI", "copilot", "OpenAI Chat", "gh-copilot", "copilot-cli"),
  cline: cli("Cline", "cline"),
  droid: cli("Droid", "droid", "OpenAI Chat", "factory", "factory-droid"),
  openclaw: cli("OpenClaw", "openclaw"),
  hermes: cli("Hermes Agent", "hermes"),
  goose: cli("Goose", "goose"),
  crush: cli("Crush", "crush"),
  vibe: cli("Mistral Vibe", "vibe"),
  omp: cli("oh-my-pi", "omp"),
  mimocode: cli("MiMo Code", "mimo"),
  deveco: cli("DevEco Code", "deveco"),
  stepcode: cli("StepCode", "step"),
  mothx: cli("MothX", "mothx"),
  penguin: cli("PenguinHarness", "penguin", "OpenAI Responses"),
  omo: cli("OmO", "omo", "OpenAI Chat", "omo-ai"),
  "prime-agent": cli("Prime Agent", "prime-agent"),
  mu: cli("mu", "mu"),
  feynman: cli("Feynman", "feynman"),
  qoder: cli("Qoder", "qodercli"),
  "qoder-cn": cli("Qoder CN", "qoderclicn"),
  kigi: cli("Kigi", "kigi", "OpenAI Responses"),
  miniq: cli("miniQ", "miniq"),
  paimon: cli("Paimon", "paimon"),
  nanobot: cli("nanobot", "nanobot", "OpenAI Chat", "nanobot-ai"),
  codebuddy: cli("CodeBuddy", "codebuddy", "OpenAI Chat", "cbc"),
  jcode: cli("jcode", "jcode"),
  bub: cli("Bub", "bub"),
  "minimax-code": cli("MiniMax Code", "mcode", "Anthropic Messages"),
  snow: cli("Snow CLI", "snow", "OpenAI Chat", "snow-ai", "snow-app"),
  morph: cli("Mister Morph", "mistermorph", "OpenAI Responses"),
  dim: cli("Dim", "dima", "OpenAI Chat", "dimcode-alpha"),
  atomcode: cli("AtomCode", "atomcode"),
  ante: cli("Ante", "ante"),
  reasonix: cli("Reasonix Studio", "reasonix", "OpenAI Chat", "reasonix-studio"),
  fx: cli("fx", "fx"),
  muse: cli("Muse Code", "muse", "OpenAI Responses"),
  "cursor-local": managed("Cursor Private Inference", "CURSOR_PRIVATE_INFERENCE_CONFIG → private-inference.toml · CURSOR_LOCAL_AGENT_API_KEY"),
  zed: managed("Zed", "Zed → OpenAI Compatible · ~/.config/zed/settings.json"),
  vscode: managed("VS Code Chat", "Code/User/chatLanguageModels.json", "OpenAI Chat", "vs-code", "vscode-chat"),
  "vscode-insiders": managed("VS Code Insiders", "Code - Insiders/User/chatLanguageModels.json"),
  vscodium: managed("VSCodium Chat", "VSCodium/User/chatLanguageModels.json"),
  "zoo-code": managed("Zoo Code", "Zoo Code"),
  "copilot-jetbrains": managed("Copilot (JetBrains)", "~/.config/github-copilot/byok.json"),
  air: managed("JetBrains Air", "JetBrains/Air/acp.json → OpenCode ACP"),
  "air-ide": managed("Air (JetBrains IDEs)", "~/.jetbrains/acp.json → OpenCode ACP"),
  "copilot-app": managed("GitHub Copilot", "GitHub Copilot → Model Providers"),
  openchamber: managed("OpenChamber", "OpenCode → ~/.config/opencode/opencode.json → OpenChamber"),
  aside: managedCli("aside", [], "Aside", "~/.aside/u/0/models.json"),
  dsh: managedCli("dsh", [], "DeepSeek Harness", "dsh → Models → Add model provider", "OpenAI Chat", "deepseek-harness"),
  "dsh-desktop": managed("DSH Desktop", "DSH Desktop → Models → Add model provider"),
  "ds-bot": managed("DS Bot", "DS Bot → Models → Add model provider"),
  commandcode: managedCli("command-code", [], "Command Code", "~/.commandcode/providers.json", "OpenAI Chat", "cmd"),
  oi: managedCli("oi", [], "oi", "~/.config/oi/config.json → providers"),
  empryo: managedCli("empryo", [], "Empryo", "~/.empryo/config.json → providers", "OpenAI Chat", "soulforge"),
  astrbot: managedCli("astrbot", ["run"], "AstrBot", "AstrBot → provider_sources → openai_chat_completion"),
  qwenpaw: managedCli("qwenpaw", ["app"], "QwenPaw", "~/.qwenpaw.secret/providers/custom/miwu.json"),
  "grok-app": managed("Grok App", "Grok App → agent-home/config.toml"),
  "workbuddy-ai": managed("WorkBuddy AI", "~/.workbuddy-ai/models.json", "OpenAI Chat", "workbuddy-intl"),
  pencil: managed("Pencil", "~/.pencil/models.json", "OpenAI Responses", "pen.dev"),
  infinitary: managed("Infinitary", "Infinitary"),
  paseo: managed("Paseo", "~/.paseo/config.json", "Anthropic Messages", "getpaseo"),
  openpencil: managed("OpenPencil", "openpencil/settings.json → providers", "OpenAI Chat", "openpencil-desktop"),
  openbot: managed("OpenBot", "OpenBot → Custom Providers"),
  "craft-agents": managed("Craft Agents", "~/.craft-agent/config.json → pi_compat"),
  "tuanjie-cowork": managed("Tuanjie Cowork", "~/.codely/settings.json → customModelProviders"),
  newmax: managed("NewMax", "NewMax → Providers", "Anthropic Messages", "newmax-ai"),
  "pi-desktop": managed("PI-Desktop", "PI-Desktop → Providers"),
  "pi-roam": managedCli("pi-roam", [], "Pi Roam", "Pi Roam → Pi → models.json"),
  liveagent: managed("LiveAgent", "~/.liveagent/config.json → providers", "OpenAI Chat", "k-brain"),
  raycast: managed("Raycast", "~/.config/raycast/ai/providers.yaml"),
  wox: managed("Wox", "Wox → AI Providers"),
  juggler: managed("Juggler", "Juggler → accounts.json + credentials.json"),
  "nextai-translator": managed("NextAI Translator", "NextAI Translator → config.json → OpenAI"),
  deeptutor: managed("DeepTutor", "Open DeepTutor → Model Catalog"),
  kirocrew: managed("Kiro Crew", "Kiro Crew → ACP → OpenCode → ~/.config/opencode/opencode.json"),
  t3code: managed("T3 Code", "T3 Code → Providers → Claude Code", "Anthropic Messages"),
  orca: managed("Orca", "Orca → Claude Code → ~/.claude/settings.json", "Anthropic Messages"),
  openmausbot: managed("OpenMausBot", "~/.openmausbot/config.json → instances → Claude Code", "Anthropic Messages", "omb"),
  avibe: managedCli("vibe", ["start"], "Avibe", "Avibe → Models", "OpenAI Chat", "vibey", "avibe-os"),
  kun: managed("Kun", "Kun → Model Connections"),
  "nowledge-mem": managed("Nowledge Mem", "Nowledge Mem → Remote LLM"),
  hanako: managed("OpenHanako", "OpenHanako → Providers · v0.x ~/.hanako/provider-catalog.json", "OpenAI Chat", "hanaagent"),
  "open-code-review": managedCli("ocr", [], "Open Code Review", "~/.opencodereview/config.json", "OpenAI Chat", "ocr"),
  shelley: managedCli("shelley", ["serve"], "Shelley", "Shelley → Models · POST /api/custom-models"),
  cindy: managed("Cindy", "cindy://provider/import"),
  aionui: managed("AionUi", "aionui://add-provider"),
  cherrystudio: managed("Cherry Studio", "cherrystudio://providers/api-keys"),
} satisfies Record<string, CatalogClient>;

export type CatalogAgent = keyof typeof agentCatalog;
export type ManagedAgent = { [K in CatalogAgent]: typeof agentCatalog[K]["mode"] extends "managed" ? K : never }[CatalogAgent];
export type ManagedApp = { [K in ManagedAgent]: typeof agentCatalog[K]["surface"] extends "app" ? K : never }[ManagedAgent];
export function isManagedAgent(id: string): id is ManagedAgent {
  return catalogClient(id)?.mode === "managed";
}

export function isCatalogAgent(id: string): id is CatalogAgent {
  return Object.hasOwn(agentCatalog, id);
}

export function catalogClient(id: string): CatalogClient | undefined {
  return isCatalogAgent(id) ? agentCatalog[id] : undefined;
}

const entries = Object.entries<CatalogClient>(agentCatalog);
export const catalogLabels = Object.fromEntries(entries.map(([id, client]) => [id, client.name])) as Record<CatalogAgent, string>;

const normalize = (value: string) => value.trim().toLowerCase().replace(/[ ._-]+/g, "");
// A command name can overlap another agent ID (Avibe also runs "vibe").
// An exact catalog ID always wins over a command or display alias.
const aliases = new Map(entries.map(([id]) => [normalize(id), id as CatalogAgent] as const));
for (const [id, client] of entries) {
  for (const name of [client.name, client.command, ...client.aliases]) {
    if (name && !aliases.has(normalize(name))) aliases.set(normalize(name), id as CatalogAgent);
  }
}

export function catalogAgentId(value: string): CatalogAgent | undefined {
  return aliases.get(normalize(value));
}

export function catalogBinaryKey(agent: string) {
  return "MIWU_" + agent.replaceAll("-", "_").toUpperCase() + "_BIN";
}

// These editors accept a private user-data directory, including extension settings.
export function supportsPrivateEditorData(agent: string) {
  return ["vscode", "vscode-insiders", "vscodium", "zoo-code", "cursor-local"].includes(agent);
}

// Only opt in when both the writer and the launcher use the same private root.
export const privateClientHomes = {
  cindy: "HOME", "nowledge-mem": "NMEM_APP_CONFIG_DIR", aionui: "AIONUI_E2E_USER_DATA_DIR", cherrystudio: "HOME",
  air: "XDG_CONFIG_HOME", "copilot-jetbrains": "XDG_CONFIG_HOME", "air-ide": "HOME", "pi-roam": "HOME",
  openpencil: "HOME", "nextai-translator": "HOME", wox: "WOX_TEST_USER_DIR", orca: "ORCA_USER_DATA_PATH",
  dsh: "DSH_HOME", "ds-bot": "DS_BOT_HOME", astrbot: "ASTRBOT_ROOT",
  qwenpaw: "QWENPAW_WORKING_DIR", "grok-app": "GROK_APP_HOME", paseo: "PASEO_HOME",
  "craft-agents": "CRAFT_CONFIG_DIR", liveagent: "LIVEAGENT_HOME", juggler: "JUGGLER_CONFIG_DIR",
  t3code: "T3CODE_HOME", openmausbot: "OMB_DATA_DIR", newmax: "NEWMAX_USER_DATA_DIR",
  hanako: "HANA_HOME", avibe: "AVIBE_HOME", infinitary: "INFINITARY_USER_DATA_DIR",
  openchamber: "OPENCHAMBER_DATA_DIR", kirocrew: "KIROCREW_HOME", "copilot-app": "COPILOT_HOME",
  aside: "HOME", commandcode: "HOME", oi: "XDG_CONFIG_HOME", empryo: "HOME", "open-code-review": "HOME",
  pencil: "HOME", "workbuddy-ai": "HOME", "tuanjie-cowork": "HOME",
  "dsh-desktop": "DSH_HOME", openbot: "HOME", zed: "HOME", shelley: "XDG_CONFIG_HOME",
  kun: "KUN_DATA_DIR", "pi-desktop": "PI_DESKTOP_DATA_DIR", deeptutor: "OPEN_DEEPTUTOR_TEST_HOME"
} as const satisfies Partial<Record<ManagedAgent, string>>;

let agentHost = typeof process !== "undefined" && process.platform ||
  (typeof navigator === "undefined" ? "" : navigator.platform);

// Web clients must use the gateway host OS, which can differ from their browser.
export function setAgentHostPlatform(platform: string) {
  agentHost = platform;
}

export function privateHomeKey(agent: string, platform = agentHost): string | undefined {
  const mac = /^(darwin|mac)/i.test(platform);
  if (agent === "air" && !mac && !/^linux/i.test(platform)) return undefined;
  if (["cindy", "aionui", "cherrystudio", "nowledge-mem"].includes(agent) && !mac) return undefined;
  // Rust's config folder on Windows can ignore HOME and APPDATA.
  if (/^win/i.test(platform) && (agent === "openpencil" || agent === "nextai-translator")) return undefined;
  return Object.hasOwn(privateClientHomes, agent) ? privateClientHomes[agent as keyof typeof privateClientHomes] : undefined;
}

// Native configuration roots. Platform-specific and environment overrides
// are resolved by globalCatalogFiles for both preview and actual writes.
export const globalCatalogHomes = {
  antigravity: ".gemini/config", muse: ".config/muse", fx: ".fx", grok: ".grok", kimi: ".kimi-code", pi: ".pi/agent",
  gemini: ".", "cc-haha": ".claude", ante: ".ante", reasonix: ".reasonix", goose: ".config/goose",
  cline: ".cline", vibe: ".vibe", omp: ".omp/agent", mimocode: ".config/mimocode", deveco: ".config/deveco",
  stepcode: ".stepcode", mothx: ".mothx", penguin: ".penguin/data", omo: ".omo/agent",
  "prime-agent": ".prime/agent", mu: ".mu/agent", feynman: ".", qoder: ".qoder", "qoder-cn": ".qoder-cn",
  kigi: ".kigi", miniq: ".local/share/miniq", paimon: ".config/paimon", codebuddy: ".codebuddy",
  jcode: ".jcode", bub: ".bub", "minimax-code": ".minimax", snow: ".snow", morph: ".morph", atomcode: ".atomcode",
  qwen: ".qwen", copilot: ".copilot", droid: ".", openclaw: ".openclaw",
  hermes: ".hermes", crush: ".config", nanobot: ".nanobot"
} as const;

export function hasGlobalCatalogHome(agent: string): agent is keyof typeof globalCatalogHomes {
  return Object.prototype.hasOwnProperty.call(globalCatalogHomes, agent);
}

export function profileScopeSupport(agent: string) {
  const client = catalogClient(agent);
  if (client?.mode === "managed") return { miwu: supportsPrivateEditorData(agent) || !!privateHomeKey(agent), global: true };
  if (client) return { miwu: true, global: agent === "claude-desktop" || agent === "claude-science" || (agent === "dim" && /^(darwin|mac|linux)/i.test(agentHost)) || hasGlobalCatalogHome(agent) };
  return { miwu: true, global: agent !== "claude-design" };
}

export function catalogScope(agent: string, value?: unknown) {
  const support = profileScopeSupport(agent);
  if (value === "miwu") return "miwu"; // Never turn an explicit private launch into a global write.
  return !support.miwu || (support.global && value === "global") ? "global" : "miwu";
}
