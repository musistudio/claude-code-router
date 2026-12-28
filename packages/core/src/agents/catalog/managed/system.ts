import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ClientConnection } from "../../../contracts/agent-setup";
import { ClientFiles, list, record, upsert } from "./files";
import type { Paths } from "./paths";

function execute(program: string, args: string[], input = "") {
  const result = spawnSync(program, args, { encoding: "utf8", input, timeout: 12000, windowsHide: true });
  // Never propagate subprocess errors, arguments, stderr or credentials.
  if (result.error || result.status !== 0) throw new Error("Native client operation failed.");
  return result.stdout.trim();
}

function apple(code: string, input = "") {
  return execute("/usr/bin/osascript", ["-l", "JavaScript", "-e", "ObjC.import('Foundation');" +
    "const data=$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;" + code], input);
}
function windows(script: string, input: string) {
  execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference='Stop';$data=[Console]::In.ReadToEnd() | ConvertFrom-Json;" + script], input);
}

const writeCredential = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Zed {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct Credential {
    public uint Flags, Type;
    public string TargetName, Comment;
    public long LastWritten;
    public uint Size;
    public IntPtr Blob;
    public uint Persist, Count;
    public IntPtr Attributes;
    public string Alias, UserName;
  }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredWrite(ref Credential entry,uint flags);
}
'@
$c=New-Object Zed+Credential
$c.TargetName="zed:url="+$data.url
$c.UserName="Bearer"
$c.Type=1
$c.Persist=2
$b=[Text.Encoding]::UTF8.GetBytes($data.key)
$c.Size=$b.Length
$c.Blob=[Runtime.InteropServices.Marshal]::AllocHGlobal($b.Length)
try {
  [Runtime.InteropServices.Marshal]::Copy($b,0,$c.Blob,$b.Length)
  if (![Zed]::CredWrite([ref]$c,0)) { throw "CredWrite failed" }
} finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($c.Blob) }
`;

export const nativeTools = {
  open(p: Paths, url: string) {
    if (p.mac) {
      apple("ObjC.import('AppKit');const url=$.NSURL.URLWithString($.NSString.alloc.initWithDataEncoding(data,4));" +
        "if (!$.NSWorkspace.sharedWorkspace.openURL(url)) throw Error('Missing handler')", url);
    } else if (p.win) windows("Start-Process -FilePath $data.url", JSON.stringify({ url }));
    else execute("xdg-open", [url]);
  },
  credential(p: Paths, url: string, key: string) {
    if (p.mac) {
      const app = ["/Applications/Zed.app", p.h("Applications", "Zed.app"), "/Applications/Zed Preview.app"].find(f => existsSync(f));
      if (!app || /["\\\r\n]/.test(app + url + key)) throw new Error("Zed is unavailable.");
      const cmd = 'add-internet-password -U -T "' + app + '" -T /usr/bin/security -s "' + url + '" -a Bearer -w "' + key + '"\n';
      if (execute("/usr/bin/security", ["-i"], cmd)) throw new Error("Cannot update Keychain.");
    } else if (p.win) windows(writeCredential, JSON.stringify({ url, key }));
    else execute("secret-tool", ["store", "--label=zed-github-account", "url", url, "username", "Bearer"], key);
  },
  preference(domain: string, field: string, next?: string): string {
    const store = "const prefs=$.NSUserDefaults.alloc.initWithSuiteName(" + JSON.stringify(domain) + ");const key=" + JSON.stringify(field) + ";";
    if (next !== undefined) return apple(store + "prefs.setObjectForKey(data,key);if (!prefs.synchronize) throw Error('Write failed');", next);
    return apple(store + "const item=prefs.objectForKey(key);item.isNil() ? '' : ObjC.unwrap($.NSString.alloc.initWithDataEncoding(item,4))");
  },
  cursor(p: Paths, env: Record<string, string>) {
    if (p.win) windows("foreach ($item in $data.psobject.Properties){[Environment]::SetEnvironmentVariable($item.Name,$item.Value,'User')}", JSON.stringify(env));
    if (p.mac) for (const [name, value] of Object.entries(env)) execute("/bin/launchctl", ["setenv", name, value]);
  }
};
export type NativeTools = typeof nativeTools;

export function configurePreferences(agent: "tinycast" | "popagent", c: ClientConnection, p: Paths, native: NativeTools) {
  if (!p.mac) throw new Error("Requires macOS.");
  const pop = agent === "popagent";
  const domain = pop ? "ai.popagent.app" : "com.abueammar.tinycast";
  const field = pop ? "providerSettings.document" : "aiConnections";
  const raw = native.preference(domain, field);
  const current = raw ? JSON.parse(raw) : undefined;
  const entries = pop ? record(current).instances : current;
  const id = "4D495755-4D49-4755-8055-4D4957554D49";
  const existing = list(entries).map(record).find(item => item.id === id);
  const baseURL = c.root + "/v1";
  const provider = pop ? { sourceID: "custom", modelAliases: {}, supportsThinking: false,
    thinkingSupport: "automatic", imageSupport: "automatic", createdAt: Date.now() / 1000 - 978307200,
    ...existing, id, displayName: "miwu", baseURL, authKind: "none", modelIDs: c.ids, isEnabled: true }
    : { visionModels: [], ...existing, id, name: "miwu", provider: "openAICompatible", baseURL, models: c.ids };
  const updated = upsert(entries, [provider], item => item.id === id);
  const next = JSON.stringify(pop ? { version: 1, ...record(current), instances: updated } : updated);
  if (next === raw) return false;
  native.preference(domain, field, next);
  return true;
}

export function cursorEnvironment(c: ClientConnection, p: Paths) {
  const path = p.from("CURSOR_PRIVATE_INFERENCE_CONFIG", join(p.home, ".cursor", "miwu-private-inference.toml"));
  return { CURSOR_PRIVATE_INFERENCE_CONFIG: path, CURSOR_LOCAL_AGENT_BASE_URL: c.root + "/v1", CURSOR_LOCAL_AGENT_API_KEY: c.apiKey };
}

export function configureCursor(c: ClientConnection, p: Paths, files: ClientFiles, native: NativeTools) {
  const dir = join(p.config, "environment.d");
  const env = cursorEnvironment(c, p);
  const path = env.CURSOR_PRIVATE_INFERENCE_CONFIG;
  files.toml(path, doc => {
    doc.model_providers = { ...record(doc.model_providers), miwu: { name: "miwu", base_url: c.root + "/v1",
      env_key: "CURSOR_LOCAL_AGENT_API_KEY", api_backend: "chat_completions", show_listed_models: true } };
    doc.model_provider = "miwu";
    doc.model = c.model;
  });
  if (!p.mac && !p.win) for (const [name, value] of Object.entries(env)) files.env(join(dir, "80-miwu-cursor.conf"), name, value);
  const changed = files.commit();
  native.cursor(p, env);
  return changed;
}
