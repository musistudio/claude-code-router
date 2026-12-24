import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { CloudError } from "./error";
import { CONFIGDIR } from "@ccr/core/config/constants";
import type { AppConfig } from "@ccr/core/contracts/app";
import type { CloudAccount, CloudDashboard, CloudKey, CloudOffer, CloudProvider, CloudSyncMode, CloudUser } from "@ccr/core/contracts/cloud";
import {
  decide, fingerprint, portable, remoteId, seal, unseal,
  type Cursor, type Envelope
} from "./snapshot";

type Session = CloudUser & { cookie: string };
type Principal = { id: string; email: string; name?: string; avatarUrl?: string; bootstrap: boolean };
type Account = CloudAccount & { id: string };
type Key = CloudKey & { routes: string[]; models: string[] };
type Save = (config: AppConfig) => Promise<AppConfig>;

function origin() {
  const url = new URL(process.env.CCR_CLOUD_URL || "http://127.0.0.1:3480");
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("CCR_CLOUD_URL must be an HTTPS origin or loopback HTTP origin.");
  }
  return url.origin;
}

function read<T>(path: string): T | undefined {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as T : undefined;
}

function write(path: string, value: unknown) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

// One session, cursor and encrypted backup per origin/account, shared by
// Electron and the CLI. Never put a Portal cookie or sync key in AppConfig.
export class CloudClient {
  readonly host = origin();
  private readonly directory: string;
  private readonly sessionPath: string;
  private session?: Session;

  constructor(root = CONFIGDIR) {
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
      throw new CloudError("expired", "Run ccr cloud login <email> first.");
    }
    return user;
  }

  private async request(path: string, method = "GET", body?: unknown, anonymous = false, timeout = 30000): Promise<Response> {
    if (!anonymous) this.requireUser();
    let res: Response;
    try {
      res = await fetch(this.host + "/api/" + path, {
        method, redirect: "error", signal: AbortSignal.timeout(timeout),
        headers: {
          "content-type": "application/json", origin: this.host, "x-portal-csrf": "1",
          ...(!anonymous && this.session ? { cookie: this.session.cookie } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      throw new CloudError("unavailable", "Cannot reach CCR Cloud. Check CCR_CLOUD_URL.");
    }
    if (res.ok) return res;
    await res.body?.cancel();
    if (res.status === 429) throw new CloudError("rateLimit", "Too many requests. Try again later.");
    if (res.status >= 500) throw new CloudError("unavailable", "CCR Cloud is unavailable.");
    if (res.status === 401 && !anonymous) throw new CloudError("expired", "Portal session expired. Run ccr cloud login <email>.");
    if (res.status === 409 && path === "ccr-sync/snapshot") throw new CloudError("conflict", "Sync conflict. The cloud revision changed.");
    if (path === "session" && anonymous) throw new CloudError("invalidLogin", "Check your email and password.");
    if (path === "identity/register") {
      if (res.status === 403) throw new CloudError("closed", "Registration is closed. Check Portal settings and CCR_CLOUD_URL.");
      throw new CloudError("registration", "Registration failed. Check your email and password or sign in.");
    }
    if (path.startsWith("redemption-code/")) throw new CloudError("voucher", "Check the voucher, currency and redemption status.");
    throw new CloudError("failed", `CCR Cloud HTTP ${res.status} · Request rejected`);
  }

  private async api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    return (await this.request(path, method, body)).json() as Promise<T>;
  }

  async signIn(email: string, password: string, register: boolean) {
    if (typeof password !== "string" || password.trim().startsWith("ccre_")) {
      throw new CloudError("invalidLogin", "Use an account password here, never the private sync key.");
    }
    if (register) {
      await (await this.request("identity/register", "POST", {
        email, password, name: email.split("@")[0].slice(0, 100)
      }, true)).body?.cancel();
    }
    const res = await this.request("session", "POST", { email, password }, true);
    return this.saveSession(res);
  }

  async loginProviders(): Promise<CloudProvider[]> {
    const providers = ["github", "google"] as const;
    const enabled = await Promise.all(providers.map(async provider => {
      try {
        const res = await this.request("auth/" + provider + "/desktop", "GET", undefined, true, 4500);
        return (await res.json() as { available?: boolean }).available === true;
      } catch { return false; }
    }));
    return providers.filter((_, index) => enabled[index]);
  }

  async exchangeDesktopCode(provider: CloudProvider, code: string, verifier: string) {
    const response = await this.request("session/desktop", "POST", { provider, code, verifier }, true);
    return this.saveSession(response);
  }

  private async saveSession(res: Response) {
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    const { principal } = await res.json() as { principal: Principal };
    if (!cookie || !/^restai_portal_session=[a-f0-9]{64}$/.test(cookie) || !principal?.id || !principal.email || principal.bootstrap) {
      throw new CloudError("invalidLogin", "Expected a Portal user session.");
    }
    const next = { email: principal.email, cookie, uid: principal.id };
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    write(this.sessionPath, next);
    if (this.session && this.session.cookie !== cookie) await this.request("session", "DELETE").catch(() => {});
    this.session = next;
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
    const [account, offers, sync] = await Promise.all([
      optional(this.personalAccount()),
      optional(this.catalog()),
      optional(this.api<{revision: number; updatedAt: string | null}>("ccr-sync/status"))
    ]);
    const keys = account && await optional(this.keys(account.id));
    return {
      origin: this.host, user,
      account: account && { currency: account.currency, balance: account.balance, held: account.held, available: account.available },
      offers: account && offers?.filter(row => row.currency === account.currency),
      keys: keys?.map(({ id, name }) => ({ id, name })),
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

  async revoke(id: string) {
    if (!/^\d+$/.test(id)) throw new Error("Expected a numeric key ID.");
    const account = await this.personalAccount();
    await this.request(`billing/accounts/${encodeURIComponent(account.id)}/keys/${id}/revoke`, "POST", {});
  }

  async connect(config: AppConfig, save: Save, selection?: string[]) {
    const name = "ccr-cloud";
    const provider = config.Providers.find(p => p.name.toLowerCase() === name);
    const baseUrl = this.host + "/v1";
    const keyId = provider?.api_key?.match(/^rk_([1-9]\d*)\./)?.[1];
    if (provider && (!selection || provider.baseUrl?.replace(/\/$/, "") !== baseUrl || !keyId ||
      provider.type !== "openai_chat_completions" || provider.credentials?.length)) {
      throw new CloudError("existingProvider", "Provider ccr-cloud already exists.");
    }
    const account = await this.personalAccount();
    const available = (await this.catalog()).filter(m => m.currency === account.currency).map(m => m.id);
    const models = [...new Set(selection ?? available)];
    if (!models.length || models.length > 256 || models.some(m => !available.includes(m))) {
      throw new CloudError("invalidModels", "Select 1–256 published chat models for " + account.currency);
    }
    const route = "/v1/chat/completions";
    const prior = keyId && (await this.keys(account.id, keyId)).find(k => k.id === keyId);
    const reuse = prior && prior.routes.includes(route) && models.every(model => prior.models.includes(model));
    const path = `billing/accounts/${encodeURIComponent(account.id)}/keys`;
    const issued = reuse ? undefined : await this.api<{ key: CloudKey; rawKey: string }>(path, "POST", {
      name: selection ? "CCR Desktop" : "CCR CLI", idempotencyKey: randomUUID(), models, routes: [route]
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

  async sync(config: AppConfig, save: Save, action: CloudSyncMode, key: string, replace = false): Promise<{ outcome: "push" | "pull" | "restore" | "same"; revision: number }> {
    const { uid } = this.requireUser();
    if (!/^ccre_[\w-]{43}$/.test(key)) throw new CloudError("invalidKey", "Expected a sync key from ccr cloud keygen.");
    const cursorPath = this.cursorPath;
    const backupPath = cursorPath + ".backup";
    const backupUid = "local-backup/" + uid;
    if (action === "restore") {
      const backup = read<Envelope>(backupPath);
      if (!backup) throw new CloudError("noBackup", "No local backup.");
      await save({ ...config, ...unseal(backup, key, backupUid) });
      return { outcome: "restore" as const, revision: backup.revision };
    }
    const local = portable(config);
    const result = await this.api<{ uid: string; envelope: Envelope | null }>("ccr-sync/snapshot");
    const envelope = result.envelope;
    if (result.uid !== uid || envelope === undefined) throw new CloudError("unknownSnapshot", "Unexpected cloud account or snapshot.");
    // Authenticate existing ciphertext before allowing any overwrite.
    const remote = envelope && unseal(envelope, key, uid);
    const direction = decide(action, local, envelope, read<Cursor>(cursorPath), replace);
    if (direction === "same") return { outcome: direction, revision: envelope?.revision ?? 0 };
    if (direction === "push") {
      const next = seal(local, key, uid, (envelope?.revision ?? 0) + 1);
      const saved = await this.api<{ revision: number }>("ccr-sync/snapshot", "PUT", next);
      if (saved.revision !== next.revision) throw new Error("Invalid cloud revision.");
      write(cursorPath, { revision: next.revision, local: fingerprint(local), remote: remoteId(next) });
      return { outcome: direction, revision: next.revision };
    }
    if (!remote || !envelope) throw new CloudError("missing", "Missing cloud snapshot.");
    write(backupPath, seal(local, key, backupUid, envelope.revision));
    const saved = await save({ ...config, ...remote });
    write(cursorPath, { revision: envelope.revision, local: fingerprint(portable(saved)), remote: remoteId(envelope) });
    return { outcome: direction, revision: envelope.revision };
  }
}
