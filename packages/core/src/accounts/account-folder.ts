import { quotaCheck } from "./quota-checks";
import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { codexAuthIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";
import { codexProviderAccountConfig } from "@miwu/core/agents/local-providers/codex";
import { claudeCodeProviderAccountConfig } from "@miwu/core/agents/local-providers/claude-code";
import { mappedMetersFromPayload } from "@miwu/core/providers/account-service";
import { fetchWithAccountProxy } from "@miwu/core/proxy/system-proxy-fetch";
import type { AccountQuota, AccountFolder, SchedulerAccountRequest, SchedulerVendor } from "@miwu/core/contracts/app";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { accountProxy, displayProxy, hasProxyPool, verifyAccountExit } from "./proxy";
import { accounts, assertSystemHome, readFile } from "./account-home";
import { parseCredentials, systemAuthDirectory, validateFileAuth, writeSystemAuth } from "./auth-only";
import { accountFolder, setAccountFolder, vendorOf } from "./state";

type QuotaRequest = Extract<SchedulerAccountRequest, { action: "pool-quota" }>;
type FolderRequest = Exclude<Extract<SchedulerAccountRequest, { action: `pool-${string}` }>, QuotaRequest>;

export async function readCandidate(directory: string, name: string, vendor: SchedulerVendor) {
  const file = await open(path.join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 131072) throw Error("invalid_file");
    const text = await file.readFile("utf8");
    const auth = parseCredentials(text);
    const subject = validateFileAuth(vendor, auth);
    const email = [subject && codexAuthIdentity(auth).email, auth.email, auth.claudeAiOauth?.email, auth.oauthAccount?.emailAddress]
      .find(value => typeof value === "string" && /^[^\s@]+@[^\s@]+$/.test(value) && value.length <= 254);
    const identity = subject ?? digest(vendor, vendor === "codex" ? auth.OPENAI_API_KEY : auth.claudeAiOauth.accessToken);
    return { id: digest(vendor, directory, name, text), auth, subject, identity, email };
  } finally { await file.close(); }
}

// A saved Claude login has a durable CLI identity. Match a copy of its
// credentials in the system home or folder to that same assignment.
function claudeSubjects() {
  const subjects = new Map<string, string>();
  for (const entry of accounts()) {
    if (entry.vendor !== "claude-code") continue;
    try {
      const auth = readFile(entry.id, ".credentials.json");
      subjects.set(digest(entry.vendor, auth.claudeAiOauth.accessToken), entry.subject);
    } catch { /* An unavailable saved login cannot match a file. */ }
  }
  return subjects;
}

export function proxySubject(vendor: SchedulerVendor, identity: string) {
  if (vendor === "claude-code" && hasProxyPool(vendor)) return claudeSubjects().get(identity) ?? identity;
  return identity;
}

// Only the native picker grants access. The renderer never supplies a path or receives tokens.
export async function manageAccountFolder(request: FolderRequest, pick: () => Promise<string | undefined>,
  onMember?: (file: AccountFolder["files"][number], identity: string) => void): Promise<AccountFolder | undefined> {
  const vendor = vendorOf(request.vendor);
  if (request.action === "pool-clear") {
    setAccountFolder(vendor);
    return;
  }
  const selected = request.action === "pool-pick" ? await pick() : undefined;
  const directory = selected ? await realpath(selected) : accountFolder(vendor);
  const switching = request.action === "pool-switch";
  if (switching && request.confirm !== true) throw Error("confirmation_required");
  if (!directory) {
    if (switching) throw Error("pool_changed");
    return;
  }
  const result: AccountFolder = { directory, files: [], skipped: 0 };
  let names: string[];
  try {
    assertSystemHome(directory);
    if (await realpath(directory) !== directory) throw Error("pool_changed");
    const system = await realpath(systemAuthDirectory(vendor)).catch(() => undefined);
    if (system === directory) throw Error("pool_system_directory");
    names = (await readdir(directory, { withFileTypes: true }))
      .filter(entry => entry.isFile() && !entry.name.startsWith(".") && /\.json$/i.test(entry.name))
      .map(entry => entry.name).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  } catch (error) {
    if (error instanceof Error && error.message === "pool_system_directory") throw error;
    if (selected || switching) throw Error("pool_unavailable");
    return { ...result, unavailable: true };
  }
  const identities = new Map<string, string>();
  let chosen: Awaited<ReturnType<typeof readCandidate>> | undefined;
  for (const name of names) {
    try {
      const item = await readCandidate(directory, name, vendor);
      identities.set(item.id, item.identity);
      const file = { name, id: item.id, email: item.email, apiKeyOnly: Boolean(item.auth.OPENAI_API_KEY) };
      result.files.push(file);
      onMember?.(file, item.identity);
      if (switching && request.id === item.id) chosen = item;
    } catch { result.skipped++; }
  }
  if (hasProxyPool(vendor)) {
    const saved = vendor === "claude-code" ? claudeSubjects() : undefined;
    for (const file of result.files) {
      const identity = identities.get(file.id)!;
      file.proxy = displayProxy(vendor, saved?.get(identity) ?? identity)?.assignment;
    }
  }
  if (selected) setAccountFolder(vendor, directory);
  if (switching) {
    if (!chosen || accountFolder(vendor) !== directory) throw Error("pool_changed");
    await writeSystemAuth(vendor, chosen.auth, chosen.subject);
  }
  const active = await nativeLoginIdentity(vendor);
  for (const file of result.files) file.current = !!active && active === identities.get(file.id);
  return result;
}

export async function nativeLoginIdentity(vendor: SchedulerVendor) {
  try {
    const dir = systemAuthDirectory(vendor);
    assertSystemHome(dir);
    return (await readCandidate(dir, vendor === "codex" ? "auth.json" : ".credentials.json", vendor)).identity;
  } catch { return undefined; }
}

export async function checkedFolderItem(request: Pick<QuotaRequest, "vendor" | "name" | "id">) {
  const { name, id } = request;
  const vendor = vendorOf(request.vendor);
  const directory = accountFolder(vendor);
  if (!directory || typeof name !== "string" || name.startsWith(".") || /[\\/:\0]/.test(name) ||
      !/\.json$/i.test(name) || await realpath(directory) !== directory) throw Error("pool_changed");
  const item = await readCandidate(directory, name, vendor);
  if (item.id !== id || directory !== accountFolder(vendor)) throw Error("pool_changed");
  return item;
}

export async function readFolderQuota(request: QuotaRequest, fetchUsage = fetchWithAccountProxy): Promise<AccountQuota> {
  const item = await checkedFolderItem(request);
  return readLoginQuota(request.vendor, item.auth, fetchUsage);
}

export async function readLoginQuota(vendor: SchedulerVendor, auth: ReturnType<typeof parseCredentials>, fetchUsage = fetchWithAccountProxy, subject?: string, requiredUrl?: string): Promise<AccountQuota> {
  if (auth.OPENAI_API_KEY) return { state: "unsupported", meters: [] };
  const codex = vendor === "codex" ? codexAuthIdentity(auth) : undefined;
  const connector = (codex ? codexProviderAccountConfig() : claudeCodeProviderAccountConfig()).connectors?.[0];
  if (connector?.type !== "http-json") return { state: "unsupported", meters: [] };
  const token = codex?.token ?? auth.claudeAiOauth.accessToken;
  const headers: Record<string, string> = { ...connector.headers, Authorization: "Bearer " + token };
  if (codex) {
    headers["ChatGPT-Account-Id"] = codex.workspace;
    if (codex.fedramp) headers["X-OpenAI-Fedramp"] = "true";
  }
  try {
    const identity = subject ?? codex?.subject ?? proxySubject(vendor, digest(vendor, token));
    const proxy = accountProxy(vendor, identity);
    if (requiredUrl && proxy?.url !== requiredUrl) throw Error("pool_changed");
    if (proxy) await verifyAccountExit(proxy.assignment.nodeId, proxy.url, fetchUsage);
    return await quotaCheck(digest(vendor, identity, token, proxy?.url), fetchUsage === fetchWithAccountProxy, async () => {
      const response = await fetchUsage(connector.endpoint, { headers, redirect: "error", signal: AbortSignal.timeout(8000) }, proxy?.url);
      if (!response.ok) {
        await response.body?.cancel();
        return { state: response.status === 401 ? "reauth" : "unavailable", meters: [] };
      }
      const meters = mappedMetersFromPayload(connector, await response.json())
        .filter(m => m.kind === "quota" && m.unit === "%" && m.remaining !== undefined &&
          ["codex_primary_quota", "codex_secondary_quota", "claude_five_hour_quota", "claude_seven_day_quota"].includes(m.id));
      return { state: meters.length ? "ready" : "unavailable", meters };
    });
  } catch { return { state: "unavailable", meters: [] }; }
}
