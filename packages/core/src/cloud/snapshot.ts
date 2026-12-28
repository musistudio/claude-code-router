import { CloudError } from "./error";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { AppConfig, ProfileConfig, RouterConfig, RouterRule } from "@miwu/core/contracts/app";
import { reconcileProfileModelSelections } from "@miwu/core/profiles/model-selection";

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

// File-backed rules belong to the device that selected the file. Older
// snapshots can also use the aliases accepted by parseRouterRuleScript.
function fileRule(rule: RouterRule): boolean {
  const script = rule?.script ?? (/^\s*script\s*$/i.test(rule?.type) ? rule : undefined);
  return !!script && typeof script === "object" && ("file" in script || "filePath" in script || "path" in script);
}

export function withLocalRules(local: RouterConfig, remote: RouterConfig): RouterConfig {
  const ids = new Set(local.rules.filter(fileRule).map(rule => rule.id));
  if (!ids.size) return remote;
  const rules = remote.rules.filter(rule => !ids.has(rule.id));
  local.rules.forEach((rule, index) => {
    if (fileRule(rule)) rules.splice(index, 0, rule);
  });
  return { ...remote, rules };
}

// Explicitly select portable settings on both export and import. Gateway
// credentials, listeners, plugin installs and machine paths stay local.
export function portable(config: AppConfig) {
  const { Providers, Router, preferredProvider, API_TIMEOUT_MS, virtualModelProfiles = [] } = config;
  // A Cloud model key belongs to the current device. Also sanitize legacy snapshots on read.
  const providers = Providers.map(p => {
    if (p.credentials?.some(c => c.authRef)) {
      const credentials = p.credentials.filter(c => !c.authRef);
      // A local login ID is meaningful only on the source machine.
      p = { ...p, credentials, enabled: false };
    }
    if (!["miwu-cloud", "ccr-cloud"].includes(p.name.toLowerCase())) return p;
    const copy = { ...p };
    for (const field of ["api_key", "apiKey", "apikey"] as const) {
      if (/^rk_[1-9]\d*\./.test(copy[field] ?? "")) delete copy[field];
    }
    return copy;
  });
  const router = { ...Router, rules: Router.rules.filter(rule => !fileRule(rule)) };
  return { Providers: providers, Router: router, preferredProvider, API_TIMEOUT_MS, virtualModelProfiles };
}
type Settings = ReturnType<typeof portable>;
type Selection = Pick<ProfileConfig, "agent" | "id" | "model"> & { before: string[]; after: string[] };
type Backup = Settings & { profileSelections?: Selection[] };

// Saving providers also reconciles profile allowlists. Record only the local
// fields that will change, keeping unrelated edits and profile secrets out.
export function localBackup(config: AppConfig, next: AppConfig): Backup {
  const profiles = reconcileProfileModelSelections(next).profile.profiles;
  const profileSelections: Selection[] = [];
  config.profile.profiles.forEach(({ agent, id, model, availableModels }, index) => {
    if (!availableModels?.length) return;
    const choices = profiles[index].availableModels ?? [];
    // The config reader prepends the default to nonempty lists, even for
    // disabled profiles whose default no longer exists on the new provider.
    const after = choices.length && model ? [...new Set([model, ...choices])] : choices;
    if (JSON.stringify(availableModels) !== JSON.stringify(after)) {
      profileSelections.push({ agent, id, model, before: availableModels, after });
    }
  });
  return { ...portable(config), Providers: config.Providers, Router: config.Router, profileSelections };
}

export function restoreBackup(config: AppConfig, backup: Backup): AppConfig {
  const { profileSelections = [], ...settings } = backup;
  const profiles = config.profile.profiles.map(profile => {
    const change = profileSelections.find(p => p.agent === profile.agent && p.id === profile.id && p.model === profile.model);
    // A user may have edited the profile independently since the download.
    if (!change || JSON.stringify(profile.availableModels ?? []) !== JSON.stringify(change.after)) return profile;
    return { ...profile, availableModels: change.before };
  });
  return { ...config, ...settings, profile: { ...config.profile, profiles } };
}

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
  if (!/^ccre_[\w-]{43}$/.test(value)) throw new CloudError("invalidKey", "Expected a sync key from miwu cloud keygen.");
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

export function unseal(envelope: Envelope, key: string, uid: string): Backup {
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
    !Array.isArray(value.Router?.rules) || !value.Router.fallback ||
    typeof value.preferredProvider !== "string" || !Array.isArray(value.virtualModelProfiles) ||
    !["number", "string"].includes(typeof value.API_TIMEOUT_MS)) throw new CloudError("unknownSnapshot", "Invalid miwu configuration.");
  const settings = portable(value);
  // Local backups have their own authenticated scope and never leave this machine.
  if (uid.startsWith("local-backup/")) {
    return { ...settings, Providers: value.Providers, Router: value.Router, profileSelections: value.profileSelections };
  }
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
  if (!cursor && action === "sync") throw new CloudError("newDevice", "This device is new. Run miwu cloud pull to import cloud settings.");
  throw new CloudError("conflict", "Sync conflict. Choose miwu cloud pull --replace or miwu cloud push --replace to keep one version.");
}
