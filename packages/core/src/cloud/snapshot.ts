import { CloudError } from "./error";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { AppConfig } from "@ccr/core/contracts/app";

const limit = 2 * 1024 * 1024;
const algorithm = "aes-256-gcm";

export type Envelope = {
  version: 1;
  revision: number;
  nonce: string;
  tag: string;
  ciphertext: string;
};

export type Cursor = { revision: number; local: string; remote: string };
export type SyncAction = "push" | "pull" | "sync";

// Explicitly select portable settings on both export and import. Gateway
// credentials, listeners, plugin installs and machine paths stay local.
export function portable(config: AppConfig) {
  const { Providers, Router, preferredProvider, API_TIMEOUT_MS, virtualModelProfiles = [] } = config;
  // A Cloud model key belongs to the current device. Also sanitize legacy snapshots on read.
  const providers = Providers.map(p => {
    if (p.name.toLowerCase() !== "ccr-cloud") return p;
    const copy = { ...p };
    for (const field of ["api_key", "apiKey", "apikey"] as const) {
      if (/^rk_[1-9]\d*\./.test(copy[field] ?? "")) delete copy[field];
    }
    return copy;
  });
  return { Providers: providers, Router, preferredProvider, API_TIMEOUT_MS, virtualModelProfiles };
}
type Settings = ReturnType<typeof portable>;

export function newSyncKey(): string {
  return "ccre_" + randomBytes(32).toString("base64url");
}

function bytes(value: string, size?: number): Buffer {
  if (typeof value !== "string" || !value || value.length > Math.ceil(limit * 4 / 3)) throw new CloudError("unknownSnapshot", "Invalid snapshot.");
  const data = Buffer.from(value, "base64url");
  if (data.toString("base64url") !== value || (size && data.length !== size)) throw new CloudError("unknownSnapshot", "Invalid snapshot.");
  return data;
}

function decodeKey(value: string): Buffer {
  if (!/^ccre_[\w-]{43}$/.test(value)) throw new CloudError("invalidKey", "Expected a sync key from ccr cloud keygen.");
  return bytes(value.slice(5), 32);
}

function aad(uid: string, revision: number): Buffer {
  if (!uid || !Number.isSafeInteger(revision) || revision <= 0) throw new CloudError("unknownSnapshot", "Invalid snapshot identity.");
  return Buffer.from(JSON.stringify(["ccr-cloud", 1, uid, revision]));
}

export function seal(settings: Settings, key: string, uid: string, revision: number): Envelope {
  const input = Buffer.from(JSON.stringify(settings));
  if (input.length > limit) throw new CloudError("tooLarge", "Cloud settings exceed 2 MiB.");
  const nonce = randomBytes(12);
  const cipher = createCipheriv(algorithm, decodeKey(key), nonce, { authTagLength: 16 });
  cipher.setAAD(aad(uid, revision));
  const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
  return {
    version: 1, revision, nonce: nonce.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"), ciphertext: ciphertext.toString("base64url")
  };
}

export function unseal(envelope: Envelope, key: string, uid: string): Settings {
  if (envelope.version !== 1) throw new CloudError("unknownSnapshot", "Unsupported snapshot version.");
  const decipher = createDecipheriv(algorithm, decodeKey(key), bytes(envelope.nonce, 12), { authTagLength: 16 });
  decipher.setAAD(aad(uid, envelope.revision));
  decipher.setAuthTag(bytes(envelope.tag, 16));
  let value;
  try {
    value = JSON.parse(Buffer.concat([decipher.update(bytes(envelope.ciphertext)), decipher.final()]).toString());
  } catch {
    throw new CloudError("authentication", "Cannot authenticate snapshot. Check the sync key and account. No changes made.");
  }
  if (!Array.isArray(value?.Providers) || !value.Providers.every((p: AppConfig["Providers"][number]) =>
    typeof p?.name === "string" && Array.isArray(p.models) && p.models.every(model => typeof model === "string")) ||
    !Array.isArray(value.Router?.rules) || !value.Router.fallback || !value.Router.builtInRules ||
    typeof value.preferredProvider !== "string" || !Array.isArray(value.virtualModelProfiles) ||
    !["number", "string"].includes(typeof value.API_TIMEOUT_MS)) throw new CloudError("unknownSnapshot", "Invalid CCR configuration.");
  const settings = portable(value);
  // Local backups have their own authenticated scope and never leave this machine.
  if (uid.startsWith("local-backup/")) settings.Providers = value.Providers;
  return settings;
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Independent of the order of object keys in the server response.
export function remoteId({ version, revision, nonce, tag, ciphertext }: Envelope): string {
  return fingerprint([version, revision, nonce, tag, ciphertext]);
}

export function decide(action: SyncAction, local: Settings, remote: Envelope | null, cursor?: Cursor, replace = false) {
  if (cursor && (!remote || remote.revision < cursor.revision ||
    (remote.revision === cursor.revision && remoteId(remote) !== cursor.remote))) {
    throw new CloudError("rollback", "Cloud revision is missing, older or inconsistent. Refusing to overwrite.");
  }
  if (!remote) {
    if (action === "pull") throw new CloudError("missing", "No cloud snapshot yet.");
    return "push";
  }
  const changedHere = !cursor || fingerprint(local) !== cursor.local;
  const changedThere = !cursor || remote.revision > cursor.revision;
  if (action === "sync" && !changedHere && !changedThere) return "same";
  if (action === "sync" && !changedHere) return "pull";
  if (action === "sync" && !changedThere) return "push";
  if (action === "pull" && (!cursor || !changedHere || replace)) return "pull";
  if (action === "push" && (!changedThere || replace)) return "push";
  if (!cursor && action === "sync") throw new CloudError("newDevice", "This device is new. Run ccr cloud pull to import cloud settings.");
  throw new CloudError("conflict", "Sync conflict. Choose ccr cloud pull --replace or ccr cloud push --replace to keep one version.");
}
