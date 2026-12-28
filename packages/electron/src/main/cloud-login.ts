import type { CloudUser } from "@miwu/core/contracts/cloud";
export { loginInBrowser } from "@miwu/core/cloud/login";

// Remote images never enter the renderer as URLs. No Portal cookie, no redirects.
let lastAvatar: { url: string; data: string; expires: number } | undefined;
export async function cloudAvatar(value?: string): Promise<string | undefined> {
  if (typeof value !== "string" || !value || value.length > 2048) return;
  if (lastAvatar?.url === value && lastAvatar.expires > Date.now()) return lastAvatar.data;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^(?:avatars\.githubusercontent\.com|lh[0-9]+\.googleusercontent\.com)$/.test(url.hostname)) return;
    if (url.hostname === "avatars.githubusercontent.com") url.searchParams.set("s", "96");
    const res = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(3500) });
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
    lastAvatar = { url: value, data, expires: Date.now() + 300000 };
    return data;
  } catch { return; }
}

export async function desktopIdentity(user: CloudUser): Promise<CloudUser> {
  return { ...user, avatar: await cloudAvatar(user.avatar) };
}
