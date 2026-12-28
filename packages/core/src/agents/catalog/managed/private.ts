import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { catalogClient, privateHomeKey, type ManagedAgent } from "../../../contracts/agent-catalog";
import { setupFiles, type ClientConnection } from "../../../contracts/agent-setup";
import { importDatabase } from "./mac-private";
import { configureService, localRequest } from "./api";
import { configureDatabase, databasePath } from "./databases";
import { localAddress, needsLocalAddress } from "./endpoint";
import { UnsafePrivatePathError, checkPrivatePath, ClientFiles, readJson, record } from "./files";
import { clientPaths } from "./paths";
import { configureFiles } from "./settings";

// Derive the client's environment and the writer's paths together. Never use
// process.env as a source of config locations for an isolated installation.
export function privateClientLaunch(agent: ManagedAgent, home: string) {
  const key = privateHomeKey(agent, process.platform);
  if (!key) throw new Error("This client requires shared settings.");
  const data = join(home, "data");
  const env: Record<string, string> = {
    HOME: data, USERPROFILE: data, XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "share"), XDG_STATE_HOME: join(home, "state"),
    XDG_CACHE_HOME: join(home, "cache"), APPDATA: join(home, "roaming"),
    LOCALAPPDATA: join(home, "local"), [key]: data
  };
  const args: string[] = [];
  if (agent === "cindy" || agent === "nowledge-mem" || agent === "aionui" || agent === "cherrystudio" || agent === "air") {
    env.TMPDIR = env.TEMP = env.TMP = join(home, "tmp");
    env.CFFIXED_USER_HOME = data;
  }
  if (agent === "air") {
    env.OPENCODE_CONFIG = join(process.platform === "darwin" ? join(data, "Library", "Application Support") : data,
      "JetBrains", "Air", "miwu-opencode.json");
    env.OPENCODE_CONFIG_DIR = join(home, "opencode");
  }
  if (agent === "aionui") {
    env.AIONUI_E2E_TEST = "1";
    env.AIONUI_CDP_PORT = "0";
  }
  if (agent === "nowledge-mem") {
    env.NMEM_APP_DATA_DIR = join(home, "mem-data");
    env.NMEM_APP_CACHE_DIR = join(home, "cache");
  }
  if (agent === "openchamber" || agent === "kirocrew") {
    env.OPENCODE_CONFIG_DIR = join(home, "config", "opencode");
    env.OPENCODE_CONFIG = join(env.OPENCODE_CONFIG_DIR, "opencode.json");
  }
  if (agent === "pi-roam") args.push("server", "--dir", data);
  if (agent === "wox") env.WOX_TEST_DATA_DIR = join(data, ".wox");
  if (agent === "orca") {
    env.ORCA_DEV_USER_DATA_PATH = data;
    env.CLAUDE_CONFIG_DIR = join(data, ".claude");
    env.CODEX_HOME = join(data, ".codex");
    env.ORCA_CLAUDE_USER_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
  }
  if (agent === "pi-desktop") env.PI_DESKTOP_AGENTS_DIR = join(home, "agents");
  if (agent === "shelley") env.SHELLEY_SOCKET = join(data, "shelley.sock");
  if (agent === "dsh-desktop") env.DSH_HOME = join(data, "harness");
  if (agent === "qwenpaw") env.QWENPAW_SECRET_DIR = join(home, "secret");
  if (agent === "ds-bot") env.DS_BOT_SHELL_DATA = join(home, "shell");
  if (agent === "grok-app") env.GROK_HOME = join(data, "agent-home");
  if (agent === "liveagent") env.K_BRAIN_HOME = data;
  if (agent === "zed") args.push("--user-data-dir", data);
  else if (["cindy", "cherrystudio", "aionui", "orca", "infinitary", "dsh-desktop", "openbot", "deeptutor"].includes(agent)) args.push("--user-data-dir=" + data);
  else if (catalogClient(agent)?.surface === "app" && !["nowledge-mem", "air", "copilot-jetbrains", "air-ide", "openpencil", "nextai-translator", "wox", "grok-app", "juggler", "liveagent", "openmausbot",
    "copilot-app", "tuanjie-cowork", "kirocrew"].includes(agent)) args.push("--user-data-dir=" + join(home, "shell"));
  // The IDE lock is keyed by the config and system paths. Set user.home
  // before JVM startup as well, since the ACP plugin resolves ~/.jetbrains.
  if (agent === "copilot-jetbrains" || agent === "air-ide" || agent === "air") {
    if (/["\r\n]/.test(home)) throw new Error("Invalid IDE profile path.");
    env.JAVA_TOOL_OPTIONS = (agent === "air" ? ["user.home"] : ["user.home", "idea.config.path", "idea.system.path", "idea.log.path", "idea.plugins.path"])
      .map(key => '"-D' + key + '=' + (key === "user.home" ? data : join(home, key)).replaceAll("\\", "/") + '"').join(" ");
  }
  return { env, args, cwd: agent === "astrbot" || agent === "shelley" ? data : undefined };
}

export async function installPrivateClient(agent: ManagedAgent, home: string, connection: ClientConnection) {
  const { env } = privateClientLaunch(agent, home);
  const paths = clientPaths(env.HOME, process.platform, env);
  if (agent === "dsh-desktop" || agent === "openbot") paths.app = (_app, ...parts) => join(env.HOME, ...parts);
  const files = new ClientFiles(join(home, "originals.json"), home);
  const data = join(home, "data");
  for (const [key, dir] of Object.entries(env)) {
    if (!["JAVA_TOOL_OPTIONS", "AIONUI_E2E_TEST", "AIONUI_CDP_PORT"].includes(key)) checkPrivatePath(home, dir);
  }
  for (const dir of ["shell", "idea.config.path", "idea.system.path", "idea.log.path", "idea.plugins.path"]) {
    checkPrivatePath(home, join(home, dir));
  }
  mkdirSync(data, { recursive: true, mode: 0o700 });
  if (env.TMPDIR) mkdirSync(env.TMPDIR, { recursive: true, mode: 0o700 });
  const importFile = importDatabase(agent, data);
  if (importFile) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) checkPrivatePath(home, importFile + suffix);
    if (agent === "cherrystudio") {
      const boot = join(data, ".cherrystudio", "boot-config.json");
      checkPrivatePath(home, boot);
      if (record(readJson(boot))["app.user_data_path"]) throw new UnsafePrivatePathError("A relocated profile cannot be isolated.");
    }
    if (agent === "aionui") {
      // A nonempty config directory also disables the legacy temp migration.
      const marker = join(data, "config", ".miwu-profile");
      checkPrivatePath(home, marker);
      if (!existsSync(marker)) files.bytes(marker, Buffer.alloc(0));
    }
    return { path: data, changed: files.commit(), awaitingApproval: true };
  }
  if (agent === "nowledge-mem") {
    // The built-in magpie transport accepts a keyless local base URL. Never
    // send profile configuration to the machine-wide HTTP service.
    const target = join(env.NMEM_APP_CONFIG_DIR, "remote_llm.json");
    const endpoint = localAddress(connection.root, agent, connection.apiKey);
    files.json(target, () => [
      [["enabled"], true], [["active_provider"], "magpie"],
      [["providers", "magpie"], { type: "magpie", model: connection.model,
        api_base: endpoint + "/v1", temperature: 0.7, max_tokens: 8192, timeout: 60 }]
    ]);
    return { path: target, changed: files.commit() };
  }
  const c = needsLocalAddress(agent)
    ? { ...connection, root: localAddress(connection.root, agent, connection.apiKey) } : connection;
  // Wox checks the explicit user directory before portable folders and location pointers.
  const db = agent === "wox" ? join(data, "wox.db") : databasePath(agent, paths);
  if (db) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) checkPrivatePath(home, db + suffix);
    if (agent === "pi-desktop") checkPrivatePath(home, join(data, "secrets", ".machine-key"));
    const changed = configureDatabase(agent, db, c, files, true);
    return { changed, path: db, awaitingApproval: agent === "infinitary" };
  }
  if (agent === "hanako" || agent === "avibe" || agent === "shelley" || agent === "kun") {
    // Only attach to a service discovered inside this profile. Never probe
    // a default port, and never reuse a stale server-info file for Hanako.
    const receipt = join(home, "connection.json");
    checkPrivatePath(home, receipt);
    if (agent === "kun") checkPrivatePath(home, join(data, "runtime.json"));
    const prior = record(readJson(receipt));
    const fingerprint = createHash("sha256").update(JSON.stringify(c)).digest("hex");
    const source = typeof prior.source === "string" ? prior.source : undefined;
    const socket = agent === "shelley" ? env.SHELLEY_SOCKET : join(data, "state", "dispatch.sock");
    checkPrivatePath(home, socket);
    const avibeTcp = agent === "avibe" && paths.win;
    const endpoint = join("runtime", "control-ipc", "endpoint.json");
    if (avibeTcp) checkPrivatePath(home, join(data, endpoint));
    if (!avibeTcp && (agent === "avibe" || agent === "shelley") && !lstatSync(socket, { throwIfNoEntry: false })?.isSocket()) {
      throw new Error("Waiting for the private client socket.");
    }
    const result = await configureService(agent, c, paths, files, async (target, method, path, body) => {
      if (agent === "kun" || avibeTcp) {
        if (!target.token || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(target.base)) throw new Error("Expected a private runtime.");
        const shared = clientPaths();
        if (avibeTcp) {
          for (const dir of [shared.h(".avibe"), shared.h(".vibe_remote"), shared.from("AVIBE_HOME", shared.h(".avibe"))]) {
            const runtime = record(readJson(join(dir, endpoint)));
            if (runtime.bearer_token === target.token || Number(runtime.port) === Number(new URL(target.base).port)) {
              throw new Error("Refusing a shared Avibe runtime.");
            }
          }
          return localRequest(target, method, path, body);
        }
        const fallback = shared.h(".kun", "data");
        for (const dir of new Set([fallback, shared.from("KUN_DATA_DIR", fallback)])) {
          const runtime = record(readJson(join(dir, "runtime.json")));
          if (runtime.runtimeToken === target.token || (typeof runtime.baseUrl === "string" &&
            new URL(runtime.baseUrl).port === new URL(target.base).port)) throw new Error("Refusing a shared Kun runtime.");
        }
      } else if (target.socketPath !== socket) throw new Error("Expected a private socket.");
      return localRequest(target, method, path, body);
    }, { source }, prior.fingerprint !== fingerprint, true);
    if (!result) throw new Error("No private service.");
    files.fields(receipt, { fingerprint, ...(result.source && { source: result.source }) });
    return { changed: files.commit() || result.changed, path: data };
  }
  if (agent === "astrbot" && !existsSync(join(data, ".astrbot"))) files.bytes(join(data, ".astrbot"), Buffer.alloc(0));
  if (agent === "pi-roam") {
    const target = join(data, "models.json");
    const models = record(setupFiles(agent, c)["models.json"]);
    files.json(target, () => [[["providers", "miwu"], record(models.providers).miwu]]);
    return { changed: files.commit(), path: target };
  }
  if (agent === "orca") {
    // Do not enumerate or update an existing Orca account, even in a reused profile.
    const target = join(env.CLAUDE_CONFIG_DIR, "settings.json");
    files.fields(target, { env: { ANTHROPIC_BASE_URL: c.root, ANTHROPIC_AUTH_TOKEN: c.apiKey, ANTHROPIC_MODEL: c.model }, model: c.model });
    return { changed: files.commit(), path: target };
  }
  const awaitingApproval = configureFiles(agent, c, files, paths, agent === "zed" ? join(data, "config") : undefined);
  if (!files.paths.length) throw new Error("No isolated settings.");
  return { changed: files.commit(), path: files.paths[0], awaitingApproval: Boolean(awaitingApproval) };
}
