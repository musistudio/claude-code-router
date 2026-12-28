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
  obsidian: managed("Obsidian", "Copilot → Custom Model → OpenAI Compatible"),
  "tuanjie-cowork": managed("Tuanjie Cowork", "~/.codely/settings.json → customModelProviders"),
  newmax: managed("NewMax", "NewMax → Providers", "Anthropic Messages", "newmax-ai"),
  popagent: managed("PopAgent", "PopAgent → Custom Provider", "OpenAI Chat", "popagent-ai"),
  "pi-desktop": managed("PI-Desktop", "PI-Desktop → Providers"),
  "pi-roam": managedCli("pi-roam", [], "Pi Roam", "Pi Roam → Pi → models.json"),
  liveagent: managed("LiveAgent", "~/.liveagent/config.json → providers", "OpenAI Chat", "k-brain"),
  raycast: managed("Raycast", "~/.config/raycast/ai/providers.yaml"),
  tinycast: managed("Tinycast", "Tinycast → AI Connections → OpenAI Compatible"),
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
  alma: managed("Alma", "Alma → Providers"),
  shelley: managedCli("shelley", ["serve"], "Shelley", "Shelley → Models · POST /api/custom-models"),
  cindy: managed("Cindy", "cindy://provider/import"),
  aionui: managed("AionUi", "aionui://add-provider"),
  cherrystudio: managed("Cherry Studio", "cherrystudio://providers/api-keys"),
  lody: managed("Lody", "lody://provider/import", "Anthropic Messages")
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
  return "CCR_" + agent.replaceAll("-", "_").toUpperCase() + "_BIN";
}
