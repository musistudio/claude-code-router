import { reserveLogin } from "@miwu/core/accounts/state";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import type { ProviderAccountSnapshot, SchedulerAccount } from "@miwu/core/contracts/app";
import { account, appServer, home, readFile, snapshot, windowMeter } from "@miwu/core/accounts/account-home";
import { digest } from "./strategies";

function claims(token = "") {
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()); }
  catch { return {}; }
}

// Account identity includes both workspace and member. Do not alias two
// different seats in one organization, or a personal and a work subscription.
export function codexIdentity(id: string) {
  return codexAuthIdentity(readFile(id, "auth.json"));
}

export function prepareCodexResponseBody(body: Record<string, unknown>) {
  delete body.max_output_tokens;
  body.store = false;
  body.instructions ||= "You are a helpful assistant.";
  body.stream = true;
  if (typeof body.input === "string") body.input = [{ role: "user", content: body.input }];
}

export function codexAuthIdentity(authFile: { tokens?: { access_token?: string; id_token?: string; account_id?: string } }) {
  const tokens = authFile?.tokens;
  const token = tokens?.access_token;
  const info = claims(tokens?.id_token);
  const access = claims(token);
  const auth = info?.["https://api.openai.com/auth"] ?? access?.["https://api.openai.com/auth"];
  const workspace = tokens?.account_id || auth?.chatgpt_account_id;
  const member = auth?.chatgpt_user_id || info?.sub || access?.sub || info?.email;
  if (typeof token !== "string" || !/^[!-~]+$/.test(token) || typeof workspace !== "string" ||
      !/^[\w.-]+$/.test(workspace) || !member || (auth?.chatgpt_account_id && auth.chatgpt_account_id !== workspace))
    throw Error("reauth");
  return { token, workspace, subject: digest("codex", workspace, member), expires: Number(access?.exp) * 1000,
    fedramp: auth?.chatgpt_account_is_fedramp === true, email: [info?.email, access?.["https://api.openai.com/profile"]?.email, access?.email]
      .find(value => typeof value === "string" && value.includes("@")) ?? "" };
}

function credentials(id: string) {
  try {
    const entry = account(id);
    const identity = codexIdentity(id);
    if (entry.vendor === "codex" && identity.subject === entry.subject) return identity;
  } catch { /* Unavailable files never fall back to the user's default login. */ }
  throw Error("reauth");
}

// Only the official CLI writes rotated credentials. Bind a short-lived stdio
// connection to this account's home. No shared sockets or free-form RPC.
async function rpc(id: string, refresh: boolean, limits: boolean) {
  const child = appServer(id);
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
  try {
    return await new Promise<ProviderAccountSnapshot | undefined>((resolve, reject) => {
      const failed = () => reject(Error("cli_failed"));
      child.once("error", failed);
      child.once("close", failed);
      child.stdin.once("error", failed);
      let seq = 0;
      const request = (method: string, params: unknown) =>
        child.stdin.write(JSON.stringify({ id: ++seq, method, params }) + "\n");
      lines.on("line", line => {
        try {
          const message = JSON.parse(line);
          if (message.id !== seq || message.method) return;
          if (message.error) return failed();
          if (seq === 1) {
            const actual = message.result?.codexHome;
            if (actual && realpathSync(actual) !== realpathSync(home(id))) return failed();
            child.stdin.write('{"method":"initialized"}\n');
            request("account/read", { refreshToken: refresh });
          } else if (seq === 2) {
            if (message.result?.account?.type !== "chatgpt") return reject(Error("reauth"));
            if (!limits) return resolve(undefined);
            request("account/rateLimits/read", {});
          } else {
            const result = message.result;
            const bucket = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
            const meters = ["primary", "secondary"].flatMap(key => {
              const w = bucket?.[key];
              const window = w?.windowDurationMins === 300 ? "5h" : w?.windowDurationMins === 10080 ? "weekly"
                : w?.windowDurationMins ? String(w.windowDurationMins) + "m" : key;
              return windowMeter(key, window, w?.usedPercent, w?.resetsAt);
            });
            resolve(snapshot("Codex", meters));
          }
        } catch { failed(); }
      });
      request("initialize", { clientInfo: { name: "miwu", version: "1.0.0" } });
    });
  } finally {
    clearTimeout(timer);
    lines.close();
    child.stdin.end();
    child.kill();
  }
}

const jobs = new Map<string, Promise<unknown>>();
export async function withAccountLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const pending = (jobs.get(id) ?? Promise.resolve()).then(fn, fn);
  jobs.set(id, pending);
  try { return await pending; }
  finally { if (jobs.get(id) === pending) jobs.delete(id); }
}

type Status = Pick<SchedulerAccount, "state" | "snapshot" | "retryAt">;
const cache = new Map<string, Status>();
const reads = new Map<string, Promise<ProviderAccountSnapshot>>();
const expiresSoon = (time: number) => time > 0 && time < Date.now() + 120000;

export function codexStatus(id: string): Status {
  const data = cache.get(id) ?? { state: "ready" };
  if (data.retryAt && Date.parse(data.retryAt) > Date.now()) return { ...data, state: "limited" };
  if (data.snapshot?.meters.some(m => !m.remaining && (!m.resetAt || Date.parse(m.resetAt) > Date.now())))
    return { ...data, state: "limited" };
  return { ...data, retryAt: undefined };
}

export function clearCodexStatus(id: string) { cache.delete(id); }
export function codexFailure(id: string, status: number, until?: number) {
  const data = cache.get(id) ?? { state: "ready" };
  if (status === 401) cache.set(id, { ...data, state: "reauth" });
  if (status === 429) {
    const deadline = until && Number.isFinite(until) && until < 8640000000000000 ? until : Date.now() + 5000;
    cache.set(id, { ...data, retryAt: new Date(deadline).toISOString() });
  }
}

// The in-memory queue serializes calls within a single process. A token may
// also be shared by the desktop, gateway and multiple terminal launchers.
async function refreshOnce(id: string, token: string, limits: boolean) {
  const until = Date.now() + 16000;
  for (;;) {
    let lock;
    try { lock = reserveLogin("refresh-" + id, "edit"); }
    catch (error) {
      if (!(error instanceof Error && error.message === "account_busy") || Date.now() >= until) throw error;
      await delay(80);
      continue;
    }
    try {
      if (credentials(id).token !== token) return limits ? await rpc(id, false, true) : undefined;
      return await rpc(id, true, limits);
    } finally { lock.release(); }
  }
}

export function resolveCodex(id: string, rejected?: string) {
  return withAccountLock(id, async () => {
    try {
      const previous = credentials(id);
      if (!expiresSoon(previous.expires) && previous.token !== rejected) return previous;
      await refreshOnce(id, previous.token, false);
      const next = credentials(id);
      if (next.token === rejected || next.expires <= Date.now()) throw Error("reauth");
      cache.set(id, { ...cache.get(id), state: "ready" });
      return next;
    } catch (error) {
      cache.set(id, { state: error instanceof Error && error.message === "reauth" ? "reauth" : "unavailable" });
      throw Error("Codex authorization unavailable");
    }
  });
}

export async function readCodexQuota(id: string, force = false): Promise<ProviderAccountSnapshot> {
  const old = cache.get(id)?.snapshot;
  if (!force && old && Date.parse(old.nextRefreshAt ?? "") > Date.now() + 15000) return old;
  const reading = reads.get(id);
  if (reading) return reading;
  const job = withAccountLock(id, async () => {
    let activity: ReturnType<typeof reserveLogin>;
    try { activity = reserveLogin(id, "gateway"); }
    catch { return old ?? snapshot("Codex", [], Date.now(), 15000); }
    try {
      const previous = credentials(id);
      const value = (await (expiresSoon(previous.expires) ? refreshOnce(id, previous.token, true) : rpc(id, false, true)))!;
      credentials(id);
      cache.set(id, { state: value.meters.length ? "ready" : "unavailable", snapshot: value, retryAt: cache.get(id)?.retryAt });
      return value;
    } catch (error) {
      const value = snapshot("Codex", [], Date.now(), 45000);
      cache.set(id, { state: error instanceof Error && error.message === "reauth" ? "reauth" : "unavailable", snapshot: value });
      return value;
    } finally { activity.release(); }
  });
  reads.set(id, job);
  try { return await job; } finally { reads.delete(id); }
}
