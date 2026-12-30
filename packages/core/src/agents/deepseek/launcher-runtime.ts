export function deepseekLauncherRuntimeScript(): string {
  return String.raw`"use strict";
const { existsSync } = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const rawArgs = process.argv.slice(2);
const home = process.env.DSH_HOME || "";
const overlay = process.env.CCR_DEEPSEEK_PATCH_FILE || "";
const binary = process.env.CCR_REAL_DEEPSEEK_BIN || "dsh";
const shippedProfiles = new Set(["web", "headless", "acp", "sdk", "sdk-preset", "sdk-minimal", "cua-mcp"]);

let profile = "web";
let appArgs = rawArgs;
const first = rawArgs[0];
if (first !== undefined && (
  shippedProfiles.has(first) ||
  (!first.startsWith("-") && home && existsSync(path.join(home, "profiles", first)))
)) {
  profile = first;
  appArgs = rawArgs.slice(1);
}

const launchArgs = [profile, "--patch", overlay, ...appArgs];
// npm installs dsh as a .cmd shim on Windows. Preserve argument boundaries
// when cmd.exe resolves the shim via PATHEXT.
const WINDOWS_CMD_META_CHARS = /([()\][%!^"<>;&|, *?])/g;
function escapeWindowsCmdCommand(value) {
  return String(value).replace(WINDOWS_CMD_META_CHARS, "^$1");
}

function escapeWindowsCmdArgument(value) {
  let escaped = String(value);
  escaped = escaped.replace(/(?=(\\+?)?)\1"/g, "$1$1\\\"");
  escaped = escaped.replace(/(?=(\\+?)?)\1$/g, "$1$1");
  escaped = '"' + escaped + '"';
  return escaped.replace(WINDOWS_CMD_META_CHARS, "^$1");
}

const command = [escapeWindowsCmdCommand(binary), ...launchArgs.map(escapeWindowsCmdArgument)].join(" ");
const result = spawnSync(process.env.ComSpec || "cmd.exe",
  ["/d", "/v:off", "/s", "/c", '"' + command + '"'],
  { stdio: "inherit", windowsVerbatimArguments: true });
if (result.error) {
  process.stderr.write(String(result.error && result.error.message ? result.error.message : result.error) + "\n");
  process.exit(1);
}
if (result.signal) {
  process.kill(process.pid, result.signal);
}
process.exit(result.status === null ? 0 : result.status);
`;
}
