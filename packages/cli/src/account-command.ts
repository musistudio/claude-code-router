import { setTimeout as delay } from "node:timers/promises";
import type { SchedulerVendor } from "@miwu/core/contracts/app";
import { checkConnection } from "@miwu/core/accounts/connection";
import { chooseDirect, runDirect, systemLoginClient } from "@miwu/core/accounts/direct";
import { directSelection, saveSelection } from "@miwu/core/accounts/state";
import { accounts } from "@miwu/core/accounts/account-home";
import { manageSchedulerAccounts } from "@miwu/core/accounts/manager";
import { runProfileChild } from "./profile-command";
import { systemWorkspaces } from "./account-workspaces";
import { switchSystemAuth } from "@miwu/core/accounts/auth-only";
import { accountShell } from "./account-shell";
import { bindProject, findGroup, poolGroups } from "@miwu/core/accounts/groups";
import { runPiPool } from "@miwu/core/accounts/pi-pool";

function vendorFor(name: string): SchedulerVendor {
  if (name === "claude" || name === "claude-code") return "claude-code";
  if (name === "codex") return "codex";
  throw Error("Specify claude or codex.");
}

function userMessage(error: unknown) {
  const messages: Record<string, string> = {
    group_missing: "Choose a group containing a Codex login. See miwu account groups.",
    pool_model_required: "Pi requires --model <id> before the native arguments.",
    pool_changed: "The system login or pool changed. Check the current account before retrying.",
    pool_proxy_required: "Select a system login in an account pool with a bound proxy first.",
    proxy_assignment_required: "This pool has only exclusive nodes. Assign an exit to the account first.",
    file_auth_required: "This client uses a system credential store. Use account login instead.",
    unsafe_auth_path: "Cannot safely replace the system credentials. Check file ownership and permissions.",
    reauth: "Login expired or identity changed. Reauthorize the selected account in Direct accounts.",
    account_missing: "Account unavailable for this client. Check account list or use account reset.",
    account_busy: "This account is busy. Wait for active commands or sign-in to finish. Close any unresponsive pool terminals and retry.",
    selection_changed: "The selection changed. Check account list and retry.",
    use_account_manager: "Use account add or Direct accounts to manage this isolated login.",
    cli_missing: "Install the official client and make it available on PATH."
  };
  if (error instanceof Error && error.message.startsWith("route_conflict"))
    return Error("Direct connection blocked. Check these overrides · " + error.message.slice(17));
  return error instanceof Error && messages[error.message] ? Error(messages[error.message]) : error;
}

async function add(vendor: SchedulerVendor, label?: string) {
  const call = (request: Parameters<typeof manageSchedulerAccounts>[0]) =>
    manageSchedulerAccounts(request, async () => { throw Error("Unexpected config access"); });
  let job = (await call({ action: "login", vendor, label, directOnly: true })).login!;
  console.error("Finish sign-in in your browser.");
  const cancel = () => { void call({ action: "cancel", id: job.id }); };
  process.once("SIGINT", cancel);
  try {
    while (job?.state === "pending") {
      await delay(350);
      job = (await call({ action: "list" })).login!;
    }
    if (!job || job.state !== "done") throw Error(job?.error || "Sign-in cancelled");
    console.log(job.id);
  } finally { process.removeListener("SIGINT", cancel); }
}

async function changeSystemLogin(vendor: SchedulerVendor, confirm: boolean) {
  const codex = vendor === "codex";
  const { command, env } = systemLoginClient(vendor);
  if (!confirm) {
    console.error("This changes the system login in the current native configuration directory. Close active sessions first.");
    if (codex) console.error("Codex may revoke the current login before browser sign-in, even if you cancel.");
    console.error("Use account add for an isolated login, or repeat with --confirm.");
    return 1;
  }
  const result = await runProfileChild({ command, args: codex ? ["login"] : ["auth","login","--claudeai"] }, env);
  const status = await runProfileChild({ command, args: codex ? ["login","status"] : ["auth","status","--text"] }, env);
  return result || status;
}

export async function accountCommand(argv: string[]): Promise<number> {
  const [action, client, ...rest] = argv;
  const invalid = () => Error("Invalid arguments. See help account.");
  try {
    if (action === "shell") { accountShell(argv.slice(1)); return 0; }
    if (action === "groups" && !client) {
      for (const g of poolGroups().groups) console.log(g.id + "  " + g.name + "  (" + g.members.length + ")");
      return 0;
    }
    if (action === "bind" || action === "unbind") {
      if (!["codex", "pi"].includes(client) || (action === "bind" ? rest.length !== 1 || !rest[0] : !!rest.length)) throw invalid();
      bindProject(client, rest[0]);
      console.log(action === "bind" ? "Bound the current directory to " + rest[0] : "Directory binding removed.");
      return 0;
    }
    if (action === "run" && (client === "pi" || client === "codex") && rest[0] === "--pool") {
      const separator = rest.indexOf("--");
      const flags = rest.slice(1, separator < 0 ? undefined : separator);
      const args = separator < 0 ? [] : rest.slice(separator + 1);
      let group: string | undefined, model: string | undefined;
      for (let i = 0; i < flags.length; i += 2) {
        if (!flags[i+1]) throw invalid();
        if (flags[i] === "--group" && !group) group = findGroup(flags[i+1]).id;
        else if (flags[i] === "--model" && client === "pi" && !model) model = flags[i+1];
        else throw invalid();
      }
      if (client === "pi") return await runPiPool(args, group, model, runProfileChild);
      return await runDirect("codex", args, "pool", runProfileChild, undefined, group);
    }
    if (action === "list") {
      if (argv.slice(1).some(a => a !== "--json")) throw invalid();
      const direct = directSelection();
      const rows = accounts().map(({ vendor, label, id }) => ({ vendor, label, id, selected: direct.defaults[vendor] === id }));
      if (argv.includes("--json")) console.log(JSON.stringify({ ...direct, accounts: rows }));
      else for (const v of ["claude-code", "codex"] as const) {
        console.log(v + " · " + (direct.defaults[v] || "system"));
        for (const row of rows.filter(r => r.vendor === v)) console.log(row.selected ? "*" : " ", row.id, row.label);
      }
      return 0;
    }
    const vendor = vendorFor(client);
    if (action === "switch-auth" && rest[0] && (rest.length === 1 || (rest.length === 2 && rest[1] === "--confirm"))) {
      if (!rest[1]) {
        console.error(vendor === "codex" ? "Codex pool sessions will send their next request and context to the new account."
          : "Switching ends interactive Claude pool sessions. Save your work first.");
        console.error("This replaces the native " + (vendor === "codex" ? "auth.json" : ".credentials.json") +
          " and keeps one .miwu-previous backup. Repeat with --confirm.");
        return 1;
      }
      await switchSystemAuth(vendor, rest[0]);
      console.log("System credentials updated. Direct defaults are unchanged.");
      return 0;
    }
    if (action === "run") {
      const separator = rest.indexOf("--");
      const options = separator === -1 ? rest : rest.slice(0, separator);
      const pool = options.length === 1 && options[0] === "--pool";
      if (!pool && options.length && !(options.length === 2 && options[0] === "--account" && options[1] && options[1] !== "pool")) throw invalid();
      return await runDirect(vendor, separator === -1 ? [] : rest.slice(separator + 1), pool ? "pool" : options[1], runProfileChild);
    }
    if (action === "check" && rest.length <= 1) {
      const id = rest[0] === "system" ? undefined : rest[0] ?? directSelection().defaults[vendor];
      const report = checkConnection(vendor, id);
      console.log(JSON.stringify({ ...report, mode: id ? "direct" : "system" }));
      return report.conflicts.length ? 1 : 0;
    }
    if (vendor === "codex" && action === "workspaces" && !rest.length) return await systemWorkspaces();
    if (vendor === "codex" && action === "workspace" && /^[\w.-]+$/.test(rest[0] || "") && !rest[0].startsWith("-") &&
        (rest.length === 1 || (rest.length === 2 && rest[1] === "--confirm")))
      return await systemWorkspaces(rest[0], !!rest[1]);
    if (action === "login" && (!rest.length || (rest.length === 1 && rest[0] === "--confirm")))
      return await changeSystemLogin(vendor, !!rest.length);
    if (action === "add" && rest.length <= 1) await add(vendor, rest[0]);
    else if (action === "use" && rest.length === 1) {
      await chooseDirect(vendor, rest[0]);
      console.log("Selected for new direct launches. Settings and history follow the account. Use account shell status to check shell integration.");
    } else if (action === "reset" && !rest.length) {
      saveSelection(vendor, null, directSelection().revision);
      console.log("Following system settings for " + client);
    } else throw invalid();
    return 0;
  } catch (error) { throw userMessage(error); }
}
