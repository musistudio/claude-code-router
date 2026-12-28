// Local compatibility check for docs/design/native-account-switching.zh.md.
// Never run login/logout, call a model, or read the user's credential files.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "miwu-native-probe-")));
const codex = process.argv[2] || "codex";
const fileStore = ["-c", 'cli_auth_credentials_store="file"'];

function directory(name) {
  const dir = path.join(root, name);
  mkdirSync(dir, { mode: 0o700 });
  return dir;
}

function options(extra) {
  const env = { HOME: root, USERPROFILE: root, PATH: process.env.PATH, LANG: "en_US.UTF-8",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", ...extra };
  for (const key of ["SystemRoot", "WINDIR", "PATHEXT", "COMSPEC"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return { cwd: root, windowsHide: true, env };
}

function run(binary, args, env, statuses = [0]) {
  const result = spawnSync(binary, args, { ...options(env), encoding: "utf8", timeout: 10000 });
  // Arbitrary CLI diagnostics may contain account details.
  if (!statuses.includes(result.status)) throw Error("CLI missing, timed out or incompatible");
  return result;
}

function checkClaude() {
  const a = directory("claude-a");
  const b = directory("claude-b");
  const global = directory(".claude");
  const env = { CLAUDE_CONFIG_DIR: b };
  const version = run("claude", ["--version"], env).stdout.trim();
  const help = run("claude", ["auth", "--help"], env).stdout;
  // Give the default home and A distinguishable identity metadata. Only A
  // has a dummy credential. Checking the reported directory alone misses
  // versions that resolve identity metadata before applying settings.env.
  const write = (dir, name, data) =>
    writeFileSync(path.join(dir, name), JSON.stringify(data), { mode: 0o600 });
  for (const [dir, id] of [[root, "original"], [a, "selected"]]) {
    write(dir, ".claude.json", { oauthAccount: {
      emailAddress: id + "@example.invalid", accountUuid: id, organizationUuid: "test-only"
    } });
  }
  write(a, ".credentials.json", { claudeAiOauth: {
    accessToken: "offline-only-dummy", expiresAt: 4102444800000,
    scopes: ["user:inference", "user:profile"], subscriptionType: "pro"
  } });
  function statusFor(dir, fromSettings) {
    write(global, "settings.json", fromSettings ? { env: { CLAUDE_CONFIG_DIR: dir } } : {});
    const env = { HTTPS_PROXY: "http://127.0.0.1:1" };
    if (!fromSettings) env.CLAUDE_CONFIG_DIR = dir;
    const result = run("claude", ["auth", "status", "--json"], env, [0, 1]);
    const status = JSON.parse(result.stdout);
    return { selectedHome: status.configDirectory === dir, loggedIn: status.loggedIn === true,
      identity: status.email === "selected@example.invalid" ? "selected" :
        status.email === "original@example.invalid" ? "original" : "unconfirmed",
      separateProjects: status.projectsDirectory === path.join(dir, "projects") };
  }
  return { version, authSwitchInHelp: /^\s+switch\b/m.test(help),
    settingsOnly: statusFor(a, true), environment: [a, b, a].map(dir => statusFor(dir, false)) };
}

async function listSessions(home, experimentalApi) {
  const child = spawn(codex, ["app-server", "--listen", "stdio://", ...fileStore], {
    ...options({ CODEX_HOME: home }), stdio: ["pipe", "pipe", "ignore"]
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
  const closed = new Promise(resolve => child.once("close", resolve));
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  const lines = createInterface({ input: child.stdout });
  const send = message => child.stdin.write(JSON.stringify(message) + "\n");
  try {
    send({ id: 1, method: "initialize", params: {
      clientInfo: { name: "miwu_native_probe", version: "1" }, capabilities: { experimentalApi }
    } });
    for await (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.error) return { experimentalApi, errorCode: msg.error.code };
      if (msg.id === 1) {
        if (realpathSync(msg.result.codexHome) !== home) throw Error("Unexpected Codex home");
        send({ method: "initialized" });
        send({ id: 2, method: "accountSession/list", params: { refreshWorkspaceMetadata: false } });
      } else if (msg.id === 2) {
        return { experimentalApi, empty: msg.result.sessions?.length === 0,
          supportsChatgptAccountSwitching: msg.result.supportsChatgptAccountSwitching === true };
      }
    }
    throw Error("No response");
  } finally {
    lines.close();
    child.stdin.end();
    child.kill();
    await closed;
    clearTimeout(timer);
  }
}

async function checkCodex() {
  const a = directory("codex-a");
  const b = directory("codex-b");
  const version = run(codex, ["--version"], { CODEX_HOME: b }).stdout.trim();
  writeFileSync(path.join(a, "auth.json"), JSON.stringify({
    OPENAI_API_KEY: "sk-synthetic-test-only"
  }), { mode: 0o600 });
  const sequence = [a, b, a].map(dir =>
    run(codex, [...fileStore, "login", "status"], { CODEX_HOME: dir }, [0, 1]).status);
  const sessions = [];
  for (const experimental of [false, true]) sessions.push(await listSessions(b, experimental));
  return { version, loginStatusExitCodes: sequence, sessions };
}

try {
  for (const [name, check] of Object.entries({ claude: checkClaude, codex: checkCodex })) {
    try {
      console.log(name, JSON.stringify(await check()));
    } catch {
      process.exitCode = 1;
      console.error(name, "Probe unavailable. Check CLI installation and version.");
    }
  }
} finally {
  rmSync(root, { force: true, recursive: true });
}
