import { createConnection } from "node:net";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { ManagedAgent } from "../../../contracts/agent-catalog";
import { checkPrivatePath } from "./files";

const run = promisify(execFile);
type GuardedClient = ManagedAgent | "antigravity" | "claude-science";
const protectedPaths: Partial<Record<GuardedClient, string[]>> = {
  antigravity: [".gemini", ".antigravity", "Library/Application Support/Antigravity"],
  "claude-science": [".claude-science", "Library/Application Support/Claude Science"],
  cindy: ["Library/Application Support/Cindy", "Library/Application Support/CindyGlobal"],
  air: ["Library/Application Support/JetBrains/Air", ".air"],
  "nowledge-mem": ["Library/Application Support/co.nowledge.mem.desktop", ".nowledge", ".config/co.nowledge.mem.desktop"],
  aionui: ["Library/Application Support/AionUi", ".aionui", ".aionui-config"],
  cherrystudio: ["Library/Application Support/CherryStudio", ".cherrystudio"]
};

// Apply the additional write restrictions to the launched process tree, never
// the user's existing instance. Do not relaunch unguarded if the OS refuses.
export function protectedMacLaunch(agent: GuardedClient, command: string, args: string[], profileRoot: string, home = homedir(), temp = tmpdir()) {
  const roots = protectedPaths[agent]?.map(name => join(home, name));
  if (!roots || process.platform !== "darwin") return { command, args };
  if (agent === "aionui") roots.push(join(temp, "aionui"));
  if (agent === "nowledge-mem" && process.env.NMEM_APP_CONFIG_DIR) roots.push(process.env.NMEM_APP_CONFIG_DIR);
  const paths = new Set<string>();
  for (const root of roots) {
    paths.add(root);
    if (existsSync(root)) paths.add(realpathSync(root));
  }
  const parameters = ["-D", "HOME_DIR=" + realpathSync(home), "-D", "PROFILE=" + realpathSync(profileRoot)];
  const filters = [...paths].map((root, index) => {
    parameters.push("-D", "DIR" + index + "=" + root);
    return '(subpath (param "DIR' + index + '"))';
  });
  // Include custom locations under the real home, even if the application
  // falls back to the account directory instead of respecting HOME.
  // Coding tools need access to the selected working tree.
  if (agent !== "antigravity" && agent !== "claude-science") {
    filters.push('(require-all (subpath (param "HOME_DIR")) (require-not (subpath (param "PROFILE"))))');
  }
  const policy = "(version 1)(allow default)(deny file-write* " + filters.join(" ") + ")";
  return { command: "/usr/bin/sandbox-exec", args: ["-p", policy, ...parameters, command, ...args] };
}

export async function checkPrivateMacClient(agent: ManagedAgent, command: string, port = 14242) {
  if (agent === "cindy") {
    const info = join(command, "..", "..", "Info.plist");
    const plist = await run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", info], { timeout: 2000 });
    if (plist.stdout.trim() !== "com.xd.cindycn") {
      throw new Error("Only Cindy CN supports a private directory. Cindy Global redirects its database.");
    }
  }
  if (agent === "nowledge-mem") {
    // Never send a configuration request to a server we didn't start.
    await new Promise<void>((resolve, reject) => {
      const socket = createConnection(port, "127.0.0.1");
      const stop = () => {
        socket.destroy();
        reject(new Error("Quit the existing Nowledge Mem server before opening a private profile."));
      };
      socket.setTimeout(1500, stop);
      socket.once("connect", stop);
      socket.once("error", (error: NodeJS.ErrnoException) => error.code === "ECONNREFUSED" ? resolve() : stop());
    });
  }
}

export function importDatabase(agent: ManagedAgent, data: string) {
  if (agent === "cindy") return join(data, "cindy-local-v1.db");
  if (agent === "aionui") return join(data, "aionui", "aionui-backend.db");
  if (agent === "cherrystudio") return join(data, "Data", "cherrystudio.sqlite");
}

export function ownsDatabase(pid: number, owners: string, processes: string) {
  const parents = new Map<number, number>();
  for (const line of processes.trim().split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    parents.set(child, parent);
  }
  const matches = [...owners.matchAll(/^p(\d+)$/gm)];
  return matches.length > 0 && matches.every(match => {
    let current = Number(match[1]);
    for (let depth = 0; current > 1 && depth < 10; depth++) {
      if (current === pid) return true;
      current = parents.get(current) ?? 0;
    }
    return false;
  });
}

async function databaseReady(pid: number, data: string, file: string) {
  checkPrivatePath(data, file);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  try {
    const { stdout: owners } = await run("/usr/sbin/lsof", ["-nP", "-Fp", file], { timeout: 1500 });
    const { stdout: tree } = await run("/bin/ps", ["-Ao", "pid=,ppid="], { timeout: 1500 });
    return ownsDatabase(pid, owners, tree);
  } catch {
    return false;
  }
}

// GURL is macOS's open-url event. Target the exact child rather than the
// registered scheme handler. The credential-bearing URL travels via stdin.
export async function sendPrivateImport(pid: number, url: string) {
  const script = `
    ObjC.import("Foundation");
    const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
    const arg = JSON.parse($.NSString.alloc.initWithDataEncoding(input, 4).js);
    const a = $.NSAppleEventDescriptor;
    const target = a.descriptorWithProcessIdentifier(arg.pid);
    const event = a.appleEventWithEventClassEventIDTargetDescriptorReturnIDTransactionID(0x4755524c, 0x4755524c, target, -1, 0);
    event.setParamDescriptorForKeyword(a.descriptorWithString(arg.url), 0x2d2d2d2d);
    const err = Ref();
    const reply = event.sendEventWithOptionsTimeoutError(3, 5, err);
    if (!reply || reply.isNil()) throw Error("Import failed");
    const code = reply.paramDescriptorForKeyword(0x6572726e);
    if (code && !code.isNil() && code.int32Value) throw Error("Import rejected");
  `;
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Error("The private instance did not accept the import event."));
    const child = execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 10000 },
      error => error ? fail() : resolve());
    child.stdin?.on("error", fail);
    child.stdin?.end(JSON.stringify({ pid, url }));
  });
}

export async function importIntoPrivateInstance(data: string, file: string, pid: number, isCurrent: () => boolean,
  url: string, send = sendPrivateImport) {
  const deadline = Date.now() + 12000;
  while (isCurrent() && Date.now() < deadline) {
    if (await databaseReady(pid, data, file) && isCurrent()) {
      await send(pid, url);
      return;
    }
    await sleep(350);
  }
  throw new Error("Could not verify the private database. No import was sent.");
}
