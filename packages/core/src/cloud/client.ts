import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { CloudError } from "./error";
import { CONFIGDIR } from "@miwu/core/config/constants";
import type { AppConfig } from "@miwu/core/contracts/app";
import type { CloudAccount, CloudDashboard, CloudDevice, CloudKey, CloudOffer, CloudProvider, CloudSyncMode, CloudUser } from "@miwu/core/contracts/cloud";
import {
  decide, fingerprint, localBackup, portable, remoteId, restoreBackup, seal, unseal, withLocalRules,
  type Cursor, type Envelope
} from "./snapshot";

type Session = CloudUser & { cookie: string; deviceId?: string };
type Principal = { id: string; email: string; name?: string; avatarUrl?: string; bootstrap: boolean };
type Account = CloudAccount & { id: string };
type Key = CloudKey & { routes: string[]; models: string[] };
type Save = (config: AppConfig) => Promise<AppConfig>;

declare const __MIWU_CLOUD_ORIGIN__: string;
function origin(raw: string) {
  const url = new URL(raw);
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("MIWU_CLOUD_URL must be an HTTPS origin or loopback HTTP origin.");
  }
  return url.origin;
}

function read<T>(path: string): T | undefined {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as T : undefined;
}

function stage(path: string, value: unknown) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  return temp;
}

function write(path: string, value: unknown) {
  renameSync(stage(path, value), path);
}

// One session, cursor and encrypted backup per origin/account, shared by
// Electron and the CLI. Never put a Portal cookie or sync key in AppConfig.
export class CloudClient {
  readonly host: string;

  static setServer(value: string, root = CONFIGDIR) {
    if (process.env.MIWU_CLOUD_URL) throw new Error("Unset MIWU_CLOUD_URL before changing the saved server.");
    const directory = join(root, "cloud");
    const path = join(directory, "server.json");
    if (value === "--default") {
      if (existsSync(path)) unlinkSync(path);
      return;
    }
    const host = origin(value);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    write(path, host);
  }
  private readonly directory: string;
  private readonly sessionPath: string;
  private session?: Session;
  // Portal challenges expire after five minutes and are never persisted as sessions.
  private challenge?: { cookie: string; expiresAt: number };

  constructor(root = CONFIGDIR) {
    this.host = origin(process.env.MIWU_CLOUD_URL || read<string>(join(root, "cloud", "server.json")) ||
      (typeof __MIWU_CLOUD_ORIGIN__ === "string" && __MIWU_CLOUD_ORIGIN__) || "https://usemiwu.dev");
    this.directory = join(root, "cloud", fingerprint(this.host));
    this.sessionPath = join(this.directory, "portal-session.json");
    this.session = read<Session>(this.sessionPath);
  }

  get user(): CloudUser | undefined {
    if (!this.session) return undefined;
    const { uid, email } = this.session;
    return { uid, email };
  }

  requireUser(expected?: string) {
    const user = this.user;
    if (!user || (expected !== undefined && user.uid !== expected)) {
      throw new CloudError("expired", "Run miwu cloud login first.");
    }
    return user;
  }

  private async request(path: string, method = "GET", body?: unknown, anonymous = false, timeout = 30000, loginCookie?: string): Promise<Response> {
    if (!anonymous) this.requireUser();
    let res: Response;
    try {
      res = await fetch(this.host + "/api/" + path, {
        method, redirect: "error", signal: AbortSignal.timeout(timeout),
        headers: {
          "content-type": "application/json", origin: this.host, "x-portal-csrf": "1",
          ...(loginCookie ? { cookie: loginCookie } : !anonymous && this.session ? { cookie: this.session.cookie } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      throw new CloudError("unavailable", "Cannot reach miwu Cloud. Check MIWU_CLOUD_URL.");
    }
    if (res.ok) return res;
    await res.body?.cancel();
    if (res.status === 429) throw new CloudError("rateLimit", "Too many requests. Try again later.");
    if (res.status >= 500) throw new CloudError("unavailable", "miwu Cloud is unavailable.");
    if (res.status === 401 && !anonymous) throw new CloudError("expired", "Portal session expired. Run miwu cloud login.");
    if (res.status === 404 && (path.startsWith("session/device") || path === "session/cli" || path === "miwu-sync/snapshot/reset")) {
      throw new CloudError("upgrade", "Update miwu Cloud and apply migrations to enable device sign-in, key binding and sync reset.");
    }
    if (path === "session" && anonymous) throw new CloudError("invalidLogin", "Administrator login failed. Members use miwu cloud login.");
    if (path === "session/device" && res.status === 403) throw new CloudError("expired", "Device removed. Sign in again.");
    if (path === "session/cli") throw new CloudError("invalidLogin", "Invalid, expired or already used CLI code. Generate another code in the web console.");
    if (path === "miwu-sync/snapshot/reset" && res.status === 403) throw new CloudError("reauth", "Sign in again with miwu cloud login and reset within five minutes.");
    if (res.status === 409 && path.startsWith("miwu-sync/snapshot")) throw new CloudError("conflict", "Sync conflict. The cloud revision changed.");
    if (path.startsWith("redemption-code/")) throw new CloudError("voucher", "Check the voucher, currency and redemption status.");
    throw new CloudError("failed", `miwu Cloud HTTP ${res.status} · Request rejected`);
  }

  private async api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    return (await this.request(path, method, body)).json() as Promise<T>;
  }

  async loginAdmin(email: string, password: string) {
    if (!email.includes("@") || !password || /^(miwue_|miwul_|rk_)/.test(password.trim())) {
      throw new CloudError("invalidLogin", "Use an administrator email and password. Members sign in via OAuth.");
    }
    return this.saveSession(await this.request("session", "POST", { email, password }, true));
  }

  get deviceBound() { return Boolean(this.session?.deviceId); }

  async loginProviders(): Promise<CloudProvider[]> {
    const providers = ["github", "google"] as const;
    let unavailable = 0;
    const enabled = await Promise.all(providers.map(async provider => {
      try {
        const res = await this.request("auth/" + provider + "/desktop", "GET", undefined, true, 4500);
        return (await res.json() as { available?: boolean }).available === true;
      } catch (e) {
        if (e instanceof CloudError && e.code === "unavailable") unavailable++;
        return false;
      }
    }));
    if (unavailable === providers.length) throw new CloudError("unavailable", "Cannot reach " + this.host + ". Check miwu cloud server and your network.");
    return providers.filter((_, index) => enabled[index]);
  }

  async exchangeDesktopCode(provider: CloudProvider, code: string, verifier: string) {
    const response = await this.request("session/desktop", "POST", { provider, code, verifier }, true);
    return this.saveSession(response);
  }

  async exchangeCliCode(code: string) {
    if (!/^miwul_[\w-]{32}$/.test(code)) throw new CloudError("invalidLogin", "Expected a one-time code from the miwu Cloud console.");
    return this.saveSession(await this.request("session/cli", "POST", {code}, true));
  }

  private async bindDevice() {
    const user = this.requireUser();
    const file = join(this.directory, fingerprint(user.uid) + ".device");
    let token = read<string>(file);
    if (!token) {
      token = randomBytes(32).toString("hex");
      write(file, token);
    }
    const name = (process.env.MIWU_CLOUD_DEVICE_NAME || hostname()).replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0,80) || "miwu";
    const device = await this.api<{id: string}>("session/device", "POST", {token, name});
    if (!device?.id) throw new CloudError("failed", "Missing device ID. Update the Cloud server.");
    return device.id;
  }

  private async ensureDevice() {
    this.requireUser();
    if (this.session?.deviceId) return this.session.deviceId;
    const deviceId = await this.bindDevice();
    if (!this.session || read<Session>(this.sessionPath)?.cookie !== this.session.cookie) {
      throw new CloudError("expired", "Session changed. Sign in again.");
    }
    this.session.deviceId = deviceId;
    write(this.sessionPath, this.session);
    return deviceId;
  }

  async devices() {
    await this.ensureDevice();
    return (await this.api<{devices: CloudDevice[]}>("session/devices")).devices;
  }

  async removeDevice(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id) || id === this.session?.deviceId) throw new Error("Specify another device ID from miwu cloud devices.");
    await this.request("session/devices/" + id + "/revoke", "POST", {});
  }

  async verifyMfa(value: string) {
    const challenge = this.challenge;
    this.challenge = undefined;
    const code = value.trim();
    if (!challenge || challenge.expiresAt <= Date.now() || !/^(?:\d{6}|[a-f0-9]{24})$/.test(code)) {
      throw new CloudError("invalidLogin", "Invalid or expired verification. Sign in again.");
    }
    const res = await this.request("security/totp/verify", "POST", { code }, true, 30000, challenge.cookie);
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    const { authenticated } = await res.json() as { authenticated?: boolean };
    if (authenticated !== true || !cookie || cookie === challenge.cookie || !/^restai_portal_session=[a-f0-9]{64}$/.test(cookie)) {
      throw new CloudError("invalidLogin", "Verification failed. Sign in again.");
    }
    const status = await this.request("session", "GET", undefined, true, 30000, cookie);
    return this.saveSession(status, cookie);
  }

  private async saveSession(res: Response, verifiedCookie?: string) {
    this.challenge = undefined;
    const cookie = verifiedCookie ?? res.headers.get("set-cookie")?.split(";")[0];
    const { principal, mfaPending } = await res.json() as { principal?: Principal; mfaPending?: boolean };
    if (mfaPending && !verifiedCookie && cookie && /^restai_portal_session=[a-f0-9]{64}$/.test(cookie)) {
      this.challenge = { cookie, expiresAt: Date.now() + 300000 };
      throw new CloudError("mfaRequired", "Enter a verification or recovery code.");
    }
    if (!cookie || !/^restai_portal_session=[a-f0-9]{64}$/.test(cookie) || !principal?.id || !principal.email || principal.bootstrap) {
      throw new CloudError("invalidLogin", "Expected a Portal user session.");
    }
    const next: Session = { email: principal.email, cookie, uid: principal.id };
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const previous = this.session;
    this.session = next;
    try {
      try {
        next.deviceId = await this.bindDevice();
      } catch (e) {
        if (!(e instanceof CloudError)) throw e;
        if (e.code === "expired") {
          // Only a new, authenticated login can re-enroll after a remote sign-out.
          write(join(this.directory, fingerprint(next.uid) + ".device"), randomBytes(32).toString("hex"));
          next.deviceId = await this.bindDevice();
        } else if (e.code !== "upgrade") throw e;
        // Older servers can still authenticate. Never issue a model key without a binding.
      }
      write(this.sessionPath, next);
    } catch (e) {
      await this.request("session", "DELETE").catch(() => {});
      this.session = previous;
      throw e;
    }
    if (previous && previous.cookie !== cookie) {
      this.session = previous;
      await this.request("session", "DELETE").catch(() => {});
      this.session = next;
    }
    return this.requireUser();
  }

  // Fetch only the signed-in identity for the title bar. This must never
  // provision a billing account or load the model catalog during startup.
  async identity(): Promise<CloudUser | undefined> {
    if (!this.session) return;
    const { principal } = await this.api<{ principal: Principal }>("session");
    if (!principal?.id || principal.bootstrap || !principal.email) throw new CloudError("expired", "Invalid session.");
    this.requireUser(principal.id);
    return { uid: principal.id, email: principal.email, name: principal.name, avatar: principal.avatarUrl };
  }

  async logout() {
    this.requireUser();
    try {
      await this.request("session", "DELETE");
    } catch (error) {
      if (!(error instanceof CloudError && error.code === "expired")) throw error;
    } finally {
      if (read<Session>(this.sessionPath)?.cookie === this.session?.cookie && existsSync(this.sessionPath)) {
        unlinkSync(this.sessionPath);
      }
      this.session = undefined;
    }
  }

  private personalAccount() {
    return this.api<Account>("billing/accounts/self", "POST", { idempotencyKey: randomUUID() });
  }

  async networkStatus() {
    return this.api<import("./network").NetworkStatus>("miwu-cloud/network");
  }

  async networkKey(create: boolean) {
    return this.api<{baseUrl: string; key?: string}>("miwu-cloud/network/key", create ? "POST" : "DELETE", {});
  }

  async joinNetwork(models: import("./network").NetworkModel[]) {
    const device = await this.ensureDevice();
    const grant = await this.api<import("./network").NetworkGrant>("miwu-cloud/network/join", "POST", { models });
    if (grant.node !== device) throw new CloudError("failed", "Device mismatch.");
    return grant;
  }

  async networkLease(lease: string, leave = false) {
    return this.api<{ online: boolean }>(leave ? "miwu-cloud/network/leave" : "miwu-cloud/network/renew", "POST", { lease });
  }

  async catalog() {
    const { models } = await this.api<{ models: CloudOffer[] }>("billing/gateway/offers");
    return models.map(({ id, name, currency, inputPerMillion, outputPerMillion }) =>
      ({ id, name, currency, inputPerMillion, outputPerMillion }));
  }

  private async keys(accountId: string, id?: string) {
    const path = `billing/accounts/${encodeURIComponent(accountId)}/keys?status=ACTIVE&pageSize=100`;
    const result = await this.api<{ keys: Key[] }>(id ? path + "&q=" + id : path);
    return result.keys;
  }

  private get cursorPath() {
    return join(this.directory, fingerprint(this.requireUser().uid) + ".cursor");
  }

  async dashboard(): Promise<CloudDashboard> {
    if (!this.session) return { origin: this.host };
    const user = await this.identity();
    // A disabled billing plugin must not prevent a user from syncing.
    async function optional<T>(task: Promise<T>) {
      try { return await task; } catch (e) {
        if (e instanceof CloudError && e.code === "expired") throw e;
        return undefined;
      }
    }
    const [account, offers, sync, devices] = await Promise.all([
      optional(this.personalAccount()),
      optional(this.catalog()),
      optional(this.api<{revision: number; updatedAt: string | null}>("miwu-sync/status")),
      optional(this.devices())
    ]);
    const keys = account && await optional(this.keys(account.id));
    return {
      origin: this.host, user, devices,
      account: account && { currency: account.currency, balance: account.balance, held: account.held, available: account.available,
        sharedQuota: account.sharedQuota && { name: account.sharedQuota.name, availableForRequests: account.sharedQuota.availableForRequests } },
      offers: account && offers?.filter(row => row.currency === account.currency),
      keys: keys?.map(({ id, name, deviceId }) => ({ id, name, deviceId })),
      sync: sync && { revision: sync.revision, updatedAt: sync.updatedAt, hasBackup: existsSync(this.cursorPath + ".backup"),
        lastRevision: read<Cursor>(this.cursorPath)?.revision }
    };
  }

  async redeem(code: string) {
    if (!/^rc-[a-f0-9]{32}$/.test(code)) throw new CloudError("voucher", "Expected a Portal redemption code.");
    const { id } = await this.personalAccount();
    const { account } = await this.api<{ account: Account }>("redemption-code/redemptions/redeem", "POST",
      { code, accountId: id, idempotencyKey: randomUUID() });
    return account;
  }

  // One explicit, bounded paid request. Never retry an ambiguous response.
  async testModel(config: AppConfig, model: string) {
    const provider = config.Providers.find(p => p.name.toLowerCase() === "miwu-cloud");
    const id = provider?.api_key?.match(/^rk_([1-9]\d*)\./)?.[1];
    if (!provider || provider.enabled === false || !this.session?.deviceId || !id ||
        provider.baseUrl?.replace(/\/$/, "") !== this.host + "/v1" || !provider.models.includes(model)) {
      throw new Error("Connect this device first with miwu cloud connect <model>.");
    }
    const account = await this.personalAccount();
    const key = (await this.keys(account.id, id)).find(k => k.id === id && k.deviceId === this.session?.deviceId);
    const offer = (await this.catalog()).find(m => m.id === model && m.currency === account.currency);
    if (!offer || !key?.models.includes(model) || !key.routes.includes("/v1/chat/completions")) {
      throw new Error("Model or device key unavailable. Run miwu cloud connect <model>.");
    }
    const response = await fetch(this.host + "/v1/chat/completions", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(60000),
      headers: { "content-type": "application/json", authorization: "Bearer " + provider.api_key },
      body: JSON.stringify({ model, messages: [{role: "user", content: "Reply OK."}], max_tokens: 8, stream: false })
    }).catch(() => { throw new Error("No gateway response. Check usage before retrying."); });
    const requestId = response.headers.get("x-request-id");
    if (!response.ok) {
      await response.body?.cancel();
      const payer = account.sharedQuota ? "organization " + account.sharedQuota.name : "personal wallet";
      const reason = response.status === 402 ? " Check funds and quota for " + payer + "." : "";
      throw new Error("Gateway HTTP " + response.status + (requestId ? " · request " + requestId : "") + reason);
    }
    const reply = await response.json() as { id?: string; choices?: unknown[]; usage?: {prompt_tokens: number; completion_tokens: number} };
    if (!reply.choices?.length) throw new Error("Invalid completion. Check usage before retrying.");
    const usage = reply.usage;
    const estimate = usage && offer.inputPerMillion != null && offer.outputPerMillion != null
      ? (usage.prompt_tokens * Number(offer.inputPerMillion) + usage.completion_tokens * Number(offer.outputPerMillion)) / 1e6
      : undefined;
    return { requestId: requestId || reply.id, currency: account.currency, estimate, payer: account.sharedQuota?.name };
  }

  async revoke(id: string) {
    if (!/^\d+$/.test(id)) throw new Error("Expected a numeric key ID.");
    const account = await this.personalAccount();
    await this.request(`billing/accounts/${encodeURIComponent(account.id)}/keys/${id}/revoke`, "POST", {});
  }

  async connect(config: AppConfig, save: Save, selection?: string[], source: "cli" | "desktop" = "desktop") {
    const name = "miwu-cloud";
    const provider = config.Providers.find(p => p.name.toLowerCase() === name);
    const baseUrl = this.host + "/v1";
    const keyId = provider?.api_key?.match(/^rk_([1-9]\d*)\./)?.[1];
    if (provider && (provider.baseUrl?.replace(/\/$/, "") !== baseUrl || (provider.api_key && !keyId) ||
      provider.type !== "openai_chat_completions" || provider.credentials?.length)) {
      throw new CloudError("existingProvider", "Provider miwu-cloud already exists.");
    }
    const account = await this.personalAccount();
    const available = (await this.catalog()).filter(m => m.currency === account.currency).map(m => m.id);
    const models = [...new Set(selection ?? available)];
    if (!models.length || models.length > 256 || models.some(m => !available.includes(m))) {
      throw new CloudError("invalidModels", "Select 1–256 published chat models for " + account.currency);
    }
    const route = "/v1/chat/completions";
    const deviceId = await this.ensureDevice();
    const prior = keyId && (await this.keys(account.id, keyId)).find(k => k.id === keyId);
    const reuse = prior && prior.deviceId === deviceId && prior.routes.includes(route) && models.every(model => prior.models.includes(model));
    const path = `billing/accounts/${encodeURIComponent(account.id)}/keys`;
    const issued = reuse ? undefined : await this.api<{ key: CloudKey; rawKey: string }>(path, "POST", {
      name: source === "cli" ? "miwu CLI" : "miwu Desktop", idempotencyKey: randomUUID(), models, routes: [route]
    });
    const credential = issued ? issued.rawKey : provider?.api_key;
    if (!credential) throw new Error("Portal did not return a new model key.");
    const next = { ...provider, name, baseUrl, type: "openai_chat_completions" as const,
      enabled: true, autoFetchModels: false, api_key: credential, models };
    try {
      await save({ ...config, preferredProvider: config.preferredProvider || name,
        Providers: provider ? config.Providers.map(p => p === provider ? next : p) : [...config.Providers, next] });
    } catch (error) {
      if (issued) await this.request(`${path}/${issued.key.id}/revoke`, "POST", {}).catch(() => {});
      throw error;
    }
    return models.length;
  }

  // The snapshot carries a model selection. Only this installation may supply its MIWU Cloud key.
  private async importSettings(config: AppConfig, settings: ReturnType<typeof portable>, save: Save) {
    const next = { ...config, ...settings, Router: withLocalRules(config.Router, settings.Router) };
    const cloud = next.Providers.find(p => p.name.toLowerCase() === "miwu-cloud");
    if (!cloud || cloud.api_key || cloud.credentials?.length || cloud.type !== "openai_chat_completions" || cloud.baseUrl?.replace(/\/$/, "") !== this.host + "/v1") return save(next);
    const existing = config.Providers.find(p => p.name.toLowerCase() === "miwu-cloud" &&
      p.baseUrl?.replace(/\/$/, "") === this.host + "/v1" && /^rk_[1-9]\d*\./.test(p.api_key || ""));
    cloud.api_key = existing?.api_key || "";
    if (cloud.enabled === false || !cloud.models.length) return save(next);
    let result: AppConfig | undefined;
    let saving = false;
    try {
      await this.connect(next, async value => {
        saving = true;
        result = await save({ ...value, preferredProvider: next.preferredProvider });
        return result;
      }, cloud.models);
    } catch (error) {
      if (saving || !(error instanceof CloudError) || !["invalidModels", "unavailable", "failed", "upgrade"].includes(error.code)) throw error;
      // Billing may be disabled independently of sync. Leave a disconnected selection.
      cloud.api_key = "";
      cloud.enabled = false;
      return save(next);
    }
    if (!result) throw new Error("Failed to save cloud settings.");
    return result;
  }

  async sync(config: AppConfig, save: Save, action: CloudSyncMode, key: string, replace = false, expectedRevision?: number): Promise<{ outcome: "push" | "pull" | "restore" | "same"; revision: number }> {
    const { uid } = this.requireUser();
    if (!/^miwue_[\w-]{43}$/.test(key)) throw new CloudError("invalidKey", "Expected a sync key from miwu cloud keygen.");
    const cursorPath = this.cursorPath;
    const backupPath = cursorPath + ".backup";
    const backupUid = "local-backup/" + uid;
    if (action === "restore") {
      const backup = read<Envelope>(backupPath);
      if (!backup) throw new CloudError("noBackup", "No local backup.");
      await save(restoreBackup(config, unseal(backup, key, backupUid)));
      return { outcome: "restore" as const, revision: backup.revision };
    }
    const local = portable(config);
    if (action === "reset") {
      if (!expectedRevision || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new CloudError("conflict", "Refresh the snapshot before resetting.");
      const next = seal(local, key, uid, expectedRevision + 1);
      const result = await this.api<{revision: number}>("miwu-sync/snapshot/reset", "POST", {confirm: "REPLACE", snapshot: next});
      if (result.revision !== next.revision) throw new Error("Invalid cloud revision.");
      write(cursorPath, {revision: next.revision, local: fingerprint(local), remote: remoteId(next)});
      return {outcome:"push", revision:next.revision};
    }
    const result = await this.api<{ uid: string; envelope: Envelope | null }>("miwu-sync/snapshot");
    const envelope = result.envelope;
    if (result.uid !== uid || envelope === undefined) throw new CloudError("unknownSnapshot", "Unexpected cloud account or snapshot.");
    // Authenticate existing ciphertext before allowing any overwrite.
    const remote = envelope && unseal(envelope, key, uid);
    const direction = decide(action, local, envelope, read<Cursor>(cursorPath), replace);
    if (direction === "same") return { outcome: direction, revision: envelope?.revision ?? 0 };
    if (direction === "push") {
      const next = seal(local, key, uid, (envelope?.revision ?? 0) + 1);
      const saved = await this.api<{ revision: number }>("miwu-sync/snapshot", "PUT", next);
      if (saved.revision !== next.revision) throw new Error("Invalid cloud revision.");
      write(cursorPath, { revision: next.revision, local: fingerprint(local), remote: remoteId(next) });
      return { outcome: direction, revision: next.revision };
    }
    if (!remote || !envelope) throw new CloudError("missing", "Missing cloud snapshot.");
    // Stage the encrypted backup before the SQLite write. Publish it only
    // after the import commits, preserving the previous backup on failure.
    let stagedBackup!: string;
    const saved = await this.importSettings(config, remote, async next => {
      stagedBackup = stage(backupPath, seal(localBackup(config, next), key, backupUid, envelope.revision));
      try {
        return await save(next);
      } catch (error) {
        try { unlinkSync(stagedBackup); } catch { /* Keep the original save error. */ }
        throw error;
      }
    });
    renameSync(stagedBackup, backupPath);
    write(cursorPath, { revision: envelope.revision, local: fingerprint(portable(saved)), remote: remoteId(envelope) });
    return { outcome: direction, revision: envelope.revision };
  }
}
