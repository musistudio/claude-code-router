import { createHash } from "node:crypto";
import type { CatalogProviderSummary } from "@miwu/core/providers/model-catalog";

// Exact aliases and their ambiguous/unambiguous short forms travel together.
// Hash only the final segment so a miss can be resolved without sending the
// requested model name or provider URL to the CDN.
export const bucketCount = 128;

export function modelBucket(key: string): string {
  let hash = 2166136261;
  for (let i = key.lastIndexOf("/") + 1; i < key.length; i++) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  }
  return "m" + (hash >>> 0) % bucketCount;
}

export function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type Part = { offset: number; size: number; hash: string };
export type CatalogManifest = {
  version: 1;
  source: string;
  pack: string;
  bytes: number;
  parts: Record<string, Part>;
  providers: CatalogProviderSummary[];
};
export type ModelPart = Array<{ keys: string[]; body: string; sources: string | null }>;
export type ProviderPart = { body: string; capabilities: Array<{ model: string; body: string }> };
export const maxPartBytes = 2 * 1024 * 1024;
export const maxDecodedBytes = 8 * 1024 * 1024;
export const maxManifestBytes = 1024 * 1024;
