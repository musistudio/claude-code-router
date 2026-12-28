import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { CONFIGDIR } from "@miwu/core/config/constants";

const start = "# >>> MIWU native accounts >>>";
const end = "# <<< MIWU native accounts <<<";

function runtime(fish: boolean) {
  const desktop = process.env.MIWU_CLI_COMMAND_NAME;
  const installed = desktop && /^[\w.-]+$/.test(desktop) && path.join(CONFIGDIR, "bin", desktop);
  const args = installed && existsSync(installed) ? [installed] : [process.execPath, "--disable-warning=ExperimentalWarning", path.resolve(process.argv[1])];
  return args.map(value => {
    if (/[\r\n]/.test(value)) throw Error("Invalid CLI path");
    return "'" + (fish ? value.replaceAll("\\", "\\\\").replaceAll("'", "\\'") : value.replaceAll("'", "'\\''")) + "'";
  }).join(" ");
}

export function accountShell(argv: string[]) {
  const action = argv[0] || "status";
  const args = argv.slice(1).filter(arg => arg !== "--confirm");
  const shell = args[0] || path.basename(process.env.SHELL || "");
  if (args.length > 1 || !["bash", "zsh", "fish"].includes(shell) || !["status", "init", "install", "remove"].includes(action))
    throw Error("Usage: account shell [status|init|install|remove] [zsh|bash|fish] [--confirm]");
  const fish = shell === "fish";
  const rc = fish ? path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "fish", "conf.d", "miwu-native-accounts.fish") :
    shell === "zsh" ? path.join(process.env.ZDOTDIR || homedir(), ".zshrc") : path.join(homedir(), ".bashrc");
  const command = runtime(fish);
  const lines = ["claude", "codex"].flatMap(name => {
    if (fish) return [
      "if status is-interactive; and not functions -q " + name + "; and not abbr --query " + name,
      "  function " + name,
      "    " + command + " account run " + name + " -- $argv",
      "  end",
      "end"
    ];
    // Existing aliases and functions (including ones sourced by rc files)
    // keep precedence. Positional arguments never become shell source.
    return [
      "if [[ $- == *i* ]] && ! alias " + name + " >/dev/null 2>&1 && ! typeset -f " + name + " >/dev/null 2>&1; then",
      "  function " + name + " { " + command + " account run " + name + ' -- "$@"; }',
      "fi"
    ];
  });
  const block = [start, ...lines, end].join("\n");
  if (action === "init") { console.log(block); return; }
  const stat = existsSync(rc) ? lstatSync(rc) : undefined;
  if (stat && (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid())))
    throw Error("Shell config is not a local, user-owned regular file");
  const before = stat ? readFileSync(rc, "utf8") : "";
  const i = before.indexOf(start);
  const j = before.indexOf(end);
  if ((i < 0) !== (j < 0) || j < i || i !== before.lastIndexOf(start) || j !== before.lastIndexOf(end))
    throw Error("Ambiguous MIWU block. Inspect " + rc);
  const without = i < 0 ? before : before.slice(0, i) + before.slice(j + end.length).replace(/^\n/, "");
  const conflicts = without.split("\n").some(line =>
    /^\s*(?:alias\s+|function\s+|abbr\s+)?(?:claude|codex)\s*(?:=|\(|\{|$)/.test(line));
  const installed = i >= 0;
  if (action === "status") { console.log(JSON.stringify({ shell, rc, installed, conflicts })); return; }
  if (action === "install" && conflicts) throw Error("Existing claude or codex alias/function. Review " + rc);
  const next = action === "remove" ? without : installed ? before.slice(0, i) + block + before.slice(j + end.length) :
    before + (before && !before.endsWith("\n") ? "\n" : "") + block + "\n";
  if (next === before) { console.log("No changes · " + rc); return; }
  if (!argv.includes("--confirm")) {
    console.log(rc, action === "install" ? "\n" + block : "\nRemove the MIWU native accounts block.");
    console.log("Review the change above, then repeat with --confirm.");
    return;
  }
  mkdirSync(path.dirname(rc), { recursive: true, mode: 0o700 });
  const tmp = rc + "." + randomUUID();
  writeFileSync(tmp, next, { flag: "wx", mode: 0o600 });
  if (stat) chmodSync(tmp, stat.mode & 0o777);
  if ((existsSync(rc) ? readFileSync(rc, "utf8") : "") !== before) throw Error("Shell config changed. Please retry.");
  renameSync(tmp, rc);
  console.log("Updated " + rc + ". Open a new interactive shell.");
}
