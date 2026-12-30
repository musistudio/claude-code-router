import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CONFIGDIR } from "@miwu/core/config/constants";
import { fingerprint } from "@miwu/core/cloud/snapshot";
import type { CloudUser } from "@miwu/core/contracts/cloud";
export { loginInBrowser } from "@miwu/core/cloud/login";

// Remote images never enter the renderer as URLs. No Portal cookie, no redirects.
export async function cloudAvatar(value?: string): Promise<string | undefined> {
  if (typeof value !== "string" || !value || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^(?:avatars\.githubusercontent\.com|lh[0-9]+\.googleusercontent\.com)$/.test(url.hostname)) return;
    if (url.hostname === "avatars.githubusercontent.com") url.searchParams.set("s", "96");
    const res = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(7000) });
    const type = res.headers.get("content-type")?.split(";")[0];
    const limit = 512 * 1024;
    if (!res.ok || !res.body || !type || !/^image\/(?:jpeg|png|webp)$/.test(type) ||
        Number(res.headers.get("content-length")) > limit) {
      await res.body?.cancel();
      return;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.length;
      if (size > limit) { await reader.cancel(); return; }
      chunks.push(chunk);
    }
    if (!size) return;
    const data = "data:" + type + ";base64," + Buffer.concat(chunks).toString("base64");
    return data;
  } catch { return; }
}

// Only reuse a provider image for the same origin, account and avatar URL.
export async function desktopIdentity(
  user: CloudUser,
  host: string,
  root = CONFIGDIR,
  options?: { blockOnFetch?: boolean }
): Promise<CloudUser> {
  if (!user.avatar) return user;
  const file = join(root, "cloud", fingerprint(host), fingerprint(user.uid) + ".avatar");
  const key = fingerprint(user.avatar);
  let cached: string | undefined;
  let fresh = false;
  try {
    const entry = JSON.parse(await readFile(file, "utf8"));
    if (entry.key === key && typeof entry.data === "string" && entry.data.length <= 700000 &&
        /^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(entry.data)) {
      cached = entry.data;
      fresh = entry.expires > Date.now();
    }
  } catch { /* Missing or invalid cache. */ }
  if (fresh) return { ...user, avatar: cached };

  const refresh = async () => {
    const avatar = await cloudAvatar(user.avatar);
    if (avatar) {
      const entry = { key, data: avatar, expires: Date.now() + 300000 };
      await writeFile(file, JSON.stringify(entry), { mode: 0o600 }).catch(() => {});
    }
    return avatar;
  };
  if (options?.blockOnFetch === false) {
    void refresh().catch(() => {});
    return { ...user, avatar: cached };
  }
  const avatar = await refresh();
  return { ...user, avatar: avatar ?? cached };
}
