import { openChat, statement, type publisherKeys } from "./network-crypto";
import { createPrivateKey, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { NetworkPolicy } from "@miwu/core/contracts/cloud";

const idPattern = /^share-[a-f0-9]{32}$/;
const keyPattern = /^[a-f0-9]{64}$/;
const proofPattern =
  /^v2\.([a-f0-9]{64})\.([a-zA-Z0-9_-]{1,96})\.(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{128})$/;
const windowMs = 30000;

// Never put the signing key or the publisher's trust decisions in portable settings.
export function networkIdentity(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, "signing.pem");
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    try {
      writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), {
        mode: 0o600,
        flag: "wx",
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const privateKey = createPrivateKey(readFileSync(file));
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Invalid local signing key.");
  const publicKey = Buffer.from(
    createPublicKey(privateKey).export({ format: "jwk" }).x!,
    "base64url",
  ).toString("hex");
  return { publicKey, privateKey };
}

export function trustPath(root: string, shareId: string, key?: string) {
  if (
    typeof shareId !== "string" ||
    !idPattern.test(shareId) ||
    (key !== undefined && (typeof key !== "string" || !keyPattern.test(key)))
  )
    throw new Error("Invalid share ID or public key.");
  return join(root, shareId, key ?? "");
}

function isApproved(root: string, shareId: string, key: string) {
  const file = trustPath(root, shareId, key);
  return existsSync(file) && !existsSync(file + ".denied");
}

export function approvedKeys(root: string, shareId: string) {
  return readdirSync(trustPath(root, shareId)).filter(
    (key) => keyPattern.test(key) && isApproved(root, shareId, key),
  );
}

export function changeTrust(root: string, shareId: string, key: string, allow: boolean) {
  const file = trustPath(root, shareId, key);
  if (typeof key !== "string") throw new Error("Missing public key.");
  // Revocation wins even if a delayed approval response arrives afterwards.
  if (!allow) {
    writeFileSync(file + ".denied", "revoked", { mode: 0o600 });
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  if (existsSync(file + ".denied")) throw new Error("This key was revoked for this lease.");
  writeFileSync(file, "approved", { mode: 0o600 });
}

const chatFields = new Set([
  "model",
  "messages",
  "stream",
  "stream_options",
  "temperature",
  "top_p",
  "stop",
  "max_tokens",
  "max_completion_tokens",
  "n",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "response_format",
  "frequency_penalty",
  "presence_penalty",
  "seed",
  "reasoning_effort",
]);
function record(value: unknown) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function safeChat(body: Buffer, models: Set<string>, cap?: number) {
  const value = JSON.parse(body.toString());
  // A single canonical encoding excludes ambiguous duplicate fields and invalid UTF-8.
  if (
    !body.equals(Buffer.from(JSON.stringify(value))) ||
    !models.has(value.model) ||
    Object.keys(value).some((k) => !chatFields.has(k)) ||
    (value.n !== undefined && value.n !== 1)
  )
    return false;
  // The relay cannot check private parameters. Enforce the complete shared
  // chat schema here for every caller, including the publishing device.
  for (const field of ["temperature", "top_p", "frequency_penalty", "presence_penalty"]) {
    if (value[field] !== undefined && !Number.isFinite(value[field])) return false;
  }
  if (
    (value.stream !== undefined && typeof value.stream !== "boolean") ||
    (value.parallel_tool_calls !== undefined && typeof value.parallel_tool_calls !== "boolean") ||
    (value.seed !== undefined && !Number.isSafeInteger(value.seed)) ||
    (value.reasoning_effort !== undefined && typeof value.reasoning_effort !== "string") ||
    (value.stop != null &&
      typeof value.stop !== "string" &&
      (!Array.isArray(value.stop) || value.stop.some((s: unknown) => typeof s !== "string")))
  )
    return false;
  if (value.stream === true && value.stream_options?.include_usage !== true) return false;
  const limit = value.max_tokens !== undefined ? value.max_tokens : value.max_completion_tokens;
  if (
    (value.max_tokens !== undefined && value.max_completion_tokens !== undefined) ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) ||
    (cap !== undefined && (limit === undefined || limit > cap))
  )
    return false;
  if (
    value.tools !== undefined &&
    (!Array.isArray(value.tools) ||
      value.tools.some(
        (t: any) =>
          t?.type !== "function" ||
          !record(t.function) ||
          Object.keys(t).some((k) => k !== "type" && k !== "function"),
      ))
  )
    return false;
  if (
    value.stream_options !== undefined &&
    (!record(value.stream_options) ||
      Object.keys(value.stream_options).some((k) => k !== "include_usage") ||
      (value.stream_options.include_usage !== undefined &&
        typeof value.stream_options.include_usage !== "boolean"))
  )
    return false;
  return (
    Array.isArray(value.messages) &&
    value.messages.length > 0 &&
    value.messages.every(
      (m: any) =>
        record(m) &&
        (m.name === undefined || typeof m.name === "string") &&
        (m.tool_call_id === undefined || typeof m.tool_call_id === "string") &&
        (m.tool_calls === undefined || Array.isArray(m.tool_calls)) &&
        ["system", "developer", "user", "assistant", "tool"].includes(m.role) &&
        Object.keys(m).every((k) =>
          ["role", "content", "name", "tool_call_id", "tool_calls"].includes(k),
        ) &&
        (m.content === null ||
          typeof m.content === "string" ||
          (Array.isArray(m.content) &&
            m.content.every(
              (c: any) =>
                c?.type === "text" &&
                typeof c.text === "string" &&
                Object.keys(c).every((k) => k === "type" || k === "text"),
            ))),
    )
  );
}

// This object lives for the whole local lease, including tunnel reconnects.
// All decisions after the configuration refresh are synchronous.
export function localAdmission(
  root: string,
  shareId: string,
  node: string,
  owner: string,
  models: Set<string>,
  policy: NetworkPolicy | undefined,
  current: () => Promise<boolean>,
  recipient: ReturnType<typeof publisherKeys>,
  warning?: (count: number) => void,
) {
  const used = new Map<string, number>();
  const counts = new Map<string, number>();
  const remoteUsers = new Set<string>();
  let requests = 0,
    clock = 0;
  return async (proof: string, wire: Buffer) => {
    try {
      const match = proofPattern.exec(proof);
      if (!match) return false;
      const [, key, prefix, time, nonce, sig] = match;
      const id = key + nonce;
      // Cheaply discard old and repeated requests before parsing the body or loading settings.
      if (Math.abs(Math.max(clock, Date.now()) - Number(time)) > windowMs || used.has(id))
        return false;
      const local = key === owner;
      if (local ? prefix !== node : prefix !== shareId && prefix !== node) return false;
      if (!local && !isApproved(root, shareId, key)) return false;
      const verifier = createPublicKey({
        format: "jwk",
        key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(key, "hex").toString("base64url") },
      });
      const fields = proof.slice(0, -129);
      if (!verify(null, statement(shareId, fields, wire), verifier, Buffer.from(sig, "hex")))
        return false;
      const opened = openChat(recipient, fields, wire);
      if (!safeChat(opened.body, models, policy?.maxOutputTokens) || !(await current()))
        return false;
      clock = Math.max(clock, Date.now());
      for (const [id, expiry] of used) {
        if (expiry >= clock) break;
        used.delete(id);
      }
      const count = counts.get(key) ?? 0;
      if (
        Math.abs(clock - Number(time)) > windowMs ||
        used.has(id) ||
        (!local && !isApproved(root, shareId, key)) ||
        (!local &&
          policy?.maxUsers !== undefined &&
          !remoteUsers.has(key) &&
          remoteUsers.size >= policy.maxUsers) ||
        (policy?.maxRequests !== undefined && requests >= policy.maxRequests) ||
        (policy?.maxRequestsPerUser !== undefined && count >= policy.maxRequestsPerUser)
      )
        return false;
      used.set(id, clock + 2 * windowMs);
      if (!local) remoteUsers.add(key);
      counts.set(key, count + 1);
      requests++;
      if (policy?.maxRequests && requests === Math.ceil(policy.maxRequests * 0.8))
        warning?.(requests);
      return opened;
    } catch {
      return false;
    }
  };
}
